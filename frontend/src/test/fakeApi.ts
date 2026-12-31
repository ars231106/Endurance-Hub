import { vi } from "vitest";
import type { Activity, User } from "../api/types";
import { daysAgo } from "../lib/dates";

export interface Call { method: string; path: string; body: unknown; headers: Record<string, string> }
export type Reply = { status: number; body?: unknown };
type Route = (call: Call) => Reply | Promise<Reply>;

export const ok = (body: unknown = {}): Reply => ({ status: 200, body });
export const problem = (status: number, detail: unknown, extra = {}): Reply => ({ status, body: { detail, ...extra } });

export const aUser = (over: Partial<User> = {}): User => ({
  id: 1, name: "Sam Lee", email: "sam@example.com", delete_requested_at: null,
  birth_year: null, resting_hr: null, max_hr: null, ...over,
});

export const anActivity = (over: Partial<Activity> = {}): Activity => ({
  id: 1, activity_type: "run", distance_km: 10, duration_min: 50, rpe: 6,
  avg_hr: null, date: daysAgo(0), notes: null, ...over,
});

const week = (n: number) => ({ week_start: daysAgo(7 * n), activities: 1, distance_km: 10, duration_min: 50, training_load: 300 });
const tokens = ok({ access_token: "access-1", refresh_token: "refresh-1", token_type: "bearer", expires_in: 1800 });

// Stands in for the server at the network edge, so the real client, state and
// components all run. A test overrides only the routes it is about.
export function fakeApi(overrides: Record<string, Route> = {}, activities: Activity[] = []) {
  const calls: Call[] = [];
  const routes: Record<string, Route> = {
    "POST /login": () => tokens,
    "POST /register": () => ({ status: 201, body: aUser() }),
    "POST /verify-email": () => tokens,
    "POST /reset-password": () => tokens,
    "POST /resend-otp": () => ok({ message: "Verification code sent" }),
    "POST /logout": () => ok(),
    "GET /me": () => ok(aUser()),
    "GET /analytics/summary": () => ok({
      total_activities: activities.length, total_distance_km: 10, total_duration_min: 50, avg_pace_min_per_km: 5,
      avg_rpe: 6, longest_activity_km: 10, distance_sessions: 1, other_sessions: 0,
    }),
    "GET /analytics/weekly": ({ path }) => ok(Array.from({ length: Number(path.split("=")[1]) }, (_, i) => week(i)).reverse()),
    "GET /analytics/records": () => ok({ longest_distance: null, longest_duration: null, best_pace: null }),
    "GET /analytics/streak": () => ok({ current_streak: 3, longest_streak: 9 }),
    "GET /analytics/load-metrics": () => ok({
      acute_load: 300, chronic_load: 280, acwr: 1.07, acwr_status: "optimal", monotony: 1.2,
      monotony_status: "healthy variation", strain: 360, history_days: 40, daily_load: Array(28).fill(10),
    }),
    "GET /analytics/thresholds": () => ok({}),
    "GET /analytics/race-predictions": () => ok([]),
    "GET /activities": ({ path }) => {
      const query = new URLSearchParams(path.split("?")[1]);
      const from = Number(query.get("offset"));
      return ok(activities.slice(from, from + Number(query.get("limit"))));
    },
    "POST /activities": ({ body }) => {
      const created = { ...(body as Activity), id: activities.length + 100 };
      activities.push(created);
      return { status: 201, body: created };
    },
    "POST /activities/suggest-rpe": () => ok(null),
    ...overrides,
  };

  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const call: Call = {
      method: init.method ?? "GET", path, headers: init.headers as Record<string, string>,
      body: typeof init.body === "string" ? JSON.parse(init.body) : init.body,
    };
    calls.push(call);
    const route = routes[`${call.method} ${path.split("?")[0]}`];
    if (!route) throw new Error(`No fake route for ${call.method} ${path}`);
    const { status, body } = await route(call);
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  });

  return { calls, to: (route: string) => calls.filter((c) => `${c.method} ${c.path.split("?")[0]}` === route) };
}
