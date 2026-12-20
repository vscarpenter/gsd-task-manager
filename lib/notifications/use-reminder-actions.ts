"use client";

import { useEffect, useEffectEvent } from "react";
import { toast } from "sonner";
import { TOAST_DURATION } from "@/lib/constants";
import { getDb } from "@/lib/db";
import { createLogger } from "@/lib/logger";
import { isResetPending } from "@/lib/reset-lock";
import type { TaskRecord } from "@/lib/types";
import { hasOpenModal } from "@/lib/use-app-shortcuts";
import { checkNotificationPermission } from "./permissions";
import {
  planReminderAction,
  takeReminderActions,
  REMINDER_ACTION_MESSAGE,
  type ReminderAction,
} from "./reminder-actions";

const logger = createLogger("NOTIFICATIONS");

/** The matrix's own handlers, so a reminder button does what a tap on the card does. */
export interface ReminderActionHandlers {
  open: (task: TaskRecord) => void;
  complete: (task: TaskRecord) => Promise<unknown>;
  snooze: (taskId: string, minutes: number) => Promise<unknown>;
}

async function applyReminderAction(action: ReminderAction, handlers: ReminderActionHandlers): Promise<void> {
  // Read the task as stored now. The reminder may be older than the last edit.
  const task = await getDb().tasks.get(action.taskId);
  const plan = planReminderAction(action, task, Date.now());
  if (plan.do === "tell") toast(plan.message, { duration: TOAST_DURATION.SHORT });
  if (!task) return;
  if (plan.do === "complete") await handlers.complete(task);
  if (plan.do === "snooze") await handlers.snooze(task.id, plan.minutes);
  if (plan.do !== "open") return;
  // A second dialog would cover the one in use, and Escape would close both.
  if (hasOpenModal()) toast(`Reminder: ${task.title}`, { duration: TOAST_DURATION.SHORT });
  else handlers.open(task);
}

/**
 * Acts on what reminder clicks asked for. The service worker leaves each action
 * in the control cache. The matrix takes them when it mounts and when the
 * worker nudges it, so one path covers an open window and a cold start (ADR 0025).
 */
export function useReminderActions(handlers: ReminderActionHandlers): void {
  const actOnPending = useEffectEvent(async () => {
    // A page that loads locked hydrates once before the lock screen renders.
    if (isResetPending() || typeof caches === "undefined") return;
    try {
      const pending = await takeReminderActions(caches);
      await pending.reduce(
        (earlier, action) => earlier.then(() => applyReminderAction(action, handlers)),
        Promise.resolve()
      );
    } catch (error) {
      logger.error("Could not act on a reminder click", error instanceof Error ? error : new Error(String(error)));
    }
  });

  useEffect(() => {
    // Only the service worker leaves an action, so a browser without one has
    // nothing to take. Ask with `in` first: Turbopack treats
    // navigator.serviceWorker as always present, and the production build
    // drops a check on the value alone.
    if (!("serviceWorker" in navigator) || !navigator.serviceWorker) return;
    const worker = navigator.serviceWorker;
    // A click needs a shown reminder, and showing one needs permission. Without
    // it the page skips the read. WebKit logs an error when a page leaves
    // during a Cache Storage call.
    if (checkNotificationPermission() === "granted") void actOnPending();
    // Only this origin's service worker can post here, and the message names no task.
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === REMINDER_ACTION_MESSAGE) void actOnPending();
    };
    worker.addEventListener("message", onMessage);
    return () => worker.removeEventListener("message", onMessage);
  }, []);
}
