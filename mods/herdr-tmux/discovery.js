// Coding agents running outside Herdr's view: in tmux panes, or in other terminal apps. Reads
// the process list (`ps`) and tmux's panes, and knows nothing about Herdr, so node can test it.
//
// Privacy: a process's command line is read only to recognise the agent program. It is never
// shown, stored or sent anywhere; only the program's name (such as "claude") is kept.

/** `ps` for every process with a terminal or not: pid, parent, terminal, command line. The
 *  command line comes last, so spaces inside it never shift the columns before it. */
export const PS_ARGS = ["-xww", "-o", "pid=", "-o", "ppid=", "-o", "tty=", "-o", "args="];

/** tmux's panes: server, ids, the pane's first process, the computer's name in full and short,
 *  names, titles, current program. Fixed-shape fields come before the names, so a tab in a
 *  name never moves them. */
export const LIST_PANES_ARGS = [
  "list-panes",
  "-a",
  "-F",
  "#{pid}\t#{session_id}\t#{window_id}\t#{pane_id}\t#{pane_pid}\t#{pane_dead}\t#{host}\t#{host_short}\t#{session_name}\t#{window_index}\t#{pane_index}\t#{window_name}\t#{pane_title}\t#{pane_current_command}",
];

/** tmux's clients, with the server and the pane and window each one shows. Its lines start
 *  with "client" like those of tmux.js's list-clients, and have one more field. */
export const LIST_CLIENTS_ARGS = [
  "list-clients",
  "-F",
  "client\t#{client_pid}\t#{pid}\t#{session_id}\t#{pane_id}\t#{window_id}",
];

/**
 * A process: its parent, the agent it is (null for anything else) and its terminal.
 * @typedef {{ parent: number, name: string | null, tty: string }} Process
 * A tmux pane an agent runs in: server, session, window and pane ids, the session's name
 * (`label`), useful titles and its position ("1.0": window index and pane index).
 * @typedef {{ server: string, session: string, window: string, pane: string, label: string,
 *   titles: string[], position: string }} TmuxPane
 * Where a tmux client is: server, session, and the pane and window it shows.
 * @typedef {{ server: string, session: string, pane: string | null, window: string | null }} TmuxFocus
 * What this module reads of Herdr's terminals and panes, and of its tracked agents.
 * @typedef {{ address?: string, pid?: number, foreground?: { pid?: number } | null,
 *   labels?: Record<string, unknown> | null, status?: unknown }} Terminal
 * @typedef {{ pane: string, terminal: string | null }} Pane
 * An agent found: its process, agent name, tmux pane (if any), the Herdr pane and terminal
 * it runs in (if any) and its terminal device.
 * @typedef {{ pid: number, name: string, tmux: TmuxPane | undefined, pane: string | undefined,
 *   terminal: string | undefined, tty: string }} Detected
 */

/** Control characters, which a crafted session name or pane title could use to draw on the
 *  screen. */
// eslint-disable-next-line no-control-regex -- matching them is the point
export const CONTROL = /[\x00-\x1f\x7f]/g;

// Executable names of agents, as their key in Herdr's program table (`knownAgents()`).
const KEYS = new Map([
  ["claude", "claude"],
  ["claude-code", "claude"],
  ["codex", "codex"],
  ["codex-aarch64-apple-darwin", "codex"],
  ["codex-x86_64-apple-darwin", "codex"],
  ["codex-aarch64-unknown-linux-musl", "codex"],
  ["codex-x86_64-unknown-linux-musl", "codex"],
  ["opencode", "opencode"],
  ["gemini", "gemini"],
  ["gemini-cli", "gemini"],
  ["aider", "aider"],
  ["amp", "amp"],
  ["cursor-agent", "cursor"],
  ["copilot", "copilot"],
  ["pi", "pi"],
]);
// The regular expressions below are made once: Herdr's engine is slow to run them, and a
// poll reads up to thousands of lines.
const DIGITS = /^\d+$/;
const INTERPRETER = /^(?:node|bun|deno|python(?:3(?:\.\d+)?)?)$/;
const SCRIPT = /\.(?:c|m)?js$/;
const SPACE = /\s+/;

/** @param {string} path */
const base = (path) => path.slice(path.lastIndexOf("/") + 1);
/** @param {string} path */
const executable = (path) => {
  const name = base(path);
  return KEYS.get(name.endsWith("js") ? name.replace(SCRIPT, "") : name);
};

/**
 * The agent a command line runs: the program itself, or the script an interpreter runs
 * (`node …/codex.js`, `python -m aider`). Null for anything else.
 * @param {string} args
 * @returns {string | null}
 */
function identify(args) {
  const [program, entry, module] = args.split(SPACE, 3);
  if (!program) return null;
  const name = executable(program);
  if (name) return name;
  if (INTERPRETER.test(base(program))) {
    if (entry === "-m") return executable(module ?? "") ?? null;
    if (entry && !entry.startsWith("-")) return executable(entry) ?? null;
  }
  return null;
}

// pid, parent and terminal, then the command line.
const COLUMNS = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(?=\S)/;
const NO_TERMINAL = /^\?+$/;

/**
 * The processes with a terminal in `ps`'s answer to PS_ARGS, by pid. Of a command line only
 * the agent name is kept. Processes with no terminal ("?" or "??") are left out: none is an
 * agent someone works with, and none sits between a terminal and the programs in it, while
 * keeping them costs more than a frame in Herdr's engine on a busy computer.
 * @param {string} stdout
 * @returns {Map<number, Process>}
 */
export function parseProcesses(stdout) {
  /** @type {Map<number, Process>} */
  const processes = new Map();
  for (const line of stdout.split("\n")) {
    const match = COLUMNS.exec(line);
    if (!match) continue;
    const [columns, pid, parent, tty] = match;
    if (NO_TERMINAL.test(tty)) continue;
    const name = identify(line.slice(columns.length, columns.length + 1024));
    processes.set(Number(pid), { parent: Number(parent), name, tty });
  }
  return processes;
}

/**
 * Each pane's first process and current program, in one string: when it changes, an agent may
 * have started or stopped, so the process list is read again. Other lines are skipped.
 * @param {string} stdout
 */
export function paneCommands(stdout) {
  return stdout
    .split("\n")
    .map((line) => line.split("\t"))
    .filter((f) => /^\d+$/.test(f[0]) && f.length > 4)
    .map((f) => f[4] + ":" + f.at(-1))
    .sort()
    .join(" ");
}

// A title that says nothing: a version, the agent's own name, a shell, a host name. tmux's
// default pane title is the computer's name, which is dropped separately (see `telling`).
const UNTELLING = /^(?:v?\d+(?:\.\d+)+|claude(?: code)?|codex|zsh|bash|sh|[\w.-]+\.local)$/i;

/**
 * A tmux id: its sign ("$" session, "@" window, "%" pane) and digits.
 * @param {string | undefined} value
 * @param {string} sign
 */
const isId = (value, sign) =>
  value !== undefined && value.length > 1 && value[0] === sign && DIGITS.test(value.slice(1));

/**
 * Whether a title says something: not empty, not UNTELLING, and not the computer's name
 * (`hosts`, in lowercase), which tmux gives a pane until something names it.
 * @param {string | undefined} value
 * @param {string[]} hosts
 * @returns {value is string}
 */
const telling = (value, hosts) =>
  value !== undefined && value !== "" && !UNTELLING.test(value) && !hosts.includes(value.toLowerCase());

/**
 * The live panes in tmux's answer to LIST_PANES_ARGS, by each pane's first process. A title
 * that says nothing (a version, the agent's own name, a shell, the computer's name) is left out.
 * Control characters in names and titles are dropped.
 * @param {string} stdout
 * @returns {Map<number, TmuxPane[]>}
 */
export function parseTmuxPanes(stdout) {
  /** @type {Map<number, TmuxPane[]>} */
  const panes = new Map();
  for (const line of stdout.split("\n")) {
    const [
      server,
      session,
      window,
      pane,
      root,
      dead,
      host,
      hostShort,
      label,
      windowIndex,
      paneIndex,
      windowName,
      paneTitle,
    ] = line.split("\t");
    if (dead !== "0" || !label || !isId(session, "$") || !isId(window, "@") || !isId(pane, "%")) continue;
    if (!DIGITS.test(server) || !DIGITS.test(root)) continue;
    const pid = Number(root);
    const position = DIGITS.test(windowIndex) && DIGITS.test(paneIndex) ? windowIndex + "." + paneIndex : pane;
    const hosts = [host, hostShort].flatMap((name) => (name ? [name.toLowerCase()] : []));
    const titles = [paneTitle, windowName]
      .map((value) => value?.replace(CONTROL, "").trim())
      .filter((value) => telling(value, hosts));
    const value = {
      server,
      session,
      window,
      pane,
      label: label.replace(CONTROL, ""),
      titles,
      position,
    };
    const matches = panes.get(pid) ?? [];
    matches.push(value);
    panes.set(pid, matches);
  }
  return panes;
}

/**
 * The tmux clients in tmux's answer to LIST_CLIENTS_ARGS, by process id. Other lines are skipped.
 * @param {string} stdout
 * @returns {Map<number, TmuxFocus>}
 */
export function parseTmuxClients(stdout) {
  /** @type {Map<number, TmuxFocus>} */
  const clients = new Map();
  for (const line of stdout.split("\n")) {
    const [kind, pid, server, session, pane, window] = line.split("\t");
    if (kind !== "client" || !/^\d+$/.test(pid) || !/^\d+$/.test(server) || !/^\$\d+$/.test(session)) continue;
    clients.set(Number(pid), {
      server,
      session,
      pane: /^%\d+$/.test(pane) ? pane : null,
      window: /^@\d+$/.test(window) ? window : null,
    });
  }
  return clients;
}

/**
 * The parents of a process, nearest first, stopping at a loop.
 * @param {Map<number, Process>} processes
 * @param {number} pid
 */
function* ancestors(processes, pid) {
  const seen = new Set([pid]);
  for (
    let parent = processes.get(pid)?.parent;
    parent !== undefined && parent > 0 && !seen.has(parent);
    parent = processes.get(parent)?.parent
  ) {
    seen.add(parent);
    yield parent;
  }
}

/**
 * Where the tmux client in the focused Herdr terminal is, or null. Some shells and launch
 * wrappers own the terminal while tmux is their child: then a descendant counts, but only
 * when it is the one client there.
 * @param {Map<number, TmuxFocus>} clients
 * @param {Terminal[]} terminals
 * @param {string | null | undefined} address
 * @param {Map<number, Process>} [processes]
 * @returns {TmuxFocus | null}
 */
export function focusedTmux(clients, terminals, address, processes) {
  if (!address || address.includes("/")) return null;
  const terminal = terminals.find((t) => t.address === address);
  const direct = clients.get(terminal?.foreground?.pid ?? -1) ?? clients.get(terminal?.pid ?? -1);
  if (direct || !terminal || !processes) return direct ?? null;
  const roots = new Set([terminal.foreground?.pid, terminal.pid]);
  const matches = [...clients].filter(([pid]) => {
    for (const parent of ancestors(processes, pid)) if (roots.has(parent)) return true;
    return false;
  });
  return matches.length === 1 ? matches[0][1] : null;
}

/**
 * The detected agent to mark as selected: the one in the focused tmux pane, else the only one
 * in that window, else the only one in that session; without tmux, the one in the focused
 * Herdr pane.
 * @param {Detected[]} agents
 * @param {TmuxFocus | null} active
 * @param {string | null | undefined} herdrPane
 * @returns {number | undefined}
 */
export function selectedDetectedAgent(agents, active, herdrPane) {
  if (!active) {
    return herdrPane ? agents.find((a) => !a.tmux && a.pane === herdrPane)?.pid : undefined;
  }
  const session = agents.filter((a) => a.tmux?.server === active.server && a.tmux.session === active.session);
  const pane = session.filter((a) => a.tmux?.pane === active.pane);
  if (pane.length) return pane.length === 1 ? pane[0].pid : undefined;
  const window = session.filter((a) => a.tmux?.window === active.window);
  if (window.length) return window.length === 1 ? window[0].pid : undefined;
  return session.length === 1 ? session[0].pid : undefined;
}

/**
 * The agents running in a terminal that Herdr doesn't already list: those with a terminal
 * device, not started by another copy of the same agent (its helpers), and not in a Herdr
 * terminal whose agent reports its status. Tmux panes first, by session name, then by name
 * and pid. An agent in a session linked to the selected one is placed there.
 * @param {Map<number, Process>} processes
 * @param {Map<number, TmuxPane[]>} tmuxPanes
 * @param {Terminal[]} terminals
 * @param {Pane[]} herdrPanes
 * @param {{ address: string }[]} tracked Herdr's own agents()
 * @param {TmuxFocus | null} [selected]
 * @returns {Detected[]}
 */
export function detectedAgents(processes, tmuxPanes, terminals, herdrPanes, tracked, selected) {
  const existing = new Set(tracked.map((a) => a.address));
  const shown = new Map(herdrPanes.filter((p) => p.terminal).map((p) => [p.terminal, p.pane]));
  /** @type {Map<number, { pane: string | undefined, address: string, tracked: boolean, name: string | null | undefined }>} */
  const owned = new Map();
  for (const terminal of terminals) {
    if (!terminal.address || terminal.address.includes("/")) continue;
    const owner = {
      pane: shown.get(terminal.address),
      address: terminal.address,
      tracked: existing.has(terminal.address) || Boolean(terminal.status),
      name: processes.get(terminal.foreground?.pid ?? -1)?.name ?? processes.get(terminal.pid ?? -1)?.name,
    };
    if (terminal.pid) owned.set(terminal.pid, owner);
    if (terminal.foreground?.pid) owned.set(terminal.foreground.pid, owner);
  }

  /** @type {Detected[]} */
  const result = [];
  for (const [pid, process] of processes) {
    if (!process.name || !process.tty) continue;
    let tmux = tmuxPanes.get(pid);
    let owner = owned.get(pid);
    let nested = false;
    for (const parent of ancestors(processes, pid)) {
      tmux ??= tmuxPanes.get(parent);
      owner ??= owned.get(parent);
      if (processes.get(parent)?.name === process.name) {
        nested = true;
        break;
      }
    }
    const alreadyTracked = owner?.tracked && (owner.name === process.name || (!tmux && !owner.name));
    if (!nested && !alreadyTracked) {
      const target = tmux?.find((t) => t.server === selected?.server && t.session === selected.session) ?? tmux?.[0];
      result.push({
        pid,
        name: process.name,
        tmux: target,
        pane: owner?.pane,
        terminal: owner?.address,
        tty: process.tty,
      });
    }
  }
  return result.sort(
    (a, b) =>
      Number(Boolean(b.tmux)) - Number(Boolean(a.tmux)) ||
      (a.tmux?.label ?? "").localeCompare(b.tmux?.label ?? "") ||
      a.name.localeCompare(b.name) ||
      a.pid - b.pid,
  );
}
