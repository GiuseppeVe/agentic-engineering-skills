export const pluginPrefix = "plugins/agentic-engineering-skills/";
export const baseVersionPath = "plugins/agentic-engineering-skills/.claude-plugin/plugin.json";
export const versionSources = [
  { path: "plugins/agentic-engineering-skills/.claude-plugin/plugin.json", read: json => json.version },
  { path: "plugins/agentic-engineering-skills/.codex-plugin/plugin.json", read: json => json.version },
  { path: ".claude-plugin/marketplace.json", read: json => json.plugins?.find(p => p.name === "agentic-engineering-skills")?.version },
  { path: ".agents/plugins/marketplace.json", read: json => json.plugins?.find(p => p.name === "agentic-engineering-skills")?.version },
  { path: "package.json", read: json => json.version },
];

const semver = /^(\d+)\.(\d+)\.(\d+)$/;

export function parseVersion(value) {
  const match = semver.exec(String(value ?? ""));
  return match ? match.slice(1).map(Number) : null;
}

export function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

export function touchesPlugin(changedFiles) {
  return changedFiles.some(file => file.replaceAll("\\", "/").startsWith(pluginPrefix));
}

/**
 * @param {{changedFiles: string[], baseVersion: string, headVersions: Record<string, string|undefined>}} input
 * @returns {{ok: boolean, errors: string[], required: boolean}}
 */
export function checkVersionBump({ changedFiles, baseVersion, headVersions }) {
  const errors = [];
  const required = touchesPlugin(changedFiles);
  const values = Object.entries(headVersions);
  for (const [path, value] of values) if (!parseVersion(value)) errors.push(`${path}: version "${value}" is not x.y.z`);
  const distinct = new Set(values.map(([, value]) => value));
  if (distinct.size > 1) errors.push(`version manifests disagree: ${values.map(([path, value]) => `${path}=${value}`).join(", ")}`);
  if (required && !errors.length) {
    const base = parseVersion(baseVersion);
    const head = parseVersion(values[0][1]);
    if (!base) errors.push(`base version "${baseVersion}" is not x.y.z`);
    else if (compareVersions(head, base) <= 0) errors.push(`${pluginPrefix}** changed but the version is ${values[0][1]}, not above base ${baseVersion}: raise at least the patch version in every manifest (${versionSources.map(s => s.path).join(", ")}), then update the version asserted in tests/plugin-contract.test.mjs and tests/repository-contract.test.mjs and the hashes in manifests/native-discovery.json`);
  }
  return { ok: errors.length === 0, errors, required };
}
