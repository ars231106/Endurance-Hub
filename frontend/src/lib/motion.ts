import { useCallback, useState } from "react";

export const wantsCalm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/* True once the element has been scrolled into view, so an animation further
   down the page is not over before anyone gets there. */
export function useInView() {
  const [seen, setSeen] = useState(false);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    // No share of the element is asked for: a long list never shows 10% of itself.
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setSeen(true); observer.disconnect(); }
    }, { rootMargin: "0px 0px -12% 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, seen] as const;
}
