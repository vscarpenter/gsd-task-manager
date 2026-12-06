"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { DUE_PRESETS, resolveDuePreset } from "@/lib/due-date-presets";
import { formatRelative } from "@/lib/utils";
import { quadrantForTask, quadrants, QUADRANT_ACCENT, QUADRANT_INK } from "@/lib/quadrants";
import type { QuadrantId, TaskRecord } from "@/lib/types";
import { actionsFor, type SweepActionId, type SweepReason } from "./sweep-actions";
import { SweepReturnForm } from "./sweep-return-form";

const REASON_LINES: Record<SweepReason, string> = {
  overdue: "Due date passed",
  escalating: "Due soon, not marked urgent",
  stale: "No changes in 14 days or more",
  saved: "Saved over a month ago",
  "undated-schedule": "No date yet",
};

const LABELS: Record<SweepActionId, string> = {
  complete: "Complete",
  "new-date": "New date",
  "mark-urgent": "Mark urgent",
  save: "Save for later",
  delete: "Delete",
  return: "Return to matrix",
  move: "Move to quadrant",
  skip: "Skip",
};

export interface SweepCardHandlers {
  onComplete: () => void;
  onMarkUrgent: () => void;
  onSave: () => void;
  onDelete: () => void;
  onSkip: () => void;
  onSetDay: (day: string) => void;
  onMove: (quadrant: QuadrantId) => void;
  onReturn: (quadrant: QuadrantId, dueDate?: string) => Promise<boolean>;
}

type Panel = "date" | "move" | "return" | null;

const PANEL_OF: Partial<Record<SweepActionId, Exclude<Panel, null>>> = { "new-date": "date", move: "move", return: "return" };
const PANEL_LABELS = { date: "Choose a new date", move: "Move to quadrant", return: "Return to" } as const;

function QuadrantChoices({ current, onPick }: { current?: QuadrantId; onPick: (quadrant: QuadrantId) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {quadrants.filter((q) => q.id !== current).map((q) => (
        <Button key={q.id} variant="subtle" onClick={() => onPick(q.id)}>{q.title}</Button>
      ))}
    </div>
  );
}

function DateChoices({ onPick }: { onPick: (day: string) => void }) {
  const [custom, setCustom] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      {DUE_PRESETS.filter((p) => p.value !== "none").map((preset) => (
        <Button key={preset.value} variant="subtle" onClick={() => onPick(resolveDuePreset(preset.value)!)}>
          {preset.label}
        </Button>
      ))}
      <input
        type="date"
        aria-label="Pick a date"
        value={custom}
        onChange={(event) => setCustom(event.target.value)}
        className="touch-target rounded-md border border-border bg-card px-2 py-1 text-small pointer-coarse:text-base"
      />
      <Button variant="subtle" disabled={!custom} onClick={() => onPick(custom)}>Set date</Button>
    </div>
  );
}

interface SweepCardProps {
  task: TaskRecord;
  reason: SweepReason;
  handlers: SweepCardHandlers;
}

/** Mark urgent with F1's hint, the line the matrix's menu shows under it: where the task will land. */
function MarkUrgentLabel({ task }: { task: TaskRecord }) {
  return (
    <span className="flex flex-col items-start">
      Mark urgent
      <span id={`sweep-hint-${task.id}`} className="text-xs font-normal text-foreground-muted">
        {task.important ? "Moves to Do First" : "Moves to Delegate"}
      </span>
    </span>
  );
}

/** Runs a card action, or opens the panel an action needs. */
function runAction(id: SweepActionId, handlers: SweepCardHandlers, openPanel: (panel: Exclude<Panel, null>) => void): void {
  const panel = PANEL_OF[id];
  if (panel) return openPanel(panel);
  const direct: Partial<Record<SweepActionId, () => void>> = {
    complete: handlers.onComplete,
    "mark-urgent": handlers.onMarkUrgent,
    save: handlers.onSave,
    delete: handlers.onDelete,
    skip: handlers.onSkip,
  };
  direct[id]?.();
}

interface PanelAreaProps {
  panel: Exclude<Panel, null>;
  task: TaskRecord;
  handlers: SweepCardHandlers;
  onClose: () => void;
}

/** The inline choices for New date, Move, and Return: a labelled group that takes focus when it opens. */
function PanelArea({ panel, task, handlers, onClose }: PanelAreaProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector<HTMLElement>("button, input")?.focus(), []);
  return (
    <div ref={ref} role="group" aria-label={PANEL_LABELS[panel]} onKeyDown={(event) => event.key === "Escape" && onClose()}>
      {panel === "date" ? <DateChoices onPick={handlers.onSetDay} /> : null}
      {panel === "move" ? <QuadrantChoices current={task.quadrant} onPick={handlers.onMove} /> : null}
      {panel === "return" ? <SweepReturnForm task={task} onReturn={handlers.onReturn} onCancel={onClose} /> : null}
    </div>
  );
}

const REASON_STYLES: Record<SweepReason, string> = {
  overdue: "bg-status-overdue-muted text-status-overdue-ink",
  escalating: "bg-status-blocked-muted text-status-blocked-ink",
  stale: "bg-background-muted text-foreground-muted",
  saved: "bg-background-muted text-foreground-muted",
  "undated-schedule": "bg-background-muted text-foreground-muted",
};

function CardHeading({ task, reason, titleRef }: { task: TaskRecord; reason: SweepReason; titleRef: RefObject<HTMLHeadingElement | null> }) {
  const quadrant = quadrantForTask(task.urgent, task.important);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-caption font-semibold ${REASON_STYLES[reason]}`}>
          {REASON_LINES[reason]}
        </span>
        <span className="text-caption font-semibold" style={{ color: task.savedAt ? "var(--gray-500)" : QUADRANT_INK[quadrant.rdKey] }}>
          {quadrant.title}
        </span>
        {task.dueDate ? (
          <span className="text-caption text-foreground-muted">· {formatRelative(task.dueDate)}</span>
        ) : null}
      </div>
      <h2 id={`sweep-title-${task.id}`} ref={titleRef} tabIndex={-1} className="mt-3 text-h2 text-foreground">{task.title}</h2>
    </div>
  );
}

function buttonVariant(id: SweepActionId): "primary" | "subtle" | "ghost" | "destructive" {
  if (id === "complete" || id === "return") return "primary";
  if (id === "delete") return "destructive";
  if (id === "skip") return "ghost";
  return "subtle";
}

function SweepActionButton({ id, task, reason, panel, onTrigger }: {
  id: SweepActionId;
  task: TaskRecord;
  reason: SweepReason;
  panel: Panel;
  onTrigger: (id: SweepActionId, target: HTMLElement) => void;
}) {
  const text = id === "new-date" && reason === "undated-schedule" ? "Add date" : LABELS[id];
  return (
    <Button
      variant={buttonVariant(id)}
      aria-expanded={PANEL_OF[id] ? panel === PANEL_OF[id] : undefined}
      aria-label={id === "mark-urgent" ? "Mark urgent" : undefined}
      aria-describedby={id === "mark-urgent" ? `sweep-hint-${task.id}` : undefined}
      onClick={(event) => onTrigger(id, event.currentTarget)}
    >
      {id === "mark-urgent" ? <MarkUrgentLabel task={task} /> : text}
    </Button>
  );
}

/** One task, one reason line, and the actions that card allows. Facts only: no counts beyond the position line. */
export function SweepCard({ task, reason, handlers }: SweepCardProps) {
  const [panel, setPanel] = useState<Panel>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  // Focus moves to the new card's title after each action.
  useEffect(() => titleRef.current?.focus(), [task.id]);

  const closePanel = () => {
    setPanel(null);
    triggerRef.current?.focus();
  };
  const onTrigger = (id: SweepActionId, target: HTMLElement) => {
    triggerRef.current = target;
    runAction(id, handlers, setPanel);
  };
  const spineColor = task.savedAt ? "var(--ink-3)" : QUADRANT_ACCENT[quadrantForTask(task.urgent, task.important).rdKey];
  const allActions = actionsFor(reason, task);
  const primaryActions = allActions.filter((id) => id !== "skip" && id !== "delete");
  const trailingActions = allActions.filter((id) => id === "skip" || id === "delete");

  return (
    <article aria-labelledby={`sweep-title-${task.id}`} className="relative space-y-5 rounded-lg border border-border bg-card py-6 pl-7 pr-6 sm:py-7 sm:pl-8 sm:pr-7" style={{ boxShadow: "var(--shadow-sm)" }}>
      <span aria-hidden="true" className="pointer-events-none absolute bottom-4 left-0 top-4 w-[3px] rounded-full" style={{ backgroundColor: spineColor }} />
      <CardHeading task={task} reason={reason} titleRef={titleRef} />
      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-4">
        <div className="flex flex-wrap gap-2">
          {primaryActions.map((id) => <SweepActionButton key={id} id={id} task={task} reason={reason} panel={panel} onTrigger={onTrigger} />)}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          {trailingActions.map((id) => <SweepActionButton key={id} id={id} task={task} reason={reason} panel={panel} onTrigger={onTrigger} />)}
        </div>
      </div>
      {panel ? <PanelArea key={panel} panel={panel} task={task} handlers={handlers} onClose={closePanel} /> : null}
    </article>
  );
}
