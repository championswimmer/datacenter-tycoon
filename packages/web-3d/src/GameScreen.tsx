import { lazy, Suspense } from "react";
import { Hud } from "./hud/Hud.js";
import styles from "./GameScreen.module.css";

// three.js, R3F and drei live in this lazy chunk so the start screen stays light.
const SceneCanvas = lazy(() => import("./scene/SceneCanvas.js"));

function readFlags(): { bench: boolean; stats: boolean } {
  const params = new URLSearchParams(window.location.search);
  return { bench: params.has("bench"), stats: params.has("stats") || params.has("bench") };
}

/** Canvas with the HUD overlaid. Must render inside a `StoreProvider`. */
export function GameScreen() {
  const { bench, stats } = readFlags();
  return (
    <div className={styles.screen}>
      <Suspense fallback={<div className={styles.loading}>Loading 3D scene…</div>}>
        <SceneCanvas bench={bench} showFps={stats} />
      </Suspense>
      <Hud />
    </div>
  );
}
