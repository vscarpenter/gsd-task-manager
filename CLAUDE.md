# CLAUDE.md

Guidance for Claude Code working in this repository. Coding standards live in @coding-standards.md (imported). Path-scoped rules live in `.claude/rules/*.md` and auto-load when their globs match.

## Project Overview

GSD Task Manager is a privacy-first Eisenhower matrix task manager built with Next.js 16 App Router. All data is stored locally in IndexedDB via Dexie, with JSON export/import for backups. The app is a PWA that works completely offline.

**Key Features:**
- **Single-Matrix UI (v9)** — Simplified single-matrix layout with capture-bar; see `docs/adr/0011-v9-single-matrix-refactor.md`
- **Optional Cloud Sync** — Multi-device sync via self-hosted PocketBase at `https://api.vinny.io` (OAuth with Google, GitHub, or Apple)
- **MCP Server Integration** — AI-powered task management through Claude Desktop with natural language queries
- **Realtime Sync** — PocketBase SSE (Server-Sent Events) for instant cross-device updates
- **iOS-style Settings** — Full-page settings with grouped layout and modular sections (`components/settings-page/`)
- **Command Palette** — Global ⌘K/Ctrl+K task search and actions are wired through `components/matrix-simplified/app-shell.tsx`

**Path-scoped rules** (auto-loaded by glob — open these only when working in the matching subtree):
- `.claude/rules/pocketbase-sync.md` — PocketBase v0.23+ gotchas, sync architecture, OAuth callback debugging
- `.claude/rules/testing.md` — Test runner, TDD workflow, jsdom/bun gotchas
- `.claude/rules/sw-cache.md` — Service worker multi-cache strategy (ADR 0012)
- `.claude/rules/mcp-server.md` — MCP server package conventions and tool layout
- `.claude/rules/archive-tombstone.md` — The `archivedTasks` and `deletedTasks` tombstone invariant (ADRs 0013 and 0015); read before writing to `tasks`, `archivedTasks`, or `deletedTasks`

## Design Context

Strategic design intent lives in `PRODUCT.md` (root). Read it before UI/UX work or when running any `/impeccable` command.

- **Register:** `product` — design serves the task (the matrix, capture bar, settings, dashboard), not a marketing surface.
- **Personality:** calm & focused. Anti-references: flashy-AI startup, gamified todo toy, dense enterprise PM, generic SaaS dashboard.
- **Principles:** tool disappears into the task · privacy is the foundation · the matrix is the argument · earned familiarity over novelty · delight in moments, restraint on pages.
- **Visual system:** Inkwell 1.4.0 "GSD Editorial" — warm paper surfaces, graphite ink, Newsreader serif display over system sans, and restrained tide (#2C6680) for global interaction, with four matrix-only quadrant families. Runtime primitives live in `app/css/inkwell-tokens.css`; quadrant washes/headers live in `app/globals.css`; the durable contract is `DESIGN.md` plus `.ui-craft/brief.md` and `.ui-craft/tokens.md`. Tide is interaction ink, never gradient decoration. WCAG AA is the baseline, and quadrant titles must use `--q*-ink` rather than raw pigment.

## Security Context

Before changing sync, sign-in, import, web capture, the service worker, or the MCP server, read `docs/security-trust-boundaries.md`. It lists each boundary, the controls that must stay, and the tests that cover them. `.oss-scanner/threat_model.md` covers where untrusted input enters and which components matter most. Weigh a risk against those two files instead of assuming the worst case. Review rules live in `REVIEW.md`.

## Core Commands

### Development
- `bun install` - Install dependencies
- `bun dev` - Start the dev server at `http://localhost:3000`

### Testing & Quality
- `bun run test` - Run Vitest tests in CI mode (`bun test` invokes bun's built-in runner, not vitest)
- `bun run test:watch` - Run Vitest in watch mode
- `bun run test -- --coverage` - Generate coverage report (target: ≥80%)
- `bun run typecheck:tests` - Typecheck the Vitest suites through `tsconfig.tests.json`, because `tsconfig.json` leaves `tests/` out. `bun run typecheck:e2e` checks the Playwright specs through `tsconfig.e2e.json`. `bun run --cwd packages/mcp-server typecheck:tests` checks the MCP tests.
- `bun run quality:bundle` - Check first-load JavaScript per route against `scripts/bundle-budget.json` (needs a built `out/`; refresh with `node scripts/check-bundle-budget.cjs --write-baseline` after `bash scripts/build-local.sh`)

### Build & Deployment
- `bun run build` - Build the static export into `out/`
- `./scripts/deploy-cloudfront-function.sh` - Deploy CloudFront Function for SPA routing

**CloudFront Edge Routing**: S3 doesn't serve `index.html` for directory paths, so `cloudfront-function-url-rewrite.cjs` appends `/index.html` to every extensionless path. The rule is generic, so a new App Router route needs no function deploy. The app deploy uploads the route's `index.html`, and the route works. Run the script only when a function file changes; the `deploy-cloudfront-infra` workflow already does that on `main`. A manual run needs `CLOUDFRONT_DISTRIBUTION_ID` (production is `E1T6GDX0TQEP94`, as in `scripts/deploy-prod.sh`). A route whose page is missing returns the root page with a 200, so check a new route by its `<title>`, not its status code.

## Architecture

### Quadrant System
Tasks are classified by `urgent` and `important` boolean flags:
- `urgent-important` - Do first (Q1)
- `not-urgent-important` - Schedule (Q2)
- `urgent-not-important` - Delegate (Q3)
- `not-urgent-not-important` - Eliminate (Q4)

Logic in `lib/quadrants.ts` with `resolveQuadrantId()` and `quadrantOrder`.

### Key Patterns
- **Client-side only**: Static export with no runtime server and no API routes. Interactive components use `"use client"`; a few pages and `app/layout.tsx` have no directive and prerender at build time
- **Live reactivity**: `useTasks()` returns live data via `useLiveQuery`
- **Validation**: All task operations validate with Zod schemas before persisting
- **Keyboard shortcuts (v9)**: n=new task, /=search; help-drawer documents others
- **Recurring tasks**: Completed recurring tasks auto-create next instance
- **Enhanced search**: Includes tags and subtasks

### PWA, Cloud Sync, MCP Server
Architecture details for these subsystems live in path-scoped rules:
- PWA / service-worker cache strategy → `.claude/rules/sw-cache.md` (auto-loads on `public/sw.js`, `public/sw-*.js`, `lib/sw-cache-logic.ts`, `components/pwa-register.tsx`, `public/manifest.json`)
- PocketBase sync + OAuth → `.claude/rules/pocketbase-sync.md` (auto-loads on `lib/sync/**`, `lib/schema.ts`, `scripts/setup-pocketbase-collections.sh`)
- MCP server package → `.claude/rules/mcp-server.md` (auto-loads on `packages/mcp-server/**`)
- Archive/sync tombstone invariant → `.claude/rules/archive-tombstone.md` (auto-loads on `lib/archive.ts`, `lib/trash.ts`, `lib/tasks/**`, `lib/sync/**`, `lib/db.ts`, `lib/db-migrations.ts`, `app/(archive)/**`)

**Quick refs that survive without opening a rule file**:
- Backend: self-hosted PocketBase at `https://api.vinny.io`; admin UI at `/_/`.
- MCP server: `packages/mcp-server/` workspace; build with `npm run build`; 20 tools exposed.
- Cache layers: `gsd-immutable-v1` (hashed, cache-first), `gsd-pages-v{v}` (network-first), `gsd-runtime-v{v}` (cache-first).

## Testing Guidelines
- UI tests in `tests/ui/`, data logic in `tests/data/`
- E2E tests in `tests/e2e/` using Playwright
- Use `@testing-library/react` and `@testing-library/jest-dom` for unit tests
- Coverage thresholds: 80% statements, 80% lines, 80% functions, 75% branches

### E2E Testing
- Playwright tests in `tests/e2e/` with auto-starting dev server (`playwright.config.ts`)
- Tests run against Chromium, Firefox, WebKit
- `bun run test:e2e:export` runs every spec against the built `out/` under the production CSP (`playwright.export.config.ts`, port 3100, 2 workers on CI). This is the suite CI runs, split across the `e2e-shard` jobs in `ci.yml`. The required `e2e (<browser>)` checks pass only when every shard passed. The dev-server config stays for local iteration. Run `bun run build:e2e` first so the compiled-in backend URL matches the production CSP; feedback requests are intercepted by the tests. React's dev-only warnings (duplicate keys, invalid nesting, StrictMode double effects) no longer fail CI, so run `bun run test:e2e -- --project=chromium` before shipping UI work.
- IndexedDB is cleared between tests automatically; root URL redirects to the about page on first load
- Use `data-testid` attributes on components for stable selectors
- Page Object Model for maintainable test fixtures

### Verifying a change
Run the **`verify`** skill before committing a behavior change. It routes to the right `verify-*` skill for the files you touched.

### Verifying UI changes in the running app
After editing any `.tsx`/`.jsx` under `components/` or `app/` — matrix, dashboard, capture bar, settings, task cards — confirm it works in the **running app**, not just by reading the diff, before pushing or opening a PR. Use the **`verify-frontend-change`** skill (invoke explicitly with `/verify-frontend-change`): it drives the live app, seeds IndexedDB for data-dependent surfaces, and busts the PWA service-worker cache. Two repo-specific traps make a naive screenshot lie — the service worker serves **stale JS chunks** (you "verify" old code) and data surfaces **render empty on a fresh load** (you "verify" nothing) — so reach for the skill rather than eyeballing a screenshot.

## Code Style
- **TypeScript strict mode** with Next.js typed routes
- **Naming**: PascalCase for components/types, camelCase for functions, kebab-case for files
- **Tailwind**: Group classes by layout → spacing → color
- **Imports**: Use `@/` alias for all internal imports

## Development Notes

### Non-Obvious Dependencies

These packages are not self-explanatory from their names alone:

- **`@tanstack/react-virtual`** — Virtual scrolling for the archive and sync-history lists; only renders visible DOM rows, preventing performance degradation when lists grow into hundreds of tasks.
- **`@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`** — Accessible, headless drag-and-drop primitives. Supports screen readers and full keyboard navigation, unlike most DnD libraries.
- **`recharts`** — Lightweight, composable chart library used for dashboard analytics (the completion trend chart). Chosen for small bundle size and React-native API.
- **`sonner`** — Accessible toast notifications (ARIA live regions, focus management). The app uses `toast.error()` for user-facing errors instead of `window.alert()`.
- **`babel-plugin-react-compiler`** — Enables the React compiler for automatic memoization optimization, reducing manual `useMemo`/`useCallback` boilerplate.
- **`canvas-confetti`** — Task completion celebration animation. Pinned to exact version `1.9.4` for reproducible builds (the API changed in v2).
- **`nanoid`** — Cryptographically-secure unique ID generation for tasks, subtasks, and other local records (`lib/id-generator.ts`). Produces URL-safe IDs smaller than UUIDs.

### Schema & Database
- Task schema changes require updating `lib/schema.ts`, export/import logic, and test fixtures
- Database versions and migrations are registered in `lib/db-migrations.ts`, which `lib/db.ts` calls.
- New task fields (recurrence, tags, subtasks, dependencies) are optional with sensible defaults
- **Import schema** uses `.strip()` (not `.strict()`) to accept legacy exports with extra fields (e.g., `vectorClock` from the old Cloudflare sync system)
- Export schema still uses `.strict()` to ensure clean outgoing data

### Dependencies System
- Always validate circular dependencies before adding relationships
- Clean up references when deleting tasks (`removeDependencyReferences()`, or `removeDependencyReferencesInTransaction()` inside an open transaction, as `deleteTask` does)
- Consider blocking/blocked relationships for dependency-aware features

### Navigation & UI
- Use `useViewTransition()` hook for client-side navigation with View Transitions API
- Button component variants: "primary" | "subtle" | "ghost" | "destructive" (no size prop)
- Smart view keyboard shortcuts and header pinning were removed in v9 (see ADR 0011). Smart views remain as an opt-in strip above the matrix (Settings › Features), which also lists custom views stored in the `smartViews` table.

### Cloud Sync, MCP Server, OAuth
Detail moved to path-scoped rules — see `.claude/rules/pocketbase-sync.md` and `.claude/rules/mcp-server.md`. Those auto-load when you edit the relevant subtrees.

### Test-Driven Development (TDD)

**TDD is the default workflow for this project.** For any change that adds or modifies behavior:

1. **Red** — Write a failing test first that describes the expected behavior
2. **Green** — Write the minimum implementation to make the test pass
3. **Refactor** — Clean up while keeping tests green

**When to apply TDD:**
- New components or functions → write render/unit tests first
- Bug fixes → write a test that reproduces the bug first
- Refactors that change behavior → write tests for the new behavior before changing code

**When TDD is optional:**
- Pure CSS/styling changes with no behavioral difference
- Renaming/moving files with no logic changes
- Documentation-only changes

**Verification:** Run `bun run test -- --coverage` after implementation. Coverage for changed files must be ≥80% across statements, lines, and functions.

### Comprehension quiz scope
The quiz in `coding-standards.md` (Phase 3, Comprehension Gate) applies to PRs that touch any of these paths, where a misunderstanding can lose or corrupt user data:
- `lib/sync/**`
- `lib/schema.ts`, `lib/db.ts`, `lib/db-migrations.ts`, `docker/pb_migrations/**`, `docker/pb_hooks/**`
- `lib/tasks/import-export.ts`, `lib/tasks/import-check.ts`, `lib/tasks/import-id-remap.ts`
- `packages/mcp-server/src/write-ops.ts`, `packages/mcp-server/src/write-ops/**`, `packages/mcp-server/src/tools/handlers/write-handlers.ts`

Other non-trivial PRs get the change report without a quiz.

### Pre-commit
- Run `bun run test`, `bun typecheck`, `bun run typecheck:tests`, `bun run typecheck:e2e`, `bun lint`, `bun run quality:shape`, and `bun run knip` before committing (CI's lint job runs the last three)
- Static export mode means no API routes or SSR

### Testing
Detail moved to `.claude/rules/testing.md` — auto-loads when editing `tests/**` or test setup. TL;DR: use `bun run test` (not `bun test`), `fake-indexeddb` is auto-imported, `vitest.setup.ts` replaces jsdom-under-Bun's broken `localStorage` stub with an in-memory store, so `clear()` and `removeItem()` both work.

## Git Workflow

**Default commit flow**: when the user says "commit and push", "commit, push, create a PR", or any close variant, invoke the `commit-commands:commit-push-pr` skill rather than composing the steps by hand. Write a descriptive conventional commit message and create a PR unless told otherwise. Leave the version alone: bumps go in their own `chore(release)` PR (see `.claude/commands/release.md`), and the `pr-shape` check fails any other PR that changes a `package.json` version.

**PR shape**: one concern per PR, at most 15 changed files (lockfiles and `tasks/` don't count). The `pr-shape` check enforces both limits; add the `large-pr` label only when one concern needs more files.

**Branch rule**: never commit on `main`. Create a feature branch (`<type>/<short-desc>`) first. A `PreToolUse` hook (`.claude/hooks/no-main-commits.sh`) enforces this.

Coding standards: see @coding-standards.md (imported).

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues on `vscarpenter/gsd-task-manager`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default label vocabulary (needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context repo: `docs/adr/` at the root, plus one root `CONTEXT.md` once it exists (none yet). See `docs/agents/domain.md`.
