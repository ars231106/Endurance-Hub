export interface StepRange { min: number; max: number; step: number }

export function stepValue(text: string, direction: 1 | -1, { min, max, step }: StepRange): string {
  // toFixed avoids 0.1 + 0.2 style drift on fractional steps.
  const next = Number(((parseFloat(text) || 0) + direction * step).toFixed(4));
  return String(Math.min(max, Math.max(min, next)));
}
