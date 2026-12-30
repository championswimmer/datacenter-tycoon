import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import { useGameDispatch, useSelector, useTickDriver } from "@datacenter-tycoon/web/store/storeContext";
import type { Speed } from "@datacenter-tycoon/web/store/tickDriver";
import { hasSeenTutorial } from "@datacenter-tycoon/web/store/tutorialPersist";
import { usePauseWhileOpen } from "@datacenter-tycoon/web/store/pauseWhileOpen";
import { useFirstRackNudge } from "@datacenter-tycoon/web/store/useFirstRackNudge";
import { TopBar } from "@datacenter-tycoon/web/ui/topbar/TopBar";
import { StartTimelineNudge } from "@datacenter-tycoon/web/ui/onboarding/StartTimelineNudge";
import { TutorialModal } from "@datacenter-tycoon/web/ui/help/TutorialModal";
import { useIsPhoneViewport } from "@datacenter-tycoon/web/ui/responsive";
import { sceneRouteKey, type Projection, type SceneRoute } from "../engine/types.js";
import { DistrictPanel } from "./district/DistrictPanel.js";
import { HallOverlaySwitcher } from "./hall/HallOverlaySwitcher.js";
import { RackInspector } from "./inspector/RackInspector.js";
import { HudMenu } from "./menu/HudMenu.js";
import { HudPanelHost } from "./HudPanelHost.js";
import { useHashPanels, type HudPanel } from "./hudPanels.js";
import { MoveHost } from "./move/MoveHost.js";
import { BuildPalette } from "./build-bar/BuildPalette.js";
import { SceneNav } from "./SceneNav.js";
import { SelectionList } from "./selection/SelectionList.js";
import { TUTORIAL_3D_STEPS } from "./tutorial3d.js";
import { SettingsMenu } from "./settings/index.js";
import { WorldHud } from "./world/WorldHud.js";
import styles from "./Hud.module.css";

/**
 * Overlay HUD for the 3D client. Mount inside a `StoreProvider`.
 *
 * The container is `pointer-events: none` so drags and taps reach the canvas underneath; each panel opts back in with
 * `pointer-events: auto`. Dialogs are `aria-modal`, which makes the engine ignore canvas input while they are open (#144).
 * Every 2D management screen has a 3D entry point — see the audit table in the plan (`055-3d-isometric-client.md`).
 */
export interface HudProps {
  route?: SceneRoute;
  projection?: Projection;
  onProjectionChange?: (projection: Projection) => void;
  /** Open the tutorial once for a fresh game the player has not seen the tutorial for. */
  autoOpenTutorial?: boolean;
  onSwitchTo2d?: () => void | Promise<void>;
}

export function Hud({ route = { scene: "world" }, projection = "perspective", onProjectionChange, autoOpenTutorial = false, onSwitchTo2d }: HudProps = {}) {
  const dispatch = useGameDispatch();
  const speed = useSelector((state) => state.game.speed as Speed);
  const phone = useIsPhoneViewport();
  const [showTutorial, setShowTutorial] = useState(() => autoOpenTutorial && !hasSeenTutorial());
  const [panel, setPanel] = useState<HudPanel | null>(null);
  // The sim waits while the tutorial is read; the previous speed returns when it closes.
  usePauseWhileOpen(showTutorial);

  const setSpeed = useCallback(
    (value: SetStateAction<Speed>) => {
      const next = typeof value === "function" ? value(speed) : value;
      dispatch({ type: "SetSpeed", speed: next });
    },
    [dispatch, speed],
  );

  const getSpeed = useCallback(() => speed, [speed]);
  useTickDriver(getSpeed);

  // A new game starts paused: after the first rack, prompt the player to start the clock.
  const startNudge = useFirstRackNudge();
  const startClock = useCallback(() => dispatch({ type: "SetSpeed", speed: 1 }), [dispatch]);

  const closePanel = useCallback(() => setPanel(null), []);
  const handlers = {
    open: setPanel,
    closeDc: useCallback(() => setPanel((current) => (current?.kind === "dc" ? null : current)), []),
  };
  useHashPanels(route, handlers);

  // A datacenter drawer would cover the scene it just navigated to on a phone; panels about another place also close.
  const routeKey = sceneRouteKey(route);
  useEffect(() => {
    setPanel((current) => (current?.kind === "datacenters" && phone ? null : current?.kind === "dc" && route.scene !== "hall" ? null : current));
  }, [routeKey, phone, route.scene]);

  // The top bar wraps to several rows on phones; everything anchored "under the top bar" follows its real height (--hud-top).
  const hudRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const hud = hudRef.current;
    const top = topRef.current;
    if (!hud || !top) return;
    const apply = () => hud.style.setProperty("--hud-top", `${Math.ceil(top.getBoundingClientRect().height)}px`);
    apply();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(apply);
    observer.observe(top);
    return () => observer.disconnect();
  }, []);

  // The hall's build bar is docked at the bottom; the bottom-anchored panels stay above it (--hud-dock-height).
  const setDockHeight = useCallback((height: number) => {
    hudRef.current?.style.setProperty("--hud-dock-height", `${height ? height + 8 : 0}px`); // 8px gap above the bar
  }, []);

  return (
    <div className={styles.hud} data-testid="hud" data-scene={route.scene} ref={hudRef}>
      <div className={`${styles.panel} ${styles.topPanel}`} data-testid="hud-panel-top" ref={topRef}>
        <TopBar
          speed={speed}
          onSpeedChange={setSpeed}
          onOpenTutorial={() => setShowTutorial(true)}
          compact={phone}
          highlightPlay={startNudge.active}
          underBar={<StartTimelineNudge active={startNudge.active} onStart={startClock} onDismiss={startNudge.dismiss} />}
        />
      </div>
      {/* One flow column for the scene nav and the management menu: they stack, so one can never sit behind the other. */}
      <div className={styles.leftColumn} data-testid="hud-left-column">
        {onProjectionChange && (
          <div className={`${styles.panel} ${styles.navPanel}`} data-testid="hud-panel-nav">
            <SceneNav route={route} projection={projection} onProjectionChange={onProjectionChange} />
          </div>
        )}
        <div className={`${styles.panel} ${styles.menuPanel}`} data-testid="hud-panel-menu">
          <HudMenu route={route} active={panel?.kind ?? null} onOpen={setPanel} onClose={closePanel} />
        </div>
      </div>
      {route.scene === "world" && <WorldHud />}
      {route.scene === "district" && (
        <div className={styles.panel} data-testid="hud-panel-district">
          <DistrictPanel regionId={route.regionId} />
        </div>
      )}
      <div className={`${styles.panel} ${styles.selectionPanel}`} data-testid="hud-panel-selection">
        <SelectionList route={route} />
      </div>
      {route.scene === "hall" && (
        <>
          <div className={`${styles.panel} ${styles.overlayPanel}`} data-testid="hud-panel-overlays">
            <HallOverlaySwitcher datacenterId={route.datacenterId} />
          </div>
          <div className={`${styles.panel} ${styles.inspectorPanel}`}>
            <RackInspector onOpenPanel={setPanel} />
          </div>
          {/* Keyed: what the bar said about one hall must not carry over to the next. */}
          <BuildPalette key={route.datacenterId} datacenterId={route.datacenterId} onHeight={setDockHeight} />
        </>
      )}
      <MoveHost />
      <HudPanelHost panel={panel} route={route} onOpen={setPanel} onClose={closePanel} />
      {onProjectionChange && (
        <div className={`${styles.panel} ${styles.settingsPanel}`} data-testid="hud-panel-settings">
          <SettingsMenu
            projection={projection}
            onProjectionChange={onProjectionChange}
            projectionLocked={route.scene !== "world"}
            onOpenCredits={() => setPanel({ kind: "credits" })}
            onSwitchTo2d={onSwitchTo2d}
          />
        </div>
      )}
      {showTutorial && (
        <div className={`${styles.panel} ${styles.tutorialHost}`}>
          <TutorialModal steps={TUTORIAL_3D_STEPS} onClose={() => setShowTutorial(false)} />
        </div>
      )}
    </div>
  );
}
