import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { setTheme, type ThemeMode, useThemeMode } from "../lib/theme";
import { currentToasts, subscribeToToasts } from "../lib/toast";
import type { IconName } from "./glyphs";
import { Icon } from "./Icon";

export const Logo = () => <div className="logo">Endurance<span>Hub</span></div>;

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

export function Backdrop() {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Written straight to the element: this runs on every scroll frame, far
    // too often to re-render for.
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      if (bar.current) bar.current.style.width = `${max > 0 ? (scrollY / max) * 100 : 0}%`;
    };
    addEventListener("scroll", onScroll, { passive: true });
    return () => removeEventListener("scroll", onScroll);
  }, []);
  return (
    <>
      <div className="scroll-bar" ref={bar} />
      <div className="grid-bg" />
      <div className="orb orb1" /><div className="orb orb2" />
    </>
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
      <div className="foot-inner">
        <div className="foot-brand">
          <Logo />
          <p>An endurance training analytics platform built with FastAPI, PostgreSQL and a lot of miles.</p>
        </div>
        {children}
        <div className="foot-col">
          <h5>Developer</h5>
          <a href="/learn">How it works</a><a href="/health">Health check</a>
        </div>
      </div>
      <div className="foot-bottom">
        <span>© {new Date().getFullYear()} EnduranceHub</span>
        <span>Built by Aryan Surani</span>
      </div>
    </footer>
  );
}
