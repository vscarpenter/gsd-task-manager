"use client";

import { handleSaveForLater, handleStartTimer, handleStopTimer, taskContext } from "./task-actions";

import { lazy, Suspense, useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { DndContext, closestCorners } from "@dnd-kit/core";
import { createTask, deleteTask, restoreTask } from "@/lib/tasks";
import { extractUrlsFromTitle, buildDescription } from "@/lib/capture-parser";
import { toast } from "sonner";
import { TOAST_DURATION } from "@/lib/constants";
import { useTasks } from "@/lib/use-tasks";
import { useErrorHandlerWithUndo } from "@/lib/use-error-handler";
import { ErrorActions } from "@/lib/error-logger";
import { useDragAndDrop } from "@/lib/use-drag-and-drop";
import { SHOW_COMPLETED_EVENT, readShowCompleted } from "@/lib/preferences/show-completed";
import type { TaskDraft, TaskRecord } from "@/lib/types";
import { quadrantByRdKey, type RedesignQuadrantKey } from "@/lib/quadrants";
import { ShareTaskDialog } from "@/components/share-task-dialog";
import { AppShell } from "./app-shell";
import { CaptureBar, type CapturePayload } from "./capture-bar";
import { saveEditedTask, captureAndReveal, handleClearSnooze, handleDuplicate, handleMarkUrgent, handleMoveTo, handleSnooze, handleToggle, reportTaskMutationError } from "./task-actions";
import { neighborFocusId, scheduleCardFocus } from "./focus-after-removal";
import { DragLayer } from "./drag-layer";
import { FilteredEmpty } from "./filtered-empty";
import { MatrixCaption } from "./matrix-caption";
import { MatrixGrid } from "./matrix-grid";
import { MatrixGridSkeleton } from "./matrix-grid-skeleton";
import { EditDrawer, type EditDraft } from "./edit-drawer";
import { SmartViewStrip } from "./smart-view-strip";
import { deriveMatrixView } from "./matrix-view";
import { useSmartViews } from "./use-smart-views";
import { useTaskHighlight } from "./use-task-highlight";
import { useMatrixWindowEvents } from "./use-matrix-window-events";
import { useReminderActions } from "@/lib/notifications/use-reminder-actions";
import { TaskDetailSheet } from "./task-detail-sheet";
import { TodayStrip, type TodayStripProps } from "@/components/today-strip/today-strip";
import { TodayMenuProvider } from "@/components/today-strip/today-menu-context";
import { SweepEntry } from "@/components/weekly-sweep/sweep-entry";

// The release cue is loaded after hydration and the local task read.
const WhatsNewCue = lazy(() => import("./whats-new-cue").then((module) => ({ default: module.WhatsNewCue })));

function MatrixToday({ sweepTasks, ...today }: Omit<TodayStripProps, "aside"> & { sweepTasks: TaskRecord[] }) {
  return (
    <>
      <TodayStrip {...today} aside={<SweepEntry tasks={sweepTasks} />} />
      <Suspense fallback={null}><WhatsNewCue existingUser={today.tasks.length > 0} /></Suspense>
    </>
  );
}

/**
 * Client-only hydration gate. Returns `false` during the server render / first
 * client paint and `true` once mounted, without a setState-in-effect. The store
 * never changes, so `subscribe` is a no-op; the snapshot pair drives the gate.
 */
const noopSubscribe = () => () => {};
function useIsHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false
  );
}

/**
 * Reads the "show completed" preference from localStorage and stays in sync with
 * the `SHOW_COMPLETED_EVENT` broadcast (fired when the toggle changes elsewhere).
 * Implemented as an external store so there is no setState-in-effect for either
 * the initial read or subsequent updates. Server snapshot is `false` to match the
 * static-export first paint and avoid a hydration mismatch.
 */
function subscribeShowCompleted(onChange: () => void) {
  window.addEventListener(SHOW_COMPLETED_EVENT, onChange);
  return () => window.removeEventListener(SHOW_COMPLETED_EVENT, onChange);
}
function useShowCompleted(): boolean {
  return useSyncExternalStore(subscribeShowCompleted, readShowCompleted, () => false);
}

/**
 * Overlay state for the matrix shell. The edit drawer, create drawer, and share
 * dialog are one cohesive concern ("which overlay is open, and with what data"),
 * mutated together across handlers — so they live in a single reducer instead of
 * five independent useState calls.
 */
type OverlayState = {
  editingTask: TaskRecord | null;
  viewingTaskId: string | null;
  createDrawerOpen: boolean;
  createInitial: Partial<EditDraft> | undefined;
  sharingTask: TaskRecord | null;
};

type OverlayAction =
  | { type: "openEdit"; task: TaskRecord }
  | { type: "closeEdit" }
  | { type: "openInspect"; taskId: string }
  | { type: "closeInspect" }
  | { type: "openCreate"; initial: Partial<EditDraft> | undefined }
  | { type: "closeCreate" }
  | { type: "openShare"; task: TaskRecord }
  | { type: "closeShare" };

const initialOverlayState: OverlayState = {
  editingTask: null,
  viewingTaskId: null,
  createDrawerOpen: false,
  createInitial: undefined,
  sharingTask: null,
};

function overlayReducer(state: OverlayState, action: OverlayAction): OverlayState {
  switch (action.type) {
    case "openEdit":
      return { ...state, editingTask: action.task };
    case "closeEdit":
      return { ...state, editingTask: null };
    case "openInspect":
      return { ...state, viewingTaskId: action.taskId };
    case "closeInspect":
      return { ...state, viewingTaskId: null };
    case "openCreate":
      return { ...state, createDrawerOpen: true, createInitial: action.initial };
    case "closeCreate":
      return { ...state, createDrawerOpen: false, createInitial: undefined };
    case "openShare":
      return { ...state, sharingTask: action.task };
    case "closeShare":
      return { ...state, sharingTask: null };
  }
}

/**
 * While the shell is pinned, the stage takes whatever height is left and hands
 * it to the grid. The -mx/px pair keeps pane focus rings and card shadows from
 * being clipped by the scroll container, which only engages when the viewport
 * is too short for the panes' 280px floor.
 */
const MATRIX_STAGE_CLASS =
  "pinned:-mx-2 pinned:flex pinned:min-h-0 pinned:flex-1 pinned:flex-col pinned:overflow-y-auto pinned:px-2 pinned:pb-2";

export function MatrixSimplified() {
  const { all, stored, isLoading } = useTasks();
  const { handleError, handleSuccess } = useErrorHandlerWithUndo();
  const { sensors, activeId, statusMessage, announcements, handleDragStart, handleDragEnd } =
    useDragAndDrop(handleError);

  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const captureInputRef = useRef<HTMLInputElement | null>(null);
  const quadrantNodesRef = useRef<Partial<Record<RedesignQuadrantKey, HTMLElement>>>({});
  const pendingQuadrantRef = useRef<RedesignQuadrantKey | null>(null);

  const [overlay, dispatchOverlay] = useReducer(overlayReducer, initialOverlayState);
  const { editingTask, viewingTaskId, createDrawerOpen, createInitial, sharingTask } = overlay;
  const viewingTask = viewingTaskId
    ? all.find((task) => task.id === viewingTaskId) ?? null
    : null;
  const mounted = useIsHydrated();
  const showCompleted = useShowCompleted();

  useEffect(() => {
    if (viewingTaskId && !isLoading && !viewingTask) {
      // Reconcile an inspector whose backing task was deleted or removed by sync.
      dispatchOverlay({ type: "closeInspect" });
    }
  }, [isLoading, viewingTask, viewingTaskId]);

  const clearSearch = () => setSearchQuery("");
  const { smartViewsEnabled, smartViews, activeSmartView, applySmartViewById, clearSmartView } =
    useSmartViews(clearSearch);

  // The empty state offers one way back, so it clears whichever filter is on.
  const handleClearFilter = () => {
    clearSearch();
    clearSmartView();
  };

  const { visibleTasks, total, completed, overdue, isFiltered, matchCount } = deriveMatrixView({
    all, dependencyTasks: taskContext(stored, all),
    showCompleted,
    smartViewsEnabled,
    activeSmartView,
    searchQuery,
  });

  const { highlightedTaskId, handleTaskRef, highlightTaskById } = useTaskHighlight(
    visibleTasks,
    handleClearFilter
  );

  const focusQuadrant = useCallback((key: RedesignQuadrantKey) => {
    const target = quadrantNodesRef.current[key];
    if (!target) {
      pendingQuadrantRef.current = key;
      return;
    }
    pendingQuadrantRef.current = null;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, []);

  const handleQuadrantRef = useCallback(
    (key: RedesignQuadrantKey, element: HTMLElement | null) => {
      if (element) quadrantNodesRef.current[key] = element;
      else delete quadrantNodesRef.current[key];
      if (element && pendingQuadrantRef.current === key) focusQuadrant(key);
    },
    [focusQuadrant]
  );

  const handleAddInQuadrant = (key: RedesignQuadrantKey) => {
    const meta = quadrantByRdKey(key);
    dispatchOverlay({
      type: "openCreate",
      initial: { title: "", urgent: meta.urgent, important: meta.important, tags: [] },
    });
  };

  const handleDelete = async (task: TaskRecord) => {
    const nextId = neighborFocusId(visibleTasks, task.id);
    try {
      await deleteTask(task.id);
      // Faithful undo: restore the exact original record (id/timestamps intact).
      handleSuccess("Task deleted. It's in Trash.", () => restoreTask(task));
      if (nextId) scheduleCardFocus(nextId);
    } catch (error) {
      reportTaskMutationError(
        error,
        ErrorActions.DELETE_TASK,
        "Failed to delete task",
        task.id
      );
    }
  };

  const handleEditOpen = (task: TaskRecord) => dispatchOverlay({ type: "openEdit", task });
  const handleEditClose = () => dispatchOverlay({ type: "closeEdit" });
  const handleInspectOpen = (task: TaskRecord) => dispatchOverlay({ type: "openInspect", taskId: task.id });
  const handleInspectClose = () => dispatchOverlay({ type: "closeInspect" });
  const handleShareOpen = (task: TaskRecord) => dispatchOverlay({ type: "openShare", task });
  const handleShareOpenChange = (next: boolean) => {
    if (!next) dispatchOverlay({ type: "closeShare" });
  };

  const handleOpenCreateDrawer = (payload?: CapturePayload | TaskDraft) => {
    if (payload) {
      if ("description" in payload) {
        dispatchOverlay({
          type: "openCreate",
          initial: {
            title: payload.title,
            description: payload.description,
            urgent: payload.urgent,
            important: payload.important,
            tags: payload.tags ?? [],
          },
        });
        return;
      }

      const { cleanTitle, urls } = extractUrlsFromTitle(payload.title);
      dispatchOverlay({
        type: "openCreate",
        initial: {
          title: cleanTitle,
          description: buildDescription("", urls),
          urgent: payload.urgent,
          important: payload.important,
          tags: payload.tags,
        },
      });
    } else {
      dispatchOverlay({ type: "openCreate", initial: undefined });
    }
  };

  useMatrixWindowEvents({
    searchInputRef,
    captureInputRef,
    openCreateDrawer: handleOpenCreateDrawer,
    highlightTaskById,
    applySmartViewById,
    focusQuadrant,
  });
  useReminderActions({ open: handleInspectOpen, complete: (task) => handleToggle(task, true, handleSuccess), snooze: handleSnooze });

  const handleEditSubmit = async (draft: EditDraft, taskId?: string, changed?: Partial<EditDraft>) => {
    try {
      if (taskId) {
        // Only what this drawer changed: its other fields may be stale.
        await saveEditedTask(taskId, changed ?? draft);
        toast.success("Task updated", { duration: TOAST_DURATION.SHORT });
        dispatchOverlay({ type: "closeEdit" });
      } else {
        const { cleanTitle, urls } = extractUrlsFromTitle(draft.title);
        // Spread the draft rather than re-listing fields. The hand-picked version silently
        // dropped Repeat, Subtasks, Estimate and Reminder — every field the composer shows
        // but the list forgot — so a task created here lost them while the same task edited
        // afterwards kept them.
        await createTask({
          ...draft,
          title: cleanTitle,
          description: buildDescription(draft.description, urls),
          tags: draft.tags.length > 0 ? draft.tags : undefined,
          dependencies: draft.dependencies.length > 0 ? draft.dependencies : undefined,
        });
        toast.success("Task added", { duration: TOAST_DURATION.SHORT });
        dispatchOverlay({ type: "closeCreate" });
      }
    } catch (error) {
      reportTaskMutationError(
        error,
        taskId ? ErrorActions.UPDATE_TASK : ErrorActions.CREATE_TASK,
        "Failed to save task",
        taskId
      );
    }
  };

  const activeDragTask = activeId ? all.find((t) => t.id === activeId) ?? null : null;
  return (
    <DndContext
      sensors={sensors}
      // Cards and quadrant panes are both droppables. The default
      // rectIntersection favours whichever rect overlaps, which made pointer
      // drops depend on exactly where the cursor landed; closestCorners picks
      // the nearest target consistently and the handler resolves it either way.
      collisionDetection={closestCorners}
      accessibility={{ announcements }}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <AppShell
        title="GSD Matrix"
        quietChromeOnScroll
        fillViewport
        mainClassName="max-w-[1540px] pb-48 md:pb-6"
        caption={<MatrixCaption active={total - completed} completed={completed} overdue={overdue} mounted={mounted} />}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchInputRef={searchInputRef}
      >
        <div
          data-testid="mobile-capture-dock"
          // z-20 keeps the phone's fixed dock above the page. From md up the dock
          // is in the flow, and a z-index there lets it slide over the sticky
          // topbar when the page scrolls.
          className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-0 right-0 z-20 bg-topbar py-2 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] md:relative md:bottom-auto md:left-auto md:right-auto md:z-auto md:mx-0 md:mb-4 md:bg-transparent md:px-0 md:py-0"
        >
          <CaptureBar onSubmit={(payload) => captureAndReveal(payload, (id) => highlightTaskById(id, { focus: false }))} onMoreOptions={handleOpenCreateDrawer} inputRef={captureInputRef} />
        </div>
        {smartViewsEnabled ? (
          <div className="mb-4">
            <SmartViewStrip
              views={smartViews}
              activeViewId={activeSmartView?.id}
              onSelectView={applySmartViewById}
              onClearView={clearSmartView}
            />
          </div>
        ) : null}
        {mounted && !isLoading ? (
          <MatrixToday
            tasks={all}
            sweepTasks={stored}
            onFocusSchedule={() => {
              if (isFiltered && matchCount === 0) handleClearFilter();
              focusQuadrant("q2");
            }}
            onToggleComplete={(task, completedNext) => handleToggle(task, completedNext, handleSuccess)}
            onInspect={handleInspectOpen}
          />
        ) : null}
        <TodayMenuProvider tasks={all}>
        <div data-testid="matrix-stage" className={MATRIX_STAGE_CLASS}>
        {isLoading ? (
          <MatrixGridSkeleton />
        ) : isFiltered && matchCount === 0 ? (
          <FilteredEmpty
            query={searchQuery}
            viewName={activeSmartView?.name}
            onClear={handleClearFilter}
          />
        ) : (
          <MatrixGrid
            tasks={visibleTasks}
            allTasks={taskContext(stored, all)}
            onEdit={handleEditOpen}
            onInspect={handleInspectOpen}
            onToggleComplete={(task, completedNext) => {
              const nextId = completedNext ? neighborFocusId(visibleTasks, task.id) : null;
              return handleToggle(task, completedNext, handleSuccess).then((saved) => {
                if (saved && nextId) scheduleCardFocus(nextId);
              });
            }}
            onDelete={handleDelete}
            onShare={handleShareOpen}
            onStartTimer={handleStartTimer}
            onStopTimer={handleStopTimer}
            onSnooze={handleSnooze} onSave={(task) => handleSaveForLater(task, handleSuccess).then((saved) => { if (saved) captureInputRef.current?.focus(); })} onDuplicate={handleDuplicate} onClearSnooze={handleClearSnooze} onMoveTo={(task, quadrant) => handleMoveTo(task, quadrant, handleSuccess).then(() => {})} onMarkUrgent={(task) => handleMarkUrgent(task, handleSuccess).then(() => {})}
            onAddInQuadrant={handleAddInQuadrant}
            highlightedTaskId={highlightedTaskId}
            onTaskRef={handleTaskRef}
            onQuadrantRef={handleQuadrantRef}
          />
        )}
        </div>
        </TodayMenuProvider>
      </AppShell>

      <ShareTaskDialog
        task={sharingTask}
        open={Boolean(sharingTask)}
        onOpenChange={handleShareOpenChange}
      />

      <TaskDetailSheet
        open={Boolean(viewingTask)}
        task={viewingTask}
        allTasks={taskContext(stored, all)}
        onClose={handleInspectClose}
        onEdit={handleEditOpen} onToggleComplete={(task, completedNext) => void handleToggle(task, completedNext, handleSuccess)}
      />

      <EditDrawer
        open={Boolean(editingTask)}
        task={editingTask}
        allTasks={taskContext(stored, all)}
        onClose={handleEditClose}
        onSubmit={handleEditSubmit}
      />
      <EditDrawer
        open={createDrawerOpen}
        task={null}
        initialDraft={createInitial}
        allTasks={taskContext(stored, all)}
        onClose={() => dispatchOverlay({ type: "closeCreate" })}
        onSubmit={handleEditSubmit}
      />

      <DragLayer task={activeDragTask} statusMessage={statusMessage} />
    </DndContext>
  );
}
