import { act, render, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { CountUp } from "./CountUp";
import { InView } from "./InView";

const allowMotion = () =>
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));

// The run takes 0.9 s, and waitFor gives up after 1 s unless told otherwise,
// which a busy machine overshoots.
const PATIENT = { timeout: 5000 };

test("a running number lands on the exact value, and again when it changes", async () => {
  allowMotion();
  const { container, rerender } = render(<CountUp value={1.18} decimals={2} />);
  expect(container.textContent).toBe("0.00");
  await waitFor(() => expect(container.textContent).toBe("1.18"), PATIENT);
  rerender(<CountUp value={1.42} decimals={2} />);
  await waitFor(() => expect(container.textContent).toBe("1.42"), PATIENT);
}, 12_000);

test("reduced motion shows the number at once", () => {
  const { container } = render(<CountUp value={1620} />);
  expect(container.textContent).toBe((1620).toLocaleString());
});

test("a section is released when it scrolls into view", () => {
  let report: (entries: { isIntersecting: boolean }[]) => void = () => {};
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: typeof report) { report = callback; }
    observe() {}
    disconnect() {}
  });
  const { container } = render(<InView className="card">Load</InView>);
  expect(container.firstElementChild?.className).toBe("view card");
  act(() => report([{ isIntersecting: false }]));
  expect(container.firstElementChild?.className).toBe("view card");
  act(() => report([{ isIntersecting: true }]));
  expect(container.firstElementChild?.className).toBe("view in card");
});
