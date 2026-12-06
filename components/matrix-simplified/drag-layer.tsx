"use client";

import { DragOverlay } from "@dnd-kit/core";
import { quadrantForTask, QUADRANT_ACCENT } from "@/lib/quadrants";
import type { TaskRecord } from "@/lib/types";

interface DragLayerProps {
  /** The task currently under the cursor's grip, or null when nothing is dragging. */
  task: TaskRecord | null;
  /** Outcome of the last drop, announced once the write has actually settled. */
  statusMessage: string;
}

/**
 * Everything the board renders *about* a drag rather than as part of it: the
 * floating overlay card and the live region that reports the result.
 *
 * The live region is deliberately separate from dnd-kit's own announcements.
 * dnd-kit narrates the gesture and fires the moment the pointer lifts; the write
 * is async and can still fail. Reporting both from one place would mean either
 * announcing success too early or staying silent about failure.
 */
export function DragLayer({ task, statusMessage }: DragLayerProps) {
  const spineColor = task
    ? QUADRANT_ACCENT[quadrantForTask(task.urgent, task.important).rdKey]
    : undefined;

  return (
    <>
      <DragOverlay dropAnimation={null}>
        {task ? (
          <div
            data-testid="drag-overlay"
            aria-hidden="true"
            className="relative max-w-sm scale-[1.01] rounded-md border border-card-border bg-card py-3 pl-6 pr-4 shadow-[var(--shadow-lg)]"
            style={{ cursor: "grabbing" }}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-[10px] left-0 top-[10px] w-[3px] rounded-full"
              style={{ backgroundColor: spineColor }}
            />
            <p className="truncate text-small font-semibold text-foreground">{task.title}</p>
          </div>
        ) : null}
      </DragOverlay>

      <div role="status" aria-live="polite" data-testid="drag-status" className="sr-only">
        {statusMessage}
      </div>
    </>
  );
}
