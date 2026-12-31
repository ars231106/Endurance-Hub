import type { IconName } from "../components/glyphs";

export type Category = "distance" | "strength" | "sport" | "other";
export interface SportMeta { icon: IconName; label: string; cat: Category }

/* Mirrors backend/app/domain/sports.py; tests/test_frontend_contract.py fails
   if they drift. Only "distance" sports record km. */
export const SPORTS = {
  run:          { icon: "run",         label: "Run",          cat: "distance" },
  ride:         { icon: "bike",        label: "Ride",         cat: "distance" },
  swim:         { icon: "swim",        label: "Swim",         cat: "distance" },
  row:          { icon: "row",         label: "Row",          cat: "distance" },
  hike:         { icon: "hike",        label: "Hike",         cat: "distance" },
  walk:         { icon: "walk",        label: "Walk",         cat: "distance" },
  strength:     { icon: "barbell",     label: "Strength",     cat: "strength" },
  crossfit:     { icon: "kettlebell",  label: "CrossFit",     cat: "strength" },
  calisthenics: { icon: "bar",         label: "Calisthenics", cat: "strength" },
  hiit:         { icon: "bolt",        label: "HIIT",         cat: "strength" },
  football:     { icon: "football",    label: "Football",     cat: "sport" },
  basketball:   { icon: "basketball",  label: "Basketball",   cat: "sport" },
  cricket:      { icon: "cricket",     label: "Cricket",      cat: "sport" },
  tennis:       { icon: "tennis",      label: "Tennis",       cat: "sport" },
  badminton:    { icon: "badminton",   label: "Badminton",    cat: "sport" },
  tabletennis:  { icon: "pingpong",    label: "Table tennis", cat: "sport" },
  volleyball:   { icon: "volleyball",  label: "Volleyball",   cat: "sport" },
  hockey:       { icon: "hockey",      label: "Hockey",       cat: "sport" },
  rugby:        { icon: "rugby",       label: "Rugby",        cat: "sport" },
  baseball:     { icon: "baseball",    label: "Baseball",     cat: "sport" },
  golf:         { icon: "golf",        label: "Golf",         cat: "sport" },
  boxing:       { icon: "boxing",      label: "Boxing",       cat: "sport" },
  martialarts:  { icon: "martialarts", label: "Martial arts", cat: "sport" },
  climbing:     { icon: "climb",       label: "Climbing",     cat: "sport" },
  skiing:       { icon: "snow",        label: "Skiing",       cat: "sport" },
  yoga:         { icon: "yoga",        label: "Yoga",         cat: "other" },
  pilates:      { icon: "ring",        label: "Pilates",      cat: "other" },
  other:        { icon: "sparkle",     label: "Other",        cat: "other" },
} satisfies Record<string, SportMeta>;

export type SportId = keyof typeof SPORTS;
export const SPORT_IDS = Object.keys(SPORTS) as SportId[];

export const CATEGORIES: Record<Category, { label: string; icon: IconName }> = {
  distance: { label: "Distance", icon: "run" },
  strength: { label: "Strength", icon: "barbell" },
  sport: { label: "Sports", icon: "football" },
  other: { label: "Other", icon: "yoga" },
};
export const CATEGORY_IDS = Object.keys(CATEGORIES) as Category[];

export const isSport = (id: string): id is SportId => Object.hasOwn(SPORTS, id);
// Rows logged before a sport was renamed still have to display.
export const toSport = (id: string): SportId => (isSport(id) ? id : "other");
export const meta = (id: string): SportMeta => SPORTS[toSport(id)];
export const isDistance = (id: string) => meta(id).cat === "distance";
export const sportsIn = (cat: Category) => SPORT_IDS.filter((id) => SPORTS[id].cat === cat);
