// install.sh, run against a temporary Herdr folder with a stand-in herdr-app first on the PATH.
// The stand-in records its calls and fakes status, layout.clone, layout.switch and check, so no
// test reaches a real Herdr. Answers to the script's questions come from a file of lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repo = join(import.meta.dirname, "..");
const script = join(repo, "install.sh");
const key = process.platform === "darwin" ? "cmd-shift-b" : "ctrl-alt-b";
const keyName = process.platform === "darwin" ? "Cmd-Shift-B" : "Ctrl-Alt-B";
const skip = process.platform === "win32" && "install.sh runs on macOS and Linux";

const STUB = `#!/usr/bin/env node
const fs = require("fs"), path = require("path");
const home = process.env.HERDR_APP_HOME, state = process.env.STUB_STATE;
const [cmd, ...args] = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify([cmd, ...args]) + "\\n");
const layoutFile = (name) => path.join(home, "layouts", name + ".json");
if (cmd === "status") {
  if (process.env.STUB_DOWN) { console.error("no Herdr window"); process.exit(1); }
  console.log(JSON.stringify({ zoom: 1, layout: fs.readFileSync(state, "utf8"), errors: [] }, null, 2));
} else if (cmd === "check") {
  if (!fs.existsSync(path.join(args[0], "mod.json"))) process.exit(1);
  console.log("check passed: " + args[0]);
} else if (cmd === "do" && args[0] === "layout.clone") {
  const { name, as } = JSON.parse(args[1]);
  if (fs.existsSync(layoutFile(as))) { console.log('{"error":"exists"}'); process.exit(1); }
  const settings = path.join(home, "settings.json");
  const saved = fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings, "utf8")).layouts ?? {} : {};
  if (saved[as]) { console.log('{"error":"has layout options"}'); process.exit(1); }
  const tree = { id: "", cloned_from: { name, version: "0.1.18" }, ...JSON.parse(fs.readFileSync(layoutFile(name), "utf8")) };
  fs.writeFileSync(layoutFile(as), JSON.stringify(tree, null, 2) + "\\n");
  fs.writeFileSync(state, as);
} else if (cmd === "do" && args[0] === "layout.switch") {
  fs.writeFileSync(state, JSON.parse(args[1]).name);
} else {
  process.exit(2);
}
`;

const MAIN = {
  id: "root",
  type: "row",
  titlebar: "none",
  children: [
    {
      id: "sidebar",
      type: "column",
      size: { px: 268 },
      children: [{ id: "spaces", type: "block", content: { mod: "spaces" } }],
    },
    { id: "work", type: "column", children: [{ id: "main", type: "block", content: { tab: "active" } }] },
  ],
};
const TERMINALS = {
  id: "root",
  type: "column",
  titlebar: "none",
  theme: "night",
  gap: 6,
  children: [
    { id: "tabs", type: "block", size: { px: 38 }, content: { mod: "terminals-bar" } },
    { id: "main", type: "block", content: { tab: "active" } },
  ],
};
// The shape of Herdr's main layout since its side sheet redesign: other mods than MAIN's.
const NEW_MAIN = {
  id: "root",
  type: "row",
  titlebar: "none",
  children: [
    { id: "sidebar", type: "block", size: { px: 240 }, content: { mod: "sheet-side" } },
    {
      id: "work",
      type: "column",
      children: [
        { id: "tabs", type: "block", size: { px: 40 }, content: { mod: "sheet-tabs" } },
        {
          id: "work-body",
          type: "row",
          children: [
            { id: "main", type: "block", content: { tab: "active" } },
            {
              id: "panel",
              type: "column",
              size: { px: 320 },
              children: [
                {
                  id: "panel-body",
                  type: "stack",
                  children: [
                    { id: "files", type: "block", content: { mod: "files" } },
                    { id: "changes", type: "block", content: { mod: "changes" } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};
const KEYS = {
  global: { "cmd-b": "layout.toggle:sidebar", "ctrl-shift-b": "layout.toggle:sidebar" },
  terminal: { "ctrl-shift-c": "terminal.copy", "ctrl-left": "send:\u001bb" },
};
const PANEL = { id: "tmux", type: "block", size: { px: 280 }, content: { mod: "herdr-tmux" } };

const text = (value) => JSON.stringify(value, null, 2) + "\n";

// A temporary home with Herdr's folder in it: layouts (by name), the shown one, keys.json.
function setup({ shown = "main", layouts = { main: MAIN }, keys = KEYS, mod = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "herdr-tmux-install-"));
  const home = join(dir, "home", ".config", "herdr-app");
  mkdirSync(join(home, "layouts"), { recursive: true });
  for (const [name, tree] of Object.entries(layouts)) writeFileSync(join(home, "layouts", `${name}.json`), text(tree));
  if (keys) writeFileSync(join(home, "keys.json"), text(keys));
  if (mod) {
    mkdirSync(join(home, "mods", "herdr-tmux"), { recursive: true });
    writeFileSync(join(home, "mods", "herdr-tmux", "mod.json"), "{}\n");
    writeFileSync(join(home, "mods", "herdr-tmux", "old.js"), "\n");
  }
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "herdr-app"), STUB);
  chmodSync(join(dir, "bin", "herdr-app"), 0o755);
  writeFileSync(join(dir, "state"), shown);
  return { dir, home };
}

// Runs install.sh (or pipes it into sh, as curl does) and answers its questions in order.
function install(ctx, answers = [], { piped = false, env = {}, shell = "sh" } = {}) {
  const answerFile = join(ctx.dir, "answers");
  writeFileSync(answerFile, answers.map((a) => a + "\n").join(""));
  writeFileSync(join(ctx.dir, "calls"), "");
  const options = {
    cwd: ctx.dir,
    encoding: "utf8",
    env: {
      PATH: `${join(ctx.dir, "bin")}:${process.env.PATH}`,
      HOME: join(ctx.dir, "home"),
      HERDR_APP_HOME: ctx.home,
      HERDR_TMUX_TTY: answerFile,
      STUB_STATE: join(ctx.dir, "state"),
      STUB_LOG: join(ctx.dir, "calls"),
      ...env,
    },
  };
  const result = piped
    ? spawnSync(shell, [], { ...options, input: readFileSync(script, "utf8") })
    : spawnSync(shell, [script], options);
  const calls = readFileSync(join(ctx.dir, "calls"), "utf8").split("\n").filter(Boolean).map(JSON.parse);
  return { ...result, calls, does: calls.filter((c) => c[0] === "do").map((c) => c.slice(1)) };
}

const read = (ctx, file) => JSON.parse(readFileSync(join(ctx.home, file), "utf8"));
const panels = (n) => [...(n.content?.mod === "herdr-tmux" ? [n] : []), ...(n.children ?? []).flatMap(panels)];
const clean = (ctx) => rmSync(ctx.dir, { recursive: true, force: true });

test(
  "on Herdr's own layout, yes copies it, docks the panel and installs the mod; a second yes binds the key",
  { skip },
  () => {
    const ctx = setup();
    try {
      const run = install(ctx, ["y", "y"]);
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.does, [["layout.clone", '{"name":"main","as":"herdr-tmux-layout"}']]);
      const tree = read(ctx, "layouts/herdr-tmux-layout.json");
      assert.deepEqual(tree.children.at(-1), PANEL);
      assert.equal(panels(tree).length, 1);
      assert.equal(tree.titlebar, "none");
      assert.deepEqual(read(ctx, "layouts/main.json"), MAIN);
      assert.ok(existsSync(join(ctx.home, "mods", "herdr-tmux", "main.js")));
      assert.ok(run.calls.some((c) => c[0] === "check" && c[1] === join(ctx.home, "mods", "herdr-tmux")));
      assert.deepEqual(read(ctx, "keys.json"), {
        ...KEYS,
        global: { ...KEYS.global, [key]: "layout.toggle:tmux" },
      });
      assert.match(run.stdout, /This edits your keys\.json, and Herdr stops adding its new default shortcuts/);
      assert.match(run.stdout, new RegExp(`${keyName} hides and shows the panel; type 'tmux sessions' in the palette`));
    } finally {
      clean(ctx);
    }
  },
);

test("the shortcut is offered with No as the default, and a no says how to add it by hand", { skip }, () => {
  for (const answers of [["y"], ["y", "n"]]) {
    const ctx = setup();
    try {
      const run = install(ctx, answers);
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, new RegExp(`Add ${keyName} to hide and show the panel\\?.*\\[y/N\\]`));
      assert.deepEqual(read(ctx, "keys.json"), KEYS);
      assert.match(run.stdout, new RegExp(`put "${key}": "layout.toggle:tmux" in the "global" part of`));
      assert.match(run.stdout, /Type 'Show or hide tmux panel' in the palette, or use the panel's collapse button/);
      assert.deepEqual(read(ctx, "layouts/herdr-tmux-layout.json").children.at(-1), PANEL);
    } finally {
      clean(ctx);
    }
  }
});

test("on Herdr's own layout, no installs the mod and leaves the layout and keys alone", { skip }, () => {
  const ctx = setup();
  try {
    const run = install(ctx, ["n"]);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(run.does, []);
    assert.ok(!existsSync(join(ctx.home, "layouts", "herdr-tmux-layout.json")));
    assert.ok(existsSync(join(ctx.home, "mods", "herdr-tmux", "main.js")));
    assert.deepEqual(read(ctx, "keys.json"), KEYS);
    assert.match(run.stdout, /Type 'tmux sessions' in the palette for the popup\./);
  } finally {
    clean(ctx);
  }
});

test("a copy of a column layout gets a row around it, with the panel on the right", { skip }, () => {
  const ctx = setup({ shown: "terminals", layouts: { terminals: TERMINALS } });
  try {
    const run = install(ctx, ["y"]);
    assert.equal(run.status, 0, run.stderr);
    const tree = read(ctx, "layouts/herdr-tmux-layout.json");
    assert.equal(tree.type, "row");
    assert.equal(tree.id, "root");
    assert.equal(tree.theme, "night");
    assert.equal(tree.titlebar, "none");
    assert.deepEqual(tree.children[0], { id: "root-body", type: "column", gap: 6, children: TERMINALS.children });
    assert.deepEqual(tree.children[1], PANEL);
  } finally {
    clean(ctx);
  }
});

test("when herdr-tmux-layout exists already, it asks to switch to it", { skip }, () => {
  const ctx = setup({ layouts: { main: MAIN, "herdr-tmux-layout": MAIN } });
  try {
    const run = install(ctx, ["y"]);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Switch to herdr-tmux-layout/);
    assert.deepEqual(run.does, [["layout.switch", '{"name":"herdr-tmux-layout"}']]);
    assert.deepEqual(read(ctx, "layouts/herdr-tmux-layout.json").children.at(-1), PANEL);
  } finally {
    clean(ctx);
  }
});

test("a herdr-tmux-layout copied from an older Herdr layout is copied again, keeping the old one", { skip }, () => {
  const old = { ...MAIN, children: [...MAIN.children, PANEL] };
  const ctx = setup({ layouts: { main: NEW_MAIN, "herdr-tmux-layout": old, "herdr-tmux-layout-old": MAIN } });
  mkdirSync(join(ctx.home, "layouts", ".state"));
  writeFileSync(join(ctx.home, "layouts", ".state", "herdr-tmux-layout.json"), '{"clicks":1}\n');
  try {
    const run = install(ctx, ["y", "n"]);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /copied from an older version/);
    assert.match(run.stdout, /kept as herdr-tmux-layout-old-2/);
    assert.deepEqual(run.does, [["layout.clone", '{"name":"main","as":"herdr-tmux-layout"}']]);
    assert.deepEqual(read(ctx, "layouts/herdr-tmux-layout-old-2.json"), old);
    assert.deepEqual(read(ctx, "layouts/.state/herdr-tmux-layout-old-2.json"), { clicks: 1 });
    assert.deepEqual(read(ctx, "layouts/herdr-tmux-layout-old.json"), MAIN);
    const tree = read(ctx, "layouts/herdr-tmux-layout.json");
    assert.deepEqual(tree.cloned_from, { name: "main", version: "0.1.18" });
    assert.deepEqual(tree.children.at(-1), PANEL);
    assert.equal(panels(tree).length, 1);
    assert.deepEqual(tree.children.slice(0, -1), NEW_MAIN.children);
  } finally {
    clean(ctx);
  }
});

test("a copy made again takes the old copy's saved options along with it", { skip }, () => {
  const old = { ...MAIN, children: [...MAIN.children, PANEL] };
  const ctx = setup({ layouts: { main: NEW_MAIN, "herdr-tmux-layout": old } });
  writeFileSync(
    join(ctx.home, "settings.json"),
    text({ zoom: 1, layouts: { "herdr-tmux-layout": { pane_gaps: "8" } } }),
  );
  try {
    const run = install(ctx, ["y", "n"]);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(read(ctx, "settings.json"), { zoom: 1, layouts: { "herdr-tmux-layout-old": { pane_gaps: "8" } } });
    assert.deepEqual(read(ctx, "layouts/herdr-tmux-layout-old.json"), old);
    assert.equal(panels(read(ctx, "layouts/herdr-tmux-layout.json")).length, 1);
  } finally {
    clean(ctx);
  }
});

test("when Herdr refuses the new copy, the old copy is put back as it was", { skip }, () => {
  const old = { ...MAIN, children: [...MAIN.children, PANEL] };
  const ctx = setup({ layouts: { main: NEW_MAIN, "herdr-tmux-layout": old } });
  writeFileSync(
    join(ctx.dir, "bin", "herdr-app"),
    STUB.replace(
      'if (cmd === "status")',
      'if (cmd === "do" && args[0] === "layout.clone") { console.log(\'{"error":"no"}\'); process.exit(1); }\nif (cmd === "status")',
    ),
  );
  try {
    const run = install(ctx, ["y"]);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /put back as it was/);
    assert.deepEqual(read(ctx, "layouts/herdr-tmux-layout.json"), old);
    assert.ok(!existsSync(join(ctx.home, "layouts", "herdr-tmux-layout-old.json")));
  } finally {
    clean(ctx);
  }
});

test("saying no to a new copy offers the old one, as before", { skip }, () => {
  const old = { ...MAIN, children: [...MAIN.children, PANEL] };
  const ctx = setup({ layouts: { main: NEW_MAIN, "herdr-tmux-layout": old } });
  try {
    const run = install(ctx, ["n", "y", "n"]);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Switch to herdr-tmux-layout/);
    assert.deepEqual(run.does, [["layout.switch", '{"name":"herdr-tmux-layout"}']]);
    assert.deepEqual(read(ctx, "layouts/herdr-tmux-layout.json"), old);
    assert.ok(!existsSync(join(ctx.home, "layouts", "herdr-tmux-layout-old.json")));
  } finally {
    clean(ctx);
  }
});

test("a herdr-tmux-layout that has every mod of Herdr's layout is not copied again", { skip }, () => {
  const mine = { ...NEW_MAIN, children: [...NEW_MAIN.children, PANEL] };
  const ctx = setup({ layouts: { main: NEW_MAIN, "herdr-tmux-layout": mine } });
  try {
    const run = install(ctx, ["y", "n"]);
    assert.equal(run.status, 0, run.stderr);
    assert.doesNotMatch(run.stdout, /older version/);
    assert.deepEqual(run.does, [["layout.switch", '{"name":"herdr-tmux-layout"}']]);
  } finally {
    clean(ctx);
  }
});

test("on Herdr's new main layout, the panel docks on the right of the root row", { skip }, () => {
  const ctx = setup({ layouts: { main: NEW_MAIN } });
  try {
    const run = install(ctx, ["y", "n"]);
    assert.equal(run.status, 0, run.stderr);
    const tree = read(ctx, "layouts/herdr-tmux-layout.json");
    assert.deepEqual(tree.children.at(-1), PANEL);
    assert.deepEqual(tree.children.slice(0, -1), NEW_MAIN.children);
  } finally {
    clean(ctx);
  }
});

test("a personal layout with a panel Herdr docked gets it named tmux, never a second one", { skip }, () => {
  const docked = { id: "b1f2", type: "block", size: { px: 280 }, content: { mod: "herdr-tmux", props: null } };
  const mine = { ...MAIN, children: [...MAIN.children, docked] };
  for (const [answer, id] of [
    ["y", "tmux"],
    ["n", "b1f2"],
  ]) {
    const ctx = setup({ shown: "mine", layouts: { mine } });
    try {
      const run = install(ctx, [answer, answer]);
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, /Name it "tmux"/);
      const tree = read(ctx, "layouts/mine.json");
      const renamed = { ...docked, id, content: { mod: "herdr-tmux" } };
      assert.deepEqual(panels(tree), [answer === "y" ? renamed : docked]);
      assert.equal(read(ctx, "keys.json").global[key], answer === "y" ? "layout.toggle:tmux" : undefined);
    } finally {
      clean(ctx);
    }
  }
});

test("a personal layout without the panel gets it after a yes, and stays as it was after a no", { skip }, () => {
  for (const answer of ["y", "n"]) {
    const ctx = setup({ shown: "mine", layouts: { mine: MAIN } });
    try {
      const run = install(ctx, [answer]);
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, /Add the tmux panel to the right of your layout "mine"/);
      assert.deepEqual(
        read(ctx, "layouts/mine.json"),
        answer === "y" ? { ...MAIN, children: [...MAIN.children, PANEL] } : MAIN,
      );
    } finally {
      clean(ctx);
    }
  }
});

test("a personal layout that uses the id tmux for something else is left alone", { skip }, () => {
  const mine = { ...MAIN, children: [{ ...MAIN.children[0], id: "tmux" }, MAIN.children[1]] };
  const ctx = setup({ shown: "mine", layouts: { mine } });
  try {
    const run = install(ctx, []);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(read(ctx, "layouts/mine.json"), mine);
    assert.match(run.stdout, /already uses the name "tmux" for something else/);
    assert.deepEqual(read(ctx, "keys.json"), KEYS);
  } finally {
    clean(ctx);
  }
});

test("an installed mod is replaced after a yes and kept after a no", { skip }, () => {
  for (const [answer, kept] of [
    ["y", false],
    ["n", true],
  ]) {
    const ctx = setup({ shown: "mine", layouts: { mine: MAIN }, mod: true });
    try {
      const run = install(ctx, [answer, "y"]);
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, /already installed\. Replace it/);
      assert.equal(existsSync(join(ctx.home, "mods", "herdr-tmux", "old.js")), kept);
      assert.equal(existsSync(join(ctx.home, "mods", "herdr-tmux", "main.js")), !kept);
      assert.equal(
        run.calls.some((c) => c[0] === "check"),
        !kept,
      );
    } finally {
      clean(ctx);
    }
  }
});

test("a key that does something else is replaced only after a yes", { skip }, () => {
  const keys = { global: { ...KEYS.global, [key]: "app.help" }, terminal: { [key]: "terminal" } };
  for (const answer of ["n", "y"]) {
    const ctx = setup({ keys });
    try {
      const run = install(ctx, ["y", answer]);
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, new RegExp(`${keyName} already runs "app.help"`));
      assert.match(run.stdout, /also set in the terminal part of keys\.json/);
      const global = read(ctx, "keys.json").global;
      assert.equal(global[key], answer === "y" ? "layout.toggle:tmux" : "app.help");
      assert.equal(global["cmd-b"], "layout.toggle:sidebar");
    } finally {
      clean(ctx);
    }
  }
});

test("a second run changes nothing and asks only about replacing the mod", { skip }, () => {
  const ctx = setup();
  try {
    assert.equal(install(ctx, ["y", "y"]).status, 0);
    const before = ["layouts/herdr-tmux-layout.json", "keys.json"].map((f) => readFileSync(join(ctx.home, f), "utf8"));
    const run = install(ctx, ["y"]);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(run.does, []);
    assert.equal(run.stdout.match(/\[[Yy]\/[Nn]\]/g)?.length, 1);
    const after = ["layouts/herdr-tmux-layout.json", "keys.json"].map((f) => readFileSync(join(ctx.home, f), "utf8"));
    assert.deepEqual(after, before);
  } finally {
    clean(ctx);
  }
});

test("piped into sh, it installs the mod from the release archive", { skip }, () => {
  const ctx = setup();
  try {
    const archive = join(ctx.dir, "release");
    mkdirSync(join(archive, "herdr-tmux-0.2.0", "mods"), { recursive: true });
    cpSync(join(repo, "mods", "herdr-tmux"), join(archive, "herdr-tmux-0.2.0", "mods", "herdr-tmux"), {
      recursive: true,
    });
    writeFileSync(join(archive, "herdr-tmux-0.2.0", "mods", "herdr-tmux", "from-archive"), "");
    spawnSync("tar", ["-czf", join(ctx.dir, "release.tar.gz"), "-C", archive, "herdr-tmux-0.2.0"]);
    const run = install(ctx, ["y"], { piped: true, env: { HERDR_TMUX_TARBALL: `file://${ctx.dir}/release.tar.gz` } });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(existsSync(join(ctx.home, "mods", "herdr-tmux", "from-archive")));
    assert.deepEqual(read(ctx, "layouts/herdr-tmux-layout.json").children.at(-1), PANEL);
  } finally {
    clean(ctx);
  }
});

test("without Herdr running, or without Herdr, it stops before changing anything", { skip }, () => {
  const ctx = setup();
  try {
    let run = install(ctx, ["y"], { env: { STUB_DOWN: "1" } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Herdr isn't running\. Open Herdr, then run this again\./);
    rmSync(join(ctx.dir, "bin", "herdr-app"));
    run = spawnSync("sh", [script], {
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", HOME: join(ctx.dir, "home"), HERDR_APP_HOME: ctx.home },
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Herdr isn't installed/);
    assert.ok(!existsSync(join(ctx.home, "mods")));
    assert.deepEqual(read(ctx, "keys.json"), KEYS);
  } finally {
    clean(ctx);
  }
});

test("without a terminal to ask, it takes each question's default", { skip }, () => {
  const ctx = setup({ keys: { global: { [key]: "app.help" } } });
  try {
    const run = install(ctx, [], { env: { HERDR_TMUX_TTY: join(ctx.dir, "no-such-tty") } });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(read(ctx, "layouts/herdr-tmux-layout.json").children.at(-1), PANEL);
    assert.equal(read(ctx, "keys.json").global[key], "app.help");
  } finally {
    clean(ctx);
  }
});

// The same edits through macOS's osascript, used where node isn't installed, and through dash,
// the sh of Debian and Ubuntu.
for (const [name, options, skipIt] of [
  ["osascript's JavaScript", { env: { HERDR_TMUX_JSON: "jxa" } }, process.platform !== "darwin" && "macOS only"],
  ["dash", { shell: "dash" }, spawnSync("dash", ["-c", "exit 0"]).status !== 0 && "dash isn't installed"],
]) {
  test(`with ${name}, the files come out the same as with node and sh`, { skip: skip || skipIt }, () => {
    const results = [{}, options].map((opts) => {
      const ctx = setup({ shown: "terminals", layouts: { terminals: TERMINALS } });
      try {
        const run = install(ctx, ["y", "y"], opts);
        assert.equal(run.status, 0, run.stderr);
        return ["layouts/herdr-tmux-layout.json", "keys.json"].map((f) => readFileSync(join(ctx.home, f), "utf8"));
      } finally {
        clean(ctx);
      }
    });
    assert.deepEqual(results[1], results[0]);
  });
}

test(
  "install.sh passes shellcheck",
  { skip: skip || (spawnSync("shellcheck", ["-V"]).status !== 0 && "no shellcheck") },
  () => {
    const run = spawnSync("shellcheck", [script], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stdout);
  },
);
