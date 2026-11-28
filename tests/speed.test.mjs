// The speed bar, on a busy computer's ps and tmux output (2,000 processes, 80 tmux panes):
// reading tmux's answer and matching the agents, which run every poll and redraw, take under
// one frame (16 ms); reading the process list, which runs when a program changes or every
// 30 s, under 50 ms. These run under Node.js, which is several times faster than Herdr's engine
// (QuickJS); bin/bench-herdr times the same work inside Herdr. Each case runs once to warm up,
// then 5 times, and the middle time counts, so one slow run on a busy CI machine doesn't fail it.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detectedAgents,
  focusedTmux,
  parseProcesses,
  parseTmuxClients,
  parseTmuxPanes,
} from "../mods/herdr-tmux/discovery.js";
import { benchInput } from "../bench/input.js";

const { ps, tmux } = benchInput();
const terminals = [{ address: "t1", pid: 54, foreground: { pid: 55 } }];

/** The middle of 5 timed runs of `work`, in milliseconds, after one run to warm up. */
function middle(work) {
  work();
  const times = Array.from({ length: 5 }, () => {
    const start = performance.now();
    work();
    return performance.now() - start;
  });
  return times.sort((a, b) => a - b)[2];
}

test("reading the process list takes under 50 ms", () => {
  const took = middle(() => parseProcesses(ps));
  assert.ok(took < 50, `took ${took.toFixed(1)} ms`);
});

test("reading tmux's answer and matching the agents takes under 16 ms", () => {
  const processes = parseProcesses(ps);
  let found = [];
  const took = middle(() => {
    const panes = parseTmuxPanes(tmux);
    const active = focusedTmux(parseTmuxClients(tmux), terminals, "t1", processes);
    found = detectedAgents(processes, panes, terminals, [], [], active);
  });
  assert.equal(found.length, 30);
  assert.ok(took < 16, `took ${took.toFixed(1)} ms`);
});
