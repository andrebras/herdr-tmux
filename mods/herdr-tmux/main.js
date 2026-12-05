// herdr-tmux: the local tmux server's sessions, and the coding agents running in tmux panes or
// other terminal apps that Herdr's own agents list doesn't show.
//
// Sessions: a click shows the session in a tmux client already running in a Herdr pane, or
// opens a tab that attaches to it. That tab's space is the host: later sessions open there,
// and the list names it. The terminal button (or `herdr-app do herdr-tmux.new-session`)
// starts a session in the current folder. Windows and panes inside a session are tmux's.
//
// Detected agents: found by reading the process list (`ps`) and tmux's panes. A click on one
// in tmux opens its pane; one in a Herdr pane focuses that pane; one in another terminal app
// shows its details, and on macOS can bring its Terminal or iTerm2 tab to the front.
//
// The block's collapse button folds it to a narrow strip of icons, as Herdr's own sidebar folds
// to a rail; the strip goes by the block's width, so dragging it narrow shows the strip too.
// The palette's "Show or hide tmux panel" runs Herdr's `layout.toggle` on the node `tmux`.
//
// The palette's "tmux sessions" opens the same list as a popup, on every layout, Herdr's own
// included (they dock no mods). A click there acts as in the block, then closes the popup.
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
  closeOverlay,
  exec,
  focused,
  home,
  knownAgents,
  layout,
  nextCommand,
  notify,
  openOverlay,
  panes,
  props,
  run,
  setShared,
  shared,
  spaces,
  terminals,
  theme,
  window,
} from "herdr";
import { DetailsDialog } from "./details.js";
import { Poller, polls, supported } from "./poll.js";
import { Controller } from "./controller.js";
import { groups, sessionsNote } from "./rows.js";
import { mode } from "./mode.js";
import { claimCommand, foldedSections, sharedStorage, toggleFold } from "./shared.js";
import { isStrip, panelBlock, toggleStrip } from "./strip.js";
import { MARK, agentTint, avatarText, sessionColors } from "./avatar.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").AsyncContext} AsyncContext */
/** @typedef {import("./rows.js").Row} Row */
/** @typedef {import("./rows.js").Program} Program */
/** @typedef {import("gpui-kit").Color} Color */
/** @typedef {ReturnType<typeof palette>} Palette */
/** @typedef {import("./controller.js").Ui} Ui */
/** @typedef {import("gpui-kit").Element} Element */

// What the block and the popup share: Herdr's shared state, with this copy's old
// localStorage read once for what it held before.
const SHARED = { get: shared, set: setShared };
const storage = sharedStorage(SHARED, localStorage);

// Herdr's terminals, as the modules read them.
const liveTerminals = () => /** @type {import("./controller.js").Terminal[]} */ (terminals());

/**
 * A Herdr task context, as the controller uses it: tasks it starts get their own.
 * @param {Context | AsyncContext} cx
 * @returns {Ui}
 */
const ui = (cx) => ({
  spawn: (task) => {
    cx.spawn((cx) => task(ui(cx)));
  },
  notify: () => cx.notify(),
});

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
    border: c("border"),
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
// The header row is as tall as Herdr's tab row (46px), with its content as low as the tabs',
// so the panel's title and buttons line up with them across the top of the window.
const HEADER_PX = 46;
const HEADER_TOP_PX = 10;
const POPUP_HEADER_PX = 31;
// Herdr's New menu keeps its last list of agents here, so names show before knownAgents answers.
const KNOWN = "new-menu.agents";

/**
 * An agent's tooltip: program · group · title (when it isn't the program's name) · position.
 * @param {Row} row
 */
const agentTip = (row) =>
  [row.program.name, row.groupName, row.title !== row.program.name ? row.title : null, row.detail]
    .filter(Boolean)
    .join(" · ");

export default class HerdrTmux extends View {
  // The fields init() sets. Herdr makes the view first and runs init() after, so these
  // declarations (undefined until then) never wipe what init() sets.
  /** @type {DetailsDialog | null} set in a copy opened as an agent's details dialog */
  dialog;
  /** Whether this copy is the popup the palette opens, which closes itself after a click. */
  popup = false;
  /** @type {Controller} the polls, the opens and what they found */
  controller;
  /** @type {Poller} what tmux and ps said last */
  poller;
  /** This copy's id, to claim mod commands. */
  copy = Math.random().toString(36).slice(2);
  /** @type {Map<string, Program>} Herdr's program table, for agent names and icons */
  catalog;
  catalogLoaded = false;
  /** @type {import("gpui-kit").Task | null} asks for the program table again until it loads */
  catalogRetry = null;
  catalogLoading = false;

  /**
   * @param {unknown} _props
   * @param {Context} cx
   */
  init(_props, cx) {
    const kind = mode(props());
    this.dialog = kind === "details" ? new DetailsDialog(props().agentDetails) : null;
    if (this.dialog) return;
    this.popup = kind === "popup";
    this.poller = new Poller(exec);
    this.controller = new Controller({
      poller: this.poller,
      terminals: liveTerminals,
      panes,
      focused,
      spaces,
      agents,
      home,
      run,
      notify: (body) => notify({ title: "tmux", body, level: "error" }),
      storage,
    });
    const cached = /** @type {Record<string, Program[]> | null} */ (shared(KNOWN));
    this.catalog = new Map((cached?.[""] ?? []).map((p) => [p.key, p]));
    if (checking()) return;
    const tick = (/** @type {Context | AsyncContext} */ cx) => this.controller.tick(ui(cx), polls(window()));
    tick(cx);
    cx.timer.every(250, tick);
    // A failed check is not kept, so ask again until one answers.
    this.catalogRetry = cx.timer.every(30000, (cx) => this.loadCatalog(cx));
    this.loadCatalog(cx);
    // Herdr sends a mod command to every shown copy, the block and the popup alike: the
    // first to claim it acts, so one command starts one session.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command !== "new-session" || !supported(window()?.platform)) continue;
        if (claimCommand(SHARED, this.copy, Date.now())) this.controller.open(ui(cx), {});
      }
    });
  }

  /** The popup closes itself; the block stays. */
  close() {
    if (this.popup) closeOverlay(props().overlay);
  }

  /**
   * Opens a session or starts one; the popup closes once that has finished.
   * @param {Context} cx
   * @param {import("./open.js").Request} request
   */
  open(cx, request) {
    this.controller.open(ui(cx), request, () => this.close());
  }

  /** @param {Context | AsyncContext} cx */
  loadCatalog(cx) {
    if (this.catalogLoaded || this.catalogLoading) return;
    this.catalogLoading = true;
    cx.spawn(async (cx) => {
      try {
        this.catalog = new Map((await knownAgents()).map((p) => [p.key, p]));
        this.catalogLoaded = true;
        this.catalogRetry?.cancel();
        cx.notify();
      } catch {
        // Tried again on the next 30 s tick.
      } finally {
        this.catalogLoading = false;
      }
    });
  }

  /**
   * What a click on a detected agent does.
   * @param {Row} row
   * @param {Context} cx
   */
  activate(row, cx) {
    const { agent } = row;
    if (row.kind !== "external") this.controller.hold(row.key);
    if (agent.tmux) {
      const t = agent.tmux;
      this.open(cx, {
        session: { id: t.session, server: t.server },
        target: { window: t.window, pane: t.pane },
      });
    } else if (agent.pane) {
      run("pane.focus", { pane: agent.pane });
      this.close();
    } else {
      openOverlay({
        mod: MOD,
        kind: "dialog",
        width: 380,
        height: 220,
        props: { agentDetails: { name: row.program.name, location: row.groupName, pid: agent.pid, tty: agent.tty } },
      });
      this.close();
    }
    cx.notify();
  }

  /**
   * @param {string} id
   * @param {Context} cx
   */
  fold(id, cx) {
    toggleFold(storage, id);
    cx.notify();
  }

  /** The folded sections, as the block and the popup share them. */
  get folded() {
    return foldedSections(storage);
  }

  /**
   * A section's heading, which folds it.
   * @param {Palette} t
   * @param {string} id
   * @param {string} label
   * @param {Element | null} [extra]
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
      .map((el) => (extra ? el.child(extra) : el));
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
   * @param {import("./controller.js").Space | undefined} host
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
            this.close();
          })
          .child(`in ${host.name}`)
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
   * An agent program's 16px icon: tinted when it is a one-colour glyph. Null without one.
   * @param {Palette} t
   * @param {Program} p
   */
  programIcon(t, p) {
    return p.icon ? (p.tint ? svg(p.icon).text_color(t.foreground) : image(p.icon)).size(16).flex_none() : null;
  }

  /**
   * The button that folds the block to its strip, or unfolds it: Herdr's sidebar toggle.
   * @param {Palette} t
   * @param {import("./strip.js").Block} block
   * @param {boolean} strip
   */
  stripButton(t, block, strip) {
    return (
      div()
        .id("tmux-strip-toggle")
        .size(26)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(6)
        .tooltip(strip ? "Expand tmux panel" : "Collapse tmux panel")
        .text_color(t.dim)
        // On the strip a plain grey icon, as the rail's controls; in the header a button.
        .when(strip, (el) => el.hover((s) => s.text_color(t.foreground)))
        .when(!strip, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => {
          toggleStrip(block, storage, run);
          cx.notify();
        })
        .child(svg(`mods/${MOD}/panel.svg`).size(15))
    );
  }

  /**
   * The strip: the toggle at the top, then one cell per session and per detected agent, drawn
   * as this Herdr build's rail draws its spaces and agents (bigger than upstream Herdr's plain
   * rail, by the owner's choice): cells 32 by 34, radius 7; a session's 22px avatar tile, an
   * agent's icon in a 22px circle; the selected one filled `selected`, with a 3 by 16px bar on
   * the strip's outer (right) edge. Folds and notes don't apply here.
   * @param {Palette} t
   * @param {import("./strip.js").Block} block
   * @param {boolean} unsupported
   * @param {string | undefined} selected the session a focused client shows
   * @param {Row[]} found
   */
  strip(t, block, unsupported, selected, found) {
    /**
     * @param {string} id
     * @param {boolean} active
     * @param {string} tip
     * @param {(cx: Context) => void} click
     * @param {Element} badge the 22px tile or circle
     */
    const cell = (id, active, tip, click, badge) =>
      h_flex()
        .flex_none()
        .justify_center()
        .child(
          h_flex()
            .id(id)
            .relative()
            .w(32)
            .h(34)
            .rounded(7)
            .flex_none()
            .justify_center()
            .items_center()
            .cursor_pointer()
            .tooltip(tip)
            .when(active, (el) => el.bg(t.selected))
            .when(!active, (el) => el.hover((s) => s.bg(t.hover)))
            .on_click((_e, cx) => click(cx))
            .when(active, (el) => el.child(div().absolute().right(0).top(9).w(3).h(16).rounded(2).bg(t.foreground)))
            .child(h_flex().size(28).flex_none().items_center().justify_center().child(badge)),
        );
    /**
     * A 22px avatar: a rounded square for a session, a circle for an agent.
     * @param {string} fill
     * @param {number} radius
     */
    const avatar = (fill, radius) =>
      h_flex()
        .size(22)
        .flex_none()
        .rounded(radius)
        .bg(/** @type {Color} */ (fill))
        .items_center()
        .justify_center()
        .text_size(11.5)
        .font_bold()
        .text_color("#ffffff");
    const listed = unsupported || this.poller.missing ? [] : this.poller.sessions;
    // With none listed (tmux not answered yet, or no sessions) the kept colours stay as they are.
    const colors = listed.length
      ? sessionColors(
          storage,
          listed.map((s) => s.name),
        )
      : {};
    const sessions = listed.map((session) => {
      const active = session.id === selected;
      return cell(
        `tmux-session-${session.id}`,
        active,
        session.name,
        (cx) => this.open(cx, { session }),
        avatar(MARK[colors[session.name]] ?? t.ansi6, 6)
          .when(!active, (el) => el.opacity(0.78))
          .child(avatarText(session.name)),
      );
    });
    const spaceColors = shared("space.colors");
    const agents = unsupported
      ? []
      : found.map((row) =>
          cell(
            row.key,
            row.focused,
            agentTip(row),
            (cx) => this.activate(row, cx),
            avatar(agentTint(row, colors, spaceColors) ?? t.raised, 11).child(
              this.programIcon(t, row.program) ?? div().text_color(t.foreground).child(avatarText(row.program.name)),
            ),
          ),
        );
    return v_flex()
      .id("tmux-root")
      .size_full()
      .bg(t.chrome)
      .text_size(13)
      .on_size_change((_size, cx) => cx.notify())
      .child(
        h_flex()
          .h(HEADER_PX)
          .pt(HEADER_TOP_PX)
          .flex_none()
          .items_center()
          .justify_center()
          .text_color(t.dim)
          .child(this.stripButton(t, block, true)),
      )
      .child(
        v_flex()
          .id("tmux-list")
          .flex_1()
          .min_h(0)
          .pb(14)
          .overflow_y_scrollbar()
          .children([
            ...sessions,
            ...(sessions.length && agents.length
              ? [h_flex().flex_none().justify_center().py(4).child(div().w(20).h(1).bg(t.border))]
              : []),
            ...agents,
          ]),
      );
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
        const pic = this.programIcon(t, row.program);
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
            .tooltip(agentTip(row))
            .when(row.focused, (el) => el.bg(t.selected))
            .when(!row.focused, (el) => el.hover((s) => s.bg(t.hover)))
            .on_click((_e, cx) => this.activate(row, cx))
            .map((el) => (pic ? el.child(pic) : el))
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
    const { spaces: workspaces, host, session, rows } = this.controller.show(this.catalog);
    // The popup never folds; the block folds only when it finds its own node in a row.
    const block = panelBlock(this.popup ? "popup" : "block", layout(), MOD);
    if (block && isStrip(block)) return this.strip(t, block, unsupported, session, rows);

    const canStart = Boolean(this.poller.binary) && !unsupported;
    const header = h_flex()
      // The popup has no tab row beside it, so it keeps a short header.
      .h(this.popup ? POPUP_HEADER_PX : HEADER_PX)
      .pt(this.popup ? 0 : HEADER_TOP_PX)
      .pl(16)
      .pr(10)
      .flex_none()
      .items_center()
      .justify_between()
      .text_size(11.5)
      .text_color(t.dim)
      .child("tmux")
      .child(
        h_flex()
          .gap(2)
          .items_center()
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
                  workspaces.find((s) => s.active)?.machine
                    ? "New tmux session on this computer"
                    : "New tmux session here",
                )
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click((_e, cx) => this.open(cx, {}))
                .child(svg(`mods/${MOD}/terminal.svg`).size(14)),
            ),
          )
          .map((el) => (block ? el.child(this.stripButton(t, block, false)) : el)),
      );

    /** @type {Element[]} */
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
          : this.sessionRows(t, session, host)),
        div().h(8).flex_none(),
        ...this.agentRows(t, rows),
      ];
    }
    return (
      v_flex()
        .id("tmux-root")
        .size_full()
        .bg(this.popup ? t.popover : t.chrome)
        // A drag of the panel's edge changes its width: draw again, so the strip shows below 160px.
        .on_size_change((_size, cx) => cx.notify())
        .text_size(13)
        .child(header)
        .child(v_flex().id("tmux-list").flex_1().min_h(0).px(8).pb(14).overflow_y_scrollbar().children(body))
    );
  }
}
