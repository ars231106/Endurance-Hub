import { useEffect, useRef, useState } from "react";
import { messageOf } from "../api/client";
import { deleteActivity, scheduleDeletion, updateProfile } from "../api/endpoints";
import type { Activity, User } from "../api/types";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";
import { NumberField } from "../components/NumberField";
import { amountOf, sessionTitle } from "../lib/activities";
import { relativeDate } from "../lib/dates";
import type { Goals } from "../lib/goals";
import { estimatedMaxHr } from "../lib/heartRate";
import { CATEGORIES, CATEGORY_IDS, isDistance, SPORT_IDS, type SportId, SPORTS, sportsIn } from "../lib/sports";
import { toastError } from "../lib/toast";

interface GoalFields { km: string; hours: string; minutes: string }
const orBlank = (n: number) => (n ? String(n) : "");

function toFields(goals: Goals): Record<SportId, GoalFields> {
  return Object.fromEntries(SPORT_IDS.map((sport) => {
    const goal = goals[sport] ?? 0;
    return [sport, { km: orBlank(goal), hours: orBlank(Math.floor(goal / 60)), minutes: orBlank(goal % 60) }];
  })) as Record<SportId, GoalFields>;
}

export function GoalsModal({ goals, onClose, onSave }: { goals: Goals; onClose: () => void; onSave: (goals: Goals) => void }) {
  const [fields, setFields] = useState(() => toFields(goals));
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const set = (sport: SportId, change: Partial<GoalFields>) =>
    setFields({ ...fields, [sport]: { ...fields[sport], ...change } });

  const save = () => {
    const next: Goals = {};
    for (const sport of SPORT_IDS) {
      const { km, hours, minutes } = fields[sport];
      // Hours and minutes collapse into one minute total, so every goal is
      // stored as a single number.
      const value = isDistance(sport)
        ? parseFloat(km) || 0
        : (parseFloat(hours) || 0) * 60 + (parseFloat(minutes) || 0);
      if (value > 0) next[sport] = value;
    }
    onSave(next);
  };

  return (
    <Modal title="Weekly goals" onClose={onClose}>
      <p className="sub">A target per sport, per week. Leave a sport at zero to hide it from your dashboard.</p>
      {CATEGORY_IDS.map((cat) => (
        <div key={cat}>
          <div className="goal-group"><span><Icon name={CATEGORIES[cat].icon} /> {CATEGORIES[cat].label}</span>
            <span>{cat === "distance" ? "target in km" : "target in hr + min"}</span></div>
          {sportsIn(cat).map((sport) => {
            const { label, icon } = SPORTS[sport];
            return (
              <div className="goal-modal-row" key={sport}>
                <div className="gm-ico"><Icon name={icon} /></div>
                <div className="gm-name">{label}</div>
                {cat === "distance" ? <>
                  <NumberField id={`goal-${sport}`} label={`${label} km`} inputRef={sport === "run" ? first : undefined} size="w-goal"
                    value={fields[sport].km} onChange={(km) => set(sport, { km })} min={0} max={1000} step={0.5} placeholder="0" />
                  <span className="gm-unit">km</span>
                </> : <>
                  <NumberField id={`goal-${sport}-h`} label={`${label} hours`} size="w-time"
                    value={fields[sport].hours} onChange={(hours) => set(sport, { hours })} min={0} max={99} step={1} placeholder="0" />
                  <span className="gm-unit">hr</span>
                  <NumberField id={`goal-${sport}-m`} label={`${label} minutes`} size="w-time"
                    value={fields[sport].minutes} onChange={(minutes) => set(sport, { minutes })} min={0} max={59} step={5} placeholder="0" />
                  <span className="gm-unit">min</span>
                </>}
              </div>
            );
          })}
        </div>
      ))}
      <button className="btn" onClick={save}>Save goals</button>
    </Modal>
  );
}

export function ProfileModal({ me, onClose, onSaved }: { me: User; onClose: () => void; onSaved: (me: User) => void }) {
  const [birth, setBirth] = useState(String(me.birth_year ?? ""));
  const [resting, setResting] = useState(String(me.resting_hr ?? ""));
  const [max, setMax] = useState(String(me.max_hr ?? ""));
  const [error, setError] = useState("");
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const save = async () => {
    const whole = (text: string) => { const n = parseInt(text); return Number.isFinite(n) ? n : null; };
    try {
      onSaved(await updateProfile({ birth_year: whole(birth), resting_hr: whole(resting), max_hr: whole(max) }));
    } catch (e) { setError(messageOf(e)); }
  };

  return (
    <Modal title="Heart-rate profile" onClose={onClose}>
      <p className="sub">For users with a wearable. Everything here is optional — without it the app still works from pace and perceived effort.</p>

      <label htmlFor="p-birth">Year of birth <span className="opt">used to estimate max HR</span></label>
      <NumberField id="p-birth" inputRef={first} value={birth} onChange={setBirth} min={1900} max={new Date().getFullYear()} step={1} placeholder="2004" />

      <label htmlFor="p-rest" style={{ marginTop: 12 }}>Resting heart rate <span className="opt">measured on waking</span></label>
      <NumberField id="p-rest" value={resting} onChange={setResting} min={25} max={120} step={1} placeholder="bpm" />

      <label htmlFor="p-max" style={{ marginTop: 12 }}>Max heart rate <span className="opt">leave blank to estimate from age</span></label>
      <NumberField id="p-max" value={max} onChange={setMax} min={100} max={230} step={1} placeholder={String(estimatedMaxHr(me)?.value ?? "bpm")} />

      <div className="hr-explain">
        <Icon name="pulse" />
        <span>With a resting HR we use <b>heart rate reserve</b> (Karvonen), which places a session between your resting and max rather than as a raw percentage — the more accurate of the two. Without it we fall back to % of max HR.</span>
      </div>

      <div className="error-msg" role="alert">{error}</div>
      <button className="btn" onClick={() => void save()}>Save profile</button>
    </Modal>
  );
}

export function DeleteSessionModal({ activity, onClose, onDeleted }: { activity: Activity; onClose: () => void; onDeleted: () => void }) {
  return (
    <Modal title="Delete this session?" onClose={onClose}>
      <p className="sub">{sessionTitle(activity)} · {amountOf(activity)} · {relativeDate(activity.date)}. This can't be undone.</p>
      <div className="modal-actions">
        <button className="btn-ghost" onClick={onClose}>Keep it</button>
        <button className="danger-btn" onClick={() => void deleteActivity(activity.id).then(onDeleted, toastError)}>Delete</button>
      </div>
    </Modal>
  );
}

export function DeleteAccountModal({ onClose, onScheduled }: { onClose: () => void; onScheduled: (me: User) => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const submit = async () => {
    if (!password) { setError("Enter your password first."); return; }
    try {
      onScheduled(await scheduleDeletion(password));
    } catch (e) { setError(messageOf(e)); }
  };
  return (
    <Modal title="Delete your account" onClose={onClose}>
      <p className="sub">This removes your profile and every logged session. You'll have <b style={{ color: "var(--text)" }}>5 days</b> to cancel before it becomes permanent.</p>
      <label htmlFor="del-password">Confirm your password</label>
      <input id="del-password" type="password" placeholder="required" value={password} onChange={(e) => setPassword(e.target.value)} />
      <div className="error-msg" role="alert">{error}</div>
      <div className="modal-actions">
        <button className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="danger-btn" onClick={() => void submit()}>Schedule deletion</button>
      </div>
    </Modal>
  );
}
