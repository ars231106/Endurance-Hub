import { type MouseEvent, useState } from "react";
import type { Activity, User } from "../api/types";
import type { IconName } from "../components/glyphs";
import { Icon } from "../components/Icon";
import { type Filter, loadOf, type Scope, sessionTitle, type Sort, visibleActivities } from "../lib/activities";
import { longDate } from "../lib/dates";
import { formatPace, formatTime, initialOf } from "../lib/format";
import { RPE_HINTS } from "../lib/rpe";
import { CATEGORIES, meta } from "../lib/sports";

const TABS: { filter: Filter; icon: IconName; label: string; title: string }[] = [
  { filter: "all", icon: "chart", label: "All", title: "Everything" },
  { filter: "distance", icon: "run", label: "Distance", title: "Run, ride, swim, row, hike, walk" },
  { filter: "strength", icon: "barbell", label: "Strength", title: "Strength, CrossFit, calisthenics, HIIT" },
  { filter: "sport", icon: "football", label: "Sports", title: "Team and racket sports" },
];

export interface ActivityActions {
  onEdit: (a: Activity) => void;
  onDelete: (a: Activity) => void;
  onMenu: (a: Activity, e: MouseEvent<HTMLButtonElement>) => void;
}

interface CardProps extends ActivityActions { activity: Activity; me: User; position: number }

function ActivityCard({ activity: a, me, position, onEdit, onDelete, onMenu }: CardProps) {
  const sport = meta(a.activity_type);
  const effortColour = a.rpe >= 8 ? "var(--danger)" : a.rpe >= 6 ? "var(--accent)" : "var(--accent2)";
  // Distance and pace only exist for distance sports; strength work and
  // matches show their category instead.
  const stats = [
    ...(a.distance_km
      ? [["Distance", `${a.distance_km} km`], ["Pace", `${formatPace(a.duration_min / a.distance_km)} /km`]]
      : [["Category", CATEGORIES[sport.cat].label]]),
    ["Time", formatTime(a.duration_min)],
    ["Load", String(Math.round(loadOf(a)))],
  ];
  return (
    <article className="acard" aria-label={sessionTitle(a)} style={{ animationDelay: `${Math.min(position * 0.04, 0.4)}s` }}>
      <div className="ac-head">
        <div className="ac-av">{initialOf(me.name)}</div>
        <div className="ac-who"><b>{me.name}</b><span>{longDate(a.date)} · Manual entry</span></div>
        <button className="ac-menu-btn" aria-label="Session options" onClick={(e) => onMenu(a, e)}><Icon name="dots" /></button>
      </div>
      <div className="ac-body">
        <div className="ac-sport"><Icon name={sport.icon} /></div>
        <div style={{ minWidth: 0 }}>
          <div className="ac-title">{sessionTitle(a)}</div>
          {a.notes && <div className="ac-desc">{a.notes}</div>}
        </div>
      </div>
      <div className="ac-stats">
        {stats.map(([label, value]) => <div key={label}><div className="sl">{label}</div><div className="sv">{value}</div></div>)}
      </div>
      <div className="effort-strip">
        <div className="effort-track"><div className="effort-fill" style={{ width: `${a.rpe * 10}%`, background: effortColour }} /></div>
        <div className="effort-cap">
          <span>Effort {a.rpe}/10{a.avg_hr && <> · <span className="hr-badge"><Icon name="heart" />{a.avg_hr} bpm</span></>}</span>
          <span>{RPE_HINTS[a.rpe]}</span>
        </div>
      </div>
      <div className="ac-foot">
        <button className="ghost-icon" onClick={() => onEdit(a)}><Icon name="pencil" /> Edit</button>
        <button className="ghost-icon del" onClick={() => onDelete(a)}><Icon name="trash" /> Delete</button>
      </div>
    </article>
  );
}

interface FeedProps extends ActivityActions {
  activities: Activity[];
  // Every session on the server, of which `activities` may be only the newest.
  total: number;
  loaded: boolean;
  me: User;
  onLog: () => void;
  onLoadOlder: () => Promise<void>;
}

export function Feed({ activities, total, loaded, me, onLog, onLoadOlder, ...actions }: FeedProps) {
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [scope, setScope] = useState<Scope>("all");
  const [sort, setSort] = useState<Sort>("date-desc");
  const shown = visibleActivities(activities, filter, scope, sort);
  return (
    <section className="sec" id="feed-top">
      <div className="sec-head">
        <h2>Activity feed</h2>
        <span className="sub">{activities.length > 0 && `Showing ${shown.length} of ${Math.max(total, activities.length)} sessions`}</span>
      </div>

      <div className="filter-bar">
        <div className="icon-tabs">
          {TABS.map((tab) => (
            <button key={tab.filter} className={tab.filter === filter ? "on" : ""} title={tab.title} onClick={() => setFilter(tab.filter)}>
              <Icon name={tab.icon} className="tab-ic" /><span className="lb">{tab.label}</span>
            </button>
          ))}
        </div>
        <div className="filter-selects">
          <select aria-label="Period" value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
            <option value="all">All time</option>
            <option value="week">This week</option>
            <option value="month">Last 30 days</option>
            <option value="notes">With notes only</option>
          </select>
          <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="date-desc">Newest</option>
            <option value="date-asc">Oldest</option>
            <option value="dist-desc">Longest</option>
            <option value="load-desc">Hardest</option>
          </select>
          <button className="bar-btn" onClick={onLog}><Icon name="plus" className="sm" /> Log</button>
        </div>
      </div>

      {/* A new key per view replays the cards' entrance when it changes. */}
      <div className="feed" key={`${filter} ${scope} ${sort}`}>
        {shown.map((a, i) => <ActivityCard key={a.id} activity={a} me={me} position={i} {...actions} />)}
        {loaded && !shown.length && (
          <div className="empty">
            {activities.length ? "No sessions match these filters."
              : <>Nothing logged yet — hit <b>Log activity</b> (or press N) to add your first session.</>}
          </div>
        )}
      </div>
      {total > activities.length && (
        <div style={{ textAlign: "center", marginTop: 18 }}>
          <button className="btn-ghost" disabled={loadingOlder}
            onClick={() => { setLoadingOlder(true); void onLoadOlder().finally(() => setLoadingOlder(false)); }}>
            {loadingOlder ? "Loading…" : `Load older sessions (${total - activities.length} more)`}
          </button>
        </div>
      )}
    </section>
  );
}
