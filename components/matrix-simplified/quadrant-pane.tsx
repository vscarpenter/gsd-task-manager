"use client";

import { useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { PlusIcon, FlameIcon, CalendarIcon, UsersIcon, Trash2Icon, type LucideIcon } from "lucide-react";
import { SwipeableTaskCard } from "@/components/task-card/swipeable-task-card";
import type { QuadrantId, TaskRecord } from "@/lib/types";
import type { QuadrantMeta, RedesignQuadrantKey, RedesignIconKey } from "@/lib/quadrants";
import { QUADRANT_ACCENT, QUADRANT_HEADER, QUADRANT_INK, QUADRANT_WASH } from "@/lib/quadrants";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { usePaneOverflow } from "./use-pane-overflow";

const RD_ICON: Record<RedesignIconKey, LucideIcon> = {
  flame: FlameIcon,
  calendar: CalendarIcon,
  users: UsersIcon,
  trash: Trash2Icon,
};

/**
 * How many active cards a pane renders before deferring the rest behind a
 * disclosure.
 *
 * The matrix is the one long-list surface here that is not virtualized: every
 * active card in all four panes is real DOM inside a SortableContext, which is
 * what lets drag-and-drop stay simple. A render budget buys most of what
 * windowing would, without asking dnd-kit to drop onto nodes that do not
 * exist. Every id still goes into SortableContext, so ordering is unaffected.
 */
export const ACTIVE_RENDER_CAP = 50;

/**
 * The active-count pill. It takes its quadrant's ink so the count joins the
 * four-color language instead of sitting outside it in neutral gray, but the
 * ground stays paper rather than the quadrant's own tint: the --q*-ink tokens
 * are AA-checked against paper, and ochre ink on ochre measures under 4.5:1.
 */
const COUNT_PILL =
  "ml-auto shrink-0 rounded-full bg-card px-2 py-0.5 text-caption font-semibold tabular-nums";

function AddToQuadrantButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          aria-label={`Add to ${title}`}
          className="touch-target inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-icon text-foreground-muted hover:bg-background-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
        >
          <PlusIcon className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent>{`Add to ${title}`}</TooltipContent>
    </Tooltip>
  );
}

interface QuadrantPaneProps {
  meta: QuadrantMeta;
  tasks: TaskRecord[];
  allTasks: TaskRecord[];
  onEdit: (task: TaskRecord) => void;
  onInspect?: (task: TaskRecord) => void;
  onToggleComplete: (task: TaskRecord, completed: boolean) => void | Promise<void>;
  onDelete: (task: TaskRecord) => void | Promise<void>;
  onShare: (task: TaskRecord) => void;
  onStartTimer?: (taskId: string) => Promise<void>;
  onStopTimer?: (taskId: string) => Promise<void>;
  onSave?: (task: TaskRecord) => Promise<void> | void;
  onDuplicate?: (task: TaskRecord) => Promise<void> | void;
  onClearSnooze?: (taskId: string) => Promise<void>;
  onMoveTo?: (task: TaskRecord, quadrant: QuadrantId) => Promise<void> | void;
  onMarkUrgent?: (task: TaskRecord) => Promise<void> | void;
  onSnooze?: (taskId: string, minutes: number) => Promise<void>;
  onAddInQuadrant: (key: RedesignQuadrantKey) => void;
  highlightedTaskId?: string | null;
  onTaskRef?: (taskId: string, element: HTMLElement | null) => void;
  sectionRef?: (element: HTMLElement | null) => void;
}

export function QuadrantPane({
  meta,
  tasks,
  allTasks,
  onEdit,
  onInspect,
  onToggleComplete,
  onDelete,
  onShare, onSnooze, onSave, onDuplicate, onMoveTo, onClearSnooze, onMarkUrgent,
  onStartTimer, onStopTimer,
  onAddInQuadrant,
  highlightedTaskId,
  onTaskRef,
  sectionRef,
}: QuadrantPaneProps) {
  // `meta.id` names both the droppable and the SortableContext below. The
  // SortableContext id is load-bearing: a card dropped onto another card
  // resolves its target quadrant through its container, since `over` is the card.
  const { setNodeRef, isOver } = useDroppable({ id: meta.id });
  const accent = QUADRANT_ACCENT[meta.rdKey];
  const ink = QUADRANT_INK[meta.rdKey];
  const wash = QUADRANT_WASH[meta.rdKey];
  const header = QUADRANT_HEADER[meta.rdKey];
  const QuadrantIcon = RD_ICON[meta.rdIcon];
  const taskIds = tasks.map((t) => t.id);
  // Completed work is separated rather than interleaved. Show-completed used to
  // inject every finished card inline, growing the board past 8,000px and
  // pushing the active tasks — the whole point of the quadrant — off screen.
  const activeTasks = tasks.filter((task) => !task.completed);
  const completedTasks = tasks.filter((task) => task.completed);
  const activeTaskCount = activeTasks.length;
  const [showCompletedHere, setShowCompletedHere] = useState(false);
  const highlightIsCompleted = Boolean(
    highlightedTaskId && completedTasks.some((task) => task.id === highlightedTaskId),
  );
  if (highlightIsCompleted && !showCompletedHere) {
    setShowCompletedHere(true);
  }
  const cardHandlers: CardHandlers = {
    onStartTimer, onStopTimer,
    onEdit, onInspect, onDelete, onShare, onSnooze, onSave, onDuplicate, onMoveTo, onClearSnooze, onMarkUrgent, onToggleComplete, highlightedTaskId, onTaskRef,
  };
  return (
    <section data-testid={`quadrant-${meta.rdKey}`}
      data-drop-active={isOver ? "true" : undefined}
      id={`matrix-quadrant-${meta.rdKey}`}
      ref={(node) => {
        setNodeRef(node);
        sectionRef?.(node);
      }}
      tabIndex={-1}
      className={cn(
        // The explicit min-height does two jobs: it is the floor under which a
        // pane stops being useful (the matrix overflows the stage instead), and
        // it switches off the grid item's automatic minimum size, so the pane
        // takes its cell's height rather than its content's and the list below
        // can scroll.
        "relative flex min-h-[280px] flex-col overflow-hidden rounded-lg border border-pane-border shadow-[var(--shadow-card)] transition-colors focus:outline-none focus:ring-4 focus:ring-accent focus:ring-offset-4",
        isOver && "ring-2 ring-inset"
      )}
      style={{
        backgroundColor: wash,
        ...(isOver ? { ["--tw-ring-color" as string]: accent } : {}),
      }}
      aria-label={`${meta.title} quadrant`}
    >
      <header
        data-testid="quadrant-header"
        className="flex shrink-0 items-center gap-2 border-t-[3px] px-[18px] pb-2.5 pt-3"
        style={{ backgroundColor: header, borderTopColor: accent }}
      >
        <QuadrantIcon
          data-testid="quadrant-icon"
          aria-hidden="true"
          className="h-[18px] w-[18px] shrink-0"
          style={{ color: ink }}
        />
        <h2
          data-testid="quadrant-title"
          className="shrink-0 text-h3 leading-none"
          style={{ color: ink }}
        >
          {meta.title}
        </h2>
        <span data-testid="quadrant-hint" className="min-w-0 text-caption leading-tight" style={{ color: ink }}>
          {meta.rdHint}
        </span>
        <span data-testid="quadrant-count" className={COUNT_PILL} style={{ color: ink }}>
          {activeTaskCount}
        </span>
        <AddToQuadrantButton title={meta.title} onClick={() => onAddInQuadrant(meta.rdKey)} />
      </header>

      <SortableContext id={meta.id} items={taskIds} strategy={verticalListSortingStrategy}>
        <PaneList wash={wash}>
          {activeTasks.length === 0 && completedTasks.length === 0 ? (
            <div className="my-auto flex flex-col items-center gap-2 py-4 text-center">
              {/* Reassuring mark: one icon in ink-3 on a 60pt sunken tile — never a
                  colorful illustration (reference §09). */}
              <span
                data-testid="quadrant-empty-mark"
                aria-hidden
                className="flex h-[60px] w-[60px] items-center justify-center rounded-lg border border-border/60 bg-card/80 text-ink-3"
              >
                <QuadrantIcon className="h-6 w-6" />
              </span>
              <p className="text-balance text-h3 text-foreground">
                {meta.rdEmptyHeadline}
              </p>
              <p className="max-w-[26ch] text-pretty text-caption text-foreground-muted">
                {meta.rdEmptySupporting}
              </p>
              {/* Eliminate is the one quadrant where an empty state needs no action
                  — there is nothing useful to add (reference §09). */}
              {meta.rdKey !== "q4" ? (
                <button
                  type="button"
                  onClick={() => onAddInQuadrant(meta.rdKey)}
                  className="touch-target mt-2 inline-flex items-center gap-1.5 rounded-full border border-dashed px-2.5 py-1 text-caption font-medium transition-colors hover:bg-background-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
                  // Border takes the raw pigment, text takes the darkened ink:
                  // brass (--q3) as 11px text measures 3.6:1 on the pane ground,
                  // under the 4.5:1 floor. A border has no such requirement.
                  style={{ borderColor: accent, color: ink }}
                >
                  <PlusIcon className="h-3 w-3" aria-hidden />
                  Add to {meta.title}
                </button>
              ) : null}
            </div>
          ) : (
            <CappedActiveList
              tasks={activeTasks}
              allTasks={allTasks}
              handlers={cardHandlers}
              highlightedTaskId={highlightedTaskId}
            />
          )}

          <CompletedDisclosure
            tasks={completedTasks}
            allTasks={allTasks}
            open={showCompletedHere}
            onToggle={() => setShowCompletedHere((open) => !open)}
            handlers={cardHandlers}
          />
        </PaneList>
      </SortableContext>
    </section>
  );
}

/**
 * The pane's scroll container, with the header pinned above it by the parent.
 *
 * A list clipped by its grid cell looks like it simply ends, so a short fade
 * into the pane's own wash says "there is more below" without a scrollbar. It
 * is present only while the list is clipped. The inner content div is what
 * the overflow hook observes for height changes; the fade is a sibling of the
 * scroll container so it stays put while the list scrolls under it.
 */
function PaneList({ wash, children }: { wash: string; children: React.ReactNode }) {
  const { containerRef, contentRef, moreBelow } = usePaneOverflow();
  return (
    <>
      <div
        ref={containerRef}
        data-testid="quadrant-list"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4 pt-3"
      >
        <div ref={contentRef} data-testid="quadrant-list-content" className="flex min-h-full flex-col gap-2">
          {children}
        </div>
      </div>
      <div
        data-testid="quadrant-overflow-fade"
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 h-7 transition-opacity duration-150",
          moreBelow ? "opacity-100" : "opacity-0",
        )}
        style={{ background: `linear-gradient(to bottom, transparent, ${wash})` }}
      />
    </>
  );
}

/**
 * Active work in this quadrant, rendered up to ACTIVE_RENDER_CAP.
 *
 * The cap is a render budget, not a filter — the pane header still reports
 * every active task, because an overloaded quadrant is exactly the thing the
 * matrix exists to make visible. Nothing is hidden permanently; one click
 * renders the rest.
 */
function CappedActiveList({
  tasks,
  allTasks,
  handlers,
  highlightedTaskId,
}: {
  tasks: TaskRecord[];
  allTasks: TaskRecord[];
  handlers: CardHandlers;
  highlightedTaskId?: string | null;
}) {
  const [showAll, setShowAll] = useState(false);
  const highlightedPastCap = tasks.findIndex((task) => task.id === highlightedTaskId) >= ACTIVE_RENDER_CAP;
  if (highlightedPastCap && !showAll) {
    setShowAll(true);
  }

  const visible = showAll ? tasks : tasks.slice(0, ACTIVE_RENDER_CAP);
  const deferred = tasks.length - visible.length;

  return (
    <>
      <TaskCardList tasks={visible} allTasks={allTasks} handlers={handlers} />
      {tasks.length > ACTIVE_RENDER_CAP ? (
        <button
          data-testid="quadrant-more-active"
          type="button"
          onClick={() => setShowAll((open) => !open)}
          aria-expanded={showAll}
          className="mt-1 inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-1 text-caption font-medium tabular-nums text-foreground-muted transition-colors hover:bg-background-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ChevronRightIcon
            className={cn("h-3.5 w-3.5 transition-transform", showAll && "rotate-90")}
            aria-hidden="true"
          />
          {showAll ? "Show fewer" : `${deferred} more`}
        </button>
      ) : null}
    </>
  );
}

/**
 * Finished work in this quadrant, collapsed by default.
 *
 * Nothing is hidden permanently — Show-completed asked for these, and one click
 * returns them. What changes is that they no longer bury the active tasks the
 * quadrant exists to surface.
 */
function CompletedDisclosure({
  tasks,
  allTasks,
  open,
  onToggle,
  handlers,
}: {
  tasks: TaskRecord[];
  allTasks: TaskRecord[];
  open: boolean;
  onToggle: () => void;
  handlers: CardHandlers;
}) {
  if (tasks.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="mt-1 inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-1 text-caption font-medium tabular-nums text-foreground-muted transition-colors hover:bg-background-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <ChevronRightIcon
          className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-90")}
          aria-hidden="true"
        />
        {tasks.length} done
      </button>
      {open ? <TaskCardList tasks={tasks} allTasks={allTasks} handlers={handlers} /> : null}
    </>
  );
}

type CardHandlers = Pick<
  QuadrantPaneProps,
  "onEdit" | "onInspect" | "onDelete" | "onShare" | "onSnooze" | "onSave" | "onDuplicate" | "onMoveTo" | "onClearSnooze" | "onMarkUrgent" | "onToggleComplete" | "highlightedTaskId" | "onTaskRef" | "onStartTimer" | "onStopTimer"
>;

/** A run of task cards. Shared by the active list and the completed disclosure. */
function TaskCardList({
  tasks,
  allTasks,
  handlers,
}: {
  tasks: TaskRecord[];
  allTasks: TaskRecord[];
  handlers: CardHandlers;
}) {
  return (
    <>
      {tasks.map((task) => (
        <SwipeableTaskCard
          key={task.id}
          task={task}
          allTasks={allTasks}
          onEdit={handlers.onEdit}
          onInspect={handlers.onInspect}
          onDelete={handlers.onDelete}
          onShare={handlers.onShare}
          onStartTimer={handlers.onStartTimer}
          onStopTimer={handlers.onStopTimer}
          onSnooze={handlers.onSnooze}
          onSave={handlers.onSave}
          onDuplicate={handlers.onDuplicate}
          onMoveTo={handlers.onMoveTo}
          onClearSnooze={handlers.onClearSnooze}
          onMarkUrgent={handlers.onMarkUrgent}
          onToggleComplete={handlers.onToggleComplete}
          isHighlighted={task.id === handlers.highlightedTaskId}
          taskRef={(element) => handlers.onTaskRef?.(task.id, element)}
        />
      ))}
    </>
  );
}
