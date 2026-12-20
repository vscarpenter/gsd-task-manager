# 0025: The app acts on a reminder click

| Field | Value |
|---|---|
| Date | 2026-12-19 |
| Status | Accepted |
| Deciders | Vinny Carpenter (approved the feature and its two rules), Claude Code (mechanism and implementation) |
| Related | ADR 0012 (cache layers), ADR 0022 (periodic reminders), `lib/notifications/README.md` |

## Context

A click on a web reminder only focused a window or opened `/`. The iPhone and
Android apps open the task, and their reminders carry Complete and Snooze 1 hour
buttons. The owner approved the same for the web on one condition: the service
worker writes no tasks.

Three facts shaped the design.

- Completing a task is more than one write. The app writes the task and its
  sync row in one Dexie transaction, creates a recurring task's next instance,
  and offers Undo. A worker that completed tasks would need its own copy of
  those rules.
- Anyone can make a link. If a URL could complete a task, any page, email, or
  bookmark could change a person's data.
- Browsers differ. Chromium draws two notification buttons, and Safari draws
  none. MDN's compatibility data lists Firefox support from version 152. Only
  Chromium offers periodic background sync, so only it runs the worker of
  ADR 0022.

## Decision

Two rules hold for every reminder click.

1. One writer. A notification click never writes a task or a sync row in the
   service worker. Complete and Snooze run in the app, through the handlers a
   tap on a card uses. (The worker's background reminder check still marks a
   reminder as sent, as it did before this change.)
2. A URL never changes a task. This feature reads nothing from the URL, so a
   link can't complete, snooze, or open a task.

### What the worker does

`public/sw.js` passes `notificationclick` to `handleReminderClick` in
`lib/notifications/reminder-actions.ts`. That function writes one record,
`{ taskId, kind, at }`, to the control cache `gsd-control-v1` under
`/.gsd-reminder-action/`. `kind` is `open`, `complete`, or `snooze`, and `at`
is the click time. The record holds no title and no task content.

The worker then shows the app. It focuses the app window used last and posts
`{ type: "gsd:reminder-action" }`. That message names no task. With no app
window, the worker opens `/`.

The worker can't tell which view a window shows. A window's URL, as the worker
sees it, is the one the window was created with, and the app changes views
without loading a page. A first build picked "the matrix window" by that URL.
A window opened on the matrix and moved to Settings then got a message nothing
heard, and the click did nothing. So the worker picks no view. It passes over
one window only, the sign-in popup, which loads its callback page under
`/auth/` and has a sign-in to finish.

### What the app does

`useReminderClickRoute` runs in `AppShell`, which every view but the sign-in
popup uses. When the worker's message arrives in a window that shows another view, it goes to the matrix, as a tap on
the rail would. It leaves a view with a dialog open where it is, because that
dialog may be a sign-in, an import, or a reset in progress. The action then
waits for the matrix, for as long as the click stays fresh.

`useReminderActions` runs when the matrix mounts and when the worker's message
arrives. Its runs go one at a time, so a second click reads what the first one
wrote. At mount it reads the cache only where a service worker exists and
notification permission is granted. No reminder can be clicked without both.
The worker's message always triggers a read.

The hook takes each record by deleting it. `Cache.delete` resolves true for
one caller only, so one window acts on a record, once. The hook then reads the
task from Dexie, and `planReminderAction` decides from the stored row.

| The click asked for | The stored task | What the app does |
|---|---|---|
| Open | On the matrix | Opens the task inspector. If a dialog is open, a toast names the task. |
| Complete | Open | Calls the matrix's `handleToggle(task, true)`, with its Undo. |
| Complete or Snooze | Already complete | Says "That task is already complete." and writes nothing. |
| Snooze | Open | Calls `handleSnooze` for the minutes left until one hour after the click. |
| Snooze | Snoozed at least that long | Says "That task is already snoozed." and writes nothing. |
| Anything | Missing, in Trash, archived, or Saved | Says "That task is no longer on the matrix." and creates nothing. |
| Anything | The click is over five minutes old | Nothing. |

Complete always passes `true`, so it can't toggle a task back to open. A
reminder carries the id of the task it was shown for. A recurring task's next
instance has a new id, so an old reminder can't reach it. The snooze hour runs
from the click, so two Snooze clicks never add up to two hours.

### Buttons

`reminderButtons` reads `Notification.maxActions` and returns that many
buttons: Complete first, then Snooze 1 hour. A browser that reports no count
gets none. The `new Notification()` fallback rejects buttons, so it never
receives them. The weekly sweep reminder has no task and gets none.

### Threats considered

- A link, a bookmark, or another site's page. The feature reads nothing from
  the URL, so there is nothing to forge.
- A message from another origin. The hook listens on `navigator.serviceWorker`,
  where only this origin's worker can post. The message carries no task, so a
  forged one could only make the page read its own cache.
- A forged record. Cache Storage is same-origin. Script that can write there
  can already call the app's own task functions.
- A forged click. The browser fires `notificationclick` only for a notification
  this origin showed. The app subscribes to no push service, and its `push`
  handler builds options without `actions`.
- A replay, a reload, or a second window. The delete is the claim, and the plan
  changes nothing when the work is already done.
- A stale click. The app drops a record older than five minutes.

## Consequences

| Browser | Reminders | Buttons | A click on the reminder |
|---|---|---|---|
| Chromium (Chrome, Edge, an installed app, Android) | App open, and app closed at the browser's pace | Complete and Snooze 1 hour | Opens the task |
| Firefox | App open | From version 152, per MDN. Not tested here. | Opens the task. Not tested here. |
| Safari (macOS, and a Home Screen app on iOS) | App open | None | Opens the task. Not tested here. |

Only desktop Chromium 160 ran these paths.

- This change adds no help text and no release note, so no copy promises
  buttons.
- An action waits for the matrix. If the browser can't open a window, the
  record stays in the cache. The next matrix mount acts on it within five
  minutes of the click and drops it after that.
- Sign-out and Reset Everything delete every `gsd-` cache
  (`lib/browser-cache.ts:clearAppCaches`), and a pending record goes with them.
  A click made just before either one does nothing.
- If a person takes permission away while a click waits for a cold start, the
  record stays until permission returns, a sign-out, or a reset.
- The `new Notification()` fallback still only focuses its own window on a
  click.
- A tab that loaded before this release has no listener. It acts on a click
  after its next reload, while the click is fresh.
- The snooze ends one hour after the click. An action applied three minutes
  late snoozes for 57 minutes, and the toast says so.

`tests/data/reminder-actions.test.ts` covers the worker, the record, the plan,
and the shipped `sw.js` listener. `tests/data/use-reminder-actions.test.ts` runs
the hook against a real Dexie database. `tests/e2e/reminder-actions.spec.ts`
runs the shipped listener in Chromium's real worker. No test clicks a real
notification: headless Chromium keeps none to click.

## Alternatives rejected

- The worker completes the task in IndexedDB. That is a second writer with no
  recurrence, no Undo, and its own copy of the sync rules.
- A URL such as `/?task=<id>&do=complete`. Any link could then change a task.
- A one-time token in the URL, checked against a stored record. The record
  alone already delivers the action, without a new URL surface.
- `postMessage` with the action for open windows, and a record only for cold
  starts. That is two delivery paths to keep idempotent.
- `WindowClient.navigate()` to move an open window to the matrix. It can
  discard unsaved work, and it can land on the sign-in popup.
- A new IndexedDB store for pending actions. It needs a schema version, and the
  control cache already survives deploys.
