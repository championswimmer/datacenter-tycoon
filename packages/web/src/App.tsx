import { lazy, Suspense, useEffect, useState } from "react";
import { useAppSession } from "./session/useAppSession.js";
import { StoreProvider } from "./store/storeContext.js";
import { Shell } from "./ui/shell/Shell.js";
import { StartScreen } from "./ui/start/StartScreen.js";
import { playIn3dUrl } from "./platform/clientLinks.js";
import { useIdlePrefetch } from "./ui/lazy.js";
import { START_SCREEN_IDLE_PREFETCH } from "./ui/shell/lazyViews.js";
import styles from "./App.module.css";

export { useAppSession } from "./session/useAppSession.js";
export type { AppSessionController } from "./session/useAppSession.js";

const NO_PREFETCH: ReadonlyArray<() => Promise<unknown>> = [];

const ThemePlayground = lazy(
  () => import("./ui/theme-playground/index.js"),
);

export default function App() {
  const {
    session,
    isLoadingSaves,
    hasSavedGame,
    latestSave,
    latestSaveOutdated,
    playerIdentity,
    usernameDraft,
    statusMessage,
    startError,
    isStarting,
    selectedDifficulty,
    isLeaderboardOpen,
    activeLeaderboardMetric,
    activeLeaderboardVisibility,
    isLeaderboardLoading,
    leaderboardResult,
    leaderboardError,
    selectDifficulty,
    setUsernameDraft,
    startNewGame,
    loadLatestGame,
    openLeaderboard,
    closeLeaderboard,
    selectLeaderboardMetric,
    selectLeaderboardVisibility,
    retryLeaderboard,
    switchClient,
  } = useAppSession();
  const [dismissedNotice, setDismissedNotice] = useState<string | null>(null);
  // While the player is on the start screen, warm the first-run chunks (tutorial, "build a datacenter" map).
  useIdlePrefetch(session ? NO_PREFETCH : START_SCREEN_IDLE_PREFETCH);

  useEffect(() => {
    if (!statusMessage) {
      setDismissedNotice(null);
    }
  }, [statusMessage]);

  // Dev-only route — bypass shell entirely
  if (import.meta.env.DEV && window.location.hash === "#/__theme") {
    return (
      <Suspense fallback={<div className={styles.loading}>Loading…</div>}>
        <ThemePlayground />
      </Suspense>
    );
  }

  if (!session) {
    return (
      <StartScreen
        isLoadingSaves={isLoadingSaves}
        hasSavedGame={hasSavedGame}
        latestSave={latestSave}
        latestSaveOutdated={latestSaveOutdated}
        playerIdentity={playerIdentity}
        usernameDraft={usernameDraft}
        statusMessage={statusMessage}
        startError={startError}
        isStarting={isStarting}
        selectedDifficulty={selectedDifficulty}
        isLeaderboardOpen={isLeaderboardOpen}
        activeLeaderboardMetric={activeLeaderboardMetric}
        activeLeaderboardVisibility={activeLeaderboardVisibility}
        isLeaderboardLoading={isLeaderboardLoading}
        leaderboardResult={leaderboardResult}
        leaderboardError={leaderboardError}
        onSelectDifficulty={selectDifficulty}
        onUsernameDraftChange={setUsernameDraft}
        onPlay={startNewGame}
        onLoadGame={loadLatestGame}
        onNewGame={startNewGame}
        onOpenLeaderboard={openLeaderboard}
        onCloseLeaderboard={closeLeaderboard}
        onSelectLeaderboardMetric={selectLeaderboardMetric}
        onSelectLeaderboardVisibility={selectLeaderboardVisibility}
        onRetryLeaderboard={retryLeaderboard}
        alternateClient={{ label: "Play in 3D", href: playIn3dUrl(), testId: "play-in-3d-link" }}
      />
    );
  }

  return (
    <>
      {statusMessage && statusMessage !== dismissedNotice && (
        <div
          className={styles.statusBanner}
          role="status"
        >
          <span>{statusMessage}</span>
          <button
            type="button"
            className={styles.statusDismiss}
            aria-label="Dismiss notice"
            onClick={() => setDismissedNotice(statusMessage)}
          >
            ✕
          </button>
        </div>
      )}
      <StoreProvider store={session.store}>
        <Shell
          shouldAutoOpenTutorial={session.isFreshStart}
          onSwitchTo3d={() => switchClient(playIn3dUrl(), "3d")}
        />
      </StoreProvider>
    </>
  );
}
