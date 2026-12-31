import { type MouseEvent, useState } from "react";
import type { Activity } from "../api/types";
import type { IconName } from "../components/glyphs";
import { Icon } from "../components/Icon";
import { InView, SectionHead } from "../components/InView";
import { type Filter, loadOf, type Scope, sessionTitle, type Sort, visibleActivities } from "../lib/activities";
import { longDate } from "../lib/dates";
import { formatPace, formatTime } from "../lib/format";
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

interface RowProps extends ActivityActions { activity: Activity }

function ActivityRow({ activity: a, onEdit, onDelete, onMenu }: RowProps) {
  const sport = meta(a.activity_type);
  // Distance and pace only exist for distance sports; strength work and
  // matches show their category instead.
  const stats = [
    ...(a.distance_km
      ? [["Distance", `${a.distance_km} km`], ["Pace", `${formatPace(a.duration_min / a.distance_km)} /km`]]
      : [["Category", CATEGORIES[sport.cat].label]]),
    ["Time", formatTime(a.duration_min)],
  ];
  return (
    <article className="acard" aria-label={sessionTitle(a)}>
      <div className="ac-date">{longDate(a.date)}</div>
      <div className="ac-main">
        <h3 className="ac-title">{sessionTitle(a)}</h3>
        {a.notes && <p className="ac-desc">{a.notes}</p>}
        <p className="ac-effort">Effort {a.rpe}/10: {RPE_HINTS[a.rpe]?.toLowerCase()}{a.avg_hr && <>. <Icon name="heart" /> {a.avg_hr} bpm</>}</p>
      </div>
      <div className="ac-stats">
        {stats.map(([label, value]) => <div key={label}><div className="sl">{label}</div><div className="sv">{value}</div></div>)}
      </div>
      <div className="ac-load"><div className="sv">{Math.round(loadOf(a))}</div><div className="sl">load</div></div>
      <div className="ac-acts">
        <button aria-label="Edit" title="Edit" onClick={() => onEdit(a)}><Icon name="pencil" /></button>
        <button aria-label="Delete" title="Delete" onClick={() => onDelete(a)}><Icon name="trash" /></button>
        <button aria-label="Session options" title="More" onClick={(e) => onMenu(a, e)}><Icon name="dots" /></button>
      </div>
    </article>
  );
}

interface FeedProps extends ActivityActions {
  activities: Activity[];
  // Every session on the server, of which `activities` may be only the newest.
  total: number;
  loaded: boolean;
  onLoadOlder: () => Promise<void>;
}

export function Feed({ activities, total, loaded, onLoadOlder, ...actions }: FeedProps) {
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [scope, setScope] = useState<Scope>("all");
  const [sort, setSort] = useState<Sort>("date-desc");
  const shown = visibleActivities(activities, filter, scope, sort);
  return (
    <section className="sec" id="feed-top">
      <SectionHead title="Activity feed">
        {activities.length > 0 && `Showing ${shown.length} of ${Math.max(total, activities.length)} sessions`}
      </SectionHead>

      <div className="filter-bar">
        <div className="icon-tabs">
          {TABS.map((tab) => (
            <button key={tab.filter} className={tab.filter === filter ? "on" : ""} aria-pressed={tab.filter === filter} title={tab.title} onClick={() => setFilter(tab.filter)}>
              <Icon name={tab.icon} />{tab.label}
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
        </div>
      </div>

      {/* A new key per view posts the results again when it changes. */}
      <InView className="feed" key={`${filter} ${scope} ${sort}`}>
        {shown.map((a) => <ActivityRow key={a.id} activity={a} {...actions} />)}
        {loaded && !shown.length && (
          <div className="empty">
            {activities.length ? "No sessions match these filters."
              : <>Nothing logged yet. Choose <b>Log activity</b>, or press N, to add your first session.</>}
          </div>
        )}
      </InView>
      {total > activities.length && (
        <div className="more-row">
          <button className="btn-ghost" disabled={loadingOlder}
            onClick={() => { setLoadingOlder(true); void onLoadOlder().finally(() => setLoadingOlder(false)); }}>
            {loadingOlder ? "Loading…" : `Load older sessions (${total - activities.length} more)`}
          </button>
        </div>
      )}
    </section>
  );
}
