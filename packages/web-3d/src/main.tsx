import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Shared design tokens + reset from the 2D client (the shared dialogs are styled with them); the 3D base follows.
import "@datacenter-tycoon/web/theme/tokens.css";
import "@datacenter-tycoon/web/theme/global.css";
import "./theme/web3d.css";
import App from "./App.js";

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Root element #root not found");

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
