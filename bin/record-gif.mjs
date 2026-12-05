// Records the frames of demo.gif: the herdr-tmux panel in a throwaway Herdr window, beside a
// tmux client, while you click through five steps, guided here one at a time.
//
//   bin/record-gif                  record: prints the folder that holds the frames
//   bin/record-gif --encode DIR     turn DIR's frames into demo.gif (--out FILE writes elsewhere)
//   bin/record-gif --still          take preview.png's picture: no clicks, prints where it is
//   bin/record-gif --test           do the steps without clicks, to test the recorder end to end;
//                                   its frames are marked, and --encode refuses them
//
// --crop X,Y,W,H (with --encode or --still) picks another part of the window, in pixels.
//
// Look at every frame before you encode them: the GIF is public.
//
// Nothing here touches your own Herdr, tmux or shell setup:
// - The app runs on a throwaway home (HERDR_APP_HOME), with a core session (HC_SESSION) and a
//   state folder of its own, so it opens a second window and never touches your window, your
//   spaces or your terminals. Only the app and the core this started are stopped.
// - HOME is a throwaway folder too, with a plain shell prompt and tmux setup, so the frames
//   show neither your computer's name nor your folders.
// - The mod always asks tmux's default server (`-L default`). tmux keeps that server's socket
//   in TMUX_TMPDIR, so a throwaway TMUX_TMPDIR gives the window a private default server with
//   invented sessions. Your own server is never asked to change anything, and only the
//   private one is stopped, by its socket.
// - The mod reads the process list with `ps`. A `ps` first on the throwaway PATH lists only
//   the private server's panes, so the agents running elsewhere on your computer stay out.
//   The invented agents are `sleep`, run under the names claude and codex.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const GIF = path.join(ROOT, "demo.gif");
// The window, in points; frames have twice as many pixels on a Retina screen.
const WIDTH = 928;
const HEIGHT = 400;
// The part of a frame the GIF shows (the tab and the tmux list), and the part preview.png shows
// (the list), in pixels at 2x: x, y, width, height.
const GIF_CROP = [536, 0, 1320, 800];
const STILL_CROP = [1320, 26, 560, 604];
// The caption band under each frame, in pixels.
const CAPTION_HEIGHT = 90;
const GIF_LIMIT = 1_000_000;
// How often a frame is taken, and the longest any one frame is shown in the GIF.
const EVERY = 600;
const LONGEST = 3500;
// Marks the frames of a --test run.
const TESTED = "TEST-RUN";
// Your environment's own Herdr, tmux, shell, Claude Code and agent settings stay out.
const INHERITED = /^(HERDR_|HC_|TMUX|XDG_|ZDOTDIR|CLAUDE|AI_AGENT|ORCA_|WORKMUX)/;

// The demo's tmux sessions: folder, windows (name and, for an agent, its program and title).
const SESSIONS = [
  {
    name: "acme-web",
    windows: [{ name: "web" }, { name: "claude", agent: "claude", title: "Fix checkout totals" }],
  },
  {
    name: "billing-api",
    windows: [{ name: "api" }, { name: "codex", agent: "codex", title: "Add invoice export" }],
  },
  { name: "notes", windows: [{ name: "notes" }] },
];

// The five steps: the caption under the frames, what you do, what a --test run does instead,
// and how the recorder sees it is done, so no key needs pressing here.
const STEPS = [
  {
    caption: "Click a session to show it",
    ask: "Click billing-api in the tmux list on the right.",
    test: (r) => r.tmux("switch-client", "-c", r.client(), "-t", "billing-api"),
    done: (r) => r.shown().session === "billing-api",
  },
  {
    caption: "Jump to an agent's pane",
    ask: "Click Fix checkout totals, under Detected agents.",
    test: (r) => r.tmux("select-window", "-t", "acme-web:1", ";", "switch-client", "-c", r.client(), "-t", "acme-web"),
    done: (r) => r.shown().session === "acme-web" && r.shown().window === "1",
  },
  {
    caption: "Start a session in this folder",
    ask: "Click the terminal button (>_) at the top right of the tmux list.",
    test: (r) => r.do("herdr-tmux.new-session"),
    done: (r) => r.sessions().includes("acme-web-2"),
  },
  {
    caption: "Collapse to a strip of icons",
    ask: "Click the collapse button, right of the terminal button.",
    test: (r) => r.do("layout.resize", { id: "tmux", px: 44 }),
    done: (r) => r.width() < 160,
  },
  {
    caption: "Expand it back",
    ask: "Click the expand button at the top of the strip.",
    test: (r) => r.do("layout.resize", { id: "tmux", px: 280 }),
    done: (r) => r.width() >= 160,
  },
];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function fail(message) {
  throw new Error(`bin/record-gif: ${message}`);
}

function which(name) {
  const r = spawnSync("sh", ["-c", 'command -v "$0"', name], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

// Session names on your own default tmux server, only read, to check they never change.
function ownSessions() {
  const r = spawnSync("tmux", ["list-sessions", "-F", "#{session_name}"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout : "";
}

class Recorder {
  constructor(env, tools, frames, test) {
    this.tools = tools;
    this.frames = frames;
    this.test = test;
    // Sockets live under the throwaway folder, and a socket path must stay under 104 bytes:
    // a short folder in /tmp, by its real path (on macOS /tmp is a symlink).
    this.short = fs.realpathSync(fs.mkdtempSync("/tmp/hgt-"));
    this.home = path.join(this.short, "home");
    this.app = path.join(this.short, "app");
    this.bin = path.join(this.short, "bin");
    this.session = `hgt-${process.pid}`;
    this.socket = path.join(this.short, "tmux", `tmux-${process.getuid()}`, "default");
    this.shots = [];
    this.left = 0;
    this.step = 0;
    this.env = {
      ...env,
      HOME: this.home,
      SHELL: "/bin/zsh",
      PATH: `${this.bin}:${env.PATH}`,
      HERDR_APP_HOME: this.app,
      HERDR_APP_NO_SOUND: "1",
      HERDR_TELEMETRY: "0",
      HC_SESSION: this.session,
      XDG_STATE_HOME: path.join(this.short, "state"),
      TMUX_TMPDIR: path.join(this.short, "tmux"),
    };
    // A frame whose terminal shows a path in your home folder, your computer's name or an
    // email address is left out.
    const host = os
      .hostname()
      .split(".")[0]
      .replace(/[^\w-]/g, "");
    this.private = new RegExp(`/Users/|[\\w.+-]+@[\\w-]+\\.\\w${host ? `|\\b${host}\\b` : ""}`, "i");
  }

  run(program, args, options = {}) {
    const r = spawnSync(program, args, { env: this.env, encoding: "utf8", timeout: 40_000, ...options });
    if (r.status !== 0) fail(`${path.basename(program)} ${args[0]} failed: ${r.stderr || r.error}`);
    return r.stdout;
  }

  do(command, args) {
    return this.run(this.tools.app, ["do", command, ...(args === undefined ? [] : [JSON.stringify(args)])]);
  }

  // The private tmux server, always by its socket.
  tmux(...args) {
    return this.run(this.tools.tmux, ["-S", this.socket, ...args]);
  }

  sessions() {
    return this.tmux("list-sessions", "-F", "#{session_name}").trim().split("\n");
  }

  // The tmux client in the window's terminal.
  client() {
    return this.tmux("list-clients", "-F", "#{client_name}").trim().split("\n")[0] || fail("no tmux client attached");
  }

  // The session and window the client shows.
  shown() {
    const r = spawnSync(
      this.tools.tmux,
      ["-S", this.socket, "list-clients", "-F", "#{session_name}\t#{window_index}"],
      {
        env: this.env,
        encoding: "utf8",
      },
    );
    const [session, window] = (r.stdout ?? "").split("\n")[0].split("\t");
    return { session, window };
  }

  // The panel's width in points: the collapse button resizes it, and Herdr keeps a resized
  // node's size in the layout's state file. Before any resize, the layout's own 280.
  width() {
    try {
      const state = path.join(this.app, "layouts", ".state", "herdr-tmux-layout.json");
      const px = JSON.parse(fs.readFileSync(state, "utf8")).nodes?.tmux?.size?.px;
      return typeof px === "number" ? px : 280;
    } catch {
      return 280;
    }
  }

  // The window's terminal, as text.
  screen() {
    const r = spawnSync(this.tools.hc, ["read", this.terminal], { env: this.env, encoding: "utf8", timeout: 20_000 });
    return r.status === 0 ? r.stdout : "";
  }

  // The throwaway home, shell and tools: a plain prompt, tmux's status bar without the
  // computer's name, the app light and quiet, and the invented agents and `ps`.
  seed() {
    for (const dir of [this.home, this.app, this.bin, path.dirname(this.socket)]) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    for (const { name } of SESSIONS) fs.mkdirSync(path.join(this.home, name));
    // /etc/zprofile puts the system folders first on the PATH; .zprofile puts the throwaway
    // bin back in front, for the shells the app reads its environment from.
    const files = {
      ".zprofile": `export PATH="${this.bin}:$PATH"\nexport TMUX_TMPDIR="${this.env.TMUX_TMPDIR}"\n`,
      ".zshrc": "PROMPT='%1~ %# '\nunset HISTFILE\n",
      ".tmux.conf": 'set -g status-left-length 20\nset -g status-right ""\n',
    };
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(this.home, name), text);
    for (const agent of ["claude", "codex"]) fs.symlinkSync("/bin/sleep", path.join(this.bin, agent));
    // Only the private server's panes, and only for the mod's own `ps` call. Touches a file
    // when used, so the recorder knows the mod reads this one and not /bin/ps.
    const ps = [
      "#!/bin/sh",
      `touch "${path.join(this.short, "ps-used")}"`,
      'case "$*" in *args=*) ;; *) exec /bin/ps "$@" ;; esac',
      `ttys=$("${this.tools.tmux}" -S "${this.socket}" list-panes -a -F '#{pane_tty}' 2>/dev/null | sed 's|^/dev/||' | tr '\\n' ' ')`,
      `/bin/ps "$@" | awk -v ttys=" $ttys" 'index(ttys, " " $3 " ")'`,
      "",
    ];
    fs.writeFileSync(path.join(this.bin, "ps"), ps.join("\n"), { mode: 0o755 });
    const version = this.run(this.tools.app, ["--version"]).trim().split(/\s+/).pop();
    const app = {
      "settings.json": { appearance: "light", sounds: { enabled: false } },
      "shared.json": { "frame.welcomed": "skipped" },
      "update-notes.json": { last_run: version, presented: [] },
      "window.json": { state: "windowed", bounds: [120, 120, WIDTH, HEIGHT] },
    };
    for (const [name, content] of Object.entries(app)) {
      fs.writeFileSync(path.join(this.app, name), JSON.stringify(content));
    }
  }

  // The invented sessions on the private server. The agents run as their window's program,
  // so no command is typed or shown, and their pane title is the task they work on.
  sessionsUp() {
    for (const { name, windows } of SESSIONS) {
      const folder = path.join(this.home, name);
      const [first, ...rest] = windows;
      this.tmux("new-session", "-d", "-s", name, "-n", first.name, "-c", folder);
      for (const w of rest) {
        const argv = w.agent ? [path.join(this.bin, w.agent), "86400"] : [];
        this.tmux("new-window", "-d", "-t", `${name}:`, "-n", w.name, "-c", folder, ...argv);
        if (w.title) this.tmux("select-pane", "-t", `${name}:${w.name}`, "-T", w.title);
      }
    }
  }

  async start() {
    this.seed();
    this.sessionsUp();
    const log = fs.openSync(path.join(this.frames, "herdr.log"), "w");
    this.process = spawn(this.tools.app, [], { env: this.env, cwd: this.home, stdio: ["ignore", log, log] });
    for (let i = 0; i < 150; i++) {
      if (spawnSync(this.tools.app, ["status"], { env: this.env, timeout: 10_000 }).status === 0) break;
      if (this.process.exitCode !== null || i === 149) fail(`Herdr did not start; see ${this.frames}/herdr.log`);
      await sleep(200);
    }
    // The repository's own installer docks the panel: yes to copying Herdr's layout, no to
    // the shortcut.
    const answers = path.join(this.short, "answers");
    fs.writeFileSync(answers, "y\nn\n");
    const install = this.run("sh", [path.join(ROOT, "install.sh")], {
      cwd: ROOT,
      env: { ...this.env, HERDR_TMUX_TTY: answers },
    });
    fs.writeFileSync(path.join(this.frames, "install.log"), install);
    const made = this.do("space.new", {
      name: "Work",
      folder: path.join(this.home, "acme-web"),
      tab: "tmux",
      argv: [this.tools.tmux, "-S", this.socket, "attach-session", "-t", "acme-web"],
    });
    this.terminal = JSON.parse(made).terminal;
    // Fail closed: no frame until the mod has read the filtered process list.
    const used = path.join(this.short, "ps-used");
    for (let i = 0; !fs.existsSync(used); i++) {
      if (i === 100) fail("the mod never ran the throwaway ps, so its list could show your own agents");
      if (i % 10 === 0) this.front();
      await sleep(200);
    }
  }

  // Quit the app this started, then its own core and the private tmux server; nothing else.
  async stop() {
    this.filming = false;
    if (this.process && this.process.exitCode === null) {
      spawnSync(this.tools.app, ["do", "app.quit"], { env: this.env, timeout: 20_000 });
      for (let i = 0; i < 50 && this.process.exitCode === null; i++) await sleep(200);
      if (this.process.exitCode === null) this.process.kill("SIGKILL");
    }
    if (fs.existsSync(path.join(this.short, "state", "herdr-core", this.session))) {
      spawnSync(this.tools.hc, ["server", "stop"], { env: this.env, timeout: 30_000 });
    }
    if (fs.existsSync(this.socket)) spawnSync(this.tools.tmux, ["-S", this.socket, "kill-server"], { env: this.env });
    fs.rmSync(this.short, { recursive: true, force: true });
  }

  // Brings the throwaway window to the front: the panel reads tmux only while it is on
  // screen, and frames change only while the window is in front.
  front() {
    const script = `ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${this.process.pid}).activateWithOptions(0)`;
    spawnSync("osascript", ["-l", "JavaScript", "-e", script]);
  }

  // A frame of the window, shown for hold milliseconds, under the caption of the step now. A
  // frame like one of the two before it only makes the last one last longer. A frame whose
  // terminal shows something private is left out.
  frame(hold) {
    const file = path.join(this.frames, `${String(this.shots.length).padStart(3, "0")}.png`);
    const before = this.screen();
    this.run(this.tools.app, ["shot", file]);
    if (this.private.test(before) || this.private.test(this.screen())) {
      fs.rmSync(file);
      this.left++;
      return;
    }
    const hash = crypto.createHash("sha1").update(fs.readFileSync(file)).digest("hex");
    const last = this.shots.at(-1);
    if (last && last.step === this.step && this.shots.slice(-2).some((s) => s.hash === hash)) {
      last.hold += hold;
      fs.rmSync(file);
    } else {
      this.shots.push({ file: path.basename(file), hold, hash, step: this.step });
    }
    fs.writeFileSync(path.join(this.frames, "frames.json"), JSON.stringify(this.shots, null, 2));
  }

  // Frames all the time, until stopped. If the window goes, the step being waited on fails,
  // so everything is still cleaned up.
  async film() {
    this.filming = true;
    while (this.filming) {
      const start = Date.now();
      try {
        this.frame(EVERY);
      } catch (error) {
        this.broken = error;
        this.filming = false;
        return;
      }
      await sleep(Math.max(0, EVERY - (Date.now() - start)));
    }
  }

  // Waits until the step is seen done; a --test run does the step itself first.
  async wait(step) {
    if (this.test) {
      await sleep(1500);
      step.test(this);
    }
    const end = Date.now() + (this.test ? 15_000 : 600_000);
    while (!step.done(this)) {
      if (this.broken) throw this.broken;
      if (Date.now() > end) fail(`step ${this.step} was not seen done`);
      await sleep(300);
    }
    console.log("Seen.");
  }

  async story() {
    this.front();
    this.step = 1;
    console.log(
      "\nA second Herdr window has opened, light, with a space called Work and the tmux list on " +
        "the right. It's a throwaway copy; your own Herdr window is not touched. Use only the " +
        "new window for the steps below, and keep it in front: frames change only while it is." +
        "\n\nMove the mouse away from the list. Recording starts now.",
    );
    // A moment for the list to read tmux and the agents, then the first frames.
    await sleep(3000);
    this.film();
    await sleep(2500);
    for (const [i, step] of STEPS.entries()) {
      this.step = i + 1;
      if (i) await sleep(1200);
      console.log(`\nStep ${i + 1} of ${STEPS.length}. ${step.ask}`);
      await this.wait(step);
      await sleep(2500);
    }
    this.filming = false;
    await sleep(EVERY);
    this.frame(2500);
  }

  // preview.png's picture: acme-web shown, the list expanded, no clicks.
  async still(crop) {
    this.front();
    await sleep(5000);
    const shot = path.join(this.frames, "window.png");
    this.run(this.tools.app, ["shot", shot]);
    if (this.private.test(this.screen())) fail("the terminal showed something private; try again");
    const preview = path.join(this.frames, "preview.png");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-i",
      shot,
      "-vf",
      `crop=${crop[2]}:${crop[3]}:${crop[0]}:${crop[1]}`,
      preview,
    ]);
    return preview;
  }
}

function tools() {
  const found = { app: which("herdr-app"), hc: which("hc"), tmux: which("tmux") };
  if (!found.app || !found.hc) fail("needs Herdr's herdr-app and hc on PATH");
  if (!found.tmux) fail("needs tmux on PATH");
  if (!which("ffmpeg")) fail("needs ffmpeg on PATH");
  if (process.platform !== "darwin") fail("runs on macOS only");
  return found;
}

async function record({ test, still, crop }) {
  const found = tools();
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !INHERITED.test(k)));
  const frames = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-tmux-gif-"));
  if (test) fs.writeFileSync(path.join(frames, TESTED), "Recorded by --test, not by clicks.\n");
  const own = ownSessions();
  const recorder = new Recorder(env, found, frames, test);
  const stop = () => recorder.stop().finally(() => process.exit(1));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  let preview;
  try {
    await recorder.start();
    if (still) preview = await recorder.still(crop ?? STILL_CROP);
    else await recorder.story();
  } finally {
    await recorder.stop();
  }
  if (ownSessions() !== own) console.warn("\nWarning: your own tmux server's sessions changed while this ran.");
  if (still) {
    console.log(`\nDone. The picture is ${preview}, and the whole window is beside it.`);
    console.log(`Look at it, then copy it over preview.png:\n\n    cp ${preview} preview.png\n`);
    return;
  }
  const left = recorder.left ? ` ${recorder.left} showed something private and were left out.` : "";
  console.log(`\nDone. ${recorder.shots.length} frames are in ${frames}.${left}`);
  console.log(`Look at every one, then make the GIF with:\n\n    bin/record-gif --encode ${frames}\n`);
}

// Draws a caption band: "2 / 5" in grey, then the step's caption, in the system font.
const CAPTION_SCRIPT = `
ObjC.import("AppKit");
function run(argv) {
  var w = Number(argv[1]), h = Number(argv[2]);
  var rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, w, h, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  $.NSColor.colorWithSRGBRedGreenBlueAlpha(0.949, 0.949, 0.937, 1).setFill;
  $.NSRectFill($.NSMakeRect(0, 0, w, h));
  $.NSColor.colorWithSRGBRedGreenBlueAlpha(0.88, 0.88, 0.86, 1).setFill;
  $.NSRectFill($.NSMakeRect(0, h - 2, w, 2));
  var font = $.NSFont.systemFontOfSize(32);
  function draw(text, x, grey) {
    var colour = $.NSColor.colorWithSRGBRedGreenBlueAlpha(grey, grey, grey, 1);
    var attrs = $.NSDictionary.dictionaryWithObjectsForKeys($([font, colour]), $([$.NSFontAttributeName, $.NSForegroundColorAttributeName]));
    $.NSString.alloc.initWithUTF8String(text).drawAtPointWithAttributes($.NSMakePoint(x, (h - 40) / 2), attrs);
  }
  draw(argv[3], 40, 0.55);
  draw(argv[4], 140, 0.13);
  $.NSGraphicsContext.restoreGraphicsState;
  rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(argv[0], true);
  return "";
}
`;

// The frames, cropped, each over its step's caption and shown for its time (at most LONGEST),
// as a GIF at the screen's 2x density (the README shows it at half its width). Fewer colours
// make a smaller file; the first that fits is kept.
function encode(frames, { crop = GIF_CROP, out = GIF }) {
  if (!which("ffmpeg")) fail("needs ffmpeg on PATH");
  if (fs.existsSync(path.join(frames, TESTED))) fail("these frames are from --test, not clicks");
  const shots = JSON.parse(fs.readFileSync(path.join(frames, "frames.json"), "utf8"));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-tmux-encode-"));
  try {
    const script = path.join(work, "caption.js");
    fs.writeFileSync(script, CAPTION_SCRIPT);
    const captions = STEPS.map((step, i) => {
      const file = path.join(work, `caption-${i + 1}.png`);
      execFileSync("osascript", [
        "-l",
        "JavaScript",
        script,
        file,
        String(crop[2]),
        String(CAPTION_HEIGHT),
        `${i + 1} / ${STEPS.length}`,
        step.caption,
      ]);
      return file;
    });
    const lines = [];
    for (const { file, hold, step } of shots) {
      const made = path.join(work, file);
      const filter = `[0]crop=${crop[2]}:${crop[3]}:${crop[0]}:${crop[1]}[f];[f][1]vstack`;
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-y",
        "-i",
        path.join(frames, file),
        "-i",
        captions[Math.max(step, 1) - 1],
        "-filter_complex",
        filter,
        made,
      ]);
      lines.push(`file '${made}'`, `duration ${Math.min(hold, LONGEST) / 1000}`);
    }
    // The concat format needs the last file twice for its duration to count.
    lines.push(lines.at(-2));
    const listing = path.join(work, "frames.txt");
    fs.writeFileSync(listing, `${lines.join("\n")}\n`);
    for (const colors of [128, 96, 64, 48]) {
      const filter =
        `split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=full[p];` +
        "[b][p]paletteuse=dither=none:diff_mode=rectangle";
      execFileSync("ffmpeg", [
        ...["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", listing],
        ...["-vf", filter, "-fps_mode", "vfr", "-loop", "0", out],
      ]);
      if (fs.statSync(out).size <= GIF_LIMIT) return console.log(`Wrote ${out}`);
    }
    fail(`${out} is still over ${GIF_LIMIT} bytes`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function option(args, name) {
  const at = args.indexOf(name);
  return at === -1 ? undefined : (args[at + 1] ?? fail(`${name} needs a value`));
}

function cropOption(args) {
  const value = option(args, "--crop");
  if (value === undefined) return undefined;
  const crop = value.split(",").map(Number);
  if (crop.length !== 4 || !crop.every((n) => Number.isInteger(n) && n >= 0)) fail("--crop is X,Y,W,H in pixels");
  return crop;
}

const args = process.argv.slice(2);
const job = Promise.resolve().then(() => {
  const crop = cropOption(args);
  if (args.includes("--encode")) {
    const out = option(args, "--out");
    return encode(option(args, "--encode"), { ...(crop ? { crop } : {}), ...(out ? { out: path.resolve(out) } : {}) });
  }
  return record({ test: args.includes("--test"), still: args.includes("--still"), crop });
});
job.then(
  () => process.exit(0),
  (error) => {
    console.error(error.message);
    process.exit(1);
  },
);
