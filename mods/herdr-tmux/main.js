// herdr-tmux: the local tmux server's sessions, and the coding agents running in tmux panes or
// other terminal apps that Herdr's own agents list doesn't show.
//
// Sessions: a click shows the session in a tmux client already running in a Herdr pane, or
// opens a tab that attaches to it. That tab's space is the host: later sessions open there,
// and the list names it. The terminal button (or the palette's "New tmux session here")
// starts a session in the current folder. Windows and panes inside a session are tmux's.
//
// Detected agents: found by reading the process list (`ps`) and tmux's panes. A click on one
// in tmux opens its pane; one in a Herdr pane focuses that pane; one in another terminal app
// shows its details, and on macOS can bring its Terminal or iTerm2 tab to the front.
//
// It reads command lines only to recognise agent programs, and never shows or keeps them. It
// never closes or kills a session, a client or a process. macOS and Linux only: Windows has
// neither tmux nor ps, so there it says so and runs nothing.
//
// This file is the view and what talks to Herdr; the rest is in modules with tests.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  agents,
  checking,
  exec,
  focused,
  home,
  knownAgents,
  nextCommand,
  notify,
  openOverlay,
  panes,
  props,
  run,
  shared,
  spaces,
  terminals,
  theme,
  window,
} from "herdr";
import { findClients, pickClient, resolveHost, selectedSession } from "./tmux.js";
import { detectedAgents, focusedTmux, selectedDetectedAgent } from "./discovery.js";
import { DetailsDialog } from "./details.js";
import { Poller, polls, supported } from "./poll.js";
import { ATTACH_WAIT_MS, openSession, waitForAttach } from "./open.js";
import { detectedRows, followFocus, groups, programFor, sessionsNote, HOLD_MS } from "./rows.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").AsyncContext} AsyncContext */
/** @typedef {import("./tmux.js").Session} Session */
/** @typedef {import("./tmux.js").Target} Target */
/** @typedef {import("./rows.js").Row} Row */
/** @typedef {import("./rows.js").Program} Program */
/** @typedef {import("gpui-kit").Color} Color */
/** @typedef {ReturnType<typeof palette>} Palette */
/** @typedef {import("./tmux.js").Terminal & import("./discovery.js").Terminal} HerdrTerminal */

/**
 * A list of strings kept in this mod's storage; empty when missing or unreadable.
 * @param {string} key
 * @returns {string[]}
 */
function storedList(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

// Herdr's terminals, as the modules read them.
const liveTerminals = () => /** @type {HerdrTerminal[]} */ (terminals());

// The theme colours this mod draws with. Herdr gives each as a "#rrggbb" string; one that is
// missing or isn't one falls back to grey.
function palette() {
  const t = theme();
  const c = (/** @type {string} */ name) => {
    const v = t[name];
    return v !== undefined && isColor(v) ? v : "#808080";
  };
  return {
    foreground: c("foreground"),
    muted: c("muted"),
    dim: c("dim"),
    hover: c("hover"),
    selected: c("selected"),
    raised: c("raised"),
    popover: c("popover"),
    chrome: c("chrome"),
    ansi6: c("ansi6"),
  };
}

/**
 * @param {string} s
 * @returns {s is Color}
 */
const isColor = (s) => s.startsWith("#");

// This mod's folder name: it opens its own details dialog by it.
const MOD = "herdr-tmux";
// How often it looks, and how soon after a click.
const POLL_MS = 1500;
const SOON_MS = 300;
// Herdr's New menu keeps its last list of agents here, so names show before knownAgents answers.
const KNOWN = "new-menu.agents";

export default class HerdrTmux extends View {
  // The fields init() sets. Herdr makes the view first and runs init() after, so these
  // declarations (undefined until then) never wipe what init() sets.
  /** @type {DetailsDialog | null} set in a copy opened as an agent's details dialog */
  dialog;
  /** @type {Poller} what tmux and ps said last */
  poller;
  /** @type {string | null} the space tmux opens in, kept across restarts */
  host;
  /** @type {string | null} the Herdr terminal of the tmux client used last */
  lastClient;
  /** @type {Set<string>} folded sections */
  folded;
  /** @type {{ key: string, until: number } | null} a clicked row, selected until focus follows */
  pending;
  /** @type {{ request: import("./open.js").Request } | null} the open waiting for its turn */
  request;
  /** @type {Map<string, Program>} Herdr's program table, for agent names and icons */
  catalog;
  busy = false;
  polling = false;
  nextPoll = 0;
  attachingUntil = 0;
  drawn = "";
  catalogLoaded = false;
  catalogLoading = false;

  /**
   * @param {unknown} _props
   * @param {Context} cx
   */
  init(_props, cx) {
    const agent = props()?.agentDetails;
    this.dialog = agent ? new DetailsDialog(agent) : null;
    if (this.dialog) return;
    this.poller = new Poller(exec);
    this.host = localStorage.getItem("host");
    this.lastClient = null;
    this.folded = new Set(storedList("folded"));
    this.pending = null;
    this.request = null;
    const cached = /** @type {Record<string, Program[]> | null} */ (shared(KNOWN));
    this.catalog = new Map((cached?.[""] ?? []).map((p) => [p.key, p]));
    if (checking()) return;
    const tick = (/** @type {Context | AsyncContext} */ cx) => {
      // A clicked row whose hold ran out (an open that failed) goes back to what focus says.
      if (this.pending && Date.now() >= this.pending.until) cx.notify();
      if (polls(window()) && Date.now() >= this.nextPoll) this.poll(cx);
    };
    tick(cx);
    cx.timer.every(250, tick);
    this.loadCatalog(cx);
    // A failed check is not kept, so ask again until one answers.
    cx.timer.every(30000, (cx) => this.loadCatalog(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "new-session" && supported(window()?.platform)) this.open(cx, {});
      }
    });
  }

  /** @param {Context | AsyncContext} cx */
  poll(cx) {
    if (this.polling || this.busy) return;
    this.polling = true;
    this.nextPoll = Date.now() + POLL_MS;
    cx.spawn(async (cx) => {
      try {
        await this.poller.poll(liveTerminals().map((t) => t.foreground?.pid ?? t.pid));
      } finally {
        this.polling = false;
        // Redraw only when what the list shows changed.
        // The clients and the focused tmux pane move the selection when tmux switches.
        const { active, found } = this.detect();
        const drawn = JSON.stringify([
          this.poller.binary,
          this.poller.missing,
          this.poller.failing,
          this.poller.sessions,
          this.poller.clients,
          active,
          found,
        ]);
        if (drawn !== this.drawn) {
          this.drawn = drawn;
          cx.notify();
        }
        this.drain(cx);
      }
    });
  }

  /** @param {Context | AsyncContext} cx */
  loadCatalog(cx) {
    if (this.catalogLoaded || this.catalogLoading) return;
    this.catalogLoading = true;
    cx.spawn(async (cx) => {
      try {
        this.catalog = new Map((await knownAgents()).map((p) => [p.key, p]));
        this.catalogLoaded = true;
        cx.notify();
      } catch {
        // Tried again on the next 30 s tick.
      } finally {
        this.catalogLoading = false;
      }
    });
  }

  /** The focused tmux pane and the agents found outside Herdr's list. */
  detect() {
    const all = liveTerminals();
    const current = focused();
    const active = focusedTmux(
      this.poller.tmuxClients,
      all,
      current?.shown ?? current?.terminal,
      this.poller.processes,
    );
    const found = detectedAgents(this.poller.processes, this.poller.panes, all, panes(), agents(), active);
    return { active, found, current };
  }

  /**
   * Opens a session (or a pane in it), or starts one when `request.session` is missing. One at
   * a time: a click while one is opening waits for it; a second new session is ignored.
   * @param {Context | AsyncContext} cx
   * @param {import("./open.js").Request} request
   */
  open(cx, request) {
    if (!request.session && (this.busy || this.request)) return;
    this.request = { request };
    this.drain(cx);
  }

  /** @param {Context | AsyncContext} cx */
  drain(cx) {
    if (!this.request || this.polling || this.busy) return;
    // A tab started to attach a moment ago and its client isn't in Herdr yet: wait, or a second
    // click would open a second tab. The next poll tries again.
    const inHerdr = findClients(this.poller.clients, liveTerminals(), panes()).length;
    if (waitForAttach(this.attachingUntil, inHerdr, Date.now())) return;
    const { request } = this.request;
    this.request = null;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const done = await openSession(request, {
          poller: this.poller,
          run,
          terminals: liveTerminals,
          panes,
          focused,
          spaces,
          home,
          lastAddress: this.lastClient,
          host: this.host,
        });
        if (done.client) this.lastClient = done.client;
        else this.attachingUntil = Date.now() + ATTACH_WAIT_MS;
        this.remember(done.host);
      } catch (e) {
        notify({ title: "tmux", body: String(/** @type {Error} */ (e)?.message ?? e), level: "error" });
      } finally {
        this.busy = false;
        this.nextPoll = Date.now() + SOON_MS;
        cx.notify();
        this.drain(cx);
      }
    });
  }

  /** @param {string | null | undefined} host */
  remember(host) {
    if (!host || host === this.host) return;
    this.host = host;
    localStorage.setItem("host", host);
  }

  /**
   * What a click on a detected agent does.
   * @param {Row} row
   * @param {Context} cx
   */
  activate(row, cx) {
    const { agent } = row;
    if (row.kind !== "external") {
      this.pending = { key: row.key, until: Date.now() + HOLD_MS };
      this.nextPoll = Math.min(this.nextPoll, Date.now() + SOON_MS);
    }
    if (agent.tmux) {
      const t = agent.tmux;
      this.open(cx, { session: { id: t.session, server: t.server }, target: { window: t.window, pane: t.pane } });
    } else if (agent.pane) {
      run("pane.focus", { pane: agent.pane });
    } else {
      openOverlay({
        mod: MOD,
        kind: "dialog",
        width: 380,
        height: 220,
        props: { agentDetails: { name: row.program.name, location: row.groupName, pid: agent.pid, tty: agent.tty } },
      });
    }
    cx.notify();
  }

  /**
   * @param {string} id
   * @param {Context} cx
   */
  fold(id, cx) {
    if (this.folded.has(id)) this.folded.delete(id);
    else this.folded.add(id);
    localStorage.setItem("folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  /**
   * A section's heading, which folds it.
   * @param {Palette} t
   * @param {string} id
   * @param {string} label
   * @param {unknown} [extra]
   */
  heading(t, id, label, extra) {
    const open = !this.folded.has(id);
    return h_flex()
      .id(`heading-${id}`)
      .h(27)
      .px(8)
      .gap(6)
      .flex_none()
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .text_size(11)
      .text_color(t.dim)
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => this.fold(id, cx))
      .child(
        svg(`mods/${MOD}/chevron-${open ? "down" : "right"}.svg`)
          .size(11)
          .flex_none(),
      )
      .child(div().flex_none().child(label))
      .when(Boolean(extra), (el) => el.child(/** @type {any} */ (extra)));
  }

  /**
   * One plain message line.
   * @param {Palette} t
   * @param {string} text
   */
  note(t, text) {
    return div().px(12).py(4).text_size(12).text_color(t.dim).child(text);
  }

  /**
   * @param {Palette} t
   * @param {string | undefined} selected the session a focused client shows
   * @param {import("./tmux.js").Space | undefined} host
   */
  sessionRows(t, selected, host) {
    const hostName = host
      ? div()
          .id("host-space")
          .min_w(0)
          .truncate()
          .cursor_pointer()
          .hover((s) => s.text_color(t.foreground))
          .tooltip("The space tmux opens in. Click to show it.")
          .on_click((_e, cx) => {
            cx.stop_propagation();
            run("space.select", { id: host.id });
          })
          .child(`in ${/** @type {any} */ (host).name}`)
      : null;
    const rows = [this.heading(t, "sessions", "Sessions", hostName)];
    if (this.folded.has("sessions")) return rows;
    const empty = sessionsNote(this.poller);
    if (empty) rows.push(this.note(t, empty));
    for (const session of this.poller.sessions) {
      const active = session.id === selected;
      rows.push(
        h_flex()
          .id(`tmux-session-${session.id}`)
          .h(30)
          .pl(23)
          .pr(8)
          .gap(9)
          .flex_none()
          .items_center()
          .rounded(7)
          .cursor_pointer()
          .text_color(t.foreground)
          .tooltip(`Open ${session.name} in tmux`)
          .when(active, (el) => el.bg(t.selected))
          .when(!active, (el) => el.hover((s) => s.bg(t.hover)))
          .on_click((_e, cx) => this.open(cx, { session }))
          .child(svg(`mods/${MOD}/terminal.svg`).size(14).flex_none().text_color(t.ansi6))
          .child(div().min_w(0).truncate().child(session.name)),
      );
    }
    return rows;
  }

  /**
   * @param {Palette} t
   * @param {Row[]} found
   */
  agentRows(t, found) {
    const rows = [this.heading(t, "agents", found.length ? `Detected agents  ${found.length}` : "Detected agents")];
    if (this.folded.has("agents")) return rows;
    if (!found.length) rows.push(this.note(t, "No agents running outside Herdr's own list."));
    for (const group of groups(found)) {
      rows.push(div().px(23).pt(4).text_size(11).text_color(t.dim).truncate().child(group.name));
      for (const row of group.rows) {
        const p = row.program;
        const pic = p.icon
          ? (p.tint ? svg(p.icon).text_color(t.foreground) : image(p.icon)).size(16).flex_none()
          : null;
        const tip = [p.name, row.groupName, row.title !== p.name ? row.title : null, row.detail, "Status unavailable"]
          .filter(Boolean)
          .join(" · ");
        rows.push(
          h_flex()
            .id(row.key)
            .h(30)
            .pl(23)
            .pr(8)
            .gap(8)
            .flex_none()
            .items_center()
            .rounded(7)
            .cursor_pointer()
            .tooltip(tip)
            .when(row.focused, (el) => el.bg(t.selected))
            .when(!row.focused, (el) => el.hover((s) => s.bg(t.hover)))
            .on_click((_e, cx) => this.activate(row, cx))
            .when(Boolean(pic), (el) => el.child(/** @type {any} */ (pic)))
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_color(row.focused ? t.foreground : t.muted)
                .child(row.title),
            )
            .when(Boolean(row.detail), (el) =>
              el.child(div().flex_none().text_size(11).text_color(t.dim).child(String(row.detail))),
            ),
        );
      }
    }
    return rows;
  }

  /** @param {Context} _cx */
  render(_cx) {
    const t = palette();
    if (this.dialog) return this.dialog.render(t);
    const platform = window()?.platform;
    const unsupported = Boolean(platform) && !supported(platform);
    const workspaces = spaces();
    const current = focused();
    const clients = findClients(this.poller.clients, liveTerminals(), panes());
    const host = this.poller.sessions.length
      ? resolveHost(workspaces, pickClient(clients, current, workspaces, this.lastClient), this.host)
      : undefined;
    this.remember(host?.id);
    const { active, found } = this.detect();
    const selectedPid = selectedDetectedAgent(found, active, current?.pane);
    const contexts = new Map();
    for (const space of workspaces) {
      for (const tab of space.tabs) contexts.set(tab.id, { space: space.id, name: space.name });
    }
    const paneContexts = new Map(panes().flatMap((p) => (contexts.has(p.tab) ? [[p.pane, contexts.get(p.tab)]] : [])));
    const rows = detectedRows(found, (key) => programFor(this.catalog, key), paneContexts, selectedPid);
    const follow = followFocus(this.pending, rows.find((r) => r.focused)?.key, Date.now());
    this.pending = follow.pending;
    for (const row of rows) row.focused = row.key === follow.selected;

    const canStart = Boolean(this.poller.binary) && !unsupported;
    const header = h_flex()
      .h(31)
      .pl(16)
      .pr(10)
      .flex_none()
      .items_center()
      .justify_between()
      .text_size(11.5)
      .text_color(t.dim)
      .child("tmux")
      .when(canStart, (el) =>
        el.child(
          div()
            .id("tmux-session-new")
            .size(26)
            .flex_none()
            .flex()
            .items_center()
            .justify_center()
            .rounded(6)
            .tooltip(
              workspaces.find((s) => s.active)?.machine ? "New tmux session on this computer" : "New tmux session here",
            )
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => this.open(cx, {}))
            .child(svg(`mods/${MOD}/terminal.svg`).size(14)),
        ),
      );

    /** @type {any[]} */
    let body;
    if (unsupported) {
      body = [this.note(t, "herdr-tmux works on macOS and Linux. It needs tmux and ps, which Windows doesn't have.")];
    } else {
      body = [
        ...(this.poller.missing
          ? [
              this.note(
                t,
                "tmux isn't installed, so there are no sessions to list. Agents in other terminals still show.",
              ),
            ]
          : this.sessionRows(t, selectedSession(clients, current), host)),
        div().h(8).flex_none(),
        ...this.agentRows(t, rows),
      ];
    }
    return v_flex()
      .size_full()
      .bg(t.chrome)
      .text_size(13)
      .child(header)
      .child(v_flex().id("tmux-list").flex_1().min_h(0).px(8).pb(14).overflow_y_scrollbar().children(body));
  }
}
