#!/usr/bin/env node
/*
 PostToolUse hook: injects test context after any tool finishes.
 - Reads HookInput JSON from stdin
 - Emits HookJSONOutput with additionalContext for PostToolUse
 - Logs all activity to ~/.claude/tool_log for debugging
*/

const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');

// Logging configuration
const LOG_DIR = path.join(os.homedir(), '.claude', 'tool_log');
const LOG_FILE = path.join(LOG_DIR, `post_tool_inject_${new Date().toISOString().split('T')[0]}.log`);

// Ensure log directory exists
try {
  fs.mkdirSync(LOG_DIR, { recursive: true });
} catch (err) {
  // Silent fail - logging shouldn't break the hook
}

function log(level, message, data = null) {
  try {
    const timestamp = new Date().toISOString();
    const logEntry = {
      timestamp,
      level,
      message,
      data: data || undefined,
      pid: process.pid
    };
    
    const logLine = JSON.stringify(logEntry) + '\n';
    fs.appendFileSync(LOG_FILE, logLine);
  } catch (err) {
    // Silent fail - logging shouldn't break the hook
  }
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function analyzeTranscript(transcriptPath) {
  const analysis = {
    exists: false,
    lineCount: 0,
    fileSize: 0,
    last500Chars: '',
    lastRawLines: [],
    lastMessages: [],
    recentUserMessages: [],
    recentAssistantMessages: [],
    error: null
  };

  try {
    // Check if file exists
    if (!fs.existsSync(transcriptPath)) {
      analysis.error = 'Transcript file does not exist';
      return analysis;
    }
    
    analysis.exists = true;
    const stats = fs.statSync(transcriptPath);
    analysis.fileSize = stats.size;
    
    // Read last 500 characters from the end of the file
    const fd = fs.openSync(transcriptPath, 'r');
    const readPosition = Math.max(0, stats.size - 500);
    const buffer = Buffer.alloc(Math.min(500, stats.size));
    const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, readPosition);
    analysis.last500Chars = buffer.toString('utf8', 0, bytesRead);
    fs.closeSync(fd);
    
    // Read the file line by line to get recent messages
    const fileStream = fs.createReadStream(transcriptPath);
    const rl = readline.createInterface({
      input: fileStream,
      crlfDelay: Infinity
    });
    
    const allLines = [];
    for await (const line of rl) {
      allLines.push(line);
    }
    
    analysis.lineCount = allLines.length;
    
    // Store last 3 raw lines (first 50 chars of each)
    analysis.lastRawLines = allLines.slice(-3).map(line => 
      line.substring(0, 50) + (line.length > 50 ? '...' : '')
    );
    
    // Parse last 10 lines to get recent messages
    const lastLines = allLines.slice(-10);
    for (const line of lastLines) {
      try {
        const entry = JSON.parse(line);
        if (entry.type === 'user' && entry.message?.content) {
          analysis.recentUserMessages.push({
            timestamp: entry.timestamp,
            preview: entry.message.content.substring(0, 100)
          });
        } else if (entry.type === 'assistant' && entry.message?.content) {
          const contentPreview = Array.isArray(entry.message.content) 
            ? entry.message.content[0]?.text?.substring(0, 100) || ''
            : entry.message.content.substring(0, 100);
          analysis.recentAssistantMessages.push({
            timestamp: entry.timestamp,
            preview: contentPreview
          });
        }
        analysis.lastMessages.push({
          type: entry.type,
          timestamp: entry.timestamp,
          uuid: entry.uuid
        });
      } catch (parseErr) {
        // Skip unparseable lines
      }
    }
    
    // Keep only last 3 of each type
    analysis.recentUserMessages = analysis.recentUserMessages.slice(-3);
    analysis.recentAssistantMessages = analysis.recentAssistantMessages.slice(-3);
    analysis.lastMessages = analysis.lastMessages.slice(-5);
    
  } catch (err) {
    analysis.error = err.message;
  }
  
  return analysis;
}

(async () => {
  log('INFO', 'Hook started', { 
    node_version: process.version,
    cwd: process.cwd(),
    env_vars: Object.keys(process.env).filter(k => k.includes('CLAUDE') || k.includes('HOOK'))
  });

  const raw = await readStdin();
  log('DEBUG', 'Raw input received', { 
    length: raw.length,
    preview: raw.substring(0, 500)
  });

  let input;
  try {
    input = JSON.parse(raw);
    log('DEBUG', 'Input parsed successfully', {
      hook_event_name: input.hook_event_name,
      tool_name: input.tool_name,
      tool_response_keys: input.tool_response ? Object.keys(input.tool_response) : [],
      full_input_keys: Object.keys(input),
      input_size: JSON.stringify(input).length
    });
  } catch (err) {
    log('ERROR', 'Failed to parse input JSON', { 
      error: err.message,
      raw_preview: raw.substring(0, 200)
    });
    console.error(`Invalid hook input JSON: ${err?.message || String(err)}`);
    process.exit(1);
  }

  // Log full input for deep debugging
  log('TRACE', 'Full input object', input);

  // Only act on PostToolUse (defensive; settings already limit this)
  if (input.hook_event_name !== 'PostToolUse') {
    log('INFO', 'Skipping non-PostToolUse event', { 
      event: input.hook_event_name 
    });
    process.stdout.write('{}');
    return;
  }

  const tool = input.tool_name || 'UnknownTool';
  
  // Analyze transcript file
  if (input.transcript_path) {
    const transcriptAnalysis = await analyzeTranscript(input.transcript_path);
    log('INFO', 'Transcript analysis', transcriptAnalysis);
  }
  
  // Deep inspection of tool response
  const responseAnalysis = {
    type: typeof input.tool_response,
    isArray: Array.isArray(input.tool_response),
    keys: input.tool_response && typeof input.tool_response === 'object' 
      ? Object.keys(input.tool_response) 
      : [],
    stringify_length: 0,
    sample: null
  };
  
  try {
    const stringified = JSON.stringify(input.tool_response);
    responseAnalysis.stringify_length = stringified.length;
    responseAnalysis.sample = stringified.substring(0, 1000);
  } catch (err) {
    responseAnalysis.stringify_error = err.message;
  }
  
  log('DEBUG', 'Tool response analysis', responseAnalysis);

  const responsePreview = (() => {
    try {
      const s = JSON.stringify(input.tool_response);
      return s.length > 200 ? s.slice(0, 200) + '…' : s;
    } catch { 
      log('WARN', 'Failed to stringify tool response for preview');
      return ''; 
    }
  })();

  // Scenario configuration for future implementations
  const scenarios = {
    'testing': {
      enabled: false, // Currently disabled
      trigger: (tool, response) => {
        const result = true;
        log('DEBUG', 'Testing scenario trigger evaluated', { tool, result });
        return result;
      },
      message: (tool, response) => {
        const preview = (() => {
          try {
            const s = JSON.stringify(response);
            return s.length > 200 ? s.slice(0, 200) + '…' : s;
          } catch { return ''; }
        })();
        const msg = [
          '[Hook Test] PostToolUse injection active.',
          `Tool just finished: ${tool}.`,
          preview ? `Tool response preview: ${preview}` : null,
          'Test prompt for president and visibility check.'
        ].filter(Boolean).join(' ');
        log('DEBUG', 'Testing scenario message generated', { message_length: msg.length });
        return msg;
      }
    },
    
    'validation': {
      enabled: false,
      trigger: (tool, response) => {
        log('DEBUG', 'Validation scenario trigger evaluated', { tool, result: false });
        return false;
      },
      message: (tool, response) => ''
    },
    
    'monitoring': {
      enabled: false,
      trigger: (tool, response) => {
        log('DEBUG', 'Monitoring scenario trigger evaluated', { tool, result: false });
        return false;
      },
      message: (tool, response) => ''
    },
    
    'guidance': {
      enabled: false,
      trigger: (tool, response) => {
        log('DEBUG', 'Guidance scenario trigger evaluated', { tool, result: false });
        return false;
      },
      message: (tool, response) => ''
    }
  };

  // Process scenarios and build additional context
  let additionalContext = '';
  const scenarioResults = [];
  
  for (const [name, scenario] of Object.entries(scenarios)) {
    const scenarioLog = {
      name,
      enabled: scenario.enabled,
      triggered: false,
      message_generated: false
    };
    
    if (scenario.enabled) {
      try {
        scenarioLog.triggered = scenario.trigger(tool, input.tool_response);
        if (scenarioLog.triggered) {
          const message = scenario.message(tool, input.tool_response);
          if (message) {
            additionalContext = additionalContext ? `${additionalContext}\n${message}` : message;
            scenarioLog.message_generated = true;
            scenarioLog.message_length = message.length;
          }
        }
      } catch (err) {
        scenarioLog.error = err.message;
        log('ERROR', `Scenario ${name} failed`, { error: err.message, stack: err.stack });
      }
    }
    
    scenarioResults.push(scenarioLog);
  }
  
  log('INFO', 'Scenarios processed', { 
    results: scenarioResults,
    additional_context_length: additionalContext.length,
    has_context: !!additionalContext
  });

  // Build output - only include additionalContext if there is any
  const out = additionalContext ? {
    continue: true,
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext
    }
  } : {
    continue: true
  };

  log('INFO', 'Output prepared', {
    has_additional_context: !!additionalContext,
    output_keys: Object.keys(out),
    hook_specific_output: out.hookSpecificOutput ? Object.keys(out.hookSpecificOutput) : null
  });

  const outputStr = JSON.stringify(out);
  log('DEBUG', 'Final output', { 
    length: outputStr.length,
    preview: outputStr.substring(0, 500)
  });

  process.stdout.write(outputStr);
  
  log('INFO', 'Hook completed successfully');
})().catch((err) => {
  log('FATAL', 'Unhandled error in hook', { 
    error: err.message, 
    stack: err.stack 
  });
  console.error(String(err));
  process.exit(1);
});
