import type { ReactNode } from "react";
import type { AcwrStatus, Activity, LoadMetrics, RacePrediction, RecordEntry, Records, Streak, Summary, User, Week } from "../api/types";
import { Bib } from "../components/Bib";
import { CountUp } from "../components/CountUp";
import { Icon } from "../components/Icon";
import { InView } from "../components/InView";
import { amountOf, mostRecent, sessionTitle, thisWeekBySport, trainingCalendar } from "../lib/activities";
import { relativeDate } from "../lib/dates";
import { formatPace, formatTime } from "../lib/format";
import { goalProgress, type Goals } from "../lib/goals";
import { isDistance, meta } from "../lib/sports";

// Mid-sentence, "Today" loses its capital but "Nov" in a date must not.
const when = (iso: string) => relativeDate(iso).replace(/^(Today|Yesterday)$/, (word) => word.toLowerCase());

function Card({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <InView className="card">
      <h3>{title}</h3>
      <p className="card-note">{note}</p>
      <div className="card-body">{children}</div>
    </InView>
  );
}

const Kv = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="kv"><span>{label}</span>{children}</div>
);

const ACWR: Record<AcwrStatus, { colour: string; short: string; copy: string }> = {
  "building baseline": { colour: "var(--muted)", short: "Needs two weeks of logs", copy: "Keep logging. The ratio needs about two weeks of history before it means anything." },
  detraining: { colour: "var(--muted)", short: "Below your usual", copy: "This week is well below your recent average. Fine if it's a planned taper, otherwise you're losing fitness." },
  optimal: { colour: "var(--good)", short: "Building safely", copy: "Your week sits in the range associated with steady, sustainable progress." },
  elevated: { colour: "var(--warn)", short: "Stepped up sharply", copy: "You've stepped up sharply. One week is fine; two in a row is worth watching." },
  spike: { colour: "var(--danger)", short: "Time to back off", copy: "This week is far above your recent average, the pattern most associated with injury risk. Consider backing off." },
};

interface ProfileProps { me: User; summary?: Summary; streak?: Streak; status?: LoadMetrics; activities: Activity[] }

export function ProfileHero({ me, summary, streak, status, activities }: ProfileProps) {
  const latest = mostRecent(activities, 1)[0];
  const days = streak?.current_streak ?? 0;
  const stats = [
    ["Sessions", summary?.total_activities ?? 0],
    ["Kilometres", Math.round(summary?.total_distance_km ?? 0)],
    ["Hours", Math.round((summary?.total_duration_min ?? 0) / 60)],
    ["Day streak", days],
  ] as const;
  return (
    <section className="band me" id="overview-top">
      <div className="wrap me-inner">
        <div className="me-copy">
          <h1>{me.name}</h1>
          <p className="me-latest">Latest: {latest ? `${sessionTitle(latest)}, ${when(latest.date)}` : "nothing logged yet"}</p>
          <div className="me-stats">
            {stats.map(([label, value]) => <div key={label}><div className="n"><CountUp value={value} /></div><div>{label}</div></div>)}
          </div>
          <p className="me-note">
            {days === 0 ? "Log a session today to start your streak."
              : `${days} consecutive day${days > 1 ? "s" : ""} of training. Your best is ${streak?.longest_streak}.`}
          </p>
        </div>
        <Bib value={status?.acwr ?? null} left={status ? ACWR[status.acwr_status].short : "Loading"} right="Ease off above 1.5" />
      </div>
    </section>
  );
}

export function GoalsCard({ goals, activities, loaded, onEdit }: { goals: Goals; activities: Activity[]; loaded: boolean; onEdit: () => void }) {
  const { rows, met, overall } = goalProgress(goals, thisWeekBySport(activities));
  return (
    <Card title="Weekly goals" note="A separate target for each sport.">
      {loaded && !rows.length && <p>No targets set yet. Add one per sport to track your week.</p>}
      {loaded && rows.length > 0 && (
        <div className="goal-top">
          <div className="big"><CountUp value={Math.round(overall * 100)} />%</div>
          <div><b>{met}/{rows.length}</b> goals met<br /><span className="muted">{met === rows.length ? "Perfect week" : "Monday to Sunday"}</span></div>
        </div>
      )}
      {loaded && rows.map(({ sport, target, amount, share }) => {
        const show = isDistance(sport) ? (n: number) => `${n.toFixed(1)} km` : formatTime;
        return (
          <div className="goal-row" key={sport}>
            <div className="gtop">
              <span><Icon name={meta(sport).icon} /> {meta(sport).label}</span>
              <span className="gval"><b>{show(amount)}</b> / {show(target)}</span>
            </div>
            <div className="gbar"><div className={`gfill${amount >= target ? " met" : ""}`} style={{ width: `${share * 100}%` }} /></div>
          </div>
        );
      })}
      <button className="text-btn" onClick={onEdit}>Edit weekly goals</button>
    </Card>
  );
}

function loadCopy(load: number, average: number) {
  if (load === 0) return "No load recorded this week yet.";
  if (load > average * 1.15) return "Above your recent average, so watch your recovery.";
  if (load < average * 0.85) return "Lighter than usual so far.";
  return "In line with your recent average.";
}

function weekDelta(current?: Week, previous?: Week) {
  if (!current || !previous?.distance_km) return "–";
  const pct = Math.round(((current.distance_km - previous.distance_km) / previous.distance_km) * 100);
  return pct >= 0 ? `+${pct}%` : `−${-pct}%`;
}

export function TotalsCard({ weekly }: { weekly: Week[] }) {
  const current = weekly.at(-1);
  const load = current?.training_load ?? 0;
  const average = weekly.reduce((sum, w) => sum + w.training_load, 0) / (weekly.length || 1);
  const max = Math.max(...weekly.map((w) => w.training_load), 1);
  return (
    <Card title="Load" note="Minutes times how hard it felt.">
      <div className="big"><CountUp value={load} /></div>
      <p>{loadCopy(load, average)}</p>
      <div className="mini-bars">
        {weekly.map((w) => (
          <div key={w.week_start} title={`${w.week_start}: ${w.training_load}`} style={{ height: `${Math.max(4, (w.training_load / max) * 100)}%` }} />
        ))}
      </div>
      <div className="ends"><span>{weekly.length} weeks</span><span>This week</span></div>
      <Kv label="Distance"><b>{current ? `${current.distance_km} km` : "–"}</b></Kv>
      <Kv label="Sessions"><b>{current?.activities ?? "–"}</b></Kv>
      <Kv label="Distance vs last week"><b>{weekDelta(current, weekly.at(-2))}</b></Kv>
    </Card>
  );
}

export function StatusCard({ status }: { status?: LoadMetrics }) {
  return (
    <Card title="Training status" note="Your last 7 days against your last four weeks.">
      {status && <StatusBody status={status} />}
    </Card>
  );
}

// Percentages along the 0 to 2 scale drawn in .st-scale.
const TICKS = [0.8, 1.3, 1.5];

function StatusBody({ status: s }: { status: LoadMetrics }) {
  const { colour, copy, short } = ACWR[s.acwr_status];
  const maxDay = Math.max(...s.daily_load, 1);
  return (
    <>
      <div className="st-top">
        <div className="big">{s.acwr ?? "–"}</div>
        <span className="st-word" style={{ color: colour }}>{short}</span>
      </div>
      <div className="st-scale">
        {s.acwr !== null && <div className="st-marker" style={{ left: `${Math.min(s.acwr / 2, 1) * 100}%` }} />}
      </div>
      <div className="st-ticks">{TICKS.map((t) => <span key={t} style={{ left: `${t * 50}%` }}>{t}</span>)}</div>
      <p className="st-note">{copy}</p>

      <div className="st-spark">
        {s.daily_load.map((load, i) => (
          <div key={i} className={load > 0 ? "on" : ""} title={`load ${load}`} style={{ height: `${Math.max(4, (load / maxDay) * 100)}%` }} />
        ))}
      </div>
      <div className="ends"><span>28 days ago</span><span>Today</span></div>

      <Kv label="Last 7 days"><b>{s.acute_load.toLocaleString()}</b></Kv>
      <Kv label="4-week average"><b>{s.chronic_load.toLocaleString()}</b></Kv>
      <div className="kv"><span>Monotony<small>{s.monotony_status}</small></span><b>{s.monotony ?? "–"}</b></div>
      <Kv label="Strain"><b>{s.strain ? s.strain.toLocaleString() : "–"}</b></Kv>
    </>
  );
}

function RecordRow({ label, entry, show }: { label: string; entry: RecordEntry | null; show: (r: RecordEntry) => string }) {
  if (!entry) return <Kv label={label}><b>–</b></Kv>;
  return (
    <div className="kv">
      <span>{label}<small>{meta(entry.activity_type).label}, {when(entry.date)}</small></span>
      <b>{show(entry)}</b>
    </div>
  );
}

function RaceTimes({ races }: { races: RacePrediction[] }) {
  if (!races.some((r) => r.predicted_min)) return null;
  return (
    <>
      <h4>Race predictions{" "}
        <Icon name="info" title="Riegel's formula, from your best running in the last 90 days. Assumes you have trained for the distance." />
      </h4>
      {races.map((r) => (
        <Kv key={r.race} label={r.race}><b>{r.predicted_min ? formatTime(r.predicted_min) : "–"}</b></Kv>
      ))}
    </>
  );
}

export function RecordsCard({ records, races = [] }: { records?: Records; races?: RacePrediction[] }) {
  return (
    <Card title="Personal records" note="Pace is judged in your main sport.">
      {records && <>
        <RecordRow label="Longest distance" entry={records.longest_distance} show={(r) => `${r.distance_km} km`} />
        <RecordRow label="Longest session" entry={records.longest_duration} show={(r) => formatTime(r.duration_min)} />
        <RecordRow label="Best pace" entry={records.best_pace} show={(r) => `${formatPace(r.pace_min_per_km ?? 0)} /km`} />
      </>}
      <RaceTimes races={races} />
    </Card>
  );
}

export function CalendarCard({ activities }: { activities: Activity[] }) {
  return (
    <Card title="Training calendar" note="Every day of the last 13 weeks. Darker red is a harder day.">
      <div className="cal-grid">
        {trainingCalendar(activities).map(({ date, load, level }, i) => (
          // A wave across the grid: later weeks a little after earlier ones.
          <i key={date} className={level ? `lv${level}` : ""} style={{ animationDelay: `${(i % 13 + Math.floor(i / 13)) * 30}ms` }} title={load ? `${date}, load ${Math.round(load)}` : date} />
        ))}
      </div>
      <div className="ends"><span>13 weeks ago</span><span>Today</span></div>
    </Card>
  );
}

export function RecentCard({ activities }: { activities: Activity[] }) {
  const recent = mostRecent(activities, 5);
  return (
    <Card title="Recent sessions" note="Your last five.">
      {recent.map((a) => (
        <div className="kv" key={a.id}>
          <span>{sessionTitle(a)}<small>{relativeDate(a.date)}</small></span><b>{amountOf(a)}</b>
        </div>
      ))}
      {!recent.length && <p>Your sessions will show here.</p>}
    </Card>
  );
}
