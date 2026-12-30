import { useEffect, useId, useRef, useState } from "react";
import { view2dUrl } from "@datacenter-tycoon/web/platform/clientLinks";
import type { Projection } from "../../engine/types.js";
import {
  effectiveTier,
  getLookSettings,
  useLookSettings,
  type LookSettings,
} from "../../look/lookSettings.js";
import { QUALITY_TIERS, type QualityPreference, type QualityTier } from "../../look/quality.js";
import { usePrefersReducedMotion } from "../../look/useQuality.js";
import styles from "./SettingsMenu.module.css";

const QUALITY_LABELS: Record<QualityPreference, string> = {
  auto: "Auto",
  low: "Low",
  medium: "Medium",
  high: "High",
};

const QUALITY_HINTS: Record<QualityTier, string> = {
  low: "Fastest: no post-processing, small shadows, no traffic or steam.",
  medium: "Ambient occlusion, glow and sharper shadows.",
  high: "Everything on, including the miniature tilt-shift blur.",
};

export interface SettingsPanelProps {
  settings: LookSettings;
  projection: Projection;
  reducedMotion: boolean;
  onQuality: (quality: QualityPreference) => void;
  onDayNight: (enabled: boolean) => void;
  onProjection: (projection: Projection) => void;
  /** The region view and the datacenter hall are always orthographic: there is no projection choice to show. */
  projectionLocked?: boolean;
}

/** The settings form itself (pure props → UI, so it can be tested without the global store). */
export function SettingsPanel({ settings, projection, reducedMotion, onQuality, onDayNight, onProjection, projectionLocked = false }: SettingsPanelProps) {
  const qualityName = useId();
  const tier = effectiveTier(settings);
  return (
    <div className={styles.form}>
      <fieldset className={styles.group}>
        <legend className={styles.legend}>Graphics quality</legend>
        <div className={styles.segmented} role="radiogroup" aria-label="Graphics quality">
          {(["auto", ...QUALITY_TIERS] as QualityPreference[]).map((option) => (
            <label key={option} className={styles.segment} data-checked={settings.quality === option}>
              <input
                type="radio"
                name={qualityName}
                className={styles.radio}
                value={option}
                checked={settings.quality === option}
                onChange={() => onQuality(option)}
              />
              {QUALITY_LABELS[option]}
            </label>
          ))}
        </div>
        <p className={styles.hint} data-testid="quality-hint">
          {settings.quality === "auto" ? `Auto is on ${QUALITY_LABELS[tier]}. ` : ""}
          {QUALITY_HINTS[tier]}
        </p>
      </fieldset>

      {!projectionLocked && (
        <fieldset className={styles.group}>
          <legend className={styles.legend}>Camera</legend>
          <div className={styles.segmented} role="radiogroup" aria-label="Camera projection">
            {(["perspective", "orthographic"] as const).map((option) => (
              <label key={option} className={styles.segment} data-checked={projection === option}>
                <input
                  type="radio"
                  name="projection"
                  className={styles.radio}
                  value={option}
                  checked={projection === option}
                  onChange={() => onProjection(option)}
                />
                {option === "perspective" ? "Perspective" : "Orthographic"}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <label className={styles.toggleRow}>
        <input
          type="checkbox"
          className={styles.check}
          checked={settings.dayNight}
          onChange={(event) => onDayNight(event.target.checked)}
        />
        <span>
          Day and night cycle
          <span className={styles.hint}>
            {reducedMotion
              ? " Your system asks for reduced motion, so the sun stays put."
              : " In the region view the sun follows the game calendar and lights come on at night. The world map stays in daylight; datacenter halls have indoor lighting."}
          </span>
        </span>
      </label>
    </div>
  );
}

/** The two "leave this screen" actions, at the top of the panel so a short viewport can never scroll them out of sight. */
function SettingsActions({
  onOpenCredits,
  onSwitchTo2d,
}: {
  onOpenCredits?: (() => void) | undefined;
  onSwitchTo2d?: (() => void | Promise<void>) | undefined;
}) {
  const switchTo2d = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (
      !onSwitchTo2d
      || event.button !== 0
      || event.metaKey
      || event.ctrlKey
      || event.shiftKey
      || event.altKey
    ) {
      return;
    }
    event.preventDefault();
    void onSwitchTo2d();
  };
  return (
    <div className={styles.actions}>
      <a className={styles.switch2d} href={view2dUrl()} data-testid="view-2d-link" onClick={switchTo2d}>
        Switch to 2D <span aria-hidden="true">→</span>
      </a>
      {onOpenCredits && (
        <button type="button" className={styles.creditsButton} onClick={onOpenCredits} data-testid="open-credits">
          Credits
        </button>
      )}
      <p className={`${styles.hint} ${styles.actionsHint}`}>Your saves and player profile open in the 2D client too.</p>
    </div>
  );
}

export interface SettingsMenuProps {
  projection: Projection;
  onProjectionChange: (projection: Projection) => void;
  /** The current scene is the region view or the datacenter hall (always orthographic): the projection setting is hidden. */
  projectionLocked?: boolean;
  /** Opens the credits panel (the HUD owns panels). Omitted: no Credits button. */
  onOpenCredits?: () => void;
  onSwitchTo2d?: () => void | Promise<void>;
}

/**
 * Gear button + disclosure panel (not a modal: camera keys keep working while it is open). Wires the persisted look
 * settings store (quality tier, day/night) and the projection choice.
 */
export function SettingsMenu({ projection, onProjectionChange, projectionLocked = false, onOpenCredits, onSwitchTo2d }: SettingsMenuProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const settings = useLookSettings();
  const reducedMotion = usePrefersReducedMotion();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const switchTo2d = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (
      !onSwitchTo2d
      || event.button !== 0
      || event.metaKey
      || event.ctrlKey
      || event.shiftKey
      || event.altKey
    ) {
      return;
    }
    event.preventDefault();
    void onSwitchTo2d();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      // An Escape the build bar used to stop building is not also for this panel.
      if (event.key === "Escape" && !event.defaultPrevented) {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className={styles.root}>
      <div className={styles.row}>
        <button
          ref={toggleRef}
          type="button"
          className={styles.gear}
          aria-label="Display settings"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
        >
          <span aria-hidden="true">⚙</span>
        </button>
        {/* Always visible, also with the panel closed: the way to the 2D client is one tap away from any scene. */}
        <a
          className={styles.chip2d}
          href={view2dUrl()}
          aria-label="Switch to 2D"
          title="Switch to 2D (same game)"
          data-testid="hud-view-2d-link"
          onClick={switchTo2d}
        >
          2D
        </a>
      </div>
      {open && (
        <section id={panelId} className={styles.panel} aria-labelledby={`${panelId}-title`} data-testid="settings-panel">
          <h3 id={`${panelId}-title`} className={styles.title}>
            Display
          </h3>
          <SettingsActions
            onOpenCredits={onOpenCredits ? () => { setOpen(false); onOpenCredits(); } : undefined}
            onSwitchTo2d={onSwitchTo2d}
          />
          <SettingsPanel
            settings={settings}
            projection={projection}
            reducedMotion={reducedMotion}
            onQuality={(quality) => getLookSettings().set({ quality })}
            onDayNight={(dayNight) => getLookSettings().set({ dayNight })}
            onProjection={onProjectionChange}
            projectionLocked={projectionLocked}
          />
        </section>
      )}
    </div>
  );
}
