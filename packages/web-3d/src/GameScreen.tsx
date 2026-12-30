import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { REGION_CATALOG } from "@datacenter-tycoon/game-logic";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { loadCameraPrefs } from "./engine/cameraPrefs.js";
import {
  navigateToScene,
  sceneRouteToHash,
  useSceneRoute,
  validateSceneRoute,
  type KnownEntities,
} from "./engine/routes.js";
import type { Projection } from "./engine/types.js";
import { Hud } from "./hud/Hud.js";
import styles from "./GameScreen.module.css";

// three.js, R3F and drei live in this lazy chunk so the start screen stays light.
const SceneCanvas = lazy(() => import("./scene/SceneCanvas.js"));

function readFlags(): { bench: boolean; stats: boolean; debug: boolean } {
  const params = new URLSearchParams(window.location.search);
  return { bench: params.has("bench"), stats: params.has("stats") || params.has("bench"), debug: params.has("debug") };
}

const REGION_IDS: ReadonlySet<string> = new Set(Object.keys(REGION_CATALOG));

/** Canvas with the HUD overlaid. Must render inside a `StoreProvider`. */
export interface GameScreenProps {
  autoOpenTutorial?: boolean;
  onSwitchTo2d?: () => void | Promise<void>;
}

export function GameScreen({ autoOpenTutorial = false, onSwitchTo2d }: GameScreenProps = {}) {
  const { bench, stats, debug } = readFlags();
  const rawRoute = useSceneRoute();
  const datacenters = useSelector((state) => state.datacenters);
  const known = useMemo<KnownEntities>(
    () => ({ regionIds: REGION_IDS, datacenterIds: new Set(datacenters.map((dc) => String(dc.id))) }),
    [datacenters],
  );
  // Deep links to regions/datacenters that do not exist fall back to the world map.
  const route = useMemo(() => validateSceneRoute(rawRoute, known), [rawRoute, known]);
  const [projection, setProjection] = useState<Projection>(() => loadCameraPrefs().projection);

  // Normalise the URL (empty hash, stale deep link, 2D-style `#/dc/<id>/<tab>`) without adding a history entry.
  useEffect(() => {
    if (window.location.hash !== sceneRouteToHash(route)) navigateToScene(route, { replace: true });
  }, [route]);

  return (
    <div className={styles.screen}>
      <Suspense fallback={<div className={styles.loading}>Loading 3D scene…</div>}>
        <SceneCanvas route={route} projection={projection} bench={bench} showFps={stats} debug={debug} />
      </Suspense>
      <Hud
        route={route}
        projection={projection}
        onProjectionChange={setProjection}
        autoOpenTutorial={autoOpenTutorial}
        onSwitchTo2d={onSwitchTo2d}
      />
    </div>
  );
}
