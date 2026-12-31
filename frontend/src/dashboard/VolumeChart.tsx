import {
  BarController, BarElement, CategoryScale, Chart, Legend, LinearScale, LineController,
  LineElement, PointElement, Tooltip,
} from "chart.js";
import { useEffect, useRef } from "react";
import type { Week } from "../api/types";
import { cssVar, useIsDark } from "../lib/theme";

Chart.register(BarController, BarElement, CategoryScale, Legend, LinearScale, LineController,
  LineElement, PointElement, Tooltip);

// Bars = distance, line = training load: volume and stress on one chart.
export function VolumeChart({ weekly }: { weekly: Week[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const isDark = useIsDark();
  useEffect(() => {
    if (!canvas.current || !weekly.length) return;
    const muted = cssVar("--muted"), grid = cssVar("--border");
    const accent = cssVar("--accent"), accent2 = cssVar("--accent2");
    const ticks = { color: muted, font: { size: 10 } };
    const chart = new Chart(canvas.current, {
      data: {
        labels: weekly.map((w) => w.week_start.slice(5)),
        datasets: [
          { type: "bar", label: "km", data: weekly.map((w) => w.distance_km), backgroundColor: accent, borderRadius: 5, yAxisID: "y" },
          { type: "line", label: "load", data: weekly.map((w) => w.training_load), borderColor: accent2, backgroundColor: accent2, tension: 0.35, pointRadius: 2, yAxisID: "y1" },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        animation: { duration: 800, easing: "easeOutQuart" },
        plugins: { legend: { labels: { color: muted, boxWidth: 12, font: { size: 11 } } } },
        scales: {
          x: { ticks, grid: { display: false } },
          y: { ticks, grid: { color: grid } },
          y1: { position: "right", ticks, grid: { drawOnChartArea: false } },
        },
      },
    });
    return () => chart.destroy();
    // isDark is a dependency because Chart.js bakes colours in when it draws.
  }, [weekly, isDark]);
  return <div className="chart-box wide"><canvas ref={canvas} /></div>;
}
