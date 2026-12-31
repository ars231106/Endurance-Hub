import { useLayoutEffect, useRef } from "react";
import { wantsCalm } from "../lib/motion";

interface Props { value: number; decimals?: number; run?: boolean }

const DURATION_MS = 900;

const format = (n: number, decimals: number) =>
  n.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

// Runs like a race clock from the last number shown to the new one.
export function CountUp({ value, decimals = 0, run = true }: Props) {
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);

  useLayoutEffect(() => {
    if (!run || wantsCalm()) return;
    const from = shown.current;
    const start = performance.now();
    let frame = 0;
    // Written to the element directly: sixty renders a second for one number
    // would redraw everything around it too.
    const tick = (now: number) => {
      const p = Math.min(Math.max(now - start, 0) / DURATION_MS, 1);
      shown.current = p === 1 ? value : from + (value - from) * (1 - Math.pow(1 - p, 3));
      if (el.current) el.current.textContent = format(shown.current, decimals);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    tick(start);
    return () => cancelAnimationFrame(frame);
  }, [value, decimals, run]);

  return <span ref={el}>{format(value, decimals)}</span>;
}
