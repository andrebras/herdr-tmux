# herdr-tmux

[![CI](https://github.com/andrebras/herdr-tmux/actions/workflows/ci.yml/badge.svg)](https://github.com/andrebras/herdr-tmux/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

Your tmux sessions, and the coding agents running in tmux or other terminals, inside the [Herdr](https://herdr.dev) desktop app. Click a session to show it; click an agent to jump to its pane.

![A Herdr window with the herdr-tmux list docked on the right, showing three tmux sessions (acme-web, billing-api, notes) and two detected agents (Fix checkout totals, Add invoice export). The tmux pane switches to billing-api and its row turns selected; tmux then jumps to the Fix checkout totals agent's session, window and pane, and that agent's row turns selected; finally the terminal button's action starts a session named acme-web-2 after the current folder, which appears in the list and opens.](demo.gif)

![The herdr-tmux list: a Sessions section with three tmux sessions, acme-web selected; below, Detected agents grouped by session, each with its program's icon, its pane title (Fix checkout totals, Add invoice export) and its window and pane position.](preview.png)

## Why herdr-tmux

- **tmux, one click away.** Your tmux sessions are listed in Herdr. A click shows the session in the tmux pane you already have open, or opens a new tab attached to it.
- **The agents Herdr can't see.** Herdr's own agents list shows agents that report their status to it. Agents running inside tmux, or in Terminal or iTerm2, usually don't. herdr-tmux finds them and lists them by session, with their pane title: Claude Code, Codex, Gemini, opencode, aider, Amp, Cursor, Copilot and pi.
- **Jump straight there.** An agent in tmux: its session, window and pane. One in a Herdr pane: that pane. One in another terminal app: its details, and on macOS a button that brings its Terminal or iTerm2 tab to the front.
- **Safe to leave open.** It never closes or kills a session, a client or a process, and never shows the commands your programs were started with.

It works on macOS and Linux, with tmux installed. Without tmux it still lists agents in other terminals. On Windows it says it can't run, and does nothing.

## Install

Give the coding agent you run in Herdr this line:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/andrebras/herdr-tmux
```

Or by hand:

```sh
git clone https://github.com/andrebras/herdr-tmux.git
cp -R herdr-tmux/mods/herdr-tmux ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/herdr-tmux
```

Then open the command palette and type **tmux sessions**. The list opens as a popup, on any layout.

If you set `HERDR_APP_HOME`, use that folder instead of `~/.config/herdr-app`. To update, replace the `mods/herdr-tmux` folder with a fresh copy. To remove it, delete that folder.

**Don't install it together with [herdr-tmux-keys](https://github.com/andrebras/herdr-tmux-keys).** That mod makes Herdr itself act like tmux, so Herdr catches the tmux prefix key (such as Ctrl-b). herdr-tmux runs real tmux inside Herdr, which needs that same key. With both installed, the key never reaches tmux.

### Keep it docked in the window (optional)

The popup is enough for most people. To keep the list on screen all the time, it can also live in the window as a panel. On a layout of your own, Herdr adds it by itself the first time it sees the mod: the list appears on the right, 280 pixels wide.

Herdr's own layouts (Herdr, Terminals and Herdr 98) are read-only, so Herdr adds no panels to them. If `herdr-app status` shows `"layout": "main"`, copy that layout once. The copy is yours, and Herdr switches to it:

```sh
herdr-app do layout.clone '{"name":"main","as":"my-layout"}'
```

For the other two, use `"terminals"` or `"win98"` in place of `"main"`. If the list doesn't appear right away, save one of the mod's files (`touch ~/.config/herdr-app/mods/herdr-tmux/mod.json`).

To put it in the sidebar under Agents instead, edit `~/.config/herdr-app/layouts/my-layout.json`. Remove the `herdr-tmux` block Herdr added at the end of the top-level `children`, and add this block to the `children` of the `sidebar-lists` column, after `agents`:

```json
{ "id": "tmux", "type": "block", "size": { "weight": 1 }, "min": 90, "content": { "mod": "herdr-tmux" } }
```

## Using it

| Do this                                       | And it                                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Type **tmux sessions** in the command palette | Opens the list as a popup. Escape or a click outside closes it.                            |
| Click a session                               | Shows it in the tmux pane you have open in Herdr, or opens a new tab attached to it        |
| Click the terminal button at the top          | Starts a session in the current folder, named after it (`acme-web`, then `acme-web-2`)     |
| Click an agent in tmux                        | Shows its session, window and pane                                                         |
| Click an agent in a Herdr pane                | Focuses that pane                                                                          |
| Click an agent in another terminal app        | Opens its details; on macOS, "Open in Terminal" or "Open in iTerm2" brings its tab forward |
| Click a section heading                       | Folds it, and it stays folded                                                              |

The space that holds your tmux tab is named next to Sessions, as in "in Work". New tmux tabs open there, and a click on the name shows that space.

The highlighted session is the one your tmux pane shows. The highlighted agent is the one in the focused tmux pane.

Herdr's next and previous agent keys step only through Herdr's own agents list, so detected agents are reached by clicking.

## What it reads and runs

A mod can run programs on your computer, so here is everything herdr-tmux does.

- **Reads:**
  - **The process list, through `ps`.** Of each command line it keeps only which agent it is, such as `claude`. It never shows, stores or sends the arguments.
  - **From tmux:** session and window names, pane titles and positions, each pane's current program, and which session each tmux client shows.
  - **From Herdr:** its spaces, panes, terminals, agents and focus, and its list of known agents, for names and icons.

  It reads no files.

- **Runs:**
  - **`tmux`, on your default tmux server:** to list sessions and panes, and, when you click, to switch a client, pick a window and pane, attach, or start a session.
  - **`ps`.**
  - **`/bin/sh -c "command -v tmux"`,** to find tmux. `tmux` and `ps` are found on your `PATH`.
  - **On macOS, only from an agent's details dialog:** `/bin/ps` for that one process, and `osascript` with a fixed script that brings the matching Terminal or iTerm2 tab forward. macOS asks once for permission to control those apps.
- **Asks Herdr to:** focus a pane, open a tab or a space attached to tmux, show a space, open its popup or details dialog, and show a notice when something fails. It never asks Herdr to close anything.
- **Stores:** in Herdr's shared state (`shared.json` in Herdr's folder), the id of the space that holds tmux and which sections are folded. It makes no network requests.

How it works inside, with every rule and timing, is in [RECIPE.md](RECIPE.md).

## Compatibility

Tested with Herdr 0.1.18 on macOS. It uses only what upstream Herdr offers mods, and is type-checked against Herdr 0.1.18's types.

## More

- [RECIPE.md](RECIPE.md): how it looks and behaves, in full, as a brief to rebuild it.
- [CHANGELOG.md](CHANGELOG.md): what changed in each version.
- [CONTRIBUTING.md](CONTRIBUTING.md): set up, run the checks, send a change.
- [SECURITY.md](SECURITY.md): report a vulnerability privately.
- [Apache License 2.0](LICENSE).
