import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Tests run east of Greenwich, where a date taken from UTC is a day behind.
// On a UTC machine such as CI that mistake would pass unnoticed.
process.env.TZ = "Asia/Kolkata";

const API = "http://localhost:8000";
const API_PATHS = [
  "/activities", "/analytics", "/me", "/login", "/logout", "/refresh", "/register",
  "/verify-email", "/resend-otp", "/forgot-password", "/reset-password",
  "/docs", "/openapi.json", "/health", "/learn", "/static",
];

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // FastAPI serves the build from its existing /static mount, so no new
  // address is needed and none can collide with an API route.
  base: command === "build" ? "/static/" : "/",
  server: { proxy: Object.fromEntries(API_PATHS.map((path) => [path, API])) },
  // Inlined assets become data: URIs, which the CSP would have to allow.
  build: { assetsInlineLimit: 0 },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    restoreMocks: true,
    // Filling in a form key by key passes the default 5 s on a busy machine.
    testTimeout: 20_000,
  },
}));
