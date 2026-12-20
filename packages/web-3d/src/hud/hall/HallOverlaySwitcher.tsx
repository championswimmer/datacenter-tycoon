import { useSyncExternalStore } from "react";
import type { DatacenterId } from "@datacenter-tycoon/game-logic";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import {
  selectDatacenterInfrastructureSummary,
  selectDatacenterRackPowerSummary,
  selectDatacenterResourceUsage,
} from "@datacenter-tycoon/web/store/selectors";
import { HALL_OVERLAY_MODES, overlayLegend, type HallOverlayMode } from "../../scenes/hall/hallOverlayLegend.js";
import { getHallOverlayMode, setHallOverlayMode, subscribeHallOverlayMode } from "../../scenes/hall/hallOverlayStore.js";
import { hallOverlaySummary } from "./hallOverlaySummary.js";
import styles from "./HallOverlaySwitcher.module.css";

const ICONS: Readonly<Record<HallOverlayMode, string>> = {
  none: "◻",
  power: "⚡",
  thermal: "🌡",
  network: "📶",
  health: "✚",
};

export function useHallOverlayMode(): HallOverlayMode {
  return useSyncExternalStore(subscribeHallOverlayMode, getHallOverlayMode, getHallOverlayMode);
}

export interface HallOverlaySwitcherProps {
  datacenterId: string;
}

/** Cities: Skylines-style overlay palette for the hall: one button per mode, a legend ramp and a canonical readout. */
export function HallOverlaySwitcher({ datacenterId }: HallOverlaySwitcherProps) {
  const mode = useHallOverlayMode();
  const id = datacenterId as DatacenterId;
  const power = useSelector((state) => selectDatacenterRackPowerSummary(state, id));
  const usage = useSelector((state) => selectDatacenterResourceUsage(state, id));
  const infrastructure = useSelector((state) => selectDatacenterInfrastructureSummary(state, id));
  const legend = overlayLegend(mode);
  const summary = hallOverlaySummary(mode, { power, usage, effective: infrastructure?.effective });

  return (
    <section className={styles.switcher} aria-label="Info overlays" data-testid="hall-overlay-switcher">
      <div className={styles.buttons} role="group" aria-label="Overlay mode">
        {HALL_OVERLAY_MODES.map((candidate) => {
          const label = overlayLegend(candidate).label;
          return (
            <button
              key={candidate}
              type="button"
              className={styles.button}
              aria-pressed={mode === candidate}
              aria-label={label}
              title={label}
              onClick={() => setHallOverlayMode(candidate)}
            >
              <span className={styles.icon} aria-hidden="true">
                {ICONS[candidate]}
              </span>
              <span className={styles.label}>{label}</span>
            </button>
          );
        })}
      </div>
      {mode !== "none" && (
        <div className={styles.legend} data-testid="hall-overlay-legend">
          <strong className={styles.legendTitle}>{legend.label}</strong>
          <span className={styles.legendText}>{legend.description}</span>
          <div className={styles.ramp} style={{ background: `linear-gradient(90deg, ${legend.stops.join(", ")})` }} />
          <div className={styles.rampLabels}>
            <span>{legend.low}</span>
            <span>{legend.high}</span>
          </div>
          {summary && <span className={styles.summary}>{summary}</span>}
        </div>
      )}
    </section>
  );
}
