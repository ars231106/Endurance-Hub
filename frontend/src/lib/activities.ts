import type { Activity } from "../api/types";
import { daysAgo, weekday, weekStart } from "./dates";
import { formatTime } from "./format";
import { type Category, isDistance, meta, type SportId, toSport } from "./sports";

export type Filter = "all" | Exclude<Category, "other">;
export type Scope = "all" | "week" | "month" | "notes";
export type Sort = "date-desc" | "date-asc" | "dist-desc" | "load-desc";

export const loadOf = (a: Activity) => a.duration_min * a.rpe;

// Sessions get a readable title from the weekday and sport, e.g. "Friday Run".
export const sessionTitle = (a: Activity) => `${weekday(a.date)} ${meta(a.activity_type).label}`;

export const amountOf = (a: Activity) =>
  a.distance_km ? `${a.distance_km} km` : formatTime(a.duration_min);

const SORTERS: Record<Sort, (a: Activity, b: Activity) => number> = {
  "date-desc": (a, b) => b.date.localeCompare(a.date) || b.id - a.id,
  "date-asc": (a, b) => a.date.localeCompare(b.date) || a.id - b.id,
  "dist-desc": (a, b) => (b.distance_km ?? 0) - (a.distance_km ?? 0),
  "load-desc": (a, b) => loadOf(b) - loadOf(a),
};

export function visibleActivities(all: Activity[], filter: Filter, scope: Scope, sort: Sort) {
  const monday = weekStart();
  const monthAgo = daysAgo(30);
  return all
    .filter((a) => {
      // Tabs filter by category, so "Strength" covers gym work, CrossFit,
      // calisthenics and HIIT in one click.
      if (filter !== "all" && meta(a.activity_type).cat !== filter) return false;
      if (scope === "week") return a.date >= monday;
      if (scope === "month") return a.date >= monthAgo;
      if (scope === "notes") return Boolean(a.notes);
      return true;
    })
    .sort(SORTERS[sort]);
}

export const mostRecent = (all: Activity[], count: number) =>
  [...all].sort((a, b) => b.date.localeCompare(a.date)).slice(0, count);

export type SportTotals = Partial<Record<SportId, number>>;

// The weekly endpoint returns totals only, so per-sport progress is summed
// here: kilometres for distance sports, minutes for everything else.
export function thisWeekBySport(all: Activity[]): SportTotals {
  const from = weekStart();
  const out: SportTotals = {};
  for (const a of all) {
    if (a.date < from) continue;
    const sport = toSport(a.activity_type);
    out[sport] = (out[sport] ?? 0) + (isDistance(sport) ? (a.distance_km ?? 0) : a.duration_min);
  }
  return out;
}

export interface CalendarDay { date: string; load: number; level: 0 | 1 | 2 | 3 | 4 }

export function trainingCalendar(all: Activity[], days = 91): CalendarDay[] {
  const byDay = new Map<string, number>();
  for (const a of all) byDay.set(a.date, (byDay.get(a.date) ?? 0) + loadOf(a));
  return Array.from({ length: days }, (_, i) => {
    const date = daysAgo(days - 1 - i);
    const load = byDay.get(date) ?? 0;
    const level = load === 0 ? 0 : load < 150 ? 1 : load < 300 ? 2 : load < 500 ? 3 : 4;
    return { date, load, level };
  });
}
