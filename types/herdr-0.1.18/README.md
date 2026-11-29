# Herdr 0.1.18 type files

The type files of the official Herdr 0.1.18 release. `bin/typecheck-herdr` type-checks `mods/herdr-tmux/main.js` against them on every computer, GitHub's CI (continuous integration) included, where Herdr isn't installed.

Do not edit these files. To refresh them, or to add another version, run `bin/update-herdr-types <version>`.

## Where they came from

- `gpui-kit.d.ts`: written by the release's own binary with `herdr-app types <empty folder>`, run with a temporary home. Herdr generates this file; it isn't in Herdr's source.
- `herdr.d.ts`: `defaults/herdr.d.ts` in Herdr's source at tag `v0.1.18`, commit `9a9ae13d998e6ed74c76e8eb13bdeb2e1420f50c`. The binary has this file built in rather than writing it with `types`; the script checked that the binary holds exactly this text.
- Archive: https://releases.herdr.dev/app/0.1.18/herdr-app-macos-aarch64.tar.gz
- sha256 (a fingerprint of the archive's bytes): `fd646b4a6db2c3e9b4700be7d10153440cb799c960b082d4ab60a5fd63f9372a`. It matches the release's `manifest.json` on the same server, so it proves the download is complete and unchanged, not who made it.

## Licence

Herdr (https://github.com/herdrdev/herdr-app) and the gpui-kit it vendors are licensed under the Apache License 2.0. These files are copied unchanged from that project.
