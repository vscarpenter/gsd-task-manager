# Review rules

These rules are for reviewing changes to this repo. Coding conventions live in `CLAUDE.md` and `coding-standards.md`, so don't repeat them here.

## What failure looks like here

GSD holds people's tasks, mostly on their own devices with no server copy. Rank findings by this order:

1. **It loses or resurrects a task.** A lost edit, a deleted task that comes back, a task in two tables, or an import that drops rows.
2. **It leaks a task.** Task content leaves the device in local-only mode, or lands in another account.
3. **It lies.** The UI reports saved, synced, or deleted when that didn't happen.
4. **It breaks offline.** The app needs a network or an account for something that worked without one.

Report anything in these four groups as Important, even when the trigger is rare.

## Always check

- Writes to `tasks`, `archivedTasks`, or `deletedTasks` against `.claude/rules/archive-tombstone.md`.
- Changes in `lib/sync/**` against `.claude/rules/pocketbase-sync.md`, including that each write re-reads `sync_config` inside its transaction.
- Changes at a trust boundary against `docs/security-trust-boundaries.md`. If the PR moves a boundary, the PR must update that file.
- A new outbound request, log line, or cache entry for task content or tokens.
- A new task field across the schema, the mapper, export and import, and the MCP server.
- Whether the PR says how the change was verified in the running app. If it changes behavior and shows no evidence, say so.

## Don't report

- Anything ESLint, the typecheck, `quality:shape`, `knip`, or the `pr-shape` check already enforces.
- The accepted risks in `SECURITY.md` under "Known Trade-offs", unless the PR makes one worse.
- Style preferences in `docs/superpowers/**`, `tasks/**`, and `public/docs/**`.
- The dependency version in a Dependabot PR. Review what the new version changes for this repo.

## Evidence and volume

- Give the file and line, the input or state that triggers the bug, and the wrong result. Leave out a finding you can't describe that way.
- Post at most three nits.
- On a second review, check the fixes and the new commits. Don't raise new nits on lines you already reviewed.
- Start the summary with the number of Important findings. If there are none, say so plainly.
