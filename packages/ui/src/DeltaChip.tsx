import { cx } from "./cx";
import { Icon } from "./Icon";

export interface DeltaChipProps {
  /** The movement; its sign picks the arrow and tone. */
  value: number;
  /** What the number counts and over what period, such as "done this week". Never a bare number. */
  children: React.ReactNode;
  className?: string;
}

/** Up and good is success, down is warning (slipping is not failing), no change is neutral. */
export function DeltaChip({ value, children, className }: DeltaChipProps) {
  const tone = value > 0 ? null : value < 0 ? "orx-delta--down" : "orx-delta--flat";
  return (
    <span className={cx("orx-delta", tone, className)}>
      {value !== 0 ? <Icon name={value > 0 ? "up" : "down"} /> : null}
      {children}
    </span>
  );
}
