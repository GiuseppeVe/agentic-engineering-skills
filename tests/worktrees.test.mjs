import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { classify, inventory, parseWorktreeList } from "../plugins/agentic-engineering-skills/skills/development-process/scripts/worktrees.mjs";

const script = fileURLToPath(new URL("../plugins/agentic-engineering-skills/skills/development-process/scripts/worktrees.mjs", import.meta.url));

test("classify never calls removable a worktree with local or unpublished work", () => {
  const base = { exists: true, dirty: 0, merged: false, prState: null, prLanded: false, unpushed: 0 };
  assert.equal(classify({ ...base, exists: false }), "missing");
  assert.equal(classify({ ...base, merged: true }), "merged-clean");
  assert.equal(classify({ ...base, merged: true, dirty: 1 }), "dirty");
  assert.equal(classify({ ...base, prState: "MERGED", prLanded: true, unpushed: null }), "merged-clean");
  assert.equal(classify({ ...base, prState: "MERGED", prLanded: true, dirty: 1 }), "dirty");
  assert.equal(classify({ ...base, prState: "MERGED" }), "open-clean", "merged into a package branch, or HEAD moved after the merge");
  assert.equal(classify({ ...base, prState: "MERGED", unpushed: 2 }), "unpublished");
  assert.equal(classify({ ...base, prState: "CLOSED" }), "closed-clean");
  assert.equal(classify({ ...base, prState: "OPEN" }), "open-clean");
  assert.equal(classify({ ...base, unpushed: null }), "unpublished");
});

test("parseWorktreeList reads branches and detached heads", () => {
  const rows = parseWorktreeList("worktree /r\nHEAD aaa\nbranch refs/heads/main\n\nworktree /r/w\nHEAD bbb\ndetached\n");
  assert.deepEqual(rows, [{ path: "/r", head: "aaa", branch: "main" }, { path: "/r/w", head: "bbb", branch: null }]);
});

const run = (repo, ...args) => spawnSync(process.execPath, [script, "--repo", repo, "--base", "main", ...args], { encoding: "utf8" });

function fixture(body) {
  const root = mkdtempSync(join(tmpdir(), "worktrees-test-"));
  const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    const repo = join(root, "repo");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    writeFileSync(join(repo, ".gitignore"), "node_modules\n.env\n");
    git(repo, "add", ".gitignore");
    git(repo, "commit", "-q", "-m", "init");
    const add = name => {
      const path = join(root, name);
      git(repo, "worktree", "add", "-q", "-b", name, path);
      return path;
    };
    body({ root, repo, git, add });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("--remove takes only the named worktree and keeps its branch and the others", () => fixture(({ repo, git, add }) => {
  const mine = add("mine"), fresh = add("fresh");
  mkdirSync(join(mine, "node_modules"));
  writeFileSync(join(mine, "node_modules", "x.js"), "x\n");
  assert.equal(inventory(repo, "main").rows.find(row => row.branch === "fresh").class, "merged-clean");
  assert.equal(run(repo).status, 0);
  assert.ok(existsSync(mine), "the inventory removes nothing");
  const done = run(repo, "--remove", mine);
  assert.equal(done.status, 0, done.stderr);
  assert.equal(existsSync(mine), false);
  assert.ok(existsSync(fresh), "a worktree nobody named stays");
  assert.match(git(repo, "branch", "--list", "mine"), /mine/);
}));

test("the bulk removal no longer exists", () => fixture(({ repo, add }) => {
  const fresh = add("fresh");
  assert.notEqual(run(repo, "--remove-merged", "--yes").status, 0);
  assert.ok(existsSync(fresh));
}));

test("--remove refuses dirty, unpublished, main and unknown paths", () => fixture(({ root, repo, git, add }) => {
  const dirty = add("dirty"), ahead = add("ahead");
  writeFileSync(join(dirty, "b.txt"), "b\n");
  writeFileSync(join(ahead, "c.txt"), "c\n");
  git(ahead, "add", "c.txt");
  git(ahead, "commit", "-q", "-m", "ahead");
  const result = run(repo, "--remove", dirty, "--remove", ahead, "--remove", repo, "--remove", join(root, "nowhere"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /it is dirty/);
  assert.match(result.stderr, /it is unpublished/);
  assert.equal(result.stderr.match(/not a linked worktree/g).length, 2);
  for (const path of [dirty, ahead, repo]) assert.ok(existsSync(path));
}));

test("--remove keeps ignored files unless told, and never follows a link", () => fixture(({ root, repo, add }) => {
  const secret = add("secret"), linked = add("linked"), shared = join(root, "shared");
  writeFileSync(join(secret, ".env"), "A=1\n");
  mkdirSync(shared);
  writeFileSync(join(shared, "keep.js"), "keep\n");
  symlinkSync(shared, join(linked, "node_modules"), "junction");
  assert.match(run(repo, "--remove", secret).stderr, /ignored files.*\.env/);
  assert.ok(existsSync(join(secret, ".env")));
  assert.match(run(repo, "--remove", linked, "--discard-ignored").stderr, /unlink these first: node_modules/);
  assert.ok(existsSync(join(shared, "keep.js")));
  assert.equal(run(repo, "--remove", secret, "--discard-ignored").status, 0);
  assert.equal(existsSync(secret), false);
}));

test("--remove refuses inner worktrees and files that git status does not show", () => fixture(({ repo, git, add }) => {
  const outer = add("outer"), hidden = add("hidden"), quiet = add("quiet"), named = add("named");
  const inner = join(outer, "node_modules", "inner");
  git(repo, "worktree", "add", "-q", "-b", "inner", inner);
  git(hidden, "update-index", "--assume-unchanged", ".gitignore");
  writeFileSync(join(hidden, ".gitignore"), "changed\n");
  writeFileSync(join(named, "node_modules"), "a plain file\n");
  git(repo, "config", "status.showUntrackedFiles", "no");
  writeFileSync(join(quiet, ".env"), "A=1\n");
  const { stderr } = run(repo, "--remove", outer, "--remove", hidden, "--remove", quiet, "--remove", named);
  assert.match(stderr, /it contains other worktrees/);
  assert.match(stderr, /does not check these files: \.gitignore/);
  assert.match(stderr, /ignored files.*\.env/);
  assert.match(stderr, /ignored files.*node_modules/);
  for (const path of [inner, hidden, quiet, named]) assert.ok(existsSync(path));
}));
