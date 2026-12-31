import { type ReactNode, useSyncExternalStore } from "react";
import { setTheme, type ThemeMode, useThemeMode } from "../lib/theme";
import { currentToasts, subscribeToToasts } from "../lib/toast";
import type { IconName } from "./glyphs";
import { Icon } from "./Icon";

export const Logo = () => <div className="logo">EnduranceHub</div>;

const THEMES: { mode: ThemeMode; icon: IconName; title: string; label: string }[] = [
  { mode: "system", icon: "monitor", title: "Match system", label: "Match system theme" },
  { mode: "light", icon: "sun", title: "Light", label: "Light theme" },
  { mode: "dark", icon: "moon", title: "Dark", label: "Dark theme" },
];

export function ThemeSwitch() {
  const current = useThemeMode();
  return (
    <div className="theme-switch">
      {THEMES.map(({ mode, icon, title, label }) => (
        <button key={mode} className={mode === current ? "on" : ""} title={title} aria-label={label}
          aria-pressed={mode === current} onClick={() => setTheme(mode)}>
          <Icon name={icon} />
        </button>
      ))}
    </div>
  );
}

export function Toasts() {
  const toasts = useSyncExternalStore(subscribeToToasts, currentToasts);
  return (
    <div className="toasts" role="status">
      {toasts.map((t) => <div key={t.id} className={`toast${t.isError ? " err" : ""}`}>{t.message}</div>)}
    </div>
  );
}

export function Footer({ children }: { children: ReactNode }) {
  return (
    <footer>
      <div className="wrap foot-inner">
        <div className="foot-brand">
          <Logo />
          <p>A training log that works out how hard your weeks really are.</p>
          {/* Phones have no room for it in the bar at the top. */}
          <ThemeSwitch />
        </div>
        {children}
        <div className="foot-col">
          <h3>Developer</h3>
          <a href="/learn">How it's built</a><a href="/health">Health check</a>
        </div>
      </div>
      <div className="wrap foot-bottom">
        <span>© {new Date().getFullYear()} EnduranceHub</span>
        <span>Built by Aryan Surani</span>
      </div>
    </footer>
  );
}
