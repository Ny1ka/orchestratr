import type { ButtonHTMLAttributes } from "react";
import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "ghost";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

export function Button({ variant = "secondary", className, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx("orx-btn", variant === "primary" && "orx-btn--primary", variant === "ghost" && "orx-btn--ghost", className)}
      {...rest}
    />
  );
}

export function Kbd({ children }: { children: string }) {
  return <kbd className="orx-kbd">{children}</kbd>;
}
