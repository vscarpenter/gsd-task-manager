# Lessons Learned

Project-specific learnings, gotchas, and patterns. Review at the start of every session.

---

## Decoupling coverage-padding test files (finding F2.1)

When removing a `*-boost` / `*-coverage-push` / `gap-closing` padding test file, **classify by delete-and-measure, not by similarity.** Asking "does a canonical test that looks similar exist?" is unreliable and over-classifies tests as duplicates: in the batch removal of `final-coverage-push` / `function-coverage-final` / `last-function-push`, `lib/command-actions.ts` function coverage silently fell 83%→50% because the padding tests were the *sole* invokers of certain `buildCommandActions` lambdas, even though a similar-looking canonical test existed.

The reliable method, per file:
1. Snapshot per-module baseline from `coverage/coverage-summary.json`.
2. Delete the file *alone*, run `bun run test -- --coverage`.
3. Any module whose lines/func/branch drop = that file's unique coverage. Open lcov, find the test hitting the now-uncovered lines, migrate **that** test into the canonical module-named file (rewriting tautological `expect(typeof x).toBe('string')` assertions into real ones).
4. Only delete once the module holds baseline.

All 7 data-layer padding files are now eliminated. Where each one's unique coverage went:
- `coverage-boost` → smart-views pin/prefs to `smart-views.test.ts`; rest duplicates.
- `sync-and-utils-boost` → 4 BackgroundSyncManager branch tests to `sync/background-sync.test.ts`; rest duplicates.
- `db-coverage` → all duplicates.
- `functions-branches-boost` → `useCountUp` to new `use-count-up.test.ts`; 2 settings edge-cases to `notifications/settings.test.ts`; rest duplicates.
- `final-coverage-push` → command-actions `condition()` tests + filters `isEmptyFilter`/`getFilterDescription`/`readyToWork` branches (command-actions 83→100% func).
- `function-coverage-final` + `last-function-push` → snooze + time-tracking real-execution branches to new `tasks/crud-side-effects.test.ts` (the canonical files mock `@/lib/db` + crud helpers, so `?? false`/`|| []` branches were only hit by real fake-indexeddb); `getAutoSyncConfig` to `sync/config.test.ts`; `haveDependenciesChanged` inner loop to `task-card-memo.test.ts`.

Key gotcha: mock-based canonical tests (`vi.mock('@/lib/db')` + helpers) leave the real-execution defensive branches uncovered. The padding files happened to cover them via real fake-indexeddb. Migrate those as a real-DB integration test, not into the mocked canonical file.

UI padding files (different from data files — these were the *sole* tests for their components, so the fix was rename/relocate, not delete):
- `gap-closing-2` → `install-pwa-prompt.test.tsx` (rename); `coverage-boost-ui` → `task-card-subcomponents.test.tsx` (rename); `task-card-coverage` → `task-card-states.test.tsx` (rename); `final-function-push` → deleted (dupes).
- `gap-closing` + `more-function-coverage` split into `pwa-update-toast.test.tsx` + a consolidated `task-timer.test.tsx`; the unique get-set branch (getSyncStatus deviceId fallback) moved to `sync/config.test.ts`; filter tests were dupes.

**F2.1 is complete.** Guardrail in place: `tests/suite-hygiene.test.ts` fails if any test file name matches `/(coverage|boost|gap-closing|function-push|function-final|function-coverage)/i` (verified it does not false-positive on `pb-push`). All 13 padding files eliminated; total coverage held/improved at every step (delete-and-measure gated each change).

---

## PocketBase v0.23+ Gotchas

- System fields (`created`, `updated`) **cannot** be used in `sort` or `filter` — use custom fields like `client_updated_at` instead.
- Custom indexes cannot reference system columns (`updated`, `created`).
- The `_pb_users_auth_` placeholder doesn't work as a `collectionId` for relation fields — use `text` type for owner FK or look up the real collection ID.
- Admin auth endpoint is `/api/collections/_superusers/auth-with-password` (not `/api/admins/auth-with-password`).

## Import/Export Schema

- Import schema uses `.strip()` (not `.strict()`) to accept legacy exports with extra fields (e.g., `vectorClock` from the old Cloudflare sync system).
- Export schema still uses `.strict()` to ensure clean outgoing data.

## Sync Engine

- Push operations are throttled (100ms between requests) to avoid PocketBase 429 errors.
- `fetchRemoteTaskIndex()` pre-fetches all remote task IDs in one request instead of N individual lookups.
- SSE subscriptions auto-reconnect; periodic sync runs as safety net.
- Echo filtering skips own-device changes via `device_id` comparison.

## Testing

- Use `bun run test` (not `bun test`) — the latter invokes bun's built-in runner, not Vitest.
- Mock IndexedDB with `fake-indexeddb` for data layer tests.
- Sync tests live in `tests/data/sync/`. `support/fake-pocketbase.ts` runs the real push, pull, mapper, and queue against fake-indexeddb with only PocketBase faked.

## Build & Deploy

- Static export mode means no API routes or SSR.
- CloudFront Function needed for SPA routing (S3 doesn't auto-serve `index.html` for directory paths).
- A new App Router route needs no function deploy: the URL rewrite appends `/index.html` to every extensionless path. Run `deploy-cloudfront-function.sh` only when a function file changes.
- **First-load JavaScript has a CI budget (2026-09-19, audit finding PRF-1).**
  `bun run quality:bundle` sums the gzip size of the scripts each prerendered
  route references and compares it with `scripts/bundle-budget.json`. Refresh with
  `node scripts/check-bundle-budget.cjs --write-baseline` after a build made by
  `scripts/build-local.sh`. That script uses the CI flags, and a plain build came
  out 1 to 4 KB smaller per route.
- **Never redirect a script's stdout into a file that script reads.** The shell
  truncates the file before the script starts. `--write-baseline` exists because
  `--print-baseline > scripts/bundle-budget.json` emptied the budget file.
- **A lazy chunk needs an idle warm-up in this PWA.** The service worker caches a
  hashed chunk only after its first fetch, so a chunk behind `import()` that was
  never fetched online is missing offline. `lib/confetti.ts` fetches its library
  once on `requestIdleCallback`.
- **Measure before trusting the story about a bundle.** The audit blamed the sync
  stack, which is about 40 KB of the 438 KB every route shares. React, Next, Zod,
  Sentry, Dexie, and Radix are most of it. react-query measured 8 KB, against my
  13 KB estimate.
- **`typeof import("pkg")` is not a namespace type for an `export =` package.**
  `canvas-confetti` types resolve it to the function itself. Cache the one named
  export you need (`library.create`) and the types work.
- **`MatrixSimplified` sits at its 269-line code-shape ceiling.** Work that would
  add a line there goes somewhere else. The confetti warm-up runs at module scope
  in `lib/confetti.ts`, which also keeps it out of the tests that mock that module.

## Coding Standards Compliance (April 2026 audit)

- Removed unused `dompurify` / `@types/dompurify` — React handles XSS natively.
- Pinned `canvas-confetti` from `^1.9.4` to exact `1.9.4`.
- Migrated `.parse()` to `.safeParse()` in user-input paths (import, create).
- Refactored `clearIndexedDB()` and `checkAndNotify()` for function length compliance.

## 2026-07-05 — Edit-drawer autofocus is a test trap (unit AND e2e)

`EditDrawerForm` moves focus to the title input ~100ms after mount
(`UI_TIMING.FOCUS_DELAY_MS`). Any test (jsdom or Playwright) that interacts
with a *later* drawer field immediately after opening loses focus mid-action —
which also closes the dependency-suggestion popup via its container onBlur.
Fix pattern: wait for the title to be focused before touching other fields
(unit: `waitFor(() => expect(title).toHaveFocus())`; e2e:
`locator("[data-testid='edit-title']:focus").waitFor()` — now baked into
`MatrixPage.openEditDrawer`). Same root cause bit both layers in one session.

## 2026-08-11 — Stagehand integration

- **A full-screen modal blinds Stagehand observe/act while extract keeps working.** The onboarding tour makes the app inert; the interactive-element snapshot is honestly empty (~1.8k input tokens is the tell) but extract reads the inert tree anyway — so AI verdicts can describe UI a user cannot touch. Suppress gates the same way e2e fixtures do (pre-seed the flag via addInitScript) and treat "observe returns 0 for every phrasing" as structural, not a wording problem.
- **Extract-after-act races Dexie liveQuery.** The DOM updates a beat after a mutating act; extracting immediately reads the pre-update tree. A short render settle after mutating steps fixes it deterministically.
- **Bun resolves modules from the script's location, not cwd** — scratch scripts outside the repo can't import the repo's node_modules; run diagnostics from a gitignored in-repo dir instead.

## 2026-08-27 — Anonymous feedback: making a privacy claim testable

- **Purity is what makes a "here's what we send" disclosure trustworthy.** The
  usual failure mode is that someone adds a field to the request and forgets the
  disclosure. Keeping `buildPayload` pure — submission id, version, and
  timestamp all injected — lets the preview render the *same object* the body is
  serialized from, so a test can assert they're identical instead of trusting
  copy to stay accurate. Cost: the timestamp is the last-edit moment, not the
  button press. Worth it.
- **Rebuild persisted state field by field, never spread it.** `localStorage` is
  writable by devtools and by anything achieving XSS. Spreading parsed JSON into
  a draft would let an injected key ride along toward the payload; reconstructing
  from known fields makes that structurally impossible.
- **An in-memory fallback must key off a *failed write*, not an empty read.**
  Falling back whenever storage reads empty conflates "nothing stored" with
  "storage broken" — it resurrects drafts the user cleared, and it leaks state
  between tests. Tying the copy to a write that actually failed is both correct
  and self-resetting.
- **`useSyncExternalStore` beats a state-setting effect for persisted UI state.**
  The static export prerenders these pages, so reading storage during render
  breaks hydration and reading it in an effect trips
  `react-hooks/set-state-in-effect` (fatal under `--max-warnings=0`). A frozen
  server snapshot plus a cached client snapshot solves both. `lib/use-is-hydrated.ts`
  is the existing precedent.
- **Identifiers are only dangerous in combination.** Reusing the existing
  `syncMetadata.deviceId` would have made "anonymous" feedback joinable against
  sync traffic and sync history. The answer wasn't a second id — it was none at
  all, with vote integrity moved client-side.
- **The code-shape ratchet is per-file with a zero allowance for new files.**
  New components must land at complexity ≤10 / depth ≤3 / ≤400 lines / ≤40 lines
  per function. Refresh the baseline with
  `node scripts/check-code-shape.cjs --print-baseline` and diff it before
  committing — a full refresh also tightens stale entries, which is safe but
  shows up as unrelated churn.

- **A honeypot field only deters DOM-driven bots.** The feedback endpoint is a JSON
  API; anything abusing it POSTs to `/api/collections/feedback/records` directly and
  never renders the form, so a decoy input would cost a schema field and a rule
  expression while stopping nothing. Rate limiting on the create route, server-side
  field maxes, and the unique `submission_id` index are the controls that matter.

## 2026-09-02 — Feedback nudge: verifying a conditional surface in the running app

- **The SW re-registers on every load, so bust it immediately before each reload you
  intend to trust.** One reset at the start of a session is not enough: `PwaRegister`
  puts the worker back on the next load and it caches the chunk you are about to change.
  The symptom was a hot-reloaded footer beside a stale `<p>` nudge on the same page.
- **The Chrome extension's `resize_window` can report success without changing the
  viewport.** `innerWidth` stayed at 1863 after a "successful" 390×844 resize. For narrow
  breakpoints use headless Playwright with a mobile context (`isMobile`, `hasTouch`) and
  seed IndexedDB inside that context; it also proves the coarse-pointer 44px targets.
- **Click by element ref, not by coordinates, after any resize or reload.** A click at
  coordinates taken from an earlier screenshot missed once the viewport height changed.
- **A handler that reads nothing from props or state belongs at module scope.** Moving
  `dismissNudge` out of the component was the difference between 41 and 36 lines under
  the ≤40 lines-per-function ratchet, with no behaviour change.
- **Derive "returning user" from the user's own records rather than a first-run
  timestamp.** Oldest `createdAt` plus completion history works retroactively for people
  already using the app, adds no tracking key, and measures use rather than install age.
- **A control that unmounts itself on activation must hand focus off first.**
  `restoreFocusOrMainContent(null)` before the store write keeps keyboard focus on
  `#main-content` instead of `<body>`; the a11y reviewer caught it, a unit test now pins it.
- **`audit` is a job in the separate `Security Audit` workflow, not in `ci.yml`.** A
  red `audit` check with a green CI run means look up the `Security Audit` run
  (`gh run list --workflow "Security Audit"`); `gh run view <ci-run> --log-failed`
  shows nothing. Find the patched version with GitHub's advisory GraphQL
  (`securityVulnerabilities(package:"browserslist")`), then follow the repo pattern:
  pin the assertion in `security-hardening-scripts.test.ts` (red), add the `>=` floor
  under `overrides`, `bun install`. A plain `bun install` on the committed lock is a
  no-op, but a manifest change makes bun prune dangling entries on save, so the lock
  diff carries an unrelated-looking cleanup.
- **`sw.js` alone at package.json patch + 1 in the working tree is a deploy's build
  artifact, not a pending bump.** Restore it with `git checkout -- public/sw.js` and
  confirm the deploy via prod `sw.js` plus a grep of the served chunks for a string
  the release introduced.
  (Retired 2026-10-07: builds now stamp only `out/sw.js`, so a build no longer
  leaves `public/sw.js` changed.)

## 2026-09-15: iOS 27 follow-on, scroll chrome, touch swipes, token guard

- **A `setState` updater must not read a local the caller reassigns afterwards.**
  React runs the updater eagerly when the queue is empty and at render time
  otherwise. The scroll sampler passed `previousY` into an updater and then advanced
  it; the first sample worked and the second read a zero delta, so the topbar never
  came back. Snapshot the value into a `const` before calling `setState`.
- **The code-shape ratchet rejects a single added line in a function that is already
  over 40 lines.** `bun run quality:shape` fails on any per-file increase in count or
  maximum. Plan plumbing as module-level handlers (`handleSnooze` beside
  `handleCapture`), wrapper components (`SwipeableTaskCard` around an untouched
  `TaskCard`), or module helpers (`topbarClassName`), and pack a new handler onto an
  existing destructuring line where the file already does that (`cardHandlers`).
- **Firefox throws `NotFoundError` from `setPointerCapture` for a pointer that is not
  active.** Synthetic pointer events from Playwright's `dispatchEvent` are never active,
  and a real pointer released between samples is not either. Capture is an
  optimization, so tolerate that one error and pin it with a test that listens for the
  window `error` event; React reports handler errors through `reportError`, so a plain
  assertion on the DOM passes while the page error goes unnoticed.
- **`lib/tasks.ts` re-exports from `./tasks/crud`, which resolves to the file
  `lib/tasks/crud.ts`, not `lib/tasks/crud/index.ts`.** A new export has to be added
  to both barrels or typecheck fails and the runtime call is `undefined`.
- **The "N done" disclosure only renders with the show-completed preference on.** An
  e2e assertion for it after a completion is wrong by default; assert the "Task
  completed" toast instead.
- **`bun run build` rewrites `public/sw.js` from `package.json`.** Running the build on
  a tree that carries a deploy's `sw.js` bump silently reverts that bump. Read the
  deployed version from prod `sw.js` first if it matters.
  (Retired 2026-10-07: `public/sw.js` keeps a `'dev'` placeholder, and the build
  stamps the version into `out/sw.js`. Committing a real version there fails every
  build at the stamp.)
- **Paper ink on the swipe grounds clears AA in both themes**: 4.93, 5.50, 5.94 light
  and 6.47, 6.44, 5.25 dark for olive, slate, and rust. `tests/data/inkwell-token-
  contract.test.ts` recomputes these from the real stylesheet, so a token move fails
  the pairing check as well as the snapshot.

## 2026-09-19: production-export journeys (audit finding E2E-1)

- **Production answers every unknown path with `200 text/html`, missing JS chunks
  included.** `curl` against `gsd.vinny.dev` confirms it. The URL-rewrite function
  does not do this, so the distribution's error response must. A local server that
  returns 404 is less faithful than one that falls back to `index.html`.
- **Reuse the deployed CloudFront function as the local router.** Its test-only
  `module.exports` lets `scripts/lib/static-export-server.cjs` call the real
  `handler`, so a routing change cannot reach production without reaching e2e.
- **A faster server exposes test races the dev server hides.** `click()` resolves on
  dispatch, not when the IndexedDB write commits. A reload right after a click lost
  the completion on the static export and never on `next dev`. Wait for the UI to
  show the write before reloading.
- **An allowlist that names an origin is pinned to one server.** Firefox's aborted
  font diagnostic came from `127.0.0.1:3100` on the export and failed five
  journeys until the fixture pattern named both local origins.
- **Staging one hunk without interactive add:** split `git diff -U1 <file>` on
  `@@`, keep the header plus the wanted hunk, then `git apply --cached --recount`.
- **Pull request CI never builds the Docker image, so a merge can break it.**
  `next build` inside the image type-checks every root TypeScript file in the
  build context, and `.dockerignore` drops `tests/`. `playwright.export.config.ts`
  imports from `tests/`, so the first `Publish Docker Image` run after PR #554
  failed with TS2307. The config is now dockerignored, and
  `tests/data/docker-context-imports.test.ts` fails any root file that imports
  from a dockerignored directory. After a merge, check every workflow on `main`,
  not only the ones a pull request runs.
- **`rsync --delete` keeps excluded files that are already on the receiving
  side.** An emulated Docker context needs `--delete-excluded`, or a file
  excluded after the first copy stays and hides the fix.

## 2026-09-20: SyncProvider idle polling

- **A poll needs a gate and a reducer that can say "nothing changed".**
  `useCoordinatorStatus` ran every 500 ms on every route with no `isEnabled`
  check, at three IndexedDB reads per tick. The reducer also spread a new state
  object for every polled action, so each tick re-rendered every `useSync()`
  consumer. `useReducer` skips a render only when the reducer returns the same
  reference. Measured on the production export, a signed-out idle page went from
  65 `syncMetadata` reads per 10 seconds to 5.
- **Gating a poll on "enabled" has to account for work in flight at the switch.**
  Signing out does not stop a running sync. The one status read at the switch can
  see `isRunning: true`, and with the poll stopped `isSyncing` stays true. The
  sync button is `disabled={isSyncing}` and is the only way back to the sign-in
  dialog. The poll now runs while `isEnabled || isSyncing || pendingRequests > 0`.
  `pb-sync-reviewer` caught this. My tests had only mocked an idle coordinator.
- **React's `Profiler` misses re-renders that a context change triggers.** A
  render-count test built on `onRender` passed against the unfixed provider. An
  effect with no dependency array runs after every render and counts correctly.
  After changing how a test measures, prove it red against the old code again.
- **One `act()` batches every update inside it into a single render.** Advancing
  fake timers by 5 seconds in one `act()` showed one extra render where a browser
  would do ten. Step the clock one tick per `act()` to measure per-tick renders.
- **Browser harness scripts must release the server in `finally`.** A failed
  `chromium.launch()` outside the `try` left a static server holding the event
  loop, and the script hung until its timeout. If the Playwright browser cache is
  empty, `bunx playwright install chromium` restores it, or launch installed
  Chrome with `channel: "chrome"`.

## 2026-10-05: modernization Phase 1, pinning the hand-kept copies

- **A pin that passes on its first run proves nothing yet.** Every fixture test
  went green on the first try, because it describes code that already works. The
  proof is a mutation probe: edit one copy at a time, run the pin, and expect red.
  The old service-worker source-sync test looked like a pin and let 26 of 54
  single-branch edits through.
- **A differential test needs inputs that reach each branch.** That test compared
  the TS and JS copies on a dozen inputs, and most fell through to
  `passthrough` whatever the guards said. Pick each case so removing one branch
  changes its answer. For the `/api` and admin guards, that means sending a
  `text/html` Accept header.
- **Test files went untyped until 2026-11-10.** Root `tsconfig.json` excludes
  `tests/` and `packages/`, and the MCP tsconfig excludes `__tests__/`, so
  `bun typecheck` passes over them. `bun run typecheck:tests` and the MCP
  package's `typecheck:tests` now check them (see the 2026-11-10 gate entry).
- **`process.env.TZ` can switch zones inside a Vitest test.** Node resets its
  timezone cache on assignment, and the default forks pool keeps it inside one
  file. Restore it with `delete` when it started unset, because assigning
  `undefined` stores the string "undefined".
- **Plain JSON is the only fixture both suites can share.** The root suite runs
  Vitest 5 and the MCP suite runs Vitest 4, and neither can import the other's
  code. MCP tests reach repo-root fixtures with `resolve(__dirname,
  '../../../../..')`.

## 2026-10-05: modernization Phase 2, closing the security findings

- **PocketBase can only end sessions by rotating the user's token key.** Its
  tokens are stateless, so there is no per-device revoke; rotation signs out
  every device and every MCP config at once. An account switch can't trigger it
  either, because the old account's token is gone before the new one signs in.
- **The PocketBase system test orphans `next dev`.** It spawns `bun run dev:e2e`
  and kills only the bun process, so the dev server survives and rewrites
  `next-env.d.ts` and `tsconfig.json`. Plain `next dev` rewrites
  `next-env.d.ts` too. After any run, stop the orphan and `git restore` both.
- **Seed IndexedDB only after Dexie creates it.** Opening `GsdTaskManager`
  without a version creates an empty database, and holding that connection
  blocks Dexie's upgrade, which hangs the app. Poll `indexedDB.databases()` in
  the page, then open, write, and close.
- **The code-shape ratchet rejects growth, so extract instead of compressing.**
  Adding a feature to `useSyncAuthDialog` pushed it past its baseline; moving the
  sibling logout flow into its own hook made room honestly and shrank the debt.

## 2026-10-06: modernization Phase 3, fixing the ticked defects

- **Probe every new pin against the pre-fix source.** Three worker tests passed
  on the old code: a conflict test that stamped the record it meant to leave
  blank, a trash test whose "not-a-date" already sorted after the cutoff, and a
  file that skipped itself without sqlite3. Copy the old file over the new one,
  run the test, and restore, before calling a red real.
- **Parsing a field the code never parsed adds a crash surface.** The pull
  accepts any text in `completed_at`. Once analytics keyed on it, date-fns
  `format` threw "Invalid time value" on one bad row and took down the
  dashboard. Fall back to a validated field when a parse fails.
- **V8 parses "2026-06-01 09:00" as a local date; Safari doesn't.** A test for
  "unparseable" input needs a value no engine accepts, such as "not-a-date" or
  "0000-00-00".
- **Headless Chromium denies notifications even after `grantPermissions`.**
  `Notification.permission` reads "denied" in the default headless shell. Launch
  with `channel: "chromium"` (full headless Chrome) to watch a reminder fire.
- **Anything mounted in the root layout ships on every route.** Moving the
  reminder and archive timers into `ClientLayout` added about 3.6 KB of
  first-load JS everywhere, which put `/auth/callback` near its budget allowance.

- **The PocketBase upgrade test passes only in dev mode.** It asserts that
  startup logs `VACUUM`, which PocketBase prints only in dev mode. PocketBase
  turns dev mode on when its binary sits under the temp folder, so CI passes
  because the system-test script unpacks PocketBase into `/tmp`. Run the binary
  from anywhere else and that assertion fails. Passing `--dev` in the test's
  spawn arguments would remove the dependency.
- **A fresh Debian or Node image lacks `sqlite3`.** `tests/docker-migrations.test.ts`
  throws without it, so any new test image has to install it.

## 2026-10-09: PR #595 review comments and the first-visit flag

- **`usePathname()` reports `/about/` under `trailingSlash: true`.** A unit test
  that mocks the pathname as `/about` passes while the real route never matches.
  Compare with `isRouteActive` from `lib/routes.ts`, and mock the slashed form.
- **A tap on a `next/link` before hydration is a full page load.** It reruns
  `public/theme-init.js`, so the pre-bundle redirect has to tolerate a visitor
  coming from `/about`. Per-tab state that must survive that load goes in
  session storage, not a React ref.
- **A block-body arrow drops a returned promise without a type error.** A prop
  typed `Promise<void> | void` accepts `undefined`, so an awaited busy guard
  released early. Return the chain when moving a callback to a block body.
- **Local e2e flakes when anything writes into the repo mid-run.** A dashboard
  update during a dev-server run fired `hmrRefresh` and three sync specs failed;
  all passed on rerun. Hold repo writes until the run ends, or rerun the failures.
- **The code-shape debt ledger only goes down.** When a PR adds exceptions, fix
  the new ones until counts match `code-shape-debt.json`, then regenerate the
  per-file maxima with `node scripts/check-code-shape.cjs --print-baseline`.

## 2026-10-17: full e2e suite on the production export

- **Make the export server send what S3 sends.** A static export's router accepts an
  RSC payload (`__next.*.txt`) only as `text/plain`. The local server sent
  `application/octet-stream`, so every client navigation in the suite became a full
  page load that users never get. A test that only checks the URL can't see this. Check
  a new route type's `Content-Type` against `curl -sI https://gsd.vinny.dev/...`.
- **A full page load hides under `toHaveURL`.** The URL commits before the new page
  hydrates, so a keypress right after it lands on a page with no listeners yet. To tell
  a client navigation from a reload, set a marker on `window` before it and read it
  after: a reload wipes it.
- **Playwright mangles WebKit page errors that contain a URL.** It splits the text at
  the first colon, which falls inside `http://`, so `error.name` and `error.message`
  each hold a fragment. Match the first line of `error.stack`, and test a fingerprint
  against the value the code reads, not against what the log printed.
- **Production prefetches; the dev server doesn't.** A hard `page.goto` cancels the
  outgoing page's prefetches, and WebKit reports each as an uncaught "access control
  checks" fetch error. Only the export suite can see this.
- **Neither a Playwright config nor `@playwright/test` loads inside Vitest.** The import
  never resolves, and a `node` environment pragma fails because `vitest.setup.ts`
  writes to `window`. Guard Playwright and workflow files by reading their text.

## Inkwell's global focus ring loses to Tailwind utilities (2026-10-22)

`app/css/inkwell-components.css` is imported `layer(components)`, so its `*:focus-visible` ring sits below `@layer utilities`. Any `outline-none` or `focus:outline-none` on a control removes its only focus indicator unless the call site adds its own ring. An audit once called these matches false positives because a Tab probe came back clean; the probe never reached the settings `<select>` rows, which had no ring at all. When checking focus visibility, focus the specific control (open its section or dialog first) and read its computed outline, rather than trusting a page-wide Tab walk.

## Real touch has implicit pointer capture; synthetic events do not (2026-10-22)

A touch pointer starts implicitly captured by the element under the finger. When the swipe row calls `setPointerCapture`, that child fires `lostpointercapture`, and it bubbles to the row. A `lostpointercapture` handler that aborts the swipe therefore aborts every real swipe the moment it starts (`432ff3a`, fixed in `43c1698`). jsdom and the `dispatchEvent` e2e helper have no implicit capture, so both stayed green. Gesture changes need the real-touch group in `tests/e2e/swipe-actions.spec.ts` (Chromium `Input.dispatchTouchEvent`). Its helper centers the card with `behavior: "instant"`, because `html { scroll-behavior: smooth }` moves the card after it is measured, and it asserts the finger lands on the card, because the fixed mobile dock covers the bottom of a 390px screen.

## Builds rewrite AGENTS.md and next-env.d.ts (2026-10-22)

`bun run build` and `next dev` (including the Playwright dev server) rewrite the Next-managed `nextjs-agent-rules` block in `AGENTS.md` (the installed 16.4.1 template uses `##` where the committed copy has `#`) and touch `next-env.d.ts`. Restore both with `git checkout --` after a local build or e2e run unless you mean to refresh them, and never sweep them into a feature commit.

## A new synced field needs a one-time backfill (2026-10-27)

Adding a wire column is not enough. A client that pulled a record before the column existed stored the row at the server's own `client_updated_at`, and its cursor sits past it. Neither an incremental pull nor a cursor reset brings the field across, because an equal stamp is a no-op on every client. `SYNC_CONFIG.PULL_CURSOR_VERSION` is the fix: bump it with the iOS `SyncCursor.contractVersion` in the same change, and the next sync pulls everything once with `mergeSameVersion` (ADR 0019). The test that would have caught it pulls with a local row already present at the remote's version; the suites only had cold-cursor cases.

## Launch QA with five personas (2026-10-27)

- **Visible before hydration means usable before hydration.** Taking the landing hero out of `ScrollReveal` showed Open App about 27 s sooner on slow 3G, and a phone could then reach the matrix while its capture bar was still static HTML. A form with only an `onSubmit` handler does the browser's own GET submit there (`/?`), reloading the page and losing the task. Ship submit buttons `disabled` until `useIsHydrated()` flips; a disabled default button also blocks the implicit Enter submit.
- **A `key` that replays an animation remounts the element and drops focus.** The capture pill lost focus on every click, so the next Enter did nothing. `preventDefault` on mousedown keeps a pointer click's focus in the field, and a callback ref returns keyboard focus to the new node.
- **A submit latch must outlive the save, not just the promise.** Releasing it in `finally` let a second Enter reach a render that still held the old text. Hold it until the cleared value renders, and release it at once on failure.
- **Back-to-close only for overlays that never navigate on close.** Releasing the overlay's history entry with `history.back()` raced `router.push` from the palette's own selection and undid it. The edit drawer, details sheet, and import dialogs keep the behavior; the palette does not.
- **`beforeEach(() => mock.mockReset())` is a teardown hook.** The expression body returns the mock, Vitest calls it after the test, and a rejected mock throws. Use a block body.
- **The code-shape ratchet skips comment lines.** Folding a comment onto a statement buys nothing; extract a component or hook instead.
- **Persona QA artifacts to discount.** Headless Chromium logs `[PWA] Periodic sync registration failed`, which headed Chrome does not. Repeat local builds bump the footer's build stamp past `package.json`. The local export server sends `no-store`, so slow-3G reload times run longer than production, where hashed chunks are `immutable`.
- **Worktree agents start on `main`.** All three fix agents had to fast-forward or reset to the feature branch before working. Say so in the brief, and cherry-pick their commits back.

## A corpus proves only the function it calls (2026-10-31)

51 cases of the due-time corpus pinned `reminderFireAt`, which production never called, while the checker ran its own rule and lost snoozed reminders. When a corpus covers behavior, confirm the live path runs the code under test.


## Whole-repo audit (2026-11-10)

- **Give Dexie an `async` transaction scope.** Dexie keeps the transaction across native awaits only for a function tagged AsyncFunction. A plain arrow that returns a promise lost it after an await that made no request, the next write ran in a transaction of its own, and Dexie threw "Transaction committed too early". fake-indexeddb reproduces it, so a red test is cheap.
- **IndexedDB keeps undefined-valued keys.** `archivedAt: undefined` stored the key, and the `.strict()` export schema then dropped the row from every backup. Delete the key instead, and validate a backup row the way JSON will write it.
- **`toISOString().slice(0, 10)` is the UTC day, not today.** Due dates are local-midnight instants, so compare local days (`isOverdue`, `localDayOf`, `differenceInCalendarDays`). The suite now runs in UTC; a test that needs another zone sets `process.env.TZ` itself.
- **Project hook paths are relative to the shell's directory.** A `cd packages/mcp-server` left the guards unreachable. Stay at the root and use absolute paths or `bun run --cwd`.
- **knip runs without its export check**, so exports that only tests call build up unnoticed (LIB-36, SYNC-23, MCP-24 in the audit).

## Docker publish and the vendored display font (2026-11-10)

- **`next/font/google` can fail with the network up.** Turbopack 16.4.1 failed a local build with the CI error (`next/font/google queries have exactly one entry`, nine times) while `curl` reached Google Fonts, and the same build passed on retry. Vendoring the files removed the fetch, not just the outage.
- **`next/font/local` takes one `unicode-range` per call.** Google ships a font as subset files, each with its own range. One call listing all three files without ranges let the latin file paint accented letters it lacks as a base letter plus a combining mark: 128 letters per weight changed. One call per file, joined by a shared `font-family` declaration, matched the old build pixel for pixel. next/font names a local family after its const, so the join breaks if that const is renamed; `tests/e2e/display-serif.spec.ts` catches it.
- **`COPY --from=<image>` pulls the image for the target platform,** even inside a `FROM --platform=$BUILDPLATFORM` stage. Pin a build-platform tool with its own named stage. On the arm64 leg the implicit copy put an arm64 Bun in the amd64 builder (exit 126 without QEMU).
- **An offline build check needs loopback.** `unshare -n` starts with `lo` down, and `next build` hung on its own workers' localhost traffic instead of failing. Bring `lo` up first (`ip` is not installed here; a five-line Python `SIOCSIFFLAGS` call works).

## Dependabot alert triage (2026-11-10)

- **Dependabot matched package.json here, not bun.lock.** A devDependency pin of vite 8.3.1 raised six alerts while a `>=8.3.1` override installed the patched 8.3.6, so `bun audit` saw nothing. Only that reading fits the alert counts. Keep every declared pin equal to the installed version; `tests/data/dependency-pins.test.ts` enforces it.
- **A `>=` override floor crosses majors on its own.** `minimatch >=3.1.3` drifted to 10 and then 11. `@babel/core` reached 8, and the React Compiler in eslint-plugin-react-hooks then hit an internal invariant in 28 files and skipped them without a lint error. Pin overrides exactly and keep each dependent on the major it declares.
- **bun applies only top-level overrides.** bun 1.3.14 ignores npm's nested form, version-selector keys such as `minimatch@^3`, and yarn path resolutions, so one version serves every consumer of an overridden package.
- **Write bun.lock with bun 1.4, then check it with 1.3.14.** bun 1.3.14 drops the lock's `libc` filters and a nested `@vitest/ui` copy. CI's bun 1.3.14 accepts a 1.4.4 lock under `--frozen-lockfile` and changes nothing.
- **apt needs HTTPS in cloud sessions.** The proxy blocks the image's `http://` apt sources. Point apt at `https://archive.ubuntu.com` and `https://security.ubuntu.com` with `-o Dir::Etc::SourceList`, which `tests/docker-migrations.test.ts` needs for `sqlite3`.

## A refused token reads as a guest (2026-11-10, audit P1 item 2)

- **An empty listing or a 404 is never proof on its own.** PocketBase drops a token it refuses and answers as it answers a guest: `tasks` lists as 200 with no items, every lookup 404s, and a create gets the createRule's 400. Only auth-refresh tells a refused session apart, with a 401. Before acting on an empty answer, ask it.
- **The SDK's `authRefresh()` saves its answer; `pb.send` to the same route doesn't.** A saved answer can land after another tab signs in and put the old account's token back. A check that only needs the verdict should read it and drop it.
- **`LocalAuthStore.token` re-reads localStorage on every access.** So "clear only if the shared key still holds the refused token" protects another tab's newer sign-in even before its storage event runs. A mutation probe that compared the in-memory token instead failed the cross-tab test.
- **Never charge a queue row for the session's failure.** Rows retire at `MAX_RETRIES`, nothing re-arms them, and the next reconcile sends a retired row's task to Trash. A refused session stops the push and leaves every row as it was.
- **On the web, only a 401 from auth-refresh is a refusal.** PocketBase's 403 there means another auth collection or a token that can't be refreshed, which OAuth tokens never are, so a 403 most likely comes from a proxy. Wiping the token for it signs the user out of a working session. `pb-sync-reviewer` caught this.
- **`vi.spyOn(module, 'fn')` misses calls made inside that module.** The MCP conflict suite spied on `getPocketBase`, and the new `confirmUsersPrincipal` called the real one from inside `pocketbase-client.ts` and went to the network. Stub the new function too.
- **A type probe that errors on its own config reports nothing useful.** Setting `types: ["vitest/globals"]` made tsc stop at TS2688 before checking a file, and a grep for the test files' names came back empty, which looked like a clean pass. Read the raw output once before trusting a filtered one.

## A typecheck gate for the test suites (2026-11-10)

- **An untyped suite hides more than fixture drift.** Of the 208 root errors, two pointed at real problems. A `pb-sync-helpers` case passed because `it.each` spread each row into arguments. The index fetch got one object and failed page validation, so it never reached the malformed-or-duplicate check the test names. And `docker/pb_hooks/encryption-core.d.ts` declared `encryptRecord` with two parameters, while the JS takes three and needs the third.
- **`it.each` spreads each case array into arguments.** To pass a list as one argument, wrap it: `[[a, b]]`.
- **`vi.fn(impl)` survives `mockReset()` in the root suite's Vitest 5.** Put a mock's default in the factory's `impl` instead of re-applying `mockResolvedValue` after each reset. The reset then needs no value that the real function's type rejects.
- **`ReturnType<typeof vi.spyOn>` is untyped.** Declare `MockInstance<typeof window.addEventListener>`, and the recorded calls get real types.
- **A zero-parameter `vi.fn(() => x)` types every call as an empty tuple**, so `mock.calls[0][0]` fails. Give the implementation the parameters its caller passes.
- **Next's global types make `NODE_ENV` required on `ProcessEnv`** in any program that imports Next, tests included. A minimal child-process `env` has to carry it.
- **TypeScript infers a JS function's options from its destructuring defaults.** `startStaticExportServer` lost `csp`, which has no default, until a JSDoc `@param` named it. Fix the JSDoc, not the test.

## P1/P2 remediation (2026-11-14)

- **A preflight is not a compare-and-write.** Keep the version check and mutation in one server transaction and use a dedicated route so old servers fail closed. Preserve model hooks when writing.
- **A retry is not a new edit.** Read the current local task, replace queue IDs to invalidate captured snapshots, and preserve an old delete intent's timestamp. Explicit dismissal needs a durable copy of unsynced content.
- **Test the actual worker, not just its pure rules.** The default Chromium headless shell denied notification permission despite a grant. The full Chromium headless channel exercised real APIs; assert permission first, and distinguish an accepted request from an OS notification-center UI.
- **Publish the reset fence before waiting for the notification lock.** Otherwise an already-running worker can keep delivering while Reset Everything waits. A blocked DB open also needs to close a connection that arrives after abandonment.
- **Check generated files under the CI runtime.** Bun 1.3.14 and 1.4.4 renamed shadowed locals differently. Explicit local names kept this worker byte-identical without adding a dependency.
- **Measure every route after shared-code changes.** Sync code increased the auth callback's initial bundle even while optional Help code reduced the main routes. Keep budgets fixed and reduce eager work.

## PR #743 review follow-up (2026-11-14)

- **A wire-only timestamp increment can outrank a later queued snapshot.**
  Coalesce equal-version snapshots before CAS tie-breaking, and use the current
  same-version row when enqueue timestamps cannot establish insertion order.
- **Worker readiness has no failure deadline.** A notification pass holding the
  reset lock needs a bounded activation wait and a reset check before delivery.
- **An auxiliary reset marker must not gate deleting local data.** Cache Storage
  can fail independently of IndexedDB; keep marker writes best effort and base
  unlocking on verified local deletion.

## Dependency update and the audit gate (2026-11-17)

- **A red Security audit blocks every release.** Each deploy and publish workflow
  runs it first with `needs: audit`. Report a high finding as a release blocker
  and name the workflows it stops.
- **Check production scope under CI's bun, or walk the lockfile.** bun 1.3.14's
  `bun audit --prod` listed dev-only chains and bun 1.4.4's did not, so the local
  answer and CI's answer differed for the same lockfile.
- **No patched release means no update fixes it.** Read `first_patched_version`
  on the advisory before looking for an override.
- **bun skips every package named in `overrides`.** `bun update --latest` left
  four outdated packages alone. Raise the direct pin and the override together.
- **Read the changelog for anything on the auth or sync path.** PocketBase SDK
  0.29.0 clears the auth store on every 401 by default. A typecheck can't show a
  changed default.
- **A bundle budget turns a bump into a decision.** recharts 3.11.0 added 11.9 KB
  gzip to `/dashboard`. Measure with two builds that differ in one package.

## PocketBase SDK 0.29.0 (2026-11-17)

- **A fake of the SDK can't see the SDK change.** On 0.29.0 with no fix, web
  5,054 and MCP 544 tests passed. Keep one test per client that runs the real
  SDK with only `fetch` stubbed.
- **Find every read of shared state after a failed request.** The changelog
  named one risk. Reading the call sites found a second: `signOutEverywhere`
  reads the token's expiry after a 401.
- **Test the outcome, not the option.** A test that asserts
  `autoClearAuthStore(false)` was called still passes if the SDK renames the
  option. A test on the stored token fails.
- **A version with no upstream tag needs a diff, not a guess.** The SDK's repo
  had moved hosts. Source maps give a readable diff, and sorted minified
  statements show whether the shipped bundle matches it.

## Capture bar under the sticky topbar (2026-11-17)

- **An overlap can be doing a job.** The capture bar painted over the sticky
  topbar by accident, and that kept a focused input in view. Before removing an
  overlap, focus the thing and type into it at every scroll position.
- **One scroll offset is a coin toss.** The spec checked offset 700. The covered
  stretch moved with the date in the heading, so CI failed only on the widest
  dates. Sweep the whole scroll and report what covered what.
- **CI runs on UTC.** A Tuesday night push ran on Wednesday, the widest weekday.
  When a layout spec fails only in CI, check the date and the fonts before the
  diff.
- **`scroll-padding-top` and a sticky bar don't mix.** The bar's own controls sit
  inside the padding, so focusing search scrolled the page to the top. Put a
  `scroll-margin` on the target instead.
- **A scroll margin is a distance, not a behavior.** WebKit ignores it when a
  text field takes focus, and every browser ignores it when typing reveals the
  caret. Call `scrollIntoView` yourself, with `behavior: "instant"`, because the
  caret reveal cancels a smooth scroll.
- **A reveal on focus must skip a press.** The field is under the pointer
  already. Moving it mid-press drags the caret through the text.
- **Playwright's `click()` and `hover()` scroll a scroll margin into view.** A
  spec about a press went red for the tool's own scroll. Use `page.mouse` when
  the scroll position is what the spec measures.
- **A code review can predict a scroll bug but not confirm it.** One reviewer
  flagged the search jump from reading the CSS, and a browser run settled it.
  Another measured WebKit through the system web view when Playwright's wasn't
  installed.

## Docker image hardening (2026-11-19)

- **A digest pin ages without a diff.** The June `caddy:2-alpine` pin shipped
  45 Critical findings by November. Refreshing three digests cut Grype's count
  from 273 to 52. `apk add` installs new packages and leaves the base's old
  ones alone.
- **A major tag can move hours before you pin it.** `oven/bun:1` pointed at
  Bun 1.4.5 on its release day while `package.json` pinned 1.4.4. Resolve the
  digest of the exact version tag, then write it after the major tag.
- **A publish-only workflow step can still get a dry run.** Parse the YAML,
  write each `run` block to a file, and run it in a `linux/amd64` container with
  `bash --noprofile --norc -eo pipefail`. Mount the Docker socket when the step
  reads a local image.
- **A missing config can be a removed one.** Dependabot was deleted here on
  2026-01-05 (`d90821ca`). Check `git log --diff-filter=D` before proposing a
  tool the repo lacks.

## Usability audit fixes (2026-11-20)

- **An IME guard goes under the key gate, after `preventDefault`.** Returning
  before `preventDefault` let an Enter reported as keyCode 229 reach implicit
  submission in the drawer's form. A guard above every key check also broke
  the 229 Backspace some Android keyboards send. Swallow Enter first, then skip
  only the commit while composing, and leave a composing comma to the IME.
- **`scroll-margin` applies at every scroll container above the element.** A
  topbar-sized margin also offsets controls in inner scrollers, and in a short
  pinned stage it pushed 41 stops out of sight. Exempt scrollers the chrome
  can't cover. Page-level `scroll-padding` avoids this but moved where `/` lands.
- **The one-line `@custom-variant` takes a single condition.** For a media query
  list such as `a, b`, use the block form with `@slot`, then grep the built CSS
  for the emitted query.
- **Seeding through the capture bar leaves a scroll pending.** The matrix
  scrolls to the new card on a later frame, so reload before any check that
  scrolls or measures. It passed alone and failed only in the full suite.
- **Check a reviewer's DOM claim in the DOM.** The a11y review placed the edit
  drawer inside `main`. The built page has one `main`, and the dialog sits
  outside it. One `evaluate` settled it.
- **A flex-basis in a column sets the height.** `basis-48` on a row that turns
  into a column below `sm` made the phone sentence 192px tall for 42px of text.
  A basis meant for the row axis needs the same breakpoint prefix as `flex-row`.
- **A class-substring test can't fail on a prefix.** `"sm:basis-48"` contains
  `"basis-48"`, so `className.toContain` passed with the bug present. Use
  `toHaveClass`, which compares whole tokens.
- **A scroll margin taller than the chrome makes focus() scroll a visible
  control.** The browser's "is it visible" check uses the margin box, so closing
  a menu jumped the page. Size the margin from the chrome's measured height, and
  return focus with `preventScroll`. `restoreFocusOrMainContent` in
  `lib/focus-restoration.ts` already does that.
- **Grep `lib/README.md` before writing a helper.** It indexes every lib module.
  I wrote a second focus-restore helper before finding the one there.
- **A final-offset check misses a jump the browser undoes.** Chromium jumped the
  drawer's page 116px and put it back a frame later. Sample `scrollY` on every
  animation frame. Scroll events are the wrong signal: WebKit reports an offset
  it usually doesn't paint when a modal's scroll lock lifts.
- **The phone topbar tucks only once its scroll listener is attached.** Under
  load a park scroll can land before hydration, and the bar never tucks. Retry a
  step up and back down until `data-chrome-hidden` appears.
- **A layout floor tuned on macOS fonts can fail on CI's Linux fonts.** At
  1024x640 Linux's wider sans wrapped the intro's button onto its own line and
  left a pinned stage of 120px, while the Mac run measured 176px. Read CI's
  failure screenshot before reasoning about a layout failure that passes locally.
  When a size depends on text, measure it in the page instead of choosing a
  media-query constant.
- **A prediction that decides a layout mode must read the same in both modes.**
  The pinned-height prediction measures the stage's top, and block layout
  collapses margins where flex doesn't, so `main` became a flex column in both
  states. Otherwise the shell could pin, measure short, unpin, and measure tall.
- **Don't write inside a ResizeObserver callback to something that resizes what
  it watches.** The next delivery skips the shallower target and the browser
  raises "ResizeObserver loop completed with undelivered notifications", which
  the e2e console fixture treats as a failure. Defer the write a frame.
- **A green e2e job can carry a flaky test.** Playwright passes a job whose test
  failed and then passed on retry. #760's own run had the new strip test flaky,
  and it failed on main. Read each engine's HTML report for `flaky` outcomes
  before asking to merge, not just the check's status.
- **Wait for a layout decision instead of reading it a fixed frame later.** The
  shell decides a frame or more after a resize or a change above the stage, and
  WebKit on Linux took about 100ms to apply `setViewportSize`. Resize until
  `innerHeight` matches, then `expect.poll` for the state.
- **Budget a long Tab walk by its CI duration, not its local one.** 120 presses
  at about 240ms each ran 28.2 to 29.6 seconds in CI's WebKit against the 30s
  default, then timed out on a run 15% slower. Compare each new test's report
  duration to its timeout, and set `test.setTimeout` when it passes 70%.

## Commitment gates (2026-11-21)

- **A required check gates nothing while a bypass exists.** #759 merged four
  seconds before its required `test` check finished, through the admin bypass
  that code-owner review forced on every owner PR. Adding more required checks
  wouldn't have stopped it. Turning off the unsatisfiable rule and emptying the
  bypass list did.
- **Read the failure artifact before naming a flake's cause.** The
  `review-remediation` flake was logged as "reads IndexedDB once without
  polling". The failed attempt's screenshot showed the card title as "Draft
  protectionSave this without Enter": the drawer's 50ms title autofocus took
  the fill. A poll would have kept failing and hidden nothing; reading the
  screenshot took a minute.
- **Each engine names a cancelled load differently.** Chromium says
  `net::ERR_ABORTED`, Firefox `NS_BINDING_ABORTED`, and WebKit text containing
  "cancelled". A filter that knows only one of them fails whenever a
  navigation cancels a prefetch in the others.
- **Make a check and the flow it judges agree in the same PR.** The release
  command titled its PRs "Release vX.Y.Z", so the new `pr-shape` rule would
  have failed the next release. Grep for every producer of what a new check
  inspects before shipping the check.

## Repeated mistakes made impossible (2026-11-22)

- **Put the decision in the transaction that writes.** It was the most repeated
  bug here. A screen that counts, then calls a writer that clears, will lose
  data. Hand the writer the limit and let it count.
- **A catch that returns null turns unknown into empty.** The #531 refactor did
  that to sign-out, and the next `if` read it as permission.
- **Prove a check can fail before you trust it.** A suite passed while three
  files never ran, and two engine cases passed because their mocks threw.
  Replay the past bug, and require every file to report.
- **A comment that says "must" is a check nobody runs.** Several such comments
  were false when checked. Encode the rule, then delete the sentence.
- **A field list copied by hand drifts.** Derive it from the type, the schema,
  or the stylesheet, or make the compiler demand every entry.
- **Measure why an old test passed before you describe it.** Reading gave the
  wrong cause for one of the engine cases. A probe gave the right one.
- **Squash-merged stacks need a rebase.** Simulate the squash order before you
  hand over a merge order. A clean merge test doesn't show it.

## 2026-11-22: main-commit guard

- **A guard on command text needs tests for each spelling.** Matching `git commit` missed `git -c ... commit`. Test blocked and allowed cases against real repositories, and read the branch where the command runs, which `-C` can move.
- **Decode shell quoting by its rules.** Deleting quote characters broke paths that contain them and let commits onto main. Fuzz a decoder against Bash itself.

## 2026-11-26: MCP dispatcher routing

- **Coverage can't show which tools a test dispatches.** A registry entry that passes its handler by reference, such as `createToolRunner('complete_task', handleCompleteTask)`, runs when `index.ts` loads. It reads as covered even if no test ever calls that tool, so only the arrow-wrapped entries showed as gaps. Check which tests call each tool before calling it covered.
- **`tsc` accepts a tool wired to a compatible handler.** `complete_task` wired to `handleDeleteTask` compiled and passed every other test, because its args fit the `{ id, dryRun? }` parameter. `dispatcher-routing.test.ts` now pins each tool to its handler.

## 2026-11-27: MCP server on SDK v2 (#801 to #809)

- **Dropping a dependency can orphan root `overrides`.** Swapping the v1 SDK out removed its Express and Hono stack, and `dependency-pins.test.ts` fails on any override whose target isn't installed. Remove those overrides and their assertions in `security-hardening-scripts.test.ts` in the same PR, and count them toward the 15-file limit.
- **Model-facing text must hold for every client.** The drafted instructions said "expect the client to ask the user to confirm." A client without form elicitation never asks, so a model that trusted the line could skip asking the user. Write instructions and skills that stay true when a client lacks a capability.
- **On 2026-07-28, each request declares its own capabilities.** A retry can carry a decline and drop form elicitation in the same request. Read the answer before choosing a no-elicitation fallback, or a decline turns into a delete.
- **A `requestState` codec's `bind` sees the request context, not its params.** Check fields like the tool name in the handler.
- **Tamper a signed payload, not a signature's last character.** A 32-byte MAC encodes to 43 base64url characters, so flipping the last one between `A` and `B` can change only padding bits and still verify. That made a tamper test flaky.
- **A guard test whose behavior already exists proves its red by mutation.** Break the code on a scratch copy or a temporary edit, show the failure, then revert. A test that has never failed is unproven.
- **Redirect a real dependency instead of adding a test-only parameter.** A pass-through `vi.mock` that hands the SDK's `loadSkills` a different root kept the missing-folder red honest. A root argument that `loadGsdSkills()` didn't accept yet would have been ignored, and the red would have failed for the wrong reason.
- **Vitest captures `console.warn`.** A spy on `process.stderr.write` doesn't see it. The SDK's default skill warning was a bare `console.warn`; `onWarning` routes it to the server's JSON logger.
- **`npm pack --dry-run --json` changed shape.** npm 10, which ships with Node 22 on CI, prints an array. npm 12 prints an object keyed by package name. A test that parses it handles both.
- **A new server capability updates the discovery card.** #808 added `resources` for skills, and `/.well-known/mcp/server-card.json` kept `"resources": false` because its test never checked that key. The card test now ties `resources` to the package's `skills/` folder.

## 2026-12-15: dependency update

- **jsdom 31 behaves more like a browser, and tests written against the gaps fail.** It ships `matchMedia` over a 1024x768 viewport, so `(height < 56rem)` matched and the Today strip started collapsed in 21 tests. It also applies `<style>` rules with `!important` and custom properties, so a `toHaveStyle` check on an inline value the stylesheet overrides now fails. Read each failure as "what would a browser do" before holding jsdom back.
- **bun 1.4.5 leaves the other libc's binaries in `node_modules`.** Once sharp 0.35.6 declared `libc`, bun stopped installing the musl packages on glibc but didn't prune the old copies, and `license:check` reads `node_modules`, so it rejected a version the lock no longer holds. Compare `node_modules/@img/*` with `bun.lock` and remove the strays.
- **The libvips license exceptions are keyed by version.** A sharp bump moves `@img/sharp-libvips-*`, and all ten entries in `scripts/license-policy.json` move with it.
- **Measure a bundle change against a build of main, not the baseline file.** Main sat 1 to 4 KB over `bundle-budget.json` inside the allowance, so the baseline alone overstated what the update added.

## 2026-12-19: reminder actions

- **Playwright can't click a real notification.** Headless Chromium keeps no notification for `getNotifications()` to return, so a `NotificationEvent` can't be built either. Dispatch an `ExtendableEvent` named `notificationclick` with `action` and `notification` attached: the shipped listener runs in the real worker.
- **A script-built event gets two refusals a real click doesn't.** `waitUntil` throws "script constructed ExtendableEvent", and `clients.openWindow` and `focus` reject as not allowed. A test must expect those two and fail on anything else.
- **Turbopack removes a bare `navigator.serviceWorker` check.** Next 16.5.2 knows `navigator.serviceWorker` as a built-in object and treats it as always present. `const worker = navigator.serviceWorker; if (!worker) return;` reached the export with the `if` gone, and the matrix failed to mount where the property is missing. Test `"serviceWorker" in navigator` first, as `pwa-register.tsx` does. Vitest never runs Turbopack, so only the export e2e suite sees it: its fixture deletes the property for most specs.
- **Run the specs you didn't write on the export before you commit.** The unit suite, the browser journeys, and the new spec all passed while 13 older e2e tests failed on that missing check.
- **WebKit logs an error when a page leaves during a Cache Storage call.** The line is `Cache API operation failed: Context is stopped`, and the e2e error guard fails the test on it. A cache read on every matrix mount failed 3 of 227 WebKit tests. The hook now reads at mount only where a service worker exists and notifications are allowed. No spec outside the two Chromium-only reminder specs grants that permission.
- **Four `toast-undo-key` specs fail on this Mac's WebKit on main too.** Undo never takes focus after Alt+T and Tab. Twelve of 12 runs failed on a build of `28c1aa44`.
- **`cache.delete()` is a claim.** It resolves true for one caller. Two windows held on the same 20 records each called delete, and exactly 20 deletes won.
- **Specs on `channel: 'chromium'` can fail on the dev server.** Full Chromium asks for `/favicon.ico`, `next dev` answers 404, and the runtime-error guard fails the test. The export runs didn't hit it, and CI runs the export.
- **`MatrixPage.openEditDrawer` fails at 320 px.** Its `.first()` picks the hover-only button, which the phone layout hides. Use `getByRole("button", { name: "Edit task" })` on the card.
- **A module that the shared layout and one page both import lands in the shared chunk.** `display.ts` needs only `reminderButtons` from `reminder-actions.ts`. Every route still paid about 440 bytes gzip, and that includes the plan and record code only the matrix hook calls.

## 2026-12-24: WebKit focus walk timeout

- **Time the frames before you raise a timeout.** #762 gave this walk 60 seconds when it took 29. A month later it took 38, and slower runners needed 67. One slow frame per press was the whole cost: WebKit on Linux repaints box shadows when a tooltip opens, about 220ms against 27ms with shadows off.
- **A failed report holds the numbers.** The retry's `trace.zip` lists every call with its duration, and `index.html` embeds each test's time. Three failed runs showed the same 1.6 times slowdown on every walk, which pointed at the runner and away from the change under test.
- **Playwright's WebKit runs on Arch through Podman.** `mcr.microsoft.com/playwright:v<version>-noble` with the checkout mounted read-only runs `playwright.export.config.ts` against a built `out/`. `--cpus 1.5` reproduced the CI timeout.
