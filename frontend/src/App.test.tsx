import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Activity, ActivityInput } from "./api/types";
import { App } from "./App";
import { localDate } from "./lib/dates";
import { anActivity, aUser, fakeApi, ok, problem, type Reply } from "./test/fakeApi";

// Drawing needs a real canvas; the browser is where the chart gets checked.
vi.mock("./dashboard/VolumeChart", () => ({ VolumeChart: ({ weekly }: { weekly: unknown[] }) => <p>chart of {weekly.length} weeks</p> }));

const user = userEvent.setup();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
// The footer repeats these, so say which one is meant.
const inBar = (name: string) => within(screen.getByRole("banner")).getByRole("button", { name });
const dialog = () => within(screen.getByRole("dialog"));
const start = (resetToken: string | null = null) => render(<App resetToken={resetToken} />);

async function openSignedIn() {
  localStorage.setItem("token", "access-1");
  start();
  await screen.findByText(/Your best is 9/);
}

describe("signing in", () => {
  test("registering asks for the emailed code, then opens the dashboard", async () => {
    const api = fakeApi();
    start();
    await user.click(button("Get started"));
    await user.type(screen.getByLabelText("Name"), "Sam Lee");
    await user.type(screen.getByLabelText("Email"), " sam@example.com ");
    await user.type(screen.getByLabelText("Password"), "Str0ng!pass");
    await user.click(button("Create account"));

    await user.click(await screen.findByLabelText("Digit 1"));
    await user.paste("123 456");
    await user.click(button("Verify & continue"));

    await screen.findByText(/Your best is 9/);
    expect(api.to("POST /register")[0]!.body).toEqual({ name: "Sam Lee", email: "sam@example.com", password: "Str0ng!pass" });
    expect(api.to("POST /verify-email")[0]!.body).toEqual({ email: "sam@example.com", code: "123456" });
    expect(api.to("POST /resend-otp")).toHaveLength(0);
    expect(localStorage.getItem("rememberedEmail")).toBe("sam@example.com");
  });

  async function logIn(password = "Str0ng!pass") {
    start();
    await user.click(inBar("Log in"));
    await user.type(screen.getByLabelText("Email"), "sam@example.com");
    await user.type(screen.getByLabelText("Password"), password);
    await user.click(within(screen.getByRole("form")).getByRole("button", { name: "Log in" }));
  }

  test("a wrong password is reported and stores nothing", async () => {
    fakeApi({ "POST /login": () => problem(401, "Incorrect email or password") });
    await logIn("nope");
    await screen.findByText("Incorrect email or password");
    expect(localStorage.getItem("token")).toBeNull();
    expect(localStorage.getItem("rememberedEmail")).toBeNull();
  });

  test("an unverified account is sent a code and asked for it", async () => {
    const api = fakeApi({ "POST /login": () => problem(403, "Email not verified") });
    await logIn();
    await screen.findByText("New code sent.");
    expect(api.to("POST /resend-otp")[0]!.body).toEqual({ email: "sam@example.com" });
    expect(button(/Resend in \d+s/)).toHaveProperty("disabled", true);
  });

  test("the password itself is never put in storage", async () => {
    fakeApi();
    await logIn();
    await screen.findByText(/Your best is 9/);
    expect(JSON.stringify({ ...localStorage })).not.toContain("Str0ng!pass");
  });

  test("a returning visitor with a dead session lands on the home page", async () => {
    localStorage.setItem("token", "stale");
    fakeApi({ "GET /me": () => problem(401, "expired") });
    start();
    await waitFor(() => expect(localStorage.getItem("token")).toBeNull());
    expect(button("Get started")).toBeTruthy();
  });

  test("a server that is down does not end the session", async () => {
    localStorage.setItem("token", "access-1");
    localStorage.setItem("refresh", "refresh-1");
    fakeApi({ "GET /me": () => problem(503, "The server is busy.") });
    start();
    await screen.findByText("The server is busy.");
    expect(localStorage.getItem("token")).toBe("access-1");
    expect(localStorage.getItem("refresh")).toBe("refresh-1");
  });

  test("logging out revokes the refresh token on the server too", async () => {
    const api = fakeApi();
    localStorage.setItem("refresh", "refresh-1");
    await openSignedIn();
    await user.click(button("Account menu"));
    await user.click(inBar("Log out"));
    expect(button("Get started")).toBeTruthy();
    expect(api.to("POST /logout")[0]!.body).toEqual({ refresh_token: "refresh-1" });
    expect(localStorage.getItem("token")).toBeNull();
  });
});

describe("resetting a password", () => {
  test("a reset link beats an existing session", async () => {
    localStorage.setItem("token", "someone-else");
    const api = fakeApi();
    start("reset-token");
    await user.type(screen.getByLabelText("New password"), "weak");
    await user.click(button("Set new password"));
    await screen.findByText("Password still needs: 8+ characters, uppercase, number, special");
    expect(api.calls).toHaveLength(0);

    await user.clear(screen.getByLabelText("New password"));
    await user.type(screen.getByLabelText("New password"), "N3w!password");
    await user.click(button("Set new password"));
    await screen.findByText(/Your best is 9/);
    expect(api.to("POST /reset-password")[0]!.body).toEqual({ token: "reset-token", new_password: "N3w!password" });
    expect(localStorage.getItem("token")).toBe("access-1");
  });

  test("asking for a link carries over the typed email", async () => {
    const api = fakeApi({ "POST /forgot-password": () => ({ status: 202, body: { message: "On its way." } }) });
    start();
    await user.click(inBar("Log in"));
    await user.type(screen.getByLabelText("Email"), "sam@example.com");
    await user.click(button("Reset it"));
    await user.click(button("Send reset link"));
    await screen.findByText("On its way.");
    expect(api.to("POST /forgot-password")[0]!.body).toEqual({ email: "sam@example.com" });
  });
});

describe("the dashboard", () => {
  let activities: Activity[];
  beforeEach(() => { activities = [anActivity({ notes: "<img src=x onerror=alert(1)>" })]; });
  const saved = (body: unknown) => body as ActivityInput;

  test("notes are shown as text, never as markup", async () => {
    fakeApi({}, activities);
    await openSignedIn();
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });

  test("N opens the form, and a logged run appears in the feed", async () => {
    const api = fakeApi({}, activities);
    await openSignedIn();
    await user.keyboard("n");
    await user.click(dialog().getByRole("button", { name: "Log session" }));
    expect(dialog().getByText("Duration and effort are both required.")).toBeTruthy();

    await user.type(dialog().getByLabelText("Duration (min)"), "30");
    await user.click(dialog().getByRole("button", { name: "7" }));
    await user.click(dialog().getByRole("button", { name: "Log session" }));
    expect(dialog().getByText("Run needs a distance in km.")).toBeTruthy();

    await user.type(dialog().getByLabelText("Distance (km)"), "5.5");
    await user.click(dialog().getByRole("button", { name: "Log session" }));
    await screen.findByText("Showing 2 of 2 sessions");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.to("POST /activities")[0]!.body).toEqual({
      activity_type: "run", distance_km: 5.5, duration_min: 30, rpe: 7, avg_hr: null, date: localDate(), notes: null,
    });
  });

  test("saving twice sends one session, and a retry keeps its key", async () => {
    let answer: (reply: Reply) => void = () => {};
    const api = fakeApi({ "POST /activities": () => new Promise<Reply>((resolve) => { answer = resolve; }) }, activities);
    await openSignedIn();
    await user.keyboard("n");
    await user.type(dialog().getByLabelText("Distance (km)"), "5");
    await user.type(dialog().getByLabelText("Duration (min)"), "30");
    await user.click(dialog().getByRole("button", { name: "7" }));
    const save = dialog().getByRole("button", { name: "Log session" });
    await user.click(save);
    await user.click(save);
    expect(api.to("POST /activities")).toHaveLength(1);

    const keys = () => api.to("POST /activities").map((c) => c.headers["Idempotency-Key"]);
    answer(problem(503, "The server is busy."));
    await dialog().findByText("The server is busy.");
    await user.click(save);
    expect(keys()).toHaveLength(2);
    expect(keys()[0]).toBeTruthy();
    expect(keys()[1]).toBe(keys()[0]);
    answer(problem(503, "The server is busy."));
    await waitFor(() => expect(save).toHaveProperty("disabled", false));

    // Changed numbers are a different session, so they need a new key.
    await user.type(dialog().getByLabelText("Duration (min)"), "5");
    await user.click(save);
    expect(keys()[2]).not.toBe(keys()[0]);
  });

  test("sessions beyond the first page can be reached", async () => {
    const many = Array.from({ length: 230 }, (_, i) => anActivity({ id: 1000 - i, notes: `note ${i}` }));
    fakeApi({}, many);
    await openSignedIn();
    expect(screen.queryByText("note 229")).toBeNull();
    await user.click(button("Load older sessions (30 more)"));
    await screen.findByText("note 229");
    expect(screen.getByText("Showing 230 of 230 sessions")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Load older/ })).toBeNull();
  });

  test("switching to a sport without distance drops the distance", async () => {
    const api = fakeApi({}, activities);
    await openSignedIn();
    await user.click(button("Log activity"));
    await user.type(dialog().getByLabelText("Distance (km)"), "5");
    await user.click(dialog().getByRole("button", { name: "Strength", pressed: false }));
    expect(dialog().queryByLabelText("Distance (km)")).toBeNull();
    await user.type(dialog().getByLabelText("Duration (min)"), "45");
    await user.click(dialog().getByRole("button", { name: "8" }));
    await user.click(dialog().getByRole("button", { name: "Log session" }));
    await screen.findByText("Showing 2 of 2 sessions");
    expect(saved(api.to("POST /activities")[0]!.body)).toMatchObject({ activity_type: "strength", distance_km: null });
  });

  test("editing starts from the saved session and updates it", async () => {
    const api = fakeApi({ "PUT /activities/1": () => ok(activities[0]) }, activities);
    await openSignedIn();
    await user.click(button("Edit"));
    const distance = dialog().getByLabelText("Distance (km)");
    expect(distance).toHaveProperty("value", "10");
    await user.clear(distance);
    await user.type(distance, "12");
    await user.click(dialog().getByRole("button", { name: "Save changes" }));
    await screen.findByText("Session updated");
    expect(saved(api.to("PUT /activities/1")[0]!.body)).toMatchObject({ distance_km: 12, duration_min: 50, rpe: 6 });
    expect(api.to("GET /analytics/summary")).toHaveLength(2);
  });

  test("deleting asks first", async () => {
    const api = fakeApi({ "DELETE /activities/1": () => { activities.pop(); return { status: 204 }; } }, activities);
    await openSignedIn();
    await user.click(button("Delete"));
    expect(api.to("DELETE /activities/1")).toHaveLength(0);
    await user.click(dialog().getByRole("button", { name: "Delete" }));
    await screen.findByText(/Nothing logged yet/);
  });

  test("the card menu copies a session to today", async () => {
    activities[0]!.date = "2026-01-05";
    const api = fakeApi({}, activities);
    await openSignedIn();
    await user.click(button("Session options"));
    await user.click(button("Duplicate to today"));
    await screen.findByText("Session copied to today");
    expect(api.to("POST /activities")[0]!.body).toEqual({ ...activities[0]!, id: undefined, date: localDate() });
  });

  test("an effort is suggested once typing pauses, and only for the latest numbers", async () => {
    const slow: ((reply: ReturnType<typeof ok>) => void)[] = [];
    const api = fakeApi({ "POST /activities/suggest-rpe": () => new Promise((resolve) => slow.push(resolve)) }, activities);
    await openSignedIn();
    await user.click(button("Log activity"));
    const field = (label: string) => dialog().getByLabelText(label);
    const suggestion = (rpe: number) => ok({ rpe, via: "pace", basis: { intensity: 0.8, threshold_pace: 5 } });

    vi.useFakeTimers();
    fireEvent.change(field("Distance (km)"), { target: { value: "5" } });
    fireEvent.change(field("Duration (min)"), { target: { value: "3" } });
    act(() => { vi.advanceTimersByTime(200); });
    fireEvent.change(field("Duration (min)"), { target: { value: "30" } });
    act(() => { vi.advanceTimersByTime(250); });
    fireEvent.change(field("Duration (min)"), { target: { value: "40" } });
    act(() => { vi.advanceTimersByTime(250); });
    vi.useRealTimers();
    expect(api.to("POST /activities/suggest-rpe").map((c) => (c.body as ActivityInput).duration_min)).toEqual([30, 40]);

    slow[1]!(suggestion(4));
    await dialog().findByText("RPE 4");
    slow[0]!(suggestion(9));
    await new Promise((r) => setTimeout(r, 20));
    expect(dialog().queryByText("RPE 9")).toBeNull();

    await user.click(dialog().getByRole("button", { name: "Use it" }));
    expect(dialog().getByRole("button", { name: "4" }).getAttribute("aria-pressed")).toBe("true");
    expect(dialog().queryByText("RPE 4")).toBeNull();
  });

  test("weekly goals are saved per sport, with hours and minutes combined", async () => {
    fakeApi({}, activities);
    await openSignedIn();
    await user.click(button("Edit weekly goals"));
    await user.clear(dialog().getByLabelText("Run km"));
    await user.type(dialog().getByLabelText("Yoga hours"), "1");
    await user.type(dialog().getByLabelText("Yoga minutes"), "30");
    await user.click(dialog().getByRole("button", { name: "Save goals" }));
    expect(JSON.parse(localStorage.getItem("weeklyGoals")!)).toEqual({ yoga: 90 });
    expect(screen.getByText(/1h 30m/)).toBeTruthy();
  });

  test("changing the range reloads only the chart", async () => {
    const api = fakeApi({}, activities);
    await openSignedIn();
    expect(screen.getByText("chart of 8 weeks")).toBeTruthy();
    await user.click(button("12w"));
    await screen.findByText("chart of 12 weeks");
    expect(api.to("GET /analytics/summary")).toHaveLength(1);
  });

  test("Escape closes the form", async () => {
    fakeApi({}, activities);
    await openSignedIn();
    await user.click(button("Log activity"));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("a scheduled deletion can be cancelled", async () => {
    fakeApi({
      "GET /me": () => ok(aUser({ delete_requested_at: "2026-07-01T00:00:00Z" })),
      "POST /me/cancel-deletion": () => ok(aUser()),
    }, activities);
    await openSignedIn();
    await user.click(button("Cancel deletion"));
    await screen.findByText("Deletion cancelled. Welcome back");
    expect(screen.queryByText(/permanently deleted on/)).toBeNull();
  });

  test("a failed load says so", async () => {
    fakeApi({ "GET /analytics/streak": () => problem(503, "Service unavailable") });
    localStorage.setItem("token", "access-1");
    start();
    await screen.findByText("Service unavailable");
  });
});

describe("importing a workout", () => {
  const job = { id: 7, status: "pending", error: null, created: 0, duplicates: 0 };
  const file = new File(["<gpx/>"], "run.gpx");
  const choose = async () => {
    await openSignedIn();
    await user.click(screen.getAllByRole("button", { name: /Log activity/ })[0]!);
    await user.upload(screen.getByLabelText("Workout file"), file);
  };

  test("the file is sent as it is, and waited for", async () => {
    const api = fakeApi({
      "POST /activities/import": () => ({ status: 202, body: job }),
      "GET /activities/import/7": () => ok({ ...job, status: "done", created: 1 }),
    });
    await choose();
    await screen.findByText("Session imported", {}, { timeout: 3000 });
    const [sent] = api.to("POST /activities/import");
    expect(sent!.body).toBe(file);
    expect(sent!.path).toContain("sport=run");
    expect(sent!.headers["Content-Type"]).toBe("application/octet-stream");
  });

  test.each([
    [{ ...job, status: "failed", error: "This GPX file is damaged" }, "This GPX file is damaged"],
    [{ ...job, status: "done", duplicates: 1 }, "You have already imported this workout."],
  ])("the form stays open and says what went wrong", async (answer, message) => {
    fakeApi({ "POST /activities/import": () => ({ status: 202, body: answer }) });
    await choose();
    await dialog().findByText(message);
    expect(button("Log session")).toHaveProperty("disabled", false);
  });
});

test("race predictions leave out what the running says nothing about", async () => {
  const race = (name: string, minutes: number | null) =>
    ({ race: name, distance_km: 5, predicted_min: minutes, pace_min_per_km: null, based_on: null });
  fakeApi({ "GET /analytics/race-predictions": () => ok([race("Half marathon", 95), race("Marathon", null)]) });
  await openSignedIn();
  expect(screen.getByText("Half marathon").parentElement!.textContent).toBe("Half marathon1h 35m");
  expect(screen.getByText("Marathon").parentElement!.textContent).toBe("Marathon–");
});
