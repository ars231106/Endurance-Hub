import type { ReactNode } from "react";
import type { AcwrStatus, Activity, LoadMetrics, RacePrediction, RecordEntry, Records, Streak, Summary, User, Week } from "../api/types";
import { CountUp } from "../components/CountUp";
import type { IconName } from "../components/glyphs";
import { Icon } from "../components/Icon";
import { amountOf, mostRecent, sessionTitle, thisWeekBySport, trainingCalendar } from "../lib/activities";
import { relativeDate } from "../lib/dates";
import { formatPace, formatTime, initialOf } from "../lib/format";
import { goalProgress, type Goals } from "../lib/goals";
import { isDistance, meta } from "../lib/sports";

export function CardHead({ icon, tone = "", title, children }: { icon: IconName; tone?: string; title: string; children: ReactNode }) {
  return (
    <div className="side-card-head">
      <div className={`side-ico ${tone}`}><Icon name={icon} /></div>
      <div><h3>{title}</h3><p>{children}</p></div>
    </div>
  );
}

const Kv = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="kv"><span>{label}</span>{children}</div>
);

interface ProfileProps { me: User; summary?: Summary; streak?: Streak; activities: Activity[] }

export function ProfileHero({ me, summary, streak, activities }: ProfileProps) {
  const latest = mostRecent(activities, 1)[0];
  const days = streak?.current_streak ?? 0;
  const stat = (label: string, value: number, decimals: number) => (
    <div className="hb-stat"><CountUp className="n" value={value} decimals={decimals} durationMs={800} /><div className="l">{label}</div></div>
  );
  return (
    <section className="sec" id="overview-top">
      <div className="hero-bar">
        <div className="hb-left">
          <div className="big-avatar">{initialOf(me.name)}</div>
          <div>
            <div className="p-name">{me.name}</div>
            <div className="p-mail">{me.email}</div>
            <div className="hb-latest">Latest: <b>{latest ? `${sessionTitle(latest)} · ${relativeDate(latest.date)}` : "nothing logged yet"}</b></div>
          </div>
        </div>
        <div className="hb-stats">
          {stat("Sessions", summary?.total_activities ?? 0, 0)}
          {stat("Kilometres", summary?.total_distance_km ?? 0, 1)}
          {stat("Hours", (summary?.total_duration_min ?? 0) / 60, 1)}
          <div className="hb-stat streak">
            <div className="n"><Icon name="flame" className="flame-ico" /><span>{days}</span></div>
            <div className="l">Day streak</div>
          </div>
        </div>
      </div>
      <div className="hb-note">
        {days === 0 ? "Log a session today to start your streak."
          : `${days} consecutive day${days > 1 ? "s" : ""} of training. Your best is ${streak?.longest_streak}.`}
      </div>
    </section>
  );
}

const RING = 238.8;

export function GoalsCard({ goals, activities, loaded, onEdit }: { goals: Goals; activities: Activity[]; loaded: boolean; onEdit: () => void }) {
  const { rows, met, overall } = goalProgress(goals, thisWeekBySport(activities));
  const summary = () => {
    if (!loaded) return null;
    if (!rows.length) return "Set a target for the sports you're training.";
    return <><b style={{ color: "var(--text)", fontSize: 17 }}>{met}/{rows.length}</b> goals met<br />{met === rows.length ? "Perfect week 🎉" : "Monday to Sunday"}</>;
  };
  return (
    <div className="card">
      <div className="card-pad">
        <CardHead icon="target" title="Weekly goals">A separate target for each sport.</CardHead>
        <div style={{ display: "flex", alignItems: "center", gap: 16, marginTop: 16 }}>
          <div className="ring">
            <svg width="92" height="92">
              <circle cx="46" cy="46" r="38" fill="none" className="ring-track" strokeWidth="9" />
              <circle cx="46" cy="46" r="38" fill="none" strokeWidth="9" strokeLinecap="round" strokeDasharray={RING}
                style={{
                  stroke: overall >= 1 ? "var(--accent2)" : "var(--accent)",
                  strokeDashoffset: RING * (1 - overall),
                  transition: "stroke-dashoffset 1s cubic-bezier(.2,.8,.3,1)",
                }} />
            </svg>
            <div className="rtxt"><b>{loaded && !rows.length ? "–" : `${Math.round(overall * 100)}%`}</b><span>combined</span></div>
          </div>
          <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.7 }}>{summary()}</div>
        </div>
        <div style={{ marginTop: 18 }}>
          {loaded && !rows.length && <div className="goal-empty">No targets set yet. Add one per sport to track your week.</div>}
          {loaded && rows.map(({ sport, target, amount, share }) => {
            const show = isDistance(sport) ? (n: number) => `${n.toFixed(1)} km` : formatTime;
            const colour = amount >= target ? "var(--accent2)" : share > 0.6 ? "var(--accent)" : "#ff8f5e";
            return (
              <div className="goal-row" key={sport}>
                <div className="gtop">
                  <span className="gname"><Icon name={meta(sport).icon} /> {meta(sport).label}</span>
                  <span className="gval"><b>{show(amount)}</b> / {show(target)}</span>
                </div>
                <div className="gbar"><div className="gfill" style={{ width: `${share * 100}%`, background: colour }} /></div>
              </div>
            );
          })}
        </div>
      </div>
      <button className="side-link" onClick={onEdit}>Edit weekly goals</button>
    </div>
  );
}

function loadCopy(load: number, average: number) {
  if (load === 0) return "No load recorded this week yet.";
  if (load > average * 1.15) return "Above your recent average — watch recovery.";
  if (load < average * 0.85) return "Lighter than usual. A good week to absorb training.";
  return "In line with your recent average.";
}

function weekDelta(current?: Week, previous?: Week) {
  if (!current || !previous?.distance_km) return { text: "–", colour: "var(--muted)" };
  const pct = Math.round(((current.distance_km - previous.distance_km) / previous.distance_km) * 100);
  return pct >= 0 ? { text: `↑ +${pct}%`, colour: "var(--accent2)" } : { text: `↓ ${pct}%`, colour: "var(--accent)" };
}

export function TotalsCard({ weekly }: { weekly: Week[] }) {
  const current = weekly.at(-1);
  const load = current?.training_load ?? 0;
  const average = weekly.reduce((sum, w) => sum + w.training_load, 0) / (weekly.length || 1);
  const max = Math.max(...weekly.map((w) => w.training_load), 1);
  const delta = weekDelta(current, weekly.at(-2));
  return (
    <div className="card">
      <div className="card-pad">
        <CardHead icon="calendar" tone="teal" title="Totals">Distance, sessions and load so far.</CardHead>
        <div style={{ marginTop: 14 }}>
          <Kv label="Distance"><b>{current ? `${current.distance_km} km` : "–"}</b></Kv>
          <Kv label="Sessions"><b>{current?.activities ?? "–"}</b></Kv>
          <Kv label="Training load"><b>{current?.training_load ?? "–"}</b></Kv>
          <Kv label="vs last week"><b style={{ color: delta.colour }}>{delta.text}</b></Kv>
        </div>
        <div className="effort-head" style={{ marginTop: 20 }}>Load trend{" "}
          <Icon name="info" className="info-dot" title="Training load = duration × RPE, summed over the week (session-RPE method)." />
        </div>
        <div className="effort-num">{load.toLocaleString()}</div>
        <div className="effort-sub">{loadCopy(load, average)}</div>
        <div className="mini-bars">
          {weekly.map((w, i) => (
            <div key={w.week_start} title={`${w.week_start}: ${w.training_load}`}
              className={i === weekly.length - 1 ? "cur" : w.training_load > average ? "hot" : ""}
              style={{ height: `${Math.max(4, (w.training_load / max) * 100)}%`, animationDelay: `${i * 0.05}s` }} />
          ))}
        </div>
      </div>
    </div>
  );
}

const ACWR: Record<AcwrStatus, { colour: string; copy: string }> = {
  "building baseline": { colour: "var(--muted)", copy: "Keep logging — the ratio needs about two weeks of history before it means anything." },
  detraining: { colour: "#378add", copy: "This week is well below your recent average. Fine if it's a planned taper, otherwise you're losing fitness." },
  optimal: { colour: "var(--accent2)", copy: "Your week sits in the range associated with steady, sustainable progress." },
  elevated: { colour: "#ef9f27", copy: "You've stepped up sharply. One week is fine; two in a row is worth watching." },
  spike: { colour: "var(--danger)", copy: "This week is far above your recent average — the pattern most associated with injury risk. Consider backing off." },
};

export function StatusCard({ status }: { status?: LoadMetrics }) {
  return (
    <div className="card">
      <div className="card-pad">
        <CardHead icon="gauge" title="Training status">Derived from your load — no sensors needed.</CardHead>
        <div style={{ marginTop: 16 }}>{status && <StatusBody status={status} />}</div>
      </div>
    </div>
  );
}

function StatusBody({ status: s }: { status: LoadMetrics }) {
  const { colour, copy } = ACWR[s.acwr_status];
  const maxDay = Math.max(...s.daily_load, 1);
  return (
    <>
      <div className="st-top">
        <div>
          <div className="stv" style={{ color: colour }}>{s.acwr ?? "–"}</div>
          <div style={{ fontSize: 11, color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".9px" }}>Acute : chronic</div>
        </div>
        <span className="st-pill" style={{ background: `color-mix(in srgb, ${colour} 16%, transparent)`, color: colour }}>{s.acwr_status}</span>
      </div>
      {/* The marker sits on a 0 - 2.0 scale, matching the gradient bar. */}
      <div className="st-scale">
        {s.acwr !== null && <div className="st-marker" style={{ left: `calc(${Math.min(s.acwr / 2, 1) * 100}% - 2px)` }} />}
      </div>
      <div className="st-ticks"><span>0.8</span><span>1.3</span><span>1.5</span><span>2.0+</span></div>

      <div className="kv" style={{ marginTop: 14 }}><span>Load this week</span><b>{s.acute_load.toLocaleString()}</b></div>
      <Kv label="4-week average"><b>{s.chronic_load.toLocaleString()}</b></Kv>
      <Kv label="Monotony"><b className={s.monotony && s.monotony >= 2 ? "" : "teal"}>{s.monotony ?? "–"}</b></Kv>
      <Kv label="Strain"><b>{s.strain ? s.strain.toLocaleString() : "–"}</b></Kv>

      <div className="st-spark">
        {s.daily_load.map((load, i) => (
          <div key={i} className={load > 0 ? "on" : ""} title={`load ${load}`} style={{ height: `${Math.max(4, (load / maxDay) * 100)}%` }} />
        ))}
      </div>
      <div className="st-ticks"><span>28 days ago</span><span>Today</span></div>
      <div className="st-note">{copy}<br /><br /><b style={{ color: "var(--text)" }}>Monotony:</b> {s.monotony_status}.</div>
    </>
  );
}

function RecordRow({ label, entry, show }: { label: string; entry: RecordEntry | null; show: (r: RecordEntry) => string }) {
  if (!entry) return <Kv label={label}><b>–</b></Kv>;
  return (
    <div className="kv">
      <span>{label}<br /><span style={{ fontSize: 11 }}>{meta(entry.activity_type).label} · {entry.date}</span></span>
      <b className="teal">{show(entry)}</b>
    </div>
  );
}

function RaceTimes({ races }: { races: RacePrediction[] }) {
  if (!races.some((r) => r.predicted_min)) return null;
  return (
    <>
      <div className="effort-head" style={{ marginTop: 20 }}>Race predictions{" "}
        <Icon name="info" className="info-dot" title="Riegel's formula, from your best running in the last 90 days. Assumes you have trained for the distance." />
      </div>
      {races.map((r) => (
        <Kv key={r.race} label={r.race}><b>{r.predicted_min ? formatTime(r.predicted_min) : "–"}</b></Kv>
      ))}
    </>
  );
}

export function RecordsCard({ records, races = [] }: { records?: Records; races?: RacePrediction[] }) {
  return (
    <div className="card">
      <div className="card-pad">
        <CardHead icon="trophy" tone="purple" title="Personal records">Beaten automatically. Pace is judged in your main sport.</CardHead>
        <div style={{ marginTop: 14 }}>
          {records && <>
            <RecordRow label="Longest distance" entry={records.longest_distance} show={(r) => `${r.distance_km} km`} />
            <RecordRow label="Longest session" entry={records.longest_duration} show={(r) => formatTime(r.duration_min)} />
            <RecordRow label="Best pace" entry={records.best_pace} show={(r) => `${formatPace(r.pace_min_per_km ?? 0)} /km`} />
          </>}
          <RaceTimes races={races} />
        </div>
      </div>
    </div>
  );
}

export function CalendarCard({ activities }: { activities: Activity[] }) {
  return (
    <div className="card">
      <div className="card-pad">
        <CardHead icon="calendar" title="Training calendar">Every day of the last 13 weeks.</CardHead>
        <div className="cal-grid" style={{ marginTop: 16 }}>
          {trainingCalendar(activities).map(({ date, load, level }, i) => (
            <i key={date} className={level ? `lv${level}` : ""} style={{ animationDelay: `${i * 0.006}s` }}
              title={load ? `${date} · load ${Math.round(load)}` : date} />
          ))}
        </div>
        <div className="cal-legend"><span>13 weeks ago</span><span>Today</span></div>
      </div>
    </div>
  );
}

export function RecentCard({ activities }: { activities: Activity[] }) {
  const recent = mostRecent(activities, 5);
  return (
    <div className="card">
      <div className="card-pad">
        <CardHead icon="clipboard" tone="teal" title="Recent sessions">Your last five, at a glance.</CardHead>
        <div className="mini-list" style={{ marginTop: 14 }}>
          {recent.map((a) => (
            <div key={a.id}>
              <span><Icon name={meta(a.activity_type).icon} /> {sessionTitle(a)}</span>
              <span>{amountOf(a)} · {relativeDate(a.date)}</span>
            </div>
          ))}
          {!recent.length && <div><span>No recent activities found</span><span /></div>}
        </div>
      </div>
    </div>
  );
}
