const SHORT_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** target_date is a calendar date (YYYY-MM-DD); format it without shifting time zones. */
export function formatCalendarDate(isoDate: string): string {
  return SHORT_DATE.format(new Date(`${isoDate}T00:00:00Z`));
}

export function isPastCalendarDate(isoDate: string, now: Date = new Date()): boolean {
  const today = now.toISOString().slice(0, 10);
  return isoDate < today;
}

export function formatRelativeExpiry(isoTimestamp: string, now: Date = new Date()): string {
  if (/^\+?infinity$/i.test(isoTimestamp.trim())) return "Never expires";
  const msLeft = new Date(isoTimestamp).getTime() - now.getTime();
  if (msLeft <= 0) return "Expired";
  const hours = Math.round(msLeft / (60 * 60 * 1000));
  if (hours < 24) return `${Math.max(1, hours)}h left`;
  return `${Math.round(hours / 24)}d left`;
}
