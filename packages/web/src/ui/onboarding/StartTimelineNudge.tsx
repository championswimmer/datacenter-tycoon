import styles from "./StartTimelineNudge.module.css";

interface StartTimelineNudgeProps {
  /** Show the callout. The live region stays mounted either way, so the text is announced when it appears. */
  active: boolean;
  /** Start the clock (the host dispatches `SetSpeed 1`). */
  onStart: () => void;
  onDismiss: () => void;
}

/**
 * "Your first rack is live — press ▶ to start the clock." Shown under the top bar by `useFirstRackNudge` (2D `Shell`, 3D `Hud`)
 * after a new game's first rack, because new games start paused. Presentational: the host owns the state and the dispatch.
 *
 * Placement is the TopBar's `underBar` slot: floating under the bar's right edge in 2D, in flow under the bar in 3D (`--nudge-*`
 * tokens in `sunny.css`, like the alert toast) so it never covers the scene nav the HUD lays out below the bar.
 */
export function StartTimelineNudge({ active, onStart, onDismiss }: StartTimelineNudgeProps) {
  return (
    <div className={styles.live} role="status" aria-live="polite" data-testid="start-timeline-nudge">
      {active && (
        <div className={styles.card}>
          <p className={styles.text}>
            <strong>Your first rack is live.</strong> Press <span aria-hidden="true">▶</span>
            <span className={styles.srOnly}>play</span> to start the clock.
          </p>
          <button type="button" className={styles.start} onClick={onStart} data-testid="start-timeline-nudge-start">
            Start <span aria-hidden="true">▶</span>
          </button>
          <button
            type="button"
            className={styles.dismiss}
            onClick={onDismiss}
            aria-label="Dismiss"
            title="Dismiss"
            data-testid="start-timeline-nudge-dismiss"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
      )}
    </div>
  );
}
