import type { Ref } from "react";
import { stepValue } from "../lib/step";
import { Icon } from "./Icon";

interface Props {
  id: string;
  value: string;
  onChange: (value: string) => void;
  min: number;
  max: number;
  step: number;
  size?: "w-full" | "w-goal" | "w-time";
  placeholder?: string;
  label?: string;
  inputRef?: Ref<HTMLInputElement>;
}

/* The native spinners are hidden in CSS because they're unstyleable and only
   appear on hover; these chevrons replace them. */
export function NumberField({ id, value, onChange, min, max, step, size = "w-full", placeholder, label, inputRef }: Props) {
  const nudge = (direction: 1 | -1) => onChange(stepValue(value, direction, { min, max, step }));
  return (
    <div className={`numwrap ${size}`}>
      <input id={id} ref={inputRef} type="number" value={value} min={min} max={max} step={step}
        placeholder={placeholder} aria-label={label} onChange={(e) => onChange(e.target.value)} />
      <span className="numsteps">
        <button type="button" tabIndex={-1} aria-label="Increase" onClick={() => nudge(1)}><Icon name="chevron-up" /></button>
        <button type="button" tabIndex={-1} aria-label="Decrease" onClick={() => nudge(-1)}><Icon name="chevron-down" /></button>
      </span>
    </div>
  );
}
