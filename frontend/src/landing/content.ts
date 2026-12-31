export const WEEKS = [
  { from: "24 Aug", load: 1180 },
  { from: "31 Aug", load: 1290 },
  { from: "7 Sept", load: 1390 },
  { from: "14 Sept", load: 1620 },
];

export const DAYS = [
  { day: "Tue", what: "Track intervals", km: "9.2 km", load: 384 },
  { day: "Wed", what: "Easy run", km: "7.0 km", load: 126 },
  { day: "Thu", what: "Pool swim", km: "2.0 km", load: 225 },
  { day: "Sat", what: "Long run", km: "21.2 km", load: 708 },
  { day: "Sun", what: "Recovery ride", km: "24.0 km", load: 177 },
];

export const QUESTIONS = [
  ["How hard was this week, really?",
    "Every session's minutes are multiplied by how hard it felt, from 1 to 10, and added up. Two easy hours and one brutal interval session can cost you the same, and only one of them shows up in your mileage.",
    "Weeks run Monday to Sunday, with distance and load on one chart."],
  ["Am I actually getting faster?",
    "Pace is worked out for every session. When a run beats your longest distance, longest time or best pace, the record changes on its own, with the date you set it.",
    "Efforts under 1 km don't count towards best pace, so a sprint can't fake a record."],
  ["Am I showing up?",
    "Consistency beats intensity over a season. Your streak counts the days in a row you trained and remembers your best ever.",
    "Today only counts against you once it is over."],
] as const;

export const MEASURES = [
  { label: "Volume", items: [
    ["Total distance", "Every kilometre, across every sport."],
    ["Weekly distance", "Grouped into weeks that start on Monday."],
    ["Total time", "Often a more honest measure than distance."],
  ] },
  { label: "Intensity", items: [
    ["Training load", "Minutes times effort, added up for the week."],
    ["Load ratio", "This week against your last four."],
    ["Heart rate", "Optional. Suggests an effort score for you."],
  ] },
  { label: "Progress", items: [
    ["Personal records", "Longest distance, longest time, best pace."],
    ["Race predictions", "From your best running of the last 90 days."],
    ["Streaks", "Days in a row, and your longest ever."],
  ] },
] as const;

export const STEPS = [
  ["Create your account", "Sign up with your email and type in the six-digit code we send you."],
  ["Log a session", "Sport, distance, time and how hard it felt. Or import a GPX or FIT file from your watch."],
  ["Watch the numbers build", "Load, pace, records and streaks are worked out again every time you save."],
  ["Train on the evidence", "Push when your load is flat. Back off when it climbs too fast."],
] as const;

export const FAQS = [
  ["Is EnduranceHub free?", "Yes. It's a personal project, with no subscription and no ads."],
  ["What is RPE, and why does it matter?", "RPE is Rate of Perceived Exertion: how hard a session felt, from 1 to 10. Multiplied by the minutes it gives training load, which catches the strain that distance misses. A short, brutal interval session can cost more than a long easy jog."],
  ["Do I need a GPS watch?", "No. You can log a session by hand in a few seconds. If you do have a watch, you can import its GPX or FIT files."],
  ["Which sports can I log?", "28 of them, from running, cycling and swimming to strength work, team sports and yoga. Load works the same way for all of them, so you can compare a football match with a long ride."],
  ["Where is my data stored?", "In EnduranceHub's own database. There are no ads or tracking scripts, and your training is never sold."],
  ["What happens if I delete my account?", "It's scheduled for deletion, and you have five days to change your mind. After that, your profile and every session are permanently removed."],
] as const;
