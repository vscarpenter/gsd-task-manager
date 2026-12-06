import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface FeatureCardProps {
  icon: LucideIcon;
  title: string;
  description: string;
  /** Set when the capability is built but has no way to reach it yet. */
  badge?: string;
  className?: string;
}

export function FeatureCard({ icon: Icon, title, description, badge, className }: FeatureCardProps) {
  return (
    <div className={cn(
      "rounded-lg border border-border bg-card p-6 shadow-[var(--shadow-sm)] transition-[border-color,box-shadow] duration-200",
      "hover:border-control-border hover:shadow-[var(--shadow-card-hover)]",
      className
    )}>
      <div className="mb-4 grid h-9 w-9 place-items-center rounded-icon bg-accent/10">
        <Icon className="h-4 w-4 text-accent" aria-hidden="true" />
      </div>
      <h3 className="mb-2 flex flex-wrap items-center gap-2 text-h3 font-semibold tracking-tight text-foreground">
        {title}
        {/* Explicit space: JSX drops newline whitespace between expressions, and
            without it the accessible name runs together as "SubtasksComing soon". */}
        {badge ? " " : null}
        {badge ? (
          // Deliberately quiet: this marks an absence, so it must not compete
          // with the shipped features around it.
          <span className="rounded-full border border-border/70 px-2 py-0.5 text-eyebrow uppercase text-foreground-muted">
            {badge}
          </span>
        ) : null}
      </h3>
      <p className="text-sm text-foreground-muted leading-relaxed">{description}</p>
    </div>
  );
}
