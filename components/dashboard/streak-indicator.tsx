"use client";

import { CalendarCheckIcon } from "lucide-react";
import type { StreakData } from "@/lib/analytics";

interface StreakIndicatorProps {
  streakData: StreakData;
}

const DAY_LABELS = ["6d", "5d", "4d", "3d", "2d", "1d", "Today"];

function SevenDayStrip({ last7Days }: { last7Days: boolean[] }) {
  return (
    <div className="grid grid-cols-7 gap-1">
      {last7Days.map((active, index) => {
        const isToday = index === last7Days.length - 1;
        return (
          <div key={DAY_LABELS[index]} className="flex flex-col items-center gap-1.5">
            <div
              className={`h-3 w-3 rounded-full transition-colors ${
                active ? "bg-status-success" : "bg-background-muted"
              } ${isToday ? "ring-2 ring-accent/40 ring-offset-2 ring-offset-card" : ""}`}
              title={`${DAY_LABELS[index]}: ${active ? "Completed" : "No completions"}`}
            />
            <span className={`text-caption ${isToday ? "font-semibold text-foreground" : "text-foreground-muted"}`}>
              {DAY_LABELS[index]}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Streak indicator for the dashboard top row. Shows the current streak, a
 * 7-day activity strip, and the personal best. Composed and factual to match
 * the calm dashboard voice — no flame, milestone badges, or cheerleading copy.
 */
export function StreakIndicator({ streakData }: StreakIndicatorProps) {
  const { current, longest, last7Days } = streakData;

  return (
    // No h-full: this card used to sit in a four-up equal-height row. Stacked
    // under the distribution card it resolved 100% against a grid row sized by
    // the chart beside it, overflowing 199px into the prompts band below.
    <div
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-6"
      style={{ boxShadow: "var(--shadow-column)" }}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-eyebrow font-semibold uppercase text-foreground-muted">Streak</p>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-numeral text-foreground">{current}</span>
            <span className="text-sm text-foreground-muted">{current === 1 ? "day" : "days"}</span>
          </div>
        </div>
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-icon bg-background-muted">
          <CalendarCheckIcon className="h-4 w-4 text-foreground-muted" aria-hidden />
        </div>
      </div>

      <SevenDayStrip last7Days={last7Days} />

      <p className="text-xs text-foreground-muted">
        {longest > 0 ? `Best ${longest} ${longest === 1 ? "day" : "days"}` : "No streak yet"}
      </p>
    </div>
  );
}
