// The user's calendar date as YYYY-MM-DD. toISOString() converts to UTC
// first, which is yesterday for the first hours of a day east of Greenwich.
export function localDate(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDate(d);
}

// Monday-anchored, to match the weeks the API returns.
export const weekStart = () => daysAgo((new Date().getDay() + 6) % 7);

// Midnight local time; a bare ISO date would parse as midnight UTC.
const atMidnight = (iso: string) => new Date(iso + "T00:00:00");

const show = (iso: string, options: Intl.DateTimeFormatOptions) =>
  atMidnight(iso).toLocaleDateString(undefined, options);

export const weekday = (iso: string) => show(iso, { weekday: "long" });
export const longDate = (iso: string) =>
  show(iso, { day: "numeric", month: "long", year: "numeric" });
export const shortDate = (iso: string) => show(iso, { day: "numeric", month: "short" });

// Recent dates read better as "Today" / "3 days ago" than as ISO strings.
export function relativeDate(iso: string): string {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - atMidnight(iso).getTime()) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return show(iso, { day: "numeric", month: "short", year: "numeric" });
}
