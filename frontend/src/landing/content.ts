import type { IconName } from "../components/glyphs";

type Chip = [icon: IconName, text: string, strong: string];
export const FEATURE_CHIPS: Chip[] = [
  ["run", "Weekly mileage", "auto-computed"],
  ["flame", "Training load", "session-RPE"],
  ["trophy", "Personal records", "tracked live"],
  ["bolt", "Streaks", "day by day"],
  ["trend", "Pace trends", "min/km"],
  ["lock", "JWT auth", "bcrypt hashed"],
  ["mail", "Email OTP", "verified accounts"],
  ["bike", "Runs, rides & swims", "one log"],
];
export const STACK_CHIPS: Chip[] = [
  ["bolt", "FastAPI", "backend"],
  ["clipboard", "PostgreSQL", "storage"],
  ["link", "SQLAlchemy", "ORM"],
  ["check", "Pydantic", "validation"],
  ["ticket", "JWT", "sessions"],
  ["shield", "Bcrypt", "+ salt"],
  ["chart", "Chart.js", "visuals"],
  ["trash", "Soft delete", "5-day grace"],
];

type Pill = [icon: IconName, text: string];
export const TOP_PILLS: Pill[] = [
  ["flame", "Session-RPE training load"],
  ["gauge", "Acute:chronic load ratio"],
  ["trend", "Threshold-pace estimates"],
  ["heart", "Heart-rate effort scores"],
  ["chart", "8-week volume trends"],
];
export const BOTTOM_PILLS: Pill[] = [
  ["target", "Per-sport weekly goals"],
  ["trophy", "Automatic personal records"],
  ["run", "28 sports, one log"],
  ["link", "Daily streak tracking"],
  ["lock", "Verified accounts"],
];

interface MetricTab { label: string; cards: { icon: IconName; title: string; text: string }[] }
export const METRIC_TABS: MetricTab[] = [
  { label: "Volume", cards: [
    { icon: "ruler", title: "Total distance", text: "Every kilometre across every sport, summed and rounded — the headline number on your dashboard." },
    { icon: "calendar", title: "Weekly mileage", text: "Distance bucketed into Monday-anchored weeks, so your training week matches your calendar week." },
    { icon: "clock", title: "Total duration", text: "Time on feet (or bike, or in water) — often the more honest measure of a training block than distance." },
  ] },
  { label: "Intensity", cards: [
    { icon: "flame", title: "Training load", text: "Duration × RPE per session, summed weekly. The session-RPE method used across sports science." },
    { icon: "bolt", title: "Average pace", text: "Minutes per kilometre across your history, and per session in the activity feed." },
    { icon: "gauge", title: "Average effort", text: "Mean RPE across all sessions — a quick read on whether you're training too hard, too often." },
  ] },
  { label: "Consistency", cards: [
    { icon: "link", title: "Current streak", text: "Consecutive days with at least one logged session, with grace until end of day." },
    { icon: "medal", title: "Longest streak", text: "Your all-time best run of consecutive training days, calculated across your full history." },
    { icon: "trophy", title: "Personal records", text: "Longest distance, longest duration and best pace, each stamped with the date you set it." },
  ] },
  { label: "Account", cards: [
    { icon: "lock", title: "Verified accounts", text: "Six-digit email codes with a ten-minute expiry, attempt limits and a resend cooldown." },
    { icon: "ticket", title: "Token-based sessions", text: "Signed JWTs prove who you are on every request — your password travels exactly once." },
    { icon: "trash", title: "Deletion with a grace period", text: "Delete your account and everything in it, with five days to change your mind." },
  ] },
];

export const STEPS = [
  ["Create your account", "Register with your email and confirm the six-digit code we send. Your password is bcrypt-hashed before it ever touches the database."],
  ["Log a session", "Type, distance, duration and how hard it felt. Add a note if you want to remember why the legs were heavy."],
  ["Watch the numbers build", "Load, pace, records and streaks recompute on every save — no refresh button, no waiting for a nightly job."],
  ["Train on the evidence", "Use the weekly chart to plan the next block: push when load is flat, back off when it spikes three weeks running."],
] as const;

export const PERSONAS = [
  ["First 5K", "The new runner", "You're three weeks in and everything feels hard. The streak counter is your accountability, and the pace trend proves you're improving long before it feels that way."],
  ["Marathon block", "The race builder", "You're 14 weeks out and juggling volume against fatigue. Weekly load tells you whether that \"easy\" week was actually easy, and records confirm the long runs are paying off."],
  ["Multi-sport", "The cyclist & swimmer", "Your training doesn't fit a running app. Log rides and swims alongside runs, and let RPE-based load compare sessions that kilometres never could."],
] as const;

export const FAQS = [
  ["Is EnduranceHub free?", "Yes — it's a personal project, not a business. There's no subscription, no ads and no upsell. You run it yourself, so the only cost is where you choose to host it."],
  ["What is RPE, and why does it matter?", "RPE is Rate of Perceived Exertion, a 1–10 scale of how hard a session felt. Multiplied by duration it gives training load, which captures stress that distance alone misses — a short brutal interval session can cost more than a long easy jog."],
  ["Do I need a GPS watch?", "No. You log sessions manually, which takes about ten seconds. GPX and FIT file uploads are on the roadmap for importing watch data automatically."],
  ["Can I track cycling and swimming too?", "Yes. Runs, rides, swims and a catch-all 'other' type all live in the same log, and every metric works across all of them."],
  ["Where is my data stored?", "In your own PostgreSQL database. Nothing is sent anywhere else — no third-party analytics, no data sharing, no exceptions."],
  ["What happens if I delete my account?", "It's scheduled for deletion and you get a five-day window to cancel. After that, your profile, activities and verification codes are permanently removed."],
] as const;
