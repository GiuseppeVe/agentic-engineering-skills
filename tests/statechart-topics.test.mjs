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

test("the kind of a step sets the line, the color, the width, and the dashes of its arrow", () => {
  const legend = {
    user: ["-->", "stroke:#1f6feb,stroke-width:2.5px"],
    agent: ["==>", "stroke:#8250df,stroke-width:3.5px"],
    automatic: ["-.->", "stroke:#808080,stroke-width:2.5px,stroke-dasharray:3 4"],
    failure: ["-.->", "stroke:#cf222e,stroke-width:2.5px,stroke-dasharray:8 4"],
  };
  for (const [kind, [link, style]] of Object.entries(legend)) {
    const lines = run({ kind: () => kind }).text("topic-1.mmd").split("\n").map(line => line.trim());
    assert.ok(lines.includes(`s0 ${link}|"you press play"| s1`), kind);
    assert.ok(lines.includes(`linkStyle 0 ${style}`), kind);
  }
  const { text } = run();
  assert.match(text("topic-1.mmd"), /linkStyle 0 stroke:#1f6feb/);
  assert.match(text("topic-1.mmd"), /linkStyle 1 stroke:#808080/);
  assert.match(text("topic-2.mmd"), /linkStyle 0 stroke:#cf222e/);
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

const CHAIN = [["a", "b", "Play"], ["b", "c", "Stop"]];
const one = { topics: { One: "x" }, topic: () => "One" };

test("two different states that read the same stop the command", () => {
  const state = v => ({ a: ["A", "B"], b: "A: B", c: "C" })[v.s];
  assert.throws(() => run({ ...one, state }, { steps: CHAIN }), /two different states the same text "A: B"/);
});

test("a step on a bug path that stays in one label is drawn as a loop, as in the full chart", () => {
  const state = v => (v.s === "c" ? "C" : "A");
  const steps = CHAIN;
  const step = a => ({ Play: "you press play [when stopped]", Stop: "you press stop [when playing]" })[a];
  const { text } = run({ ...one, state, step }, { steps, broken: { b: ["Bad"] } });
  assert.match(text("chart.mmd"), /you press play/);
  assert.deepEqual(arrows(text("topic-1.mmd")), ['s0 -->|"you press play [when stopped]"| s0', 's0 -->|"you press stop [when playing]"| s1']);
  assert.throws(() => run({ ...one, state, topic: a => (a === "Play" ? [] : "One") }, { steps, broken: { b: ["Bad"] } }),
    /No topic draws these steps:\n- "A" to "A" \(you press play\)$/);
});

test("a hole in the titles of a step stops the command", () => {
  assert.throws(() => run({ topic: a => (a === "Stop" ? Array(1) : a === "Fail" ? "Errors" : "Playback") }), /topic\(\) returned \[null\]/);
});

test("a merged state has an arrow only when every state behind it has the step, or the label says when", () => {
  const steps = STEPS.filter(([from, , action]) => !(from === "buffering" && action === "Fail"));
  assert.throws(() => run({}, { steps }), /"it fails" from "playing", but it does not occur from "buffering"/);
  const step = a => (a === "Fail" ? "it fails [when loaded]" : LABELS[a]);
  assert.equal(arrows(run({ step }, { steps }).text("topic-2.mmd")).length, 1);
  for (const label of ["it fails]", "it fails []", "it fails [ ]", "it fails [[]]"])
    assert.throws(() => run({ step: a => (a === "Fail" ? label : LABELS[a]) }, { steps }), /does not occur from "buffering"/, label);
});

test("a merged state has an arrow only when every state behind it has the step of the same kind", () => {
  const kind = (a, from) => (a === "Fail" && from.s === "buffering" ? "automatic" : KIND[a]);
  assert.throws(() => run({ kind }), /"it fails" from "playing", but it does not occur from "buffering"/);
});

test("one label of the full chart that hides where a step occurs needs the condition too", () => {
  const steps = STEPS.filter(([from, , action]) => !(from === "buffering" && action === "Fail"));
  const state = v => (["ready", "buffering"].includes(v.s) ? "playing" : v.s);
  const topic = a => (a === "Fail" ? "Errors" : "Playback");
  const label = (fail, stop) => a => ({ ...LABELS, Fail: fail, Stop: stop })[a];
  const stop = "you press stop [when loaded]";
  assert.throws(() => run({ state, topic, step: label("it fails", stop) }, { steps }), /"it fails" from "playing", but it does not occur from "playing" when s = "buffering"/);
  assert.equal(arrows(run({ state, topic, step: label("it fails [when loaded]", stop) }, { steps }).text("topic-2.mmd")).length, 1);
});

test("state() gets a second argument only for a topic", () => {
  const seen = new Set();
  const state = (...args) => { seen.add(args.length); return args[0].s; };
  run({ state, topics: undefined, topic: undefined, kind: undefined });
  assert.deepEqual([...seen], [1]);
});
