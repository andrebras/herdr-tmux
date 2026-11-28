// Times the mod's parsing and matching inside Herdr's JavaScript engine (QuickJS), which is
// slower than Node.js. Not a real mod and never installed: bin/bench-herdr copies it with
// discovery.js, input.js and case.js into a scratch Herdr home and loads it with
// `herdr-app check` once per case. The time comes back in the error the check prints, the only
// output it shows.
import { View, div } from "gpui-kit";
import { parseProcesses, parseTmuxPanes, parseTmuxClients, focusedTmux, detectedAgents } from "./discovery.js";
import { benchInput } from "./input.js";
import { CASE } from "./case.js";

const { ps, tmux } = benchInput();
const terminals = [{ address: "t1", pid: 54, foreground: { pid: 55 } }];
const processes = parseProcesses(ps);

// Milliseconds a case takes, as the average of 5, since the clock counts whole milliseconds:
// "ps", reading the process list (when a program changes, else every 30 s); "poll", reading
// tmux's answer and matching the agents (every poll, and the matching on every redraw).
function measure() {
  const start = Date.now();
  for (let i = 0; i < 5; i++) {
    if (CASE === "ps") parseProcesses(ps);
    else {
      const panes = parseTmuxPanes(tmux);
      const active = focusedTmux(parseTmuxClients(tmux), terminals, "t1", processes);
      detectedAgents(processes, panes, terminals, [], [], active);
    }
  }
  return Math.round((Date.now() - start) / 5);
}

export default class Bench extends View {
  init() {
    throw new Error(`BENCH ${CASE} ${measure()}`);
  }

  render() {
    return div();
  }
}
