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
  stateText,
  tupleKey,
  unkey,
  type Vars,
  type View,
  type Walk,
} from "../ir.ts";

const isKind = (k: unknown): k is Kind => typeof k === "string" && Object.hasOwn(KINDS, k);

const keyOf = (shape: Shape) => {
  const regions = Object.keys(shape);
  if (regions.length !== 1 || regions[0] !== "")
    throw new Error(
      "The view exports topics, so state() must return a string or an array of strings. Regions cannot be split into topics.",
    );
  return tupleKey(shape[""]);
};

const textOf = (key: string) => unkey(key).join(": ");

const hasCondition = (label: string) => /\[[^[\]]*[^[\]\s][^[\]]*\]\s*$/.test(label);

/**
 * Splits the chart into one small diagram per topic. Every step that the full chart draws must be in
 * a topic, so the diagrams that the reader approves leave nothing out. `pathSteps` marks the steps on
 * a bug path, which the full chart draws even inside one state.
 */
export function drawTopics(
  actions: string[],
  { states, from, to, depth }: Walk,
  { shapes, labels, group, pathSteps }: Answers & { pathSteps: Uint8Array },
  view: View,
  shapeOf: (shape: unknown, vars: Vars) => Shape,
): Topic[] {
  const { topics, topic: topicOf, kind: kindOf } = view;
  if (!topics || !topicOf || !kindOf) return [];
  const full = shapes.map(keyOf);
  const titles = Object.keys(topics);
  const named = new Map<string, string[]>();
  const namesIn = (title: string) => {
    let names = named.get(title);
    if (!names) {
      const { state } = view;
      names = state ? states.map(({ vars }) => keyOf(shapeOf(state(vars, title), vars))) : full;
      named.set(title, names);
    }
    return names;
  };

  const kinds = new Map<number, Kind>();
  const kindAt = (j: number) => {
    let kind = kinds.get(j);
    if (!kind) {
      const [f, t] = [from[j], to[j]];
      const answer = kindOf(actions[j], states[f].vars, states[t].vars);
      if (!isKind(answer))
        throw new Error(
          `The view's kind() returned ${JSON.stringify(answer)} for "${textOf(full[f])}" to "${textOf(full[t])}" (${labels[j]}). Return ${list(Object.keys(KINDS), "or")}.`,
        );
      kinds.set(j, (kind = answer));
    }
    return kind;
  };

  const arrows = new Map<string, Map<string, TopicArrow>>();
  const missing = new Set<string>();
  const order = Array.from(from.keys()).sort((a, b) => depth[from[a]] - depth[from[b]] || a - b);
  for (const j of order) {
    const [f, t] = [from[j], to[j]];
    const loops = full[f] === full[t];
    if (loops && !pathSteps[j]) continue;
    const label = labels[j];
    const text = `"${textOf(full[f])}" to "${textOf(full[t])}" (${label ?? `${actions[j]}, which step() hides`})`;
    const answer = label === null ? [] : topicOf(actions[j], states[f].vars, states[t].vars);
    // Array.from turns a hole into undefined, which isStrings then rejects.
    const chosen = Array.isArray(answer) ? Array.from(answer) : [answer ?? []].flat();
    if (!isStrings(chosen) || chosen.some((title) => !Object.hasOwn(topics, title)))
      throw new Error(
        `The view's topic() returned ${JSON.stringify(answer)} for ${text}. Return ${list(titles.map((n) => JSON.stringify(n)), "or")}, or an array of those.`,
      );
    if (label === null || !chosen.length) {
      missing.add(text);
      continue;
    }
    const kind = kindAt(j);
    for (const title of new Set(chosen)) {
      const names = namesIn(title);
      if (names[f] === names[t] && !loops)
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

  const checkMerged = (title: string, { from: a, to: b, kind, labels: texts }: TopicArrow) => {
    const names = namesIn(title);
    const behind = names.flatMap((name, i) => (name === a ? [i] : []));
    if (behind.length < 2) return;
    for (const label of texts) {
      if (hasCondition(label)) continue;
      const without = new Set(behind);
      for (const j of order)
        if (
          labels[j] === label &&
          names[from[j]] === a &&
          names[to[j]] === b &&
          kindAt(j) === kind
        )
          without.delete(from[j]);
      const supported = new Set(behind.filter((i) => !without.has(i)).map((i) => full[i]));
      const lacking = new Set<string>();
      for (const i of without)
        lacking.add(
          supported.has(full[i])
            ? `"${textOf(full[i])}" when ${stateText(states[i].vars)}`
            : `"${textOf(full[i])}"`,
        );
      if (lacking.size)
        throw new Error(
          `The topic ${JSON.stringify(title)} draws "${label}" from "${textOf(a)}", but it does not occur from ${list([...lacking])}. Split the label "${textOf(a)}", or end the step label with the condition in brackets.`,
        );
    }
  };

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
    const texts = new Set<string>();
    for (const key of found.keys()) {
      if (texts.has(textOf(key)))
        throw new Error(
          `The topic ${JSON.stringify(title)} gives two different states the same text "${textOf(key)}". Give each state its own label.`,
        );
      texts.add(textOf(key));
    }
    for (const arrow of drawn) checkMerged(title, arrow);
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
    return {
      title,
      outcome: topics[title],
      states: [...found.values()].map((s) => ({ ...s, name: textOf(s.name) })),
      arrows: drawn.map((a) => ({ ...a, from: textOf(a.from), to: textOf(a.to) })),
    };
  });
}
