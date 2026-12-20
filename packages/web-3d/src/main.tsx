import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Shared design tokens + reset from the 2D client (the shared dialogs are styled with them); the 3D base follows.
import "@datacenter-tycoon/web/theme/tokens.css";
import "@datacenter-tycoon/web/theme/global.css";
// Self-hosted OFL fonts for the sunny theme (#154): Fredoka (chunky display, like the logo) and Nunito (body).
import "@fontsource-variable/fredoka";
import "@fontsource-variable/nunito";
import "./theme/web3d.css";
import "./theme/sunny.css";
import App from "./App.js";

// The sunny theme is scoped to this root class (set in index.html too, so there is no flash of the neon tokens).
document.documentElement.classList.add("web3d-theme");

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Root element #root not found");

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
