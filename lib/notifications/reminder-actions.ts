import type { TaskRecord } from "@/lib/types";
import { CONTROL_CACHE } from "./coordination";

export type ReminderActionKind = "open" | "complete" | "snooze";

/** What one reminder click asks the app to do. `at` is the click time in epoch milliseconds. */
export interface ReminderAction {
  taskId: string;
  kind: ReminderActionKind;
  at: number;
}

export interface ReminderButton {
  action: "complete" | "snooze";
  title: string;
}

interface ClickWindow {
  url: string;
  focus: () => Promise<unknown>;
  postMessage: (message: unknown) => void;
}

/** The parts of the service worker scope a notification click uses. It holds no IndexedDB. */
export interface ClickContext {
  registration: { scope: string };
  clients: {
    matchAll: (options: { type: "window"; includeUncontrolled: boolean }) => Promise<readonly ClickWindow[]>;
    openWindow: (url: string) => Promise<unknown>;
  };
  caches: { open: (name: string) => Promise<{ put: (key: string, response: Response) => Promise<void> }> };
}

/** The page's side of the control cache. `delete` resolves true only for the caller that removed the entry. */
export interface PendingActionStorage {
  open: (name: string) => Promise<{
    keys: () => Promise<readonly Request[]>;
    match: (key: Request) => Promise<Response | undefined>;
    delete: (key: Request) => Promise<boolean>;
  }>;
}

/** Tells an open matrix window to look in the control cache. The message carries no task and no action. */
export const REMINDER_ACTION_MESSAGE = "gsd:reminder-action";

/** What the app does with one action, decided from the task as stored now. */
export type ReminderPlan =
  | { do: "nothing" | "open" | "complete" }
  | { do: "snooze"; minutes: number }
  | { do: "tell"; message: string };

const PENDING_PATH = "/.gsd-reminder-action/";
/** The matrix, as a path in the app and as a URL under the worker's scope. */
export const MATRIX_ROUTE = "/";
/** The sign-in popup loads its callback page here. It has a sign-in to finish, so a click leaves it alone. */
export const AUTH_ROUTE = "/auth/";
const MS_PER_MINUTE = 60_000;
const SNOOZE_MINUTES = 60;
/** A click is acted on only while it is fresh. A cold start takes seconds. */
const FRESH_FOR_MS = 5 * MS_PER_MINUTE;

const REMINDER_BUTTONS: ReminderButton[] = [
  { action: "complete", title: "Complete" },
  { action: "snooze", title: "Snooze 1 hour" },
];

/**
 * The buttons a reminder carries: as many as `Notification.maxActions` says the
 * browser draws, and none where the browser doesn't report a count.
 */
export function reminderButtons(maxActions: unknown): ReminderButton[] {
  const drawn = typeof maxActions === "number" && maxActions > 0 ? maxActions : 0;
  return REMINDER_BUTTONS.slice(0, drawn);
}

/**
 * What a notification click asks for, or null when the notification isn't a
 * task reminder. A click on the body, or on a button this build doesn't know,
 * only opens the task.
 */
export function readReminderClick(button: unknown, data: unknown, at: number): ReminderAction | null {
  const taskId = (data as { taskId?: unknown } | null | undefined)?.taskId;
  if (typeof taskId !== "string" || taskId === "") return null;
  const kind = button === "complete" || button === "snooze" ? button : "open";
  return { taskId, kind, at };
}

function isReminderAction(value: unknown): value is ReminderAction {
  const record = value as Partial<ReminderAction> | null;
  return typeof record?.taskId === "string" && record.taskId !== "" &&
    (record.kind === "open" || record.kind === "complete" || record.kind === "snooze") &&
    typeof record.at === "number";
}

/** Leaves the action in the control cache for the app. False when the cache refuses it. */
async function leaveReminderAction(storage: ClickContext["caches"], action: ReminderAction): Promise<boolean> {
  try {
    const cache = await storage.open(CONTROL_CACHE);
    const key = `${PENDING_PATH}${action.at}-${action.kind}-${encodeURIComponent(action.taskId)}`;
    await cache.put(key, new Response(JSON.stringify(action)));
    return true;
  } catch {
    // Without the record the app has nothing to act on. The click still shows the app.
    return false;
  }
}

async function focusWindow(target: ClickWindow): Promise<void> {
  try {
    await target.focus();
  } catch {
    // A browser may refuse the focus. The window still gets its message.
  }
}

/**
 * The service worker's whole answer to a notification click. It writes no task
 * and no sync row. It leaves what the click asked for in the control cache and
 * brings up an app window, where the app does the work (ADR 0025).
 */
export async function handleReminderClick(
  worker: ClickContext,
  click: { action: unknown; data: unknown },
  now = Date.now()
): Promise<void> {
  const { scope } = worker.registration;
  const windows = (await worker.clients.matchAll({ type: "window", includeUncontrolled: true }))
    .filter((candidate) => candidate.url.startsWith(scope));
  const action = readReminderClick(click.action, click.data, now);
  const left = action !== null && await leaveReminderAction(worker.caches, action);

  // matchAll lists the most recently focused window first. A window's URL is the
  // one it was created with, and the app changes views without loading a page,
  // so the URL doesn't say what the window shows. Any app window takes the
  // action: off the matrix, the app goes there itself (useReminderClickRoute).
  const popup = `${scope}${AUTH_ROUTE.slice(1)}`;
  const target = left ? windows.find((candidate) => !candidate.url.startsWith(popup)) : windows[0];
  if (!target) {
    await worker.clients.openWindow(MATRIX_ROUTE);
    return;
  }
  await focusWindow(target);
  if (left) target.postMessage({ type: REMINDER_ACTION_MESSAGE });
}

/**
 * Takes every pending action out of the control cache, oldest first. The
 * delete is the claim, so an action reaches one window and is never replayed.
 */
export async function takeReminderActions(storage: PendingActionStorage): Promise<ReminderAction[]> {
  const cache = await storage.open(CONTROL_CACHE);
  const pending = (await cache.keys()).filter((key) => new URL(key.url).pathname.startsWith(PENDING_PATH));
  const taken = await Promise.all(pending.map(async (key) => {
    const response = await cache.match(key);
    if (!response || !(await cache.delete(key))) return null;
    const record: unknown = await response.json().catch(() => null);
    return isReminderAction(record) ? record : null;
  }));
  return taken.filter((action) => action !== null).sort((a, b) => a.at - b.at);
}

/**
 * Decides what one action does. The plan never toggles. Complete on a completed
 * task changes nothing, and so does Snooze on a task snoozed that long. Acting
 * twice is the same as acting once. A task that is gone creates nothing.
 */
export function planReminderAction(action: ReminderAction, task: TaskRecord | undefined, now: number): ReminderPlan {
  if (now - action.at > FRESH_FOR_MS) return { do: "nothing" };
  if (!task || task.savedAt) return { do: "tell", message: "That task is no longer on the matrix." };
  if (action.kind === "open") return { do: "open" };
  if (task.completed) return { do: "tell", message: "That task is already complete." };
  if (action.kind === "complete") return { do: "complete" };

  // The hour runs from the click, so a slow start doesn't lengthen the snooze.
  const until = action.at + SNOOZE_MINUTES * MS_PER_MINUTE;
  if (task.snoozedUntil && Date.parse(task.snoozedUntil) >= until) {
    return { do: "tell", message: "That task is already snoozed." };
  }
  return { do: "snooze", minutes: Math.min(SNOOZE_MINUTES, Math.ceil((until - now) / MS_PER_MINUTE)) };
}
