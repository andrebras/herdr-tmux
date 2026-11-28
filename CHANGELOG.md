# Changelog

All notable changes to herdr-tmux are listed in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- A block that lists the local tmux server's sessions. A click shows a session in the tmux client already in a Herdr pane, or in a new tab that attaches to it, in the space that hosts tmux.
- The terminal button, and "New tmux session here" in the command palette, start a session in the current folder, named after it.
- The Sessions heading names the host space; a click shows it.
- Detected agents: Claude Code, Codex, Gemini, opencode, aider, Amp, Cursor, Copilot and pi running in tmux panes, in Herdr panes that don't report their status, or in other terminal apps, grouped by session or space, with their pane title and position.
- A click on a detected agent shows its tmux pane or Herdr pane. One in another terminal app opens its details, and on macOS can bring its Terminal or iTerm2 tab to the front.
- The selected session and agent follow the tmux client in focus.
- On Windows the block says it needs macOS or Linux; without tmux it says tmux isn't installed and still lists agents.
