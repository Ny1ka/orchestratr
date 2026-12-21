"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import { CHART_RANGES_WEEKS, PROGRESS_RULE_TEXT } from "@orchestratr/core";
import { DeltaChip, Icon } from "@orchestratr/ui";
import type { SpotlightView } from "@/lib/views";

export interface SpotlightProps {
  view: SpotlightView;
  overall: number;
  summary: string;
  basePath: string;
}

/** The one spotlight panel: overall progress, the week's movement, and merges per day with tagged days in white. */
export function Spotlight({ view, overall, summary, basePath }: SpotlightProps) {
  const router = useRouter();
  const rangeId = useId();
  const [active, setActive] = useState<number | null>(null);
  const days = view.days;
  const peak = Math.max(1, ...days.map((day) => day.merges));
  const shown = active !== null ? days[active] : undefined;

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (days.length === 0) return;
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : event.key === "Home" ? -days.length : event.key === "End" ? days.length : 0;
    if (step === 0) return;
    event.preventDefault();
    setActive((current) => Math.min(days.length - 1, Math.max(0, (current ?? days.length - 1) + step)));
  }

  return (
    <section className="orx-spotlight" aria-label="Overall progress">
      <div className="orx-spotlight__head">
        <h2 className="orx-spotlight__title m-0">Overall progress</h2>
        <label htmlFor={rangeId} className="sr-only">
          Chart range
        </label>
        <span className="spotlight-range-wrap">
        <select
          id={rangeId}
          className="orx-btn spotlight-range"
          value={view.range}
          onChange={(event) => router.replace(`?range=${event.target.value}`, { scroll: false })}
        >
          {CHART_RANGES_WEEKS.map((weeks) => (
            <option key={weeks} value={weeks}>
              {weeks} weeks
            </option>
          ))}
        </select>
          <ChevronDown size={16} strokeWidth={1.75} aria-hidden />
        </span>
        <Link href={`${basePath}/timeline`} className="orx-iconbtn" aria-label="Open the timeline" title="Open the timeline">
          <Icon name="up" />
        </Link>
      </div>

      <div className="orx-spotlight__figrow">
        <span className="orx-fig orx-fig--xl" title={PROGRESS_RULE_TEXT}>
          {view.figure.whole}
          <span className="frac">{view.figure.frac}</span>
        </span>
        <DeltaChip value={view.doneThisWeek} className="spotlight-delta">
          {view.doneThisWeek} {view.workNoun}
          {view.doneThisWeek === 1 ? "" : "s"} {view.workNoun === "issue" ? "closed" : "done"} this week
        </DeltaChip>
      </div>

      <div>
        <div className="orx-progress orx-progress--lg" role="progressbar" aria-label="Overall progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(overall * 1000) / 10}>
          <span style={{ width: `${Math.min(100, Math.max(0, overall * 100))}%` }} />
        </div>
        <div className="orx-spotlight__sub mt-2">{summary}</div>
      </div>

      <div className="orx-chart">
        <div className="orx-axis mt-0 mb-2">
          <span>Merges per day</span>
          <span>White bars: a version was tagged</span>
        </div>
        {view.totalMerges === 0 && days.every((day) => day.tags.length === 0) ? (
          <p className="spotlight-empty">No merges in the last {view.range} weeks. They show up here as the queue lands tasks.</p>
        ) : null}
        <div
          className="orx-bars"
          role="group"
          tabIndex={0}
          aria-label={`Merges per day over ${view.range} weeks, ${view.totalMerges} in all. Use the arrow keys to read each day.`}
          onKeyDown={onKeyDown}
          onMouseLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
        >
          {days.map((day, index) => (
            <i
              key={day.date}
              style={{ height: `${day.merges === 0 ? 0 : Math.max(4, (day.merges / peak) * 100)}%` }}
              data-release={day.tags.length > 0 ? "" : undefined}
              aria-current={active === index ? "true" : undefined}
              onMouseEnter={() => setActive(index)}
            />
          ))}
        </div>
        {shown ? (
          <div
            className="orx-tooltip"
            role="status"
            style={{
              left: `${Math.min(88, Math.max(12, ((active! + 0.5) / days.length) * 100))}%`,
              // The bars start below the one-line axis header (space-6); the tooltip sits just above the hovered bar.
              top: `calc(var(--size-chart) * ${1 - shown.merges / peak} + var(--space-6) - var(--space-2))`,
            }}
          >
            <div className="orx-tooltip__fig">
              <span>
                {shown.merges} {shown.merges === 1 ? "merge" : "merges"}
              </span>
              {shown.change !== 0 ? (
                <DeltaChip value={shown.change}>{Math.abs(shown.change)}</DeltaChip>
              ) : null}
            </div>
            <div className="orx-tooltip__sub">
              {shown.label}
              {shown.tags.length > 0 ? ` · ${shown.tags.join(", ")} tagged` : ""}
            </div>
          </div>
        ) : (
          <span className="sr-only" role="status" />
        )}
        <div className="orx-axis">
          {view.axis.map((tick) => (
            <span key={tick.date}>{tick.label}</span>
          ))}
        </div>
      </div>
    </section>
  );
}
