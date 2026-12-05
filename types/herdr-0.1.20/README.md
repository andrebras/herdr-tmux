# Herdr 0.1.20 type files

The type files of the official Herdr 0.1.20 release. `bin/typecheck-herdr` type-checks `mods/herdr-tmux/main.js` against them on every computer, GitHub's CI (continuous integration) included, where Herdr isn't installed.

Do not edit these files. To refresh them, or to add another version, run `bin/update-herdr-types <version>`.

## Where they came from

- `gpui-kit.d.ts`: written by the release's own binary with `herdr-app types <empty folder>`, run with a temporary home. Herdr generates this file; it isn't in Herdr's source.
- `herdr.d.ts`: `defaults/herdr.d.ts` in Herdr's source at tag `v0.1.20`, commit `4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e`. The binary has this file built in rather than writing it with `types`; the script checked that the binary holds exactly this text.
- Archive: https://releases.herdr.dev/app/0.1.20/herdr-app-macos-aarch64.tar.gz
- sha256 (a fingerprint of the archive's bytes): `1b674decb1bd4b755f9edb946306ea1ea2e5cb8594ffecc1fe9f1b84073e7cfb`. It matches the release's `manifest.json` on the same server, so it proves the download is complete and unchanged, not who made it.

## Licence

Herdr (https://github.com/herdrdev/herdr-app) and the gpui-kit it vendors are licensed under the Apache License 2.0. These files are copied unchanged from that project.
