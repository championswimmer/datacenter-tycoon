import { Suspense, useState, useCallback, useEffect, useRef, type SetStateAction } from "react";
import { useSelector, useTickDriver, useGameDispatch } from "../../store/storeContext.js";
import { selectAllDatacenters } from "../../store/selectors.js";
import { useRoute, navigate, navigateToDc, navigateToFinances, navigateToMap } from "../../router/hashRouter.js";
import type { Speed } from "../../store/tickDriver.js";
import { hasSeenTutorial } from "../../store/tutorialPersist.js";
import { usePauseWhileOpen } from "../../store/pauseWhileOpen.js";
import { useFirstRackNudge } from "../../store/useFirstRackNudge.js";
import { useIsPhoneViewport } from "../responsive.js";
import { TopBar } from "../topbar/TopBar.js";
import { StartTimelineNudge } from "../onboarding/StartTimelineNudge.js";
import { playIn3dUrl } from "../../platform/clientLinks.js";
import { DatacenterList } from "../left-rail/DatacenterList.js";
import { DatacenterView } from "../dc-view/DatacenterView.js";
import { EmptyState } from "../dc-view/EmptyState.js";
import { LogFeed } from "../log/LogFeed.js";
import { PanelFallback, useIdlePrefetch } from "../lazy.js";
import { ContractsPage, FinancesPage, MapView, SHELL_IDLE_PREFETCH, TutorialModal } from "./lazyViews.js";
import styles from "./Shell.module.css";

interface ShellProps {
  shouldAutoOpenTutorial?: boolean;
  onSwitchTo3d?: () => void | Promise<void>;
}

type MobileDrawer = "none" | "datacenters" | "log";

export function Shell({ shouldAutoOpenTutorial = false, onSwitchTo3d }: ShellProps) {
  const dispatch = useGameDispatch();
  const speed = useSelector(s => s.game.speed as Speed);
  const [showTutorial, setShowTutorial] = useState(false);
  // The sim waits while the tutorial is read; the previous speed returns when it closes.
  usePauseWhileOpen(showTutorial);
  const [activeMobileDrawer, setActiveMobileDrawer] = useState<MobileDrawer>("none");
  const isPhoneViewport = useIsPhoneViewport();
  const datacenterTriggerRef = useRef<HTMLButtonElement>(null);
  const logTriggerRef = useRef<HTMLButtonElement>(null);
  const previousRouteKeyRef = useRef<string | null>(null);

  const setSpeed = useCallback((value: SetStateAction<Speed>) => {
    const newSpeed = typeof value === "function" ? value(speed) : value;
    dispatch({ type: "SetSpeed", speed: newSpeed });
  }, [dispatch, speed]);

  const getSpeed = useCallback(() => speed, [speed]);
  useTickDriver(getSpeed);

  // A new game starts paused: after the first rack, prompt the player to start the clock.
  const startNudge = useFirstRackNudge();
  const startClock = useCallback(() => setSpeed(1), [setSpeed]);

  const route       = useRoute();
  const currentDatacenterId = route.view === "dc"
    ? route.dcId
    : route.view === "contracts"
      ? route.currentDatacenterId
      : undefined;
  const datacenters = useSelector(selectAllDatacenters);
  const hasNoDatacenters = datacenters.length === 0;
  useIdlePrefetch(SHELL_IDLE_PREFETCH);
  // A fresh game's first click is "build a datacenter" -> the map: fetch it right away, not on idle.
  useEffect(() => {
    if (hasNoDatacenters) void MapView.preload();
  }, [hasNoDatacenters]);
  const routeKey = route.view === "dc"
    ? `${route.view}:${route.dcId}:${route.tab}`
    : route.view === "contracts"
      ? `${route.view}:${route.currentDatacenterId ?? "global"}`
      : route.view;

  // Keep the current route valid as sessions change.
  useEffect(() => {
    if (route.view === "home") {
      if (datacenters.length > 0) {
        navigateToDc(datacenters[0]!.id);
      }
      return;
    }

    if (route.view === "dc") {
      if (datacenters.length === 0) {
        navigate({ view: "home" });
        return;
      }

      const hasActiveDatacenter = datacenters.some((dc) => dc.id === route.dcId);
      if (!hasActiveDatacenter) {
        navigateToDc(datacenters[0]!.id, route.tab);
      }
    }
  }, [route, datacenters]);

  // Auto-open tutorial only after the player has started a fresh session.
  useEffect(() => {
    if (shouldAutoOpenTutorial && !hasSeenTutorial()) {
      setShowTutorial(true);
    }
  }, [shouldAutoOpenTutorial]);

  const focusDrawerTrigger = useCallback((drawer: MobileDrawer) => {
    if (drawer === "datacenters") {
      datacenterTriggerRef.current?.focus();
    }
    if (drawer === "log") {
      logTriggerRef.current?.focus();
    }
  }, []);

  const closeMobileDrawer = useCallback((drawer: MobileDrawer) => {
    setActiveMobileDrawer("none");
    window.requestAnimationFrame(() => focusDrawerTrigger(drawer));
  }, [focusDrawerTrigger]);

  useEffect(() => {
    if (previousRouteKeyRef.current !== null && previousRouteKeyRef.current !== routeKey && activeMobileDrawer !== "none") {
      closeMobileDrawer(activeMobileDrawer);
    }
    previousRouteKeyRef.current = routeKey;
  }, [routeKey, activeMobileDrawer, closeMobileDrawer]);

  useEffect(() => {
    if (activeMobileDrawer === "none") {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMobileDrawer(activeMobileDrawer);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeMobileDrawer, closeMobileDrawer]);

  const toggleMobileDrawer = useCallback((drawer: Exclude<MobileDrawer, "none">) => {
    setActiveMobileDrawer(current => {
      if (current === drawer) {
        window.requestAnimationFrame(() => focusDrawerTrigger(drawer));
        return "none";
      }
      return drawer;
    });
  }, [focusDrawerTrigger]);
  const isDatacenterDrawerOpen = activeMobileDrawer === "datacenters";
  const isLogDrawerOpen = activeMobileDrawer === "log";

  const openTutorial    = useCallback(() => setShowTutorial(true),   []);
  const closeTutorial   = useCallback(() => setShowTutorial(false),  []);
  const openMap         = useCallback(() => navigateToMap(),         []);
  const openFinances    = useCallback(() => navigateToFinances(),    []);

  return (
    <div className={styles.shell}>
      <TopBar
        speed={speed}
        onSpeedChange={setSpeed}
        onOpenTutorial={openTutorial}
        highlightPlay={startNudge.active}
        underBar={<StartTimelineNudge active={startNudge.active} onStart={startClock} onDismiss={startNudge.dismiss} />}
        currentDatacenterId={currentDatacenterId}
        alternateClient={{
          label: "3D",
          href: playIn3dUrl(),
          title: "Play in 3D (same game)",
          testId: "topbar-play-in-3d-link",
          onSelect: onSwitchTo3d,
        }}
      />

      <div className={[styles.body, isPhoneViewport ? styles.bodyPhone : ""].join(" ")}>
        {/* ── Left rail ── */}
        {(!isPhoneViewport || isDatacenterDrawerOpen) && (
          <nav
            id="shell-datacenter-drawer"
            className={[
              styles.leftRail,
              isPhoneViewport ? styles.mobileDrawer : "",
              isPhoneViewport ? styles.mobileDrawerLeft : "",
              isDatacenterDrawerOpen ? styles.mobileDrawerOpen : "",
            ].join(" ")}
            aria-label="Datacenter navigation"
            data-mobile-drawer={isPhoneViewport ? "datacenters" : undefined}
          >
            <DatacenterList
              currentRoute={route}
              onOpenRegions={openMap}
              onOpenFinances={openFinances}
            />
          </nav>
        )}

        {/* ── Main viewport ── */}
        <main className={styles.viewport}>
          <MainContent
            key={routeKey}
            route={route}
            datacenters={datacenters}
            onNewDatacenter={openMap}
          />
        </main>

        {/* ── Right rail ── */}
        {(!isPhoneViewport || isLogDrawerOpen) && (
          <aside
            id="shell-log-drawer"
            className={[
              styles.rightRail,
              isPhoneViewport ? styles.mobileDrawer : "",
              isPhoneViewport ? styles.mobileDrawerRight : "",
              isLogDrawerOpen ? styles.mobileDrawerOpen : "",
            ].join(" ")}
            aria-label="Event log"
            data-mobile-drawer={isPhoneViewport ? "log" : undefined}
          >
            <LogFeed />
          </aside>
        )}
      </div>

      {isPhoneViewport && (
        <>
          <button
            ref={datacenterTriggerRef}
            type="button"
            className={[styles.drawerTrigger, styles.drawerTriggerLeft].join(" ")}
            onClick={() => toggleMobileDrawer("datacenters")}
            aria-label="Toggle datacenters drawer"
            aria-controls="shell-datacenter-drawer"
            aria-expanded={isDatacenterDrawerOpen}
          >
            <span className={styles.drawerTriggerLabel}>DCS</span>
          </button>

          <button
            ref={logTriggerRef}
            type="button"
            className={[styles.drawerTrigger, styles.drawerTriggerRight].join(" ")}
          onClick={() => toggleMobileDrawer("log")}
            aria-label="Toggle event log drawer"
            aria-controls="shell-log-drawer"
            aria-expanded={isLogDrawerOpen}
          >
            <span className={styles.drawerTriggerLabel}>LOG</span>
          </button>
        </>
      )}

      {isPhoneViewport && activeMobileDrawer !== "none" && (
        <button
          type="button"
          className={styles.drawerBackdrop}
          onClick={() => closeMobileDrawer(activeMobileDrawer)}
          aria-label="Close mobile drawer"
        />
      )}

      {/* ── Modals (rendered above the grid so they overlay everything) ── */}
      {showTutorial && (
        <Suspense fallback={null}>
          <TutorialModal onClose={closeTutorial} />
        </Suspense>
      )}
    </div>
  );
}

// ── Route dispatch ─────────────────────────────────────────────────────────────

interface MainContentProps {
  route:          ReturnType<typeof useRoute>;
  datacenters:    ReturnType<typeof selectAllDatacenters>;
  onNewDatacenter: () => void;
}

function MainContent({ route, datacenters, onNewDatacenter }: MainContentProps) {
  switch (route.view) {
    case "contracts":
    case "map":
    case "finances":
      return (
        <Suspense fallback={<PanelFallback />}>
          <LazyPage
            view={route.view}
            currentDatacenterId={route.view === "contracts" ? route.currentDatacenterId : undefined}
          />
        </Suspense>
      );

    case "dc":
      return <DatacenterView dcId={route.dcId} tab={route.tab} />;

    case "log":
      return <GlobalPlaceholder icon="📜" title="Full Event Log" phase="Phase 9" />;

    case "home":
    default:
      if (datacenters.length > 0) {
        // Still redirecting — render nothing to avoid flash
        return null;
      }
      return <EmptyState onNewDatacenter={onNewDatacenter} />;
  }
}

function LazyPage({
  view,
  currentDatacenterId,
}: {
  view: "contracts" | "map" | "finances";
  currentDatacenterId?: string;
}) {
  switch (view) {
    case "contracts":
      return <ContractsPage currentDatacenterId={currentDatacenterId} />;
    case "map":
      return <MapView />;
    case "finances":
      return <FinancesPage />;
  }
}

function GlobalPlaceholder({ icon, title, phase }: { icon: string; title: string; phase: string }) {
  return (
    <div className={styles.globalPlaceholder}>
      <span className={styles.gpIcon}>{icon}</span>
      <p className={styles.gpTitle}>{title}</p>
      <p className={styles.gpPhase}>Implemented in {phase}</p>
    </div>
  );
}
