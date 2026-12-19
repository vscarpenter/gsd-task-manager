"use client";

import { useState, type FormEvent } from "react";
import { DUE_PRESETS, localDayOf, resolveDuePreset, type DuePreset } from "@/lib/due-date-presets";
import { combine, onDate, timeOf } from "@/lib/due-time";
import type { QuadrantId, TaskRecord } from "@/lib/types";
import type { SavedItemProps } from "./saved-item";

type Mode = "read" | "notes" | "return";

/** The local day for the date input; slicing the ISO string gave the UTC day. */
const formDay = (task: TaskRecord): string => (task.dueDate ? localDayOf(task.dueDate) : "");

/** The local "HH:mm" for the time input. An all-day date and no date both give undefined. */
const formTime = (task: TaskRecord): string | undefined => (task.dueDate ? timeOf(task.dueDate) : undefined);

/** The preset whose own date is `day`, if any. An empty day is None. */
const presetOn = (day: string): DuePreset | undefined =>
  DUE_PRESETS.find(({ value }) => (resolveDuePreset(value) ?? "") === day)?.value;

/** The Return form's due choices: a local day, a time of day, and the preset shown as pressed. */
function useReturnDue(task: TaskRecord) {
  const [dueDate, setDay] = useState(formDay(task));
  const [dueTime, setDueTime] = useState(formTime(task));
  // Kept in state so the picked preset shows. Today and This week share a day on Fridays.
  const [duePreset, setDuePreset] = useState(() => presetOn(formDay(task)));
  const setDueDate = (day: string) => {
    setDay(day);
    setDuePreset(presetOn(day));
  };
  // A preset writes an all-day date, as the edit drawer and Android do.
  const pickDuePreset = (preset: DuePreset) => {
    setDay(resolveDuePreset(preset) ?? "");
    setDueTime(undefined);
    setDuePreset(preset);
  };
  const resetDue = () => {
    setDueDate(formDay(task));
    setDueTime(formTime(task));
  };
  return { dueDate, setDueDate, dueTime, setDueTime, duePreset, pickDuePreset, resetDue };
}

export function useSavedItem({ task, onNotes, onReturn }: SavedItemProps) {
  const [mode, setMode] = useState<Mode>("read");
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState(task.description);
  const [quadrant, setQuadrant] = useState<QuadrantId>(task.quadrant);
  const { resetDue, ...due } = useReturnDue(task);
  const close = () => setMode("read");
  const open = (next: Mode) => {
    setNotes(task.description);
    setQuadrant(task.quadrant);
    resetDue();
    setMode(next);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const succeeded = mode === "notes" ? await onNotes(task, notes.trim()) : await onReturn(task, quadrant, reviewedDueDate(task, due.dueDate, due.dueTime));
      if (succeeded) close();
    } finally { setBusy(false); }
  };
  return { mode, busy, setBusy, notes, setNotes, quadrant, setQuadrant, ...due, open, close, submit };
}

/**
 * The due date the task returns with. An untouched day and time return the stored
 * value as is. An untouched time moves to a new day whole, as the edit drawer does.
 */
function reviewedDueDate(task: TaskRecord, day: string, time: string | undefined): string | undefined {
  if (!day) return undefined;
  const stored = task.dueDate;
  if (!stored || timeOf(stored) !== time) return combine(day, time);
  return localDayOf(stored) === day ? stored : onDate(stored, day);
}
