---
name: verify
description: Pick and run the right end-to-end check for a change to the GSD web app, then report evidence. Use before every commit that changes app, sync, reminder, service-worker, or MCP code, and whenever you're asked to verify, prove, or smoke-test a change. Routes to the repo's specialized verify-* skills.
---

# verify

This skill chooses the check. The skill it routes to holds the steps. Load that skill and follow it.

## 1. See what changed

```bash
git status --short
git diff --stat HEAD
```

## 2. Route it

Read the `description` in every `.claude/skills/verify-*/SKILL.md`. Those descriptions are the only routing table. Run every specialized skill whose description matches the change. A change to sync code that also changes a component needs both.

`packages/mcp-server/**` is not covered by those browser skills. For that surface run `bun run --cwd packages/mcp-server typecheck:tests`, the package's tests, and follow `.claude/rules/mcp-server.md`.

If only docs or tests changed, say so and stop. If nothing matches, use `verify-gsd` with an ad hoc journey, and tell the user the route is missing.

## 3. Rules for a pass

- A pass needs something you observed: a screenshot, a trace, rows read back, or a model-check result. Typecheck, lint, and unit tests are preconditions.
- A model check proves the model. It doesn't prove the running app, so say which one you ran.
- Never make a failing check pass by adding a retry, a sleep, or a skip. Find the cause or report the failure.
- Don't edit a `verify*` skill, a journey, or a model in the same change it's judging, unless the behavior was meant to change. If you do, say so first in the report.
- If you couldn't run a check, report DEFERRED and why.

## 4. Report

Use the template in `verify-frontend-change`. Name each skill you ran, where its evidence is, and what you didn't check.
