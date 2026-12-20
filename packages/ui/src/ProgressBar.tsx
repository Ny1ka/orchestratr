import { PROGRESS_RULE_TEXT, toPercent } from "@orchestratr/core";
import { cx } from "./cx";

export interface ProgressBarProps {
  fraction: number;
  label: string;
  large?: boolean;
  showLabelRow?: boolean;
}

export function ProgressBar({ fraction, label, large = false, showLabelRow = false }: ProgressBarProps) {
  const percent = toPercent(fraction);
  const bar = (
    <div
      className={cx("orx-progress", large && "orx-progress--lg")}
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      title={PROGRESS_RULE_TEXT}
    >
      <span style={{ width: `${percent}%` }} />
    </div>
  );
  if (!showLabelRow) return bar;
  return (
    <div>
      <div className="orx-progress-label">
        <span>{label}</span>
        <b>{percent}%</b>
      </div>
      {bar}
    </div>
  );
}
