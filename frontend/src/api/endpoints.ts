import { accessToken, clearTokens, request } from "./client";
import type {
  Activity, ActivityInput, LoadMetrics, ProfileUpdate, Records, RpeQuery, RpeSuggestion,
  Streak, Summary, Thresholds, Token, User, Week,
} from "./types";

export const register = (body: { name: string; email: string; password: string }) =>
  request<User>("POST", "/register", body);
export const login = (email: string, password: string) =>
  request<Token>("POST", "/login", { email, password });
export const verifyEmail = (email: string, code: string) =>
  request<Token>("POST", "/verify-email", { email, code });
export const resendOtp = (email: string) =>
  request<{ message: string }>("POST", "/resend-otp", { email });
export const forgotPassword = (email: string) =>
  request<{ message: string }>("POST", "/forgot-password", { email });
export const resetPassword = (token: string, newPassword: string) =>
  request<Token>("POST", "/reset-password", { token, new_password: newPassword });

export const getMe = () => request<User>("GET", "/me");
export const updateProfile = (body: ProfileUpdate) => request<User>("PUT", "/me/profile", body);
export const scheduleDeletion = (password: string) =>
  request<User>("POST", "/me/delete", { password });
export const cancelDeletion = () => request<User>("POST", "/me/cancel-deletion");

// The key names one intention to log a session. Sending it again with the same
// key returns the first answer, so a retry can't log the session twice.
export const createActivity = (body: ActivityInput, key: string = crypto.randomUUID()) =>
  request<Activity>("POST", "/activities", body, { "Idempotency-Key": key });
export const updateActivity = (id: number, body: ActivityInput) =>
  request<Activity>("PUT", `/activities/${id}`, body);
export const deleteActivity = (id: number) => request<void>("DELETE", `/activities/${id}`);
export const suggestRpe = (body: RpeQuery) =>
  request<RpeSuggestion | null>("POST", "/activities/suggest-rpe", body);

export const PAGE = 200;
export const getActivities = (offset = 0) =>
  request<Activity[]>("GET", `/activities?limit=${PAGE}&offset=${offset}`);

export const getWeekly = (weeks: number) =>
  request<Week[]>("GET", `/analytics/weekly?weeks=${weeks}`);

export interface DashboardData {
  summary: Summary;
  weekly: Week[];
  records: Records;
  streak: Streak;
  activities: Activity[];
  status: LoadMetrics;
  thresholds: Thresholds;
}

// Everything together, so every widget agrees with the database.
export async function getDashboard(weeks: number): Promise<DashboardData> {
  const [summary, weekly, records, streak, activities, status, thresholds] = await Promise.all([
    request<Summary>("GET", "/analytics/summary"),
    getWeekly(weeks),
    request<Records>("GET", "/analytics/records"),
    request<Streak>("GET", "/analytics/streak"),
    getActivities(),
    request<LoadMetrics>("GET", "/analytics/load-metrics"),
    request<Thresholds>("GET", "/analytics/thresholds"),
  ]);
  return { summary, weekly, records, streak, activities, status, thresholds };
}

/* The server is told so the refresh token is revoked rather than left live
   for thirty days. Local state goes first and regardless of whether that call
   succeeds - a logout must never appear to fail. */
export function logout() {
  const token = accessToken();
  const refresh = localStorage.getItem("refresh");
  clearTokens();
  if (!token) return;
  fetch("/logout", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ refresh_token: refresh }),
  }).catch(() => { /* already logged out locally; nothing to recover */ });
}
