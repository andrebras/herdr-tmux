# Contributing to herdr-tmux

Thank you for helping. This guide explains how to set up the project, which checks a change must pass, and how to send it.

To report a security problem, do not open an issue: follow [SECURITY.md](SECURITY.md).

## Report a bug or ask for a feature

Open an issue and pick the bug report or the feature request form. Search the existing issues first, in case someone has reported it already. For anything bigger than a small fix, open an issue before you write code, so we can agree on the approach.

## Set up

You need:

- [Node.js](https://nodejs.org) 22.13 or newer. The exact version is pinned in `.tool-versions`, which version managers such as asdf and mise read.
- The [Herdr](https://herdr.dev) desktop app, to try the mod and to run `herdr-app check`. The unit tests run without it.
- [tmux](https://github.com/tmux/tmux), for the tests that run a real tmux server. They are skipped without it.

Then:

```sh
git clone https://github.com/andrebras/herdr-tmux.git
cd herdr-tmux
npm ci
```

`npm ci` installs the exact versions of the development tools listed in `package-lock.json`.

To try your change in Herdr, run `sh install.sh` from your copy, with Herdr open: it copies `mods/herdr-tmux` into Herdr's folder, as the [README](README.md#install) explains. Herdr reloads a mod when one of its files is saved.

## Checks

| Command                | What it does                                                                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`             | Runs the unit tests, and the tests against this system's real `ps` and `tmux`.                                                                                                                 |
| `npm run lint`         | Checks the code for common mistakes.                                                                                                                                                           |
| `npm run format`       | Formats the code, Markdown files included.                                                                                                                                                     |
| `npm run format:check` | Checks the formatting without changing anything.                                                                                                                                               |
| `npm run typecheck`    | Checks the types, `main.js` included, against the pinned Herdr type files in `types/`, and also against your installed Herdr's.                                                                |
| `bin/bench-herdr`      | Times the parsing inside Herdr, on 2,000 processes and 80 tmux panes: each poll (tmux's answer, agent matching and row text) under 16 ms, the process list under 50 ms. Skipped without Herdr. |
| `bin/ci`               | Runs everything above, and loads the mod with `herdr-app check` when Herdr is installed.                                                                                                       |

`herdr-app check` loads the mod in Herdr and reports any error. `bin/ci` runs it with a temporary Herdr folder, so your own setup is not touched.

GitHub's CI cannot run `herdr-app check`, because Herdr is not installed there. Run `bin/ci` on your own computer, and make sure it passes, before you open a pull request.

`main.js` is type-checked with TypeScript against Herdr's two type files, `herdr.d.ts` and `gpui-kit.d.ts`. `types/herdr-0.1.20/` holds a copy of the official Herdr 0.1.20 release's files, so this check runs everywhere, GitHub's CI included. Don't edit them: `bin/update-herdr-types <version>` downloads an official release, checks its sha256 checksum, and writes that version's files into `types/herdr-<version>/`; then point `pinned` in `bin/typecheck-herdr` at the new folder. Where Herdr is installed, `bin/typecheck-herdr` also checks `main.js` against the files your Herdr writes into its folder, and says which set failed. To check it against another folder holding both files, run `HERDR_TYPES=<folder> bin/typecheck-herdr`.

## Tests

`mods/herdr-tmux/main.js` holds the view and everything that talks to Herdr, with `details.js`, the details dialog. The other modules there import nothing from Herdr, so Node.js can test them: tmux sessions, clients and commands (`tmux.js`), agents found in the process list (`discovery.js`), what each poll runs and when (`poll.js`), the open queue, the redraw decision and what the view shows (`controller.js`, with Herdr's functions passed in), opening and starting sessions (`open.js`, with Herdr's functions passed in), row text and selection (`rows.js`) the macOS terminal reveal (`external.js`) and which form a copy is (`mode.js`), what the copies share (`shared.js`) the narrow strip (`strip.js`) and session marks and colours (`avatar.js`). Their tests are in `tests/`. `tests/system.test.mjs` runs this system's real `ps`, and `tmux` on a private server in a temporary folder.

When you change one of these modules, add or update a test in the same pull request. A bug fix comes with a test that fails without the fix. Use invented names in tests, such as `acme-web` or `billing-api`.

## Send a change

1. Create a branch from `main`. Never push to `main` directly: every change goes through a pull request.
2. Make your change, with tests where they apply.
3. Run `bin/ci` and fix anything it reports.
4. Update the [README](README.md) when you change what a person sees or can do, and [RECIPE.md](RECIPE.md) when you change how the block looks or behaves. Add a line to the `Unreleased` section of the [changelog](CHANGELOG.md) when the change is one people will notice.
5. Push your branch and open a pull request. Fill in the template: what the change is, why, what changed, how you tested it, and what the reviewer should look at.

Keep pull requests small: one change each. A small pull request is easier to review and quicker to merge. Split a large change into several pull requests that each work on their own.

## Commit messages

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org): a type, a colon, and a short description. Write them in lowercase, on a single line, with no body and no trailers.

```text
feat: show the session count in the heading
fix: keep the selection on the session in focus
docs: explain the host space
test: cover a tmux server that stops answering
```

Common types are `feat` (a new feature), `fix` (a bug fix), `docs` (documentation only), `test` (tests only), `refactor` (a code change that changes no behaviour) and `chore` (tooling and upkeep). Make each commit one change.

## Screenshots

A screenshot helps when a change alters what the block shows. Use invented session names, folders and agent titles in it, never your real ones, and never your user or computer name.

To make `preview.png` again, run Herdr on a scratch setup, with its own tmux server and process list, so your own stay untouched and out of the picture:

1. Make a scratch home, such as `/private/tmp/htp/home`, with a few invented folders (`code/acme-web`, `code/billing-api`, `notes`). Use a real path, not a symlink (on macOS `/tmp` is one). Keep it short: Herdr's socket path must stay under 104 bytes.
2. Give it a neutral shell and tmux setup: a `.zshrc` with `PROMPT='%1~ %# '`, a `.tmux.conf` with `set -g status-right ""` (tmux's status bar shows the computer's name), and a `.zprofile` that puts a scratch `bin` folder first on the `PATH`.
3. In that `bin` folder, add invented agents and a `ps` that shows only the scratch tmux server's processes, so agents running elsewhere on your computer don't appear: symlinks named `claude` and `codex` to `/bin/sleep`, and a `ps` script that runs `/bin/ps "$@"` and keeps the lines whose terminal is one of the scratch panes' (`tmux list-panes -a -F '#{pane_tty}'`, with the scratch `TMUX_TMPDIR`).
4. Set `HOME`, `HERDR_APP_HOME` (`$HOME/.config/herdr-app`), `XDG_STATE_HOME`, `HC_SESSION` and `TMUX_TMPDIR` (a scratch folder, which gives tmux a private default server) for everything below.
5. Start the sessions with `tmux new-session -d -s acme-web -c ~/code/acme-web` and so on, run `claude 86400` in one pane and `codex 86400` in another, and name those panes with `tmux select-pane -T "Fix checkout totals"`. Stop that server later with `tmux -S "$TMUX_TMPDIR/tmux-$(id -u)/default" kill-server`, never a bare `kill-server`.
6. Put `mods/herdr-tmux` in Herdr's folder, with a `shared.json` of `{"frame.welcomed": "skipped"}` so the first-run welcome stays closed. Start the window, then switch to a layout of your own with `herdr-app do layout.clone '{"name":"main","as":"my-layout"}'` and save one of the mod's files so Herdr docks it.
7. Run `herdr-app do herdr-tmux.new-session` to attach a client, `tmux switch-client` to pick the session to show, and `herdr-app do space.rename '{"name":"Work"}'`. The block polls only while the window is on screen, so bring it to the front.
8. Save the window with `herdr-app shot`, crop the PNG to the block, and look at it before you commit it. Quit with `herdr-app do app.quit`, with the same variables set.

## License

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE), the same license as the project.
