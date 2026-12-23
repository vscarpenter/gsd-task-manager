---
name: verify
description: Pick and run the right end-to-end check for a change to the GSD web app, then report evidence. Use before every commit that changes app, sync, reminder, service-worker, or MCP code, and whenever you're asked to verify, prove, or smoke-test a change. Routes to the repo's specialized verify-* skills.
---

# verify

This skill chooses the check. The skill it routes to holds the steps. Load that skill and follow it instead of working from this table alone.

## 1. See what changed

```bash
git status --short
git diff --stat HEAD
```

## 2. Route it

Run every row that matches. A change to sync code that also changes a component needs both.

| The change touches | Use |
|---|---|
| `.tsx` or `.jsx` in `components/` or `app/`, on the dev server | `verify-frontend-change` |
| Capture, tasks, search, Review, import, export, the CSP, or the service worker | `verify-gsd` |
| Which account a sync write lands in: sign-in, sign-out, `sync_config`, the queue | `verify-sync-session` |
| Push, pull, cursors, or last-write-wins between devices | `verify-sync-convergence` |
| Failed pushes, retry counts, or exhausted queue rows | `verify-retry-budget` |
| Any writer to `tasks`, `archivedTasks`, or `deletedTasks` | `verify-task-tombstones` |
| Reminders, snooze, or due times | `verify-reminders` |
| `packages/mcp-server/**` | `bun run --cwd packages/mcp-server typecheck:tests`, the package's tests, and `.claude/rules/mcp-server.md`. The browser skills don't cover this surface. |

Each specialized skill lists its exact files in its description. When this table and a description disagree, follow the description and fix the table.

If only docs or tests changed, say so and stop. If nothing matches, use `verify-gsd` with an ad hoc journey, and tell the user the route is missing.

## 3. Rules for a pass

- A pass needs something you observed: a screenshot, a trace, rows read back, or a model-check result. Typecheck, lint, and unit tests are preconditions.
- A model check proves the model. It doesn't prove the running app, so say which one you ran.
- Never make a failing check pass by adding a retry, a sleep, or a skip. Find the cause or report the failure.
- Don't edit a `verify*` skill, a journey, or a model in the same change it's judging, unless the behavior was meant to change. If you do, say so first in the report.
- If you couldn't run a check, report DEFERRED and why.

## 4. Report

Use the template in `verify-frontend-change`. Name each skill you ran, where its evidence is, and what you didn't check.
