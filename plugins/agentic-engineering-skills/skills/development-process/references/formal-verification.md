# Occasional Formal Verification

Run the filter from the product repository on the draft PR after fast checks and the simplify pass, before independent review. Pass the result to the reviewer. With no boundaries file, proceed directly to independent review.

## Boundary inventory

Keep the inventory in the product repository's documentation. Use a JSON object with a `domains` array. Each entry defines one domain:

- `id`: unique domain name.
- `rule`: one sentence stating the integrity rule.
- `mode`: `permanent` or `one-off`. Coordinate one-off runs with the owner.
- `paths`: repository-relative file or directory paths, using forward slashes. Each entry is a path string or an object with `path` and a `source` citation (`file:line`).
- `collections`, `fields` and `indexes`: optional arrays of names or objects with `name` and a `source` citation. Use field names as they appear in source. An entry deferred until the first run may leave these arrays out.
- `writePatterns`: optional additional JavaScript regular expression sources for write lines in this domain.
- Mark shared field names such as `status` with `"scope": "collection"`. They trigger inside candidate files. Discover candidates through seed paths, distinctive fields, collection names and model `aliases` on each collection, or named indexes. Include adapter paths for writers that receive an anonymous collection. The match is conservative at file level.
- `proseDirectories`: optional repository-relative directories whose Markdown documents are prose. Other file types there and explicit seed paths still participate.
- `mentionFiles`: generated list of tracked files containing a discovery name as a whole word, excluding the inventory and configured prose. Recalculate it with the script.

Run `node <skill-dir>/scripts/formal-filter.mjs <boundaries.json> <base>..<head>` from the repository root. Add `--json` for structured output. Add `--record` by itself to update the inventory from the head commit. For historical trials, add `--historical` to calculate the comparison inventory at the base commit of each range.

The first level checks changed paths against seed paths and protected-field mentions, and compares the calculated inventory with the baseline. The second level checks added and removed lines for a write pattern or protected field, ignoring comment-only lines. `skip` reports `no-domain-files` or `no-write-lines`. `agent` reports triggering file and line references on the before or after side, plus mention files added or removed. Both outcomes exit successfully. The filter is mechanical and relies on repository-specific patterns where write operations use project-specific names.

## Verifier handoff

Start a separate agent for an `agent` result. Supply only the boundaries file path and the commit range. The verifier starts with verification as the default. To skip, cite changed lines and use only one or more of these reasons: logging, metrics, message text, types and imports, comments, tests, or user interface. Always verify moves or reorderings of writes and changes to transactions, write conditions, retries, expiry, unique indexes, or migrations.

Invoke `maintain-formal-verification-skill` for an existing local skill and `create-formal-verification-skill` otherwise. Follow the selected skill as written. If the host lacks slash invocation, read its bundled skill file ([maintain](../../maintain-formal-verification-skill/SKILL.md), [create](../../create-formal-verification-skill/SKILL.md)).

## Verification evidence

- Check integrity rules only. Cover duplicate plans or charges, lost or orphaned data, blocked users, or bypassed permissions. Exclude message text and HTTP status codes during races. Consider severity before frequency.
- Limit each model to one micro-protocol and one to three rules.
- For every finding, cite code that proves reachability and label it `uso normale` (normal use), `coincidenza rara` (rare coincidence), or `vietata dal server` (server-forbidden). Check who can trigger it, retries, other tabs and devices, and database constraints. A UI restriction alone does not establish server enforcement. Correct a model that permits a server-forbidden execution and drop the finding.
- Report a rare coincidence in one line, only for serious harm.
- Count an unchecked rule or an unresolved expected break as a failed check.
- For each fake component in a test, cite the production code it represents.
- If multiple findings cluster around one point, propose a design simplification.
- Reproduce a normal-use defect with a test against real code and return it to the implementer for the corrections phase.
- Edit only verification artifacts (model, rules, command, boundaries). Commit those updates separately from product changes.

## Budget and exit

Record minutes for every round. Run one round per PR. Run a second only to recheck a fix for a defect found in the first. If the second finds another normal-use defect, stop and return to design.

After two consecutive runs over 25 minutes without a real defect, the verifier proposes moving a permanent domain to one-off. The owner decides.
