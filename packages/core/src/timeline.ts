const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface TimelinePhaseInput {
  id: string;
  name: string;
  status: "upcoming" | "current" | "done";
  /** YYYY-MM-DD, or null when the phase has no target date yet. */
  targetDate: string | null;
}

export interface TimelinePhaseSpan {
  id: string;
  name: string;
  status: TimelinePhaseInput["status"];
  start: number;
  end: number;
  /** No target date: the span runs to the edge of the chart and is drawn open-ended. */
  open: boolean;
}

export interface TimelineScale {
  start: number;
  end: number;
  /** Percentage along the axis, clamped to 0..100. */
  at(time: number): number;
  ticks: { time: number; label: string; at: number }[];
  phases: (TimelinePhaseSpan & { left: number; width: number })[];
  today: number;
}

/** Calendar dates are days, not instants: read YYYY-MM-DD as noon UTC so no time zone moves them. */
export function calendarDateToTime(date: string): number {
  return Date.parse(`${date}T12:00:00Z`);
}

/**
 * A to-scale axis covering every phase, release and merge, plus today. Phases run back to back: each
 * starts where the previous one ends; the first starts two weeks before its target or at the earliest point.
 */
export function buildTimelineScale(phases: readonly TimelinePhaseInput[], points: readonly number[], now: number): TimelineScale {
  const targets = phases.map((phase) => (phase.targetDate ? calendarDateToTime(phase.targetDate) : null));
  const known = [...targets.filter((time): time is number => time !== null), ...points, now];
  const firstTarget = targets.find((time) => time !== null) ?? null;
  const earliest = Math.min(...known, firstTarget !== null ? firstTarget - 14 * DAY_MS : now - 14 * DAY_MS);
  const latest = Math.max(...known);
  const span = Math.max(latest - earliest, 14 * DAY_MS);
  const padding = Math.max(span * 0.04, DAY_MS);
  const start = earliest - padding;
  const end = latest + padding;
  const at = (time: number): number => Math.min(100, Math.max(0, ((time - start) / (end - start)) * 100));

  const spans: TimelinePhaseSpan[] = [];
  let cursor = earliest;
  phases.forEach((phase, index) => {
    const target = targets[index] ?? null;
    const phaseEnd = target ?? end;
    const phaseStart = Math.min(cursor, phaseEnd);
    spans.push({ id: phase.id, name: phase.name, status: phase.status, start: phaseStart, end: phaseEnd, open: target === null });
    if (target !== null) cursor = Math.max(cursor, target);
  });

  const ticks: TimelineScale["ticks"] = [];
  const first = new Date(start);
  let tick = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1);
  while (tick < end) {
    const date = new Date(tick);
    const label = date.getUTCMonth() === 0 ? `${MONTHS[0]} ${date.getUTCFullYear()}` : MONTHS[date.getUTCMonth()]!;
    ticks.push({ time: tick, label, at: at(tick) });
    tick = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  }

  return {
    start,
    end,
    at,
    ticks,
    phases: spans.map((phase) => ({ ...phase, left: at(phase.start), width: Math.max(at(phase.end) - at(phase.start), 0.5) })),
    today: at(now),
  };
}
