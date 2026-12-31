import type { RpeSuggestion, Thresholds, User } from "../api/types";
import { shortDate } from "./dates";
import { formatPace } from "./format";

export function estimatedMaxHr(me: User): { value: number; source: string } | null {
  if (me.max_hr) return { value: me.max_hr, source: "your recorded max" };
  if (!me.birth_year) return null;
  const age = new Date().getFullYear() - me.birth_year;
  // Tanaka (2001) is more accurate across ages than the old 220-age.
  return { value: Math.round(208 - 0.7 * age), source: `age ${age}, Tanaka formula` };
}

// Says where the threshold came from, so the user knows how much to trust the
// suggestion rather than seeing a bare number.
function provenance(sport: string, thresholds: Thresholds): string {
  const threshold = thresholds[sport];
  const from = threshold?.based_on;
  switch (threshold?.source) {
    case "personal":
      return from ? ` · from your ${from.distance_km} km on ${shortDate(from.date)}` : " · from your training";
    case "estimated":
      return from ? ` · estimated from your ${from.distance_km} km — log a longer one to sharpen it` : " · estimated";
    case "default":
      return " · typical value — not personalised yet";
    default:
      return "";
  }
}

export function describeSuggestion(s: RpeSuggestion, sport: string, me: User, thresholds: Thresholds) {
  if (s.via === "hr") {
    const max = estimatedMaxHr(me);
    return `${s.basis.percent}% ${s.basis.method} (max ~${s.basis.max_hr} bpm${max ? ` from ${max.source}` : ""})`;
  }
  return `${s.basis.intensity.toFixed(2)}× your ${formatPace(s.basis.threshold_pace)}/km threshold`
    + provenance(sport, thresholds);
}
