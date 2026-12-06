import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { baseVersionPath, checkVersionBump, versionSources } from "./lib/version-bump.mjs";

const run = promisify(execFile);
const root = process.cwd();
const flag = process.argv.indexOf("--base");
const base = flag === -1 ? process.env.VERSION_BUMP_BASE : process.argv[flag + 1];
if (!base) {
  console.error("verify-version-bump: pass --base <sha-or-ref> (or VERSION_BUMP_BASE)");
  process.exit(2);
}

const git = async (...args) => (await run("git", ["-C", root, ...args], { maxBuffer: 64 * 1024 * 1024 })).stdout;
const changedFiles = (await git("diff", "--name-only", "--no-renames", "-z", base, "HEAD")).split("\0").filter(Boolean);
const baseVersion = JSON.parse(await git("show", `${base}:${baseVersionPath}`)).version;
const headVersions = {};
for (const { path, read } of versionSources) headVersions[path] = read(JSON.parse(await readFile(join(root, path), "utf8")));

const result = checkVersionBump({ changedFiles, baseVersion, headVersions });
if (!result.ok) {
  for (const error of result.errors) console.error(`verify-version-bump: ${error}`);
  process.exit(1);
}
console.log(result.required
  ? `verify-version-bump: plugin payload changed, version ${Object.values(headVersions)[0]} is above base ${baseVersion}`
  : "verify-version-bump: plugin payload unchanged, no bump required");
