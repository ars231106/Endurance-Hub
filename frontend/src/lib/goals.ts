import type { SportTotals } from "./activities";
import { isSport, SPORT_IDS } from "./sports";

// Per sport: km for distance sports, minutes for everything else.
export type Goals = SportTotals;

export function loadGoals(): Goals {
  const saved = localStorage.getItem("weeklyGoals");
  if (saved) {
    try {
      const parsed: unknown = JSON.parse(saved);
      if (parsed && typeof parsed === "object") {
        return Object.fromEntries(Object.entries(parsed).filter(([id, v]) => isSport(id) && v > 0));
      }
    } catch { /* unreadable: fall through to the default */ }
  }
  // The first version stored one number, which meant running.
  const legacy = parseFloat(localStorage.getItem("weeklyGoal") ?? "");
  return { run: legacy > 0 ? legacy : 30 };
}

export const saveGoals = (goals: Goals) =>
  localStorage.setItem("weeklyGoals", JSON.stringify(goals));

export function goalProgress(goals: Goals, done: SportTotals) {
  const rows = SPORT_IDS.flatMap((sport) => {
    const target = goals[sport] ?? 0;
    const amount = done[sport] ?? 0;
    return target > 0 ? [{ sport, target, amount, share: Math.min(amount / target, 1) }] : [];
  });
  return {
    rows,
    met: rows.filter((r) => r.amount >= r.target).length,
    // The average of each sport's own completion, so km and minutes are never
    // added together.
    overall: rows.length ? rows.reduce((sum, r) => sum + r.share, 0) / rows.length : 0,
  };
}
