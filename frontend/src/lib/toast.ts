import { ApiError, messageOf } from "../api/client";

export interface Toast { id: number; message: string; isError: boolean }

// Outside React so any code can raise one without threading a callback through.
let toasts: Toast[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const publish = (next: Toast[]) => { toasts = next; listeners.forEach((l) => l()); };

export const currentToasts = () => toasts;
export function subscribeToToasts(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function toast(message: string, isError = false) {
  const id = nextId++;
  publish([...toasts, { id, message, isError }]);
  setTimeout(() => publish(toasts.filter((t) => t.id !== id)), 3200);
}

export function toastError(e: unknown) {
  // An expired session has already sent the user back to the landing page.
  if (e instanceof ApiError && e.status === 401) return;
  toast(messageOf(e), true);
}
