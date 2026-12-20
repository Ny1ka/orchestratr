import { toPercent, type PhaseStatus } from "@orchestratr/core";
import { cx } from "./cx";
import { ProgressBar } from "./ProgressBar";

export interface PhaseCardProps {
  name: string;
  status: PhaseStatus;
  fraction: number;
  doneCount: number;
  taskCount: number;
  /** A short date such as "Jan 10"; the card adds Done, Due or Overdue. */
  dateLabel: string | null;
  overdue?: boolean;
}

export function PhaseCard({ name, status, fraction, doneCount, taskCount, dateLabel, overdue = false }: PhaseCardProps) {
  return (
    <div className={cx("orx-card orx-phase", `orx-phase--${status}`)}>
      <div className="orx-phase__top">
        <span className="orx-phase__name">{name}</span>
        <span className="orx-phase__pct">{toPercent(fraction)}%</span>
      </div>
      <ProgressBar fraction={fraction} label={`${name} progress`} />
      <div className="orx-phase__meta">
        <span>
          {doneCount} of {taskCount} tasks
        </span>
        {dateLabel ? (
          <span className={overdue ? "orx-phase__date--overdue" : undefined}>
            {status === "done" ? `Done ${dateLabel}` : overdue ? `Overdue · ${dateLabel}` : `Due ${dateLabel}`}
          </span>
        ) : null}
      </div>
    </div>
  );
}
