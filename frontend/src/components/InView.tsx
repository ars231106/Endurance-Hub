import type { ReactNode } from "react";
import { useInView } from "../lib/motion";

// The CSS holds every animation inside .view until .in arrives.
export function InView({ className = "", children }: { className?: string; children: ReactNode }) {
  const [ref, seen] = useInView();
  return <div ref={ref} className={`view ${seen ? "in " : ""}${className}`}>{children}</div>;
}

export function SectionHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <InView className="sec-head"><h2>{title}</h2>{children && <span className="sub">{children}</span>}</InView>
  );
}
