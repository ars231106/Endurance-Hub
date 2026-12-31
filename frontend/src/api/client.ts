import type { Token } from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    // RFC 9457 problem type, so callers can branch on the code rather than
    // string-matching the message.
    readonly type?: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

/* ---------- tokens ----------
   Access tokens last 30 minutes; the refresh token lasts 30 days and is the
   only thing sent to /refresh. A leaked access token stops working quickly,
   and the refresh token can be revoked server-side. */
export const accessToken = () => localStorage.getItem("token");

export function storeTokens(tok: Token) {
  localStorage.setItem("token", tok.access_token);
  if (tok.refresh_token) localStorage.setItem("refresh", tok.refresh_token);
}

// fetch rejects with the browser's own wording, such as "Failed to fetch".
async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init);
  } catch {
    throw new ApiError(UNREACHABLE, 0);
  }
}

export function clearTokens() {
  localStorage.removeItem("token");
  localStorage.removeItem("refresh");
}

/* One in-flight refresh, shared by every caller. Each rotation revokes the
   previous token, so five requests expiring together would otherwise fire
   five refreshes, four of which fail and log the user out. */
let refreshInFlight: Promise<boolean> | null = null;

const UNREACHABLE = "Can't reach the server. Check your connection and try again.";

// False only when the server refuses the token. A server that is restarting
// or out of reach says nothing about the session, so that throws instead:
// treating it as a refusal logged people out whenever a deploy was running.
async function requestNewTokens(refresh: string): Promise<boolean> {
  try {
    const resp = await send("/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refresh }),
    });
    if (resp.ok) {
      storeTokens((await resp.json()) as Token);
      return true;
    }
    // Another tab may have used this token first; its new one is just as good.
    if (resp.status === 401) return (localStorage.getItem("refresh") ?? refresh) !== refresh;
    throw new ApiError(UNREACHABLE, resp.status);
  } finally {
    // Cleared on the next tick so concurrent callers all see this promise
    // rather than starting a second refresh.
    setTimeout(() => { refreshInFlight = null; }, 0);
  }
}

function refreshSession(): Promise<boolean> {
  const refresh = localStorage.getItem("refresh");
  if (!refresh) return Promise.resolve(false);
  refreshInFlight ??= requestNewTokens(refresh);
  return refreshInFlight;
}

let onSessionExpired = () => {};
export function setSessionExpiredHandler(handler: () => void) {
  onSessionExpired = handler;
}

// Endpoints where a 401 is a real answer ("wrong password"), not an expired
// session - refreshing there would be wrong.
const NO_REFRESH = ["/login", "/verify-email", "/refresh", "/reset-password", "/forgot-password"];

interface ProblemBody { detail?: unknown; type?: string; request_id?: string }

export async function request<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: object,
  extraHeaders: Record<string, string> = {},
  retried = false,
): Promise<T> {
  // A Blob is a file, sent as it is.
  const type = body instanceof Blob ? "application/octet-stream" : "application/json";
  const headers: Record<string, string> = { "Content-Type": type, ...extraHeaders };
  const token = accessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  // The server runs in UTC and needs this to know which day "today" is.
  // Read per request, so it follows someone who travels with a tab open.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone) headers["X-Timezone"] = zone;

  const resp = await send(path, { method, headers, body: body instanceof Blob ? body : body && JSON.stringify(body) });

  if (resp.status === 401 && !NO_REFRESH.includes(path)) {
    // One attempt only: if the refreshed token is also rejected, the session
    // is genuinely over and retrying would loop forever.
    if (!retried && (await refreshSession())) return request<T>(method, path, body, extraHeaders, true);
    clearTokens();
    onSessionExpired();
    throw new ApiError("Session expired - please log in again", 401);
  }

  if (resp.status === 204) return undefined as T;
  const data = (await resp.json().catch(() => ({}))) as unknown;
  if (!resp.ok) {
    const problem = (data ?? {}) as ProblemBody;
    const detail = typeof problem.detail === "string"
      ? problem.detail
      : `Request failed (${resp.status})`;
    // A server-side failure is nothing the user can act on, so give them the
    // one thing that makes it reportable: the id that finds it in the logs.
    const message = resp.status >= 500 && problem.request_id
      ? `${detail} (ref ${problem.request_id})`
      : detail;
    throw new ApiError(message, resp.status, problem.type, problem.request_id);
  }
  return data as T;
}
