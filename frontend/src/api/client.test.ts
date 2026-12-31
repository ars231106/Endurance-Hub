import { expect, test, vi } from "vitest";
import { fakeApi, ok, problem } from "../test/fakeApi";
import { ApiError, request, setSessionExpiredHandler } from "./client";

const signIn = () => { localStorage.setItem("token", "old"); localStorage.setItem("refresh", "refresh-0"); };
const onlyNewToken = ({ headers }: { headers: Record<string, string> }) =>
  headers.Authorization === "Bearer new" ? ok("data") : problem(401, "expired");
const renew = () => ok({ access_token: "new", refresh_token: "refresh-1" });

test("requests that expire together share one refresh", async () => {
  signIn();
  const api = fakeApi({ "GET /a": onlyNewToken, "GET /b": onlyNewToken, "GET /c": onlyNewToken, "POST /refresh": renew });
  const answers = await Promise.all(["/a", "/b", "/c"].map((p) => request("GET", p)));
  expect(answers).toEqual(["data", "data", "data"]);
  expect(api.to("POST /refresh")).toHaveLength(1);
  expect(api.to("POST /refresh")[0]!.body).toEqual({ refresh_token: "refresh-0" });
  expect(localStorage.getItem("refresh")).toBe("refresh-1");
});

test("a renewed token that is also refused ends the session instead of looping", async () => {
  signIn();
  const expired = vi.fn();
  setSessionExpiredHandler(expired);
  const api = fakeApi({ "GET /a": () => problem(401, "no"), "POST /refresh": renew });
  await expect(request("GET", "/a")).rejects.toThrow("Session expired - please log in again");
  expect(api.to("GET /a")).toHaveLength(2);
  expect(expired).toHaveBeenCalledOnce();
  expect(localStorage.getItem("token")).toBeNull();
  expect(localStorage.getItem("refresh")).toBeNull();
});

test("a 401 from login means a wrong password, not an expired session", async () => {
  signIn();
  const api = fakeApi({ "POST /login": () => problem(401, "Incorrect email or password") });
  await expect(request("POST", "/login", {})).rejects.toThrow("Incorrect email or password");
  expect(api.to("POST /refresh")).toHaveLength(0);
});

test("every request says which time zone the browser is in", async () => {
  const api = fakeApi({ "GET /a": () => ok() });
  await request("GET", "/a");
  // Older ICU data still calls Kolkata by its former name.
  expect(api.calls[0]!.headers["X-Timezone"]).toMatch(/^Asia\/(Kolkata|Calcutta)$/);
});

test("only a server fault quotes the request id", async () => {
  fakeApi({
    "GET /broken": () => problem(500, "Something went wrong", { request_id: "abc" }),
    "GET /missing": () => problem(404, "Not found", { request_id: "abc", type: "x/not-found" }),
    "GET /invalid": () => problem(422, [{ msg: "bad" }]),
  });
  await expect(request("GET", "/broken")).rejects.toThrow("Something went wrong (ref abc)");
  await expect(request("GET", "/missing")).rejects.toEqual(new ApiError("Not found", 404, "x/not-found", "abc"));
  await expect(request("GET", "/invalid")).rejects.toThrow("Request failed (422)");
});
