# Changelog

All notable changes to herdr-tmux are listed in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed

- Sessions are marked as Herdr 0.1.19's sidebar marks spaces: a colour square, or a coloured letter when Settings > Look > Space marks is Letter, with Herdr's new colours. The collapsed strip matches Herdr's collapsed sidebar: smaller cells, no edge bar, and agents shown by their program icon alone. The terminal button and fold arrows use Herdr's current icons.

### Fixed

- The docked panel's header is as tall as the tab row of Herdr 0.1.19's new layout, so its title and buttons line up with the tabs instead of sitting above them. The popup keeps its short header.
- `install.sh` can copy Herdr's layout again when the old `herdr-tmux-layout` has options saved in Settings > Look. The saved options move with the old copy to `herdr-tmux-layout-old`. If Herdr still refuses the copy, the old one is put back as it was.

## [0.2.1] - 2026-12-04

### Fixed

- `install.sh` no longer switches back to a `herdr-tmux-layout` copied from an older version of Herdr's layout. It offers a new copy of the layout on screen and keeps the old one as `herdr-tmux-layout-old`.

## [0.2.0] - 2026-11-30

### Added

- A button in the panel's header collapses it to a narrow strip like Herdr's own sidebar: a coloured letter tile per session and an icon in a tinted circle per detected agent, with the selected one marked by a bar on the edge. The button at the top of the strip expands it back. Dragging the panel narrow shows the strip too.
- "Show or hide tmux panel" in the command palette hides or shows the docked panel. It needs the panel's layout node to be named `tmux`.
- `install.sh`: one line installs the mod, docks the tmux panel on the right of your layout (copying Herdr's own layout first, if it shows) and offers Cmd-Shift-B, or Ctrl-Alt-B on Linux, to hide and show it (no by default, since it edits keys.json). It asks before changing anything you already have, and is safe to run again.
- `keys.json` with that key, which agents offer when they install the mod.

## [0.1.0] - 2026-11-29

The first release.

### Added

- A list of the local tmux server's sessions. A click shows a session in the tmux client already in a Herdr pane, or in a new tab that attaches to it, in the space that hosts tmux.
- "tmux sessions" in the command palette opens the list as a popup, on every layout, Herdr's own included. On a layout of your own the list can also stay docked in the window.
- The terminal button starts a session in the current folder, named after it.
- The Sessions heading names the host space; a click shows it.
- Detected agents: Claude Code, Codex, Gemini, opencode, aider, Amp, Cursor, Copilot and pi running in tmux panes, in Herdr panes that don't report their status, or in other terminal apps, grouped by session or space, with their pane title and position.
- A click on a detected agent shows its tmux pane or Herdr pane. One in another terminal app opens its details, and on macOS can bring its Terminal or iTerm2 tab to the front; the details say when Terminal or iTerm2 isn't running.
- The selected session and agent follow the tmux client in focus.
- "Looking for tmux…" before tmux first answers, and "tmux isn't answering. Trying again…" when it stops answering. On Windows the list says it needs macOS or Linux; without tmux it says tmux isn't installed and still lists agents.

### Security

- The computer's name, tmux's default pane title, is never shown as an agent's title.
- Control characters are removed from session names, window names and pane titles before they are shown.

[Unreleased]: https://github.com/andrebras/herdr-tmux/compare/v0.2.1...HEAD
[0.2.1]: https://github.com/andrebras/herdr-tmux/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/andrebras/herdr-tmux/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/andrebras/herdr-tmux/releases/tag/v0.1.0
