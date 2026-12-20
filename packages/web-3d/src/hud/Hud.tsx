import { useCallback, useState, type SetStateAction } from "react";
import { useGameDispatch, useSelector, useTickDriver } from "@datacenter-tycoon/web/store/storeContext";
import type { Speed } from "@datacenter-tycoon/web/store/tickDriver";
import { TopBar } from "@datacenter-tycoon/web/ui/topbar/TopBar";
import { TutorialModal } from "@datacenter-tycoon/web/ui/help/TutorialModal";
import type { Projection, SceneRoute } from "../engine/types.js";
import { ControlsHelp } from "./ControlsHelp.js";
import { DistrictPanel } from "./district/DistrictPanel.js";
import { HallOverlaySwitcher } from "./hall/HallOverlaySwitcher.js";
import { SceneNav } from "./SceneNav.js";
import styles from "./Hud.module.css";

/**
 * Overlay HUD for the 3D client. Mount inside a `StoreProvider`.
 *
 * The container is `pointer-events: none` so drags and taps reach the canvas underneath; each panel opts back in
 * with `pointer-events: auto`. Later issues add more panels (#144) and dialog-aware canvas input blocking.
 */
export interface HudProps {
  route?: SceneRoute;
  projection?: Projection;
  onProjectionChange?: (projection: Projection) => void;
}

export function Hud({ route = { scene: "world" }, projection = "perspective", onProjectionChange }: HudProps = {}) {
  const dispatch = useGameDispatch();
  const speed = useSelector((state) => state.game.speed as Speed);
  const [showTutorial, setShowTutorial] = useState(false);

  const setSpeed = useCallback(
    (value: SetStateAction<Speed>) => {
      const next = typeof value === "function" ? value(speed) : value;
      dispatch({ type: "SetSpeed", speed: next });
    },
    [dispatch, speed],
  );

  const getSpeed = useCallback(() => speed, [speed]);
  useTickDriver(getSpeed);

  return (
    <div className={styles.hud} data-testid="hud">
      <div className={styles.panel} data-testid="hud-panel-top">
        <TopBar
          speed={speed}
          onSpeedChange={setSpeed}
          onOpenTutorial={() => setShowTutorial(true)}
        />
      </div>
      {onProjectionChange && (
        <div className={`${styles.panel} ${styles.navPanel}`} data-testid="hud-panel-nav">
          <SceneNav route={route} projection={projection} onProjectionChange={onProjectionChange} />
        </div>
      )}
      {route.scene === "district" && (
        <div className={styles.panel} data-testid="hud-panel-district">
          <DistrictPanel regionId={route.regionId} />
        </div>
      )}
      {route.scene === "hall" && (
        <div className={`${styles.panel} ${styles.overlayPanel}`} data-testid="hud-panel-overlays">
          <HallOverlaySwitcher datacenterId={route.datacenterId} />
        </div>
      )}
      <div className={`${styles.panel} ${styles.helpPanel}`} data-testid="hud-panel-help">
        <ControlsHelp />
      </div>
      {showTutorial && (
        <div className={styles.panel}>
          <TutorialModal onClose={() => setShowTutorial(false)} />
        </div>
      )}
    </div>
  );
}
