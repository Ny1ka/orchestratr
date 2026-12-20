import { cx } from "./cx";

export interface VersionTagProps {
  children: string;
  variant?: "latest" | "older" | "area";
}

export function VersionTag({ children, variant = "older" }: VersionTagProps) {
  return (
    <span className={cx("orx-tag", variant === "latest" && "orx-tag--latest", variant === "area" && "orx-tag--area")}>
      {children}
    </span>
  );
}
