import { useEffect, useState, useSyncExternalStore } from "react";
import type { AssetLoader } from "./assetLoader.js";
import { formatBytes } from "./formatBytes.js";
import styles from "./LoadingOverlay.module.css";

export interface LoadingOverlayProps {
  assets: Pick<AssetLoader, "subscribe" | "getSnapshot">;
  /** Hide quick loads (cache hits, tiny files) to avoid a flash. Default 250 ms. */
  showAfterMs?: number;
}

/** Loading screen with real progress: bytes received from the asset loader (#95). */
export function LoadingOverlay({ assets, showAfterMs = 250 }: LoadingOverlayProps) {
  const progress = useSyncExternalStore(assets.subscribe, assets.getSnapshot, assets.getSnapshot);
  const busy = progress.pending > 0;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!busy) {
      setVisible(false);
      return undefined;
    }
    const timer = setTimeout(() => setVisible(true), showAfterMs);
    return () => clearTimeout(timer);
  }, [busy, showAfterMs]);

  if (!busy || !visible) return null;

  const percent = progress.fraction === null ? null : Math.round(progress.fraction * 100);
  return (
    <div className={styles.overlay} role="status" aria-live="polite" data-testid="loading-overlay">
      <div className={styles.card}>
        <div className={styles.title}>Loading scene…</div>
        <div
          className={styles.bar}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
        >
          <div
            className={`${styles.fill} ${percent === null ? styles.indeterminate : ""}`}
            style={percent === null ? undefined : { width: `${percent}%` }}
          />
        </div>
        <div className={styles.bytes}>
          {formatBytes(progress.loadedBytes)}
          {progress.totalKnown && progress.totalBytes > 0 ? ` / ${formatBytes(progress.totalBytes)}` : ""}
        </div>
      </div>
    </div>
  );
}
