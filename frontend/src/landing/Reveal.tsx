import { type ReactNode, useEffect, useRef, useState } from "react";

// Fades its children in the first time they are scrolled into view.
export function Reveal({ className, children }: { className: string; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!el.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { threshold: 0.12 });
    observer.observe(el.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={el} className={`${className} reveal${visible ? " visible" : ""}`}>{children}</div>;
}
