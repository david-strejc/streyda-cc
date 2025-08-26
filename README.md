# streyda-cc

Claude Code Configuration and Hooks

## Overview

This repository contains custom configuration and hooks for Claude Code, including a PostToolUse hook implementation and settings configuration.

## Files

### `post_tool_inject.js`

A Node.js hook that runs after any tool execution in Claude Code. Features:

- **Event Handling**: Processes PostToolUse events from Claude Code
- **Logging**: Comprehensive logging system that writes to `~/.claude/tool_log/`
- **Transcript Analysis**: Analyzes conversation transcripts to extract recent messages
- **Scenario System**: Configurable scenarios for different tool response handling (currently disabled)
- **JSON Input/Output**: Reads HookInput from stdin and outputs HookJSONOutput

Key capabilities:
- Monitors tool executions
- Logs all activity with timestamps
- Analyzes conversation history
- Can inject additional context after tool use
- Extensible scenario system for custom behaviors

### `settings.json`

Claude Code configuration file that defines:

- **Environment Variables**:
  - `BASH_DEFAULT_TIMEOUT_MS`: 12000000 (200 minutes)
  - `BASH_MAX_TIMEOUT_MS`: 12000000 (200 minutes)
  - `MCP_TOOL_TIMEOUT`: 12000000 (200 minutes)

- **Model Configuration**: Uses "opus" model

- **Status Line**: Custom powerline theme with Tokyo Night colors

- **Hooks Configuration**:
  - PostToolUse: Runs `post_tool_inject.js` after any tool execution
  - Stop: Archives conversation transcripts to `~/claude-conversations/`

## Installation

1. Copy `settings.json` to your Claude Code configuration directory
2. Place `post_tool_inject.js` in `/usr/local/bin/` (or update the path in settings.json)
3. Make the hook executable:
   ```bash
   chmod +x /usr/local/bin/post_tool_inject.js
   ```

## Usage

Once installed, the hooks will automatically run:
- PostToolUse hook executes after every tool use in Claude Code
- Stop hook archives conversations when the session ends

## Logging

Logs are stored in `~/.claude/tool_log/` with daily rotation. Each log entry includes:
- Timestamp
- Log level (INFO, DEBUG, TRACE, ERROR, FATAL)
- Message
- Associated data
- Process ID

## Requirements

- Node.js (for running the hook script)
- Claude Code
- Write permissions to `~/.claude/` directory

## License

MIT

## Author

David Streyda