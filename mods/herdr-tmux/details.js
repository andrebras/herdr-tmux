// The dialog for an agent running in another terminal app: its name, where it runs, its process
// id and terminal device. On macOS it can bring the Terminal or iTerm2 tab on that device to
// the front (external.js). It is this mod opened as an overlay with `agentDetails` props.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, exec, props, window } from "herdr";
import { macTerminalDevice, revealTerminalArgs } from "./external.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ name: string, location: string, pid: number, tty: string }} Details */
/** @typedef {Record<"foreground" | "muted" | "dim" | "hover" | "raised" | "popover", import("gpui-kit").Color>} Colors */

export class DetailsDialog {
  /** @param {Details} agent */
  constructor(agent) {
    this.agent = agent;
    this.revealing = false;
    /** What the last reveal said, shown in place of the help line. */
    this.message = "";
  }

  /**
   * Brings the tab on the agent's terminal device to the front in `app`, after checking that
   * the agent still runs on that device. Closes the dialog when it worked.
   * @param {"terminal" | "iterm"} app
   * @param {Context} cx
   */
  reveal(app, cx) {
    const { agent } = this;
    const args = revealTerminalArgs(app, agent.tty);
    if (this.revealing || !args) return;
    this.revealing = true;
    this.message = "Looking for the matching tab…";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        // The agent may have exited, and its terminal device gone to another program.
        const ps = await exec("/bin/ps", ["-p", String(agent.pid), "-o", "tty="], { timeout: 2000 });
        if (ps.code !== 0 || macTerminalDevice(ps.stdout.trim()) !== macTerminalDevice(agent.tty)) {
          this.message = "The agent has exited or moved to another terminal.";
        } else {
          const result = await exec("/usr/bin/osascript", args, { timeout: 30000 });
          if (result.code === 0 && result.stdout.trim() === "revealed") {
            closeOverlay(props().overlay);
            return;
          }
          const answer = result.stdout.trim();
          if (result.code !== 0) {
            this.message = "macOS could not switch to that app. Allow Herdr under Automation in System Settings.";
          } else if (answer === "unavailable") {
            this.message = `${app === "iterm" ? "iTerm2" : "Terminal"} isn't running.`;
          } else {
            this.message = "No matching tab in that app.";
          }
        }
      } catch {
        this.message = "Could not open the terminal.";
      } finally {
        this.revealing = false;
        cx.notify();
      }
    });
  }

  /** @param {Colors} t */
  render(t) {
    const { agent } = this;
    /**
     * @param {string} id
     * @param {string} text
     * @param {(e: unknown, cx: Context) => void} action
     */
    const button = (id, text, action) =>
      div()
        .id(id)
        .px(9)
        .py(6)
        .rounded(6)
        .bg(t.raised)
        .cursor_pointer()
        .hover((el) => el.bg(t.hover))
        .on_click(action)
        .child(text);
    // Only macOS has osascript, and only a macOS terminal device can be looked for.
    const canReveal = window()?.platform === "macos" && Boolean(macTerminalDevice(agent.tty));
    const help = canReveal ? "Bring the app that runs it to the front:" : "It runs in a terminal outside Herdr.";
    return v_flex()
      .size_full()
      .p(16)
      .gap(9)
      .bg(t.popover)
      .text_color(t.foreground)
      .child(div().text_size(15).font_semibold().child(agent.name))
      .child(div().text_size(12).text_color(t.muted).child(`${agent.location} · PID ${agent.pid} · ${agent.tty}`))
      .child(
        div()
          .text_size(12)
          .text_color(t.dim)
          .child(this.message || help),
      )
      .child(div().flex_1())
      .child(
        h_flex()
          .gap(8)
          .when(canReveal, (el) =>
            el
              .child(button("reveal-terminal", "Open in Terminal", (_e, cx) => this.reveal("terminal", cx)))
              .child(button("reveal-iterm", "Open in iTerm2", (_e, cx) => this.reveal("iterm", cx))),
          )
          .child(button("details-close", "Close", () => closeOverlay(props().overlay))),
      );
  }
}
