import { selectRegions } from "@datacenter-tycoon/web/store/selectors";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { PALETTE } from "../../render/paletteData.js";
import { computeOverlayScale, OVERLAY_MODES, OVERLAY_RAMP, overlayModeInfo, type OverlayMode } from "../../scenes/world/overlayModes.js";
import { badnessColor, METRIC_GLYPHS, METRIC_KEY_NAMES } from "../../scenes/world/regionMetricBars.js";
import { setWorldUi, useWorldUi } from "../../scenes/world/worldUiStore.js";
import { getLookSettings, useLookSettings } from "../../look/lookSettings.js";
import styles from "./WorldHud.module.css";

/** Cities: Skylines-style data overlay switcher with a legend (#126). Values come from the store's region selectors. */
export function OverlaySwitcher() {
  const showBars = useLookSettings().regionBars;
  const overlay = useWorldUi((s) => s.overlay);
  const regions = useSelector(selectRegions);
  const info = overlayModeInfo(overlay);
  const scale = info ? computeOverlayScale(overlay, regions.map((r) => [r.id, r] as const)) : null;
  const choose = (mode: OverlayMode): void => setWorldUi({ overlay: overlay === mode ? "none" : mode });

  return (
    <div className={styles.overlayBox} data-testid="overlay-switcher" data-hud-occluder="">
      <div className={styles.chips} role="group" aria-label="Map data overlay">
        <button type="button" className={styles.chip} aria-pressed={overlay === "none"} onClick={() => setWorldUi({ overlay: "none" })}>
          Map
        </button>
        {OVERLAY_MODES.map((mode) => (
          <button key={mode.id} type="button" className={styles.chip} aria-pressed={overlay === mode.id} onClick={() => choose(mode.id)}>
            {mode.short}
          </button>
        ))}
        <button
          type="button"
          className={`${styles.chip} ${styles.barsChip}`}
          aria-pressed={showBars}
          aria-label="Region metric bars"
          title="Show a bar for each metric under every region's name"
          data-testid="region-bars-toggle"
          onClick={() => getLookSettings().set({ regionBars: !showBars })}
        >
          Bars
        </button>
      </div>
      {showBars && <RegionBarsLegend />}
      {info && scale && (
        <div className={styles.legend} data-testid="overlay-legend" role="group" aria-label={`${info.label} legend`}>
          <strong className={styles.legendTitle}>{info.label}</strong>
          <div className={styles.ramp} aria-hidden="true">
            {OVERLAY_RAMP.map((swatch) => (
              <span key={swatch} style={{ background: PALETTE[swatch] }} />
            ))}
          </div>
          <div className={styles.legendRange}>
            <span data-testid="legend-good">{info.format(info.higherIsWorse ? scale.min : scale.max)}</span>
            <span className={styles.legendHint}>{info.higherIsWorse ? "cheaper → pricier" : "scarce ← plentiful"}</span>
            <span data-testid="legend-bad">{info.format(info.higherIsWorse ? scale.max : scale.min)}</span>
          </div>
          <span className={styles.legendNote}>Taller platforms = {info.higherIsWorse ? "higher" : "lower"} (worse) values.</span>
        </div>
      )}
    </div>
  );
}

const LEGEND_RAMP = `linear-gradient(90deg, ${badnessColor(0)}, ${badnessColor(0.5)}, ${badnessColor(1)})`;

/** What the metric bars under the region names mean: length, colour and the two-letter tags. */
function RegionBarsLegend() {
  return (
    <div className={`${styles.legend} ${styles.barsLegend}`} data-testid="bars-legend" role="group" aria-label="Region metric bars legend">
      <div className={styles.barsLegendRow}>
        <span className={styles.barsRamp} style={{ background: LEGEND_RAMP }} aria-hidden="true" />
        <span>
          <strong>Longer</strong> = higher · <strong>green</strong> = better · <strong>red</strong> = worse
        </span>
      </div>
      <span className={styles.legendNote} data-testid="bars-legend-key">
        {OVERLAY_MODES.map((mode) => `${METRIC_GLYPHS[mode.id]} ${METRIC_KEY_NAMES[mode.id]}`).join(" · ")}
      </span>
    </div>
  );
}
