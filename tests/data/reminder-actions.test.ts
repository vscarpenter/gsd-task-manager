import { readFileSync } from "node:fs";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockTask } from "@/tests/fixtures";
import { clearAppCaches } from "@/lib/browser-cache";
import { getDb } from "@/lib/db";
import { runBackgroundNotifications, type BackgroundContext } from "@/lib/notifications/background";
import { showSweepReminder, showTaskNotification } from "@/lib/notifications/display";
import {
  handleReminderClick,
  planReminderAction,
  readReminderClick,
  reminderButtons,
  takeReminderActions,
  REMINDER_ACTION_MESSAGE,
  type ClickContext,
} from "@/lib/notifications/reminder-actions";

const ORIGIN = "https://gsd.test";
const CLICKED_AT = Date.parse("2026-12-19T10:00:00Z");
const REMINDER = { taskId: "task-1", dueDate: "2026-12-19T10:15:00Z" };

/** One named cache with the Cache API's contract: delete() is true only for the caller that removed the entry. */
function createControlCache() {
  const entries = new Map<string, Response>();
  const href = (key: string | Request) => new URL(typeof key === "string" ? key : key.url, ORIGIN).href;
  const cache = {
    put: vi.fn(async (key: string | Request, response: Response) => { entries.set(href(key), response); }),
    match: vi.fn(async (key: string | Request) => entries.get(href(key))?.clone()),
    keys: vi.fn(async () => [...entries.keys()].map((url) => new Request(url))),
    delete: vi.fn(async (key: string | Request) => entries.delete(href(key))),
  };
  const storage = { open: vi.fn(async (_name: string) => cache) };
  return { entries, cache, storage };
}

function appWindow(path: string, origin = ORIGIN) {
  return { url: `${origin}${path}`, focus: vi.fn(async () => undefined), postMessage: vi.fn() };
}

function createWorker(windows: ReturnType<typeof appWindow>[] = [], control = createControlCache()) {
  const openWindow = vi.fn(async (_url: string) => null);
  const worker: ClickContext = {
    registration: { scope: `${ORIGIN}/` },
    clients: { matchAll: vi.fn(async () => windows), openWindow },
    caches: control.storage,
  };
  return { worker, openWindow, control };
}

describe("reminder buttons", () => {
  it("offers Complete and Snooze 1 hour where the browser draws two buttons", () => {
    expect(reminderButtons(2)).toEqual([
      { action: "complete", title: "Complete" },
      { action: "snooze", title: "Snooze 1 hour" },
    ]);
  });

  it("offers only what the browser draws", () => {
    expect(reminderButtons(1)).toEqual([{ action: "complete", title: "Complete" }]);
    expect(reminderButtons(3)).toHaveLength(2);
  });

  it.each([undefined, null, 0, -1, Number.NaN, "2"])("offers none when maxActions is %s", (maxActions) => {
    expect(reminderButtons(maxActions)).toEqual([]);
  });
});

describe("reading a reminder click", () => {
  const data = REMINDER;

  it.each([
    ["", "open"],
    ["complete", "complete"],
    ["snooze", "snooze"],
  ] as const)("reads button %j as %s", (button, kind) => {
    expect(readReminderClick(button, data, CLICKED_AT)).toEqual({ taskId: "task-1", kind, at: CLICKED_AT });
  });

  it.each([undefined, null, "delete", 7])("opens the task for the unknown button %j", (button) => {
    expect(readReminderClick(button, data, CLICKED_AT)?.kind).toBe("open");
  });

  it.each([undefined, null, "task-1", {}, { taskId: "" }, { taskId: 7 }])(
    "reads no task from notification data %j",
    (notTaskData) => {
      expect(readReminderClick("complete", notTaskData, CLICKED_AT)).toBeNull();
    }
  );
});

describe("a reminder click in the worker", () => {
  it("leaves the action for the app and opens the matrix when no window is open", async () => {
    const { worker, openWindow, control } = createWorker();

    await handleReminderClick(worker, { action: "complete", data: REMINDER }, CLICKED_AT);

    expect(control.storage.open).toHaveBeenCalledWith("gsd-control-v1");
    expect(openWindow).toHaveBeenCalledExactlyOnceWith("/");
    expect(await takeReminderActions(control.storage)).toEqual([{ taskId: "task-1", kind: "complete", at: CLICKED_AT }]);
  });

  // A window's URL is the one it was created with. The app changes views without loading a page,
  // so that URL doesn't say what the window shows now. The worker takes the window used last, and
  // the app goes to the matrix itself (useReminderClickRoute).
  it("focuses the window used last and nudges it, whatever route its URL names", async () => {
    const settings = appWindow("/settings/");
    const matrix = appWindow("/?highlight=abc#top");
    const { worker, openWindow, control } = createWorker([settings, matrix]);

    await handleReminderClick(worker, { action: "snooze", data: REMINDER }, CLICKED_AT);

    expect(settings.focus).toHaveBeenCalledOnce();
    expect(settings.postMessage).toHaveBeenCalledExactlyOnceWith({ type: REMINDER_ACTION_MESSAGE });
    expect(matrix.focus).not.toHaveBeenCalled();
    expect(matrix.postMessage).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
    expect(await takeReminderActions(control.storage)).toEqual([{ taskId: "task-1", kind: "snooze", at: CLICKED_AT }]);
  });

  it("opens the matrix in a new window when the only windows are other sites or the sign-in popup", async () => {
    const popup = appWindow("/auth/callback/?code=abc");
    const elsewhere = appWindow("/", "https://other.test");
    const { worker, openWindow } = createWorker([elsewhere, popup]);

    await handleReminderClick(worker, { action: "", data: REMINDER }, CLICKED_AT);

    expect(openWindow).toHaveBeenCalledExactlyOnceWith("/");
    for (const untouched of [popup, elsewhere]) {
      expect(untouched.focus).not.toHaveBeenCalled();
      expect(untouched.postMessage).not.toHaveBeenCalled();
    }
  });

  // The popup loads its callback page, so its URL does name it. It has a sign-in to finish.
  it("passes over the sign-in popup for the app window behind it", async () => {
    const popup = appWindow("/auth/callback/?code=abc");
    const dashboard = appWindow("/dashboard/");
    const { worker, openWindow } = createWorker([popup, dashboard]);

    await handleReminderClick(worker, { action: "complete", data: REMINDER }, CLICKED_AT);

    expect(dashboard.focus).toHaveBeenCalledOnce();
    expect(dashboard.postMessage).toHaveBeenCalledExactlyOnceWith({ type: REMINDER_ACTION_MESSAGE });
    expect(popup.focus).not.toHaveBeenCalled();
    expect(popup.postMessage).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("asks for every window, including one the worker doesn't control yet", async () => {
    const { worker } = createWorker([appWindow("/")]);

    await handleReminderClick(worker, { action: "", data: REMINDER }, CLICKED_AT);

    expect(worker.clients.matchAll).toHaveBeenCalledExactlyOnceWith({ type: "window", includeUncontrolled: true });
  });

  // The control cache also holds the reset marker. A task id can't name its way out of the pending path.
  it("keeps the record inside the pending path, whatever the task id holds", async () => {
    const taskId = "x/../../.gsd-reset-pending";
    const { worker, control } = createWorker();

    await handleReminderClick(worker, { action: "complete", data: { taskId } }, CLICKED_AT);

    expect([...control.entries.keys()]).toEqual([expect.stringContaining(`${ORIGIN}/.gsd-reminder-action/`)]);
    expect(await takeReminderActions(control.storage)).toEqual([{ taskId, kind: "complete", at: CLICKED_AT }]);
  });

  it("still nudges the matrix window when the browser refuses to focus it", async () => {
    const matrix = appWindow("/");
    matrix.focus.mockRejectedValueOnce(new Error("Not allowed to focus a window."));
    const { worker } = createWorker([matrix]);

    await handleReminderClick(worker, { action: "complete", data: REMINDER }, CLICKED_AT);

    expect(matrix.postMessage).toHaveBeenCalledExactlyOnceWith({ type: REMINDER_ACTION_MESSAGE });
  });

  it("only shows the app for a notification that names no task", async () => {
    const settings = appWindow("/settings/");
    const { worker, openWindow, control } = createWorker([settings]);

    await handleReminderClick(worker, { action: "", data: undefined }, CLICKED_AT);

    expect(control.cache.put).not.toHaveBeenCalled();
    expect(settings.focus).toHaveBeenCalledOnce();
    expect(settings.postMessage).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();

    const alone = createWorker();
    await handleReminderClick(alone.worker, { action: "", data: undefined }, CLICKED_AT);
    expect(alone.openWindow).toHaveBeenCalledExactlyOnceWith("/");
  });

  it("only shows the app when the action can't be left for it", async () => {
    const matrix = appWindow("/");
    const { worker, openWindow, control } = createWorker([matrix]);
    control.cache.put.mockRejectedValueOnce(new Error("QuotaExceededError"));

    await handleReminderClick(worker, { action: "complete", data: REMINDER }, CLICKED_AT);

    expect(matrix.focus).toHaveBeenCalledOnce();
    expect(matrix.postMessage).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });
});

describe("taking pending reminder actions", () => {
  async function leave(control: ReturnType<typeof createControlCache>, action: string, taskId: string, at: number) {
    await handleReminderClick(createWorker([], control).worker, { action, data: { taskId } }, at);
  }

  it("hands each action over once, oldest first", async () => {
    const control = createControlCache();
    await leave(control, "snooze", "task-2", CLICKED_AT + 5);
    await leave(control, "complete", "task-1", CLICKED_AT);

    expect(await takeReminderActions(control.storage)).toEqual([
      { taskId: "task-1", kind: "complete", at: CLICKED_AT },
      { taskId: "task-2", kind: "snooze", at: CLICKED_AT + 5 },
    ]);
    expect(await takeReminderActions(control.storage)).toEqual([]);
  });

  it("gives an action to only one of two windows that take at the same time", async () => {
    const control = createControlCache();
    await leave(control, "complete", "task-1", CLICKED_AT);

    const taken = await Promise.all([takeReminderActions(control.storage), takeReminderActions(control.storage)]);

    expect(taken.flat()).toEqual([{ taskId: "task-1", kind: "complete", at: CLICKED_AT }]);
  });

  it("leaves the reset marker alone", async () => {
    const control = createControlCache();
    await control.cache.put("/.gsd-reset-pending", new Response("pending"));

    expect(await takeReminderActions(control.storage)).toEqual([]);
    expect(control.entries.has(`${ORIGIN}/.gsd-reset-pending`)).toBe(true);
  });

  it.each([
    "not json",
    JSON.stringify({ taskId: "task-1", kind: "delete", at: CLICKED_AT }),
    JSON.stringify({ taskId: "", kind: "complete", at: CLICKED_AT }),
    JSON.stringify({ taskId: "task-1", kind: "complete", at: "now" }),
    JSON.stringify(null),
  ])("removes the unreadable record %s without acting on it", async (body) => {
    const control = createControlCache();
    await control.cache.put("/.gsd-reminder-action/broken", new Response(body));

    expect(await takeReminderActions(control.storage)).toEqual([]);
    expect(control.entries.size).toBe(0);
  });
});

describe("planning what the app does with a reminder action", () => {
  const MINUTE = 60_000;
  const action = (kind: "open" | "complete" | "snooze") => ({ taskId: "task-1", kind, at: CLICKED_AT });
  const openTask = createMockTask({ id: "task-1" });

  it.each(["open", "complete"] as const)("does the %s that was asked for on an open task", (kind) => {
    expect(planReminderAction(action(kind), openTask, CLICKED_AT + 2_000)).toEqual({ do: kind });
  });

  it("snoozes until one hour after the click, however late the app acts", () => {
    expect(planReminderAction(action("snooze"), openTask, CLICKED_AT)).toEqual({ do: "snooze", minutes: 60 });
    expect(planReminderAction(action("snooze"), openTask, CLICKED_AT + 20_000)).toEqual({ do: "snooze", minutes: 60 });
    expect(planReminderAction(action("snooze"), openTask, CLICKED_AT + 3 * MINUTE)).toEqual({ do: "snooze", minutes: 57 });
  });

  it("never snoozes for longer than the hour, even if the clock moved back", () => {
    expect(planReminderAction(action("snooze"), openTask, CLICKED_AT - 10 * MINUTE)).toEqual({ do: "snooze", minutes: 60 });
  });

  it.each([60, 24 * 60])("leaves a snooze that already lasts %i minutes alone, and says so", (minutes) => {
    const snoozed = createMockTask({ id: "task-1", snoozedUntil: new Date(CLICKED_AT + minutes * MINUTE).toISOString() });
    expect(planReminderAction(action("snooze"), snoozed, CLICKED_AT + 1_000)).toEqual({ do: "tell", message: "That task is already snoozed." });
  });

  it("replaces a shorter snooze", () => {
    const snoozed = createMockTask({ id: "task-1", snoozedUntil: new Date(CLICKED_AT + 10 * MINUTE).toISOString() });
    expect(planReminderAction(action("snooze"), snoozed, CLICKED_AT)).toEqual({ do: "snooze", minutes: 60 });
  });

  it.each(["complete", "snooze"] as const)("says a completed task is done instead of doing %s", (kind) => {
    const done = createMockTask({ id: "task-1", completed: true, completedAt: "2026-12-19T09:00:00.000Z" });
    expect(planReminderAction(action(kind), done, CLICKED_AT)).toEqual({ do: "tell", message: "That task is already complete." });
  });

  it("still opens a completed task", () => {
    const done = createMockTask({ id: "task-1", completed: true });
    expect(planReminderAction(action("open"), done, CLICKED_AT)).toEqual({ do: "open" });
  });

  it.each(["open", "complete", "snooze"] as const)("says a task that is gone is gone instead of doing %s", (kind) => {
    const gone = { do: "tell", message: "That task is no longer on the matrix." };
    expect(planReminderAction(action(kind), undefined, CLICKED_AT)).toEqual(gone);
    expect(planReminderAction(action(kind), createMockTask({ id: "task-1", savedAt: "2026-12-19T09:00:00.000Z" }), CLICKED_AT)).toEqual(gone);
  });

  it.each(["open", "complete", "snooze"] as const)("drops a stale %s without a word", (kind) => {
    expect(planReminderAction(action(kind), openTask, CLICKED_AT + 5 * MINUTE)).not.toEqual({ do: "nothing" });
    expect(planReminderAction(action(kind), openTask, CLICKED_AT + 5 * MINUTE + 1)).toEqual({ do: "nothing" });
    expect(planReminderAction(action(kind), undefined, CLICKED_AT + 5 * MINUTE + 1)).toEqual({ do: "nothing" });
  });
});

describe("the buttons on a shown reminder", () => {
  const BOTH = [{ action: "complete", title: "Complete" }, { action: "snooze", title: "Snooze 1 hour" }];
  const now = new Date("2026-12-19T10:00:00Z");
  const dueSoon = createMockTask({ id: "task-1", dueDate: "2026-12-19T10:10:00Z", notifyBefore: 15 });
  const showNotification = vi.fn(async (_title: string, _options?: { actions?: unknown }) => {});
  const NotificationStub = vi.fn(function Notification(_title: string, _options?: { actions?: unknown }) {
    return { close: vi.fn(), onclick: null };
  });

  function browser(maxActions: number | undefined, serviceWorker: unknown = { ready: Promise.resolve({ showNotification }) }): void {
    vi.stubGlobal("Notification", Object.assign(NotificationStub, { permission: "granted", maxActions }));
    vi.stubGlobal("navigator", { serviceWorker });
  }

  beforeEach(async () => {
    const db = getDb();
    await Promise.all(db.tables.map((table) => table.clear()));
    await db.notificationSettings.put({ id: "settings", enabled: true, defaultReminder: 15, soundEnabled: false, permissionAsked: true, updatedAt: now.toISOString() });
    vi.clearAllMocks();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("puts both buttons on a reminder the open app shows through the service worker", async () => {
    browser(2);

    await expect(showTaskNotification(dueSoon, 10)).resolves.toBe(true);

    expect(showNotification).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ tag: "task-task-1", actions: BOTH }));
  });

  it("puts no buttons on it where the browser draws none, as in Safari", async () => {
    browser(undefined);

    await expect(showTaskNotification(dueSoon, 10)).resolves.toBe(true);

    expect(showNotification.mock.calls[0][1]?.actions ?? []).toEqual([]);
  });

  it("never passes buttons to the Notification constructor, which rejects them", async () => {
    browser(2, null);

    await expect(showTaskNotification(dueSoon, 10)).resolves.toBe(true);

    expect(NotificationStub).toHaveBeenCalledOnce();
    expect(NotificationStub.mock.calls[0][1]).not.toHaveProperty("actions");
  });

  it("puts no buttons on the weekly sweep reminder", async () => {
    browser(2);

    await expect(showSweepReminder()).resolves.toBe(true);

    expect(showNotification.mock.calls[0][1]).not.toHaveProperty("actions");
  });

  it.each([[2, BOTH], [undefined, []]])("gives a background reminder the buttons for maxActions %s", async (maxActions, buttons) => {
    await getDb().tasks.put(dueSoon);
    const context: BackgroundContext = {
      indexedDB,
      Notification: { permission: "granted", maxActions },
      registration: { showNotification },
      navigator: { locks: { request: async (_name, run) => run() } },
      caches: { open: async () => ({ match: async () => undefined }) },
    };

    await runBackgroundNotifications(context, now);

    expect(showNotification).toHaveBeenCalledOnce();
    expect(showNotification.mock.calls[0][1]?.actions ?? []).toEqual(buttons);
  });
});

describe("sign-out and Reset Everything", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Both call clearAppCaches. A click left for the account that just closed must not act for the next one.
  it("clear a pending click along with the app's other caches", async () => {
    const named = new Map<string, ReturnType<typeof createControlCache>>();
    const storage = {
      open: vi.fn(async (name: string) => {
        if (!named.has(name)) named.set(name, createControlCache());
        return named.get(name)!.cache;
      }),
      keys: vi.fn(async () => [...named.keys()]),
      delete: vi.fn(async (name: string) => named.delete(name)),
    };
    vi.stubGlobal("caches", storage);
    const { worker } = createWorker();
    await handleReminderClick({ ...worker, caches: storage }, { action: "complete", data: REMINDER }, CLICKED_AT);
    expect(named.size).toBe(1);

    await clearAppCaches();

    expect(named.size).toBe(0);
    expect(await takeReminderActions(storage)).toEqual([]);
  });
});

describe("public/sw.js on a notification click", () => {
  type Listener = (event: Record<string, unknown>) => void;

  /** Boots the shipped worker scripts in a scope where self is the global, as in a real worker. */
  function bootWorker(windows: ReturnType<typeof appWindow>[] = []) {
    const listeners = new Map<string, Listener>();
    const control = createControlCache();
    const openWindow = vi.fn(async (_url: string) => null);
    const openDatabase = vi.fn();
    const scope: Record<string, unknown> = {
      // Date too: the scripts run in their own realm, and a test clock has to reach them.
      URL, URLSearchParams, Request, Response, Headers, console, Date,
      location: { origin: ORIGIN },
      registration: { scope: `${ORIGIN}/`, showNotification: vi.fn() },
      clients: { matchAll: vi.fn(async () => windows), openWindow, claim: vi.fn() },
      caches: { ...control.storage, keys: vi.fn(async () => []), delete: vi.fn(), match: vi.fn() },
      indexedDB: { open: openDatabase },
      importScripts: vi.fn(),
      skipWaiting: vi.fn(),
      addEventListener: (type: string, listener: Listener) => { listeners.set(type, listener); },
    };
    scope.self = scope;
    const context = vm.createContext(scope);
    for (const script of ["sw-cache-logic.js", "sw-notifications.js", "sw.js"]) {
      vm.runInContext(readFileSync(`public/${script}`, "utf8"), context);
    }

    const click = async (action: string, data: unknown) => {
      const close = vi.fn();
      let work: Promise<unknown> | undefined;
      listeners.get("notificationclick")?.({ action, notification: { close, data }, waitUntil: (promise: Promise<unknown>) => { work = promise; } });
      await work;
      return close;
    };
    return { click, control, openWindow, openDatabase };
  }

  it("closes the reminder, leaves the action stamped with the click's time, opens the matrix, and never opens IndexedDB", async () => {
    vi.useFakeTimers({ now: CLICKED_AT, toFake: ["Date"] });
    const { click, control, openWindow, openDatabase } = bootWorker();

    const close = await click("complete", REMINDER);
    vi.useRealTimers();

    expect(close).toHaveBeenCalledOnce();
    expect(openWindow).toHaveBeenCalledExactlyOnceWith("/");
    expect(openDatabase).not.toHaveBeenCalled();
    expect(await takeReminderActions(control.storage)).toEqual([{ taskId: "task-1", kind: "complete", at: CLICKED_AT }]);
  });

  it("nudges an open app window with a message that names no task", async () => {
    const matrix = appWindow("/");
    const { click, openWindow } = bootWorker([matrix]);

    await click("snooze", REMINDER);

    expect(matrix.postMessage).toHaveBeenCalledExactlyOnceWith({ type: REMINDER_ACTION_MESSAGE });
    expect(openWindow).not.toHaveBeenCalled();
  });
});
