# Security policy

## Supported versions

Only the newest version gets security fixes: the latest release, and the latest commit on `main` until a release follows it. If you use an older copy, update first and check whether the problem is still there.

## Report a vulnerability

Please report security problems privately. Do not open a public issue, pull request or discussion about them, because that shows the problem to everyone before a fix exists.

1. Go to the [Security tab](https://github.com/andrebras/herdr-tmux/security) of this repository.
2. Click **Report a vulnerability**. This opens a private report that only the maintainers can see.
3. Describe the problem, the steps to reproduce it, what an attacker could do with it, and the herdr-tmux, Herdr and tmux versions you used.

Please do not talk about the problem in public until a fix is released.

## What is in scope

herdr-tmux is a mod for the Herdr desktop app. Reports are welcome on anything that lets it do more than it should, for example:

- showing, storing or sending a command line's arguments, or anything else from the process list beyond an agent's name, its process id and its terminal device;
- running programs other than those listed below, running them with input that changes what they do, or making network requests;
- closing, killing or detaching a tmux session, a tmux client or a process;
- harm caused by a crafted tmux session name, window name, pane title or folder name, such as a folder that tmux reads as a format or a title that draws on the screen;
- bringing a terminal tab forward other than the one the agent runs in;
- exposing what it stores.

What herdr-tmux does, by design:

- **Reads** the process list through `ps`; of each command line it keeps only which agent it is. From tmux, session and window names, pane titles and positions, each pane's current program and which session each client shows. It reads no files.
- **Runs** `tmux` (on the default server: to list sessions, clients and panes; on a click, to switch a client, pick a window and pane, attach or start a session), `ps`, and `/bin/sh -c "command -v tmux"`. `ps` and `tmux` are found on the `PATH`, so a program of that name earlier on the `PATH` runs in their place, with the same rights as your shell. Names reach tmux as arguments, never through a shell, and a folder's `#` is escaped so tmux never reads it as a format. On macOS, from an agent's details dialog only: `/bin/ps` for that process, and `osascript` with a fixed script that takes the checked terminal device as its argument.
- **Asks Herdr** only to focus a pane, make a tab or a space that attaches to tmux, show a space, open its details dialog and post a notice.
- **Stores** two things in the mod's local storage, which Herdr keeps in its own folder: the host space's id, and which sections are folded.

Problems in Herdr itself, such as what Herdr lets mods run, belong to the Herdr project, and problems in tmux to the tmux project. Please report those there.
