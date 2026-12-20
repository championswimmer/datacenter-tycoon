import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { useSelector, useGameDispatch } from "../../store/storeContext.js";
import {
  selectActiveContracts,
  selectAudioSettings,
  selectCash,
  selectCumulativeRevenue,
  selectDifficulty,
  selectMarket,
  selectMonthlyPnl,
  selectPlayerName,
  selectReliabilitySummary,
  selectReliabilityMarketEffectSummary,
  selectSubtick,
  selectTick,
} from "../../store/selectors.js";
import { LedSegment } from "../../theme/primitives/index.js";
import { navigate } from "../../router/hashRouter.js";
import type { Speed } from "../../store/tickDriver.js";
import { isDesktopRuntime } from "../../platform/desktop.js";
import { ResetGameModal } from "./ResetGameModal.js";
import { AudioSettingsModal } from "../settings/AudioSettingsModal.js";
import { tickToGameDate, formatGameDate } from "../../store/gameTime.js";
import { useTickFraction } from "../../store/tickFractionStore.js";
import styles from "./TopBar.module.css";

function formatMoney(n: number, showSign = false): string {
  const sign = showSign ? (n >= 0 ? "+" : "") : "";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${sign}$${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(n / 1_000).toFixed(1)}K`;
  return `${sign}$${n.toLocaleString()}`;
}

interface TopBarProps {
  speed: Speed;
  onSpeedChange: Dispatch<SetStateAction<Speed>>;
  onOpenTutorial?: () => void;
  /** Small pill link to the other client (2D ⇄ 3D share one origin and one save store). Omitted: no link (the 3D client has its own). */
  alternateClient?: { label: string; href: string; title: string; testId?: string };
}

const SPEED_LABELS: Record<Speed, string> = { 0: "⏸", 1: "▶", 2: "▶▶", 3: "▶▶▶" };

export function TopBar({ speed, onSpeedChange, onOpenTutorial, alternateClient }: TopBarProps) {
  const fraction = useTickFraction();
  const dispatch = useGameDispatch();
  const playerName = useSelector(selectPlayerName);
  const difficulty = useSelector(selectDifficulty);
  const cash = useSelector(selectCash);
  const cumulativeRevenue = useSelector(selectCumulativeRevenue);
  const tick = useSelector(selectTick);
  const subtick = useSelector(selectSubtick);
  const pnl = useSelector(selectMonthlyPnl);
  const activeContracts = useSelector(selectActiveContracts);
  const market = useSelector(selectMarket);
  const audioSettings = useSelector(selectAudioSettings);
  const reliability = useSelector(selectReliabilitySummary);
  const reliabilityFx = useSelector(selectReliabilityMarketEffectSummary);

  const gameDate = tickToGameDate(tick, subtick, fraction);
  const isDesktop = isDesktopRuntime();
  const breachedCount = activeContracts.filter((contract) => contract.lifecycleState === "breached").length;
  const expiringOffers = market.filter((contract) => contract.expiresAtTick - tick <= 1).length;
  const contractsEndingSoon = activeContracts.filter(
    (contract) => contract.startedAtTick !== undefined && contract.startedAtTick + contract.termMonths - tick <= 1,
  ).length;
  const cashLow = cash < 100_000;

  const [showResetModal, setShowResetModal] = useState(false);
  const [showAudioModal, setShowAudioModal] = useState(false);
  const openContracts = () => navigate({ view: "contracts" });
  const reliabilityBandLabel = reliability.band.toUpperCase();
  const reliabilityTrendLabel = reliability.lastDelta > 0
    ? `▲ +${reliability.lastDelta}`
    : reliability.lastDelta < 0
      ? `▼ ${reliability.lastDelta}`
      : "— steady";

  const banner = breachedCount > 0
    ? { tone: "danger", label: `⚠ ${breachedCount} contract breach${breachedCount > 1 ? "es" : ""}` }
    : contractsEndingSoon > 0
      ? { tone: "warn", label: `${contractsEndingSoon} contract${contractsEndingSoon > 1 ? "s" : ""} ending soon — expiring within 1 month` }
      : expiringOffers > 0
        ? { tone: "info", label: `${expiringOffers} market offer${expiringOffers > 1 ? "s" : ""} expiring within 1 month` }
        : null;

  return (
    <div className={styles.container}>
      <header className={styles.bar}>
        <div className={styles.left}>
          <span className={styles.logo}>DCT</span>
          <span className={styles.company}>{playerName}</span>
          <span className={styles.difficultyBadge}>{difficulty.toUpperCase()}</span>
          {isDesktop && <span className={styles.desktopBadge}>DESKTOP</span>}
        </div>

        <div className={styles.center}>
          <div className={styles.hudBlock}>
            <span className={styles.hudLabel}>CASH</span>
            <span className={[styles.hudValue, cashLow ? styles.cashLow : styles.cashOk].join(" ")}>
              {formatMoney(cash)}
            </span>
          </div>

          <div className={styles.hudBlock}>
            <span className={styles.hudLabel}>TOTAL REV</span>
            <span className={[styles.hudValue, styles.revenue].join(" ")}>
              {formatMoney(cumulativeRevenue)}
            </span>
          </div>

          <div className={styles.divider} />

          <div className={styles.hudBlock}>
            <span className={styles.hudLabel}>REV/mo</span>
            <span className={[styles.hudValue, styles.revenue].join(" ")}>
              {formatMoney(pnl.revenue, true)}
            </span>
          </div>

          <div className={styles.hudBlock}>
            <span className={styles.hudLabel}>OPEX/mo</span>
            <span className={[styles.hudValue, styles.opex].join(" ")}>
              -{formatMoney(pnl.opex)}
            </span>
          </div>

          <div className={styles.hudBlock}>
            <span className={styles.hudLabel}>NET/mo</span>
            <span className={[
              styles.hudValue,
              pnl.net >= 0 ? styles.netPositive : styles.netNegative,
            ].join(" ")}>
              {formatMoney(pnl.net, true)}
            </span>
          </div>

          <div className={styles.divider} />

          <div className={styles.hudBlock} title={reliabilityFx.summary}>
            <span className={styles.hudLabel}>RELIABILITY</span>
            <span className={[
              styles.hudValue,
              (reliability.band === "platinum" || reliability.band === "diamond")
                ? styles.reliabilityTrusted
                : (reliability.band === "silver" || reliability.band === "bronze")
                  ? styles.reliabilityAtRisk
                  : styles.reliabilityBaseline,
            ].join(" ")}>{reliability.score} · {reliabilityBandLabel}</span>
            <span className={styles.hudMeta}>{reliabilityTrendLabel} · {reliabilityFx.offerCount} offers</span>
          </div>

          <div className={styles.divider} />

          <div className={styles.hudBlock}>
            <span className={styles.hudLabel}>DATE</span>
            <span className={styles.hudValue}>{formatGameDate(gameDate)}</span>
          </div>
        </div>

        <div className={styles.right}>
          {alternateClient && (
            <a
              className={styles.clientLink}
              href={alternateClient.href}
              title={alternateClient.title}
              aria-label={alternateClient.title}
              data-testid={alternateClient.testId ?? "alternate-client-link"}
            >
              {alternateClient.label}
            </a>
          )}

          <button
            className={styles.helpBtn}
            onClick={() => setShowAudioModal(true)}
            title="Audio Settings"
            aria-label="Audio Settings"
          >
            {audioSettings.master ? "🔊" : "🔇"}
          </button>

          <button
            className={styles.helpBtn}
            onClick={() => setShowResetModal(true)}
            title="Reset Game"
            aria-label="Reset Game"
          >
            ⟲
          </button>

          {onOpenTutorial && (
            <button
              className={styles.helpBtn}
              onClick={onOpenTutorial}
              title="How to Play"
              aria-label="How to Play"
            >
              ?
            </button>
          )}

          <LedSegment color={speed === 0 ? "amber" : "lime"} blink={speed > 0} size={8} />

          <div className={styles.speeds}>
            {([0, 1, 2, 3] as Speed[]).map((entry) => (
              <button
                key={entry}
                className={[styles.speedBtn, speed === entry ? styles.speedActive : ""].join(" ")}
                onClick={() => onSpeedChange(entry)}
                title={entry === 0 ? "Pause" : `${entry}× speed`}
                aria-pressed={speed === entry}
              >
                {SPEED_LABELS[entry]}
              </button>
            ))}
          </div>
        </div>
      </header>

      {banner && (
        <button
          key={`${banner.tone}:${banner.label}`}
          type="button"
          className={[
            styles.alertBadge,
            banner.tone === "danger" ? styles.alertDanger : banner.tone === "warn" ? styles.alertWarn : styles.alertInfo,
          ].join(" ")}
          title="Open contracts"
          onClick={openContracts}
        >
          {banner.label}
        </button>
      )}

      {showResetModal && <ResetGameModal onClose={() => setShowResetModal(false)} />}
      {showAudioModal && <AudioSettingsModal onClose={() => setShowAudioModal(false)} />}
    </div>
  );
}
