import { useSyncExternalStore } from "react";

export type ThemeMode = "system" | "light" | "dark";

const listeners = new Set<() => void>();
const osPrefersDark = () => matchMedia("(prefers-color-scheme: dark)");

function subscribe(listener: () => void) {
  const os = osPrefersDark();
  listeners.add(listener);
  // While on "system", follow the OS if the user flips it mid-session.
  os.addEventListener("change", listener);
  return () => {
    listeners.delete(listener);
    os.removeEventListener("change", listener);
  };
}

function currentMode(): ThemeMode {
  const saved = localStorage.getItem("theme");
  return saved === "light" || saved === "dark" ? saved : "system";
}

/* "system" removes the attribute entirely so the prefers-color-scheme media
   query takes over; the other two pin it. */
export function setTheme(mode: ThemeMode) {
  if (mode === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", mode);
  localStorage.setItem("theme", mode);
  listeners.forEach((listener) => listener());
}

export const useThemeMode = () => useSyncExternalStore(subscribe, currentMode);

export const useIsDark = () =>
  useSyncExternalStore(subscribe, () =>
    currentMode() === "dark" || (currentMode() === "system" && osPrefersDark().matches));

// So things drawn in JS match the active theme.
export const cssVar = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();
