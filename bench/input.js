// What one poll reads on a busy computer: `ps` with 2,000 processes, and tmux with 20
// sessions of 4 panes each, 30 of them running an agent. Made up. Shared by
// tests/speed.test.mjs and bin/bench-herdr.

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
  return { ps: ps.join("\n"), tmux: panes.join("\n") };
}
