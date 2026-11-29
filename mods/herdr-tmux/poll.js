// What the mod keeps reading: tmux's sessions, clients and panes (one tmux call), and the
// process list (`ps`). Runs programs through the function it is given, Herdr's `exec` or a
// fake in tests, and knows nothing else about Herdr.
//
// Costs: tmux answers quickly and is asked every poll. Reading every process costs far more,
// so `ps` runs only when a pane's or a Herdr terminal's program changes, and every 30 s for
// agents in other terminal apps. A tmux that is missing or not answering is asked again after
// 15 s, not every poll.

import { INSPECT_ARGS, NO_SERVER, parseSnapshot } from "./tmux.js";
import {
  PS_ARGS,
  LIST_PANES_ARGS,
  LIST_CLIENTS_ARGS,
  parseProcesses,
  paneCommands,
  parseTmuxPanes,
  parseTmuxClients,
} from "./discovery.js";

/**
 * Herdr's `exec`: rejects when the program can't start.
 * @typedef {{ code: number, stdout: string, stderr: string }} ExecResult
 * @typedef {(command: string, args: string[], options: { timeout: number }) => Promise<ExecResult>} Exec
 * @typedef {import("./tmux.js").Session} Session
 * @typedef {import("./tmux.js").Client} Client
 */

/** Sessions, clients and panes in one tmux call; each parser keeps only its own lines. */
export const POLL_ARGS = [...INSPECT_ARGS, ";", ...LIST_PANES_ARGS, ";", ...LIST_CLIENTS_ARGS];

export const TMUX_RETRY_MS = 15000;
export const PS_EVERY_MS = 30000;
export const PS_RETRY_MS = 4500;

/**
 * Whether this platform has tmux and ps: macOS and Linux do, Windows doesn't.
 * @param {string | null | undefined} platform
 */
export function supported(platform) {
  return platform === "linux" || platform === "macos";
}

/**
 * Whether to poll now: on a supported platform, while the window is on screen. Null (no
 * window, as in `herdr-app check`) never polls.
 * @param {{ platform: string, visible: boolean } | null | undefined} win
 */
export function polls(win) {
  return Boolean(win?.visible) && supported(win?.platform);
}

export class Poller {
  /** @param {Exec} exec */
  constructor(exec) {
    this.exec = exec;
    /** The tmux program's full path, once found. @type {string | null} */
    this.binary = null;
    /** tmux isn't installed (looked for and not found). */
    this.missing = false;
    /** The last tmux call failed (not "no server": tmux didn't answer); cleared by an answer. */
    this.failing = false;
    /** @type {Session[]} */
    this.sessions = [];
    /** @type {Client[]} */
    this.clients = [];
    /** @type {Map<number, import("./discovery.js").TmuxPane[]>} */
    this.panes = new Map();
    /** @type {Map<number, import("./discovery.js").TmuxFocus>} */
    this.tmuxClients = new Map();
    /** @type {Map<number, import("./discovery.js").Process>} */
    this.processes = new Map();
    this.paneCommands = "";
    /** tmux's last answer, as it came; null before one, or after a failure. @type {string | null} */
    this.lastOutput = null;
    this.tmuxRetry = 0;
    this.nextProcessScan = 0;
    /** @type {string | null} */
    this.processSignature = null;
  }

  /**
   * Finds tmux on the PATH of the person's shell environment. A full path is needed because
   * Herdr starts the attaching terminal itself. Not found: asked again after a pause.
   * @param {number} [now]
   */
  async findBinary(now = Date.now()) {
    if (this.binary) return this.binary;
    if (now < this.tmuxRetry) return null;
    /** @type {ExecResult | null} */
    let probe = null;
    try {
      probe = await this.exec("/bin/sh", ["-c", "command -v tmux"], { timeout: 2000 });
    } catch {
      // /bin/sh missing: treat as no tmux.
    }
    const path = probe?.stdout.trim() ?? "";
    if (probe?.code === 0 && path.startsWith("/")) {
      this.binary = path;
      this.missing = false;
    } else {
      this.missing = probe !== null;
      this.tmuxRetry = now + TMUX_RETRY_MS;
    }
    return this.binary;
  }

  /**
   * Runs tmux with `args`; rejects when it can't start.
   * @param {string[]} args
   * @param {number} [timeout]
   */
  tmux(args, timeout = 2000) {
    if (!this.binary) return Promise.reject(new Error("tmux isn't installed on this computer."));
    return this.exec(this.binary, args, { timeout });
  }

  /**
   * Reads sessions, clients and panes. No server is no sessions; a server that fails to answer
   * has no sessions to open, but its last panes are kept for the agents until it answers again.
   * Throws only when `strict` (an action needs a fresh answer).
   * @param {{ now?: number, strict?: boolean }} [options]
   */
  async refreshTmux({ now = Date.now(), strict = false } = {}) {
    if (!strict && now < this.tmuxRetry) return;
    if (!(await this.findBinary(now))) {
      if (strict) throw new Error("tmux isn't installed on this computer.");
      return;
    }
    /** @type {ExecResult | null} */
    let result = null;
    try {
      result = await this.tmux(POLL_ARGS);
    } catch {
      // Not answering or gone: below.
    }
    if (result && (result.code === 0 || NO_SERVER.test(result.stderr))) {
      const output = result.code === 0 ? result.stdout : "";
      this.failing = false;
      // Most polls find nothing changed: then there is nothing to read again.
      if (output === this.lastOutput) return;
      this.lastOutput = output;
      ({ sessions: this.sessions, clients: this.clients } = parseSnapshot(output));
      this.panes = parseTmuxPanes(output);
      this.tmuxClients = parseTmuxClients(output);
      this.paneCommands = paneCommands(output);
      return;
    }
    this.sessions = [];
    this.clients = [];
    this.failing = true;
    this.lastOutput = null;
    this.tmuxRetry = now + TMUX_RETRY_MS;
    if (strict) throw new Error(result?.stderr.trim() || "Could not list tmux sessions.");
  }

  /**
   * Reads the process list when a program changed in a tmux pane or a Herdr terminal (`pids`:
   * each terminal's foreground program), or when the last read is old. A failed read is tried
   * again soon, so a starting agent isn't missed for 30 s.
   * @param {(number | null | undefined)[]} pids
   * @param {number} [now]
   */
  async refreshProcesses(pids, now = Date.now()) {
    const signature = JSON.stringify([this.paneCommands, pids]);
    if (now < this.nextProcessScan && signature === this.processSignature) return;
    this.processSignature = signature;
    /** @type {ExecResult | null} */
    let ps = null;
    try {
      ps = await this.exec("ps", PS_ARGS, { timeout: 2500 });
    } catch {
      // ps can't start: tried again soon.
    }
    if (ps?.code === 0) this.processes = parseProcesses(ps.stdout);
    this.nextProcessScan = now + (ps?.code === 0 ? PS_EVERY_MS : PS_RETRY_MS);
  }

  /**
   * One poll: tmux, then the processes.
   * @param {(number | null | undefined)[]} pids
   * @param {number} [now]
   */
  async poll(pids, now = Date.now()) {
    await this.refreshTmux({ now });
    await this.refreshProcesses(pids, now);
  }
}
