import { useEffect, useRef, useState } from "react";
import { messageOf } from "../api/client";
import { createActivity, importFile, suggestRpe, updateActivity } from "../api/endpoints";
import type { Activity, ActivityInput, RpeSuggestion, Thresholds, User } from "../api/types";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";
import { NumberField } from "../components/NumberField";
import { localDate } from "../lib/dates";
import { numberOrNull } from "../lib/format";
import { describeSuggestion, estimatedMaxHr } from "../lib/heartRate";
import { RPE_HINTS } from "../lib/rpe";
import { CATEGORIES, CATEGORY_IDS, type Category, isDistance, meta, type SportId, SPORTS, sportsIn, toSport } from "../lib/sports";

interface Reading { sport: SportId; distance: number | null; duration: number | null; hr: number | null }

/* The estimate is made by the API (domain/rpe.py). It only nudges the slider
   and never replaces how the session felt. */
function useRpeSuggestion({ sport, distance, duration, hr }: Reading) {
  const [answer, setAnswer] = useState<{ sport: SportId; suggestion: RpeSuggestion | null } | null>(null);
  const enough = Boolean(hr || (duration && distance));
  useEffect(() => {
    if (!enough) return;
    // Waits for a pause in typing, and drops any answer that a newer
    // keystroke has overtaken, or a slow reply could show a stale score.
    let overtaken = false;
    const timer = setTimeout(() => {
      suggestRpe({ activity_type: sport, distance_km: distance, duration_min: duration, avg_hr: hr })
        .catch(() => null) // only a hint: logging works without it
        .then((suggestion) => { if (!overtaken) setAnswer({ sport, suggestion }); }, () => {});
    }, 250);
    return () => { overtaken = true; clearTimeout(timer); };
  }, [enough, sport, distance, duration, hr]);
  return enough && answer?.sport === sport ? answer.suggestion : null;
}

// The server's own limit. Checked here too, to save a long wait for a refusal.
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

interface Props {
  me: User;
  thresholds: Thresholds;
  editing: Activity | null;
  onClose: () => void;
  onSaved: (message: string) => void;
  onOpenProfile: () => void;
}

export function LogModal({ me, thresholds, editing, onClose, onSaved, onOpenProfile }: Props) {
  const [sport, setSport] = useState<SportId>(editing ? toSport(editing.activity_type) : "run");
  const [distance, setDistance] = useState(String(editing?.distance_km ?? ""));
  const [duration, setDuration] = useState(String(editing?.duration_min ?? ""));
  const [rpe, setRpe] = useState<number | null>(editing?.rpe ?? null);
  const [hr, setHr] = useState(String(editing?.avg_hr ?? ""));
  const [date, setDate] = useState(editing?.date ?? localDate());
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const attempt = useRef<{ sent: string; key: string } | null>(null);
  const distanceInput = useRef<HTMLInputElement>(null);
  const durationInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // Only distance sports have the field: a bench press session has no
  // kilometres, and the API drops any it is sent.
  const needsDistance = isDistance(sport);
  const category = meta(sport).cat;
  const suggestion = useRpeSuggestion({
    sport, distance: needsDistance ? numberOrNull(distance) : null, duration: numberOrNull(duration), hr: numberOrNull(hr),
  });

  useEffect(() => {
    (needsDistance ? distanceInput : durationInput).current?.focus();
  }, [sport, needsDistance]);

  // Choosing a new category selects its first sport.
  const pickCategory = (next: Category) => { if (next !== category) setSport(sportsIn(next)[0]!); };

  const save = async () => {
    if (saving) return;
    const minutes = numberOrNull(duration);
    const km = needsDistance ? numberOrNull(distance) : null;
    if (!minutes || !rpe) { setError("Duration and effort are both required."); return; }
    if (needsDistance && !km) { setError(`${meta(sport).label} needs a distance in km.`); return; }
    const payload: ActivityInput = {
      activity_type: sport, distance_km: km, duration_min: minutes, rpe,
      avg_hr: parseInt(hr) || null, date: date || editing?.date || localDate(), notes: notes || null,
    };
    // Kept while the same session is retried: the first try may have been
    // saved even though its answer never arrived.
    const sent = JSON.stringify(payload);
    if (attempt.current?.sent !== sent) attempt.current = { sent, key: crypto.randomUUID() };
    setSaving(true);
    try {
      if (editing) await updateActivity(editing.id, payload);
      else await createActivity(payload, attempt.current.key);
      onSaved(editing ? "Session updated" : "Session logged 💪");
    } catch (e) {
      setError(messageOf(e));
      setSaving(false);
    }
  };

  const importWorkout = async (file: File | undefined) => {
    if (!file || saving) return;
    if (file.size > MAX_IMPORT_BYTES) { setError("That file is over 10 MB."); return; }
    setError("");
    setSaving(true);
    try {
      const { created } = await importFile(file, sport);
      if (created) { onSaved(created > 1 ? `${created} sessions imported` : "Session imported"); return; }
      setError("You have already imported this workout.");
    } catch (e) {
      setError(messageOf(e));
    }
    setSaving(false);
  };

  return (
    <Modal title={editing ? "Edit session" : "Log a session"} onClose={onClose}>
      <p className="sub">{editing ? "Update anything below." : "Pick a category, then a sport."}</p>

      <div className="cat-pick">
        {CATEGORY_IDS.map((c) => (
          <button key={c} className={c === category ? "on" : ""} aria-pressed={c === category} onClick={() => pickCategory(c)}>
            <span className="ci"><Icon name={CATEGORIES[c].icon} /></span>{CATEGORIES[c].label}
          </button>
        ))}
      </div>
      <div className="sport-pick">
        {sportsIn(category).map((s) => (
          <button key={s} className={s === sport ? "on" : ""} aria-pressed={s === sport} onClick={() => setSport(s)}>
            <span className="ti"><Icon name={SPORTS[s].icon} /></span>{SPORTS[s].label}
          </button>
        ))}
      </div>

      {!editing && (
        <div className="rpe-suggest hint">
          <Icon name="clipboard" />
          <span>Recorded it on a watch? Import the <b>GPX</b> or <b>FIT</b> file.<br />
            <small>If the file doesn't name a sport, it is saved as {meta(sport).label}.</small>
          </span>
          <button disabled={saving} onClick={() => fileInput.current?.click()}>Choose file</button>
          <input ref={fileInput} type="file" accept=".gpx,.fit" hidden aria-label="Workout file"
            onChange={(e) => {
              void importWorkout(e.target.files?.[0]);
              e.target.value = ""; // so choosing the same file again is a change
            }} />
        </div>
      )}

      <div className="mgrid" style={{ marginTop: 14 }}>
        {needsDistance && (
          <div><label htmlFor="m-dist">Distance (km)</label>
            <NumberField id="m-dist" inputRef={distanceInput} value={distance} onChange={setDistance} min={0} max={1000} step={0.5} placeholder="5.0" />
          </div>
        )}
        <div><label htmlFor="m-dur">Duration (min)</label>
          <NumberField id="m-dur" inputRef={durationInput} value={duration} onChange={setDuration} min={0} max={1440} step={5} placeholder="45" />
        </div>
      </div>

      <label style={{ marginTop: 14 }}>Effort (RPE)</label>
      <div className="rpe-row" role="group" aria-label="Effort (RPE)">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button key={n} className={n === rpe ? "on" : ""} aria-pressed={n === rpe} onClick={() => setRpe(n)}>{n}</button>
        ))}
      </div>
      <div className="rpe-hint">{rpe ? RPE_HINTS[rpe] : "How hard did it feel?"}</div>

      {suggestion && suggestion.rpe !== rpe && (
        <div className="rpe-suggest">
          <Icon name={suggestion.via === "hr" ? "heart" : "trend"} />
          <span>{suggestion.via === "hr" ? "Heart rate" : "Pace"} suggests <b>RPE {suggestion.rpe}</b><br />
            <small>{describeSuggestion(suggestion, sport, me, thresholds)}</small>
          </span>
          <button onClick={() => setRpe(suggestion.rpe)}>Use it</button>
        </div>
      )}
      {/* A duration-only sport has no pace to judge by, so without heart rate
          there is nothing to suggest: offer the wearable route instead. */}
      {!suggestion && !needsDistance && !estimatedMaxHr(me) && (
        <div className="rpe-suggest hint">
          <Icon name="heart" /><span>Wearing a monitor? Add your heart-rate profile and we'll suggest an effort score.</span>
          <button onClick={onOpenProfile}>Set up</button>
        </div>
      )}

      <div className="mgrid" style={{ marginTop: 8 }}>
        <div><label htmlFor="m-hr">Avg heart rate <span className="opt">optional</span></label>
          <NumberField id="m-hr" value={hr} onChange={setHr} min={30} max={230} step={1} placeholder="bpm" />
        </div>
        <div><label htmlFor="m-date">Date</label>
          <input id="m-date" type="date" value={date} max={localDate()} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>

      <label htmlFor="m-notes" style={{ marginTop: 12 }}>Notes</label>
      <input id="m-notes" value={notes} placeholder="optional" maxLength={500} onChange={(e) => setNotes(e.target.value)} />

      <div className="error-msg" role="alert">{error}</div>
      <button className="btn" disabled={saving} onClick={() => void save()}>{editing ? "Save changes" : "Log session"}</button>
    </Modal>
  );
}
