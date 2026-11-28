// The speed bar, on a busy computer's ps and tmux output (2,000 processes, 80 tmux panes):
// reading tmux's answer and matching the agents, which run every poll and redraw, take under
// one frame (16 ms); reading the process list, which runs when a program changes or every
// 30 s, under 50 ms. These run under Node.js, which is several times faster than Herdr's engine
// (QuickJS); bin/bench-herdr times the same work inside Herdr.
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

test("reading the process list takes under 50 ms", () => {
  const start = performance.now();
  parseProcesses(ps);
  const took = performance.now() - start;
  assert.ok(took < 50, `took ${took.toFixed(1)} ms`);
});

test("reading tmux's answer and matching the agents takes under 16 ms", () => {
  const processes = parseProcesses(ps);
  const start = performance.now();
  const panes = parseTmuxPanes(tmux);
  const active = focusedTmux(parseTmuxClients(tmux), terminals, "t1", processes);
  const found = detectedAgents(processes, panes, terminals, [], [], active);
  const took = performance.now() - start;
  assert.equal(found.length, 30);
  assert.ok(took < 16, `took ${took.toFixed(1)} ms`);
});
