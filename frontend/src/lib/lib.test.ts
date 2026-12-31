import { beforeEach, describe, expect, test, vi } from "vitest";
import type { User } from "../api/types";
import { anActivity, aUser } from "../test/fakeApi";
import { thisWeekBySport, trainingCalendar, visibleActivities } from "./activities";
import { localDate, relativeDate, weekStart } from "./dates";
import { formatPace, formatTime } from "./format";
import { goalProgress, loadGoals } from "./goals";
import { describeSuggestion, estimatedMaxHr } from "./heartRate";
import { generatePassword, missingRules } from "./password";
import { takeResetToken } from "./session";
import { stepValue } from "./step";

// Thursday 02:00 in Kolkata, which is still Wednesday in UTC.
beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-07-15T20:30:00Z") }); });

describe("dates", () => {
  test("today is the user's date, not UTC's", () => expect(localDate()).toBe("2026-07-16"));
  test("weeks start on Monday", () => {
    expect(weekStart()).toBe("2026-07-13");
    vi.setSystemTime(new Date("2026-07-19T12:00:00+05:30")); // a Sunday
    expect(weekStart()).toBe("2026-07-13");
  });
  test("recent dates are relative", () => {
    expect(["2026-07-16", "2026-07-15", "2026-07-13"].map(relativeDate)).toEqual(["Today", "Yesterday", "3 days ago"]);
    expect(relativeDate("2026-07-01")).toContain("2026");
  });
});

test("times and paces carry into the next unit", () => {
  expect([formatTime(45), formatTime(95), formatTime(119.7)]).toEqual(["45m", "1h 35m", "2h 0m"]);
  expect([formatPace(5.2), formatPace(4.995)]).toEqual(["5:12", "5:00"]);
});

test("stepping stays in range and free of rounding drift", () => {
  const range = { min: 0, max: 1, step: 0.1 };
  expect([stepValue("0.2", 1, range), stepValue("", -1, range), stepValue("1", 1, range)]).toEqual(["0.3", "0", "1"]);
});

test("generated passwords always satisfy every rule", () => {
  for (let i = 0; i < 200; i++) expect(missingRules(generatePassword())).toEqual([]);
  expect(missingRules("abc")).toEqual(["8+ characters", "uppercase", "number", "special"]);
});

describe("goals", () => {
  test("default to 30 km of running, or the single number older versions saved", () => {
    expect(loadGoals()).toEqual({ run: 30 });
    localStorage.setItem("weeklyGoal", "42");
    expect(loadGoals()).toEqual({ run: 42 });
  });
  test("survive a corrupt or outdated saved value", () => {
    localStorage.setItem("weeklyGoals", "{oops");
    expect(loadGoals()).toEqual({ run: 30 });
    localStorage.setItem("weeklyGoals", '{"run": 20, "zorbing": 5}');
    expect(loadGoals()).toEqual({ run: 20 });
  });
  test("combine as an average of shares, each capped at done", () => {
    const { met, overall } = goalProgress({ run: 20, strength: 60 }, { run: 40, strength: 30 });
    expect([met, overall]).toEqual([1, 0.75]);
  });
});

describe("activities", () => {
  const run = anActivity({ id: 1, date: "2026-07-16", notes: "windy" });
  const gym = anActivity({ id: 2, date: "2026-07-13", activity_type: "strength", distance_km: null, duration_min: 90, rpe: 8 });
  const old = anActivity({ id: 3, date: "2026-07-12", distance_km: 21 });
  const all = [gym, old, run];
  const ids = (...view: [Parameters<typeof visibleActivities>[1], Parameters<typeof visibleActivities>[2], Parameters<typeof visibleActivities>[3]]) =>
    visibleActivities(all, ...view).map((a) => a.id);

  test("filter by category, period and notes, then sort", () => {
    expect(ids("all", "all", "date-desc")).toEqual([1, 2, 3]);
    expect(ids("all", "week", "date-asc")).toEqual([2, 1]);
    expect(ids("strength", "all", "date-desc")).toEqual([2]);
    expect(ids("all", "notes", "date-desc")).toEqual([1]);
    expect(ids("all", "all", "dist-desc")).toEqual([3, 1, 2]);
    expect(ids("all", "all", "load-desc")[0]).toBe(2);
  });
  test("weekly progress counts km for distance and minutes for the rest", () => {
    expect(thisWeekBySport(all)).toEqual({ run: 10, strength: 90 });
  });
  test("the calendar covers 91 days ending today", () => {
    const days = trainingCalendar(all);
    expect(days).toHaveLength(91);
    expect(days.at(-1)).toEqual({ date: "2026-07-16", load: 300, level: 3 });
    expect(days.at(-4)!.level).toBe(4);
  });
});

test("a recorded max heart rate wins over the age estimate", () => {
  const max = (over: Partial<User>) => estimatedMaxHr(aUser(over))?.value;
  expect([max({ max_hr: 190, birth_year: 1996 }), max({ birth_year: 1996 }), max({})]).toEqual([190, 187, undefined]);
});

test("a pace suggestion says how personal its threshold is", () => {
  const pace = { rpe: 7, via: "pace" as const, basis: { intensity: 0.9, threshold_pace: 5 } };
  const threshold = { threshold_pace_min_per_km: 5, qualifying_sessions: 0, based_on: null, is_default: true, lookback_days: 90 };
  expect(describeSuggestion(pace, "run", aUser(), { run: { ...threshold, source: "default" } }))
    .toBe("0.90× your 5:00/km threshold · typical value — not personalised yet");
});

test("the reset token leaves the address bar as it is read", () => {
  history.replaceState({}, "", "/?reset=secret-token");
  expect(takeResetToken()).toBe("secret-token");
  expect(location.href).not.toContain("secret-token");
  expect(takeResetToken()).toBeNull();
});
