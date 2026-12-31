export function formatPace(minPerKm: number): string {
  // Rounded once, in seconds, so 4:59.7 becomes 5:00 and never 4:60.
  const total = Math.round(minPerKm * 60);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// 95 minutes reads better as "1h 35m" than as a raw number.
export function formatTime(min: number): string {
  const total = Math.round(min);
  const h = Math.floor(total / 60);
  return h ? `${h}h ${total % 60}m` : `${total}m`;
}

export const initialOf = (text: string) => text.charAt(0).toUpperCase();

// Text boxes hold strings; blank, zero and nonsense all mean "not given".
export const numberOrNull = (text: string) => parseFloat(text) || null;
