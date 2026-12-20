import type { ReactNode } from "react";

export interface BoardColumnProps {
  title: string;
  count: number;
  emptyText: string;
  children?: ReactNode;
  footer?: ReactNode;
}

export function BoardColumn({ title, count, emptyText, children, footer }: BoardColumnProps) {
  return (
    <section className="orx-column" aria-label={`${title}, ${count} ${count === 1 ? "task" : "tasks"}`}>
      <div className="orx-column__head">
        <span>{title}</span>
        <span className="orx-num">{count}</span>
      </div>
      {count === 0 ? <p className="caption m-0 px-1 text-muted">{emptyText}</p> : children}
      {footer}
    </section>
  );
}
