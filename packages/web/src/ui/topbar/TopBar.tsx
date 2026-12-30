import { Suspense, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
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
import { lazyWithPreload, useIdlePrefetch } from "../lazy.js";
import { tickToGameDate, formatGameDate } from "../../store/gameTime.js";
import { useTickFraction } from "../../store/tickFractionStore.js";
import { formatMoney } from "../../store/formatMoney.js";
import styles from "./TopBar.module.css";

interface TopBarProps {
  speed: Speed;
  onSpeedChange: Dispatch<SetStateAction<Speed>>;
  onOpenTutorial?: () => void;
  /** Small pill link to the other client (2D ⇄ 3D share one origin and one save store). Omitted: no link (the 3D client has its own). */
  alternateClient?: {
    label: string;
    href: string;
    title: string;
    testId?: string;
    onSelect?: () => void | Promise<void>;
  };
  /**
   * Phone layout of the 3D client: two short rows (cash, net/mo, date, then the speed controls) with the secondary stats
   * (company, total revenue, revenue / opex per month, reliability) behind a "more" toggle that opens a dropdown over the
   * scene, so the bar stays ≤ ~110 px tall. Off (default): the layout both clients always had.
   */
  compact?: boolean;
  /** Pulse the 1× play button (the first-rack nudge: a new game starts paused). Only while paused. */
  highlightPlay?: boolean;
  /** Rendered last inside the bar's container, i.e. anchored under the bar (the first-rack `StartTimelineNudge`). */
  underBar?: ReactNode;
  /** Preserves the active 2D datacenter when opening the global contracts page. */
  currentDatacenterId?: string;
}

// Rarely opened dialogs: their own chunks, prefetched while idle (#48).
const ResetGameModal = lazyWithPreload(() => import("./ResetGameModal.js").then((m) => ({ default: m.ResetGameModal })));
const AudioSettingsModal = lazyWithPreload(() => import("../settings/AudioSettingsModal.js").then((m) => ({ default: m.AudioSettingsModal })));
const TOPBAR_IDLE_PREFETCH = [AudioSettingsModal.preload, ResetGameModal.preload];

const SPEED_LABELS: Record<Speed, string> = { 0: "⏸", 1: "▶", 2: "▶▶", 3: "▶▶▶" };

export function TopBar({ speed, onSpeedChange, onOpenTutorial, alternateClient, compact = false, highlightPlay = false, underBar, currentDatacenterId }: TopBarProps) {
  const fraction = useTickFraction();
  useIdlePrefetch(TOPBAR_IDLE_PREFETCH);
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
  const [statsOpen, setStatsOpen] = useState(false);
  const openContracts = () => navigate({ view: "contracts", currentDatacenterId });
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

  const cashBlock = (
    <div className={styles.hudBlock}>
      <span className={styles.hudLabel}>CASH</span>
      <span className={[styles.hudValue, cashLow ? styles.cashLow : styles.cashOk].join(" ")}>{formatMoney(cash)}</span>
    </div>
  );
  const totalRevBlock = (
    <div className={styles.hudBlock}>
      <span className={styles.hudLabel}>TOTAL REV</span>
      <span className={[styles.hudValue, styles.revenue].join(" ")}>{formatMoney(cumulativeRevenue)}</span>
    </div>
  );
  const revBlock = (
    <div className={styles.hudBlock}>
      <span className={styles.hudLabel}>REV/mo</span>
      <span className={[styles.hudValue, styles.revenue].join(" ")}>{formatMoney(pnl.revenue, { showSign: true })}</span>
    </div>
  );
  const opexBlock = (
    <div className={styles.hudBlock}>
      <span className={styles.hudLabel}>OPEX/mo</span>
      <span className={[styles.hudValue, styles.opex].join(" ")}>-{formatMoney(pnl.opex)}</span>
    </div>
  );
  const netBlock = (
    <div className={styles.hudBlock}>
      <span className={styles.hudLabel}>NET/mo</span>
      <span className={[styles.hudValue, pnl.net >= 0 ? styles.netPositive : styles.netNegative].join(" ")}>
        {formatMoney(pnl.net, { showSign: true })}
      </span>
    </div>
  );
  const reliabilityBlock = (
    <div className={styles.hudBlock} title={reliabilityFx.summary}>
      <span className={styles.hudLabel}>RELIABILITY</span>
      <span
        className={[
          styles.hudValue,
          reliability.band === "platinum" || reliability.band === "diamond"
            ? styles.reliabilityTrusted
            : reliability.band === "silver" || reliability.band === "bronze"
              ? styles.reliabilityAtRisk
              : styles.reliabilityBaseline,
        ].join(" ")}
      >
        {reliability.score} · {reliabilityBandLabel}
      </span>
      <span className={styles.hudMeta}>
        {reliabilityTrendLabel} · {reliabilityFx.offerCount} offers
      </span>
    </div>
  );
  const dateBlock = (
    <div className={styles.hudBlock}>
      <span className={styles.hudLabel}>DATE</span>
      <span className={styles.hudValue}>{formatGameDate(gameDate)}</span>
    </div>
  );
  const controls = (
    <>
      {alternateClient && (
        <a
          className={styles.clientLink}
          href={alternateClient.href}
          title={alternateClient.title}
          aria-label={alternateClient.title}
          data-testid={alternateClient.testId ?? "alternate-client-link"}
          onClick={(event) => {
            if (
              !alternateClient.onSelect
              || event.button !== 0
              || event.metaKey
              || event.ctrlKey
              || event.shiftKey
              || event.altKey
            ) {
              return;
            }
            event.preventDefault();
            void alternateClient.onSelect();
          }}
        >
          {alternateClient.label}
        </a>
      )}

      <button className={styles.helpBtn} onClick={() => setShowAudioModal(true)} title="Audio Settings" aria-label="Audio Settings">
        {audioSettings.master ? "🔊" : "🔇"}
      </button>

      <button className={styles.helpBtn} onClick={() => setShowResetModal(true)} title="Reset Game" aria-label="Reset Game">
        ⟲
      </button>

      {onOpenTutorial && (
        <button className={styles.helpBtn} onClick={onOpenTutorial} title="How to Play" aria-label="How to Play">
          ?
        </button>
      )}

      <LedSegment color={speed === 0 ? "amber" : "lime"} blink={speed > 0} size={8} />

      <div className={styles.speeds}>
        {([0, 1, 2, 3] as Speed[]).map((entry) => (
          <button
            key={entry}
            className={[
              styles.speedBtn,
              speed === entry ? styles.speedActive : "",
              highlightPlay && speed === 0 && entry === 1 ? styles.speedPulse : "",
            ].join(" ")}
            data-highlight={highlightPlay && speed === 0 && entry === 1 ? "true" : undefined}
            onClick={() => onSpeedChange(entry)}
            title={entry === 0 ? "Pause" : `${entry}× speed`}
            aria-pressed={speed === entry}
          >
            {SPEED_LABELS[entry]}
          </button>
        ))}
      </div>
    </>
  );
  const alertStrip = banner && (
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
  );
  const modals = (
    <>
      <Suspense fallback={null}>
        {showResetModal && <ResetGameModal onClose={() => setShowResetModal(false)} />}
        {showAudioModal && <AudioSettingsModal onClose={() => setShowAudioModal(false)} />}
      </Suspense>
    </>
  );

  if (compact) {
    return (
      <div className={[styles.container, styles.compact].join(" ")} data-testid="topbar-compact">
        <header className={styles.bar}>
          <div className={styles.compactRow}>
            <span className={styles.logo}>DCT</span>
            {cashBlock}
            {netBlock}
            {dateBlock}
            <button
              type="button"
              className={styles.statsToggle}
              aria-expanded={statsOpen}
              aria-controls="topbar-more-stats"
              aria-label={statsOpen ? "Hide more stats" : "Show more stats"}
              title={statsOpen ? "Hide more stats" : "More stats"}
              onClick={() => setStatsOpen((open) => !open)}
            >
              <span aria-hidden="true">{statsOpen ? "▴" : "▾"}</span>
            </button>
          </div>
          <div className={[styles.compactRow, styles.compactControls].join(" ")}>{controls}</div>
        </header>

        {statsOpen && (
          <div className={styles.moreStats} id="topbar-more-stats" role="group" aria-label="More stats">
            <div className={styles.moreIdentity}>
              <span className={styles.company}>{playerName}</span>
              <span className={styles.difficultyBadge}>{difficulty.toUpperCase()}</span>
            </div>
            <div className={styles.moreGrid}>
              {totalRevBlock}
              {revBlock}
              {opexBlock}
              {reliabilityBlock}
            </div>
          </div>
        )}

        {alertStrip}
        {underBar}
        {modals}
      </div>
    );
  }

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
          {cashBlock}
          {totalRevBlock}

          <div className={styles.divider} />

          {revBlock}
          {opexBlock}
          {netBlock}

          <div className={styles.divider} />

          {reliabilityBlock}

          <div className={styles.divider} />

          {dateBlock}
        </div>

        <div className={styles.right}>{controls}</div>
      </header>

      {alertStrip}
      {underBar}
      {modals}
    </div>
  );
}
