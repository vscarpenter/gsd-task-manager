# Focus walks and the What's new cue (2026-12-25)

Branch `claude/focus-walk-whats-new-6rc36t`, off main at `0c6a127`. Standard tier: one e2e helper, no app code.

- [x] Symptom. "focus clears the fixed chrome at 200% text" failed in Chromium on two of the four CI jobs that ran it after #839 merged, and needed a retry on a third. Each failure names one stop, 131px below where it settles.
- [x] Cause. A first run records its What's new version when the cue's lazy code arrives, about 300ms after the matrix. `loadFocusMatrix` seeds and reloads sooner, so the reloaded page has tasks and no version. The cue then mounts during the walk and pushes the cards under the dock.
- [x] Why it hid before. Typing the tasks into the capture bar took seconds, so the version was always on record before the reload.
- [x] Red first. With DejaVu Sans as the default sans font, which gives CI's pixel positions, 13 of 40 local Chromium runs failed with CI's message: `Tab: Add to Do First (top 544, bottom 570)`. The cue mounted in four of 10 traced runs.
- [x] `loadFocusMatrix` waits for the recorded version before it seeds. The reloaded page is then up to date, so the cue never mounts.
- [x] Green. 0 of 40 fail under the same setup, and the cue mounted in none of 10 traced runs. `focus-not-obscured`, `text-scaling`, and `whats-new` pass in Chromium against the export.
- [x] Gates: lint on the changed file, both typechecks, and the 22 e2e guard tests pass. No typecheck covers `tests/e2e`.

## Resuming From Here

- **Done:** one commit on the branch, pushed, PR open.
- **Next:** CI shows Firefox and WebKit, which this container can't run.
- **Blocked:** nothing.
- **Found on the way, not fixed:** a returning user with unseen notes gets the cue about 300ms after the matrix, and it moves the matrix down one to three lines. That's app behavior, so I left it.
- **Probably the same cause, not retested:** the "extra scroll in both phone cases on Chromium after seeding" noted below.

# Batch the focus fixtures

- [x] Measure the nine captures called out in the WebKit focus walk notes below.
- [x] Reuse the browser verification seeder for both focus suites. Check the card count on reload and keep the keyboard walks unchanged.
- [x] Compare the same 1024 by 700 setup on the production export, three runs per case. Median setup fell from 15.43 to 3.00 seconds on WebKit and 4.57 to 1.58 seconds on Chromium. The nine titles appeared in the same order.
- [x] Both typechecks, lint on the changed files and the nine e2e quality gate tests passed.
- [x] Keep UI capture for the scroll restoration group. The first CI run showed an extra scroll in both phone cases on Chromium after seeding. The remaining keyboard walks avoid 202 captures per full run.

# WebKit focus walk timeout (2026-12-24)

Branch `fix/webkit-focus-not-obscured-timeout`, off main at `7e94a84`. Standard tier: one e2e helper, no app code.

- [x] Cause. "focus stays visible inside a small pinned stage" timed out on WebKit in 3 of the last 14 CI runs, on all three attempts each time. Nothing hung. The traces show 104 to 109 of 120 presses done at 60 seconds, with each focus check taking about 410ms.
- [x] Those three runs landed on slower runners. Every focus walk in the file ran about 1.6 times longer there, and this test needed about 67 seconds against its 60.
- [x] Why a check is slow. Most card controls open a tooltip on focus, and WebKit on Linux then repaints the card and quadrant shadows. That one frame took about 220ms on a 12-core machine, against 27ms with shadows off. Chromium and Firefox take about 14ms either way.
- [x] Red first. In the Playwright 1.66.1 container on 1.5 CPUs, the unchanged test timed out at 60 seconds.
- [x] `findHiddenFocusStops` turns `box-shadow` off for the walk and puts it back afterward. The check reads positions only, and a shadow never moves a box.
- [x] Green. The same 1.5-CPU run passes in 56.2 seconds, most of it setup. On 4 CPUs the test went from 50.7 to 27.2 seconds, and the whole file from 3.8 to 2.1 minutes.
- [x] `focus-not-obscured` and `text-scaling` pass on WebKit, Chromium, and Firefox in the container, against the export.
- [x] Gates: unit 5,486 passed in 397 files. Both typechecks, lint, shape, and knip pass.

## Resuming From Here

- **Done:** one commit on the branch. Not pushed.
- **Next:** push and open the PR. Only CI shows the WebKit times on GitHub's runners.
- **Blocked:** nothing.
- **Left alone:** the 60 and 180 second budgets, and the comment above them that quotes the old timings.
- **Found on the way, not fixed:** setup is now the larger half of this test. Nine captures through the capture bar took 5 to 9 seconds in WebKit.
- **Not run:** the full e2e suites. `verify` stops here, because only test code changed.

# Bun pin moves to 1.5.0 (2026-12-24)

Branch `chore/bump-bun-1.5.0`, off main at `58aa619`. Standard tier: one version in 11 files, no app code.

- [x] Red first. `security-hardening-scripts.test.ts` failed on `bun@1.4.4`, and the checker's "exits 0 on this checkout's Bun" case failed under local Bun 1.5.0.
- [x] `packageManager`, `.bun-version`, the README, and the 10 `bun-version` pins in five setup files say 1.5.0.
- [x] `docker/Dockerfile` takes the `oven/bun:1.5.0` digest (`sha256:01967713`). The old digest was the 1.4.5 image, which Dependabot wrote in #812.
- [x] The two CLI mismatch cases in `check-bun-version.test.ts` fake Bun 0.0.1 and read the pin from `package.json`. They used to fake 1.5.0, which now is the pin.
- [x] `bun install --frozen-lockfile` on Bun 1.5.0 changes nothing. Bun 1.5.0 wrote this lockfile in #833.
- [x] Gates on bun 1.5.0: unit 5,486 passed in 397 files. Both typechecks, the MCP test typecheck, lint, shape, knip, and both audits pass.
- [x] The builder stage builds under Podman on amd64 with the new digest. Its `bun install` passes the pin check, and the static export compiles.
- [x] `verify-gsd` on the export built with Bun 1.5.0: doctor passes, and the `capture` journey passes 12 of 12. Evidence is in `.claude/verify-gsd-runs/run-20261224-080207-230988/`.

## Resuming From Here

- **Done:** one commit on the branch. Not pushed.
- **Next:** push and open the PR. CI has to prove that `setup-bun` installs 1.5.0 on the runners.
- **Blocked:** nothing.
- **Found on the way:** `Publish Docker Image` has failed on `main` since #835. The pin check rejects the image's Bun 1.4.5 against the 1.4.4 pin. This change fixes it, because the pin and the image agree again.
- **Watch:** Dependabot refreshes the `oven/bun:1` digest on its own. The next Bun release will break the image build the same way until the pin moves with it.
- **Route missing:** no `verify-*` skill covers a toolchain pin, so `verify` fell back to `verify-gsd`.
- **Found on the way, not fixed:** `gsd-verify` needs `lsof`, and this Linux machine has none. Doctor fails its port check without it. This run used a temporary stand-in built on `ss`.
- **Not run:** the Playwright e2e suites, the bundle budget, the runtime stage of the image, and the arm64 build.

# Dependency update and v15.4.1 (2026-12-23)

Branch `chore/disable-next-agent-upgrade`, off main at `7aeedbc`. Standard tier: pins, one config flag, and the version in two files.

- [x] `next.config.ts` sets `experimental.agentUpgrade` to `false`. A `next dev` run afterward left the upgrade block out of `AGENTS.md`.
- [x] `AGENTS.md` takes the `##` heading that `next dev` writes, so the dev server stops dirtying the file.
- [x] Every direct pin moves to its latest release except typescript 6.0.3. bun skips packages named in overrides, so vite, typescript-eslint, and @radix-ui/react-dialog moved by hand.
- [x] Bundle baseline refreshed. The update adds 1.3 to 3.4 KB gzip per route.
- [x] `package.json` and `README.md` say 15.4.1.
- [x] Gates: unit 5,461 tests, both typechecks, lint, shape, knip, license check, build, bundle budget, and `bun audit`.

## Resuming From Here

- **Done:** one commit on the branch, pushed and open as one PR.
- **Next:** the owner's review and merge. `pr-shape` fails on this PR, because it carries the version bump under a `chore(deps)` title. The owner chose one PR.
- **Blocked:** nothing.
- **Assumptions:** the MCP workspace stays as it is, since the security test pins its versions. No `whats-new.json` entry, because nothing a user sees changed.
- **Not run:** the Playwright e2e suites.
- **Watch:** local Bun 1.5.0 wrote the lockfile and CI pins 1.4.4. The lockfile version field is unchanged.

# Release prep: v15.4.0 (2026-12-20)

Branch `chore/release-15.4.0`, off main at `7f20215e`. Standard tier: the version in two files, and three new entries in `lib/whats-new/whats-new.json`.

- [x] `package.json` and `README.md` say 15.4.0. It's a minor bump for two features, #829 and #830.
- [x] Notes for web 15.4.0, Apple 4.1.0, and Android 1.0.1. This file is the authority, and both apps copy it byte for byte.
- [x] Gates: unit 5,461 tests, both typechecks, lint, shape, and knip.

## Resuming From Here

- **Done:** the bump and the notes, open as #831, the `chore(release): v15.4.0` PR.
- **Next:** the owner's review and merge. After it merges: tag `v15.4.0` and create the GitHub release.
- **Blocked:** nothing.
- **Assumptions:** the Apple notes name the account hold, which is open as gsd-iosapp #125. The Android notes name the refresh fix, which is open as gsd-android #128. If either stays out of its release, its line comes out of the notes.

# Reminder actions on the web (2026-12-19)

Branch `feat/reminder-actions`, off main at `28c1aa44`. Non-trivial tier: 15 files, a new contract between the service worker and the app, and ADR 0025. The owner approved the feature and its two rules, and the coordinator's brief stood in for `tasks/spec.md`.

A click on a web reminder now opens its task. Where the browser draws notification buttons, a reminder carries Complete and Snooze 1 hour. The service worker writes no task: it leaves what the click asked for in `gsd-control-v1`, and the matrix does the work.

- [x] Red, then green, one behavior at a time. `tests/data/reminder-actions.test.ts` and `tests/data/use-reminder-actions.test.ts` name each one in a `describe` block.
- [x] Mutation check. Breaking the guards in the hook and the plan failed 11 unit tests. Serving the old `sw.js` listener failed both e2e tests.
- [x] `MatrixSimplified` sat at its 268-line shape baseline. The hook call took the line that joining the two-line `handleInspectOpen` arrow freed.
- [x] TLA+ reminder model: all six configs match before and after. The change writes no reminder field. Snooze reaches `snoozeTask` through `handleSnooze`, which the model already has as `YouSnooze`. The sync commit stays at `dd32e08c`.
- [x] Browser, Chromium 160 on the production build under the production CSP: 13 journeys pass on the final code. They run the shipped `notificationclick` listener in the real worker with a script-built event. They cover three time zones, 320 and 1280 px, light and dark, and the keyboard.
- [x] Found on the export e2e run: the production build dropped the hook's `if (!worker) return;`, and 13 older tests failed at matrix mount. The hook now tests `"serviceWorker" in navigator` first, and the compiled chunk keeps the check.
- [x] Found on the WebKit e2e run: 3 tests failed on `Cache API operation failed: Context is stopped`. WebKit logs it when a page leaves during a cache read, and the hook read on every matrix mount. The mount read now needs a service worker and granted notification permission.
- [x] Gates on the final code: unit 5,411 tests in 394 files, both typechecks, lint, shape, knip, build, and the bundle budget. `/` grows 916 bytes gzip and every other route about 440.
- [x] Export e2e on the final code: Chromium 227 passed. Firefox 210 passed and 17 skipped.
- [ ] Export e2e in WebKit on the final code. The one full run came before the two fixes above: 199 passed, 20 skipped, 8 failed. Four of the 8 fail on main too (`toast-undo-key`). The Mac's window server restarted at 23:32Z, and WebKit hasn't launched since.
- [x] Docs: ADR 0025, `lib/notifications/README.md`, `components/matrix-simplified/README.md`, and `.claude/rules/sw-cache.md`.
- [x] Found by a blind review, and confirmed in Chromium 160: the worker picked "the matrix window" by `client.url`, which is the URL a window was created with. A window opened on the matrix and moved to Settings got a message nothing heard, and the click did nothing. The worker now nudges the app window used last, and `useReminderClickRoute` in `AppShell` goes to the matrix from another view. A third e2e test failed first and passes now.
- [x] Same review: the matrix's runs go one at a time, the docs say a click writes no task (the background check still marks reminders sent), and 14 mutations each fail a unit test, four of them survivors the review found.
- [x] Gates after that fix: unit 5,421 tests, both typechecks, lint, shape, knip, build, and the bundle budget. The one reminder spec passes in headless Chromium, 3 of 3. The rest of the e2e suite hasn't run on this code.
- [ ] The branch now changes 16 counted files, one over the PR-shape limit (`components/matrix-simplified/app-shell.tsx` joined). The PR needs the `large-pr` label, or the ADR moves to its own PR.

## Resuming From Here

- **Done:** the feature, its tests, the docs, and every local gate, committed on `feat/reminder-actions`. Nothing is pushed.
- **Next:** the owner reviews, then pushes and opens the PR. Run `bun run test:e2e:export -- --project=webkit` once the Mac has a desktop session again. A real click on a real notification still needs a person: Chrome on a desktop, then Safari and Firefox for the click-only path.
- **Blocked:** the WebKit rerun. It needs a desktop session on the Mac.
- **Assumptions:** a click stays fresh for five minutes. The matrix reads the cache at mount only with a service worker and granted notification permission. The click opens the read-only inspector, and an open dialog gets a toast that names the task. The worker never navigates a window that shows another page. The `new Notification()` fallback keeps its focus-only click. No help text or release note changed.
- **Known limits:** Sign-out and Reset Everything delete `gsd-control-v1` with every other `gsd-` cache, so a click made just before either one does nothing. A tab that loaded before the release acts only after its next reload. On the dev server, a spec on the full Chromium channel can fail on a `/favicon.ico` 404, as `background-reminders.spec.ts` does on main.

# Dependency update (2026-12-15)

Branch `chore/deps-update-2026-12-15`, off main at `26ef8ca`. Standard tier: the owner asked for `bun audit` and `bun update` across all dependencies.

- [x] Audit before: one low finding, minimatch GHSA-3924-r96c-gp9w (11.0.6 to 11.0.9). Audit after: no vulnerabilities in 733 packages.
- [x] `bun update` moved 44 transitive packages. Every direct pin is exact, so `bun update --latest` moved the 19 direct root packages, named one by one so `typescript` 6.0.3 stayed.
- [x] By hand, because bun skips packages named in `overrides`: `vite` 8.4.4, `postcss` 8.5.35, `typescript-eslint` 8.76.0, and `@radix-ui/react-dialog` 1.3.4 in both places, plus ten override-only pins (`minimatch` 11.0.13 clears the advisory).
- [x] MCP workspace: `@modelcontextprotocol/server` and `client` 2.5.0, `@types/node` 26.6.12, `eventsource` 5.1.7. Its pin test and README line follow.
- [x] jsdom 31.3.0 is in, after two holds. It ships `matchMedia` over a 1024x768 viewport and applies `<style>` rules with `!important`, so `vitest.setup.ts` always installs the never-matching stub, and the `global-error` palette test expects the control border `#938A7B` that a browser paints.
- [x] `scripts/license-policy.json`: the ten libvips exceptions move from 1.3.4 to 1.3.5. Same license, same reason.
- [x] Gates on bun 1.4.5 and Node 26.15.0: unit 5,331 passed in 392 files. Both typechecks, lint, shape, knip, and the license check pass. MCP build, test typecheck, and 626 tests pass. `build:e2e` passes, and Chromium passes 225 specs on the export. bun 1.4.4 accepts the lock under `--frozen-lockfile`.
- [x] `quality:bundle` failed on `/dashboard`, `/saved`, `/settings`, and `/sweep`. Measured against a build of main's lockfile, in KB gzip: Next 16.5.2 adds about 2.1 to every route, recharts 3.11.3 adds 12.8 to `/dashboard`, and the other bumps add about 1.4. Main already sat 1 to 4 KB over the baseline, inside the 5 KB allowance.
- [x] The owner chose to keep recharts 3.11.3 and refresh the baseline. `scripts/bundle-budget.json` is rewritten from a `build-local.sh` build, and `quality:bundle` passes.

## Resuming From Here

- **Done:** the update, the guard-test pins, the jsdom 31 test changes, the refreshed bundle baseline, and every local gate.
- **Merged:** #825 (`fd35d76`), with all 14 checks green.
- **Next:** the v15.3.1 bump is on `chore/release-15.3.1` as its own `chore(release)` PR, because `pr-shape` fails a bump anywhere else. After it merges: tag `v15.3.1` and create the GitHub release.
- **Blocked:** nothing.
- **Held back:** `typescript` 6.0.3 (typescript-eslint and Next need the TS 6 compiler API) and MCP Vitest 4.1.12 (the workspace hasn't migrated to Vitest 5).

# Canonical URL and sitemap alignment (2026-11-29)

Branch `fix/seo-canonical-url`, off main at `a12a5705`. Standard tier: four files and no new contract. It answers the preflight scan's "prod missing: canonical" warning.

Production serves `/about` and `/about/` as two 200 pages with the same HTML, and it answers every unknown path with the root page and a 200. The sitemap lists `/about`, but `trailingSlash: true` makes Next emit `/about/` for `og:url`, so the sitemap's "no-trailing-slash convention" never reached the served HTML.

- [x] Red: `tests/e2e/canonical-url.spec.ts` loads pages with JavaScript off. It expects one canonical link per page, the root page's canonical on unknown paths (export only), and each sitemap URL to be its page's canonical. All six cases failed on the pre-change export with zero canonical links.
- [x] Green: `alternates: { canonical: "./" }` in the root metadata. Next resolves `./` against each route and adds the trailing slash. Five cases passed; the sitemap case then failed on `/about` against `/about/`.
- [x] `public/sitemap.xml` lists `/about/`, and its comment says why.
- [x] `app/README.md` names `alternates` in the metadata line.
- [x] Gates: unit suite (388 files, 5,351 tests), both typechecks, lint, shape, knip, `build:e2e`. On the export, the new spec plus `about` and `first-time-redirect` pass on all three browsers (27 tests). On the dev server, five pass and the export-only case skips.
- [x] Local only, not committed: `preflight.yml` (gitignored) turns off `healthEndpoint`, since a static export has no `/health`.

Note: `out/404.html` names `/_not-found/` as canonical. Production never serves that file for unknown paths (they get the root page, byte for byte), and `not-found.tsx` is a client component, so it can't export metadata. Left alone.

## Resuming From Here

- **Done:** the fix, its test, and every local gate, committed on `fix/seo-canonical-url`.
- **Next:** push and open a PR when the owner asks. After deploy, curl `https://gsd.vinny.dev/about/` for the canonical link and rerun the preflight scan.
- **Blocked:** nothing.
- **Assumptions:** the sitemap's `lastmod` stays at 2026-06-25, since the page content didn't change. `.well-known/oauth-protected-resource` keeps its `/about` policy link; that file isn't a canonical claim.

# Pin the MCP dispatcher's tool-to-handler routing (2026-11-26)

Branch `claude/affectionate-hypatia-wlmc1x`, off main at `f59395f`. Standard tier: one new test file and no production change.

`src/tools/handlers/index.ts` sat at 60.86% statements and 40% functions, because no unit test dispatched most tools through `handleToolCall`.

- [x] `src/__tests__/tools/dispatcher-routing.test.ts`: one table-driven test over 19 tools, every one but `delete_task`. Each must reach only its own mocked handler, with the validated args.
- [x] Red check: three temporary changes to `index.ts` each passed `tsc` and failed only the rows meant to catch them. They wired `complete_task` to `handleDeleteTask` and `get_sync_status` to `handleGetTaskStats`, and made the runner skip validation. `index.ts` is back to its committed state.
- [x] The test also passes on #806's branch, where the dispatcher appends a delete confirmation after the validated args. It compares only the leading arguments each row lists, so either PR can merge first.
- [x] Gates: MCP `test:coverage` (580 tests, with `index.ts` at 100% of statements, functions, and lines), MCP `typecheck:tests`, both root typechecks, lint, shape, and knip.
- [x] Root `bun run test`: 388 files and 5,342 tests pass. The first run lost `tests/docker-migrations.test.ts`, which needs the `sqlite3` CLI that this cloud environment lacks. The rerun after `apt-get install -y sqlite3` was clean.
- [x] One `test(mcp)` commit on this branch, pushed, with a draft PR.

## Resuming From Here

- **Done:** the test, its red check, every local gate, and the draft PR.
- **Next:** CI on the draft PR, then the owner's review.
- **Blocked:** nothing.
- **Assumptions:** the table includes `create_task`, `update_task`, `complete_task`, and `bulk_update_tasks`, so the test mocks `write-handlers.js` too. The request said the write tools were covered elsewhere, but on main `delete_task` is the only one a unit test dispatches. `delete-confirmation.test.ts` exists only on #806's branch, and it dispatches only deletes.

# MCP server on SDK v2 and protocol 2026-07-28 (2026-11-26)

Non-trivial tier, seven PRs. Spec: `tasks/spec.md`, "Move the MCP server to SDK v2 and protocol 2026-07-28". Deviations: `tasks/implementation-notes.md`.

- [x] Spec (#801), PR 1 wire contract (#802), PR 2 v2 SDK on the 2025 protocol (#803), PR 3 serve 2026-07-28 over stdio (#804), all merged.
- [x] PR 4 on `feat/mcp-describe-server`: three red/green cycles, each red approved (AC7 server identity and instructions, AC8 tool and prompt titles and annotations, AC9 public cache hints), plus the approved test refactor.
- [x] PR 4 gates (root suite 5,342 tests, MCP suite 561, both typechecks, lint, shape, knip, coverage), SonarJS check (no finding on a changed line), merged as #805 (`f59395f`).
- [x] PR 5 on `feat/mcp-confirm-deletes`: three red/green cycles, each red approved (ask before a delete and write nothing without a yes; delete only what was confirmed, with signed stamps; the instructions' delete sentence, option A), plus the pb-sync-reviewer's empty-preview fix. Gates: root suite 5,342, MCP suite 593, both typechecks, lint, shape, knip, coverage. SonarJS: one new finding, the deprecated 2025 capability accessor.
- [x] PR 5 merged as #806 (`b37c478`).
- [ ] PR 6 on `feat/mcp-skills`, off main at `c04e0736`. Nine cycles, each red approved before its green; a guard test with no green proves its red by a reverted mutation:
  - [x] Cycle 1, AC18: the server declares the skills extension and lists exactly `daily-plan`, `safe-cleanup`, `triage`, and `weekly-review`. Green: the factory builds an `McpServer` (D1), `src/server/skills.ts` loads `skills/` once at startup, and four `SKILL.md` files carry frontmatter. MCP suite 617, root suite 5,342, all gates clean.
  - [x] Cycle 2: each skill body teaches its workflow rules; `safe-cleanup` matches the delete sentences in `src/server/instructions.ts`. MCP suite 618, root suite 5,342, all gates clean.
  - [x] Cycle 3, AC19: every skill file reads back through `resources/read` matching its published digest. Guard; red shown by detaching the catalog. MCP suite 620, root suite 5,342, all gates clean.
  - [x] Cycle 4, AC19: skills stay within Claude Code's scan limits, with no binaries or `dist/`. Guard; red shown on a scratch copy with a 410 KB binary in `triage/dist/`.
  - [x] Cycle 5, AC20: every backticked tool name in a skill is registered. Guard; red shown with an invented `archive_task` in a scratch copy.
  - [x] Cycle 6, AC21: `npm pack --dry-run` lists the four `SKILL.md` files. Green: `files` gains `skills/**`. MCP suite 623, root suite 5,342, all gates clean.
  - [x] Cycle 7, AC21: the loader finds `skills/` from the module's location, not `process.cwd()`. Guard; red shown with a cwd-relative root, which threw ENOENT.
  - [x] Cycle 8, AC22: a missing folder warns on stderr and tools still serve. Green: `loadGsdSkills` logs and returns undefined. MCP suite 625, root suite 5,342, all gates clean.
  - [x] Cycle 9, AC22: an invalid skill warns through the server's logger and the rest still load. Green: `onWarning` goes to the logger; refactor: the catch logs `String(error)`. MCP suite 626, root suite 5,342, all gates clean.
  - [x] README section on where skills load, `src/server/README.md`, `.claude/rules/mcp-server.md`. 14 files under the PR-shape count.
  - [x] Gates and SonarJS probe: one hit, the S1874 `getClientCapabilities()` line PR 5 accepted, unchanged here. Recipe saved to memory (`sonarjs-s1874-probe-recipe`).
  - [x] Pushed; draft PR #808 open.
  - [x] CI green on #808 (14 checks, SonarCloud 0 new issues), Claude and Codex reviews clean, owner's manual check, merged as `38f18f3e`.
- [x] PR 7 `chore(release): MCP v2.0.0`, merged as #809 (`52a4fc2b`): version pins, CHANGELOG, and the server card's `resources` capability (red approved first). Tag `mcp-v2.0.0` on `52a4fc2b`; publish run 45955316999 green after the owner approved `mcp-release`. npm `latest` is 2.0.0 (07:04Z 2026-11-27) with SLSA provenance, the four skills, and `engines.node >=22`.

## Resuming From Here

- **Done:** the seven-PR plan is complete. gsd-mcp-server 2.0.0 is on npm. The ledger is distilled into `tasks/lessons.md` (2026-11-27 entry). App v15.2.0 shipped on 2026-11-27: #810 merged as `d346f9d1`, tag `v15.2.0` on that commit, deploy run 45971762975 green, GitHub release created. Production serves `CACHE_VERSION` 15.2.0, the About page and `/index.md` pin `gsd-mcp-server@2.0.0`, and the discovery card reads 2.0.0 with `"resources": true`.
- **What's New sync (2026-11-27):** web #811 (`4b37e5e1`) added the Android 0.12.0 entry to the authority, and iOS #114 copied the file. Both files have md5 `26d0deaac598d044c971931de4de4d9f`. The Android copy is commit `07f606b` on the local gsd-android branch `docs/whats-new-sync-15.2.0` (worktree `GSD/wt/android-whats-new-sync`), based on the owner's unpushed `release/0.12.0`. Open its PR into `release/0.12.0` once that branch is pushed.
- **Next:** nothing in this plan. `main` CI on `52a4fc2b` had one Chromium e2e failure at `Install chromium` (a 403 from the runner's `packages.microsoft.com` apt source); one rerun passed (CI attempt 2), so every workflow on `52a4fc2b` is green. The README tree still lists `api/` as a legacy client and `analytics.ts` as a re-export, both removed in #791 (small doc follow-up).
- **Blocked:** nothing. SonarCloud passed #808 and #809 with 0 new issues.
- **Assumptions:** skill bodies start as one line in cycle 1; cycle 2's test drives the guidance.

# Correct the OAuth discovery claims (2026-11-25)

Branch `fix/oauth-discovery-claims`, off main and separate from the ARD work in #799. Standard tier: three static discovery files and their docs, with no code or infra change.

The discovery files named `api.vinny.io` as an OAuth authorization server, but it serves neither RFC 8414 nor OpenID metadata, and PocketBase issues its own tokens. The server card said `oauth2`, while the MCP server takes a pasted `GSD_AUTH_TOKEN`.

- [x] Red: tests that the protected-resource file, the API catalog, and the server card make none of those claims.
- [x] Green: trim the protected-resource file to its true fields, and drop the catalog link and the server card's `authentication` block.
- [x] ADR 0010 and `public/index.md` updated.
- [x] Gates: full suite with coverage (5,332), both typechecks, lint, shape, knip, build.
- [x] Commit `a5d9718c`, pushed, PR #800.

## Resuming From Here

- **Done:** merged in #800 as `028dd9cc` on 2026-11-25, after a rebase onto #799 and green CI (14 checks).
- **Deployed:** verified live on 2026-11-26. `oauth-protected-resource`, `api-catalog`, and `server-card.json` match the repo byte for byte. The local branch is deleted.
- **Next:** nothing for this fix.
- **Blocked:** nothing. No infra deploy is needed, because the edge function is unchanged.
- **Assumptions:** trimming beats deleting the protected-resource file. Deleting would also change the edge function's `Link` header, which means another gated infra deploy and overlap with #799.

# ARD agent-discovery manifest (2026-11-25)

Branch `feat/ard-manifest`. Standard tier: static discovery files plus one edge-function header, following ADR 0010. The isitagentready.com scan flagged the missing manifest; DNS-AID was reviewed and rejected (see the ADR's out-of-scope list).

- [x] Red: manifest shape, path parity, skill coverage, content-type script, CORS, and the `rel="ard"` Link entry.
- [x] Green: `public/.well-known/ard.json` plus a byte-identical `ai-catalog.json`, the response-headers function, and the content-type script.
- [x] ADR 0010 amendment, plus the ARD entry in `public/index.md` and `public/about/index.md`.
- [x] Gates: test with coverage (5,340), both typechecks, lint, shape, knip, check-models, build, bundle budget.
- [x] Commit `8ce338f5`, pushed, PR #799.

Separately, `deploy-cloudfront-infra` run 45756492871 (`deploy=policy`) redeployed the CSP without the Sentry host. It succeeded on 2026-11-26 at 05:15 UTC, and the live `connect-src` no longer lists `*.ingest.us.sentry.io`. The #566 run had timed out after 30 days at the `cloudfront-infra` approval gate.

## Resuming From Here

- **Done:** merged in #799 as `310e0048` on 2026-11-25, with CI green (14 checks). Both infra runs succeeded and were verified live on 2026-11-26: the CSP drops the Sentry host (45756492871), and the edge function sends `rel="ard"` on `/` and `access-control-allow-origin: *` on `/.well-known/` (45758475207).
- **Deployed:** verified live on 2026-11-26. `ard.json` and `ai-catalog.json` match the repo byte for byte and return `application/json` with `access-control-allow-origin: *`. The homepage `Link` header carries `rel="ard"`. The local branch is deleted.
- **Next:** the owner reruns the isitagentready.com scan. DNS-AID, OAuth discovery, auth.md, Poppy, and Search for Agents were reviewed and declined, so those checks stay red by choice.
- **Blocked:** nothing.
- **Assumptions:** `specVersion` "0.9" follows the AI Catalog README; the scanner only needs a non-empty string. Both manifest paths serve `application/json`, which the scanner requires.

# Dependency update (2026-11-25)

Branch `chore/deps-update-2026-11-25`, commit `39938bfd`. Standard tier: manifest pins, the lockfile, and one guard-test pin.

- [x] `bun audit` (clean) and `bun outdated` for the root and the MCP workspace.
- [x] Bump 12 exact pins plus the `typescript-eslint` override. `bun update` refreshed 5 transitive packages.
- [x] Raise the guard test's root `vitest` pin first (red), then bump (green).
- [x] Gates on Node 22.23.5: 5,330 tests, MCP 544, both typechecks, lint, shape, knip, build, bundle budget, and Chromium export e2e (219).

## Resuming From Here

- **Done:** merged in #798 as `100b60d4` on 2026-11-25. Main's Security Audit passed on the merge commit. The local branch is deleted.
- **Next:** nothing for this update. Lift a hold only on its own branch, once its blocker clears.
- **Blocked:** nothing.
- **Assumptions:** the `tinyexec` 1.4.0 lock change already on main at session start rides this commit, because `bun update` resolves the same version. Holds kept: typescript 6.0.3, jsdom 30.0.1, recharts 3.10.1, and Vitest 4 in the MCP workspace.
- **Watch:** `/saved` and `/settings` sit 0.2 KB and 1.7 KB over their bundle baselines, inside the 5 KB tolerance.

# Main-commit guard sees global Git options (2026-11-22, merged in #789)

Branch `fix/main-commit-guard`. Standard tier: one bounded bug in the two identical copies of the hook, with no new contract.

The guard matched the literal text `git commit`, so `git -c ... commit` and `git -C ... commit` committed on `main` unchecked.

- [x] Red: run both hook copies against real temporary repos and worktrees.
- [x] Green: allow global options before `commit`, and check the branch at the `-C` target.
- [x] Update the hook's entry in `.claude/README.md`.
- [x] Gates: test, typecheck, test typecheck, lint, shape, knip. Then a live hook probe in a scratch repo.

## Resuming From Here

- **Done:** merged in #789 as `223a5b0` on 2026-11-22. Red (42 failed, 30 passed), then green (72 passed). Review found that quotes and backslashes in a `-C` path broke the branch check both ways. That fix went red (8 failed), then green (84 passed). Locally, 5,282 tests, both typechecks, lint, shape, and knip passed. CI passed on the final commit, and Codex's re-review found nothing. After the main checkout pulled, six probes of the installed hook each gave the expected result.
- **Next:** nothing for this fix. The known gaps below are the follow-ups.
- **Blocked:** nothing.
- **Assumptions:** `-C` into another repository is allowed. An unresolvable `-C` path uses the session's branch.
- **Known gaps:** `cd <dir> && git commit` uses the session's branch. Git aliases, `--git-dir`, and detached HEAD get past the guard. The Codex hook config points at a Mac path, and only the script was tested.
- **Older flake:** `bun run test -- --coverage` failed on the Linux desktop with and without this change, in `matrix-simplified.test.tsx` (1-second `findByRole`). With that wait raised, a 5-second timeout failed in `onboarding-gate.test.tsx` instead. CI passes.

# Repeated mistakes made impossible (2026-11-22)

The owner asked for the mistakes this repo repeats to be found in its history and made impossible, by architecture, then types, then lint, then tests, with formal models for state machines. Standard to non-trivial per PR. Every check replays a real past bug, and each PR body holds its proof.

- [x] #768 runs every TLA+ model in the required `test` job. #773, #776, and #784 bring models up to the code or add one.
- [x] #769, #770, #783: a push needs a claim, and acting on absence needs a confirmed owner.
- [x] #772, #774: read and write in one transaction, with a lint.
- [x] #775: one lifecycle table, with an exhaustive test over the real writers.
- [x] #771: MCP arguments are strict at every level.
- [x] #778: sign-out counts what it discards inside its transaction.
- [x] #779, #780: instants compare as time, with a lint.
- [x] #782: each hand-written task copy names every field.
- [x] #785: no writer takes a task past a limit. #786: `cn`'s type ramp follows the stylesheet.
- [x] #777: the engine suite runs on a real database. #781, #787: restating comments deleted, false ones corrected.

## Resuming From Here

- **Done:** #768, #771, #773, #777, #779, #784, #785, and #786 merged on 2026-11-22. The other 12 PRs are open.
- **Merge order:** 769, 770, 775, 776, 783, 772, 774, 778, 782, 787, 781. Each waits for its quiz or its parent. Before merging one, merge main into it and wait for green CI. Their older runs predate #768 and #777, and a squashed parent breaks a child's `pr-shape` count. The owner approved those pushes, without force. Where additive changes conflict, keep both sides.
- **Blocked on the owner:** the quizzes in 769, 772, 778, 781, 782, 783, and 787. #780 stays open by the owner's decision, and it edits a quizzed path with no quiz yet. The owner waived #781's SonarCloud failure only. These decisions are also open.
  - Retry budget: an outage can move a new task to Trash (`WEB-OUTAGE-TRASHES`, modeled in #784).
  - Pull contract: a pull that skipped a record still moves the cursor. During a backfill it also stamps the contract and can push an empty `saved_at` over the server's. Every fix touches the contract iOS shares.
  - Slow clock: a device an hour behind can overwrite a newer edit (`isRemoteNewer`'s skew ceiling).
  - Ruleset: `pocketbase-system` and `mcp-coverage` aren't required, so the real-database test and the MCP type guards can fail without blocking a merge.
- **Not done:** a lock that fails when modeled code changes and its model doesn't, the remaining mock-based suites, and the review's other wrong descriptions and unenforced constraints.
- **Assumptions:** "newest `updatedAt`" in the top three spec means a point in time. iOS and Android weren't checked for any of these bugs.



# Commitment gates (2026-11-21)

From the 2026-11-21 weekly review. Non-trivial tier (CI infra plus the merge gate); the owner approved the design in session. Spec: "Make the two-week commitments mechanical" at the end of `tasks/spec.md`. Check-in on 2026-12-05.

- [x] Ruleset 8643215: e2e (chromium, firefox, webkit) required, code-owner review off, admin bypass removed. Old ruleset saved in the session scratchpad.
- [x] Spec and plan.
- [x] PR A `ci/pr-shape-check`: `scripts/check-pr-shape.cjs` (test-first), `.github/workflows/pr-shape.yml`, and `.github/REPOSITORY_SETTINGS.md` Step 1. Also titles release PRs `chore(release): vX.Y.Z` in `.claude/commands/release.md` and drops the bump step from the `CLAUDE.md` commit flow, or the next release would fail the check.
- [x] PR B `docs/narrow-comprehension-quiz`: `coding-standards.md` and `CLAUDE.md`.
- [x] PR C `test/sync-auth-token-webkit-cancel`: the filter knew only Chromium's name for a cancelled load. New test holds RSC prefetches open; red in WebKit and Firefox, green in all three; WebKit stress 50 of 50.
- [x] PR D `test/review-remediation-poll-save`: the drawer's 50ms title autofocus took the subtask fill (CI screenshot). Waits for title focus now; 150 of 150 over 10 repeats in three engines.
- [ ] PR E: WebKit `test.fixme` in `focus-not-obscured.spec.ts`. Not fixed: the cause sits in the scroll-lock layer and needs a real Safari check. Issue drafted, waiting for the owner's go-ahead to file it.
- [ ] After PR A merges: add `pr-shape` to the ruleset's required checks.

## Resuming From Here

- **Done:** ruleset 8643215 changed (e2e x3 required, no code-owner review, no bypass). PRs A to D committed on their own branches, none pushed. Memory: `two-week-commitments-2026-11-21`, `main-merge-gate-mechanics` (with rollback steps).
- **Next:** with the owner's go-ahead, push and open PRs A to D, create the `large-pr` label, and file the WebKit scroll-lock issue. After all four merge, add `pr-shape` to the ruleset's required checks (a required check that hasn't run blocks a PR).
- **Blocked on the owner:** pushes, PRs, the label, the issue, and every merge.
- **Assumptions:** "version bump in its own PR" is enforced by the PR title (`chore(release)`), not a file allowlist, because release PRs touch the MCP About section and tests too (#755).
- **Check-in:** 2026-12-05, graded against git log; see the memory note.


# Release blocker: pin only when the stage fits (2026-11-20)

[PR #760](https://github.com/vscarpenter/gsd-task-manager/pull/760) was squash-merged as `4cd0ccb7`. Standard tier: two components, CSS, and tests; the owner approved the design in session. Spec: the "F3 follow-up" section at the end of `tasks/spec.md`. v15.0.0 shipped to production on 2026-11-21.

- [x] Spec addendum and plan.
- [x] Red: AppShell unit tests (AC20) and e2e for the strip case (AC17, AC18) and the floor (AC19). The strip case failed on the pre-fix build (main clipped at 1024x640).
- [x] Green: measure in AppShell, veto in the `pinned` variant, main a flex column from md (`d14d94f1`). The help drawer state moved into `useHelpDrawerOpen` first, to stay under AppShell's code-shape ceiling (`dd794d8e`).
- [x] Gates: unit 5,117 passed, typecheck, test typecheck, lint, shape, knip, build, bundle. Layout, focus, and text-scaling specs: 83 passed in three engines. Full export e2e: 608 passed, 33 skipped, 1 failed (the known Firefox `share-target.spec.ts` service-worker flake, 8 of 8 alone).
- [x] Push and PR #760; merged as `4cd0ccb7` on the owner's go-ahead.
- [x] Main's WebKit e2e went red twice after merging, both times in tests. The strip test read the shell before it decided: [PR #761](https://github.com/vscarpenter/gsd-task-manager/pull/761) (`2faaaff8`) waits for the resize and polls. Then the pinned-stage focus walk timed out: it had run 28.2 to 29.6 seconds against the 30-second default. [PR #762](https://github.com/vscarpenter/gsd-task-manager/pull/762) (`4cb9ce55`) gives both single-route walks 60 seconds.
- [x] Main green on `4cb9ce55`. Tag `v15.0.0` pushed. The owner approved the production environment, and Deploy Production Release run 44873055822 passed every job, smoke test included. Production `sw.js` reports 15.0.0, and its CSS carries the measured-unpin rule. The Docker image for v15.0.0 published.

## Resuming From Here

- **Done:** v15.0.0 is in production (#759, #760, #761, #762). The [GitHub release](https://github.com/vscarpenter/gsd-task-manager/releases/tag/v15.0.0) went up on 2026-11-21 at 16:01Z, with generated notes covering #756 to #762, after the owner asked for it.
- **Next:** nothing for this release.
- **Cleanup done 2026-11-21:** deleted the merged local branches `fix/usability-audit`, `fix/pinned-stage-measure`, `test/pinned-stage-e2e-wait`, and `test/focus-walk-timeout`, after each tip matched its merged PR's head (#759 to #762). Their remote branches were already gone.
- **Parked:** the WebKit scroll-lock jump, and marking SonarCloud's css:S8776 on the `pinned` variant a false positive.
- **Known flakes, older than this release:** `sync-auth-token.spec.ts` in WebKit (aborted prefetch requests count as failed; 6 of the last 12 main runs) and `review-remediation.spec.ts:48` (Firefox and WebKit; the 2026-11-21 commitment work found the cause was the drawer's title autofocus, not a missing poll). Both pass on retry.

# Usability fixes from the modern-web-guidance audit (2026-11-20)

Branch `fix/usability-audit`, not pushed. Non-trivial tier. The spec is the 2026-11-20 section of `tasks/spec.md`. The owner approved all four fixes and chose page scroll for F3 in session.

## Plan

- [x] Commit the spec and this plan (`64c36c26`).
- [x] F1: `lib/ime.ts` plus guards in the tag, subtask, and dependency-search handlers and the drawer's Escape (`9055b227`). Review follow-up: Enter is always swallowed and the check sits under each key gate (`29c1ed92`).
- [x] F2 and F3: the intro row wraps, and the `pinned` floor is width-aware (`db62e3d4`).
- [x] F4: layered scroll margins on focusables in `main` and the footer, `--fixed-chrome-bottom` in the shell, exemptions for the phone dock and the pinned stage (`4e07741b`). E2E race fix (`1877e468`).
- [x] Verify on the export build: new e2e specs in three engines, a real-engine IME probe through CDP, and screenshots. `a11y-reviewer` and `adversary` reviews done.
- [x] Review round two (adversary verdict "needs changes", every finding checked against the code): phone intro height (`19c3b950`), measured focus margin and in-place focus return (`486533f1`), capture-bar composing Escape (`aac3644f`), tag handler moved out of the drawer (`87e34a27`), spec and notes (`3225d28a`).
- [x] Gates (AC16) after round two: unit 5,113 passed, both typechecks, lint, shape, knip, build, bundle budget.
- [x] Full export e2e after round two: 606 passed, 32 skipped, 1 failed. The failure was the WebKit drawer case of the scroll-lock jump below, so the whole focus-return group is now `fixme` in WebKit (`38891eca`). The focus spec then passed 54 of 54 over two repeats.
- [x] Hand off: change report and quiz delivered in session. Push and PR wait for the owner.

## Resuming From Here

- **Done:** F1 to F4 plus both review rounds, committed on `fix/usability-audit`. Nothing is pushed.
- **Next:** the owner's push and PR.
- **Blocked on the owner:** push and PR. Two follow-ups are parked, not fixed here:
  1. WebKit jumps the page when a modal's scroll lock lifts (958 to 290 on a phone). The card menu case predates this branch: it jumps with every margin forced to 0. The edit drawer hit the same 290 once in a full run. The WebKit focus-return checks in `focus-not-obscured.spec.ts` are `test.fixme`.
  2. With the opt-in smart-view strip on, the pinned stage at 1024x640 is 112px, under the 10rem floor. It predates the branch at 1024 and up, and it needs a design call.
- **Assumptions:** the weekly sweep's composing-Escape finding was refuted, because its panels hold no text field. The palette and toast focus returns stay as they were: the measured margin already ends the false scroll on desktop, and neither path runs while the phone topbar is tucked.

# Docker image hardening (2026-11-19)

[PR #756](https://github.com/vscarpenter/gsd-task-manager/pull/756) was rebase-merged into `main` at `6e2608b3`. Standard tier: three digests, a Dependabot config, five workflow steps, two guard tests, and three doc lines. The owner asked for all three steps in session.

## Resuming From Here

- [x] Digests refreshed in `docker/Dockerfile`. Caddy moved from 2.11.4 (a 22 June build) to 2.11.9 on Alpine 3.24.4. Node moved from 24.21.0 to 24.22.3.
- [x] The Bun stage is pinned to the 1.4.4 image, the version `package.json` pins. The `1` tag moved to Bun 1.4.5 on 2026-11-19, hours before this work. The old pin was 1.3.14.
- [x] A local amd64 build passed on the new digests. Pull request CI never builds the image, so this was the only proof before merge.
- [x] Grype 0.121.3 baseline on amd64. The published `latest` (v14.9.4) has 273 findings, 45 of them Critical. The rebuilt image has 52, with 3 Critical and 25 High.
- [x] Red first. `security-hardening-scripts.test.ts` hit ENOENT on `.github/dependabot.yml`. `pipeline-workflows.test.ts` found no `GRYPE_VERSION` in the publish job.
- [x] `.github/dependabot.yml` covers the `docker` ecosystem in `/docker` only: weekly, one grouped pull request, major tag changes ignored.
- [x] `publish-docker.yml` builds amd64 into the local engine, installs Grype by version and SHA-256, and scans. It writes a severity table to the job summary and uploads the JSON report. All five steps run before the first registry login.
- [x] The three new shell steps were extracted from the YAML and run in a Linux amd64 container with the runner's shell flags. All three exited 0, and the summary table matched the baseline.
- [x] Gates in this checkout on bun 1.4.4 and Node 26.12.1. Typecheck, test typecheck, lint, shape, and knip pass. Unit: 5,082 passed in 375 files. Not run: e2e, the build, and the bundle budget, because no app code changed.
- [x] All 13 pull request checks passed. The first `Publish Docker Image` run on `main` passed too, in about 4 minutes. Its scan counted the same 52 findings as the local baseline, and it pushed `edge` and `sha-6e2608b`.
- [x] Dependabot's first run found nothing to update. Node and Caddy were current. It skipped the Bun `1` tag under its default 3-day cooldown, because Bun 1.4.5 shipped that day.
- **Next:** watch for Dependabot's first pull request, which should offer the Bun 1.4.5 digest once the cooldown passes. Until it opens, the digest refresh is unproven in this repo.
- [x] The owner chose to keep the Docker-only Dependabot config (2026-11-19). The earlier config, removed on 2026-01-05 (`d90821ca`), also covered npm and GitHub Actions.
- **Open decision for the owner:** the scan reports and doesn't block. A gate at "Critical with a fix" would stop every publish today.
- **Found on the way, not fixed:**
  - The 3 remaining Criticals all have a fix. zlib 1.3.2-r1 needs an `apk upgrade` in the runtime stage: Alpine 3.24 has zlib 1.4-r0, plus OpenSSL 3.5.9-r1 for 8 Highs.
  - GO-2026-6604 and GO-2026-6612 sit in the PocketBase 0.40.4 binary, built with go1.27.1. Upstream is at 0.40.6. Whether 0.40.6 ships a patched Go is unchecked.
  - Dependabot pull requests get no Actions secrets. SonarCloud and the Claude review will likely fail on them until Dependabot secrets are set.
  - Dependabot's first pull request will offer the Bun 1.4.5 digest while the repo pins 1.4.4.
  - Pull request CI still doesn't build the image, so a digest pull request is proven only by the publish run on `main`.

# Capture bar under the sticky topbar (2026-11-17)

[PR #753](https://github.com/vscarpenter/gsd-task-manager/pull/753) was rebase-merged into `main` at `d8590da9` and shipped in [v14.9.4](https://github.com/vscarpenter/gsd-task-manager/releases/tag/v14.9.4). The fix commits are `b4e28ffd` and `f2a0af83`.

## Resuming From Here

- [x] Cause, confirmed by a one-variable test. The capture bar's wrapper and the sticky topbar both had `z-20`, and the wrapper comes later in the DOM. With only the wrapper's z-index set to `auto`, the overlap is gone at every scroll offset.
- [x] The bug is wider than large text. At default text in a 1280x600 window the bar covered the topbar from scrollY 112 to 208. The shell pins only at 48rem wide and 40rem tall.
- [x] Red first, in `tests/e2e`. `findTopbarCover` sweeps the whole scroll, so `text-scaling.spec.ts` no longer depends on the date. `layout-fit.spec.ts` gained five specs that run in every browser.
- [x] Green, in `e7679722` and `f7ad1374`:
  - `md:z-auto` on the wrapper in `components/matrix-simplified/index.tsx`.
  - `md:scroll-mt-44` on the capture input. It sets how far a reveal brings the bar out: below a two-row topbar.
  - `revealCaptureInput` in `capture-bar.tsx`, called on focus and on change. It does nothing without the scroll margin, so the phone's fixed dock never moves.
  - Two kinds of focus stay quiet: the restorer after a save, and a mouse press.
- [x] Four mechanisms failed on the way, each for a measured reason:
  - The z-index alone hid a focused input behind the topbar. The old overlap had been keeping it in view.
  - A page-level `scroll-padding-top` fixed typing, then made `/` and a click on search jump the page to the top. The topbar's own controls sit inside the padding.
  - The browser's own focus scroll honors the margin in Chromium and Firefox, not in WebKit. A text field there reveals its caret instead.
  - A reveal on every focus moved the field mid-press and dragged the caret through a draft.
- [x] Verified in the running app: Chromium on the production build, at 1280x600, 800x600, and 150% text at 1280x720. The topbar is never covered. `n`, Tab, add then type, and wheel away then type all leave the bar visible below the topbar. A press into a draft doesn't move the page. A click on Add still leaves the page on the new card. Search doesn't move the page. The phone dock and the pinned desktop are unchanged.
- [x] Gates on `f7ad1374`, in this checkout on bun 1.4.4 and Node 26.12.1. Typecheck, test typecheck, lint, shape, and knip pass. Unit: 5,063 passed in 374 files. Build and bundle budget pass. On the production export, Chromium passes the PWA check, the CSP check, and 195 specs. Not run: the MCP and PocketBase system jobs, which this change doesn't touch.
- [x] Reviews. `a11y-reviewer` ran twice and found nothing blocking; its second pass predicted the search jump. `adversary` found the WebKit gap in `e7679722`. It then measured the follow-up in system WebKit and Firefox 160: `n`, Tab, and typing all clear the topbar at 1280x600 and 800x600. It also found the mid-press move, fixed in `f7ad1374`.
- [x] All 13 PR checks and all nine `main` CI jobs passed. The new specs passed on their first run in Chromium, Firefox, and WebKit. In Firefox and WebKit, the mouse-press fix was verified by the CI spec.
- WebKit reported 181 passes, 12 skips, and two flakes in `tests/e2e/sync-auth-token.spec.ts` at lines 171 and 182. Both passed on retry. Line 182 also flaked in WebKit on #751. [WebKit CI log](https://github.com/vscarpenter/gsd-task-manager/actions/runs/44303378406/job/134798560372)
- **Left as it was:** after an add, focus stays in the bar while the page scrolls to the new card. The bar can sit behind the topbar until the first keystroke. Before this fix it painted over the topbar in that spot, and a bottom-row add already left it off screen.
- **Known cost:** the 11rem margin is sized for the two-row topbar. Under a one-row topbar, a bar within 82px of it moves down when `n` or the first keystroke reveals it. A smaller margin from `lg` up needs the topbar's height measured with sync signed in.
- **Found on the way, not fixed:**
  - At 150% text the intro paragraph is 158px tall on a Tuesday and 252px on a Wednesday. The date beside it doesn't shrink, so a wider date squeezes the paragraph.
  - The reviewer saw the same squeeze at 768x640, where the shell is pinned. The capture form sits below `main`'s visible bottom, and `n` scrolls a `main` the user can't scroll back.

# PocketBase JS SDK 0.29.0 (2026-11-17)

Merged as #752 (`e65493eb`, `81a2a40e`, `a5ed57be`) from `chore/pocketbase-sdk-0-29`. Standard tier: the pin, one line in each client wrapper, and three tests. The owner approved the design in session.

## Resuming From Here

- [x] The package is genuine. The SDK's GitHub repo is archived and points to `ganigeorgiev.com/pocketbase/js-sdk`, so 0.28.2 and 0.29.0 have no GitHub tags. The npm publisher is unchanged and the tarball checksums match. A diff of the source maps and of the shipped bundles shows 0.28.2 changed link text only, and 0.29.0 added only the 401 cleanup. The new host isn't a plain git endpoint, so the check rests on the published code, not on upstream tags.
- [x] `pocketbase` is 0.29.0 in both manifests. `bun.lock` moved that one entry.
- [x] Baseline on 0.29.0 with no fix: web 5,054 and MCP 544 passed. No test saw the new default, because the client tests fake the SDK.
- [x] Red first, on the real SDK with only `fetch` stubbed: `pocketbase-client-401.test.ts` in each package. Another tab's sign-in survives a refused refresh. `signOutEverywhere` finishes on a 401 for an unexpired token. The MCP client sends the configured token on the next request.
- [x] Green: `autoClearAuthStore(false)` in `lib/sync/pocketbase-client.ts` and `packages/mcp-server/src/pocketbase-client.ts`. Three SDK fakes gained the method.
- [x] Docs: both client READMEs, the MCP README and CHANGELOG, and `.claude/rules/pocketbase-sync.md`.
- [x] Verify `80a8cd6e` in a clean worktree on bun 1.4.4 and Node 22.23.5 with a frozen install. All 16 job commands pass. Unit: 5,056 passed in 374 files. MCP: 545 passed. The PocketBase system test passes 7 of 7 against a real server. Typecheck, both test typechecks, lint, shape, knip, and the license check pass. Build and bundle budget pass. On the production export, Chromium passes the PWA check, the CSP check, and 190 specs.
- [x] Review by `pb-sync-reviewer`: nothing blocking in the code or the tests. It found three overstatements in my wording, fixed in `4286d83e` (comments and Markdown only). It confirmed that no code creates a client outside the two wrappers.
- [x] PR #752 is open; the owner asked for the push. All five required checks pass. Firefox and WebKit e2e, MCP coverage, the PocketBase system test, and Sonar pass too.
- [x] The owner rebase-merged #752 on its five required checks. `e2e (chromium)` was red on the PR and on the merge commit, and this branch didn't cause it. `text-scaling.spec.ts:75` ("something covers the header") failed the same way on `main` (`c9b3958f`) and three other branches on Wednesday 2026-11-11. Chromium passed on every run checked from 2026-11-12 to 2026-11-17.
- **Found on the way:** the capture bar slides over the sticky topbar when the matrix page scrolls. The fix is the section above.
  - Both carry `z-20`: the header in `topbar.tsx` and the `mobile-capture-dock` wrapper in `components/matrix-simplified/index.tsx`. The dock comes later in the DOM, so it paints on top.
  - It shows whenever the shell isn't pinned at `md` and up, such as 150% text on a 720px screen.
  - Measured on the built app at 1280x720 and 150% text. On a Tuesday the dock covers the header's bottom edge from scrollY 252 to 398. On a Wednesday it's 348 to 492.
  - The window moves with the date. A wider date squeezes the intro paragraph onto more lines, which pushes the dock down.
  - The spec checked one offset, 700. On CI's wider Linux fonts, only the widest dates ("Wednesday, November 18") put the window on 700. On macOS it never got there, so the spec passed locally.
- **Not covered by a test:** a 401 on the realtime subscribe request. It goes through the same `send`, so the opt-out covers it.
- **Found on the way:** SDK 0.29.0 breaks `signOutEverywhere` too. It reads `pb.authStore.isValid` after a 401, and the SDK had already emptied the store, so a retried revoke threw.
- **Assumptions:** no version bump here. It goes with `/release`, as for #749 and #750. No MCP publish.
- **Blockers:** none.

# Release 14.9.3 (2026-11-17)

Merged as #751 (`ee172b41`) from `chore/release-14-9-3`. Trivial tier: two version pins and these notes.

## Resuming From Here

- [x] `package.json` and `README.md` line 7 are on 14.9.3. Production serves cache version 14.9.2, so the bump rotates the caches.
- [x] No web What's New entry. The web app's behavior hasn't changed since 14.9.2, and that file takes no notes about dependencies. Skipping it also leaves the Apple and Android copies alone.
- The tag also carries two earlier merges: #747 (ops monitoring under `monitoring/`) and #748 (the Apple 4.0.1 entry in `whats-new.json`).
- [x] Verify on bun 1.4.4 and Node 22.23.5: unit, typecheck, test typecheck, lint, shape, and knip pass.
- [x] `v14.9.3` is tagged on `ee172b41` and deployed. The audit gate passed on the tag, the owner approved the production job, and the smoke test passed. Production serves cache version 14.9.3.
- [x] The owner published the GitHub release for `v14.9.3`.
- **Not in this release:** an MCP server publish. Its manifest moved to sdk 1.32.2 and pocketbase 0.28.2 in #749, and that ships only with the next `mcp-v*` tag.
- **Blockers:** none.

# Audit gate: picomatch acceptance and bun 1.4.4 (2026-11-17)

Merged as #750 from `ci/bun-1-4-audit-gate`. Non-trivial tier: it changes the security gate in front of every release and the bun every CI job runs. The owner approved the design in session. The spec is the last section of `tasks/spec.md`.

## Resuming From Here

- [x] Spec appended to `tasks/spec.md`.
- [x] Red, then green: three checker tests for the picomatch entry, and the bun pin guard now compares every `bun-version` value.
- [x] `scripts/check-audit-results.cjs` accepts picomatch advisory 1247710 at high until 2027-02-17.
- [x] `packageManager` and the ten `bun-version` pins are on 1.4.4.
- [x] Verify, in a clean worktree on bun 1.4.4 and Node 22.23.5 with a frozen install. The audit job passes all three steps: gitleaks 8.30.1 finds nothing in 985 commits, the checker accepts picomatch and blocks nothing, and `bun audit --prod` exits 0. Unit: 5,054 passed in 373 files. Typecheck, test typecheck, lint, shape, knip, and the license check pass. MCP 544 passed, and the PocketBase system test passes 7 of 7. Build and bundle budget pass. On the production export, Chromium passes the PWA check, the CSP check, and 190 specs.
- [x] PR #750 is open and all 13 checks pass on runners that installed bun 1.4.4, `Security Audit / audit` and the Firefox and WebKit e2e jobs included.
- [x] #750 is rebase-merged (`fdce4776`, `31a8ad73`, `d86e6df3`) and the branch is deleted. On `d86e6df3`, Security Audit passed and Publish Docker Image passed behind it, so the release gate is open.
- **Next:** when a patched picomatch ships, update it and remove the acceptance entry.
- **Blockers:** none.

# Dependency update (2026-11-17)

Merged as #749 (`86e89497`) from `chore/deps-update-2026-11-17`, and the branch is deleted. Standard tier: the owner asked for `bun audit` and `bun update` across all dependencies.

## Resuming From Here

- [x] `bun update`, then `bun update --latest`: 27 root packages moved. bun skips any package named in `overrides`, so `vite`, `postcss`, `typescript-eslint`, and `@radix-ui/react-dialog` moved by hand in both places.
- [x] MCP workspace: `@modelcontextprotocol/sdk` 1.32.2, `pocketbase` 0.28.2, `@types/node` 26.6.6, and `eventsource` 5.1.5.
- [x] Audit: 3 findings down to 1. Next 16.4.6 clears both moderates. The one left is picomatch, under the parked decisions.
- [x] Guard tests follow. `security-hardening-scripts.test.ts` has the new pins. `dependency-pins.test.ts` drops two `minimatch` crossings, because ESLint 10.15 and typescript-estree 8.73 declare `minimatch` 11 themselves.
- [x] Verify, in a clean worktree on bun 1.3.14 and Node 22.23.5 with a frozen install: unit 5,051 passed in 373 files. Typecheck, test typecheck, lint, shape, knip, and the license check pass. MCP 544 passed. The PocketBase system test passes 7 of 7. Build and bundle budget pass. On the production export, Chromium passes the PWA check, the CSP check, and 190 specs.
- **Held back, each for a reason:**
  - `typescript` 6.0.3: typescript-eslint needs the TS 6 compiler API.
  - `jsdom` 30.0.1: 31.0.1 still fails the `global-error` palette test, the same failure 30.1.1 had.
  - `pocketbase` 0.28.2: SDK 0.29.0 clears the auth store on every 401, which bypasses `forgetRefusedToken`. Lifted on `chore/pocketbase-sdk-0-29`; see the top section.
  - `recharts` 3.10.1: 3.11.0 adds 11.9 KB gzip to `/dashboard` and fails `quality:bundle`.
  - MCP Vitest 4.1.12: the workspace hasn't migrated to Vitest 5.
- **Owner decisions parked:**
  - picomatch GHSA-fc5q-39xc-vjpf (high): settled by #750. The checker accepts it until 2027-02-17 and CI runs bun 1.4.4, so the audit job passes. Remove the entry when a patched picomatch ships.
  - Adopt PocketBase SDK 0.29.0 with `pb.autoClearAuthStore(false)` in both client wrappers, on its own branch. Approved 2026-11-17 and in progress on `chore/pocketbase-sdk-0-29`.
  - Take recharts 3.11.0 and refresh the bundle baseline, or stay on 3.10.1.
- **CI on #749:** every check passed, Firefox and WebKit e2e included, except `audit`, which failed on picomatch as expected.
- **Found on the way, not fixed:** `pocketbase-system.test.ts` starts `next dev` under `NODE_ENV=test`. Next then adds `.next/dev/dev/types/**/*.ts` to `tsconfig.json` and edits `AGENTS.md` in that checkout. Next 16.4.1 has the same code, so the update didn't cause it.
- **Next:** the recharts decision above. No version bump went in; that goes with `/release`.
- **Blockers:** none. The picomatch advisory blocked every release until #750 opened the audit gate.

# Sync session fixes, README contracts, and the system overview (2026-11-11)

All of it is on `main` and v14.8.7 is live on gsd.vinny.dev. No branch is open.

## Resuming From Here

- [x] README contracts for every code directory (#733), checked against source by a drift pass. Its 59 wrong statements and 95 gaps are fixed.
- [x] Sync session findings 1 to 4 fixed (advisory merge and #734). The formal model has no open finding, and `check.sh` matches on eight configs.
- [x] Advisory GHSA-87g5-994j-7c5w closed. v14.8.7 tagged, released, and deployed. The live service worker reports 14.8.7.
- [x] `docs/uml-diagrams.md` cut to one container diagram (#736), and `ARCHITECTURE.md` links to it.
- [x] Branch cleanup: `main` is the only branch, local and remote. One working tree, no stashes.
- **Next, picked by the owner for 2026-11-12:**
  - #724: a backup import can leave one task id in two lifecycle tables. `applyArchivedTasks` and `applyTasks` in `lib/tasks/import-export.ts` do not check every table. Simplest trigger: export, archive or delete a task, import the same file with Merge. Write the failing test first. Read `.claude/rules/archive-tombstone.md` before touching it.
  - #735: task writers read "is sync on" before their transaction opens (`lib/tasks/crud/helpers.ts`, `lib/trash.ts`, `lib/archive.ts`, `lib/tasks/import-export.ts`). Move the read inside. `archive.ts` and `import-export.ts` need `syncMetadata` added to their transaction scope. Update `YouEditTask` in the sync session model to match.
  - Both touch `lib/tasks/import-export.ts`, so plan them together.
- **Open issues from the drift pass, not started:** #725 to #732.
- **Not done:**
  - Nobody replayed the four sync session paths in a browser or against a real PocketBase. The tests use fake IndexedDB and a mocked SDK.
  - Production PocketBase rules were not compared with `scripts/setup-pocketbase-collections.sh`.
  - The sync commit in `.claude/skills/verify-sync-session/SKILL.md` still says `dd32e08c`. Move it to the #734 merge (`7a5276ff`) after reading the changes since.
  - `tests/ui/toast-action-hint.test.tsx` leaks a toast timer that fails the SonarCloud coverage run now and then.
  - Two system findings from the review have no issue: web never re-arms a retry-exhausted queue row, and last write wins discards the losing copy.
- **Document refresh (2026-11-12), PR #737 on `docs/doc-refresh-2026-11`, awaiting CI and the owner merge:** every spec, design doc, ADR, plan, audit record, and HTML page was checked against the code. It changed documents only. `egm-review/doc-refresh/open-items.md` lists 13 owner questions and the possible code defects the reviewers found. Nothing in that list was run or filed as an issue.
- Owner answers (2026-11-12): PR #739 records seven answers in the docs, and PR #738 ships the second half of `WEB-LATE-AUTH-REFRESH` (v14.8.8). One question is new: whether the task encryption hooks load on the hosted server. See `egm-review/doc-refresh/open-items.md`.
- **Blockers:** none.

# OAuth sign-in: flow polish (2026-11-11)

Branch: `feat/oauth-signin-flow-polish`, stacked on `fix/oauth-signin-failure-paths` (PR #722). Standard tier: items 6, 7, and 8 from the same review.

## Resuming From Here

- [x] Item 6: `prepareOAuthLogin` fetches the auth methods when the pointer or keyboard focus reaches a provider button. One sign-in takes them, so a state and verifier are never reused. A failed early fetch falls back to the fetch on click.
- [x] Item 7: the session-expired screen marks the provider the account used with "Last used".
- [x] Item 8: a second tab already noticed a sign-in within 2 seconds (the status store polls). The gap was a sign-in dialog left open there, which kept offering sign-in. `SyncAuthDialog` takes `syncEnabled` from the sync button and re-reads the account when it changes.
- [x] Verify: unit 4,894 passed in 359 files. Typecheck, test typecheck, lint, shape, and knip pass. On the production build, the sign-in and sync specs pass 3 times each in Chromium, Firefox, and WebKit (153 passed, 18 skipped).
- **Owner decision parked:** item 6 fetches on reaching a button, where the review said "when the dialog opens". Opening the dialog sends nothing to the server today, and fetching there would contact api.vinny.io before the user chose to sign in. Moving the call to dialog open is a one-line change if that's preferred.
- **Open, cause not found:** the two-tab browser tests run in Chromium only. In WebKit and Firefox runs the first tab's dialog sometimes closed while the second tab loaded, before any sign-in started. It could be the test setup or a real cross-tab effect.
- **Dev server only:** on `next dev`, Firefox fails `sync-auth-token.spec.ts` on an engine warning ("execution of microtasks was reordered"), and WebKit sometimes logs "Failed to fetch RSC payload". Neither appears on the production build, which is what CI runs.
- **Next:** the owner reviews both PRs. Merge #722 first, then retarget this one to `main`.
- **Blockers:** none.

# OAuth sign-in: failure paths (2026-11-11)

Branch: `fix/oauth-signin-failure-paths` off `main` (`601facd1`). Standard tier: the owner picked items 1 to 4 from a review of the sign-in flow, and no public contract changes. A second branch, `feat/oauth-signin-flow-polish`, follows with items 6, 7, and 8.

## Resuming From Here

- [x] Item 1: a sign-in no longer draws the full-screen spinner, which covered the dialog's close button. `OAuthButtons` shows "Waiting for <provider>" with a Cancel that takes focus. The overlay's label now reads "Signing out", the only case left that shows it.
- [x] Item 2: the sign-in limit is 10 minutes, up from 2. A code relayed 3 minutes in still signs in.
- [x] Item 3: the starting tab acknowledges a relayed callback. `relayOAuthCallback` resolves `delivered`, `unclaimed`, or `invalid`, and the callback page closes only on `delivered`.
- [x] Item 4: `isOAuthCancellation` covers Cancel, `access_denied`, and Apple's `user_cancelled_authorize`. A cancel shows no error and logs at info. Other errors show once, in the inline alert; the duplicate toast is gone.
- [x] Found on the way: under StrictMode (the dev server) the buttons' unmount cleanup marked the component gone for good, so a sign-in there never ended on screen. The effect now marks it mounted again.
- [x] Verify: unit 4,885 passed in 359 files. Typecheck, test typecheck, lint, shape, and knip pass. `tests/e2e/oauth-sign-in.spec.ts` drives a real popup through the relay and passes in Chromium, Firefox, and WebKit, on the dev server and on the production build.
- **Not done, by choice:** closed-popup detection. Google's COOP header makes its popup read as closed the moment it loads, so polling `popup.closed` would abort every Google sign-in. Cancel covers the case.
- **Not verified:** a sign-in against the real providers. The hosted bounce returns to gsd.vinny.dev, so that check happens after deploy.
- **Next:** the owner reviews the PR. No version bump here; that goes with `/release`.
- **Blockers:** none.

# Test typecheck gate (2026-11-10)

Branch: `claude/focused-heisenberg-0j5671` off `main` (`e94022a`). Non-trivial tier: a new CI gate plus fixes in 61 test files. The owner's session request served as the approved spec, so there is no separate `tasks/spec.md`. Background: `tasks/audit-2026-11-10.md`, P1 item 12 (TEST-8, TEST-14, MCP-14).

## Resuming From Here

- [x] `tsconfig.tests.json` replaces `tsconfig.vitest.json`, with its own include, exclude, and types (`node`, `vitest/globals`, `@testing-library/jest-dom/vitest`) plus `allowJs` for the `.cjs` scripts the tests import. `vitest.d.ts` is gone: only the app's program loaded it, and the app now loads no Vitest or jest-dom types.
- [x] Root suite: 208 errors in 67 files fixed. Copied task literals go through `createMockTask`, sync configs through `createMockSyncConfig`, and the rest got the props, fields, and mock types they drifted from.
- [x] MCP suite: 59 errors in 6 files fixed under `packages/mcp-server/tsconfig.tests.json`.
- [x] `typecheck:tests` scripts, run in CI's `typecheck` and `mcp-coverage` jobs. CLAUDE.md, README, CONTRIBUTING, AGENTS.md, and the testing rule list them.
- [x] Verify: unit 4,819 passed in 355 files (the baseline), MCP 525 passed with 6 skipped (the baseline). Typecheck, both test typechecks, lint, shape, and knip pass. Each gate fails on a planted type error.
- **One behavior change, in its own commit:** the malformed-or-duplicate `it.each` case in `tests/data/sync/pb-sync-helpers.test.ts` passed one object instead of a list, so it never reached the check it names. It now does, and still passes.
- **Next:** the owner reviews the PR and its CI run.
- **Follow-ups, not done:** typecheck `tests/e2e` in its own program (one error today, a `.cjs` import); declare `taskToPBFields` as returning every client field so the delete test can drop its one cast (this changes the published MCP types); route the copied factories that still compile through `createMockTask`.
- **Assumptions:** `tests/e2e` stays out of the Vitest program, because those files run under Playwright and shouldn't see Vitest globals. Tests may stub env variables, so the env test uses `vi.stubEnv` rather than dropping `env.d.ts`'s `readonly` guard.

# A refused token reads as an empty account (2026-11-10)

Branch: `claude/happy-franklin-1evhvh` off `main` (`e94022a`). Audit P1 item 2 (SYNC-3, SYNC-10, MCP-1) in `tasks/audit-2026-11-10.md`. Non-trivial tier (both clients, a shared helper, the sync session model); the request's goal and "done means" served as the approved spec.

## Resuming From Here

- [x] Web: a push acts on a 404 only after `confirmSessionIdentity`, which now posts to auth-refresh with `pb.send` and saves nothing. Creates ask once per push; a delete that found nothing asks after its own lookup. A refused session stops the push without charging rows. `fullSync` honors `ensureValidAuth()`, and every auth failure reads as one to the sync button (Re-login). A 401 forgets the refused token, so the dialog offers sign-in; only a 401 counts, never a 403.
- [x] MCP: `confirmUsersPrincipal` before an empty listing or a 404 counts (`list_tasks`, update, complete, delete, bulk, `get_sync_status`, `get_task_stats`). A refusal resets `pbToken`, so the next call sends the configured token again.
- [x] Red first: `tests/data/sync/refused-session.test.ts` (13, real push, pull, and auth against the fake server) and `packages/mcp-server/src/__tests__/refused-token.test.ts` (15, real tools against a faked SDK), plus unit cases in the helper, auth, engine, and teardown suites.
- [x] `pb-sync-reviewer`: 0 blocking. Acted on the 403 finding. The multi-tab finding was a false positive (`LocalAuthStore.token` re-reads localStorage), now pinned by a test and a mutation probe. The offline-expired finding matched the old behavior.
- [x] `verify-sync-session`: model updated (`TokenFresh`, `RefreshLands`, `ForgetRefused`, `PushChecks`, `CheckLands`), all nine configs match.
- [x] Verify: unit 4,850 passed (356 files, `sqlite3` installed for `docker-migrations`), MCP 543 passed and 6 skipped (coverage 90.08% statements; `write-ops` 98.95/95.48/100/99.75 against 98/95/100/98). Typecheck, lint, shape (complexity debt 27 to 25, long functions 88 to 87), knip, and the MCP `tsc` build all pass. The e2e suite and a production build weren't run (no UI files changed).
- **Next:** the owner reviews the PR. After it merges, move the verify-sync-session sync commit to the merge commit. Release notes and version bumps go with `/release`.
- **Known, not fixed (reviewer, low):** a session revoked mid-push charges each remaining create one attempt; N already-gone deletes cost N auth-refresh calls; background syncs keep reporting the auth failure until sign-in; realtime stays subscribed as a guest; a lookup that fails with a non-404 status is still charged as "index unavailable".
- **Blockers:** none.

# Dependabot alert triage (2026-11-10)

Branch: `claude/determined-feynman-y5mi5x` off `main` (`e94022a`). Standard tier: the two manifests, `bun.lock`, and guard tests, with the owner's request as the spec. It closes the dependency bullet in `tasks/audit-2026-11-10.md` (TOOL-16, TOOL-18).

## Resuming From Here

- [x] The six alerts (one high, four moderate, one low) are the six vite advisories for `>=8.3.0 <=8.3.2`. Dependabot read the root devDependency pin, 8.3.1, while the `>=8.3.1` override installed 8.3.6. No tool here reads alerts, so the match comes from the advisory database: only vite fits those counts, and `glob` would have made seven.
- [x] `a48569b` pins vite, nanoid, postcss, Stagehand, and `@playwright/test` to the versions bun.lock installs.
- [x] `c3ddca7` rimraf 6.1.4 pulls glob 14.0.4, which clears GHSA-3g3m-2fjr-6pw4.
- [x] `b37feff` the edit drawer keeps its baseline in state. Babel 8 had hidden three `react-hooks/refs` warnings there.
- [x] `f0175b4` overrides are exact pins only. Seven entries are gone, and four crossings move back to their dependents' majors. minimatch 11.0.5 stays as the one accepted crossing.
- [x] Verify: `bun audit` finds nothing at any level, and so does the production scope. Unit 4,824 passed (coverage 90.95% statements), MCP 525. license:check, lint, typecheck, shape, and knip pass. bun 1.3.14 `--frozen-lockfile` leaves the lock unchanged. The edit drawer passed a live Chromium check against the previous build.
- **Next:** the owner reviews the PR. After merge, the six vite alerts should close on GitHub's next scan of `main`; confirm on the Dependabot page. Releasing ships the edit drawer change, so bump web then.
- **Accepted, not fixed:** minimatch 11.0.5 for the minimatch 3 plugins (see `tests/data/dependency-pins.test.ts`). The braces entry in `scripts/check-audit-results.cjs` now matches nothing, because the advisory feed no longer lists GHSA-vfj7-8cjw-p6xm. Its tests use it as the fixture, and it lapses on 2027-01-05.
- **Lockfile:** write it with bun 1.4.4, then check it with bun 1.3.14 `--frozen-lockfile`. bun 1.3.14 drops the `libc` filters and a nested `@vitest/ui` copy that the current lock carries.

# Docker publish: vendored Newsreader, native static export, job timeout (2026-11-10)

Branch: `claude/zealous-ptolemy-877pnd` off `main` (`e94022a`). Audit P1 item 1 and TOOL-21 in `tasks/audit-2026-11-10.md`. Standard tier: the request gave the goal and the done criteria, and no public contract changes.

## Resuming From Here

- [x] Newsreader ships in `app/fonts/newsreader` with its OFL: the three files `next/font/google` downloaded, byte for byte. `app/layout.tsx` loads them with `next/font/local`, one call per file, because each file needs its own `unicode-range` and a call takes one. One call without the ranges changed the accents on 128 letters per weight (ź, ć, ā, and others).
- [x] `docker/Dockerfile`: the builder and a new `bun` stage run on `$BUILDPLATFORM`; only the PocketBase download reads `TARGETARCH`.
- [x] `publish-docker.yml`: `timeout-minutes: 30`. The slowest successful publish job of the last 30 runs took 11 minutes.
- [x] Verify: `bun run build` passes with no network (network namespace, loopback only), and the old layout fails there. Pixel-identical before and after across 516 code points at weights 400, 500, and 600, and on the About hero in light and dark. Unit 4,825, e2e export 175 in Chromium, typecheck, lint, shape, knip, and quality:bundle (1 to 4 bytes per route). Docker: the arm64 builder runs natively, and one no-cache build of both platforms runs the static export once.
- **Next:** the first publish run on `main` proves the whole multi-platform build. This sandbox blocks the Debian and Alpine package mirrors, so the PocketBase step and the Caddy stage were not built here.
- **Known difference:** the fallback face shown until Newsreader loads now takes its metrics from the font file: `size-adjust` 104.8% instead of 105.48%.

# Whole-repo audit (2026-11-10)

Branch: `claude/eloquent-mccarthy-p7ybod` off `main` (`20dc641`). The audit was read-only; each fix is Standard tier, a few files with a red test first. Findings, fixes, and open items: `tasks/audit-2026-11-10.md`. Nothing pushed: the owner reviews first.

## Resuming From Here

- [x] Baseline green. Seven read-only reviewers (lib core, sync with the PocketBase schema, UI, MCP, tests, docs, tooling) reported 283 findings.
- [x] 19 commits:
  - `WEB-UNDO-SIGNED-IN`, the top P1 from the previous section.
  - `bun start` and `next export`.
  - Five MCP result bugs.
  - Duplicates left out of backups and hidden from the board.
  - Overdue counted by local day, and DST overdue days.
  - Typed edit errors, and stored titles left alone.
  - What's New retry.
  - The suite pinned to UTC.
  - The Saved return day.
  - Review's labels and "Tomorrow".
  - The WebMCP tag limit, the Trash plural, and menu contrast.
  - The discovery card.
  - Doc and config drift.
- [x] Verify: unit 4,819 passed with 0 skipped (coverage 90.95% statements), MCP 525. Typecheck, lint, shape, knip, and license all pass. 6 of 6 dev-server checks pass in Chromium.
- **Next:** the owner reviews the branch and the P1 list in the audit file, then says push. Bump web to 14.8.1 and MCP to 1.4.2 when releasing. Re-run the failed Docker publish for `20dc641`.
- **Blockers:** none. The work lives only in this container until it's pushed.
- **Assumptions:**
  - Sync-engine behavior changes go through the sync review process (`pb-sync-reviewer` plus the verify skills), so they're listed, not changed.
  - `.claude/settings.json` hooks gate the agent itself, so they're listed, not changed.
  - The e2e suite and a production build weren't run, because Google Fonts is unreachable here.

# Formal verification skills and statecharts (2026-11-08)

Branch: `chore/formal-verification-skills` off `main` (`dd32e08c`). Standard tier: verification files, project skills, and docs only, with no product code and no public contract. Page: https://claude.ai/artifact/7s4VdzPxDvBiR6WE6nZ6tn (private).

## Resuming From Here

- [x] `c539af3f` `scripts/tlc.sh`: TLC 1.7.4, sha256-pinned, cached in `~/.cache/gsd-tlc`, exit status passed through.
- [x] Four verify skills, each with one `check.sh` and a sync commit of `dd32e08c`: `verify-sync-convergence` (11 configs, 80 s), `verify-task-tombstones` (14 configs, 75 s), `verify-sync-session` (9 configs, 25 s), `verify-reminders` (6 configs, 5 s; the model now covers #690). Each was proven on a scratch break to real code, then reverted.
- [x] `docs/diagrams/task-lifecycle-model/`: user-flow statecharts of one task, plain and repeating.
- [x] Verify: every `check.sh` matches on the merged branch; unit 4,798 with coverage; typecheck, lint, shape, knip.
- **Findings, none fixed (owner decides):** 18, every one replayed against the real code. The page ranks them. Top five: an offline edit never reaches the other device (shared pull cursor); a restored task is lost everywhere after one failed delete push (`isStaleDelete`); Undo after a delete fails whenever you're signed in (plain-arrow Dexie scope in `runTaskSyncTransaction`, since #701, confirmed in Chrome); a late token refresh uploads one account's task into another; a retried edit re-creates a deleted task on the server.
- **Owner decisions parked:** whether the two repeating-task behaviors are bugs (unchecking leaves two open copies; Undo puts a copy in Trash); `.claude/rules/archive-tombstone.md` rule 4 contradicts rule 1 for replace-mode import.
- [x] 2026-11-09: the 18 findings became 13 new backlog rows plus one update to an existing row, by priority, in `tasks/formal-findings-backlog.md` (parity backlog format, ready to paste into the Project's `parity/backlog.md`). P1, in fix order: `WEB-UNDO-SIGNED-IN` (live in production 14.8.0), `WEB-STALE-DELETE-RESTORE`, `WEB-PULL-CURSOR-SKIP`.
- [x] 2026-11-09: removed the four agent worktrees and their `worktree-agent-*` branches, after `git cherry` showed every commit already on this branch.
- [x] 2026-11-09: merged as #713 (`20dc6418`), with all 13 checks green; local branch deleted. SonarCloud failed once on a flaky teardown in `tests/ui/toast-action-hint.test.tsx` (from #709: "window is not defined" after the environment closed) and passed on rerun. Not in the backlog yet; it's a P3 candidate.
- **Next:** fix `WEB-UNDO-SIGNED-IN` first; it's one scope change in `runTaskSyncTransaction`. A fix to a finding flips its config from "breaks" to "holds", so update that line in the skill's `check.sh` in the same change.
- **Assumptions:** the four subsystems were picked from the code by harm and test reach, because the request didn't name them. OAuth state binding was left out, since its check is one comparison.

# Open PR review and conflict resolution (2026-11-07, merged 2026-11-08)

DONE. #687 (`82eefdf`), #697 (`e986744`), and #703 (`9d07d5b`) are on main. The re-cut branches and their worktrees under `wt/` are deleted, along with the agent worktree that made the sweep fix. Standard tier: a review, three rebases, and one small fix.

## Resuming From Here

- [x] #703: the S-WEB worktree already held the rebase (12 commits, `6d8aa04`), verified commit for commit against the remote series. The docs conflict kept contract 4 and main's new hold-off sentence. Every gate green: 4,699 tests, MCP 509. After the owner merged #687 (`82eefdf`), rebased once more: the predicted collision in `packages/mcp-server/src/__tests__/write-ops/bulk-operations.test.ts` kept both appended describe blocks, the other 11 commits are byte-identical by `git range-diff`, MCP 520 tests and lint green, web tree unchanged. Pushed as `e92b044`.
- [x] #697: re-cut onto main, dropping the seven carried Today-strip commits (now #696). One conflict in `components/settings/notification-settings.tsx`, resolved by keeping #690's `DefaultReminderRow` inside the sweep's `TaskReminderRows`. The Saved-rows bug (page and entry read `all`, which drops Saved rows) is fixed by reading `stored`; both new tests were red first. Every gate green: 4,729 tests, MCP 501.
- [x] Review: nine findings filed through the review tool. The Saved-rows one is fixed on the re-cut; the rest are the owner's call.
- [x] Merged by the owner on 2026-11-08 (the session's `--admin` merge was denied by the auto-mode classifier, as on #667): #697 at 14:26:21Z, #703 at 14:26:37Z, both with 13 green checks. Local `main` fast-forwarded to `9d07d5b`; branches `feat/weekly-sweep-screen`, `feat/weekly-sweep-screen-recut`, `feat/top-three-contract-4-recut`, and `worktree-agent-a5510b3c3f402c38a` deleted after each tip matched its merged PR head.
- **Next:** decide on the eight remaining review findings from the session report. `feat/top-three-contract-4` at `6d8aa04` still sits in the S-WEB worktree (another session's, one rebase behind the merged head, so the mechanical merged check cannot clear it); remove it only when that session is done.
- **Blockers:** none.
- **Assumptions:** the S-WEB worktree was read, never written. `/tmp/f703.txt`, `/tmp/f697.txt`, and `/tmp/f687.txt` are review scratch files the session cannot delete (`rm` is denied); remove them by hand.

# What's New (2026-11-05)

Branch: `feat/whats-new` off `main` (`ddde6b8`). Non-trivial tier: two new cross-platform contracts. Spec `tasks/spec-whats-new.md`, approved by the owner on 2026-11-05. Parity: row G8, decision D-15, roadmap phase 6, and `parity/whats-new.md` in the GSD Project.

## Resuming From Here

- [x] `1e4893e` contracts and logic: `lib/whats-new/whats-new.json` (web, Apple, and Android notes), `whats-new-corpus.json` (21 cases), `decideWhatsNew`, `releasesFor`, and the per-device last-seen store.
- [x] `92a05f1` fix: client-side links to `/settings#<section>` open that section. This was the palette bug from 2026-11-02; verify-gsd `backup-import-palette` drops its `test.fail()`.
- [x] Surfaces: Settings › What's new, the matrix line (`MatrixBriefing` now holds the intro and the cue, which also shortened the matrix function), the palette entry, `tests/e2e/whats-new.spec.ts`. Web 14.7.0 with its own notes entry.
- [x] Verify: unit 4,252 plus the new suites (only `docker-migrations` fails, for want of the `sqlite3` CLI in the cloud container), typecheck, lint, shape, knip. In a production export: the adhoc verify-gsd journey (5 of 5), `backup-import-palette`, and 35 Chromium e2e specs including the new 5. Coverage on changed files 84 to 100%.
- **Next:** owner reviews the PR; CI runs Firefox and WebKit. Then Apple and Android from the briefs in `parity/whats-new.md`.
- **Verification caveat:** the cloud container can't reach Google Fonts or the Playwright CDN, so the local export was built with `next build --webpack` and a mocked Newsreader response, with Chromium 1243 standing in for 1248. Nothing about that is committed; CI builds the normal way.
- **Assumptions:** "existing user" means at least one task once IndexedDB loads. A device that has never recorded a version and has tasks sees the newest notable release once. Every Apple or Android release now adds its notes to `whats-new.json` here first.

# Lost reminders (2026-11-03)

Branch: `fix/lost-reminders` off `main` (`ba2229d`). Standard tier: two lib files and their tests, plus one shared corpus case. Not pushed. A TLA+ statechart of one task's web reminder found two ways a reminder never shows, and both replayed against the real code.

Owner decisions (2026-11-03): a pull that changes the due date resets the reminder, and a snooze that ends before the reminder time doesn't fire.

## Resuming From Here

- [x] `af771d4` pull path: `localReminderState` in `lib/sync/task-mapper.ts` resets the sent flag, last shown time, and snooze when the pulled due date is a different instant. Both the pull and realtime paths merge through it.
- [x] `2e394cd` snooze path: `isReminderDue` and `reminderFireAt` ignore a snooze that ends before the reminder time. Due-time corpus v2 changes "a future snooze wins" and adds a case for a snooze that ends after.
- [x] `6c9d807` web 14.6.2, because production serves 14.6.1.
- [x] `e09d402` review fix: an unchanged due date string, even an unparseable one, keeps the reminder state. The `pb-sync-reviewer` pass found nothing else blocking.
- [x] Verify: unit 4,111, typecheck, lint, quality:shape, knip, build, bundle budget. The fixed model holds every rule, including the new "no reminder before its time", and undoing either fix breaks it again.
- **Next:** owner pushes and opens the PR.
- **Follow-up, other repos:** iOS (`ReminderMath.swift:51`) and Android (`ReminderPlanner.kt:52-54`) still fire a snooze that ends before the reminder time, then mark it sent, so they carry bug 2. Their corpus copies are still v1. Each needs the v2 corpus and the matching change in its own session. Bug 1 wasn't checked on either.
- **Not fixed, out of scope:** a pull that changes only `notifyBefore` keeps the sent flag, because PocketBase stores an unset offset as 0 and a reset would re-fire on unrelated edits. A snooze or completion that lands between the checker's read and its show still shows that reminder. Two open tabs can each show the same reminder.

# Recurring completion in verify-gsd

- [x] Reproduce the daily task timeout through MatrixPage. In Chromium the original assertion waited its full five seconds for a title the next occurrence keeps.
- [x] Wait for the original card by id and verify a different id appears. Route the recurring journey through the same helper.
- [x] Check one-time completion as well. The Chromium trace showed 289 ms for the recurring disappearance check and 67 ms for the one-time check.

# verify-gsd skill (2026-11-02)

Branch: `chore/verify-gsd-skill` off `main` (`1f261ac`). Standard tier: skill files and a helper, no app code. PR #667 is open at `3d0b8ef`, and the snapshot fix is committed on top of it but not pushed.

## Resuming From Here

- [x] `.claude/skills/verify-gsd/`: `gsd-verify` (up, doctor, drive, down), Playwright fixtures, five mapped features, 37 journey tests.
- [x] Verify: journeys green against a production build, unit suite 4,099, typecheck, lint, shape, knip. Negative paths ran: console error, stale source, dead server, dev server in the checkout.
- [x] Codex P2 on #667 confirmed and fixed: snapshots were keyed by `sw.js`, which holds only a version string, so `up --rebuild` served an old build while doctor passed. They're now keyed by a digest of the whole export. All 37 journeys were rerun on a correct snapshot.
- **Next:** with the owner's go-ahead, push the fix, wait for CI on the new head, resolve the Codex thread, and merge #667. Then decide on the palette bug below.
- **App bug, not fixed:** the palette's `Import tasks from JSON` and `Send feedback` change the URL to `/settings/#data` or `/settings/#feedback`, but the page stays on Appearance. 8 of 8 attempts failed, and a full load of either URL works. `backup-import-palette` marks it `test.fail()`. Footer, help drawer, and Review nudge links to `/settings#feedback` weren't tested. Cause not confirmed: `useActiveSection` only rereads the hash on `hashchange`, which `pushState` doesn't fire.
- **Assumptions:** the helper runs through `bash` and never deletes anything, because global settings deny `chmod` and `rm` to agents. `$TMPDIR` snapshots wait for the OS to purge them, and run folders wait for the owner.

# Settings bookmarklet (2026-11-01)

Branch: `feat/settings-bookmarklet` off `main` (`e5acd3a`). Standard tier. Not pushed. The dependency refresh sits separately on `chore/deps-update-2026-11-01` (`619f090`), also not pushed.

## Resuming From Here

- [x] Settings → Bookmarklet: default tags, drag link, Copy code. A click opens the review drawer and nothing saves until Create task.
- [x] Web 14.6.0, because production already serves 14.5.1.
- **Next:** owner tries the bookmark on a strict-CSP site such as github.com in each browser, then pushes both branches and opens the PRs.
- **Not tested:** a real bookmarks-bar click. Playwright can't drive the bookmarks bar, so the specs click the same link inside a page instead.
- **Assumptions:** captures start in Eliminate (parser default). A browser that has never opened GSD redirects to the landing page and loses the capture.

# Release must-fixes from the Sprint 1 deployment review (2026-10-31)

Branch: `fix/release-must-fixes` off `main` (`0709c88`). Standard tier. Same branch name in `gsd-iosapp`. Not pushed.

## Resuming From Here

- [x] A snoozed reminder fires when the snooze ends, including after one has shown and past the first window (`b85e66e`). Notifications set `renotify`, so a snoozed reminder alerts even if the old one is still on screen.
- [x] Web 14.4.0 (`141ffeb`) and MCP 1.4.1 with its changelog (`21fc6b9`).
- [x] Verify: `bun run test` 4,068, typecheck, lint, build (service worker cache stamped 14.4.0), bundle budget, MCP 369, and the snooze, card menu, and swipe browser specs in Chromium, 14 of 14.
- **Next:** owner pushes and opens the PR, so CI runs all three browsers, then tags `v14.4.0` and `mcp-v1.4.1`.
- **Not done, out of the must-fix scope:** the whole `package.json` ships in a client chunk (`about-section.tsx`). The MCP `dueDate` description invites UTC midnight, which clients read as a timed task on the wrong day.
- **Assumptions:** a snooze that ended over an hour ago stays dropped, matching the existing grace period. `getDueSoonCount` still counts only the first window, so the badge doesn't include a task whose snooze just ended. The title of a reminder that fires after the due date says "Due now".
- **Open elsewhere:** account deletion holds no sync on web or Android, the shape iOS just fixed. From reading only, and not run here.

# Session state, 2026-10-27: launch QA with five personas (`fix/launch-qa-first-run`)

## Resuming From Here

Non-trivial by size; the owner's "fix it all in one pass, then rerun" stood in for the spec gate. Branched from main at `310e363`, 50 commits, 129 files. Nothing pushed, no PR, no version bump yet.

- [x] Five personas (impatient, skeptic, 375px slow-3G mobile, literal pt-BR reader, breaker) drove headless Chromium against the production export. Baseline: impatient quit when its first task saved off-screen; 34 ranked findings, 2 dropped as artifacts.
- [x] Fix pass: my commits plus three worktree agents (copy and sync story, mobile and touch, breaker robustness), cherry-picked and reviewed.
- [x] Rerun, then a confirmation pass: all five reach first success (impatient in 4 actions, no quit). Every rerun finding is fixed, except the ones listed below as left alone on purpose.
- [x] Gates on the final build: typecheck, lint, quality:shape, knip, bundle budget (baseline refreshed in `b25dc6e`), CSP smoke, unit 3709 passed at 90.3% statements, e2e export chromium 142 / firefox 134 / webkit 134.
- [ ] Owner: review and decide the open questions, then push and open the PR (needs approval). Bump the version at PR time: package.json + README:7, past prod sw.js CACHE_VERSION.
- [ ] Owner: delete the three agent worktree branches (`worktree-agent-*`) once the PR merges.

Left alone on purpose (owner decisions): Terms of Service; privacy policy and FAQ text (marketing repo); capture parser odd-URL split (cross-platform contract); merge-import duplicates (copy only); unknown URLs render the matrix; phone keyboard handling (needs a real device); at-rest encryption disclosure; Eliminate's trash icon; the bundle baseline refresh; Back with the command palette open (reverted, raced navigation); pasted-batch undo; machine-speed double Enter in the full form.

Known flake seen once in seven full runs, not reproduced in six isolated repeats: `saved-tasks.spec.ts` "keeps saved notes available after an offline reload".

# Session state, 2026-10-23: undici and fast-uri advisories (`fix/undici-advisory`)

## Resuming From Here

Trivial tier: two overrides, the lockfile, and two guard-test pins, in two commits. Branched from main at `f1af139`. The owner approved push and PR with both fixes in one PR. Merging needs a separate OK.

- [x] Main went red after #628 merged. Security Audit run 40043842627 failed on GHSA-xjj6-f33q-929c (high, undici DoS through an unhandled error on excessive content-encodings, fixed in 7.30.1). Publish Docker Image run 40043842668 failed at its audit job and skipped the publish, so nothing shipped. CI and SonarCloud passed.
- [x] Same race as body-parser: GitHub published the advisory at 22:14Z, but bun's feed only had it after #628's audit passed (about 00:08Z) and before main's ran (00:13Z).
- [x] The path is jsdom (dev only) to undici. Bun 1.3.14's `--prod` audit still counts that path; bun 1.4.4's does not, so a local `--prod` run on 1.4.4 looked clean. Audit with the bun CI uses.
- [x] The root override pinned undici to exactly 7.29.1 (#568). Now 7.30.1, the fix on the same 7.x line. jsdom 30.0.1 asks for `^8.9.0`, and the override already held it on 7.x before this change. The guard pin failed first on 7.29.1.
- [x] This also clears the undici moderates GHSA-4qv8-2p9j-2685 and GHSA-f72v-6w45-q472. Bun 1.3.14: the frozen install passes, the checker reports "4 advisories, none blocking", and the `--prod` high audit exits 0.
- [x] fast-uri was another exact pin from #568, at 4.1.5. It had 2 moderate and 2 low advisories (GHSA-w74x-v6f9-j3xg, GHSA-wjr9-j795-jxcr, GHSA-xhq7-xmqj-769h, GHSA-333x-w4r6-6crp), fixed in 4.2.3. The owner asked for it in the same PR. It reaches runtime through the MCP SDK's ajv, so the MCP build, tests, and stdio probe ran too. The guard pin failed first on 4.1.5. `bun audit` on 1.3.14 now reports no vulnerabilities at any level.

# Session state, 2026-10-23: ip-address advisory, shipped (PR #628)

## Resuming From Here

Trivial tier: one override, the lockfile, and a guard-test pin. Squash-merged as `f1af139` once all 5 required checks passed. The local branch `fix/ip-address-advisory` remains; deleting it waits on the owner.

- [x] GHSA-rxp7-6hxx-x8q5 and GHSA-p3hm-x653-5rc6 (both moderate) cover ip-address through 10.7.3. The root override pinned it to exactly 10.7.2, and update tools skip exact pins. Now 10.7.4, the fix and the latest, inside express-rate-limit's `^10.2.0`. The guard pin failed first on 10.7.2.
- [x] `bun audit` reports no vulnerabilities at any level. The frozen install passes on bun 1.3.14. Typecheck, lint, knip, and license:check pass. MCP: build, tests (350), stdio probe, and express-rate-limit loads with 10.7.4.
- [x] Root suite on Node 22.23.4 (official tarball, checksum verified): 3,573 passed. The shell's `node` had become 26.10, where `service-worker-privacy.test.ts` "deletes legacy capture entries" fails. Main `d4fc1ea` fails the same way on 26.10, so the failure predates this change.
- No release: the web app doesn't ship ip-address, and npm installs of gsd-mcp-server already resolve 10.7.4.

# Session state, 2026-10-23: zod security update, shipped (PRs #626 and #627)

## Resuming From Here

Shipped. Nothing is in flight.

- PR #626 (zod) squash-merged as `5ea7e8e`, on the owner's "merge it now, don't wait for webkit". Its WebKit e2e job was cancelled after 30 minutes stuck in "Install webkit", without running a test. WebKit passed on main's CI for `d4fc1ea`.
- On `5ea7e8e`, Security Audit failed on a brand-new advisory, GHSA-27r3-jxmh-p828 (body-parser below 2.4.0, high, published 20:53 UTC). It reached the tree through the MCP SDK's express. PR #626's audit had passed about 80 minutes after publication, so bun's feed lagged GitHub's. PR #627 raised the override floor to `>=2.4.0` with a guard-test pin, and squash-merged as `d4fc1ea`. CI, Security Audit, Publish Docker Image, and SonarCloud then went green.
- Tags on `d4fc1ea`: `mcp-v1.3.2` (annotated) and `v13.9.9`. The owner approved both environment gates in GitHub.
  - npm: `gsd-mcp-server` latest is 1.3.2 with zod 4.6.7 and attestations. The no-cache registry curl caught up about a minute after the run.
  - Production: Deploy Production Release run 40035411439 passed every job, including smoke. Prod `sw.js` serves 13.9.9, and the zod 4.6 chunk is live.
  - GitHub release v13.9.9 is published as Latest.
- Local branches `fix/zod-security-update` and `fix/body-parser-advisory` are merged and still present; deleting them waits on the owner.

Still open for the owner: winning back the 25.8KB (`zod/mini` or named imports), and the moderate `ip-address` advisory.

## Earlier notes from the branch

Standard tier: three manifests, the lockfile, and a guard test, with no new public contract. Branched from main at `06d3ed6`.

GHSA-mrhx-c7xc-m3w5 (high): zod through 4.6.5 keeps one issue object per failing array element, so a huge array exhausts memory. Patched in 4.6.6; 4.6.7 is the latest. Measured with the MCP `tags` schema and a 200,000-element array: 4.4.3 made 200,001 issues and grew the heap 172MB, while 4.6.7 makes 1 issue.

- [x] Red: `security-hardening-scripts.test.ts` pins zod 4.6.7 (root dependency, root override, MCP dependency) and checks that every `zod@` entry in `bun.lock` is at least 4.6.6. Both tests failed first on 4.4.3.
- [x] Green: zod 4.6.7 in both manifests, plus a root `overrides` entry. Stagehand 4.3.0 (the latest) still pins zod exactly 4.4.3, so without the override it keeps a nested vulnerable copy, the audit stays red, and `tools/stagehand` fails type checking. The lock was written with bun 1.3.14 (CI's version); it now holds one zod entry.
- [x] `bun audit`: the zod advisory is gone. The moderate `ip-address` advisory that was already there remains, and `--audit-level=high` exits 0.
- [x] Root gates: typecheck, lint, quality:shape, knip, license:check, test with coverage (3,573 passed, statements 89.98%).
- [x] MCP server: build and tests (350 passed). A stdio probe of the built `dist/` (HOME sandboxed) returned initialize, 19 tools, and two validation rejections. All 4 stdout lines were JSON-RPC.
- [x] Stagehand: loads under bun, its exported schemas are instances of the root zod, and `toJSONSchema` works. Its 44 unit tests pass.
- [x] Build passes; Chromium export e2e: 137 passed.
- [x] quality:bundle failed, and the cause is zod. 4.5 and 4.6 added `z.compile`, `.validate`, and `z.withParser` to the classic `z` namespace. `lib/zod.ts` re-exports the whole namespace, so the bundler keeps the compiler even though jitless mode never runs it. The zod chunk went from 82.7KB to 108.5KB gzip, adding 25.8KB to every route. The baseline was refreshed from a CI-matching build in a clean worktree, `742cb59`. The same worktree also passed typecheck, lint, knip, and 3,573 tests on a frozen install.
- [x] MCP 1.3.2 prepared, `d0096b7`: version, CHANGELOG, README, `public/index.md`, server card, and the `bun.lock` workspace line, hand-edited as in 1.3.1.
- [x] Version 13.9.9, `f6efa63`. Final HEAD: audit at high is clean, the frozen install passes, and so do quality:bundle, test with coverage (3,573 passed, statements 89.96%), and the MCP tests (350 passed).

Commits: `8a5024f` (zod and guard test), `742cb59` (budget), `d0096b7` (MCP 1.3.2), `f6efa63` (13.9.9).

Decisions recorded:
- Bundle: the 25.8KB was accepted. Winning it back means moving schemas to `zod/mini` or named imports, which is a separate refactor.
- The moderate `ip-address` advisory (GHSA-rxp7-6hxx-x8q5, <=10.7.3, through the MCP SDK's express-rate-limit) is still pinned at 10.7.2. The high-level gate ignores it.

# Session state, 2026-10-23: review range labels and copy (PR #625)

## Resuming From Here

Standard tier. The owner answered the three questions the polish pass left open. PR #625 squash-merged as `06d3ed6`; the local branch was deleted after verification.

- [x] Review chart period labels are "7d", "30d", and "90d", and the legend reads "Completion trend period in days". The old labels needed 312px against 276 at 390, so "90 Days" wrapped. New `layout-fit.spec.ts` case failed first (48px drift at 390).
- [x] Settings intro: "Change how GSD looks and when it reminds you. Sync your tasks, back them up, or bring back ones you deleted."
- [x] Sync sign-in dialog: "Your data is stored on GSD's own Cloud DB server." New unit test failed first.
- [x] Every CI gate passes locally: typecheck, lint, quality:shape, knip, license:check, test with coverage (3,572 passed, statements 89.98%), build, quality:bundle. Chromium export e2e after `build:e2e`: 137 passed.
- [x] Running app (built export, light and dark): the control is 229px, down from 312, and sits on one row at 1280, 390, and 360. Axe found nothing on the dashboard, settings, or sync dialog at 1280 and 390, and the console stayed clean.

Still wraps by design: at 320 the chart header has 206px, so "90d" drops to a second row. It wrapped there before too. Fitting 320 would mean dropping the checkmark's reserved space on unselected options below 360px.

# Session state, 2026-10-23: /impeccable polish (PR #624)

## Resuming From Here

Standard tier. A final polish after typeset, distill, clarify, and adapt. PR #624 squash-merged 2026-10-23 (main at `4675d18`) with all 13 checks green; the local `fix/final-polish` branch is deleted after verification. `chore/oss-scanner-enrollment` and its worktree are untouched.

Next: nothing in flight. The open questions below wait on the owner.

- [x] Version 13.9.7 (`package.json` and README line 7). Production already served cache version 13.9.6 from a repeat local build of 13.9.5, so 13.9.6 would not have rotated the pages and runtime caches. `8b6b681`.

- [x] Edit drawer: quadrant buttons are named by their visible text (WCAG 2.5.3, flagged by axe in both themes). The footer and discard prompt use the shared Button: Save is the tide primary, and touch targets went from 33px to 44px. `ef61bb4`.
- [x] Build date: the footer and Settings About read "Oct 23, 2026 at 10:29 AM", not "Oct 23 at 2026, 10:29 AM". `4294f8d`.
- [x] Copy: Archive and Sync history say "Open matrix" (the one label for that intent); the Sync settings, Delete account, Reset everything, and Share task dialog titles are sentence case. `3165ccc`.
- [x] Toasts use Inkwell status tokens. The light "Task added" toast was 4.25:1; every status now clears AA in both themes. `f7eebac`.
- [x] Verification: 32 rendered states (routes and overlays at 1280 and 390, light and dark) show 0 axe violations and 0 console errors. Every CI gate is green; test with coverage passed 3,571. New `tests/e2e/toast-contrast.spec.ts` and a discard-prompt case in `layout-fit.spec.ts` failed first. Chromium export e2e after `build:e2e`: 136 passed.
- [x] The `impeccable critique-storage` helper closed the stale 2026-06-01 matrix critique (the target changed since).

Open questions for the owner, left unchanged:
- The Review chart's 7 Days / 30 Days / 90 Days control wraps onto two rows on phones (needs 312px; 276 at 390, 206 at 320). Fixing it means shorter labels or dropping the selected checkmark on narrow screens.
- The Settings intro ends "...without losing the calm, editorial tone of the main app", which describes the design rather than the user's task.
- The sync sign-in dialog says "Your data is stored on your self-hosted PocketBase server", but the server is the owner's, not the user's.

# Session state, 2026-10-23: /impeccable adapt (PR #623)

## Resuming From Here

Standard tier. PR #623 squash-merged 2026-10-23 (main at `5e090bf`). Local `fix/help-copy-and-serif` and `fix/adapt-layout` are deleted after verification; `chore/oss-scanner-enrollment` and its worktree are untouched.

Next: nothing in flight. The impeccable audit's follow-ups are all on main.

- [x] A settings row wraps its control below the label when the control can't leave the label 8rem. At 390px the Theme label column went from 53px and four lines to one line; at 320px it was 0px. `f7a811a`.
- [x] Topbar search flexes from 12rem to 18rem, and sync plus the command button wrap as one unit at the right edge. At 1280px with 150% text the bar went from 187px on two rows to one 109px row; at 900px, from 125px to one 73px row. `49bcd71`, then `013e127` moved search into `TopbarSearch` for the code-shape ratchet.
- [x] Matrix row labels share the panes' row tracks, so they stay level with their rows when a short screen scrolls the stage. At 1280x800 the drift went from 122px to 0. `f3b8b6e`.
- [x] Verification: typecheck, lint, quality:shape, knip, license:check, test with coverage (3,562 passed), build, and quality:bundle are green. New `tests/e2e/layout-fit.spec.ts` and a 150% topbar case in `text-scaling.spec.ts` failed first for the right reasons. Chromium export e2e after `build:e2e`: 133 passed. Firefox and WebKit passed layout-fit, layout-overlap, and quiet-chrome.

By design: at 768px, and at 1152px with 150% text, the bar still takes two rows, with sync and the command button together at the right. On a 390px phone the Tasks breakdown and feedback type rows also stack now; at 320px the Build row does too.

Merge note: #622 merged first (`8452e57`); main was merged into this branch and both blocks kept.

With #622 and #623, every item on the impeccable "Noted, not done" list is handled.

# Session state, 2026-10-23: help drawer copy and serif fixes (`fix/help-copy-and-serif`)

## Resuming From Here

Standard tier. The owner approved push and PR on 2026-10-23 after reverting the font commit.

- [x] The help drawer's sync copy says what each badge shows (a count, an exclamation mark) instead of the retired "aubergine" and "coral". `65a585d`.
- [x] The help title drops the `<em>` around GSD that the browser drew as a fake italic. `65a585d`.
- [x] Newsreader's optical-size axis: tried in `47b95ad`, reverted by owner decision. Static weights stay; a comment in `app/layout.tsx` records why.
  - Cost: the Latin woff2 grew from 58,152 to 131,848 bytes. next/font only adds an axis alongside the full 200 to 800 weight range.
  - Gain: the 32px help title set about 2% tighter with finer hairlines. At 24px the change was hard to see.
  - Safari on Apple devices uses New York and never downloads Newsreader. `quality:bundle` counts JavaScript only, so CI can't see font growth.
  - Kept from that commit: `.ui-craft/tokens.md` no longer claims italic is loaded.
- [x] Verification: typecheck, lint, quality:shape, knip, license:check, test with coverage (3,561 passed; 89.98/84/90.19/91.12), build, and quality:bundle are green. Headless Chromium on the built export at 1280 and 390 shows the upright title and the new copy, with no console errors. Chromium export e2e after `build:e2e`: 129 passed. Firefox and WebKit e2e were not run locally; CI runs them.

Noted, not done (`/impeccable adapt`):
- At 390px the Settings Theme row's description wraps one word per line beside the segmented control.
- At 150% text on a 1280px screen the topbar wraps the ⌘ button onto a row of its own (header 187px).
- While the pinned stage scrolls (short screens), the row axis labels size to the stage, not the grid, so "Not important" drifts off the bottom row. Predates #620.

# Session state, 2026-10-23: /impeccable typeset (PR #620) and distill (PR #621)

## Resuming From Here

- [x] iPhone zoom fix merged as #619 (`39f25e2`): drawer and palette fields hold 16px on touch.
- [x] Type system, PR #620 merged 2026-10-23 (rebase merge, main at `01311f6`; spec `tasks/spec-type-system.md`).
  - The ramp is rem, and Tailwind's text-xs/sm/base/2xl are exact spellings.
  - Serif weight 600; headings in the serif, quadrant pane titles included; Numeral role.
  - No hand-set sizes remain, enforced by `tests/data/type-ramp-usage.test.ts`.
  - Reflows at 150% text, pinned by `tests/e2e/text-scaling.spec.ts`.
  - CI fix (`01311f6` on main): rem text squeezed the pinned matrix stage to 48px at 150% on 1280x720 (0px on Linux, so `waitForAppLoad` timed out). The shell now pins only at `pinned` (md and height >= 40rem, globals.css). The capture dock is `md:relative`, no longer sticky at 60px, and the rail is `md:overflow-clip` so its sticky column holds.
  - Verification:
    - CI commands: green.
    - Export e2e: chromium 129 passed; layout specs in Firefox and WebKit 30 passed.
    - Rendered axe across 32 states: 0.
    - Detector type scope: 34 to 0.
- [x] Distill, PR #621 squash-merged 2026-10-23 (main at `91f8332`; all 13 checks green). Each view now has one eyebrow at most.
  - The matrix eyebrow is aria-hidden, so "Today's matrix" is announced once.
  - Settings section headers lose the eyebrow, the tide icon tile, the gradient, and the off-ladder radius. Titles align with the rows.
  - The review prompts lose their section eyebrow; quadrant names become captions.
  - The help drawer drops its "Field guide" eyebrow.
  - Verification: CI commands green; rendered axe across 32 states: 0.

Next: nothing in flight. Local `fix/type-system`, `fix/audit-distill`, `fix/audit-polish`, and `fix/touch-input-zoom` are deleted; `chore/oss-scanner-enrollment` and its worktree are untouched. Pick up a "Noted, not done" item below.

Noted, not done:
- At 390px the Settings Theme row's description wraps one word per line beside the segmented control (`/impeccable adapt`).
- The help drawer copy still names the old "aubergine" and "coral" badges (`/impeccable clarify`).
- The help title's "GSD" is a synthesized italic.
- Newsreader's optical-size axis is unused.
- At 150% text on a 1280px screen the topbar wraps the ⌘ button onto a row of its own (header 187px).
- While the pinned stage scrolls (short screens), the row axis labels size to the stage, not the grid, so "Not important" drifts off the bottom row. Predates #620.

# Session state, 2026-10-22: /impeccable polish on branch `fix/audit-polish`

## Resuming From Here

Standard tier. Five fix commits on `fix/audit-polish`, not pushed; the owner decides on push and PR.

- [x] Switch off state uses `--control-border`: 3.38:1 light, 3.13:1 dark, measured (was about 1.5). `169c2c1`.
- [x] Edit drawer quadrant sub-labels drop `opacity-80` and clear 4.5:1. `c4103a0`.
- [x] About quadrant cards use `--gray-700` on their tints. `4267f3a`.
- [x] Due-this-week rows are plain paper instead of the `status-blocking` tide wash. `2397109`.
- [x] Help drawer leaves `.redesign-scope`; about 280 lines of legacy `.rd-*` CSS deleted; tide no longer decorates it. `65f304b`.
- [x] Verified: every CI job command passes (lint, quality:shape, knip, license, test with coverage, typecheck, build, bundle). Rendered axe on a fresh build across 32 states is now at zero for every rule, contrast included (13 before). Related e2e specs pass, except the cross-route capture test that also fails on main.

Next: owner says whether to push and open the PR. Remaining audit items route to `/impeccable typeset` (61 hand-set text sizes, sub-11px text, px-only ramp) and `/impeccable distill` (eyebrow count, the matrix heading's double announcement).

# Session state, 2026-10-22: /impeccable harden on branch `fix/audit-harden`

## Resuming From Here

Standard tier. Nine commits on `fix/audit-harden`, not pushed; the owner decides on push and PR.

- [x] Palette: only the selected row is filled, and it carries a 1px tide ring (5.13:1 light, 6.99:1 dark against the fill). `a673472`, `961150a`.
- [x] Settings: Show completed, Auto-sync and Auto-archive switches are named; every `Switch` answers a 44px tap on coarse pointers without growing. `a3186c1`.
- [x] Settings selects get their focus ring back (audit correction, WCAG 2.4.7). `c687010`.
- [x] About `<pre>`: focusable, named scroll region with an inset terminal-ink ring. `3ff4fda`.
- [x] Swipe: `pointercancel` and the row's own lost capture abort to the pre-gesture offset and never commit. `432ff3a`, then `43c1698` after real touch showed every swipe aborting on implicit capture.
- [x] Edit drawer: `role="dialog"` moved off the `<form>`, header and footer are no longer page landmarks, and Keep editing returns focus to the field in use. Archive list gained a hidden `<h2>`. `0d6c439`, `bac275d`.
- [x] Verified: `bun run test` 3,539 passed; typecheck and lint clean; rendered axe on a fresh build across 32 states shows every targeted rule at zero (only the two contrast findings routed to polish remain); real-touch swipe e2e fails with the bug and passes with the fix.

Not done, by decision: no version bump (fix PRs leave it to the release PR). Window `blur` is not handled; touch interruptions arrive as `pointercancel`.

Known, pre-existing: `production-hybrid.spec.ts` "delivers cross-route capture" fails on the dev server on unmodified main too. Four other e2e failures in a full run were dev-server load flakiness and pass in isolation.

Done since: #616 merged with its required `lint` red (the code-shape step); #617 fixed forward and main went green on `fc8fbd9`. gsd-mcp-server 1.3.1 published 2026-10-23 00:10 UTC from tag `mcp-v1.3.1` on `5039f88`, with provenance, SDK 1.32.1.

# Session state, 2026-10-22: Impeccable technical audit (read-only, no code changed)

## Resuming From Here

- Ran `/impeccable audit` on the web app at `d81a522` (v13.9.6) against the built export: source detector, CDP-rendered detector, axe 4.10 WCAG 2.2 AA across 6 routes x light/dark x 1280/390 plus editor, palette, onboarding and help drawer; Tab-order focus probe; real CDP touch on swipe rows. Score 14/20 (Good). No P0.
- P1, fix first: palette selection invisible (`data-[selected]:` matches `data-selected="false"`, `components/command-palette/command-item.tsx:24`, `task-item.tsx:39`); three switches with no name (`SettingsRow` label is a bare `<p>`, `components/settings/shared-components.tsx:21`); switch off-state boundary 1.5:1 (`components/ui/switch.tsx` uses `border-border`, not the control-border token); editor quadrant sub-labels 3.49 to 4.14:1 (`edit-drawer-fields.tsx:77`); About quadrant cards muted text 4.03 to 4.16:1 (`components/about/matrix-section.tsx:70`).
- P2: a `touchcancel` past the full-swipe threshold completes the task (`components/task-card/use-swipe-gesture.ts:171` routes cancel to `pointerEnd`); px-only type ramp ignores the browser font-size preference (`app/css/inkwell-tokens.css:98-105`); 61 arbitrary `text-[Npx]` sizes, 17 distinct, 11 fractional, some at 9 and 10px; About `<pre>` not keyboard-scrollable (`components/about/terminal-block.tsx:65`).
- Verified false positives: detector `cream-palette` and `nested-cards` (both pinned by DESIGN.md), `outline-none` matches (global unlayered `*:focus-visible` wins), dashboard 1x1 radios (labels 81 to 89 x 56px).
- Not tested: WebKit or a physical device for touch, touch drag between quadrants, reset/delete/import/share/sync dialogs, a real screen reader.
- Next: owner picks which `/impeccable` follow-ups to run (harden, polish, typeset, distill). Nothing is staged; this block rides the next branch.

# Session state, 2026-10-22: include all current dependency updates in PR #614

## Resuming From Here

- The owner approved including all existing dependency updates in [PR #614](https://github.com/vscarpenter/gsd-task-manager/pull/614), on `fix/next-security-browser-validation`. The earlier decision to leave Stagehand/Playwright changes unstaged is superseded.
- Include Stagehand `^4.2.0 -> ^4.3.0`, Playwright `^1.64.0 -> ^1.64.1`, and all 44 existing changed package records in the lockfile. These include the existing Vite/PostCSS/Rolldown, Radix, Browserbase SDK, OpenTelemetry and other transitive updates. No new package update was run or version selected in this follow-up. Next.js and eslint-config-next remain pinned to 16.4.1.
- Preserved the complete dependency snapshot byte-for-byte: manifest SHA-256 `b800a2efee3f7251ff34f07e69ab3eeb2b2fbb8472bb481792b6fa8a99d05700`; lock SHA-256 `60a9d96e85abad7f9ee40481d8f05595f0258b336b2d60874c87c2bbd26245fa`. Installed Stagehand is 4.3.0 and Playwright is 1.64.1.
- Fresh validation used Bun 1.3.14 through `bunx --package=bun@1.3.14 bun`: frozen install, lint, typecheck, full unit coverage, license check and production audit passed. Unit result: 3,519 passed, 1 existing skipped; statements/branches/functions/lines 89.93/83.99/90.03/91.07%. Licenses approved 723 installed versions. The new unit log is `/tmp/gsd-all-deps-unit-coverage.log`.
- Exact fresh commands: `bunx --package=bun@1.3.14 bun install --frozen-lockfile`; `bunx --package=bun@1.3.14 bun lint`; `bunx --package=bun@1.3.14 bun typecheck`; `bunx --package=bun@1.3.14 bun run test -- --coverage`; `bunx --package=bun@1.3.14 bun run license:check`; `bunx --package=bun@1.3.14 bun audit --prod --audit-level=high`.
- Raw `bunx --package=bun@1.3.14 bun audit --audit-level=high --json > /tmp/gsd-all-deps-audit.json` exits 1 for the existing accepted high-severity braces advisory. The fresh audit also lists moderate ip-address GHSA-rxp7-6hxx-x8q5 at installed 10.7.2; that package record is identical in the initial PR and the complete snapshot. `node scripts/check-audit-results.cjs /tmp/gsd-all-deps-audit.json` passes: two advisories, none blocking under unchanged policy. No suppression or exception was added; this follow-up does not remediate the moderate finding.
- The preceding working-checkout validation already exercised this exact complete manifest and lockfile: 352 browser cases passed with 2 existing native-clipboard skips, plus production build/export, bundle, CSP, all-three-browser PWA, development feedback and MCP checks. Hashes were verified before reusing that evidence; those browser/build checks were not rerun solely to change Git staging. The older narrow PR snapshot below remains historical evidence for the initial commit, not the final dependency scope.
- Stagehand module-load verification passed under Node with `fetch` disabled: `Stagehand`, `Stagehand.create` and `localBrowser.launch` exports are present. Provider-backed Stagehand smoke was not run because it calls an additional AI account. Its transitive OpenTelemetry core 3.0.0 declares API peer `>=1.10.0 <1.11.0`, while API 1.9.1 is installed. Module load and local tests pass, but this peer-range discrepancy remains a tooling compatibility limitation for review; no speculative dependency change was made.
- Update the existing PR description to match the full scope. No merge, release, deployment, Aikido rescan, account access or security-setting change is authorized/performed. Final chat handoff records the follow-up commit, push and CI state.

# Historical evidence, 2026-10-22: browser validation repair and initial PR

## Resuming From Here

- Authorized: fix feedback/CSP test-origin mismatch and Firefox profile launch, preserve existing changes, validate, create a branch, push and open a PR. No merge or deployment.
- Standard tier: bounded test-tooling changes with no application interface or production security-policy change.
- Branch: `fix/next-security-browser-validation` from `479fc798a9287099bfe6b0fef50f504cfbc294e4`. Preflight found only the five known modified files; no conflict markers or stashes.
- Completed: reproduced both failures, configured an export-test build for the CSP-approved backend, isolated Firefox app-data on macOS with deterministic teardown, and validated both the working checkout and the exact staged PR snapshot.
- Baseline RED: focused Chromium feedback suite reproduced exactly four CSP failures and one pass. Plain Firefox launch reproduced `Could not find profile folder`; the same Firefox 157 binary launched successfully with a private `CFFIXED_USER_HOME`. New build/CI regression checks failed before implementation.
- Implementation: `build:e2e` compiles the existing hosted backend override; CI uses it. Feedback stubs and runtime-error guards remain intact. Shared Firefox-home lifecycle covers worker launch options and the PWA verifier; only macOS Firefox uses it. Teardown removes the ACLs macOS creates inside the disposable home, then deletes it. Regular profiles, system privacy grants, sandbox settings and production CSP are unchanged.
- References: https://github.com/microsoft/playwright/issues/42768 and https://github.com/microsoft/playwright/pull/43494. Registry's latest stable remains 1.64.1; the upstream Firefox roll is in the upcoming 1.65 line. No dependency upgrade or system privacy grant is used for the workaround.
- Independent read-only review: no actionable findings; challenged request interception, CSP, environment merging, browser/worker lifetimes, cleanup and test guards. This was source review, not separate test execution or deployment proof.
- PR scope: Next.js 16.4.1, its existing regression guard/security documentation, and these browser repairs. Pre-existing Stagehand `^4.3.0` and Playwright `^1.64.1` updates stay local and unstaged. The PR retains HEAD's Stagehand `^4.2.0` and Playwright `^1.64.0`; its isolated frozen installation actually resolved Playwright 1.64.0 / Firefox 157.0 and passed validation below.
- Publication is authorized for this branch; the final chat handoff carries commit/push/PR proof. Next gates: review GitHub CI, merge only with separate authorization, then authorized deployment and an Aikido rescan of the exact intended commit. No merge, deployment, production probe, advisory suppression or new audit acceptance was performed.

## Validation commands and evidence

All Bun commands used `bunx --package=bun@1.3.14 bun` on Node 22.22.3 / macOS 27.0.1. In the table, `bun ...` abbreviates that exact launcher. PR checks ran from a temporary, ignored copy of the Git index inside this authorized checkout, with its own frozen installation. No working manifest or lockfile was replaced to test the PR.

| Command | Working checkout | Exact PR snapshot |
| --- | --- | --- |
| `bun install --frozen-lockfile` | PASS, no changes | PASS; 692 packages installed; lock digest unchanged |
| `bun run test -- tests/data/export-journeys.test.ts tests/data/firefox-test-home.test.ts tests/data/e2e-quality-gates.test.ts tests/data/production-pwa-verifier.test.ts` | PASS: 19 tests | Covered by full suite |
| `bun run test -- tests/data/firefox-test-home.test.ts --coverage --coverage.include=scripts/lib/firefox-test-home.cjs` | PASS: 3 tests; helper 100% statements/functions/lines, 85.71% branches | Same helper coverage in full suite |
| `bun run test -- --coverage` | PASS: 3,519 tests; 1 existing skipped; 272 files passed, 1 skipped. S/B/F/L: 89.94/83.99/90.08/91.07% | PASS: same test counts; S/B/F/L: 89.93/83.99/90.03/91.07% |
| `bun lint` | PASS, zero warnings | PASS |
| `bun typecheck` | PASS | PASS |
| `bun run quality:shape` | PASS: complexity 30/30, depth 4/5, lines 0/0, function length 92/268 | Same source; no thresholds changed |
| `bun run license:check` | PASS: 723 installed versions | PASS: 692 installed versions |
| `bun audit --prod --audit-level=high` | PASS: no reported vulnerabilities | PASS |
| `bun audit --audit-level=high --json > /tmp/gsd-browser-audit.json` | FAIL, exit 1: only existing dev-only braces GHSA-vfj7-8cjw-p6xm | Same result, saved as `/tmp/gsd-pr-audit.json` |
| `node scripts/check-audit-results.cjs /tmp/gsd-browser-audit.json` | PASS using unchanged existing acceptance through 2027-01-05 | PASS with `/tmp/gsd-pr-audit.json`; no new exception |
| `NEXT_DISABLE_SWC_BINARY=1 NEXT_CACHE_DIR="$PWD/.next-cache" bunx --package=bun@1.3.14 bun run build:e2e` | PASS: Next 16.4.1; 9 static pages; 31 script blocks and 1 style externalized | PASS, same output; no font-loader failure |
| `bun run quality:bundle` | PASS within original budgets, including the existing 5,120-byte allowance | PASS |
| `bun run test:csp` | PASS, 3 externalized assets | PASS |
| `bun run test:pwa` | PASS: Chromium, Firefox, WebKit | PASS: all three |
| `bun run test:e2e:export -- tests/e2e/feedback.spec.ts --workers=2` | PASS: all 15 tests | Covered by full browser suite |
| `bun run test:e2e:export -- --workers=2` | PASS: 352 passed, 2 existing skipped, zero failures/flakes/retries | PASS: same counts; every report result checked |
| `bun run test:e2e -- tests/e2e/feedback.spec.ts --workers=2` | PASS: all 15 tests on development server | Shared fixture; full export suite above |
| `bun run --cwd packages/mcp-server test:coverage` | PASS: 350 passed, 6 existing skipped | No MCP dependency/source changes in PR |
| `bun run --cwd packages/mcp-server build` | PASS | No MCP dependency/source changes in PR |
| `git diff --check` and `git diff --cached --check` | PASS | PASS |
| `git diff --cached \| gitleaks stdin --redact` (with pipefail) | PASS: no leaks in staged diff | Same staged source |

The two browser skips are the existing native-clipboard case in Firefox and WebKit. Chromium passed 118 cases; Firefox and WebKit each passed 117 and skipped one. No skips, retries, console allowances, budgets, CSP directives or audit exceptions were added or widened. The staged snapshot's report is retained locally at `playwright-report/pr-validation/index.html`; generated reports are not committed.

The first focused checks deliberately failed before implementation: two build/CI guards, the four Chromium feedback cases, and an ordinary Firefox launch. Firefox's control launch with private app-data succeeded with the same binary. Two PWA-helper import runs eventually passed after about 120 seconds; moving Playwright's import to the launch path reduced the four-file focused run to 0.44 seconds without dropping checks. Initial audit-tool invocations used a nonexistent `scripts/check-security-audit.cjs`, then omitted the required filename for `check-audit-results.cjs`; the corrected, successful invocations are listed above. These were invocation errors, not dependency-check passes.

## Preservation and release status

- Working lockfile SHA-256 remains `60a9d96e85abad7f9ee40481d8f05595f0258b336b2d60874c87c2bbd26245fa`, byte-identical to the start of this browser repair. The only new working-manifest change is the dedicated build script.
- Staged manifest SHA-256: `9583dbbb001dcdcdbdce885c8c8a4aeb94acf0e4e4f61e0cabd72cbcaba0e075`; staged lock: `bb97f339a4468aa0daf5deef2305747ca9d5e21ca071abefe633f015d48a07dc`. Compared every staged lock record: only the twelve Next records differ from HEAD, plus the two workspace pins; unrelated user records remain outside the PR. Frozen installation of this exact snapshot passed.
- Checked all fifteen staged files against the independently installed/tested snapshot before removing that temporary source/dependency copy. Next-generated development edits to AGENTS.md's heading and next-env.d.ts type paths were restored; tracked CSP, service worker, TypeScript configuration and budgets were preserved.
- Browser release blockers from the previous entry are resolved locally. The raw braces audit remains as disclosed above under existing repository policy. The earlier intermittent font-loader observation did not recur in these builds. GitHub CI, deployment and Aikido clearance remain separate evidence stages.

# Session state, 2026-10-22: authorized Next.js 16.4.1 upgrade

## Resuming From Here

- Upgrade applied locally: **next 16.3.8 -> 16.4.1**, **eslint-config-next 16.3.8 -> 16.4.1**, following the owner's explicit approval and upstream GHSA-673q-mjm6-r5xr guidance. Both manifest pins, lock records and installed packages agree.
- Preserved existing Stagehand `^4.3.0`, Playwright `^1.64.1`, and all unrelated manifest content. Compared every lock entry with the pre-upgrade snapshot: **12 Next-related records changed; all 889 unrelated records are unchanged**. Lock metadata differs only in the two requested workspace pins.
- Related records now at 16.4.1: Next, eslint-config-next, @next/env, @next/eslint-plugin-next, and eight optional SWC platform packages. Installed Darwin ARM64 native binding is 16.4.1. Root React/React DOM stay 19.3.0; root TypeScript 6 API plus native TypeScript 7 CLI are preserved.
- Raised the existing build-configuration security guard to 16.4.1, retained exact Next/lint alignment, and proved red before the dependency change, then green after it. Updated SECURITY.md's earlier no-upgrade disposition.
- Two fresh independent read-only reviews completed: pre-patch compatibility investigation and post-patch security/regression review. No actionable findings. The reviewer also checked the 12 package integrity values against published npm metadata; runtime validation and dirty-tree preservation were verified by the parent.
- Current working branch remains main at `479fc798a9287099bfe6b0fef50f504cfbc294e4`. Changes are uncommitted: repository policy prohibits commits on main and the owner prohibited a branch. No push, PR, tag, publication, deployment, account, credential, security-setting or advisory-exception change was made.

## Exact upgrade and validation commands

Run in this checkout with Node **22.22.3**. Every Bun command below uses the repository's **1.3.14** launcher, rather than installed global Bun 1.4.2.

| Command | Result |
| --- | --- |
| `bunx --package=bun@1.3.14 bun pm view next@16.4.1` | PASS: published version and metadata verified |
| `bunx --package=bun@1.3.14 bun pm view eslint-config-next@16.4.1` | PASS: published version and compatible peer/dependency requirements verified |
| `bunx --package=bun@1.3.14 bun run test -- tests/data/build-config.test.ts -t 'pins next and eslint-config-next'` | Intentional RED before upgrade: version-floor assertion failed on 16.3.8; other tests were outside this focused selection |
| `bunx --package=bun@1.3.14 bun install` | PASS: installed exact 16.4.1 pair; seven packages installed; lockfile regenerated |
| `bunx --package=bun@1.3.14 bun run test -- tests/data/build-config.test.ts` | GREEN: all 17 tests passed |
| `bunx --package=bun@1.3.14 bun install --frozen-lockfile` | PASS: 733 installs checked, no changes |
| `bunx --package=bun@1.3.14 bun lint` | PASS, no warnings |
| `bunx --package=bun@1.3.14 bun typecheck` | PASS |
| `bunx --package=bun@1.3.14 bun run test -- --coverage` | PASS: 3,515 tests passed, 1 existing skipped; 271 files passed, 1 skipped; statements 89.93%, branches 84.04%, functions 90.07%, lines 91.05% |
| `bunx --package=bun@1.3.14 bun audit --prod --audit-level=high` | PASS: no vulnerabilities reported; published fixed Next version is established separately by the advisory and package checks |
| `bunx --package=bun@1.3.14 bun audit --audit-level=high` | FAIL, exit 1: same existing dev-only braces GHSA-vfj7-8cjw-p6xm; no new acceptance or suppression |
| `bunx --package=bun@1.3.14 bun run license:check` | PASS: 723 installed package versions approved |
| `bunx --package=bun@1.3.14 bun run quality:shape` | PASS within unchanged ratchet limits |
| `NEXT_DISABLE_SWC_BINARY=1 NEXT_CACHE_DIR="$PWD/.next-cache" bunx --package=bun@1.3.14 bun run build` | First attempt FAIL: nine Newsreader font query parsing errors. Identical second attempt PASS: Next 16.4.1, nine static pages, 31 script blocks and one style block externalized |
| `bunx --package=bun@1.3.14 bun run quality:bundle` | PASS; budgets unchanged |
| `bunx --package=bun@1.3.14 bun run test:csp` | PASS: three externalized bootstrap assets loaded under production CSP |
| `bunx --package=bun@1.3.14 bun run test:pwa` | FAIL, exit 1: Chromium lifecycle passed; same Firefox profile-launch failure stopped the sequential script before WebKit |
| `bunx --package=bun@1.3.14 bun run test:pwa -- webkit` | PASS: WebKit lifecycle |
| `bunx --package=bun@1.3.14 bun run test:e2e:export -- --workers=2` | FAIL, exit 1: 354 tests attempted; 227 passed, 126 failed, 1 existing skipped, zero retries/flakes; exact pre-upgrade outcome and failure fingerprints |
| `git diff --check` | PASS |

## Failure diagnosis and comparison

The first production-build attempt observed a font-loader failure not seen in the successful immediately preceding 16.3.8 baseline build. Next and its actual resolved native binding were both 16.4.1, and the additional `.next-cache` directory was empty. The error matched upstream [Next issue99114](https://github.com/vercel/next.js/issues/99114), which describes Google Fonts sometimes returning extensionless URLs with query parameters that the loader misparses. A fresh diagnostic Newsreader CSS response returned HTTP200 with nine conventional font URLs and no query-bearing URLs. The unchanged build then passed. This supports an intermittent upstream font-response issue; the exact CSS response from the failed build was not retained, so its cause is not conclusively proven. No font, bundler, cache policy, or application-source workaround was introduced. Retain this reliability issue separately from the passing retry.

Parsed every unexpected result in the new `playwright-report/export/index.html`:

- Chromium: **114 passed, 4 failed**. All four contain localhost:8090 feedback requests blocked by connect-src, exactly matching the pre-upgrade baseline.
- WebKit: **113 passed, 4 failed, 1 skipped**. All four failures have the same feedback/CSP fingerprint; no auth-token flakes.
- Firefox: **118 failed before app startup**. Every failure contains the same `Could not find profile folder` error as the pre-upgrade run.
- **Zero unmatched failures.** No CSP changes, disabled checks, added skips or advisory suppressions were used.

The actual 16.4.1 export's generated config still has `output=export`, `cacheComponents=false`, and `experimental.useCache=false`. No production or exploit probe was performed. The advisory remediation is the published patched framework version, with its bundled RSC implementation, rather than a root React override. Legitimate local behavior was exercised by the unit suite, export build, CSP/PWA smoke and 227 passing browser tests; complete browser release proof remains blocked by the failures above.

## Preservation evidence and remaining handoff

- Pre-upgrade manifest SHA-256: `4779bb289d308980b3c03d0590c1aa8a82a8535f71cb2e9aae1b1a81348a072f`; final: `a1f86c2f9a89fb2ef3d742095ceb7fb28fe584f22719b532540ff1e2245c5eb7`. Exact text comparison passed after substituting only the two requested pins.
- Pre-upgrade lock SHA-256: `4c91c14e2e0c0d3cac5b3ffe71232e2386452383bd715bcea6772340d01de4f2`; final: `60a9d96e85abad7f9ee40481d8f05595f0258b336b2d60874c87c2bbd26245fa`. Every unrelated parsed record and all unrelated metadata match the snapshot. `next-env.d.ts`, `tsconfig.json`, `public/sw.js`, and AGENTS.md remain unchanged.
- Full release validation is not green: baseline feedback/CSP tests, Firefox execution and the raw all-dependency braces audit still fail. The newly observed intermittent font-build failure also remains a reliability follow-up even though the unchanged retry passed.
- Upgrade is local only. No authorized branch, push, release or deployment was performed. Aikido's scanned commit remains unavailable; Aikido resolution requires an authorized source update and re-scan of that exact commit. Nothing was closed or suppressed in Aikido.
- The earlier applicability review and pre-upgrade validation below are historical baseline evidence; their no-upgrade disposition is superseded by this authorized upgrade.

# Session state, 2026-10-22: Next.js GHSA-673q-mjm6-r5xr applicability

## Resuming From Here

- Completed: exact advisory identification, local applicability investigation, two independent read-only reviews, repository documentation, and local verification. See `SECURITY.md`'s dated GHSA subsection.
- Disposition: affected package present; vulnerable Cache Components functionality not used/reachable in the reviewed supported static deployments. No dependency or runtime-code change justified under the owner's applicability-based scope. Upstream still recommends upgrading even without similar functions; 16.4.1 is the smallest patched Next release.
- Reviewed source: `main` at `479fc798a9287099bfe6b0fef50f504cfbc294e4`, plus the existing manifest/lockfile edits. Aikido issue 52751721's advisory ID was supplied by the owner; its scan commit remains unavailable.
- Next.js and eslint-config-next before/after: **16.3.8 -> 16.3.8** in manifests, lockfile and installed packages. Root React remains 19.3.0; Next's server-dom implementation is bundled separately.
- Preserved existing Stagehand/Playwright/transitive edits byte-for-byte: `package.json` SHA-256 `4779bb289d308980b3c03d0590c1aa8a82a8535f71cb2e9aae1b1a81348a072f`; `bun.lock` SHA-256 `4c91c14e2e0c0d3cac5b3ffe71232e2386452383bd715bcea6772340d01de4f2`.
- Only this task's `SECURITY.md` and `tasks/todo.md` edits remain for handoff. No branch, commit, push, PR, publication, deployment, credential/security-setting change, or advisory exception was made. Repository policy prohibits commits on main; the owner prohibited creating a branch.

## Local verification

Runtime: Node **22.22.3**. Installed global Bun was 1.4.2; checks below used the repository's **1.3.14** through `bunx --package=bun@1.3.14 bun`. Run from this checkout. Commands are shown exactly as invoked.

| Command | Result |
| --- | --- |
| `bunx --package=bun@1.3.14 bun install --frozen-lockfile` | PASS: 733 installs checked, no changes |
| `bunx --package=bun@1.3.14 bun lint` | PASS, no warnings |
| `bunx --package=bun@1.3.14 bun typecheck` | PASS |
| `bunx --package=bun@1.3.14 bun run test -- --coverage` | PASS: 3,515 tests passed, 1 existing skipped; 271 files passed, 1 skipped; statements 89.93%, branches 84.02%, functions 90.07%, lines 91.05% |
| `bunx --package=bun@1.3.14 bun audit --prod --audit-level=high` | PASS: no vulnerabilities reported by this audit database; does not prove Aikido resolution |
| `bunx --package=bun@1.3.14 bun audit --audit-level=high` | FAIL, exit 1: existing dev-only braces GHSA-vfj7-8cjw-p6xm; no Next advisory returned; existing acceptance policy was not changed |
| `bunx --package=bun@1.3.14 bun run quality:shape` | PASS within existing ratchet limits |
| `bunx --package=bun@1.3.14 bun run license:check` | PASS: 723 installed package versions approved |
| `NEXT_DISABLE_SWC_BINARY=1 NEXT_CACHE_DIR="$PWD/.next-cache" bunx --package=bun@1.3.14 bun run build` | PASS: Next 16.3.8; nine static pages generated; 21 executable script blocks and one style block externalized; generated export worker stamped 13.9.6 (tracked app version remains 13.9.5) |
| `bunx --package=bun@1.3.14 bun run quality:bundle` | PASS |
| `bunx --package=bun@1.3.14 bun run test:csp` | PASS: Chromium boot under production CSP, two externalized assets loaded |
| `bunx --package=bun@1.3.14 bun run test:pwa` | FAIL, exit 1: Chromium lifecycle passed, Firefox failed before app startup with `Could not find profile folder`; this sequential command did not reach WebKit |
| `bunx --package=bun@1.3.14 bun run test:pwa -- webkit` | PASS: WebKit lifecycle |
| `bunx --package=bun@1.3.14 bun run test:e2e:export -- --workers=2` | FAIL, exit 1: 354 tests attempted; 227 passed, 126 failed, 1 existing skipped, zero retries/flakes |
| `git diff --check` | PASS |

Toolchain setup attempt `npx --yes --package=bun@1.3.14 -- bun --version` failed with npm `EOVERRIDE` for the repository's nanoid override. Using Bun's own pinned launcher succeeded without changing manifests or lockfile. Two isolated Firefox persistent-context launches reproduced the profile error using newly created, verified-existing directories in the OS temporary directory and `.next-cache`; both directories were cleaned up.

Loading Next's production-build config returned `output=export`, `cacheComponents=false`, `experimental.useCache=false`; `.next/required-server-files.json` from the actual build contains the same values. Source searches found no cache directives or `next/cache` imports. All generated route entries are pages, with no request-time API handlers. No exploit PoC or production request was attempted. No regression test was added for this documentation-only disposition; existing build, unit and browser checks exercised unchanged behavior.

## Browser failures and baseline comparison

The HTML report at `playwright-report/export/index.html` records:

- Chromium: **114 passed, 4 failed**, all four in feedback.spec.ts. Each failure contains localhost:8090 feedback requests blocked by `connect-src`, matching the inspected main CI baseline at https://github.com/vscarpenter/gsd-task-manager/actions/runs/39721986279.
- WebKit: **113 passed, 4 failed, 1 skipped**. The four failures have the same feedback/CSP fingerprint. The two auth-token flakes seen in that CI run did not recur locally.
- Firefox: **118 failed before app startup**. Every failure has the browser profile-launch fingerprint; these are additional local environment failures, not the known feedback baseline. macOS is 27.0.1; the symptom matches upstream https://github.com/microsoft/playwright/issues/42768 and https://bugzilla.mozilla.org/show_bug.cgi?id=2062988, but this run did not establish the OS-level root cause.
- Parsed every unexpected result in the generated report: 118 Firefox launch errors and eight feedback/CSP errors; **zero unmatched failures**. No CSP relaxation, skips, disabled checks or test suppressions were introduced.

## Remaining handoff

- The reviewed vulnerability has no reachable path under current supported configuration; the installed package version is still in the advisory range. Reassess if Cache Components, cache directives, custom handlers or server hosting are introduced. A package-only re-scan can continue to flag 16.3.8.
- Browser release validation is not green: resolve the feedback harness/CSP-origin mismatch without weakening the policy, and restore Firefox execution through a separately authorized environment/tooling fix or supported CI runner. The all-dependency braces advisory also remains.
- Production infrastructure and deployed source were not inspected. No deployment is required for this documentation-only change, and none is authorized. Any future patched dependency release requires its own review/release/deployment handoff.
- Give the applicability evidence to the Aikido owner for review and a scan of the exact intended commit. This task did not close, suppress or confirm resolution of the Aikido issue.

# Session state, 2026-10-21: bun audit advisories (`chore/deps-audit-2026-10-21`, PR #613)

## Resuming From Here

`bun audit` reported 10 advisories (3 high, 7 moderate) in four packages. PR #612, opened
that morning, already moved the MCP SDK to 1.32.1. This branch stacks on #612 and clears
the rest, so merging #613 covers #612.

- [x] Vitest: root 5.0.2 to 5.0.5, MCP 4.1.11 to 4.1.12 (`7108dcb`). The hardening guard
      now pins the root runner too. Coverage totals and the 281-file key set match 5.0.2.
- [x] Hono: the exact override moves from 4.13.7 to 4.13.13 (`5eca4c4`).
- [x] Verified in a clean worktree on bun 1.3.14 and Node 22.19: every CI job's command,
      the CI audit checker, `next build`, and a stdio probe of the built MCP server.
- [ ] CI on PR #613, then Vinny merges it and closes #612.
- [x] Release `gsd-mcp-server` 1.3.1 (published 2026-10-23 from `mcp-v1.3.1`). The published 1.3.0 pins SDK 1.31.0 exactly, so npm
      users keep the vulnerable SDK until then.

Left alone on purpose: `braces` 3.0.3 has no patched release and stays accepted until
2027-01-05. The e2e jobs have been red on main since #609 (2026-10-17). Vinny's uncommitted
stagehand 4.2.1 and playwright 1.64.1 bump in the main checkout was not touched.

# Session state, 2026-10-17: full e2e suite on the production export in CI (`ci/e2e-on-export`)

## Resuming From Here

CI wall time was 9 to 13 minutes, set by three e2e legs that ran 118 tests at 1 worker on
`next dev --webpack` and then reran 29 of them on the export. Vinny chose to run every spec
on the export with 2 workers and drop the dev-server pass from CI. Spec: the 2026-10-17
section at the end of `tasks/spec.md`.

- [x] Red, then green, one cycle each: AC1 (no `testMatch` in `playwright.export.config.ts`,
      `tests/e2e/export-journeys.ts` deleted), AC2 (`workers: process.env.CI ? 2`), AC3 (no
      `bun run test:e2e --` in `ci.yml`). AC6 guards the required job names. All 8 workflow
      guard files pass (75 tests).
- [x] AC7: the first full run on the export found three harness problems, none in the app.
      The export server sent `__next.*.txt` RSC payloads as `application/octet-stream`, so
      every client navigation became a full page load (fixed: `.txt` is `text/plain`, as on
      S3). `production-hybrid.spec.ts` pressed Alt+N before `/dashboard` committed (fixed: a
      URL wait). WebKit reports a prefetch that a test's `page.goto` cancels as an uncaught
      error (fixed: a narrow fixture fingerprint, matched on the stack's first line). Details
      in the spec's same-day amendment.
- [x] Verified: both fixed specs 225 of 225 with no retries; the full suite passes in
      Chromium (118, 42 s), Firefox (117 + 1 skip, 53 s), and WebKit (117 + 1 skip, 55 s)
      with no flakes, locally with 2 workers. Gates: 3,511 unit tests with coverage,
      typecheck, lint, knip, and code shape 126 all clean. `CLAUDE.md:89` updated.
- [ ] Push and open the PR (needs Vinny's go-ahead), then check AC8 against the CI baseline:
      no e2e leg over 6 minutes, and wall time under 9 minutes.

Open for Vinny: the WebKit fingerprint relaxes the shared fixture narrowly. The default
taken is to keep it (it matches the Firefox aborted-font precedent).

Not in this branch: Vinny's uncommitted `package.json` and `bun.lock` (Playwright 1.64.1 and
Stagehand 4.2.1 bumps) ride along unstaged. No version bump; releases are separate PRs.


## Resuming From Here

Archiving deletes each task's server copy. `useAutoArchive` ran `archiveOldTasks` on mount and
hourly from local Dexie even with sync on, so a page load before the first pull, or a tab that
sat in the background, could archive a task another device had reopened, and the queued delete
removed it everywhere. B-46 in the GSD Project backlog (web half; Android still open).

- [x] Red: `onPulled` cases in `tests/sync/sync-coordinator.test.ts` (fires after `success` and
      `partial`, not after `error` or `cancelled`, unsubscribes, a failing listener is isolated)
      and a "with sync on" block in `tests/data/use-auto-archive.test.ts`. Against the old hook,
      four failed: it archived on mount, never listened for pulls, and never unsubscribed.
- [x] Green: `SyncCoordinator.onPulled` notifies after a completed pull. The hook purges trash on
      mount and hourly as before; it archives on mount and hourly only with sync off (an
      unreadable sync state counts as on). With sync on it archives after a pull, at most once
      an hour, and a disabled setting doesn't use up the hour.
- [x] Test fix: two older interval tests restored their `setInterval`/`clearInterval` spies after
      `useRealTimers()`, which put the fake timer back on `global`. Every later `waitFor` in the
      file then checked once and timed out. Restoring the spy first fixed it.
- [x] `pb-sync-reviewer`: nothing blocking. Mutation-checked the four tests added after its pass.
- [x] Codex P1 on PR #603 (also B-47): a completed pull doesn't prove local matches server. The
      `>=` cursor minus 30s can miss a record another device pushes later with an older stamp,
      and an edit can land between the pull and the archive. The push delete guard now also
      skips an archive's delete when the remote is newer than the archived payload's
      `updatedAt` (`isStaleDelete` in `lib/sync/pb-push.ts`). Manual deletes carry no payload
      and are unchanged. Red first in `tests/data/sync/pb-push.test.ts`.

Local gates: 3,480 passed, 1 skipped (sqlite3 installed so `tests/docker-migrations.test.ts`
ran). Typecheck, lint, knip, and shape clean.

Follow-ups, not in this PR:
- B-48: `fullSync` can report `success` when push is authenticated but pull isn't, and records
  that fail mapping are only logged. Codex raised it as a P1; the delete guard above now keeps
  either from deleting a newer task, so what's left is status accuracy. Waiting on the owner.
- Signed-in users with auto-sync off now archive only after a manual Sync. Safe, but a settings
  hint might help. "Archive now" in Settings still calls `archiveOldTasks` directly.

# Session state, 2026-10-12 (late): editing turned off a default reminder (`fix/editor-keeps-default-reminder`)

## Resuming From Here

A task with reminders on but no `notifyBefore` of its own follows the default from Settings;
the capture bar creates every task that way. The editor showed its Reminder field as Off, and
any save sent `notificationEnabled: false`, so editing a title quietly turned the reminder off.
B-41 in the GSD Project backlog, found by `pb-sync-reviewer` during B-02; reproduced in the
running app before the fix.

- [x] Red: four cases in `tests/ui/edit-drawer-reminder.test.tsx`: show the built-in default,
      show the default chosen in Settings, keep a default reminder on through an untouched save,
      and keep a disabled reminder's stored offset through an untouched save. All four failed.
- [x] Green: the Reminder field now tracks the user's pick separately and stays untouched until
      clicked. Untouched, it shows what the checker will fire (`notifyBefore ?? defaultReminder`)
      and saves the stored pair back as is. This matches the iOS editor. The default comes from
      the new read-only `useDefaultReminder` hook. Create mode is unchanged (starts at Off).
- [x] Live check in Chromium (America/Chicago), title-only edit then save: on `main` the field
      read Off and the save stored `notificationEnabled: false`; on the branch it read 15m and
      the reminder stayed on, still following the default.

Local gates: 3,457 passed, 1 skipped; `tests/docker-migrations.test.ts` couldn't run without the
sqlite3 CLI. Typecheck, lint, knip, and shape clean (the first try grew `useEditDraftState` from
53 to 55 lines; moving the reminder wiring into `useDetailDraftFields` brought it to 52). Not pushed.

Still open from B-41: if PocketBase stores a null `notify_before` as 0, other clients read a
default-following task as "at time of event". Needs a check against a real server.

# Session state, 2026-10-12 (evening): cleared editor fields didn't save (`fix/editor-clears-fields`)

## Resuming From Here

Choosing None for the due date or emptying Estimate in the edit drawer saved nothing: the
editor sends the key as `undefined`, and `mergeTaskUpdates` used `??`, which kept the old value.
B-02 in the GSD Project backlog; reproduced in the running app before the fix.

- [x] Red: `tests/data/tasks/update-clear-fields.test.ts` on the real fake-indexeddb, using the
      exact draft shape the editor submits. Four failed, each keeping the old value; the guard
      test (absent keys keep their values) passed.
- [x] Green: `dueDate`, `notifyBefore`, and `estimatedMinutes` now merge by key presence, so a
      present `undefined` clears and an absent key keeps. `updateTask` has one app caller (the
      editor), so no other path changes.
- [x] Review by `pb-sync-reviewer`: nothing blocking. Took two of its four notes: a cleared due
      date now also drops the old snooze and sent flag (it already did for a changed date), and
      the sync test asserts an `update` was queued and maps to `due_date: ''`.
- [x] Live check in Chromium (America/Chicago): on `main` the date and the 45-minute estimate
      survived None and an empty field; on the branch both cleared and the reminder stayed.

Local gates: 3,453 passed, 1 skipped; `tests/docker-migrations.test.ts` couldn't run without the
sqlite3 CLI. Typecheck, lint, shape (30 and 92, unchanged), and knip clean. Not pushed.

Found along the way, not fixed here:
- A task with reminders on but no stored `notifyBefore` (the capture bar's default) shows Off
  in the editor, and any save turns its reminder off (`use-edit-draft-state.ts:118-121, 232`).
- A cleared estimate may reach other devices as `estimated_minutes: 0` if PocketBase stores
  null numbers as 0. The schema already reads 0 as no estimate, so nothing visible changes.

# Session state, 2026-10-12: the editor moved untouched due dates (`fix/editor-keeps-due-date`)

## Resuming From Here

The edit drawer turned an existing due date back into a preset on every save. A date 1–7 days out
became this Friday, one 8–14 days out became next Monday (sometimes earlier than the real date), and
any time of day dropped to local midnight. "Today" came from the UTC date. Found in the 2026-10-12
cross-platform parity audit (B-01 in the GSD Project backlog) and reproduced in the running app.

- [x] Red: `tests/ui/edit-drawer-due-date.test.tsx`, nine cases built in local time. Six failed in
      UTC and seven in America/Chicago, each for the predicted reason.
- [x] Green: `classifyExistingDate` matches a preset only on that preset's own day, and a pick on
      the stored date's day returns the stored ISO untouched. New `localDayOf` in
      `lib/due-date-presets.ts`.
- [x] Live check in Chromium (America/Chicago), title-only edit then save: on `main` all three
      seeded dates moved; on the branch all three kept their date and time. No page errors.

Local gates: 3,447 passed, 1 skipped; `tests/docker-migrations.test.ts` couldn't run without the
sqlite3 CLI. Typecheck, lint, shape (30 and 92, unchanged), and knip clean. Not pushed.

Still open:
- B-02: choosing None or emptying Estimate keeps the old value (`mergeTaskUpdates` uses `??`).
- "submits the custom-picked date" in `tests/ui/edit-drawer.test.tsx` fails east of UTC
  (Asia/Tokyo) because it compares `dueDate.slice(0, 10)`, the UTC day. It failed before this
  change too.

# Session state, 2026-10-09: review comments on PR #595 (`fix/review-do-first-soon`)

## Resuming From Here

Five open threads triaged against `ccf86a1`. Four were real and one was a false positive.
Fixed test-first in five local commits, not pushed:

- [x] `bdf9908` capture bar keeps text and a chosen quadrant typed during a pending save (Codex).
- [x] `63bc91a` matrix toggle returns the `handleToggle` promise, so the busy guard holds (Claude).
- [x] `2fac083` import Replace card names the settings rows the file carries (Codex).
- [x] `4663953` cursor docs say "clamp to now" in the sync rule and the trust-boundaries table (Claude).
- [x] `0768b95` reset dialog: false positive, pinned with a test. The dialog derives its first row
      from live active plus completed and never receives `storage.totalTasks` (Codex).
- [x] Pushed `ccf86a1..3d5d083`, replied in all five threads, and resolved them (Vinny approved).
- [x] CI green on `3d5d083` in all three browsers; Vinny merged PR #595 as `99718b4`.

The PR's CI was already red at `ccf86a1` (e2e and lint). Vinny approved fixing both here:
- [x] `d5a6a40` first-visit flag. Three causes: `public/theme-init.js` wrote the flag before its
      redirect; `FirstTimeRedirect` compared `"/about"` while the trailing-slash export reports
      `"/about/"`; a tap on Open App before hydration is a full load that the pre-bundle redirect
      bounced back. Fix is a per-tab `gsd-seen-about` session-storage marker shared by both.
      Redirect and about specs: 24 of 24 with `--repeat-each=4` in three browsers.
- [x] `f68da60` import dialog split (174 to 83 lines); `getTooltip` and `DrawerFooter` brought back
      under the limits so violation counts stay at the ledger's 30 and 92.
- [x] `3d5d083` shape baseline records 12 grown maxima; `code-shape-debt.json` is untouched because
      its policy says exceptions may only decrease.

Local gates on `3d5d083`: root 3,445 passed, 1 skipped; typecheck, lint, shape, and knip clean.

`bun.lock` carries an unrelated uncommitted change; left alone.

# Session state, 2026-10-08: modernization Phase 5, bundle E (one sync-status store)

Spec: `tasks/spec-phase5-restructure.md`, bundle E. Approved design: brief §3 Phase 5, exit
criterion 4. Five stacked branches cut in order from `main` @ `9b4f9fb`, each from the previous
tip, so the PRs merge in order and E5's tip is the integration tree.

- [x] E1 `refactor/sync-status-1-log-polls` (`3ecb3f6`, review fix `bdabb23`): every status poll
      runs through `guardPoll`, which logs a failed read under `SYNC_STATUS` and keeps the last
      value.
- [x] E2 `refactor/sync-status-2-drop-health-timer` (`4b14219`): the health monitor's own timer,
      whose report nobody read, is gone with `start`, `stop`, and `isActive`.
- [x] E3 `refactor/sync-status-3-store` (`1d0ce74`, review fix `637801a`):
      `lib/sync/sync-status-store.ts` behind `useSyncExternalStore`, started once by
      `SyncProvider`; the reducer split drops the provider's complexity exception (130 to 129).
- [x] E4 `refactor/sync-status-4-hooks` (`1b2dfe9`, review fix `cd26d79`): the store polls the
      pending count; both `useSyncStatus` hooks read the store and share `useRetryCountdown`;
      both hooks lose their length exception (129 to 127).
- [x] E5 `refactor/sync-status-5-health-merge` (`5dcbab4`, review fix `7feb2d0`): one health
      poll on the sync button's schedule; `useSyncHealth` turns each report into toasts with the
      same cooldown and id; the provider's own check goes (127 to 126).
- [ ] Push and PR E1 to E5 in order: waits for Vinny. Merge E1 first and work down.
- [ ] F. `MatrixSimplified` extractions, one per PR
- [ ] G. small burn-downs
- [ ] H. final ratchet and exit boxes

Each PR passed its gates (root suite, MCP, typecheck, lint, shape, scrubbed build with a clean
tree; E4 and E5 also 84 export journeys in three browsers and a look at the built app), had an
adversarial review with every finding fixed in a follow-up commit, and had a mutation probe that
reversed its change one line at a time (E2 2 of 2, E3 13 of 13, E4 12 of 12, E5 15 of 16 with one
equivalent mutant). On `7feb2d0`: root 3,412 passed, 1 skipped; shape 126 with ledger ceilings
30/4/0/92; knip clean; sync code down to 7 `setInterval` call sites from 12.

Named in the commits, inside the spec's wording: the header shows a finished sync within 500 ms
instead of up to 5 s; the health check also runs at the 5 min mark and no longer at 1 s; a
remounted sync button waits for the store's next check instead of running its own, and ignores
reports from before it mounted. The §7 "Synced" tooltip item stays unticked.

Open for Vinny: push and PRs; `enableSync` in `lib/sync/config/enable.ts` has no production
caller (dead-export follow-up); the three §7 items from the Phase 5 mapping stay unticked.
Playwright 1.64 browser builds were installed on 2026-10-08 with Vinny's OK.

Blockers: none. Full handoff: `../gsd-modernize/HANDOFF.md`.

# Session state, 2026-10-07: modernization Phase 5, restructure and burn down code shape

Spec: `tasks/spec-phase5-restructure.md`. Approved design: brief §3 Phase 5. Both entry boxes are
ticked, and the baseline is in `../gsd-modernize/analysis/gsd-taskmanager/BASELINE.md` (measured
code shape 133 at `d4baa2d`; the ledger's ceilings total 153). Branches are cut from `main` @
`d4baa2d`, one per bundle.

- [x] Baseline recorded, entry boxes ticked, and three new §7 items added unticked (CSP drift,
      the missing "Synced" tooltip, the off-by-one build version).
- [x] A. stamp the cache version into `out/sw.js`, `chore/stamp-sw-version-in-out` (`f34a5b7`,
      review fixes `ee58dae`). A local build now leaves the tree clean.
- [x] B. generate `public/sw-cache-logic.js`, `chore/generate-sw-cache-logic`, stacked on A
      (`6f6193c`, review fixes `5ff7651`). The deployed worker updates once.
- [x] C. one CSP source, `refactor/csp-single-source` (`576d2b7`, review fixes `7021d11`). The
      CloudFront JSON and Caddyfile are byte-identical, so no infra deploy fires.
- [x] D. dead code and knip, `chore/knip-dead-exports` (`429f6ab`, `13e0a15`, `25938e6`). Code
      shape 133 to 130. knip checks unused files and dependencies only (see below).
- [x] Push and PR A to D plus this spec: merged by Vinny on 2026-10-07 as #585 to #589.
- [x] E. one sync-status store, five PRs (built 2026-10-08; see the block above)
- [ ] F. `MatrixSimplified` extractions, one per PR
- [ ] G. small burn-downs
- [ ] H. final ratchet and exit boxes

Each bundle passed its own gates and an adversarial review, and every review finding was fixed.
All five branches merged together cleanly in a scratch clone: root 3,392 passed with coverage
89.4/83.3/89.7/90.6, MCP 348, typecheck, lint, shape (130), knip, a build that left the tree
clean, PWA in three browsers, CSP, and export journeys 84/84.

Open for Vinny, defaults taken: knip runs on files and dependencies only. Production mode also
reports 216 unused exports and 50 types, about 139 of them exports only tests call; that
cleanup, widening knip past production files, and moving the RULE-265 pins off `exportTasks` are
follow-ups. The three new §7 items stay unticked, so they keep today's behavior.

# Resuming From Here, 2026-10-07: modernization Phase 3 signed off

- [x] All four Phase 3 exit boxes in the brief are ticked with evidence. Each of the 15 fixes was
      reversed on `main` @ `a1d3444` with the tests kept, and every item had a test fail on the
      pre-fix code. Table: `../gsd-modernize/analysis/gsd-taskmanager/CONTRACT_MAP.md`.
- [x] `8d385ce` (a structured 429 or 5xx is transient) missed #579 because it was never pushed.
      It landed as #583 (`bb5c42a`). All 15 PR checks passed, and so did `main`'s runs.
- [ ] Next: record the code-shape counts in `BASELINE.md`, then start Phase 5. The ratchet
      expires 2026-12-31. Phase 4 waits on Vinny's §7 decisions.
- [ ] Cleanup, needs Vinny's OK: the four agent worktrees, the bundle and `worktree-agent-*`
      branches, `fix/phase-3-defects` (now fully merged), and the remote branch
      `fix/sync-structured-5xx-transient`.

Blockers: none. Full handoff: `../gsd-modernize/HANDOFF.md`.

# Resuming From Here, 2026-10-06: 13.8.0 release and gsd-mcp-server 1.3.0

- [x] Local sign-in on `dev.local:8080` timed out by design: since #569 the hosted bounce
      returns only to gsd.vinny.dev. Google sign-in verified on production.
- [x] Web 13.8.0: PR #581, tag `v13.8.0`. The release run failed its audit on
      GHSA-6qxp-vccf-f47h, so Vinny deployed locally. Prod `sw.js` reads 13.8.1 and serves
      13.8.0 code, but that build has no attestation.
- [x] MCP SDK 1.30.1 to 1.31.0 and gsd-mcp-server 1.3.0: PR #582 (`a1d3444`), tag
      `mcp-v1.3.0`, run 37531982567. On npm since 21:21 UTC with provenance; `latest` is 1.3.0.
- [ ] Optional: cut the next web tag so production returns to a gated, attested build.
      `v13.8.0` can't re-run green because its commit still pins SDK 1.30.1.
- [ ] Later: SDK 1.32.x as its own change (it accepts `tools/call` without arguments).
- [ ] The `braces` audit exception expires 2027-01-05.

Blockers: none. Assumption: 1.3.0 (not 1.2.9) because `list_devices` left the tool surface.

# Session state, 2026-10-06: modernization Phase 3, fix the ticked defects

Spec: `tasks/spec-phase3-defects.md`. Approved design: brief §3 Phase 3, with
Vinny's §7 decisions of 2026-10-06 (production stays on the bare PocketBase
binary; extract-rules skipped; 11 revisions accepted; 15 items to fix, 4 kept;
`list_devices` removed). Branches are cut from `main` @ `53418f1`, one per bundle.

- [x] Recorded the §7 decisions in the brief; unticked the four Phase 3 exit boxes Vinny
      ticked early (his request); ticked SEC-002's Phase 2 exit box under the accepted revision.
- [x] A. completion metrics, `fix/completion-date-metrics` (Claude)
- [x] B. reminders, `fix/app-level-reminders` (Claude)
- [x] C. MCP correctness and `list_devices` removal, `fix/mcp-write-correctness` (worker)
- [x] D. sync, RULE-194 and RULE-192, `fix/sync-realtime-and-deletion` (Claude)
- [x] E. agent skills, OpenAPI, About snippet, `fix/agent-facing-docs` (worker)
- [x] F. self-host fresh migrations, `fix/self-host-fresh-migrations` (worker)
- [x] G. export message and trash cutoff, `fix/export-and-trash-hardening` (worker)
- [x] All 19 bundle commits stacked on `fix/phase-3-defects` (no conflicts), plus 6 review
      follow-ups. Reviews: a11y clean; pb-sync 0 blocking; adversarial A+B, C+E, F+G found one
      real bug (an unparseable `completed_at` crashed the dashboard) and three tests that passed on
      the old code; all fixed and re-probed against the pre-fix source.
- [x] Final verification on `fix/phase-3-defects`: root 3,435, MCP `test:coverage` 348, typecheck,
      lint, shape, scrubbed build, `quality:bundle`, export journeys 28/28, PocketBase system 6/6.
      Headless check on the built app: dashboard counts and streak, About snippet, and a reminder
      fired and marked on `/dashboard` in full headless Chrome.
- [x] `CONTRACT_MAP.md` rows and a Phase 3 section; `RULE_REVIEWS.json` notes, `.md` regenerated.
- [x] Push and PR: #579 merged 2026-10-06 as `bbdbd88`. The four exit boxes were ticked on
      2026-10-07, after #583 landed the missing commit (see the block above).

Watch on first CI run: `tests/docker-migrations.test.ts` now requires the sqlite3 CLI (it ships on
`ubuntu-24.04`). `/auth/callback` sits 4.4 KB over its recorded first-load size, inside the
5,120-byte allowance, because the app-level timers added about 3.6 KB to every route.

Follow-ups, not this phase: the MCP delete still reads then deletes with no re-read (pre-existing);
update and bulk preflights still compare raw `client_updated_at`, so a blank-stamp record edited by
a non-stamping writer slips through (Phase 4); `lib/archive.ts` and the v15 migration still compare
ISO strings; `navigator.serviceWorker.ready` can hang the checker with no service worker; the
pocketbase-system test still orphans `next dev`; the agent worktrees under `.claude/worktrees/` and
the eight bundle and `worktree-agent-*` branches can go once the PR merges.

Open for Vinny, not blocking: Phase 1's service-worker `Proposed revision:` line.

---

# Session state, 2026-10-05 (evening): modernization Phase 2, security findings

Spec: `tasks/spec-phase2-security.md`. Approved design: brief §3 Phase 2, with
the owner's §7 decisions of 2026-10-05 (sign out everywhere as an explicit
action only, no rotation on account switch; self-host image only; Claude edits
the ruleset).
Branches are cut from `main` @ `5df1fd7`, one per finding.

- [x] SEC-025: PocketBase 0.40.4 in the self-host image, branch `chore/pocketbase-0-40-4` @ `c490af0`.
      System tests 5/5 on 0.40.4 locally; all gates green. Not pushed.
- [x] SEC-002: "Sign out of all devices", branch `feat/sign-out-everywhere` @ `3dc77ff`.
      Owner's second answer: no automatic rotation on account switch; the cross-account error
      points to the action. Hook test, client test (8), UI tests (51), and a system test that
      fails without the route; browser check passed for the 404 and 204 outcomes.
      Deviation: the logout flow moved unchanged into `components/sync/use-logout.ts` so
      `useSyncAuthDialog` stays under its code-shape baseline (it shrank, 96 -> 95 violations).
      Review fixes taken: local-cleanup failure after a revoke, a 401 on an unexpired token,
      `saveNoValidate`, focus to Cancel and back to the trigger, `role="alert"` errors.
- [x] SEC-011: task logs carry ids only; error-logger masks through logger, branch `fix/redact-task-content-logs` @ `5395078`
- [x] SEC-027: `**/.env`, `**/.env.*`, and a root-only `.*` in `.dockerignore`, branch `chore/dockerignore-nested-env` @ `f4b98ce`
- [x] SEC-028: `next` and `eslint-config-next` to 16.3.8, branch `chore/next-16-3-8` @ `e1cf427` (scrubbed build,
      bundle budget, 28/28 export journeys)
- [x] SEC-030: audit before every deploy and publish, branch `ci/audit-before-deploy` @ `2efecfd`; `audit` added to
      `main-protection` required checks via gh api (owner approved)
- [x] Verified each branch and all six merged: root 3,384, MCP 331, typecheck, lint, shape; PocketBase system
      tests 6/6 on 0.40.4 with the revoke hook.
- [x] Pushed all six branches 2026-10-06; the owner asked for one PR, so the six commits are stacked on
      `fix/phase-2-security-findings` (byte-identical to the verified merge).
- [x] PR #578 merged 2026-10-06 as `53418f1` (tree identical to the PR head). On `main`, the new
      "Security audit / audit" job ran inside publish-docker before `publish`, so SEC-030 works.
- [x] All 14 checks on `main` `53418f1` passed. Brief: five of six Phase 2 exit boxes ticked with evidence;
      SEC-002 left unticked with a note, pending the owner's acceptance of its Proposed revision.
- [x] Owner approved 2026-10-06: deleted the six single-finding branches (local and origin) and
      `origin/fix/phase-2-security-findings` after re-verifying each against `main`. Only `main` remains.
- [ ] Phase 3: owner ticks §7. Review delivered 2026-10-06: 15 to fix (4 low priority or optional),
      4 keep, 2 belong in Phase 4; seven proposed PR bundles, streaks first. With the owner's OK the
      brief's §7 now carries 10 Proposed revision lines, 4 notes, and a new Phase 4 item (an unset
      notify_before is stored as 0). Also still open: the extract-rules skip (recommend skip).

Follow-up found (not this phase): `pocketbase-system.test.ts` spawns `bun run dev:e2e` and
kills only the bun process, so `next dev` survives as an orphan and rewrites
`next-env.d.ts` and `tsconfig.json`. Kill the process group (`detached: true`, then
`process.kill(-pid)`). Locally, stop the orphan and `git restore` both files after each run.

---

# Session state, 2026-10-05: modernization Phase 1, pin the hand-kept copies

Spec: `tasks/spec-phase1-pin-copies.md`. Approved design:
`../gsd-modernize/analysis/gsd-taskmanager/MODERNIZATION_BRIEF.md` §3 Phase 1.
Non-trivial tier. Branches are cut from `main` @ `22b83ee`, one per unit. This
file and the spec stayed uncommitted during Phase 1, because the owner's done
criterion was that `git diff main --stat` shows only test and fixture files.
They ride with the next branch, `chore/source-map-js-audit`.

- [x] Pilot: field limits, branch `test/pin-field-limits` @ `e3e934e`. Probe 10/10.
- [x] PocketBase record shape, branch `test/pin-pb-record-shape` @ `457ee75`. Probe 14/14.
- [x] Completion metrics and streaks, branch `test/pin-completion-metrics` @ `e4c626b`. Probe 17/17.
- [x] Service-worker cache rules, branch `test/pin-sw-cache-rules` @ `80489c5`. The existing
      test caught 28/54 single-copy edits; with the new case table, 54/54.
- [x] P0 map: six rules had no pin for their main outcome (002, 003, 093, 191, 265, 272).
      Branch `test/pin-p0-contract` @ `36c5846`. Probe 16/16; existing pins 45/45.
- [x] Verified: both suites, typecheck, and lint green on each branch alone and on all five
      merged (root 3,357 tests, MCP 331). Diffs are test and fixture files only.
      Cross-platform fixtures match gsd-iosapp and gsd-android by SHA-256.
- [x] `CONTRACT_MAP.md` written; brief Phase 1 boxes ticked; one Proposed revision line.
- [x] Handoff: lessons appended to `tasks/lessons.md`.

## Resuming From Here

Done: Phase 1 is built and verified on five branches, one commit each, cut from
`main` @ `22b83ee`, pushed 2026-10-05 as PRs #572 (pilot, `test/pin-field-limits`),
#573 (record shape), #574 (metrics), #575 (service worker), and #576 (P0 pins).
`CONTRACT_MAP.md` and the brief ticks live in
`../gsd-modernize/analysis/gsd-taskmanager/`. The owner deleted the `GH_API`
token; GitHub's `/user` returned 401 for it, and both brief boxes are ticked.

All five merged 2026-10-05, pilot first (#572 = `50a6f0d`, then up to `e4d44c7`).
Local branches cleaned up. Merged `main` passes both suites (root 3,357, MCP 331),
typecheck, and lint.

Audit fix: `main` went red on the Security Audit workflow (GHSA-68fv-2mgg-jv7q,
`source-map-js` below 1.2.2). Branch `chore/source-map-js-audit` adds an
`overrides` floor of `>=1.2.2`, the guard-test pin, and the lockfile bump, made
with bun 1.3.14. The audit checker and the production audit pass locally.

Next: push the chore branch and open its PR once the owner says so. Then Phase 2
(its entry criteria are met: Phase 1 merged, `GH_API` revoked), which first needs
the owner's SEC-002 choice of per-device or all-device sign-out.

Blocked: nothing. The shell still exports the dead `GH_API` value from somewhere
outside the common profile files; the owner may want to remove it.

Assumptions: this file, the spec, and the lessons addition stay uncommitted, so
every branch diff stays test-only. Commit them on a docs branch if wanted.

Pilot findings for the brief (reported to the owner, not edited into §7):
1. MCP writes `notify_before` 0 where the web writes null, so an MCP edit moves a
   web task's reminder to its due time. Pinned in `pb-record-shape.json`.
2. More hand-kept copies: the estimate limit (1 to 10080) as literals in
   `lib/schema.ts` and two MCP files; the 32-character key check in five places;
   the export messages in `settings-body.tsx` and `backup-download.ts`.
3. The SW pair has no MCP side, hence the Proposed revision on exit criterion 2.
4. RULE-270's card contradicts the code on unparseable remote timestamps.

---

# Session state, 2026-09-30: dependency update repair

Branch `chore/deps-update-2026-09-30`, cut from `main` @ `a0c5b48`, carrying the
owner's uncommitted update. Standard tier: the red guard tests are the failing
tests, and the fixes are pins, two workflow files, and one regex.

Diagnosis: `main` was red before the update. PR #565 added `claude.yml` and
`claude-code-review.yml` without top-level `permissions` or explicit
`persist-credentials` (fails `pipeline-workflows.test.ts`, which reds `test` and
`SonarCloud`), and `undici@7.29.0` picked up two high advisories (reds `audit`).
The update then tripped five more guard tests.

- [x] Workflows rebuilt as HEAD plus the new action pins. A YAML formatter had
      rewritten `[a, b]` as `[ a, b ]`, which broke two text guards. All 13 new
      action SHAs match their tags. `SETUP_NODE_22` in `build-config.test.ts`
      now expects `# v7`.
- [x] Claude workflows: top-level `permissions: contents: read` and
      `persist-credentials: false`. claude-code-action replaces the checkout
      credential with its own token (`replaceCheckoutCredentials` in its
      `git-config.ts`), so it does not need the stored one.
- [x] Overrides: `packageManager` held at bun 1.3.14. `undici` 7.29.1,
      `fast-uri` 4.1.5, `ip-address` 10.7.2. Guard pins updated in the same
      commit. `bun audit` went from 16 advisories (2 high) to none.
- [x] Verified in a clean worktree on bun 1.3.14 and Node 22 with
      `bun install --frozen-lockfile`: 3,177 tests passed, 1 skipped; coverage
      89/83/89/90; typecheck, lint, shape, license, audit, build, bundle budget,
      CSP smoke, MCP coverage (308 passed), and 28 of 28 export journeys on
      Chromium.

## Resuming From Here

Done: pushed and opened as PR #568. The version trio is at 13.6.1
(`5cec9af`), bumped at the owner's request.

Next: merge #568 once its checks pass. It turns `main` green again, so it
should merge before other work.

Open decisions, each with the default this branch took:

1. Bun runtime. The update set `packageManager` to 1.4.2; this branch holds
   1.3.14 to match the ten CI setup pins and the guard test. Moving to 1.4.2 is
   its own branch: bump the ten `bun-version` pins, `packageManager`, and
   `security-hardening-scripts.test.ts:374-378` together.
2. Action majors. `deploy-production-release.yml` and `publish-docker.yml` run
   only on a release or a push to `main`. Watch their first run after merge.

Assumptions: the formatter's flow-sequence spacing (`[ main ]`) was unintended,
so the workflows keep the repo's `[main]` style. An editor that formats YAML on
save will reintroduce it and fail the same two guards.

Follow-up, own branch: `tests/data/service-worker-privacy.test.ts` "deletes
legacy capture entries" fails on Node 24.18 and 26.10 and passes on Node 22.
`engines.node` lists all three lines as supported.

---

# Session state, 2026-09-28: remove Sentry

Branch `claude/remove-sentry-nbj60e`, cut from `main` @ `aca6a90`. Non-trivial
tier by file count, run without a spec gate because the request ("remove
Sentry") is unambiguous and the owner was not in the loop.

- [x] Red: `security-hardening-scripts` asserts both SDKs are gone;
      `security-headers-policy` asserts `connect-src` has no Sentry origin.
- [x] Green: deleted `lib/sentry.ts`, `lib/sentry-safe-keys.ts`,
      `components/sentry-init.tsx`, `packages/mcp-server/src/utils/sentry.ts`
      and their tests; stripped forwarding from both loggers, `error-logger`,
      `global-error`, and the MCP entry point; removed the CSP origin from
      `app/layout.tsx`, the CloudFront policy, and `SECURITY.md`.
- [x] Docs: ADR 0017, trust-boundary row, architecture table, MCP README and
      Unreleased changelog entry, `.env.example`.
- [x] Version trio bumped to 13.6.0 (the export changes). MCP version left for
      the release flow.

## Resuming From Here

Next: open the PR. Follow-ups, each on its own branch: regenerate
`docs/diagrams/architecture.html` without the Sentry node (needs the
diagram-design geometry checker), and refresh `scripts/bundle-budget.json`
after a build now that the browser SDK is out of first-load JS.

---

# Session state, 2026-09-27: Vitest 5 migration

Branch `chore/vitest-5-migration`, cut from `main` @ `243950e`. Non-trivial tier;
the owner approved design decisions D1 to D5 in `tasks/spec-vitest-5-migration.md`.

- [x] Discovery: Vitest 5 fails 57 tests (jsdom's getter-only `navigator`) and drops
      `lib/sync/sync-provider.tsx` from coverage (exact glob matching). CI's runner
      ships Node 22.23.2, above Vitest 5's 22.12 floor.
- [x] Red confirmed, then 16 `navigator` writes moved to `vi.stubGlobal` with
      `vi.unstubAllGlobals()` in `afterEach`. Added `lib/**/*.tsx` to coverage.
- [x] Verified: 3,193 passed under Node 22 (same as Vitest 4), identical 269-file
      coverage set, typecheck, lint, shape, build, license, audit, and the MCP suite
      on its own Vitest 4.1.11.
- [x] Review follow-up (Codex, PR thread): `engines.node` set to jsdom's
      `^22.22.2 || ^24.15.0 || >=26.0.0`, README lists Node, and the three Vitest CI
      jobs pin Node 22. CI then caught MCP `test:coverage` borrowing the root's v5
      coverage provider; MCP now declares its own `@vitest/coverage-v8@4.1.11`.
- [x] PR #564 merged as `aca6a90`. Local branch deleted after an empty diff against
      `main`. No version bump: nothing here reaches `out/`.

## Resuming From Here

Up next, saved by the owner for the next session. One branch each, in any order.

1. **Move `packages/mcp-server` to Vitest 5.** Bump `vitest`, `@vitest/ui`, and
   `@vitest/coverage-v8` together (all 4.1.11 in `packages/mcp-server/package.json`).
   Update the pins in `tests/data/security-hardening-scripts.test.ts:358-359` in
   the same commit; `build-config.test.ts` already requires runner and provider to
   match. Before bumping, capture MCP's `coverage-summary.json` keys, then diff them
   after, because Vitest 5 matches coverage globs exactly. Also check the
   `clearMocks: true` default, hoisted `vi.mock` enforcement, and `test:ui`, which
   now needs the token URL Vitest prints. Verify with
   `bun run --cwd packages/mcp-server test:coverage`, the command CI and SonarCloud run.
2. **Clear the `__dirname` warning in `vitest.config.ts`.** Vite flags
   `path.resolve(__dirname, ".")` at `vitest.config.ts:66` as unsupported by
   `configLoader: 'native'`; use `import.meta.dirname`. Done means the warning is
   gone from `bun run test` output and the `@/` alias still resolves (the full suite
   passes). Leave `next.config.ts:17` alone: `build-config.test.ts` pins
   `turbopack: { root: __dirname }`, and that file is Next's, not Vite's.
3. **Retry jsdom 30.1.1 or newer.** Held at 30.0.1 because 30.1.1 leaves
   `color: var(--error-ink)` unresolved in computed styles, failing
   `tests/ui/global-error.test.tsx:71`. The component is correct in browsers. Check
   the newest jsdom first; if it still fails, choose between keeping the hold and
   changing how the test reads the color. A jsdom bump can change its
   `engines.node`, and `build-config.test.ts` requires the root `engines.node` to
   match it, so update `package.json` engines and the README floor
   (`documentation-currentness.test.ts`) in the same commit.

---

# Session state, 2026-09-26: `bun update --latest` repair

Branch `chore/deps-update-2026-09-26`, cut from `main` @ `7a7ddcf`. Standard
tier: `package.json`, `bun.lock`, the version trio, and three test files.

- [x] Root causes, each bisected in a clean worktree: `zod` 4.6.5 against
      stagehand's exact 4.4.3 pin (the build's type errors), `typescript` 7
      (typescript-eslint crashes), `vitest` 5 (`navigator` is getter-only, 57
      tests), and `jsdom` 30.1.1 (`var()` unresolved in computed `color`).
- [x] Held those four back and kept every other update.
- [x] Fixed the EditDrawer autofocus race in four tests. The new package mix
      exposed it.
- [x] Clean frozen install: typecheck, lint, shape, build, bundle budget, license,
      MCP tests, and the full suite with coverage under Node 22 all pass.

## Resuming From Here

Next: the owner runs a clean reinstall (`rm -rf node_modules && bun install`).
The local tree mixes 28 stale bun isolated-store symlinks into a hoisted layout,
so it loads two copies of React and Dexie. Then push and open the PR on approval.

Later, each on its own branch: migrate to vitest 5 (`vi.stubGlobal` for
`navigator`), revisit jsdom 30.1.1, and drop the zod pin once stagehand widens
its range. The `service-worker-privacy` failure is local to Node 26 and predates
this work.

---

# Session state, 2026-09-20: SyncProvider idle polling

Branch `fix/sync-provider-idle-polling` @ `fffaa29`, PR #558. Standard tier: one
source file, one new test file, no change to the `SyncState` shape.

- [x] Root cause confirmed in code: the 500 ms status poll had no enabled check
      (three IndexedDB reads per tick), and the reducer spread a new state object
      for every polled action, so each tick re-rendered every `useSync()` consumer.
- [x] Red tests, then the fix: poll only while `isEnabled || isSyncing ||
      pendingRequests > 0`, and `mergeIfChanged` in the reducer.
- [x] `pb-sync-reviewer` caught a lockout in my first version (sign-out during a
      running sync left `isSyncing` stuck on). Reproduced red, then fixed.
- [x] Measured on the production export: 65 `syncMetadata` reads per 10 idle
      seconds before, 5 after. Full suite, lint, typecheck, shape, bundle budget,
      and 21 sync e2e specs are green.

## Resuming From Here

Next: the owner merges #558, then sync `main` and delete the branch after the
verified check. Check every workflow on `main` after the merge.

Still open, out of scope here: the 2-second enabled check still polls, and an
enabled but idle provider still does three reads per tick. Both want an event from
the coordinator or a cross-tab signal. `lib/use-shell-command-handlers.ts:150`
still hardcodes `isSyncEnabled: false`.

No version bump: the owner's 13.5.0 bump is uncommitted in `package.json`.

---

# Session state, 2026-09-19: audit remediation (TST-1, SEC-1, E2E-1, PRF-1)

Four findings from the audit report below, one branch each. All four are
implemented, verified, and committed.

- [x] `TST-1`, PR #552, `fix/mcp-setup-require-crash`. Top-level `node:readline`
      import, a compiled-output smoke test, MCP 1.2.7 with a changelog entry.
- [x] `SEC-1`, PR #553, `docs/security-hosted-encryption-posture`. `SECURITY.md`
      separates the hosted service from the Docker image, ADR 0016 records the
      deferral, and a guard test pins the wording.
- [x] `E2E-1`, PR #554, `test/e2e-static-export` @ `cb9fc85`. Shared static export
      server, `playwright.export.config.ts`, 28 journeys, a CI step per browser
      leg. 84 of 84 pass on the built export. Spec appended to `tasks/spec.md`.
- [x] `PRF-1`, PR #555, `perf/bundle-budget-and-splits` @ `c5fe320`. CI byte
      budget, react-query scoped to two routes, confetti loaded on first use. `/`
      drops 11.6 KB of first-load gzip. Spec in `tasks/spec-bundle-budget.md`.

All four PRs were fully green in CI on 2026-09-19. Both new gates ran on the
Linux runners: the export journeys passed on Chromium, Firefox, and WebKit, and
the bundle budget held against the macOS baseline.

## Resuming From Here

Next, in order:

1. Done 2026-09-19: the owner merged #552, #553, #554, and #555. `main` is at
   `5a5885c`, and the four local branches are deleted after a verified check.
2. Done 2026-09-20: the owner merged PR #556. #554 had broken
   `Publish Docker Image` on `main` (`next build` in the image type-checks root
   TypeScript files, `.dockerignore` drops `tests/`, and
   `playwright.export.config.ts` imports from there). `main` @ `52c7bc3` is fully
   green, and the Docker publish passed there, which confirms the fix.
3. Done 2026-09-20: annotated tag `mcp-v1.2.7` on the #552 merge commit
   `46a6f5c`. The owner approved publish run 35510138936 (the `mcp-release`
   environment requires that approval in the GitHub UI), and it succeeded. npm
   serves 1.2.7 with SLSA provenance. Verified from real installs: 1.2.6
   `--setup` prints "Setup failed." with no prompt, and 1.2.7 shows the prompt
   and reaches the URL safety gate. Trap found on the way: `node -e` leaks a
   global `require`, so it hides this bug. Use `--input-type=module` or a `.mjs`
   entry, and run the known-bad version as a control.
4. Done 2026-09-20: the owner merged PR #557. `main` @ `7be37e3` is fully green
   (CI, Security Audit, SonarCloud, Publish Docker Image). The four install pins
   read 1.2.7. PR #552's "How to test" text now uses `node --input-type=module -e`.
   All six local branches from this work are deleted after a verified check.

This remediation is complete. What remains belongs to the owner:

- Done 2026-09-20: the owner deleted `tasks/implementation-notes.md`. Its content
  lives in `tasks/lessons.md`.
- The pinned `public/index.md` and the MCP server card reach `gsd.vinny.dev` with
  the next production deploy. npm and the GitHub README already show 1.2.7.
- The uncommitted 13.5.0 bump in `package.json` still needs `README.md:7` and
  `public/sw.js:3` to match before `documentation-currentness.test.ts` passes
  locally.

CI miss worth remembering: #554's first run failed `test`. A guard in
`tests/data/e2e-quality-gates.test.ts` pins the literal text of the e2e fixture's
font allowlist, and widening the allowlist broke the pin. Targeted tests passed
locally, and the full suite would have caught it. Fixed in `cb9fc85`.

Root suite on the PRF-1 branch: 3,175 passed, 2 failed. Both failures predate
this work: the uncommitted 13.5.0 bump against `README.md:7`, and the local-only
`service-worker-privacy` test.

Merge notes: the E2E-1 and PRF-1 branches both edit `ci.yml`, `package.json`, and
`CLAUDE.md`, in different places. `tasks/lessons.md` gets an end-of-file section
from E2E-1 and a mid-file addition from PRF-1, so neither should conflict.

Assumptions: the ADR 0016 rationale is reconstructed from project notes, so the
owner should read it before merging #553. `bun.lock` still records the MCP
workspace at 1.2.6, the same as after the 1.2.6 release commit.

Follow-ups found and left out of scope:

- `SyncProvider` polls the sync coordinator every 500 ms with an IndexedDB read,
  signed in or not (`lib/sync/sync-provider.tsx:254-261`).
- `lib/use-shell-command-handlers.ts:150` hardcodes `isSyncEnabled: false`, so the
  palette's sync commands never appear.
- The sync stack split: about 40 KB, four static import paths, one through the
  task write path. Its own PR with `pb-sync-reviewer` if wanted.
- Infra, outside this repo: the one EC2 instance these AWS credentials can see
  (`NewWebServer`, us-east-1) has an unencrypted EBS volume, and EBS encryption by
  default is off. Unconfirmed whether it serves `api.vinny.io` (52.22.29.139).

---

# Session state, 2026-09-19: codebase audit report

Branch: `main`, at `6a71a65`. Report only, no code changes. Left uncommitted at
the owner's request.

- [x] Phase 1: measured evidence, five read-only subagents, findings list approved.
- [x] Phase 2: rendered `docs/codebase-analysis-report.html` and the shipped copy
      at `public/docs/codebase-analysis-report.html`. The two files are identical.
- [x] Verified: tests that read the report pass, the build externalizes its inline
      assets, and it loads under the production CSP with no violations.

## Resuming From Here

The report scores the codebase 7 of 10 with 43 findings: 2 High, 22 Medium, and
19 Low. Both High findings are small fixes.

- `TST-1`: `gsd-mcp-server --setup` crashes. `packages/mcp-server/src/cli/index.ts:99`
  calls a bare `require` inside an ESM package. The bug is in tag `mcp-v1.2.6`.
- `SEC-1`: `SECURITY.md:79-82` says task content is encrypted at rest. Production
  runs the PocketBase CLI on EC2, so the Docker key guard never runs there.

Next: the report's 30-day list. Start with the two High findings, then `STD-1`
(both #549 and #550 merged with `lint` red through the `--admin` bypass).

Blockers: none. Four files are uncommitted on `main`: the two report copies, plus
the owner's own `package.json` bump to 13.5.0 and `bun.lock`. That bump fails
`documentation-currentness.test.ts` until `README.md:7` and `public/sw.js:3` match.

Assumption: `SEC-1` rates High on the owner's statement that production is not
Docker. It drops to Low if the EC2 host loads the encryption hooks with the key.

Nothing regenerates the shipped report on release (finding `DOC-3`).

---

# Session state, 2026-09-19: copy Cloud Sync auth token

Branch: `feat/copy-cloud-sync-token`. Standard tier; approved design and full
verification evidence in `tasks/spec-cloud-sync-auth-token.md`.

- [x] Spec and implementation plan recorded from the approved design.
- [x] Red: focused clipboard/auth lifecycle tests fail before implementation.
- [x] Green: add Settings row and update MCP setup/recovery guidance.
- [x] Verify unit/MCP tests, coverage, typecheck, lint, running browser and independent review.
- [x] Commit the verified implementation on the feature branch.

## Resuming From Here

Implementation complete locally. Copy auth token is under Settings → Cloud Sync,
with fresh-token checks, clipboard feedback and updated MCP instructions.
Chromium and WebKit checks pass with synthetic auth. Firefox could not launch
because its temporary profile was missing. Independent review found no issues.

Full suite: 3,162 passed, 1 skipped, 2 pre-existing failures (README release text,
service-worker capture cache). Existing pwa-register code-shape debt also fails.
All reproduced at unchanged HEAD; the token-copy tests, lint and typecheck pass.
MCP: 319 passed, 4 skipped, build and coverage pass. New UI component: 95.45%
statement coverage.

Follow-up: user authorized bump/commit/push/PR. App, README and tracked SW version
are 13.1.5; 28 focused release checks, lint, typecheck and production static build
pass. The README failure above is now resolved. Baseline service-worker privacy
and pwa-register shape failures remain. Publishing this branch does not deploy it.

---

# Session state, 2026-09-15 (proxy-addr advisory, AIKIDO-2026-101201)

Branch: `fix/proxy-addr-floor`, cut from `main` @ `49b543c`. Standard tier: three
files, no interface change.

Aikido flagged `proxy-addr` 2.0.7 (GHSA-jqcg-44mw-7w3h, CVE-2026-90711), reached
through the `@modelcontextprotocol/sdk` dependency on `express`. The MCP server
runs over stdio and never configures `trust proxy`, so nothing here is reachable.
The fix is lockfile hygiene so Aikido and the Security Audit workflow stay green.

The `public/sw.js` edit in the tree (13.1.1) is the build artifact of deploying
13.1.0 and stays unstaged. The pre-existing `bun update` churn in `bun.lock` was
set aside (copy in the session scratchpad) so this lock diff is proxy-addr only.
`bun update` regenerates that churn on demand.

## Plan

- [x] 1. Red: assert `overrides['proxy-addr'] === '>=2.0.8'` in
      `tests/data/security-hardening-scripts.test.ts`.
- [x] 2. Green: add the floor to root `package.json`, then `bun install`. The lock
      moves proxy-addr from 2.0.7 to 2.0.8 and nothing else.
- [x] 3. Gates: guard test, `bun install --frozen-lockfile`, `bun audit`,
      `bun run test`, `bun typecheck`, `bun lint`, `bun run build`.
- [ ] 4. Commit, push, PR, merge, fast-forward main, delete branch.

## Resuming From Here

- Done: steps 1 to 3. All gates green except the known local-only
  `service-worker-privacy` failure ("deletes legacy capture entries"), which fails
  identically against main's committed `sw.js` while CI on main @ `49b543c` is green.
- Next: push `fix/proxy-addr-floor`, open the PR, watch `gh pr checks`, merge with
  `gh pr merge --squash --admin`, fast-forward main, delete the branch.
- Note: `bun audit` and GitHub's advisory GraphQL had not ingested the CVE on
  2026-09-15; Aikido was first. The upstream HISTORY.md and the repo's
  `security-advisories` endpoint confirmed 2.0.8 as the patched release.
- Assumption: no version trio bump, matching PR #536 (a dependency-only fix that
  changes neither the shipped web bundle nor the MCP package).

# OSS Scanner enrollment (2026-10-09)

Tier: Standard (three new files under `.oss-scanner/`, no app or contract change).
Branch `chore/oss-scanner-enrollment` from `main` @ `37e33e5`, worked in the worktree
at `.claude/worktrees/oss-scanner`. These notes sit at the end of the file so they
can't collide with the modernization session state above.

- [x] `.oss-scanner/Dockerfile`: node:22-bookworm, sqlite3, both pinned PocketBase
      binaries under `/tmp`, Bun from `packageManager`, the frozen lockfile,
      Playwright's browsers, the static export, and the MCP server build. Vitest
      and the system tests run as non-fatal checks.
- [x] `.oss-scanner/Dockerfile.dockerignore`. The root `.dockerignore` drops
      `tests/` and `.git/` for the self-host image, so the scanner build uses its
      own ignore file.
- [x] `.oss-scanner/threat_model.md`.
- [x] Build-check with upstream's `check_build` steps against a clean clone. The
      first run failed twice: no `sqlite3`, and the upgrade test outside dev mode
      (see lessons.md). After both fixes the image builds in 5.8 minutes, Vitest
      passes 3412 tests, and the system tests pass 6 of 6.
- [x] Offline in the finished image with 2 CPUs and 8 GB: typecheck, lint, and
      knip pass; the MCP suite passes 354 of 354; Chromium e2e passes 117; the
      export journeys pass 28; the CSP smoke passes. Firefox and WebKit e2e were
      not run here; CI covers them.
- [x] `projects/gsd-taskmanager/project.yaml` passes upstream's `tools/validate.py`.

## Resuming From Here

- Done: committed on `chore/oss-scanner-enrollment`. Nothing is pushed.
- Next, in order, and all Vinny's call:
  1. Push the branch, open a PR here, and merge it. The scanner reads the
     Dockerfile from the default branch, so this lands first.
  2. Fork anthropics/oss-scanner, add `projects/gsd-taskmanager/project.yaml`
     with the contents below, run `tools/validate.py` and
     `tools/check gsd-taskmanager`, then open the PR. Vinny ticks the
     core-maintainer, terms, and contact boxes and signs the CLA.
- project.yaml:

      repo: https://github.com/vscarpenter/gsd-task-manager
      primary_contact: vscarpenter@gmail.com
      homepage: https://gsd.vinny.dev
      disabled: false
      dockerfile: .oss-scanner/Dockerfile
      threat_model: .oss-scanner/threat_model.md

- Assumptions: primary_contact uses the address already public in the commit
  history. `security.txt` lists only GitHub private advisories, and the scanner
  needs an email. The severity ratings in the threat model are defaults to tune.
  No version trio bump, since nothing in the web bundle or the MCP package changed.
- Finding, not fixed: the upgrade system test depends on PocketBase's dev mode
  (lessons.md). Passing `--dev` in the test would make it location-independent.

# Synced-field backfill (2026-10-27)

Tier: Standard on the web (bounded sync change, no new public surface), paired with
the iOS branch of the same name. Branch `fix/synced-field-backfill` from `d17cfb3`.
Decision: `docs/adr/0019-pull-contract-version-backfill.md`.

- [x] Failing tests: same-version merge during a backfill pull (`pb-pull.test.ts`),
      contract upgrade forces one full pull then stamps the version
      (`full-sync-real-writers.test.ts`).
- [x] `SYNC_CONFIG.PULL_CURSOR_VERSION` = 3; `resolvePullCursor` returns a plan;
      `pullRemoteChanges` takes `mergeSameVersion`; config writers use the constant.
- [x] Full vitest suite, typecheck, lint, code shape, knip.
- [ ] Build, bundle budget, commit. Push and PR wait for the owner.

## Resuming From Here

- Done: the fix, its tests, ADR 0019, the sync rule note, version 14.2.1.
- Next: owner's push and PR for both repos.
- Blockers: none locally. The preflight found a leftover `autostash` on main from
  2026-10-26 (package.json and bun.lock); it was left alone.
- Assumptions: bumping the contract now, so every web client does one full pull
  after this release, is preferable to shipping a dormant mechanism.

# Sprint 1, E-WEB-FIX lane (2026-10-31)

Tier: Standard per PR. Every PR branched from `origin/main`, TDD, one concern each.

- [x] WEB-15 #641: quiet hours seed 22:00 to 07:00 (seed only, stored windows untouched); off-list default reminder shown as stored, Android's label rule.
- [x] WEB-12 #644: merge import keeps a local Trash row.
- [x] WEB-48 #647: unauthenticated pull is an error; `skippedCount` stops the post-pull archive sweep for that pull.
- [x] WEB-ID #649: reconcile confirms the session with `auth-refresh` before deleting anything.
- [x] MCP-10 #651: `complete_task` spawns the next recurring instance with the web's rule.
- [x] MCP-11 #652: `delete_task` description says it skips the 30-day Trash on every client.
- [x] WEB-QH #653: timed reminders deferred by quiet hours now expire from the deferred fire time.
- [x] #658: test-only fix for the red `main` that #647 and #649 caused together.
- [x] Item 7 web repro: `sprint/findings/saved-at-exposure.md`, Web section. No fix.
- WEB-21 and WEB-25 moved to E-DUE; not started here.

## Resuming From Here

- Done: everything above, all merged.
- Next: nothing in this lane. Open follow-ups for the owner:
  - `update_task` with `completed: true` and `bulk_update_tasks` still don't spawn a recurring instance (MCP-10 covers `complete_task` only).
  - The `saved_at` exposure (item 7) is reproduced, not fixed. A fix has to tell "never read this field" from "read and empty"; reading the current row at push is not enough.
  - A permanently rejected session keeps erroring with backoff until D-2 (sign out vs "session expired") is decided.
  - A skipped record is not re-fetched, so the archive-sweep gate holds for one pull only (noted in `lib/sync/sync-coordinator.ts`).
- Blockers: none.
- Assumptions: web and MCP version bumps and the MCP publish stay with Vinny; two PRs that each pass CI can still break `main` together, so run the full suite after a merge that touches the same mocks.

# P1/P2 review remediation (2026-11-14)

Non-trivial; owner approved review items 1–14 in chat. Branch `fix/review-p1-p2`.
Contract and ordered plan: `tasks/spec-review-p1-p2-2026-11-14.md`.

- [x] A: import lifecycle, replace queue, remote validation, fresh execution state
- [x] B: atomic PocketBase mutations and web/MCP/system verification
- [x] C: deployment retention and cache metadata
- [x] D: palette, pending subtasks, timer controls, failed sync recovery
- [x] E: periodic reminder engine
- [x] F: bundle reductions and complete verification

## Resuming From Here

- Done: all 14 P1/P2 findings implemented and locally verified. App 4,973 tests; MCP
  544 tests; PocketBase seven system tests; production browser suite 540 passed,
  24 declared skips. Final affected browser suites: 25 passed, two skips.
  Build, unchanged budgets, CSP/PWA, types, lint, shape, knip and dependency checks pass.
- Backend: owner installed the hooks on api.vinny.io. Live creation, guarded
  update, three concurrent-update races and stale-delete rejection passed;
  the temporary task was deleted and confirmed absent.
- Next: review the PR and authorize web/MCP releases. No implementation work
  remains for the requested P1/P2 items.
- Resolution/evidence: `tasks/review-p1-p2-resolution-2026-11-14.md`.
- Assumptions: owner authorized branch push and PR creation. Web/MCP deployment
  remains a separate action. P3 focus restoration is not requested.

# PR #743 follow-up (2026-11-14)

Standard fixes within the approved remediation contract; no new public API.

- [x] Reproduce and fix equal-version queue snapshots losing the latest edit.
- [x] Reproduce and bound stalled worker activation while holding the reminder lock.
- [x] Keep reset available when Cache Storage marker writes fail.
- [x] Address Sonar findings; retain justified serial operations and browser capability skips.
- [x] Run affected regressions and required quality checks, then push fixes.
- [x] Monitor the final commit's CI and review results; address actionable findings.

Verification: real push/pull over fake IndexedDB and a stateful PocketBase fake;
notification/reset lock integration with a never-resolving worker-ready promise;
required app checks plus affected production browser tests.

## Resuming From Here

- Done: three validated review bugs fixed with red/green regressions; initial CI
  all green. App 4,983 tests, affected browser suites 25 passed/two capability
  skips, types, lint, shape, knip, production build and bundle checks pass.
- Next: push follow-up commits, resolve the fixed review threads, and monitor the
  resulting CI/review runs. Web/MCP release authorization remains separate.
- Blockers: none.

- CI at `08954231`: every job and the SonarCloud quality gate passed; all three
  code-review threads resolved. Final static follow-up uses `.at(-1)` and marks
  the other required serial import operation. Verify that final head after push.

# P3 capture-field focus (2026-11-14)

Standard fix: bounded capture interaction, no design or public API change. Owner
authorized the focus fix, commit, push and PR in chat. Isolated worktree keeps
pre-existing version/dependency edits in the main checkout untouched.

- [x] Reproduce focus remaining on Add after successful capture.
- [x] Restore focus after success only when focus still belongs to the submitting
  capture control; preserve other controls, open modals, failed saves and unmount.
- [x] Run unit regressions, required quality checks and real browser focus checks.
- [x] Prepare the verified `fix/capture-field-focus` change for commit, push and PR.

Scope update: owner asked to include the existing `package.json`/`bun.lock` edits
(version 14.9.0 and Hono 4.13.16) and add app release notes for the P1/P2 review
fixes, review follow-ups, and P3 capture focus. Those two edited files were copied
into this worktree without changing the main checkout.

## Resuming From Here

- Done: guarded post-save focus restoration, native Safari submitter support,
  14.9.0 version/README, the owner's dependency refresh, and complete user-facing
  release notes for the review fixes and P3. Pin tests reflect Hono 4.13.16 and
  remove the obsolete config-array/minimatch exception.
- Verified: 4,996 app tests, 544 MCP tests (seven gated system skips), 42 production
  browser tests across Chromium/Firefox/WebKit, focused Chromium dev checks,
  types, lint, unchanged shape/bundle checks, knip, license policy and audit.
- Next: review the PR. Merge and deployment remain owner actions.
- Blockers: none. Receipt: `tasks/capture-field-focus-2026-11-14.md`.

# PR #744 follow-up (2026-11-15)

PR #744 was already merged when monitoring began. All 13 checks passed; Codex
and Claude found no bugs, and there are no inline review threads. SonarCloud
reported one minor deprecation: React FormEvent in the capture focus helper.

- [x] Verify the replacement against the installed React type definitions.
- [x] Use SubmitEvent<HTMLFormElement> for the capture submit handler and helper;
  read the typed native submitter without a DOM-event cast.
- [x] Run existing regressions, required checks and real-browser capture checks.
- [x] Commit and open PR #745; all checks/reviews passed and the owner authorized
  its merge at bb67f72d748ad75a0231b12632c725cf9fa439aa.

Tier: trivial type correction; no new runtime behavior, dependency, version or
release-note change. Existing capture regressions cover the affected path.

Verification before publication: 4,996 app tests passed across 370 files; app/test
TypeScript, lint, existing shape and bundle checks, knip and production build
passed. The capture focus regression passed in Chromium, Firefox and WebKit on
the rebuilt artifact (three tests, no retries). Sonar's original finding is
`typescript:S1874`, issue `AaHdRzcx07pFJPuuXvwc`, on merged PR #744.

# Release 14.9.2 (2026-11-15)

Owner explicitly authorized release, production deployment and live verification.
Metadata-only preparation uses `chore/release-14-9-2` from main at bb67f72d.

- [x] Verify merged source and current production/release baseline. Live worker
  reports 14.9.1; package version is 14.9.0. Latest published tag is v14.8.8.
- [x] Align package/README at 14.9.2; add a maintenance note, preserving 14.9.0 history.
- [ ] Run release checks, create the version PR, wait for CI/reviews, and merge.
- [ ] Create immutable v14.9.2 tag and draft GitHub release; wait for the protected
  workflow to audit, build and attest its exact release artifact.
- [ ] Validate rollback tag, checksum and provenance, then record the owner's
  explicit deployment approval through the eligible production reviewer account.
- [ ] Wait for deployment, CloudFront invalidation and smoke verification.
- [ ] Verify live version, release notes, task flows, focus and offline behavior
  using fresh browser profiles; publish the GitHub release and save evidence.

Gate 2 remains enabled. The production environment names vscarpenter as reviewer
and permits self-review. Rollback target v14.8.8 resolves to
60d3e507ebb51419fad4c09706ac3fa8f553dc6a and is reachable from protected main.
The previously installed hosted conditional-write route will be checked read-only;
verification tasks will live only in isolated browser storage.

Local release verification passed: 5,000 app tests across 370 files (91.25%
statement coverage), app/test types, lint, code-shape thresholds, knip, audit
(no vulnerabilities across 783 packages), static export and bundle checks.
All 18 production What's New checks and three capture-focus checks passed
across Chromium, Firefox and WebKit. An isolated live Chromium profile holds
a local task on worker 14.9.1 for the post-deployment upgrade check.

## Resuming From Here — 14.9.2

Release metadata is ready for its PR. Next: monitor CI/reviews, merge, tag,
validate the attested artifact, deploy through Gate 2, verify live, and publish.
The final deployment and live-verification receipt will be recorded in the
v14.9.2 GitHub release. No backend migration or additional MCP publish is needed.

# Ongoing production monitoring (2026-11-15)

Owner requested active monitoring and alerts without collecting users' task
content. Non-trivial infrastructure work; specification and plan:
`tasks/spec-production-monitoring.md`.

- [x] Inspect actual AWS resources, privacy policy and alert destinations.
- [x] Select independent AWS probes, aggregate metrics and a confirmed alert channel.
- [x] Implement privacy and failure regressions first, then the probe and stack.
- [x] Validate permissions, template and required checks; commit, push and PR #747.
- [x] Deploy the additive monitoring stack and observe scheduled successful runs.
- [x] Enable and test grouped SNS email failure/recovery notifications.
- [x] Create an hourly Codex heartbeat and record the operating receipt.

The active destination is the existing confirmed `account-alerts` Gmail
subscription in us-east-1. The owner selected email until SMS is ready. The
`vinny-text-notify` destination is not verified in the SMS sandbox;
AWS could not send an OTP because there is no registered origination identity. CloudFront distribution E1T6GDX0TQEP94 and PocketBase
instance i-0e504734c45bb214b have been verified against production.

## Resuming From Here — production monitoring

Monitoring is active in `gsd-production-monitoring`, us-east-1, from source
`3fc2c3c4`. Scheduled public checks and extracted metrics passed. All 15 alarms
are OK; both grouped alarms send failure and recovery to the confirmed email
channel. The controlled test delivered ALARM at 19:41:40 UTC and OK at
19:42:10 UTC, both verified in Gmail. The hourly `gsd-production-health`
heartbeat is active. Evidence is under the owner's Codex documents directory,
`2026-11-15/gsd-production-monitoring-setup/`; the runbook has the activation
record and operating limits.

All 5,047 local tests and required checks passed. The initial PR #747 commit
passed CI, three-browser E2E, template policy validation and SonarCloud; Codex
and Claude code reviews found no issues. No client or release artifact changed.
The final documentation update records the deployed state. Next: complete PR
review and merge separately; review questions are in the specification. SMS
remains deferred pending sender registration and destination verification.

# Release 15.1.0 CI cleanup (2026-11-24)

Standard test-isolation fix, authorized by the owner's request to resolve CI
failures before releasing and deploying 15.1.0. Work uses a clean checkout of
merged release commit `ce87403c`; the original checkout's conflicted lockfile
and staged task notes are outside this change.

- [x] Diagnose main CI: all 5,330 assertions pass, but Sonner's removal timer
  updates React after the toast-action-hint test's JSDOM environment closes.
- [x] Reproduce pending teardown timers with a deterministic timer assertion:
  all four existing cases fail with one or two timers still scheduled.
- [x] Drain test-owned toast timers before and after component cleanup; all four
  hint behaviors pass, with zero timers left before restoring real timers.
- [ ] Run required checks, publish the fix PR, and monitor its CI/reviews.
- [ ] Merge the verified fix, tag 15.1.0, deploy its attested artifact and verify live.

Local verification: 388 files and 5,330 tests pass with coverage and no
unhandled errors. Coverage is 91.49% statements, 86.50% branches, 91.16%
functions and 92.77% lines. App/test TypeScript, lint, code shape, knip and
whitespace checks pass. The deterministic teardown guard failed all four
original cases before timer draining; all four pass afterward.

## Resuming From Here — 15.1.0 CI cleanup

The bounded test-isolation fix is ready for its PR. Next: verify CI/reviews,
merge, and run the protected release/deployment workflow for 15.1.0. The owner
authorized those stages in this chat; the existing production environment
approval and artifact-verification gates remain enabled.
