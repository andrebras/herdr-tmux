// The local tmux server's sessions and clients, and the tmux commands that open them. Knows
// nothing about Herdr: Herdr's terminals, panes, spaces and focus come in as plain values, so
// node can test it.
//
// Everything here talks to the default tmux server only (`-L default`: the socket tmux uses
// when you run it with no -L or -S). Session and window names reach tmux as arguments, never
// through a shell, and a folder is escaped so tmux never reads it as a format.

import { CONTROL } from "./discovery.js";

// Marks the terminals this mod starts to attach to tmux, so they are reused before others.
const MARKER = "herdr-tmux-client";
const SESSION_FORMAT = "session\t#{session_id}\t#{pid}\t#{socket_path}\t#{session_name}";
const CLIENT_FORMAT = "client\t#{client_pid}\t#{session_id}\t#{client_name}";

/**
 * A tmux session: `id` ("$3"), the server's process id, its socket and its name.
 * @typedef {{ id: string, server: string, socket: string, name: string }} Session
 * A tmux client (an attached `tmux` program): its process id, the session it shows and its
 * name (its terminal device, such as "/dev/ttys004").
 * @typedef {{ pid: number, session: string, name: string }} Client
 * A tmux client running in a Herdr pane: also that pane, its terminal's address, its tab, and
 * whether this mod started it.
 * @typedef {Client & { pane: string, address: string, tab: string, dedicated: boolean }} HerdrClient
 * A window and pane inside a session ("@3", "%7").
 * @typedef {{ window: string, pane: string }} Target
 * What this module needs to know about a Herdr terminal, pane, space and focus.
 * @typedef {{ address?: string, pid?: number, foreground?: { pid?: number } | null, argv?: string[] }} Terminal
 * @typedef {{ pane: string, terminal: string | null, tab: string }} Pane
 * @typedef {{ id: string, machine?: string | null, active?: boolean, tabs?: { id: string }[] }} Space
 * @typedef {{ space?: string | null, terminal?: string | null, shown?: string | null } | null} Focus
 */

/** Lists every session and every client in one tmux call. */
export const INSPECT_ARGS = [
  "-u",
  "-L",
  "default",
  "list-sessions",
  "-F",
  SESSION_FORMAT,
  ";",
  "list-clients",
  "-F",
  CLIENT_FORMAT,
];

/** What tmux says when no server runs: no sessions, not an error. */
export const NO_SERVER = /no server running|error connecting to .*\(No such file or directory\)/;

/**
 * The sessions and clients in tmux's answer to INSPECT_ARGS (or to new-session with its
 * format). Other lines are skipped, so the answer can share a call with other lists. Control
 * characters in session names are dropped, so a crafted name can't draw on the screen.
 * @param {string} stdout
 * @returns {{ sessions: Session[], clients: Client[] }}
 */
export function parseSnapshot(stdout) {
  /** @type {Session[]} */
  const sessions = [];
  /** @type {Client[]} */
  const clients = [];
  for (const line of stdout.split("\n")) {
    const [kind, first, second, ...rest] = line.split("\t");
    if (
      kind === "session" &&
      /^\$\d+$/.test(first) &&
      /^\d+$/.test(second) &&
      rest[0]?.startsWith("/") &&
      rest.length > 1
    ) {
      const [socket, ...name] = rest;
      sessions.push({ id: first, server: second, socket, name: name.join("\t").replace(CONTROL, "") });
    } else if (kind === "client" && /^\d+$/.test(first) && /^\$\d+$/.test(second) && rest.length) {
      clients.push({ pid: Number(first), session: second, name: rest.join("\t") });
    }
  }
  return { sessions, clients };
}

/**
 * The tmux clients that run in a Herdr pane on this computer: a terminal's foreground program,
 * or the terminal itself, is the client.
 * @param {Client[]} clients
 * @param {Terminal[]} terminals
 * @param {Pane[]} panes
 * @returns {HerdrClient[]}
 */
export function findClients(clients, terminals, panes) {
  const byPid = new Map(clients.map((client) => [client.pid, client]));
  // Addresses with a "/" belong to another machine, whose processes aren't this tmux's.
  const local = new Map(terminals.filter((t) => t.address && !t.address.includes("/")).map((t) => [t.address, t]));
  return panes.flatMap((pane) => {
    const terminal = pane.terminal ? local.get(pane.terminal) : undefined;
    const client = byPid.get(terminal?.foreground?.pid ?? -1) ?? byPid.get(terminal?.pid ?? -1);
    if (!terminal || !client) return [];
    return [
      {
        ...client,
        pane: pane.pane,
        address: terminal.address ?? "",
        tab: pane.tab,
        dedicated: Boolean(terminal.argv?.includes(MARKER)),
      },
    ];
  });
}

/**
 * The client to show a session in: the one in focus, else one in the shown space (the one
 * used last first), else the one used last, else one this mod started, else any.
 * @param {HerdrClient[]} clients
 * @param {Focus} focus
 * @param {Space[]} spaces
 * @param {string | null | undefined} lastAddress
 * @returns {HerdrClient | undefined}
 */
export function pickClient(clients, focus, spaces, lastAddress) {
  const current = spaces.find((space) => space.id === focus?.space || (!focus?.space && space.active));
  const tabs = new Set(current?.tabs?.map((tab) => tab.id));
  return (
    clients.find((client) => client.address === (focus?.shown ?? focus?.terminal)) ??
    clients.find((client) => tabs.has(client.tab) && client.address === lastAddress) ??
    clients.find((client) => tabs.has(client.tab)) ??
    clients.find((client) => client.address === lastAddress) ??
    clients.find((client) => client.dedicated) ??
    clients[0]
  );
}

/**
 * The space that hosts tmux: the local space whose tab holds the client, else the one
 * remembered, while it exists. A space is never the host just because of its name.
 * @param {Space[]} spaces
 * @param {HerdrClient | undefined} client
 * @param {string | null | undefined} remembered
 * @returns {Space | undefined}
 */
export function resolveHost(spaces, client, remembered) {
  const attached = client && spaces.find((s) => !s.machine && s.tabs?.some((tab) => tab.id === client.tab));
  return attached ?? spaces.find((s) => !s.machine && s.id === remembered);
}

/**
 * The session a client in focus shows, which the list marks as selected.
 * @param {HerdrClient[]} clients
 * @param {Focus} focus
 * @returns {string | undefined}
 */
export function selectedSession(clients, focus) {
  const current = focus?.shown ?? focus?.terminal;
  return current ? clients.find((c) => c.address === current)?.session : undefined;
}

/**
 * The program a new Herdr tab runs to attach to a session. Herdr's own shell may have been
 * started from inside tmux, so TMUX is unset first, or tmux would refuse to nest.
 * @param {string} binary
 * @param {Session} session
 */
export function attachArgv(binary, session) {
  return [
    "/bin/sh",
    "-c",
    'unset TMUX; exec "$@"',
    MARKER,
    binary,
    "-S",
    session.socket,
    "attach-session",
    "-E",
    "-t",
    session.id,
  ];
}

/**
 * One tmux call that shows the target pane and moves the client to its session, or null when
 * the client already shows it and there is no pane to pick.
 * @param {Session} session
 * @param {Target | null | undefined} target
 * @param {Client} client
 * @returns {string[] | null}
 */
export function openArgs(session, target, client) {
  /** @type {string[][]} */
  const steps = [];
  if (target) {
    const window = session.id + ":" + target.window;
    steps.push(["select-window", "-t", window], ["select-pane", "-t", window + "." + target.pane]);
  }
  if (client.session !== session.id) steps.push(["switch-client", "-E", "-c", client.name, "-t", session.id]);
  return steps.length ? ["-S", session.socket, ...steps.flatMap((step, i) => (i ? [";", ...step] : step))] : null;
}

/**
 * Picks a window and pane in a session that no client shows yet, before one attaches.
 * @param {Session} session
 * @param {Target} target
 */
export function selectPaneArgs(session, target) {
  const window = session.id + ":" + target.window;
  return ["-S", session.socket, "select-window", "-t", window, ";", "select-pane", "-t", window + "." + target.pane];
}

/**
 * Starts a detached session in `folder`, named after it ("api", then "api-2"), and prints it
 * in the session format. `#` is doubled so tmux takes the folder literally, not as a format.
 * @param {string} folder
 * @param {{ name: string }[]} sessions
 */
export function newSessionArgs(folder, sessions) {
  const base =
    folder
      .split("/")
      .filter(Boolean)
      .pop()
      ?.replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "shell";
  const names = new Set(sessions.map((s) => s.name));
  let name = base;
  for (let n = 2; names.has(name); n++) name = `${base}-${n}`;
  return [
    "-u",
    "-L",
    "default",
    "new-session",
    "-d",
    "-P",
    "-F",
    SESSION_FORMAT,
    "-c",
    folder.replaceAll("#", "##"),
    "-s",
    name,
  ];
}

/**
 * The current folder of the session's active pane, from `display-message`.
 * @param {Session} session
 */
export function currentPathArgs(session) {
  return ["-u", "-S", session.socket, "display-message", "-p", "-t", session.id, "#{pane_current_path}"];
}
