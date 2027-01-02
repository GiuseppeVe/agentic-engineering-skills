import {
  type Answers,
  isStrings,
  type Kind,
  KINDS,
  list,
  type Rule,
  type Shape,
  type Topic,
  TOPIC_ARROWS,
  TOPIC_STATES,
  type TopicArrow,
  type TopicState,
  tupleKey,
  type Vars,
  type View,
  type Walk,
} from "../ir.ts";

const isKind = (k: unknown): k is Kind => typeof k === "string" && Object.hasOwn(KINDS, k);

const nameOf = (shape: Shape) => {
  const regions = Object.keys(shape);
  if (regions.length !== 1 || regions[0] !== "")
    throw new Error(
      "The view exports topics, so state() must return a string or an array of strings. Regions cannot be split into topics.",
    );
  return shape[""].join(": ");
};

/**
 * Splits the chart into one small diagram per topic. Every step that changes the state of the full
 * chart must be in a topic, so the diagrams that the reader approves leave nothing out.
 */
export function drawTopics(
  actions: string[],
  { states, from, to, depth }: Walk,
  { shapes, labels, group }: Answers,
  view: View,
  shapeOf: (shape: unknown, vars: Vars) => Shape,
): Topic[] {
  const { topics, topic: topicOf, kind: kindOf } = view;
  if (!topics || !topicOf || !kindOf) return [];
  const full = shapes.map(nameOf);
  const titles = Object.keys(topics);
  const named = new Map<string, string[]>();
  const namesIn = (title: string) => {
    let names = named.get(title);
    if (!names) {
      const { state } = view;
      names = state ? states.map(({ vars }) => nameOf(shapeOf(state(vars, title), vars))) : full;
      named.set(title, names);
    }
    return names;
  };

  const arrows = new Map<string, Map<string, TopicArrow>>();
  const missing = new Set<string>();
  const order = Array.from(from.keys()).sort((a, b) => depth[from[a]] - depth[from[b]] || a - b);
  for (const j of order) {
    const [f, t] = [from[j], to[j]];
    if (full[f] === full[t]) continue;
    const label = labels[j];
    const text = `"${full[f]}" to "${full[t]}" (${label ?? `${actions[j]}, which step() hides`})`;
    const answer = label === null ? [] : topicOf(actions[j], states[f].vars, states[t].vars);
    const chosen = typeof answer === "string" ? [answer] : (answer ?? []);
    if (!isStrings(chosen) || chosen.some((title) => !Object.hasOwn(topics, title)))
      throw new Error(
        `The view's topic() returned ${JSON.stringify(answer)} for ${text}. Return ${list(titles.map((n) => JSON.stringify(n)), "or")}, or an array of those.`,
      );
    if (label === null || !chosen.length) {
      missing.add(text);
      continue;
    }
    const kind = kindOf(actions[j], states[f].vars, states[t].vars);
    if (!isKind(kind))
      throw new Error(
        `The view's kind() returned ${JSON.stringify(kind)} for ${text}. Return ${list(Object.keys(KINDS), "or")}.`,
      );
    for (const title of new Set(chosen)) {
      const names = namesIn(title);
      if (names[f] === names[t])
        throw new Error(
          `The topic ${JSON.stringify(title)} gives one label to both ends of ${text}, so it cannot draw the step. Split the label or move the step to another topic.`,
        );
      let drawn = arrows.get(title);
      if (!drawn) arrows.set(title, (drawn = new Map()));
      const k = tupleKey([names[f], names[t], kind]);
      const prior = drawn.get(k);
      if (!prior) drawn.set(k, { from: names[f], to: names[t], kind, labels: [label] });
      else if (!prior.labels.includes(label)) prior.labels.push(label);
    }
  }
  if (missing.size)
    throw new Error(`No topic draws these steps:\n${[...missing].map((s) => `- ${s}`).join("\n")}`);

  return titles.map((title) => {
    const drawn = [...(arrows.get(title)?.values() ?? [])];
    if (!drawn.length)
      throw new Error(`The topic ${JSON.stringify(title)} has no steps. Remove it from topics.`);
    const found = new Map<string, TopicState>();
    for (const { from: a, to: b } of drawn)
      for (const name of [a, b])
        if (!found.has(name))
          found.set(name, { name, start: false, group: undefined, breaks: [], mark: undefined });
    if (found.size > TOPIC_STATES || drawn.length > TOPIC_ARROWS)
      throw new Error(
        `The topic ${JSON.stringify(title)} has ${found.size} states and ${drawn.length} arrows. The limit is ${TOPIC_STATES} states and ${TOPIC_ARROWS} arrows. Split it, or return coarser labels from state(vars, topic).`,
      );
    const names = namesIn(title);
    for (const s of found.values()) {
      const members = states.filter((_, i) => names[i] === s.name);
      const groups = new Set(names.flatMap((n, i) => (n === s.name ? [group(i)] : [])));
      const rules = new Map<string, Rule>();
      for (const m of members) for (const r of m.breaks) rules.set(r.name, r);
      if (groups.size === 1) [s.group] = groups;
      s.start = members.some((m) => m.start);
      s.breaks = [...rules.keys()].sort();
      if (rules.size)
        s.mark = s.breaks.some((n) => members.every((m) => m.breaks.some((r) => r.name === n)))
          ? "breaks"
          : "mayBreak";
    }
    return { title, outcome: topics[title], states: [...found.values()], arrows: drawn };
  });
}
