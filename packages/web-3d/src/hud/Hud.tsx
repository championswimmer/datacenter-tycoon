import { useCallback, useState, type SetStateAction } from "react";
import { useGameDispatch, useSelector, useTickDriver } from "@datacenter-tycoon/web/store/storeContext";
import type { Speed } from "@datacenter-tycoon/web/store/tickDriver";
import { TopBar } from "@datacenter-tycoon/web/ui/topbar/TopBar";
import { TutorialModal } from "@datacenter-tycoon/web/ui/help/TutorialModal";
import { ControlsHelp } from "./ControlsHelp.js";
import styles from "./Hud.module.css";

/**
 * Overlay HUD for the 3D client. Mount inside a `StoreProvider`.
 *
 * The container is `pointer-events: none` so drags and taps reach the canvas underneath; each panel opts back in
 * with `pointer-events: auto`. Later issues add more panels (#144) and dialog-aware canvas input blocking.
 */
export function Hud() {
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
