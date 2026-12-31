import { useEffect, useRef } from "react";

interface Props { value: number; decimals?: number; durationMs: number; className?: string }

export function CountUp({ value, decimals = 0, durationMs, className }: Props) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const start = performance.now();
    let frame = 0;
    // Written to the element directly: sixty renders a second for a number.
    const tick = (now: number) => {
      const p = Math.min(Math.max(now - start, 0) / durationMs, 1);
      if (el.current) el.current.textContent = (value * (1 - Math.pow(1 - p, 3))).toFixed(decimals);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, decimals, durationMs]);
  return <div className={className} ref={el}>0</div>;
}
