// The real ps and tmux of the system the tests run on (macOS and Linux in CI): their output must
// be what the parsers expect. tmux runs on a private server in a temporary folder, never on
// yours, and is skipped where tmux isn't installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { PS_ARGS, parseTmuxPanes, paneCommands } from "../mods/herdr-tmux/discovery.js";
import { POLL_ARGS } from "../mods/herdr-tmux/poll.js";
import { parseSnapshot, newSessionArgs } from "../mods/herdr-tmux/tmux.js";

test("ps takes the mod's arguments and prints pid, parent, terminal and command line", () => {
  const out = execFileSync("ps", PS_ARGS, { encoding: "utf8" });
  const lines = out.split("\n").filter(Boolean);
  assert.ok(lines.length > 1);
  for (const line of lines) assert.match(line, /^\s*\d+\s+\d+\s+\S+\s+\S/);
  assert.ok(lines.some((line) => Number(line.trim().split(/\s+/)[0]) === process.pid));
});

const hasTmux = spawnSync("tmux", ["-V"]).status === 0;

test(
  "one poll reads a real tmux server's sessions, clients and panes",
  { skip: !hasTmux && "tmux isn't installed" },
  () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "herdr-tmux-")));
    // TMUX_TMPDIR moves the default server's socket into the temporary folder.
    const env = { ...process.env, TMUX_TMPDIR: dir, TMUX: "" };
    const tmux = (args) => execFileSync("tmux", args, { env, encoding: "utf8" });
    try {
      mkdirSync(join(dir, "acme-web"));
      const created = parseSnapshot(tmux(newSessionArgs(join(dir, "acme-web"), [])));
      assert.equal(created.sessions[0]?.name, "acme-web");
      tmux(["-L", "default", "new-session", "-d", "-s", "billing-api"]);
      const out = tmux(POLL_ARGS);
      const { sessions, clients } = parseSnapshot(out);
      assert.deepEqual(sessions.map((s) => s.name).sort(), ["acme-web", "billing-api"]);
      assert.ok(sessions.every((s) => s.socket.startsWith(dir)));
      assert.deepEqual(clients, []);
      const panes = [...parseTmuxPanes(out).values()].flat();
      assert.deepEqual(panes.map((p) => p.label).sort(), ["acme-web", "billing-api"]);
      // tmux titles a new pane with the computer's name: it must never show as a title.
      const host = hostname().toLowerCase();
      const short = host.split(".")[0];
      for (const p of panes) assert.ok(!p.titles.some((t) => [host, short].includes(t.toLowerCase())), p.titles.join());
      assert.equal(paneCommands(out).split(" ").length, 2);
    } finally {
      spawnSync("tmux", ["-S", join(dir, `tmux-${process.getuid?.() ?? 0}`, "default"), "kill-server"], { env });
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
