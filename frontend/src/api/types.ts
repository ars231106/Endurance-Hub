/* The API's request and response shapes. backend/tests/test_frontend_contract.py
   compares every interface here with what the server really sends, so a field
   renamed on one side only fails CI. */

export interface User {
  id: number;
  name: string;
  email: string;
  delete_requested_at: string | null;
  birth_year: number | null;
  resting_hr: number | null;
  max_hr: number | null;
}

export interface ProfileUpdate {
  birth_year: number | null;
  resting_hr: number | null;
  max_hr: number | null;
}

export interface Token {
  access_token: string;
  token_type: string;
  refresh_token: string | null;
  expires_in: number | null;
}

export interface Activity {
  id: number;
  activity_type: string;
  distance_km: number | null;
  duration_min: number;
  rpe: number;
  avg_hr: number | null;
  date: string;
  notes: string | null;
}

export interface ActivityInput {
  activity_type: string;
  distance_km: number | null;
  duration_min: number;
  rpe: number;
  avg_hr: number | null;
  date: string | null;
  notes: string | null;
}

export interface ImportJob {
  id: number;
  status: "pending" | "done" | "failed";
  error: string | null;
  created: number;
  duplicates: number;
}

export interface RpeQuery {
  activity_type: string;
  distance_km: number | null;
  duration_min: number | null;
  avg_hr: number | null;
}

export interface HrBasis { method: string; percent: number; max_hr: number }
export interface PaceBasis { intensity: number; threshold_pace: number }
export type RpeSuggestion =
  | { rpe: number; via: "hr"; basis: HrBasis }
  | { rpe: number; via: "pace"; basis: PaceBasis };

export interface Summary {
  total_activities: number;
  total_distance_km: number;
  total_duration_min: number;
  avg_pace_min_per_km: number | null;
  avg_rpe: number | null;
  longest_activity_km: number;
  distance_sessions: number;
  other_sessions: number;
}

export interface Week {
  week_start: string;
  activities: number;
  distance_km: number;
  duration_min: number;
  training_load: number;
}

export interface RecordEntry {
  id: number;
  date: string;
  activity_type: string;
  distance_km: number | null;
  duration_min: number;
  pace_min_per_km: number | null;
}

export interface Records {
  longest_distance: RecordEntry | null;
  longest_duration: RecordEntry | null;
  best_pace: RecordEntry | null;
}

export interface Streak {
  current_streak: number;
  longest_streak: number;
}

export type AcwrStatus = "building baseline" | "detraining" | "optimal" | "elevated" | "spike";

export interface LoadMetrics {
  acute_load: number;
  chronic_load: number;
  acwr: number | null;
  acwr_status: AcwrStatus;
  monotony: number | null;
  monotony_status: string;
  strain: number | null;
  history_days: number;
  daily_load: number[];
}

export interface ThresholdBasis {
  activity_id: number;
  date: string;
  distance_km: number;
  duration_min: number;
  raw_pace_min_per_km?: number;
}

export interface Threshold {
  threshold_pace_min_per_km: number;
  source: "personal" | "estimated" | "default";
  qualifying_sessions: number;
  based_on: ThresholdBasis | null;
  needs_km?: number;
  needs_minutes?: number;
  is_default: boolean;
  lookback_days: number;
}

export interface RacePrediction {
  race: string;
  distance_km: number;
  predicted_min: number | null;
  pace_min_per_km: number | null;
  based_on: ThresholdBasis | null;
}

export type Thresholds = Partial<Record<string, Threshold>>;
