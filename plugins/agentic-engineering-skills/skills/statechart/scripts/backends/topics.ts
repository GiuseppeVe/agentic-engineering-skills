import { KINDS, type Topic } from "../ir.ts";
import { esc, MARK_STYLES, titleLines } from "./mermaid.ts";

const FILLS: { [color: string]: string } = {
  blue: "fill:#c3e0ff,stroke:#4a7fb5,color:#1c1c1c",
  orange: "fill:#f0d3bf,stroke:#b5713f,color:#1c1c1c",
  purple: "fill:#e3d5ff,stroke:#8664c2,color:#1c1c1c",
  yellow: "fill:#fff3c4,stroke:#b38600,color:#1c1c1c",
  teal: "fill:#bfe3df,stroke:#2f7d74,color:#1c1c1c",
  tan: "fill:#e5d9ce,stroke:#93775d,color:#1c1c1c",
  pink: "fill:#ffcbe6,stroke:#b9578c,color:#1c1c1c",
  ...MARK_STYLES,
};

export function topicLines(topic: Topic, colors: { [group: string]: string }) {
  const ids = new Map(topic.states.map((s, i) => [s.name, `s${i}`]));
  const lines = [...titleLines(topic.title), "flowchart TD"];
  const classes: string[] = [];
  const used = new Set<string>();
  for (const s of topic.states) {
    const rules = s.breaks.map((r) => esc(r, true)).join(", ");
    const broken = s.mark ? `<br/>${s.mark}: ${rules}` : "";
    lines.push(`  ${ids.get(s.name)}("${esc(s.name, true)}${broken}")`);
    const color = s.mark ?? (s.group === undefined ? undefined : colors[String(s.group)]);
    if (!color) continue;
    used.add(color);
    classes.push(`  class ${ids.get(s.name)} ${color}`);
  }
  for (const a of topic.arrows) {
    const label = a.labels.map((l) => esc(l, true)).join("<br/>/ ");
    lines.push(`  ${ids.get(a.from)} ${KINDS[a.kind].link}|"${label}"| ${ids.get(a.to)}`);
  }
  for (const [i, s] of topic.states.filter((s) => s.start).entries())
    lines.push(`  start${i}((" ")) --> ${ids.get(s.name)}`);
  for (const [i, a] of topic.arrows.entries())
    lines.push(`  linkStyle ${i} ${KINDS[a.kind].style}`);
  for (const color of used) lines.push(`  classDef ${color} ${FILLS[color]}`);
  return [...lines, ...classes];
}
