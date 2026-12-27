import { Suspense } from "react";
import type { Difficulty } from "@datacenter-tycoon/game-logic";
import type { StoredPlayerIdentity } from "../../store/playerIdentity.js";
import { formatGameDateShort, tickToGameDate } from "../../store/gameTime.js";
import type {
  LeaderboardListResult,
  LeaderboardQueryMetric,
  LeaderboardVisibility,
} from "../../online/leaderboard.js";
import type { SaveInfo } from "../../store/persist.js";
import gameBannerUrl from "@assets/images/game-banner-001.jpg";
import gameBannerMobileUrl from "@assets/images/game-banner-001-mobile.jpg";
import { lazyWithPreload, useIdlePrefetch } from "../lazy.js";
import styles from "./StartScreen.module.css";

// The online leaderboard dialog is opened on demand: own chunk, prefetched while idle (#48).
const LeaderboardDialog = lazyWithPreload(() => import("./LeaderboardDialog.js").then((m) => ({ default: m.LeaderboardDialog })));
const START_IDLE_PREFETCH = [LeaderboardDialog.preload];

interface StartScreenProps {
  /** Saves are read asynchronously (IndexedDB, #50): until they are, the action row is a quiet placeholder, not a flash of "Play". */
  isLoadingSaves?: boolean;
  hasSavedGame: boolean;
  latestSave: SaveInfo | null;
  /** The latest save is from another version of the game: show why and disable loading it. */
  latestSaveOutdated?: boolean;
  playerIdentity: StoredPlayerIdentity | null;
  usernameDraft: string;
  statusMessage: string | null;
  startError: string | null;
  isStarting: boolean;
  selectedDifficulty: Difficulty;
  onSelectDifficulty: (difficulty: Difficulty) => void;
  onUsernameDraftChange: (username: string) => void;
  onPlay: () => void | Promise<void>;
  onLoadGame: () => void;
  onNewGame: () => void | Promise<void>;
  isLeaderboardOpen: boolean;
  activeLeaderboardMetric: LeaderboardQueryMetric;
  activeLeaderboardVisibility: LeaderboardVisibility;
  isLeaderboardLoading: boolean;
  leaderboardResult: LeaderboardListResult | null;
  leaderboardError: string | null;
  onOpenLeaderboard: () => void;
  onCloseLeaderboard: () => void;
  onSelectLeaderboardMetric: (metric: LeaderboardQueryMetric) => void;
  onSelectLeaderboardVisibility: (visibility: LeaderboardVisibility) => void;
  onRetryLeaderboard: () => void;
  /** Small link to the other client (2D ⇄ 3D share one origin and one save store). Omitted: no link. */
  alternateClient?: { label: string; href: string; testId?: string };
}

const currencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const timestampFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function StartScreen({
  isLoadingSaves = false,
  hasSavedGame,
  latestSave,
  latestSaveOutdated = false,
  playerIdentity,
  usernameDraft,
  statusMessage,
  startError,
  isStarting,
  selectedDifficulty,
  onSelectDifficulty,
  onUsernameDraftChange,
  onPlay,
  onLoadGame,
  onNewGame,
  isLeaderboardOpen,
  activeLeaderboardMetric,
  activeLeaderboardVisibility,
  isLeaderboardLoading,
  leaderboardResult,
  leaderboardError,
  onOpenLeaderboard,
  onCloseLeaderboard,
  onSelectLeaderboardMetric,
  onSelectLeaderboardVisibility,
  onRetryLeaderboard,
  alternateClient,
}: StartScreenProps) {
  useIdlePrefetch(START_IDLE_PREFETCH);
  const latestSaveDate = latestSave
    ? timestampFormatter.format(new Date(latestSave.updatedAt))
    : null;
  const latestGameDate = latestSave
    ? formatGameDateShort(tickToGameDate(latestSave.tick))
    : null;

  return (
    <main className={styles.root}>
      <picture>
        <source
          media="(max-width: 767px)"
          srcSet={`${gameBannerMobileUrl} 900w, ${gameBannerUrl} 1376w`}
          sizes="100vw"
        />
        <img
          className={styles.bannerImage}
          src={gameBannerUrl}
          srcSet={`${gameBannerMobileUrl} 900w, ${gameBannerUrl} 1376w`}
          sizes="100vw"
          decoding="async"
          loading="eager"
          alt=""
          aria-hidden="true"
        />
      </picture>

      <div className={styles.overlay} />

      <section className={styles.panel} aria-label="Start Datacenter Tycoon">
        <p className={styles.description}>
          Build facilities, scale capacity, and outbid the grid while you chase the
          most profitable contracts on the map.
        </p>

        <div className={styles.difficultySection}>
          <div className={styles.saveSummaryLabel}>Difficulty</div>
          <div className={styles.difficultyOptions} role="radiogroup" aria-label="Difficulty">
            {(["easy", "hard"] as Difficulty[]).map((difficulty) => (
              <button
                key={difficulty}
                type="button"
                role="radio"
                aria-checked={selectedDifficulty === difficulty}
                className={[
                  styles.difficultyOption,
                  selectedDifficulty === difficulty ? styles.difficultyOptionActive : "",
                ].join(" ")}
                onClick={() => onSelectDifficulty(difficulty)}
              >
                {difficulty.toUpperCase()}
              </button>
            ))}
          </div>
          <p className={styles.difficultyHint}>
            {selectedDifficulty === "easy"
              ? "Easy starts with extra cash and gentler failure, repair, and penalty rules."
              : "Hard matches the default economy with tougher failures, repairs, and breach penalties."}
          </p>
        </div>

        {playerIdentity ? (
          <div className={styles.identityCard}>
            <div className={styles.saveSummaryLabel}>Online identity</div>
            <div className={styles.saveSummaryValue}>{playerIdentity.username}</div>
            <p className={styles.identityHint}>
              This browser will submit future leaderboard runs as this player.
            </p>
          </div>
        ) : (
          <div className={styles.identitySection}>
            <label className={styles.identityLabel} htmlFor="start-username">
              Leaderboard name
            </label>
            <input
              id="start-username"
              className={styles.identityInput}
              type="text"
              autoComplete="nickname"
              spellCheck={false}
              maxLength={24}
              value={usernameDraft}
              onChange={(event) => onUsernameDraftChange(event.target.value)}
              placeholder="Acme Cloud"
            />
            <p className={styles.identityHint}>
              Pick a unique display name for this browser before your first run. Once claimed,
              nobody else can use that leaderboard name. If the backend is down, you can still
              keep playing locally.
            </p>
          </div>
        )}

        {statusMessage && (
          <div className={styles.statusMessage} role="status">
            {statusMessage}
          </div>
        )}

        {startError && (
          <div className={styles.errorMessage} role="alert">
            {startError}
          </div>
        )}

        {isLoadingSaves ? (
          <div className={styles.actionsLoading} role="status" aria-live="polite" aria-busy="true" data-testid="saves-loading">
            <span className={styles.loadingLabel}>Loading saves…</span>
          </div>
        ) : hasSavedGame ? (
          <>
            {latestSave && (
              <div className={styles.saveSummary}>
                <div className={styles.saveSummaryLabel}>Latest save</div>
                <div className={styles.saveSummaryValue}>{latestSave.playerName}</div>
                <div className={styles.saveMetaGrid}>
                  <div>
                    <span className={styles.metaLabel}>Cash</span>
                    <span className={styles.metaValue}>
                      {currencyFormatter.format(latestSave.cash)}
                    </span>
                  </div>
                  <div>
                    <span className={styles.metaLabel}>In-game date</span>
                    <span className={styles.metaValue}>{latestGameDate}</span>
                  </div>
                  <div>
                    <span className={styles.metaLabel}>Last saved</span>
                    <span className={styles.metaValue}>{latestSaveDate}</span>
                  </div>
                </div>
              </div>
            )}

            {latestSaveOutdated && (
              <div className={styles.errorMessage} role="status">
                The game has a new version, and this save can no longer be loaded. Start a new game.
              </div>
            )}

            <div className={styles.actions}>
              <button type="button" className={styles.primaryAction} onClick={onLoadGame} disabled={latestSaveOutdated}>
                Load Game
              </button>
              <button
                type="button"
                className={styles.secondaryAction}
                onClick={onNewGame}
                disabled={isStarting}
              >
                {isStarting ? "Starting…" : "New Game"}
              </button>
              <button
                type="button"
                className={styles.secondaryAction}
                onClick={onOpenLeaderboard}
              >
                View Leaderboard
              </button>
            </div>
          </>
        ) : (
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.playAction}
              onClick={onPlay}
              disabled={isStarting}
            >
              {isStarting ? "Starting…" : "Play"}
            </button>
            <button
              type="button"
              className={styles.secondaryAction}
              onClick={onOpenLeaderboard}
            >
              View Leaderboard
            </button>
          </div>
        )}

        {alternateClient && (
          <a
            className={styles.alternateClient}
            href={alternateClient.href}
            data-testid={alternateClient.testId ?? "alternate-client-link"}
          >
            {alternateClient.label} <span aria-hidden="true">→</span>
          </a>
        )}
      </section>

      {isLeaderboardOpen && (
        <Suspense fallback={null}>
        <LeaderboardDialog
          activeMetric={activeLeaderboardMetric}
          activeVisibility={activeLeaderboardVisibility}
          result={leaderboardResult}
          isLoading={isLeaderboardLoading}
          errorMessage={leaderboardError}
          onClose={onCloseLeaderboard}
          onSelectMetric={onSelectLeaderboardMetric}
          onSelectVisibility={onSelectLeaderboardVisibility}
          onRetry={onRetryLeaderboard}
        />
        </Suspense>
      )}
    </main>
  );
}
