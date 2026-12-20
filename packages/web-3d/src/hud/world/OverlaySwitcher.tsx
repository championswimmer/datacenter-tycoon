import { selectRegions } from "@datacenter-tycoon/web/store/selectors";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { PALETTE } from "../../render/paletteData.js";
import { computeOverlayScale, OVERLAY_MODES, OVERLAY_RAMP, overlayModeInfo, type OverlayMode } from "../../scenes/world/overlayModes.js";
import { setWorldUi, useWorldUi } from "../../scenes/world/worldUiStore.js";
import styles from "./WorldHud.module.css";

/** Cities: Skylines-style data overlay switcher with a legend (#126). Values come from the store's region selectors. */
export function OverlaySwitcher() {
  const overlay = useWorldUi((s) => s.overlay);
  const regions = useSelector(selectRegions);
  const info = overlayModeInfo(overlay);
  const scale = info ? computeOverlayScale(overlay, regions.map((r) => [r.id, r] as const)) : null;
  const choose = (mode: OverlayMode): void => setWorldUi({ overlay: overlay === mode ? "none" : mode });

  return (
    <div className={styles.overlayBox} data-testid="overlay-switcher">
      <div className={styles.chips} role="group" aria-label="Map data overlay">
        <button type="button" className={styles.chip} aria-pressed={overlay === "none"} onClick={() => setWorldUi({ overlay: "none" })}>
          Map
        </button>
        {OVERLAY_MODES.map((mode) => (
          <button key={mode.id} type="button" className={styles.chip} aria-pressed={overlay === mode.id} onClick={() => choose(mode.id)}>
            {mode.short}
          </button>
        ))}
      </div>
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
