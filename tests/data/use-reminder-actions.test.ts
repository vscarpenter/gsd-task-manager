import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { createMockSyncConfig, createMockTask } from "@/tests/fixtures";
import { getDb } from "@/lib/db";
import { RESET_PENDING_KEY } from "@/lib/reset-lock";
import { handleSnooze, handleToggle } from "@/components/matrix-simplified/task-actions";
import { handleReminderClick, REMINDER_ACTION_MESSAGE } from "@/lib/notifications/reminder-actions";
import { useReminderActions, useReminderClickRoute } from "@/lib/notifications/use-reminder-actions";
import type { TaskRecord } from "@/lib/types";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/confetti", () => ({ celebrateCompletion: vi.fn() }));

const route = vi.hoisted(() => ({ pathname: "/", push: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname, useRouter: () => ({ push: route.push }) }));

const ORIGIN = "https://gsd.test";
const MINUTE = 60_000;

/** The control cache both sides share. delete() is true only for the caller that removed the entry. */
function createControlCache() {
  const entries = new Map<string, Response>();
  const href = (key: string | Request) => new URL(typeof key === "string" ? key : key.url, ORIGIN).href;
  const cache = {
    put: vi.fn(async (key: string | Request, response: Response) => { entries.set(href(key), response); }),
    match: vi.fn(async (key: string | Request) => entries.get(href(key))?.clone()),
    keys: vi.fn(async () => [...entries.keys()].map((url) => new Request(url))),
    delete: vi.fn(async (key: string | Request) => entries.delete(href(key))),
  };
  return { entries, cache, storage: { open: vi.fn(async (_name: string) => cache) } };
}

let control: ReturnType<typeof createControlCache>;
let serviceWorker: EventTarget;
const offerUndo = vi.fn();
const open = vi.fn();
const complete = vi.fn((task: TaskRecord) => handleToggle(task, true, offerUndo));
const snooze = vi.fn(handleSnooze);

/** What the service worker does with a click: it leaves the action in the control cache. */
async function click(action: "" | "complete" | "snooze", taskId: string, at = Date.now()): Promise<void> {
  const worker = {
    registration: { scope: `${ORIGIN}/` },
    clients: { matchAll: async () => [], openWindow: async () => null },
    caches: control.storage,
  };
  await handleReminderClick(worker, { action, data: { taskId } }, at);
}

/** One matrix window. It acts on pending actions when it mounts. */
function openMatrix() {
  return renderHook(() => useReminderActions({ open, complete, snooze }));
}

async function settled(): Promise<void> {
  await waitFor(() => expect(control.entries.size).toBe(0));
  // The claim comes before the work, so let the work finish.
  await new Promise((resolve) => setTimeout(resolve, 50));
}

beforeEach(async () => {
  const db = getDb();
  await Promise.all(db.tables.map((table) => table.clear()));
  localStorage.clear();
  vi.clearAllMocks();
  route.pathname = "/";
  control = createControlCache();
  serviceWorker = new EventTarget();
  vi.stubGlobal("caches", control.storage);
  vi.stubGlobal("Notification", { permission: "granted" });
  Object.defineProperty(navigator, "serviceWorker", { value: serviceWorker, configurable: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("Complete from a reminder", () => {
  it("completes the task through the matrix's own handler, with its Undo and its sync row", async () => {
    const db = getDb();
    await db.syncMetadata.put(createMockSyncConfig());
    await db.tasks.put(createMockTask({ id: "task-1" }));
    await click("complete", "task-1");

    openMatrix();
    await settled();

    expect(await db.tasks.get("task-1")).toMatchObject({ completed: true });
    expect(offerUndo).toHaveBeenCalledExactlyOnceWith("Task completed", expect.any(Function));
    expect(await db.syncQueue.toArray()).toEqual([expect.objectContaining({ taskId: "task-1", operation: "update" })]);
  });

  it("completes a recurring task once: a second Complete leaves the next instance open and spawns no other", async () => {
    const db = getDb();
    await db.tasks.put(createMockTask({ id: "task-1", recurrence: "daily", dueDate: "2026-12-19T10:00:00.000Z" }));
    await click("complete", "task-1", Date.now() - 2_000);
    await click("complete", "task-1", Date.now() - 1_000);

    openMatrix();
    await settled();

    const tasks = await db.tasks.toArray();
    expect(tasks).toHaveLength(2);
    expect(tasks.find((task) => task.id === "task-1")).toMatchObject({ completed: true });
    expect(tasks.find((task) => task.id !== "task-1")).toMatchObject({ completed: false, parentTaskId: "task-1" });
    expect(complete).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenCalledExactlyOnceWith("That task is already complete.", expect.anything());
  });

  it("never un-completes: Complete on a completed task writes nothing", async () => {
    const db = getDb();
    const done = createMockTask({ id: "task-1", completed: true, completedAt: "2026-12-18T09:00:00.000Z", updatedAt: "2026-12-18T09:00:00.000Z" });
    await db.tasks.put(done);
    await click("complete", "task-1");

    openMatrix();
    await settled();

    expect(await db.tasks.get("task-1")).toEqual(done);
    expect(complete).not.toHaveBeenCalled();
  });

  it("is acted on by only one of two open matrix windows", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1", recurrence: "weekly", dueDate: "2026-12-19T10:00:00.000Z" }));
    await click("complete", "task-1");

    openMatrix();
    openMatrix();
    await settled();

    expect(complete).toHaveBeenCalledOnce();
    expect(await getDb().tasks.count()).toBe(2);
  });

  it("isn't repeated by a reload, because the first window took it", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1" }));
    await click("complete", "task-1");
    openMatrix().unmount();
    await settled();
    offerUndo.mock.calls[0][1]();
    await waitFor(async () => expect((await getDb().tasks.get("task-1"))?.completed).toBe(false));

    openMatrix();
    await settled();

    expect((await getDb().tasks.get("task-1"))?.completed).toBe(false);
    expect(complete).toHaveBeenCalledOnce();
  });
});

describe("a reminder for a task that is gone", () => {
  it.each(["", "complete", "snooze"] as const)("creates and changes nothing for the button %j", async (button) => {
    const db = getDb();
    const trashed = { ...createMockTask({ id: "task-1" }), deletedAt: "2026-12-19T09:00:00.000Z" };
    const archived = { ...createMockTask({ id: "task-2", completed: true }), archivedAt: "2026-12-19T09:00:00.000Z" };
    await db.deletedTasks.put(trashed);
    await db.archivedTasks.put(archived);
    await click(button, "task-1");
    await click(button, "task-2");
    await click(button, "never-existed");

    openMatrix();
    await settled();

    expect(await db.tasks.count()).toBe(0);
    expect(await db.deletedTasks.toArray()).toEqual([trashed]);
    expect(await db.archivedTasks.toArray()).toEqual([archived]);
    expect(open).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(snooze).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledTimes(3);
    expect(toast).toHaveBeenCalledWith("That task is no longer on the matrix.", expect.anything());
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("Snooze 1 hour from a reminder", () => {
  it("snoozes until an hour after the click and asks for the reminder again", async () => {
    const db = getDb();
    await db.tasks.put(createMockTask({ id: "task-1", notificationSent: true }));
    const clickedAt = Date.now() - 20_000;
    await click("snooze", "task-1", clickedAt);

    openMatrix();
    await settled();

    const stored = await db.tasks.get("task-1");
    const lasts = Date.parse(stored?.snoozedUntil ?? "") - clickedAt;
    expect(lasts).toBeGreaterThanOrEqual(60 * MINUTE);
    expect(lasts).toBeLessThan(61 * MINUTE);
    expect(stored?.notificationSent).toBe(false);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Snoozed for 1 hour", expect.anything());
  });

  it("doesn't stack: the same snooze delivered again changes nothing", async () => {
    const db = getDb();
    await db.tasks.put(createMockTask({ id: "task-1" }));
    const clickedAt = Date.now() - 1_000;
    await click("snooze", "task-1", clickedAt);
    openMatrix();
    await settled();
    const once = await db.tasks.get("task-1");

    await click("snooze", "task-1", clickedAt);
    openMatrix();
    await settled();

    expect(await db.tasks.get("task-1")).toEqual(once);
    expect(snooze).toHaveBeenCalledOnce();
  });
});

describe("a click on the reminder itself", () => {
  it("opens the stored task", async () => {
    const task = createMockTask({ id: "task-1", title: "Call the plumber" });
    await getDb().tasks.put(task);
    await click("", "task-1");

    openMatrix();
    await settled();

    expect(open).toHaveBeenCalledExactlyOnceWith(task);
    expect(await getDb().tasks.get("task-1")).toEqual(task);
  });

  it("names the task instead of covering a dialog that is already open", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1", title: "Call the plumber" }));
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    await click("", "task-1");

    openMatrix();
    await settled();

    expect(open).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledExactlyOnceWith("Reminder: Call the plumber", expect.anything());
  });
});

describe("when the matrix acts", () => {
  it("acts on the service worker's nudge while it is open, and ignores other messages", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1" }));
    openMatrix();
    await settled();
    await click("complete", "task-1");

    serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "SKIP_WAITING" } }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(control.entries.size).toBe(1);

    serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: REMINDER_ACTION_MESSAGE } }));
    await settled();
    expect((await getDb().tasks.get("task-1"))?.completed).toBe(true);
  });

  it("stops listening when the matrix closes", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1" }));
    openMatrix().unmount();
    await settled();
    await click("complete", "task-1");

    serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: REMINDER_ACTION_MESSAGE } }));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(control.entries.size).toBe(1);
  });

  it("drops a click that is no longer fresh, without acting or speaking", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1" }));
    await click("complete", "task-1", Date.now() - 6 * MINUTE);

    openMatrix();
    await settled();

    expect((await getDb().tasks.get("task-1"))?.completed).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it("leaves pending actions alone while Reset Everything holds the lock", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1" }));
    await click("complete", "task-1");
    localStorage.setItem(RESET_PENDING_KEY, JSON.stringify({ preserveTheme: true }));

    openMatrix();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(control.entries.size).toBe(1);
    expect((await getDb().tasks.get("task-1"))?.completed).toBe(false);
  });

  it("leaves Cache Storage alone at mount until notifications are allowed, because nothing could have been clicked", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1" }));
    await click("complete", "task-1");
    vi.stubGlobal("Notification", { permission: "default" });
    control.storage.open.mockClear();

    openMatrix();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(control.storage.open).not.toHaveBeenCalled();
    expect((await getDb().tasks.get("task-1"))?.completed).toBe(false);
  });

  it("still acts on the worker's message when permission was taken away after the click", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1" }));
    vi.stubGlobal("Notification", { permission: "denied" });
    openMatrix();
    await click("complete", "task-1");

    serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: REMINDER_ACTION_MESSAGE } }));
    await settled();

    expect(await getDb().tasks.get("task-1")).toMatchObject({ completed: true });
  });

  it("does nothing, and reports no error, in a browser with a service worker and no Cache Storage", async () => {
    vi.stubGlobal("caches", undefined);
    const reported = vi.spyOn(console, "error").mockImplementation(() => {});
    await getDb().tasks.put(createMockTask({ id: "task-1" }));

    const matrix = openMatrix();
    serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: REMINDER_ACTION_MESSAGE } }));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(toast).not.toHaveBeenCalled();
    expect(reported).not.toHaveBeenCalled();
    reported.mockRestore();
    expect(() => matrix.unmount()).not.toThrow();
  });

  it("does nothing when the service worker property is empty", async () => {
    Object.defineProperty(navigator, "serviceWorker", { value: undefined, configurable: true });

    expect(() => openMatrix().unmount()).not.toThrow();
  });

  it("never reads Cache Storage in a browser with no service worker, because only the worker leaves an action", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1" }));
    await click("complete", "task-1");
    Reflect.deleteProperty(navigator, "serviceWorker");
    control.storage.open.mockClear();

    const matrix = openMatrix();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect("serviceWorker" in navigator).toBe(false);
    expect(control.storage.open).not.toHaveBeenCalled();
    expect((await getDb().tasks.get("task-1"))?.completed).toBe(false);
    expect(() => matrix.unmount()).not.toThrow();
  });
});

describe("two nudges close together", () => {
  // Each nudge starts a run. Left to overlap, the second would read the task before the first
  // run's write landed, and complete it again.
  it("acts on one run at a time, so the second Complete finds the task already complete", async () => {
    const db = getDb();
    await db.tasks.put(createMockTask({ id: "task-1" }));
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const slowComplete = vi.fn(async (task: TaskRecord) => { await held; return handleToggle(task, true, offerUndo); });
    renderHook(() => useReminderActions({ open, complete: slowComplete, snooze }));
    const nudge = () => serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: REMINDER_ACTION_MESSAGE } }));

    await click("complete", "task-1", Date.now() - 2_000);
    nudge();
    await waitFor(() => expect(slowComplete).toHaveBeenCalledOnce());
    await click("complete", "task-1", Date.now() - 1_000);
    nudge();
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    await settled();

    expect(slowComplete).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenCalledExactlyOnceWith("That task is already complete.", expect.anything());
    expect(await db.tasks.get("task-1")).toMatchObject({ completed: true });
  });
});

describe("a reminder click while another view is showing", () => {
  const nudge = () => serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: REMINDER_ACTION_MESSAGE } }));

  it("goes to the matrix, which acts on the click as it opens", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1" }));
    route.pathname = "/settings/";
    renderHook(() => useReminderClickRoute());
    await click("complete", "task-1");

    nudge();

    expect(route.push).toHaveBeenCalledExactlyOnceWith("/");
    // Nothing off the matrix takes the action. It waits for the matrix.
    expect(control.entries.size).toBe(1);
    openMatrix();
    await settled();
    expect(await getDb().tasks.get("task-1")).toMatchObject({ completed: true });
  });

  // A dialog on another view may be a sign-in, an import, or a reset in progress.
  it("leaves a view with a dialog in use where it is, and the action waits for the matrix", async () => {
    await getDb().tasks.put(createMockTask({ id: "task-1" }));
    route.pathname = "/settings/";
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    renderHook(() => useReminderClickRoute());
    await click("complete", "task-1");

    nudge();

    expect(route.push).not.toHaveBeenCalled();
    expect(control.entries.size).toBe(1);
  });

  it("stays put on the matrix, where the matrix acts", () => {
    route.pathname = "/";
    renderHook(() => useReminderClickRoute());

    nudge();

    expect(route.push).not.toHaveBeenCalled();
  });

  it("leaves the sign-in popup to finish", () => {
    route.pathname = "/auth/callback/";
    renderHook(() => useReminderClickRoute());

    nudge();

    expect(route.push).not.toHaveBeenCalled();
  });

  it("ignores other messages, and stops listening when the shell closes", () => {
    route.pathname = "/dashboard/";
    const shell = renderHook(() => useReminderClickRoute());

    serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "SKIP_WAITING" } }));
    shell.unmount();
    nudge();

    expect(route.push).not.toHaveBeenCalled();
  });

  it("does nothing in a browser with no service worker", () => {
    Reflect.deleteProperty(navigator, "serviceWorker");
    route.pathname = "/settings/";

    expect(() => renderHook(() => useReminderClickRoute()).unmount()).not.toThrow();
  });
});
