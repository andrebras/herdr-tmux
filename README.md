# herdr-tmux

[![CI](https://github.com/andrebras/herdr-tmux/actions/workflows/ci.yml/badge.svg)](https://github.com/andrebras/herdr-tmux/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

A mod for the [Herdr](https://herdr.dev) desktop app: your tmux sessions, and the coding agents running in tmux or in other terminal apps, in one list. Click a session to show it; click an agent to go to it.

![The herdr-tmux block: a Sessions section that names its host space (in Work) and lists three tmux sessions, acme-web selected; below, Detected agents grouped by session, each with its program's icon, its pane title (Fix checkout totals, Add invoice export) and its window and pane position.](preview.png)

## Why herdr-tmux

- **Your tmux sessions in Herdr.** Click one and it shows in the tmux client you already have in a Herdr pane, or in a new tab that attaches to it. That tab's space becomes the host, and later sessions open there too.
- **Agents Herdr can't see.** Herdr's agents list shows agents that report their status to it. Agents inside tmux, or in Terminal or iTerm2, often don't. herdr-tmux finds them in the process list and lists them by session, with their pane title.
- **One click to get there.** An agent in tmux: its session, window and pane. One in a Herdr pane: that pane. One in another terminal app: its details, and on macOS a button that brings its Terminal or iTerm2 tab to the front.
- **Nothing closes.** It never closes or kills a session, a client or a process.

It works on macOS and Linux. It needs tmux for sessions (agents in other terminals show without it) and `ps`, which both systems have. On Windows the block says so and runs nothing.

## Install

Give the coding agent you run in Herdr this line:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/andrebras/herdr-tmux
```

Or by hand, in three steps.

1. **Use a layout of your own.** Herdr's own layouts (Herdr, Terminals and Herdr 98) are read-only, so Herdr adds a new mod only to a layout you own. `herdr-app status` shows the one in use. If it says `"layout": "main"`, copy it once; this also switches to the copy:

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"my-layout"}'
   ```

2. **Copy the mod:**

   ```sh
   git clone https://github.com/andrebras/herdr-tmux.git
   cp -R herdr-tmux/mods/herdr-tmux ~/.config/herdr-app/mods/
   herdr-app check ~/.config/herdr-app/mods/herdr-tmux
   ```

   The block appears on the right of the window, 280 pixels wide. If you copied the mod before step 1, save one of its files again (`touch ~/.config/herdr-app/mods/herdr-tmux/mod.json`) and it appears.

3. **Optional: put it in the sidebar, under Agents.** In your layout file (`~/.config/herdr-app/layouts/my-layout.json`), remove the `herdr-tmux` block Herdr added at the end of the top-level `children`, and add this block to the `children` of the `sidebar-lists` column, after `agents`:

   ```json
   { "id": "tmux", "type": "block", "size": { "weight": 1 }, "min": 90, "content": { "mod": "herdr-tmux" } }
   ```

   The sidebar then shares its height between Spaces, Agents and tmux.

If you set `HERDR_APP_HOME`, use that folder instead of `~/.config/herdr-app`. To update, replace `mods/herdr-tmux` with a fresh copy. To remove it, delete that folder and its block in your layout.

## Using it

| What                                                                     | What it does                                                                                         |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Click a session                                                          | Shows it in the tmux client in a Herdr pane, or opens a tab that attaches to it                      |
| The terminal button at the top, or the palette's "New tmux session here" | Starts a session in the current folder, named after it (`acme-web`, then `acme-web-2`), and shows it |
| Click "in Work" beside Sessions                                          | Shows the host space                                                                                 |
| Click an agent in tmux                                                   | Shows its session, window and pane                                                                   |
| Click an agent in a Herdr pane                                           | Focuses that pane                                                                                    |
| Click an agent in another terminal app                                   | Opens its details; on macOS, "Open in Terminal" or "Open in iTerm2" brings its tab to the front      |
| Click a section heading                                                  | Folds it; the fold is kept                                                                           |

The selected session is the one the tmux client in focus shows. The selected agent is the one in the focused tmux pane, or the only one in that window or session.

**Herdr's agent keys don't reach detected agents.** Herdr's next and previous agent commands (`agent.next`, `agent.prev`, `agent.select`) step through the agents Herdr itself lists. Adding detected agents to that order needs a hook inside Herdr that normal Herdr doesn't have, so detected agents are reached by clicking only.

## How it works

- **Sessions.** Every 1.5 seconds while the window is on screen, one `tmux` call lists the sessions, clients and panes of the default tmux server (the one `tmux` uses with no `-L` or `-S`). A client is "in Herdr" when it is the program of a Herdr terminal.
- **Opening.** Herdr focuses the client's pane first, then tmux switches the client (`switch-client`, and `select-window` and `select-pane` for an agent). With no client, a new tab runs `tmux attach-session`: in the host space, or in a new space when there is none.
- **Agents.** `ps` lists the processes. An agent is a process with a terminal whose program, or the script its `node`, `bun`, `deno` or `python` runs, is `claude`, `codex`, `gemini`, `opencode`, `aider`, `amp`, `cursor-agent`, `copilot` or `pi`. Agents Herdr already lists are left out, and so are an agent's own helper processes. `ps` runs when a program changes in a tmux pane or a Herdr terminal, and every 30 seconds otherwise.
- **Names and icons** come from Herdr's program table, as in its agents list. Detected agents have no status, since they report none.
- **Missing tmux** shows a note, and tmux is looked for again every 15 seconds. A tmux server that stops answering is asked again after 15 seconds.

[RECIPE.md](RECIPE.md) has the full rules.

## What it reads and runs

- **Reads:** the process list, through `ps`. Of each command line it keeps only which agent it is, such as `claude`; it never shows, stores or sends the arguments. From tmux: session names, window names, pane titles, pane positions, each pane's current program, and which session each client shows. From Herdr: its spaces, panes, terminals, agents and focus, and its list of known agents (`knownAgents()`, which Herdr answers by checking your shell), for names and icons. It reads no files.
- **Runs:** `tmux`, to list sessions, clients and panes, and on a click to switch a client, pick a window and pane, attach, or start a session. `ps`. `/bin/sh -c "command -v tmux"`, to find tmux. On macOS, and only from an agent's details dialog: `/bin/ps` for that one process, and `osascript` with a fixed script that brings the Terminal or iTerm2 tab on that terminal device to the front. macOS asks once for permission to control those apps.
- **Asks Herdr to:** focus a pane, make a tab or a space that attaches to tmux, show a space, open the details dialog, and post a notice when something fails. Nothing else, and never to close anything.
- **Stores:** the host space's id and which sections are folded, in the mod's storage in Herdr's folder. It makes no network requests.

## Compatibility

herdr-tmux uses only what upstream Herdr offers mods, as its `herdr.d.ts` and `AGENTS.md` describe them. It was tried with Herdr 0.1.18 on macOS, in a build from a fork of Herdr, and its `main.js` was type-checked against upstream Herdr's `herdr.d.ts`. On Herdr builds that can show mods in a side panel beside Files and Changes, the block works the same; it doesn't use that.

## More

- [RECIPE.md](RECIPE.md): the brief to rebuild herdr-tmux from scratch.
- [CHANGELOG.md](CHANGELOG.md): what changed in each version.
- [CONTRIBUTING.md](CONTRIBUTING.md): set up, run the checks, send a change.
- [SECURITY.md](SECURITY.md): report a vulnerability privately.
- [Apache License 2.0](LICENSE).
