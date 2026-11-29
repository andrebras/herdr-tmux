// What one poll reads on a busy computer: `ps` with 2,000 processes, and tmux with 20
// sessions of 4 panes each, 30 of them running an agent, in one answer with the session list
// and both client lists, as a real poll gets it. Made up. Shared by tests/speed.test.mjs and
// bin/bench-herdr.

export function benchInput() {
  const agents = ["claude", "codex", "node /opt/lib/gemini.js", "aider"];
  const ps = [];
  const panes = [];
  for (let i = 0; i < 2000; i++) {
    const pid = 1000 + i;
    if (i < 80) {
      // A pane's shell, and in some panes an agent under it.
      ps.push(`${pid} 1 ttys${i} -zsh`);
      const session = Math.floor(i / 4);
      panes.push(
        [
          "900",
          `$${session}`,
          `@${session}`,
          `%${i}`,
          pid,
          "0",
          "build-box.example",
          "build-box",
          `session-${session}`,
          "1",
          String(i % 4),
          "zsh",
          `Task ${i}`,
          "zsh",
        ].join("\t"),
      );
    } else if (i < 110) {
      ps.push(`${pid} ${1000 + (i - 80) * 2} ttys${(i - 80) * 2} ${agents[i % 4]} --flag value`);
    } else {
      ps.push(`${pid} 1 ?? /usr/libexec/daemon-${i} --serve`);
    }
  }
  panes.push("client\t55\t900\t$3\t%17\t@3");
  // The session list and its client, in the format tmux.js reads (INSPECT_ARGS).
  for (let session = 0; session < 20; session++) {
    panes.push(`session\t$${session}\t900\t/private/tmp/tmux-501/default\tsession-${session}`);
  }
  panes.push("client\t55\t$3\t/dev/ttys055");
  return { ps: ps.join("\n"), tmux: panes.join("\n") };
}
