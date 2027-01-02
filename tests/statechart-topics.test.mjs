import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";

const scripts = "../plugins/agentic-engineering-skills/skills/statechart/scripts";
const { checkView } = await import(`${scripts}/frontends/view.ts`);
const { compile } = await import(`${scripts}/pipeline.ts`);

// A player: idle -> playing (ready or buffering) -> idle, and an error from both playing states.
const STEPS = [
  ["idle", "ready", "Play"],
  ["ready", "buffering", "Slow"],
  ["buffering", "ready", "Loaded"],
  ["ready", "error", "Fail"],
  ["buffering", "error", "Fail"],
  ["ready", "idle", "Stop"],
];

const LABELS = { Play: "you press play", Slow: "the network slows", Loaded: "the data arrives", Fail: "it fails", Stop: "you press stop" };
const KIND = { Play: "user", Slow: "automatic", Loaded: "automatic", Fail: "failure", Stop: "user" };

const view = {
  state: (v, topic) => (topic === "Errors" && ["ready", "buffering"].includes(v.s) ? "playing" : v.s),
  step: a => LABELS[a],
  topics: { Playback: "Stop always works.", Errors: "An error ends playback." },
  topic: a => (a === "Fail" ? "Errors" : "Playback"),
  kind: a => KIND[a],
};

function run(overrides = {}, { steps = STEPS, broken = {}, result = {} } = {}) {
  const names = [...new Set(steps.flatMap(([from, to]) => [from, to]))];
  const states = new Map(names.map((s, i) => [s, { vars: { s }, start: i === 0, breaks: (broken[s] ?? []).map(name => ({ kind: "invariant", name })) }]));
  const { files, report } = compile({
    spec: { module: "Player", variables: ["s"], invariants: [], properties: [], deadlock: false, written: [], folder: "" },
    graph: { states, steps: steps.map(([from, to, action]) => ({ from, to, action })) },
    paths: undefined, rules: [], properties: [], exit: 0, stop: undefined, drawing: undefined,
    states: { distinct: names.length, initial: 1, complete: true, cut: false }, messages: [],
    ...result,
  }, checkView({ ...view, ...overrides }, inspect));
  const written = new Map([...files].map(([name, parts]) => [name, [...parts].join("")]));
  const text = name => written.get(name);
  return { report, text, names: [...written.keys()].filter(name => name.endsWith(".mmd")) };
}

const arrows = text => text.split("\n").filter(line => /\|"/.test(line)).map(line => line.trim());

test("each topic gets its own diagram beside the full chart, in the order of topics", () => {
  const { names, text, report } = run();
  assert.deepEqual(names.sort(), ["chart.mmd", "topic-1.mmd", "topic-2.mmd"]);
  assert.match(text("topic-1.mmd"), /^---\ntitle: "Playback"\n---\nflowchart TD\n/);
  assert.equal(arrows(text("topic-1.mmd")).length, 4);
  assert.match(report, /1\. Playback \(topic-1\.mmd, 3 states, 4 arrows\): Stop always works\./);
});

test("the kind of a step sets the line and the color of its arrow", () => {
  const { text } = run();
  const lines = text("topic-1.mmd").split("\n");
  const styleOf = label => {
    const i = arrows(text("topic-1.mmd")).findIndex(a => a.includes(label));
    return lines.find(line => line.startsWith(`  linkStyle ${i} `));
  };
  assert.match(styleOf("you press play"), /stroke:#1f6feb/);
  assert.match(styleOf("the network slows"), /stroke:#808080/);
  assert.match(text("topic-2.mmd"), /-\.->\|"it fails"\|[\s\S]*linkStyle 0 stroke:#cf222e/);
  assert.match(run({ kind: () => "agent" }).text("topic-1.mmd"), /==>\|[\s\S]*linkStyle 0 stroke:#8250df/);
});

test("a topic can merge states that share an arrow, and the full chart keeps them apart", () => {
  const { text } = run();
  assert.deepEqual(arrows(text("topic-2.mmd")), ['s0 -.->|"it fails"| s1']);
  assert.match(text("topic-2.mmd"), /s0\("playing"\)/);
  assert.match(text("chart.mmd"), /: buffering/);
});

test("a step in no topic stops the command and is named", () => {
  assert.throws(() => run({ topic: a => (a === "Fail" ? "Errors" : a === "Stop" ? [] : "Playback") }),
    /No topic draws these steps:\n- "ready" to "idle" \(you press stop\)$/);
});

test("a hidden step that changes the chart stops the command", () => {
  assert.throws(() => run({ step: a => (a === "Stop" ? null : LABELS[a]) }),
    /No topic draws these steps:\n- "ready" to "idle" \(Stop, which step\(\) hides\)$/);
});

test("a topic that merges both ends of its own step stops the command", () => {
  assert.throws(() => run({ topic: () => "Errors", topics: { Errors: "x" } }), /gives one label to both ends of "ready" to "buffering"/);
});

test("a topic holds 6 states and 8 arrows, and no more", () => {
  const ring = n => Array.from({ length: n }, (_, i) => [`s${i}`, `s${(i + 1) % n}`, "Play"]);
  const one = { topics: { Ring: "x" }, topic: () => "Ring", kind: () => "user" };
  assert.equal(arrows(run(one, { steps: ring(6) }).text("topic-1.mmd")).length, 6);
  assert.throws(() => run(one, { steps: ring(7) }), /"Ring" has 7 states and 7 arrows\. The limit is 6 states and 8 arrows/);
  const chords = [["s0", "s2"], ["s0", "s3"], ["s1", "s3"]].map(([a, b]) => [a, b, "Play"]);
  assert.equal(arrows(run(one, { steps: [...ring(6), ...chords.slice(0, 2)] }).text("topic-1.mmd")).length, 8);
  assert.throws(() => run(one, { steps: [...ring(6), ...chords] }), /has 6 states and 9 arrows/);
});

test("a state that breaks a rule is marked in its topic", () => {
  const { text } = run({}, { broken: { buffering: ["NoStall"] } });
  assert.match(text("topic-1.mmd"), /\("buffering<br\/>breaks: NoStall"\)[\s\S]*class s2 breaks/);
  assert.match(text("topic-2.mmd"), /\("playing<br\/>mayBreak: NoStall"\)/);
});

test("the view must give all the exports of a split, and only known titles and kinds", () => {
  assert.throws(() => run({ kind: undefined }), /must export topics, topic\(\), kind\(\), and step\(\)/);
  assert.throws(() => run({ topic: () => "Other" }), /topic\(\) returned "Other"/);
  assert.throws(() => run({ kind: () => "robot" }), /kind\(\) returned "robot"/);
  assert.throws(() => run({ state: v => ({ A: v.s, B: "x" }) }), /Regions cannot be split/);
});

test("without topics, the command writes only the full chart", () => {
  const { names, report } = run({ topics: undefined, topic: undefined, kind: undefined });
  assert.deepEqual(names, ["chart.mmd"]);
  assert.doesNotMatch(report, /## Topics/);
});

test("above the chart budget, the report says that there are no topics", () => {
  const { names, report } = run({}, { result: { paths: [] } });
  assert.deepEqual(names, []);
  assert.match(report, /the command wrote no topics/);
});
