import type { ActivitySegment, ActivityTone } from "@orchestratr/core";

export interface ActivityItem {
  id: string | number;
  tone: ActivityTone;
  segments: ActivitySegment[];
  timeLabel: string;
  dateTime: string;
}

const DOT_CLASS: Record<ActivityTone, string> = {
  merge: "dot dot--merge",
  claim: "dot dot--claim",
  warn: "dot dot--warn",
  danger: "dot dot--danger",
  release: "dot dot--release",
  neutral: "dot",
};

export function ActivityFeed({ items, emptyText = "Nothing has happened yet." }: { items: readonly ActivityItem[]; emptyText?: string }) {
  if (items.length === 0) return <p className="caption m-0 py-3 text-muted">{emptyText}</p>;
  return (
    <ul className="orx-activity" aria-live="polite">
      {items.map((item) => (
        <li key={item.id}>
          <span className={DOT_CLASS[item.tone]} aria-hidden />
          <span className="min-w-0">
            {item.segments.map((segment, index) => ("code" in segment ? <code key={index}>{segment.code}</code> : <span key={index}>{segment.text}</span>))}
          </span>
          <time dateTime={item.dateTime}>{item.timeLabel}</time>
        </li>
      ))}
    </ul>
  );
}
