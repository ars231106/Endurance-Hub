import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { takeResetToken } from "./lib/session";
import "./styles.css";

// Taken once, before React renders: reading it removes it from the address
// bar, so a second read would find nothing.
const resetToken = takeResetToken();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App resetToken={resetToken} />
  </StrictMode>,
);
