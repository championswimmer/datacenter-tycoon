import { useEffect, useState } from "react";
import { useAppSession } from "@datacenter-tycoon/web/session/useAppSession";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { StartScreen } from "@datacenter-tycoon/web/ui/start/StartScreen";
import { view2dUrl } from "@datacenter-tycoon/web/platform/clientLinks";
import { GameScreen } from "./GameScreen.js";
import { useModalDialogOpen } from "./hud/useModalDialogOpen.js";
import styles from "./App.module.css";

/**
 * Entry flow shared with the 2D client: start screen (new / load / leaderboard, online registration) →
 * game session → 3D scene with the HUD overlay. All session logic comes from `useAppSession`.
 */
export default function App() {
  const app = useAppSession();
  const [dismissedNotice, setDismissedNotice] = useState<string | null>(null);
  // The notice sits under the top bar; a dialog (tutorial, new datacenter…) must not have its close button covered by it.
  const modalOpen = useModalDialogOpen();

  useEffect(() => {
    if (!app.statusMessage) {
      setDismissedNotice(null);
    }
  }, [app.statusMessage]);

  if (!app.session) {
    return (
      <div className={styles.startScroll} data-testid="start-scroll">
        <StartScreen
          isLoadingSaves={app.isLoadingSaves}
          hasSavedGame={app.hasSavedGame}
          latestSave={app.latestSave}
          latestSaveOutdated={app.latestSaveOutdated}
          playerIdentity={app.playerIdentity}
          usernameDraft={app.usernameDraft}
          statusMessage={app.statusMessage}
          startError={app.startError}
          isStarting={app.isStarting}
          selectedDifficulty={app.selectedDifficulty}
          isLeaderboardOpen={app.isLeaderboardOpen}
          activeLeaderboardMetric={app.activeLeaderboardMetric}
          activeLeaderboardVisibility={app.activeLeaderboardVisibility}
          isLeaderboardLoading={app.isLeaderboardLoading}
          leaderboardResult={app.leaderboardResult}
          leaderboardError={app.leaderboardError}
          onSelectDifficulty={app.selectDifficulty}
          onUsernameDraftChange={app.setUsernameDraft}
          onPlay={app.startNewGame}
          onLoadGame={app.loadLatestGame}
          onNewGame={app.startNewGame}
          onOpenLeaderboard={app.openLeaderboard}
          onCloseLeaderboard={app.closeLeaderboard}
          onSelectLeaderboardMetric={app.selectLeaderboardMetric}
          onSelectLeaderboardVisibility={app.selectLeaderboardVisibility}
          onRetryLeaderboard={app.retryLeaderboard}
          alternateClient={{
            label: "2D version",
            href: view2dUrl(),
            testId: "view-2d-link",
          }}
        />
      </div>
    );
  }

  return (
    <>
      {app.statusMessage && app.statusMessage !== dismissedNotice && !modalOpen && (
        <div className={styles.statusBanner} role="status">
          <span>{app.statusMessage}</span>
          <button
            type="button"
            className={styles.statusDismiss}
            aria-label="Dismiss notice"
            onClick={() => setDismissedNotice(app.statusMessage)}
          >
            ✕
          </button>
        </div>
      )}
      <StoreProvider store={app.session.store}>
        <GameScreen
          autoOpenTutorial={app.session.isFreshStart}
          onSwitchTo2d={() => app.switchClient(view2dUrl(), "2d")}
        />
      </StoreProvider>
    </>
  );
}
