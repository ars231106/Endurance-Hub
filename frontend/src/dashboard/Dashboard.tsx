import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { cancelDeletion, createActivity, type DashboardData, getActivities, getDashboard, getWeekly } from "../api/endpoints";
import type { Activity, User } from "../api/types";
import { Footer, Logo, ThemeSwitch } from "../components/chrome";
import { Icon } from "../components/Icon";
import { localDate } from "../lib/dates";
import { initialOf } from "../lib/format";
import { type Goals, loadGoals, saveGoals } from "../lib/goals";
import { estimatedMaxHr } from "../lib/heartRate";
import { toast, toastError } from "../lib/toast";
import { CalendarCard, GoalsCard, ProfileHero, RecentCard, RecordsCard, StatusCard, TotalsCard } from "./cards";
import { Feed } from "./Feed";
import { LogModal } from "./LogModal";
import { DeleteAccountModal, DeleteSessionModal, GoalsModal, ProfileModal } from "./modals";
import { VolumeChart } from "./VolumeChart";

type OpenModal =
  | { name: "log"; editing: Activity | null }
  | { name: "goals" }
  | { name: "profile" }
  | { name: "delete-session"; activity: Activity }
  | { name: "delete-account" };

const SECTIONS = [["overview-top", "Overview"], ["feed-top", "Activity feed"], ["insights-top", "Records"]] as const;
type SectionId = (typeof SECTIONS)[number][0];
const scrollTo = (id: SectionId) =>
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

const GRACE_DAYS = 5;

function DeletionBanner({ requestedAt, onCancel }: { requestedAt: string; onCancel: () => void }) {
  const when = new Date(requestedAt);
  when.setDate(when.getDate() + GRACE_DAYS);
  return (
    <div className="deletion-banner">
      <span>⚠️ This account and all its data will be <b>permanently deleted on {when.toLocaleDateString()}</b>.</span>
      <button className="btn-ghost" style={{ padding: "8px 18px", fontSize: 13 }} onClick={onCancel}>Cancel deletion</button>
    </div>
  );
}

function useDashboardData() {
  const [data, setData] = useState<DashboardData | null>(null);
  // Sessions past the first page, fetched only when asked for.
  const [older, setOlder] = useState<Activity[]>([]);
  const [weeks, setWeeks] = useState(8);
  // Counts requests, so a slow early answer can't overwrite a newer one.
  const latest = useRef(0);
  const refreshing = useRef(false);

  const refresh = useCallback((forWeeks: number) => {
    const request = ++latest.current;
    refreshing.current = true;
    return getDashboard(forWeeks)
      .then((next) => {
        if (request !== latest.current) return;
        setData(next);
        setOlder([]); // they may no longer continue from the new first page
      })
      .catch((e: unknown) => { if (request === latest.current) toastError(e); })
      .finally(() => { if (request === latest.current) refreshing.current = false; });
  }, []);

  useEffect(() => {
    const requests = latest;
    void refresh(8);
    return () => { requests.current++; };
  }, [refresh]);

  const changeWeeks = async (next: number) => {
    setWeeks(next);
    // Overtaking a refresh with only the chart's numbers would leave every
    // other widget out of date.
    if (!data || refreshing.current) { await refresh(next); return; }
    const request = ++latest.current;
    try {
      const weekly = await getWeekly(next);
      if (request === latest.current) setData((d) => d && { ...d, weekly });
    } catch (e) { toastError(e); }
  };

  const activities = [...(data?.activities ?? []), ...older];
  const loadOlder = async () => {
    const request = latest.current;
    try {
      const next = await getActivities(activities.length);
      const known = new Set(activities.map((a) => a.id));
      if (request === latest.current) setOlder([...older, ...next.filter((a) => !known.has(a.id))]);
    } catch (e) { toastError(e); }
  };

  return { data, activities, loadOlder, weeks, changeWeeks, refresh: () => refresh(weeks) };
}

interface Props { me: User; onMeChange: (me: User) => void; onLogout: () => void }

export function Dashboard({ me, onMeChange, onLogout }: Props) {
  const { data, activities, loadOlder, weeks, changeWeeks, refresh } = useDashboardData();
  const [goals, setGoals] = useState<Goals>(loadGoals);
  const [modal, setModal] = useState<OpenModal | null>(null);
  const [sheet, setSheet] = useState<{ activity: Activity; top: number; left: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [section, setSection] = useState<SectionId>("overview-top");
  const weekly = data?.weekly ?? [];

  const openLog = (editing: Activity | null = null) => setModal({ name: "log", editing });
  const openGoals = () => setModal({ name: "goals" });
  const openProfile = () => setModal({ name: "profile" });
  const closeModal = () => setModal(null);
  const openDeleteAccount = () => {
    if (me.delete_requested_at) toast("Deletion is already scheduled", true);
    else setModal({ name: "delete-account" });
  };

  // Closes the open modal, says what happened, and reloads every widget.
  const changed = (message: string) => { closeModal(); toast(message); void refresh(); };

  const modalOpen = modal !== null;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setModal(null); setSheet(null); setMenuOpen(false); }
      const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName ?? "");
      // With a modifier held, N belongs to the browser: Ctrl+N is a new window.
      if (e.key.toLowerCase() === "n" && !typing && !modalOpen && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setModal({ name: "log", editing: null });
      }
    };
    const onClick = () => { setMenuOpen(false); setSheet(null); };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", onClick);
    };
  }, [modalOpen]);

  const openSheet = (activity: Activity, e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    setSheet({ activity, top: r.bottom + 6, left: Math.max(8, r.right - 150) });
  };

  const duplicate = (a: Activity) => {
    const { activity_type, distance_km, duration_min, rpe, avg_hr, notes } = a;
    createActivity({ activity_type, distance_km, duration_min, rpe, avg_hr, notes, date: localDate() })
      .then(() => changed("Session copied to today"), toastError);
  };

  const cancel = () => {
    cancelDeletion().then((next) => { onMeChange(next); toast("Deletion cancelled — welcome back"); }, toastError);
  };

  return (
    <div id="app-view">
      <header className="app-bar">
        <div className="bar-left">
          <Logo />
          <div className="bar-nav">
            {SECTIONS.map(([id, label]) => (
              <button key={id} className={id === section ? "on" : ""} onClick={() => { setSection(id); scrollTo(id); }}>{label}</button>
            ))}
          </div>
        </div>
        <div className="bar-right">
          <ThemeSwitch />
          <button className="bar-btn" onClick={() => openLog()}><Icon name="plus" className="sm" /><span className="btn-label"> Log activity</span></button>
          <button className="round-btn" title="Quick add (N)" onClick={() => openLog()}><Icon name="plus" className="sm" /></button>
          <div className="menu-wrap">
            <div className="avatar" role="button" aria-label="Account menu" onClick={(e) => { e.stopPropagation(); setMenuOpen(!menuOpen); }}>{initialOf(me.name)}</div>
            {menuOpen && (
              <div className="menu">
                <div className="mhead"><b>{me.name}</b><span>{me.email}</span></div>
                <button onClick={openGoals}><Icon name="target" /> Set weekly goals</button>
                <button onClick={openProfile}><Icon name="heart" /> Heart-rate profile</button>
                <button onClick={() => window.open("/learn", "_blank")}><Icon name="book" /> How it's built</button>
                <button className="danger" onClick={openDeleteAccount}><Icon name="trash" /> Delete account</button>
                <button onClick={onLogout}><Icon name="logout" /> Log out</button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="dash">
        <div>{me.delete_requested_at && <DeletionBanner requestedAt={me.delete_requested_at} onCancel={cancel} />}</div>

        <ProfileHero me={me} summary={data?.summary} streak={data?.streak} activities={activities} />

        <section className="sec">
          <div className="sec-head">
            <h2>This week <span className="live-dot" /></h2>
            <span className="sub">Monday to Sunday, recomputed on every save</span>
          </div>
          <div className="grid-3">
            <GoalsCard goals={goals} activities={activities} loaded={data !== null} onEdit={openGoals} />
            <TotalsCard weekly={weekly} />
            <StatusCard status={data?.status} />
          </div>
          <div className="card" style={{ marginTop: 18 }}>
            <div className="card-pad">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <div className="card-title" style={{ margin: 0 }}>Training volume</div>
                <span className="range-row">
                  {[4, 8, 12].map((n) => (
                    <button key={n} className={n === weeks ? "on" : ""} onClick={() => void changeWeeks(n)}>{n}w</button>
                  ))}
                </span>
              </div>
              <VolumeChart weekly={weekly} />
            </div>
          </div>
        </section>

        <Feed activities={activities} loaded={data !== null} me={me} onLog={() => openLog()}
          total={data?.summary.total_activities ?? 0} onLoadOlder={loadOlder}
          onEdit={openLog} onDelete={(activity) => setModal({ name: "delete-session", activity })} onMenu={openSheet} />

        <section className="sec" id="insights-top">
          <div className="sec-head">
            <h2>Records &amp; consistency</h2>
            <span className="sub">Updated automatically from your history</span>
          </div>
          <div className="grid-3">
            <RecordsCard records={data?.records} races={data?.races} />
            <CalendarCard activities={activities} />
            <RecentCard activities={activities} />
          </div>
          <div className="card explainer">
            <div className="card-pad">
              <h4>Reading your training load</h4>
              <p>Load is duration multiplied by perceived effort, summed each week — the session-RPE method, which works the same for a long run, a gym session or a football match. A steady rise of roughly ten percent a week is a sustainable build; three sharp weeks in a row is usually how injuries start. Flat load with improving pace means fitness is arriving, and that's the block worth repeating.</p>
            </div>
          </div>
        </section>
      </div>

      <Footer>
        <div className="foot-col">
          <h5>Dashboard</h5>
          {SECTIONS.map(([id, label]) => <span key={id} onClick={() => scrollTo(id)}>{label}</span>)}
          <span onClick={() => openLog()}>Log a session</span>
        </div>
        <div className="foot-col">
          <h5>Account</h5>
          <span onClick={openGoals}>Weekly goals</span><span onClick={openDeleteAccount}>Delete account</span><span onClick={onLogout}>Log out</span>
        </div>
      </Footer>

      {modal?.name === "log" && (
        <LogModal me={me} thresholds={data?.thresholds ?? {}} editing={modal.editing}
          onClose={closeModal} onSaved={changed} onOpenProfile={openProfile} />
      )}
      {modal?.name === "goals" && (
        <GoalsModal goals={goals} onClose={closeModal}
          onSave={(next) => { saveGoals(next); setGoals(next); closeModal(); toast("Weekly goals updated"); }} />
      )}
      {modal?.name === "profile" && (
        <ProfileModal me={me} onClose={closeModal} onSaved={(next) => {
          onMeChange(next);
          closeModal();
          const max = estimatedMaxHr(next);
          toast(max ? `Profile saved — max HR ~${max.value} bpm` : "Profile saved");
        }} />
      )}
      {modal?.name === "delete-session" && (
        <DeleteSessionModal activity={modal.activity} onClose={closeModal} onDeleted={() => changed("Session deleted")} />
      )}
      {modal?.name === "delete-account" && (
        <DeleteAccountModal onClose={closeModal}
          onScheduled={(next) => { onMeChange(next); closeModal(); toast("Account scheduled for deletion"); }} />
      )}

      {sheet && (
        <div className="sheet" style={{ top: sheet.top, left: sheet.left }}>
          <button onClick={() => openLog(sheet.activity)}><Icon name="pencil" /> Edit session</button>
          <button onClick={() => duplicate(sheet.activity)}><Icon name="copy" /> Duplicate to today</button>
          <button className="danger" onClick={() => setModal({ name: "delete-session", activity: sheet.activity })}><Icon name="trash" /> Delete session</button>
        </div>
      )}
    </div>
  );
}
