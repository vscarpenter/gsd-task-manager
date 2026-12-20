---
name: sw-cache
description: Service worker multi-cache strategy. Loads when editing SW code or PWA registration.
paths:
  - public/sw.js
  - public/sw-*.js
  - lib/sw-cache-logic.ts
  - components/pwa-register.tsx
  - public/manifest.json
---

## Cache Architecture (ADR 0012)

Three purpose-specific caches with distinct strategies:

| Cache name | Contents | Strategy | Lifecycle |
|---|---|---|---|
| `gsd-immutable-v1` | content-hashed `/_next/static/*` assets | cache-first | FIFO-pruned at 60 entries, survives deploys |
| `gsd-pages-v{version}` | HTML + RSC flight data | network-first | rotated on deploy |
| `gsd-runtime-v{version}` | an allowlist: `/manifest.json`, `/theme-init.js`, `/favicon.svg`, and `/icons/` | cache-first | rotated on deploy |
| `gsd-control-v1` | content-free reset marker for background reminders, and pending reminder actions (a task id, a button, and a click time) | local control state, never a fetch cache | survives deploy; successful wipe clears the marker; the matrix deletes each action as it takes it |

## Files

- `public/sw.js`: the runtime SW, which loads the cache logic with `importScripts()`.
- `lib/sw-cache-logic.ts`: the **canonical source** for the cache routing functions. Edit only this file.
- `public/sw-cache-logic.js`: generated from the TypeScript by `node scripts/generate-sw-cache-logic.cjs`. Never edit it by hand. `tests/data/sw-cache-logic-generated.test.ts` fails when the committed copy drifts, and the fix is to rerun the generator and commit its output.
- `components/pwa-register.tsx`: SW registration.

## Cache Version

Every build rotates the pages and runtime caches on its own. `public/sw.js` keeps the placeholder `const CACHE_VERSION = 'dev';`, and `scripts/build-static-export.sh` stamps the build's version into `out/sw.js` with `scripts/update-sw-version.cjs`. Never commit a real version to `public/sw.js`: the stamp fails the build when the placeholder is missing. The immutable cache is content-hashed and does not need a version.

## Periodic reminders (ADR 0022)

`public/sw-notifications.js` is generated from `lib/notifications/worker-entry.ts`
and its canonical reminder/database/coordination dependencies. Run
`node scripts/generate-sw-notifications.cjs` after changing those sources;
commit the generated copy. The drift test also loads it as a classic worker.
Page, worker and reset share a Web Lock. Publish the durable reset marker before
waiting for that lock, so an active worker stops between deliveries. Keep
`gsd-control-v1` in `shouldDeleteCache` across cache-version rotations.

## Reminder clicks (ADR 0025)

The `notificationclick` listener calls `handleReminderClick`, which the same
generated file exports. A click never writes a task in the worker. It leaves
what the click asked for in `gsd-control-v1` and shows an app window, and the app
does the work. Don't add a task write or a URL parameter to that path. Don't pick
a window by its URL either: the worker sees the URL a window was created with,
and the app changes views without loading a page.
