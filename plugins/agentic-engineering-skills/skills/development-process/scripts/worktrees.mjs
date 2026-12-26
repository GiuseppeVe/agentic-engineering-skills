#!/usr/bin/env node
// Inventory and cleanup of the linked worktrees of one repository, wherever they
// live on disk (inside the repository, in a harness directory, anywhere else).
//
//   node worktrees.mjs [--repo <path>] [--base origin/main] [--json]
//   node worktrees.mjs --remove <worktree> [--remove <worktree>] [--discard-ignored]
//                      [--repo <path>] [--base origin/main]
//
// The default is read-only. `--remove` removes the named worktrees, and only those,
// with `git worktree remove` (never --force). It refuses one that is not `merged-clean`,
// that contains another worktree or files hidden from `git status`, whose node_modules or
// other ignored entry is itself a link (removal could empty the folder behind a junction),
// or that holds ignored files other than a node_modules folder without
// `--discard-ignored`. Links inside node_modules are normal and go with it. There is no bulk
// removal: a worktree just created from the base looks the same as a merged one, so only
// its owner can tell them apart. It never deletes a branch or removes the main checkout.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

export const CLASSES = ["missing", "merged-clean", "closed-clean", "open-clean", "unpublished", "dirty"];

// Pure: decides the class of one worktree from facts collected elsewhere.
//   exists     the folder is on disk
//   dirty      number of entries of `git status --porcelain`
//   merged     HEAD is an ancestor of the base (also true of a worktree just created from it)
//   prState    "MERGED" | "CLOSED" | "OPEN" | null (PR of the branch, if any)
//   prLanded   that PR was merged into the base, not a package branch, with this very HEAD
//   unpushed   commits of HEAD missing from the branch's remote; null without a remote branch
export function classify({ exists, dirty, merged, prState, prLanded, unpushed }) {
  if (!exists) return "missing";
  if (dirty > 0) return "dirty";
  if (merged || prLanded) return "merged-clean";
  if (unpushed === null || unpushed > 0) return "unpublished";
  if (prState === "CLOSED") return "closed-clean";
  return "open-clean";
}

// Pure: parses `git worktree list --porcelain`. The first entry is the main checkout.
export function parseWorktreeList(text) {
  return text.split(/\r?\n\r?\n/).map(block => block.trim()).filter(Boolean).map(block => {
    const entry = { path: null, head: null, branch: null };
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("worktree ")) entry.path = line.slice(9);
      else if (line.startsWith("HEAD ")) entry.head = line.slice(5);
      else if (line.startsWith("branch ")) entry.branch = line.slice(7).replace(/^refs\/heads\//, "");
    }
    return entry;
  });
}

function git(cwd, ...args) {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function pullRequests(root) {
  try {
    const out = execFileSync("gh", ["pr", "list", "--state", "all", "--limit", "1000", "--json", "number,state,headRefName,headRefOid,baseRefName"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const byBranch = new Map();
    for (const pr of JSON.parse(out)) if (!byBranch.has(pr.headRefName)) byBranch.set(pr.headRefName, pr);
    return byBranch;
  } catch {
    return null;
  }
}

// Number of changes and ignored entries of a worktree, a wholly ignored folder counting as one.
// An unreadable status counts as a change, so that the worktree stays.
function statusOf(path) {
  const status = git(path, "-c", "core.quotePath=false", "status", "--porcelain", "--untracked-files=normal", "--ignored");
  if (status === null) return { dirty: 1, ignored: [] };
  const lines = status.split("\n").filter(Boolean);
  const ignored = lines.filter(line => line.startsWith("!! "));
  return { dirty: lines.length - ignored.length, ignored: ignored.map(line => line.slice(3).replace(/^"|"$/g, "")) };
}

// Files that `git status` was told to skip (assume-unchanged, skip-worktree) and that are on disk.
function hiddenFiles(path) {
  const listing = git(path, "-c", "core.quotePath=false", "ls-files", "-v");
  if (listing === null) return ["(unreadable index)"];
  return listing.split("\n").filter(line => /^[a-zS] /.test(line)).map(line => line.slice(2).replace(/^"|"$/g, "")).filter(file => existsSync(join(path, file)));
}

const isLink = path => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
// Git ends a folder with a slash; a file or a link of the same name has none.
const isDependencies = entry => /(^|\/)node_modules\/$/.test(entry);

// Why a worktree must stay, or null when it can go.
export function refusal(row, { rows = [], discardIgnored = false } = {}) {
  if (!row) return "not a linked worktree of this repository";
  if (row.class !== "merged-clean") return `it is ${row.class}`;
  const inner = rows.filter(other => other !== row && samePath(other.path).startsWith(samePath(row.path) + sep));
  if (inner.length) return `it contains other worktrees: ${inner.map(other => other.path).join(", ")}`;
  const hidden = hiddenFiles(row.path);
  if (hidden.length) return `git status does not check these files: ${hidden.join(", ")}`;
  const links = row.ignored.filter(entry => isLink(join(row.path, entry)));
  if (links.length) return `unlink these first: ${links.join(", ")}`;
  const kept = row.ignored.filter(entry => !isDependencies(entry));
  if (kept.length && !discardIgnored) return `it holds ignored files (--discard-ignored deletes them): ${kept.join(", ")}`;
  return null;
}

const samePath = path => {
  const real = existsSync(path) ? realpathSync.native(path) : resolve(path);
  return process.platform === "win32" ? real.toLowerCase() : real;
};

export function inventory(repo, base) {
  const listing = git(repo, "worktree", "list", "--porcelain");
  if (listing === null) throw new Error(`not a git repository: ${repo}`);
  const [main, ...linked] = parseWorktreeList(listing);
  const prs = pullRequests(main.path);
  const rows = linked.map(entry => {
    const exists = existsSync(entry.path);
    const { dirty, ignored } = exists ? statusOf(entry.path) : { dirty: 0, ignored: [] };
    const merged = git(main.path, "merge-base", "--is-ancestor", entry.head, base) !== null;
    const remote = entry.branch && git(main.path, "rev-parse", "--verify", "-q", `refs/remotes/origin/${entry.branch}`);
    const unpushed = remote ? Number(git(main.path, "rev-list", "--count", `${remote}..${entry.head}`)) : null;
    const pr = entry.branch && prs ? prs.get(entry.branch) ?? null : null;
    return {
      class: classify({ exists, dirty, merged, prState: pr?.state ?? null, prLanded: pr?.state === "MERGED" && pr.headRefOid === entry.head && pr.baseRefName === base.replace(/^origin\//, ""), unpushed }),
      path: entry.path,
      branch: entry.branch ?? "(detached)",
      head: entry.head?.slice(0, 9) ?? null,
      lastCommit: git(main.path, "log", "-1", "--format=%cs", entry.head),
      dirty,
      ignored,
      unpushed,
      pr: pr ? `#${pr.number} ${pr.state} -> ${pr.baseRefName}` : null,
    };
  });
  rows.sort((a, b) => CLASSES.indexOf(a.class) - CLASSES.indexOf(b.class) || a.path.localeCompare(b.path));
  return { main: main.path, base, pullRequestsRead: prs !== null, rows };
}

function main() {
  const { values } = parseArgs({
    options: {
      repo: { type: "string", default: process.cwd() },
      base: { type: "string", default: "origin/main" },
      json: { type: "boolean", default: false },
      remove: { type: "string", multiple: true, default: [] },
      "discard-ignored": { type: "boolean", default: false },
    },
  });
  const result = inventory(resolve(values.repo), values.base);
  if (values.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    for (const name of CLASSES) {
      const rows = result.rows.filter(row => row.class === name);
      if (!rows.length) continue;
      console.log(`\n${name} (${rows.length})`);
      for (const row of rows) console.log(`  ${row.path}  [${row.branch}] ${row.lastCommit ?? ""} dirty=${row.dirty} unpushed=${row.unpushed ?? "no-remote"} ignored=${row.ignored.filter(entry => !isDependencies(entry)).length} ${row.pr ?? ""}`);
    }
    console.log(`\n${result.rows.length} linked worktree(s) of ${result.main}, base ${result.base}`);
    if (!result.pullRequestsRead) console.log("pull requests not read (gh unavailable): squash-merged branches are not recognised as merged");
  }
  for (const target of values.remove) {
    const row = result.rows.find(candidate => samePath(candidate.path) === samePath(target));
    const why = refusal(row, { rows: result.rows, discardIgnored: values["discard-ignored"] })
      ?? (git(result.main, "worktree", "remove", row.path) === null ? "git refused" : null);
    if (why) process.exitCode = 1;
    console.error(why ? `not removed: ${target}: ${why}` : `removed: ${target} (branch kept)`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
