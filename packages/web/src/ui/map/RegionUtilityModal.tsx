import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { regionUpgradeSummaries } from "@datacenter-tycoon/game-logic";
import type { RegionId, RegionUpgradeCategory, RegionUpgradeSummary } from "@datacenter-tycoon/game-logic";
import { useGameDispatch, useSelector } from "../../store/storeContext.js";
import { selectCash, selectRegionById } from "../../store/selectors.js";
import { formatMoney } from "../../store/formatMoney.js";
import { useDialogFocus } from "../dialogFocus.js";
import { RegionFabricSection } from "./RegionFabricSection.js";
import styles from "./RegionUtilityModal.module.css";

export interface RegionUtilityModalProps {
  regionId: RegionId;
  /** Which utility was opened: the power station / substation, or the network exchange. */
  category: RegionUpgradeCategory;
  onClose: () => void;
}

const TITLES: Record<RegionUpgradeCategory, string> = {
  power: "POWER UPGRADES",
  network: "NETWORK UPGRADES",
};

/** Region-wide upgrades sold by one utility. The network exchange also shows the regional fabric. */
export function RegionUtilityModal({ regionId, category, onClose }: RegionUtilityModalProps) {
  const cash = useSelector(selectCash);
  const region = useSelector((state) => selectRegionById(state, regionId));
  const map = useSelector((state) => state.map);
  const player = useSelector((state) => state.player);
  const dispatch = useGameDispatch();
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(closeRef);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!region) return null;

  const buy = (summary: RegionUpgradeSummary) => {
    if (!summary.next) return;
    setError(null);
    try {
      dispatch({ type: "UpgradeRegion", regionId, trackId: summary.trackId, targetLevel: summary.next.level });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not buy this upgrade right now.");
    }
  };

  const usage = category === "power"
    ? `Grid: ${region.powerUsed.toLocaleString()} of ${region.totalPowerAvailable.toLocaleString()} kW in use · $${region.powerCostPerKwh.toFixed(3)}/kWh`
    : "Upgrades apply to every datacenter you run in this region.";

  return createPortal(
    <div
      className={styles.backdrop}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.panel} role="dialog" aria-modal="true" aria-labelledby="region-utility-title">
        <header className={styles.header}>
          <div className={styles.headerCopy}>
            <h2 id="region-utility-title" className={styles.title}>{TITLES[category]}</h2>
            <span className={styles.meta}>{region.name} · Budget {formatMoney(cash)}</span>
          </div>
          <button ref={closeRef} type="button" className={styles.close} onClick={onClose} aria-label="Close upgrades">✕</button>
        </header>

        <div className={styles.body}>
          <p className={styles.usage}>{usage}</p>
          {error && <p className={styles.error} role="alert">{error}</p>}

          <ul className={styles.tracks}>
            {regionUpgradeSummaries({ map, player }, regionId, category).map((summary) => (
              <li key={summary.trackId} className={styles.track} data-testid={`region-upgrade-${summary.trackId}`}>
                <div className={styles.trackHead}>
                  <h3 className={styles.trackName}>{summary.label}</h3>
                  <span className={styles.level}>Level {summary.level} / {summary.maxLevel}</span>
                </div>
                <p className={styles.current}>Now: {summary.currentEffect}</p>
                {summary.next ? (
                  <div className={styles.next}>
                    <p className={styles.nextCopy}>
                      <strong>{summary.next.label}</strong>
                      <span>{summary.next.effect}</span>
                    </p>
                    <button
                      type="button"
                      className={styles.buy}
                      onClick={() => buy(summary)}
                      disabled={!summary.next.affordable}
                      aria-label={`Buy ${summary.next.label} for ${formatMoney(summary.next.capexCost)}`}
                    >
                      {summary.next.affordable ? "BUY" : "NEED"} {formatMoney(summary.next.capexCost)}
                    </button>
                  </div>
                ) : (
                  <p className={styles.maxed}>Fully upgraded</p>
                )}
              </li>
            ))}
          </ul>

          {category === "network" && (
            <div className={styles.fabric}>
              <RegionFabricSection regionId={regionId} />
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
