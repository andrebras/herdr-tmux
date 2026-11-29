# herdr-tmux

A block, and a popup the command palette opens, that list the local tmux server's sessions and the coding agents running outside Herdr's own agents list: in tmux panes, in Herdr panes whose agent doesn't report its status, or in other terminal apps. A click on a session shows it in a tmux client inside Herdr, or opens a tab that attaches to it; a click on an agent goes to its pane. It never closes or kills anything. macOS and Linux only.

![herdr-tmux](preview.png)

## What you see

- **The block:** fills its layout slot, background `chrome`, text 13px. Docked on its own it is 280px wide on the right of the window; it also fits in the sidebar's `sidebar-lists` column.
- **The popup:** the same view as the block, opened by the palette's "tmux sessions" (`mod.open {name: "herdr-tmux"}`) on every layout, Herdr's own included. A dialog 360 by 480, centered, background `popover`.
- **Header** (31px high, 16px left and 10px right padding, 11.5px, `dim`): "tmux" on the left. On the right, once tmux is found, a 26px square button with a 14px terminal icon (`mods/herdr-tmux/terminal.svg`), radius 6, `hover` background and `foreground` icon on hover. Its tooltip is "New tmux session here", or "New tmux session on this computer" while the shown space is on another machine.
- **The list** below scrolls (8px side padding, 14px at the bottom). Two sections, 8px apart:
  - **Sessions heading** (27px, 8px padding, 11px, `dim`, `foreground` on hover): an 11px chevron (down when open, right when folded), "Sessions", then the host space as "in Work", which has the tooltip "The space tmux opens in. Click to show it." and turns `foreground` on hover.
  - **Session rows** (30px, radius 7, 23px left and 8px right padding, 9px gap): a 14px terminal icon in `ansi6`, then the session name in `foreground`, cut with an ellipsis. The selected session is filled `selected`; others fill `hover` on hover. Tooltip "Open <name> in tmux".
  - **Detected agents heading:** as above, "Detected agents" followed by two spaces and the count when there are any.
  - **Group names** (11px, `dim`, 23px left padding, 4px above): the tmux session's name, the Herdr space's name, or "This computer".
  - **Agent rows** (30px, radius 7, 23px left and 8px right padding, 8px gap): the program's 16px icon (`svg` tinted `foreground` for a one-colour glyph, else `image`), the title (fills the row, `muted`, `foreground` when selected, ellipsis), and on the right in 11px `dim` the tmux position (`1.0`: window index and pane index) or, for another terminal app, its terminal device (`ttys004`). Selected: `selected` fill. Tooltip: program name · group · title (when it isn't the program name) · position or device.
- **Notes** (12px, `dim`, 12px by 4px padding): under Sessions, "Looking for tmux…" before tmux's first answer, "tmux isn't answering. Trying again…" while the tmux call fails, else "No tmux sessions. The terminal button above starts one." when there are none / "No agents running outside Herdr's own list." / "tmux isn't installed, so there are no sessions to list. Agents in other terminals still show." (in place of the Sessions section) / on Windows, the only content: "herdr-tmux works on macOS and Linux. It needs tmux and ps, which Windows doesn't have."
- **Details dialog** (an overlay of this same mod, kind `dialog`, 380 by 220, background `popover`, 16px padding, 9px gaps): the agent's name (15px semibold), "<group> · PID <pid> · <tty>" (12px `muted`), a help line (12px `dim`): "Bring the app that runs it to the front:" on macOS, "It runs in a terminal outside Herdr." elsewhere, replaced by progress or error text. At the bottom, buttons (9px by 6px padding, radius 6, `raised`, `hover` on hover): on macOS "Open in Terminal" and "Open in iTerm2", then "Close".

## How it behaves

- **Agent status:** detected agents have none (they don't report to Herdr), and the row shows none. Agents that report a status are in Herdr's own agents list and are left out here.
- **Polling:** a 250ms timer starts a poll when 1.5s have passed, only while `window()?.visible` and the platform is `macos` or `linux`. A poll runs one tmux call, then `ps` when due. It redraws only when the tmux binary, the missing or not-answering flag, the sessions or the detected agents changed.
- **Session click:** opens it (below). A click while another open runs waits for it; the terminal button while one runs does nothing.
- **Opening a session:** if the last poll knows the session, use it; otherwise poll again (and fail with "That tmux session has ended." if it's gone). Find tmux clients that are a Herdr terminal's foreground program (or the terminal itself) on this computer. Pick: the one in focus; else in the shown space, the last used first; else the last used; else one this mod started; else any. Its space becomes the host. With a client: `pane.focus` its pane at once, then one tmux call with `select-window`, `select-pane` (for an agent) and `switch-client -E -c <client> -t <session>` when needed. Without one: `select-window`/`select-pane` first for an agent, then `tab.new {name: "tmux", folder: home, argv, space: host, focus: true}`, or `space.new {name: "tmux", folder: home, argv, tab: "tmux", machine: ""}` with no host. `argv` is `/bin/sh -c 'unset TMUX; exec "$@"' herdr-tmux-client <tmux> -S <socket> attach-session -E -t <id>`. Then poll again. Errors become a `notify` with title "tmux" and level `error`.
- **New session:** folder: the shown space is on another machine → home; else the focused tmux pane's `#{pane_current_path}` when tmux is in focus, else the focused terminal's `cwd`, else the space's folder, else home. Name: the folder's last part with anything but letters, digits, `_` and `-` turned into `-`, else "shell"; `-2`, `-3`… when taken. `#` in the folder is doubled. Then it opens like a click.
- **Host:** the local space whose tab holds the picked client, else the remembered one while it exists. Kept in Herdr's shared state as `herdr-tmux.host`, so the block and the popup share it. A space named "tmux" is never the host by its name.
- **Selected session:** the session of the client whose Herdr terminal is focused (`focused().shown ?? focused().terminal`).
- **Selected agent:** from the tmux client in the focused terminal (directly, or the only client below that terminal's processes): the agent in its pane; else the only one in its window; else the only one in its session. Without tmux in focus: the agent whose Herdr pane is focused. After a click on a tmux or pane agent, that row is selected at once and stays so for up to 3s until focus agrees, and the next poll comes within 300ms.
- **Agent click:** tmux → open its session at its window and pane; a Herdr pane → `pane.focus`; else open the details dialog.
- **Reveal (macOS):** `/bin/ps -p <pid> -o tty=` must still give the same device, else "The agent has exited or moved to another terminal.". Then `osascript` with the fixed script and the device as its argument, 30s limit. "revealed" closes the dialog; "unavailable" says "Terminal isn't running." or "iTerm2 isn't running."; another answer says "No matching tab in that app."; a failure says "macOS could not switch to that app. Allow Herdr under Automation in System Settings.".
- **Popup:** "tmux sessions" in the palette opens it; running `mod.open` again, Escape, or a click beside it closes it (Herdr gives a dialog these). It polls like the block, while the window is on screen. A click on a session, on an agent in tmux, or the terminal button acts as in the block and closes the popup once that open has finished (worked or failed; when another click waits, after that one). A click on an agent in a Herdr pane or on the host space closes it at once; one on an agent in another terminal app opens the details dialog and closes the popup. Folding keeps it open.
- **Folding:** a heading click folds or unfolds its section; kept in shared state as `herdr-tmux.folded`, shared by the block and the popup. Each is read once from the copy's old `localStorage` (`host`, `folded`) when shared state has none, so an update keeps them.
- **Palette:** one entry, "tmux sessions", which runs `mod.open {name: "herdr-tmux"}`. There is no palette entry to start a session: it could only work while a copy is shown, so the terminal button in the block or the popup does that.
- **Command:** `herdr-app do herdr-tmux.new-session` (for scripts and screenshots) is handled by a `nextCommand()` loop in every copy, block and popup. Herdr sends a mod command to every shown copy at once, so the first copy to see it claims it in shared state (`herdr-tmux.claim`: the copy's random id and the time), and other copies leave it for 1s. One command starts one session. With no copy shown (Herdr's own layout, popup closed), nobody listens and the command does nothing.
- **Never:** closes, kills or detaches a session, a client or a process, and never shows or keeps a command line's arguments.

## Built from

- **Mod:** `mods/herdr-tmux/` with `mod.json`: `place: "right"`, `size: 280`, `title: "tmux"`, `overlay: {kind: "dialog", width: 360, height: 480}` (what `mod.open` opens), and one palette entry: "tmux sessions" (`mod.open` with `{name: "herdr-tmux"}`, words `tmux sessions agents`). No layout of its own. Beside `mods/`, a `keys.json` with the key it expects, `{"global": {"cmd-shift-b": "layout.toggle:tmux"}}`, and `install.sh`, which installs the mod, docks the block as `tmux` and offers that key (`ctrl-alt-b` on Linux, where `ctrl-shift-b` is the sidebar's).
- **Files:** `main.js` (the view and what talks to Herdr) and modules that import nothing from Herdr: `tmux.js` (session and client parsing, picking a client and the host, the tmux commands), `discovery.js` (`ps` and tmux pane parsing, agent recognition, selection), `poll.js` (the `Poller`: one tmux call, when to run `ps`, retries), `controller.js` (one poll or open at a time, the open queue, when to redraw, and the host, selection and agent rows the view draws), `open.js` (`openSession`: the whole open and new-session flow, with Herdr's functions passed in), `rows.js` (row text, groups, the click hold), `external.js` (the macOS reveal script), `shared.js` (the host and folds in shared state, the old `localStorage` read, and the command claim) and `mode.js` (whether a copy is the block, the popup or a details dialog, from its props). `details.js` draws the details dialog. Icons: `terminal.svg`, `chevron-down.svg` and `chevron-right.svg`.
- **Herdr functions:** `agents`, `checking`, `closeOverlay` (the popup and the dialog close themselves), `exec`, `focused`, `home`, `knownAgents`, `nextCommand`, `notify`, `openOverlay`, `panes`, `props`, `run`, `shared` (`new-menu.agents`, the New menu's last agent list, for names before `knownAgents` answers; and this mod's `herdr-tmux.*` keys), `setShared`, `spaces`, `terminals`, `theme`, `window`.
- **Commands:** `pane.focus {pane}`, `tab.new`, `space.new`, `space.select {id}`.
- **Programs:** `/bin/sh -c "command -v tmux"` (2s); tmux, 2s each: `-u -L default list-sessions -F "session\t#{session_id}\t#{pid}\t#{socket_path}\t#{session_name}" ; list-clients -F "client\t#{client_pid}\t#{session_id}\t#{client_name}" ; list-panes -a -F "<14 fields>" ; list-clients -F "client\t#{client_pid}\t#{pid}\t#{session_id}\t#{pane_id}\t#{window_id}"`, the open commands above, `new-session -d -P -F <session format> -c <folder> -s <name>` (4s) and `display-message -p -t <id> "#{pane_current_path}"`; `ps -xww -o pid= -o ppid= -o tty= -o args=` (2.5s); on macOS `/bin/ps` and `/usr/bin/osascript`.
- **Agents recognised:** `claude`, `claude-code`, `codex` (and its platform builds), `opencode`, `gemini`, `gemini-cli`, `aider`, `amp`, `cursor-agent`, `copilot`, `pi`, by the program's file name, or the script or `-m` module of `node`, `bun`, `deno` or `python`. A `.js`, `.cjs` or `.mjs` ending is dropped.

## Watch out

- Herdr's own layouts are read-only and get no docked mods: the block appears only on a personal layout; the palette's popup works everywhere. Herdr docks a mod the first time it scans its folder on such a layout; a mod copied while a shipped layout showed docks at the next scan (any save in the mod's folder).
- Installing it (an agent, or `install.sh`): on one of Herdr's own layouts, offer to copy it as `herdr-tmux-layout` (`layout.clone`, which switches to the copy). The layout then needs exactly one `herdr-tmux` block with the id `tmux`, a direct child of the root row, `size: {px: 280}`, no `props` and no `min` above 44: rename a block Herdr docked rather than adding a second. The palette's "Show or hide tmux panel" and the panel's collapse button hide and show it. The key is optional: ask first, with no as the default, because any edit makes `keys.json` the person's own and Herdr then stops adding its new default keys to it. Merge the repository's `keys.json` only after a yes. `layout.toggle:tmux` fails ("layout.toggle failed") without a node of that id.
- `install.sh` edits the layout file and `keys.json` as JSON, with node or, on macOS, `osascript -l JavaScript`: stock macOS has no jq and its `python3` may be a stub. It never writes a `keys.json` that doesn't exist, since Herdr writes its default keys only when the file is missing.
- Only processes with a terminal are kept from `ps`. In Herdr's engine, making an object for each of 2,000 processes takes longer than a frame, and no agent, shell or tmux client lacks a terminal.
- tmux's answer is compared with the last one, and parsed only when it changed.
- The pane format's fields are tab-separated and the session name is in the middle: split on tabs, never spaces. Session names may contain tabs: in the session lines the name is the rest of the line.
- Strip control characters from session names and titles before showing them.
- tmux titles a new pane with the computer's name: drop a title equal to `#{host}` or `#{host_short}` (any case), so the computer's name never shows as an agent's title.
- A tmux client in a Herdr terminal may be a child of the terminal's shell (`exec`-less wrappers): accept it only when it is the one client below that terminal.
- An agent's helper processes run the same program: skip a process whose ancestor has the same agent name.
- Leave out agents in a Herdr terminal that reports a status (`terminals()[].status`, or listed in `agents()`), unless the terminal runs a different agent.
- The attaching tab unsets `TMUX`, since Herdr's core may have been started from inside tmux, and tmux refuses to nest.
- `tab.new`/`space.new` run their argv without a shell: give tmux's full path (from `command -v`).
- Each copy is told apart by its props: `agentDetails` is a details dialog; otherwise `overlay` (which Herdr gives every overlay) is the popup; neither is the block.
- Herdr keeps a copy's `localStorage` by its props, so the popup's is not the block's: keep what both need in shared state. Every `setShared` redraws every mod, so write only when a value changes.
- Don't add a palette entry that sends `herdr-tmux.new-session`: a mod command needs a shown copy, and upstream Herdr has no way for a palette entry to open the popup with props or to run a mod command with no copy loaded, so on Herdr's own layouts it would silently do nothing.
- Close the popup after an open finishes, not at the click: closing a copy stops its tasks.
- The overlay opens this mod by its literal folder name: keep `MOD` in `main.js` in step with the folder.
- Herdr's agent navigation (`agent.next`/`prev`/`select`) can't include detected agents without a hook in Herdr. Don't call `setAgentOrder`: Herdr's agents list owns that order.
- `window()` is null during `herdr-app check`, and `checking()` is true: start no polling then.

## Done when

- `herdr-app check mods/herdr-tmux` passes.
- With Herdr open on its own "main" layout, `install.sh` and one Enter leave the window on `herdr-tmux-layout` with the block on the right, and `keys.json` unchanged; a y to the key question makes Cmd-Shift-B hide and show it.
- Running `install.sh` again changes nothing but the mod's files, and only after a yes.
- On a personal layout the block appears on the right; on Windows it shows only its note.
- On Herdr's own layout, "tmux sessions" in the palette opens the popup with the same sessions and agents; Escape closes it.
- A click on a session in the popup shows it and closes the popup; the block, when shown, keeps working.
- With the block and the popup both shown, one `herdr-app do herdr-tmux.new-session` starts one session; with only the popup open on Herdr's own layout, it starts one too.
- The palette has "tmux sessions" and no entry that starts a session.
- A section folded in the popup is folded in the block, and both name the same host space.
- With three tmux sessions on the default server, all three are listed; killing the server empties the list within 2 seconds.
- Clicking a session with no client in Herdr opens a "tmux" space attached to it; the heading then says "in tmux", and that session is selected.
- Clicking another session switches that same client, and the selection follows.
- Closing the tmux tab and clicking a session opens a new tab in the same space.
- The terminal button starts a session named after the focused folder and shows it.
- `claude` running in a tmux pane titled "Fix checkout totals" shows under its session with that title and its position; clicking it shows that pane.
- `codex` running in Terminal on macOS shows under "This computer" with its device; its dialog's "Open in Terminal" brings that tab forward.
- An agent that reports its status to Herdr does not show here.
- Without tmux installed, the tmux note shows and agents in other terminals still list.
