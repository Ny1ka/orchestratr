import { cx } from "./cx";

export type PillTone = "sync" | "overlap" | "conflict" | "review" | "neutral";

export interface PillProps {
  tone: PillTone;
  children: string;
  live?: boolean;
}

export function Pill({ tone, children, live = false }: PillProps) {
  return (
    <span className={cx("orx-pill", `orx-pill--${tone}`)} aria-live={live ? "polite" : undefined}>
      {children}
    </span>
  );
}
