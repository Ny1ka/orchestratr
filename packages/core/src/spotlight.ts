/** The project home's spotlight: the overall figure, the week's movement and the merges-per-day chart. */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Chart ranges the spotlight offers, in weeks. */
export const CHART_RANGES_WEEKS = [2, 8, 26] as const;
export type ChartRangeWeeks = (typeof CHART_RANGES_WEEKS)[number];
export const DEFAULT_CHART_RANGE: ChartRangeWeeks = 8;

export function parseChartRange(value: string | undefined | null): ChartRangeWeeks {
  const weeks = Number(value);
  return (CHART_RANGES_WEEKS as readonly number[]).includes(weeks) ? (weeks as ChartRangeWeeks) : DEFAULT_CHART_RANGE;
}

/** "48.6%" as its whole part and its muted fraction, the way the spotlight sets it. Clamped to 0 to 100. */
export function splitPercent(fraction: number): { whole: string; frac: string; text: string } {
  const tenths = Math.round(Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0)) * 1000);
  const whole = String(Math.floor(tenths / 10));
  const frac = `.${tenths % 10}%`;
  return { whole, frac, text: `${whole}${frac}` };
}

export interface ChartDay {
  /** UTC calendar date, YYYY-MM-DD. */
  date: string;
  merges: number;
  /** Version tags created that day, oldest first. */
  tags: string[];
  /** Change from the day before (0 for the first day). */
  change: number;
}

function utcDate(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * One bucket per UTC day for the last `weeks` weeks, ending today, oldest first.
 * Merges and releases outside the range, or with unreadable times, are ignored.
 */
export function mergesPerDay(input: {
  merges: readonly { created_at: string }[];
  releases: readonly { created_at: string; tag: string }[];
  weeks: number;
  now: Date;
}): ChartDay[] {
  const dayCount = Math.max(1, Math.round(input.weeks * 7));
  const today = Date.UTC(input.now.getUTCFullYear(), input.now.getUTCMonth(), input.now.getUTCDate());
  const days: ChartDay[] = [];
  const byDate = new Map<string, ChartDay>();
  for (let index = dayCount - 1; index >= 0; index -= 1) {
    const day: ChartDay = { date: utcDate(today - index * DAY_MS), merges: 0, tags: [], change: 0 };
    days.push(day);
    byDate.set(day.date, day);
  }
  for (const merge of input.merges) {
    const time = Date.parse(merge.created_at);
    if (Number.isNaN(time)) continue;
    const day = byDate.get(utcDate(time));
    if (day) day.merges += 1;
  }
  const releases = [...input.releases].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const release of releases) {
    const time = Date.parse(release.created_at);
    if (Number.isNaN(time)) continue;
    byDate.get(utcDate(time))?.tags.push(release.tag);
  }
  for (let index = 1; index < days.length; index += 1) days[index]!.change = days[index]!.merges - days[index - 1]!.merges;
  return days;
}

/** Evenly spaced labels under the chart: always the first and last day, `count` in all when there are enough days. */
export function chartAxisDates(days: readonly ChartDay[], count = 5): string[] {
  if (days.length === 0) return [];
  if (days.length <= count) return days.map((day) => day.date);
  const step = (days.length - 1) / (count - 1);
  return Array.from({ length: count }, (_, index) => days[Math.round(index * step)]!.date);
}

/** Tasks finished in the last seven days: merged through the queue, or moved to Done by hand. Counted once per task. */
export function tasksDoneSince(
  events: readonly { type: string; created_at: string; payload_json: Record<string, unknown> | null }[],
  since: Date,
): number {
  const done = new Set<string>();
  for (const event of events) {
    if (Date.parse(event.created_at) < since.getTime()) continue;
    const payload = event.payload_json ?? {};
    const taskId = typeof payload.task_id === "string" ? payload.task_id : null;
    if (!taskId) continue;
    if (event.type === "merged" || (event.type === "task_moved" && payload.to === "done")) done.add(taskId);
  }
  return done.size;
}

export function weekAgo(now: Date): Date {
  return new Date(now.getTime() - 7 * DAY_MS);
}
