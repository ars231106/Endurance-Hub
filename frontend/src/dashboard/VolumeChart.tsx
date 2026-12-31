import {
  BarController, BarElement, CategoryScale, Chart, Legend, LinearScale, LineController,
  LineElement, PointElement, Tooltip,
} from "chart.js";
import { useEffect, useRef } from "react";
import type { Week } from "../api/types";
import { useInView, wantsCalm } from "../lib/motion";
import { cssVar, useIsDark } from "../lib/theme";

Chart.register(BarController, BarElement, CategoryScale, Legend, LinearScale, LineController,
  LineElement, PointElement, Tooltip);

// Bars = distance, line = training load: volume and stress on one chart.
export function VolumeChart({ weekly }: { weekly: Week[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const isDark = useIsDark();
  const [box, seen] = useInView();
  useEffect(() => {
    if (!canvas.current || !weekly.length || !seen) return;
    const muted = cssVar("--muted"), grid = cssVar("--border");
    const ink = cssVar("--text"), red = cssVar("--accent");
    const font = { family: "Barlow, Arial, sans-serif", size: 14 };
    const ticks = { color: muted, font };
    const chart = new Chart(canvas.current, {
      data: {
        labels: weekly.map((w) => w.week_start.slice(5)),
        datasets: [
          { type: "bar", label: "Distance (km)", data: weekly.map((w) => w.distance_km), backgroundColor: ink, yAxisID: "y" },
          { type: "line", order: -1, label: "Load", data: weekly.map((w) => w.training_load), borderColor: red, backgroundColor: red, borderWidth: 3, pointRadius: 4, yAxisID: "y1" },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        animation: wantsCalm() ? false : { duration: 900, easing: "easeOutQuart" },
        plugins: { legend: { labels: { color: muted, boxWidth: 14, font } } },
        scales: {
          x: { ticks, grid: { display: false } },
          y: { beginAtZero: true, ticks, grid: { color: grid } },
          y1: { beginAtZero: true, position: "right", ticks, grid: { drawOnChartArea: false } },
        },
      },
    });
    return () => chart.destroy();
    // isDark is a dependency because Chart.js bakes colours in when it draws.
  }, [weekly, isDark, seen]);
  return <div className="chart-box" ref={box}><canvas ref={canvas} /></div>;
}
