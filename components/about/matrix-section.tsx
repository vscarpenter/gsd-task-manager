import { CalendarIcon, FlameIcon, Trash2Icon, UsersIcon, type LucideIcon } from "lucide-react";
import { ScrollReveal } from "@/components/about/scroll-reveal";
import { QUADRANT_ACCENT, QUADRANT_HEADER, QUADRANT_INK, QUADRANT_WASH, type RedesignQuadrantKey } from "@/lib/quadrants";

interface PreviewQuadrant {
  key: RedesignQuadrantKey;
  label: string;
  name: string;
  description: string;
  sampleTask: string;
  icon: LucideIcon;
}

const PREVIEW_QUADRANTS: readonly PreviewQuadrant[] = [
  {
    key: "q1",
    label: "Q1",
    name: "Do First",
    description: "Urgent and important. Do these now.",
    sampleTask: "Submit quarterly tax estimate",
    icon: FlameIcon,
  },
  {
    key: "q2",
    label: "Q2",
    name: "Schedule",
    description: "Important, not urgent. Plan a time for these.",
    sampleTask: "Outline Q3 architecture review",
    icon: CalendarIcon,
  },
  {
    key: "q3",
    label: "Q3",
    name: "Delegate",
    description: "Urgent, not important. Give these to others.",
    sampleTask: "Confirm travel receipt with ops",
    icon: UsersIcon,
  },
  {
    key: "q4",
    label: "Q4",
    name: "Eliminate",
    description: "Not urgent, not important. Remove these.",
    sampleTask: "Audit unused newsletter folders",
    icon: Trash2Icon,
  },
];

function MatrixPreviewPane({ quadrant }: { quadrant: PreviewQuadrant }) {
  const Icon = quadrant.icon;
  const accent = QUADRANT_ACCENT[quadrant.key];
  const ink = QUADRANT_INK[quadrant.key];

  return (
    <div
      className="flex flex-col overflow-hidden rounded-lg border border-pane-border shadow-[var(--shadow-sm)]"
      style={{ backgroundColor: QUADRANT_WASH[quadrant.key] }}
    >
      <div
        className="flex items-center gap-1.5 border-t-[3px] px-3 py-2"
        style={{ backgroundColor: QUADRANT_HEADER[quadrant.key], borderTopColor: accent }}
      >
        <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: ink }} aria-hidden="true" />
        <h3 className="text-h3 leading-none" style={{ color: ink }}>
          {quadrant.name}
        </h3>
        <span className="kicker ml-auto" style={{ color: ink }}>
          {quadrant.label}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2.5 p-3">
        <p className="text-caption text-gray-700">{quadrant.description}</p>
        <div
          aria-hidden="true"
          className="relative mt-auto rounded-md border border-card-border bg-card py-2 pl-4 pr-3 shadow-[var(--shadow-sm)]"
        >
          <span
            className="pointer-events-none absolute bottom-2 left-0 top-2 w-[3px] rounded-full"
            style={{ backgroundColor: accent }}
          />
          <p className="truncate text-caption font-medium text-foreground">
            {quadrant.sampleTask}
          </p>
        </div>
      </div>
    </div>
  );
}

function MatrixPreview() {
  return (
    <div className="grid grid-cols-1 gap-x-1.5 sm:grid-cols-[20px_minmax(0,1fr)]">
      <div aria-hidden="true" className="hidden sm:block" />
      <div aria-hidden="true" className="mb-2 hidden grid-cols-2 gap-3 sm:grid">
        <p className="m-0 text-center text-eyebrow uppercase text-foreground-muted">Urgent</p>
        <p className="m-0 text-center text-eyebrow uppercase text-foreground-muted">Not urgent</p>
      </div>
      <div aria-hidden="true" className="hidden grid-rows-2 gap-3 sm:grid">
        <p className="m-0 rotate-180 self-center justify-self-center text-eyebrow uppercase text-foreground-muted [writing-mode:vertical-rl]">
          Important
        </p>
        <p className="m-0 rotate-180 self-center justify-self-center text-eyebrow uppercase text-foreground-muted [writing-mode:vertical-rl]">
          Not important
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {PREVIEW_QUADRANTS.map((quadrant) => (
          <MatrixPreviewPane key={quadrant.key} quadrant={quadrant} />
        ))}
      </div>
    </div>
  );
}

export function MatrixSection() {
  return (
    <section id="how-it-works" className="border-b border-border/60 bg-background-accent/60 py-20 sm:py-28">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="lg:grid lg:grid-cols-2 lg:items-center lg:gap-16">
          {/* Explanation column */}
          <div className="order-2 mt-12 lg:order-1 lg:mt-0">
            <ScrollReveal>
              <p className="kicker mb-3 text-accent">
                The Eisenhower Matrix
              </p>
              <h2 className="mb-6 text-display font-semibold tracking-tight text-foreground">
                Sort every task by urgency and importance.
              </h2>
              <div className="max-w-[55ch] space-y-4 leading-relaxed text-foreground-muted">
                <p>
                  President Eisenhower noticed that urgent tasks are rarely important, and
                  important tasks are rarely urgent. GSD puts that insight to work.
                </p>
                <p>
                  Every task you add gets sorted into one of four quadrants based on two
                  simple questions: Is it urgent? Is it important?
                </p>
                <p>
                  The result is a clear picture of where to focus, what to schedule, what
                  to give to someone else, and what to stop doing entirely.
                </p>
              </div>
            </ScrollReveal>
          </div>

          {/* Matrix visual column — authentic miniature of the Strategist's Matrix */}
          <div className="order-1 lg:order-2">
            <ScrollReveal delay={200}>
              <MatrixPreview />
            </ScrollReveal>
          </div>
        </div>
      </div>
    </section>
  );
}
