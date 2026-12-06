import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import { checkVersionBump, compareVersions, parseVersion, versionSources } from "../scripts/lib/version-bump.mjs";

const same = version => Object.fromEntries(versionSources.map(({ path }) => [path, version]));
const skill = "plugins/agentic-engineering-skills/skills/brainstorming/SKILL.md";

test("parseVersion accepts only x.y.z", () => {
  assert.deepEqual(parseVersion("1.10.1"), [1, 10, 1]);
  assert.equal(parseVersion("1.10"), null);
  assert.equal(parseVersion("1.10.1-rc"), null);
  assert.equal(parseVersion(undefined), null);
});

test("compareVersions compares numerically, not lexically", () => {
  assert.equal(compareVersions([1, 10, 0], [1, 9, 9]), 1);
  assert.equal(compareVersions([1, 10, 1], [1, 10, 1]), 0);
  assert.equal(compareVersions([1, 2, 3], [2, 0, 0]), -1);
});

test("a plugin change without a bump fails", () => {
  const result = checkVersionBump({ changedFiles: [skill], baseVersion: "1.10.0", headVersions: same("1.10.0") });
  assert.equal(result.ok, false);
  assert.equal(result.required, true);
  assert.match(result.errors[0], /not above base 1\.10\.0/);
});

test("a plugin change with a patch bump passes, for skills, references and hooks alike", () => {
  for (const file of [skill, "plugins/agentic-engineering-skills/hooks/x.mjs", "plugins/agentic-engineering-skills/skills/a/references/b.md"]) {
    assert.equal(checkVersionBump({ changedFiles: [file], baseVersion: "1.10.0", headVersions: same("1.10.1") }).ok, true);
  }
});

test("a downgrade fails", () => {
  assert.equal(checkVersionBump({ changedFiles: [skill], baseVersion: "1.10.1", headVersions: same("1.10.0") }).ok, false);
});

test("a change outside the plugin payload needs no bump", () => {
  const result = checkVersionBump({ changedFiles: ["README.md", "tests/a.test.mjs", ".github/workflows/ci.yml"], baseVersion: "1.10.0", headVersions: same("1.10.0") });
  assert.deepEqual(result, { ok: true, errors: [], required: false });
});

test("manifests that disagree fail even without a plugin change", () => {
  const headVersions = { ...same("1.10.1"), "package.json": "1.10.0" };
  const result = checkVersionBump({ changedFiles: ["README.md"], baseVersion: "1.10.0", headVersions });
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /disagree/);
});

test("a malformed version fails", () => {
  assert.equal(checkVersionBump({ changedFiles: [], baseVersion: "1.10.0", headVersions: same("1.10") }).ok, false);
});

test("the checked-in manifests are consistent with the CLI against HEAD", () => {
  const out = execFileSync(process.execPath, ["scripts/verify-version-bump.mjs", "--base", "HEAD"], { encoding: "utf8" });
  assert.match(out, /no bump required/);
});
