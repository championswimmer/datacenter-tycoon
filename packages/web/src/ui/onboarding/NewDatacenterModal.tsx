import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { DATACENTER_CATALOG, availableRegionLots, canBuildInRegion, regionBuildBlockReason } from "@datacenter-tycoon/game-logic";
import type { DatacenterSpec, RegionId } from "@datacenter-tycoon/game-logic";
import { useSelector, useGameDispatch } from "../../store/storeContext.js";
import { selectCash, selectAllDatacenters, selectRegionById } from "../../store/selectors.js";
import { nextDcId } from "../../store/ids.js";
import { navigateToDc } from "../../router/hashRouter.js";
import { InsufficientFunds } from "./InsufficientFunds.js";
import { useDialogFocus } from "../dialogFocus.js";
import { lotLabel } from "../map/lotLabels.js";
import styles from "./NewDatacenterModal.module.css";
import { formatMoney } from "../../store/formatMoney.js";

interface NewDatacenterModalProps {
  onClose: () => void;
  regionId: RegionId;
  /** Preselected lot (e.g. the free lot the player tapped on a site plan). Falls back to the default lot when it is not free. */
  lotId?: string;
}

// ── Catalog helpers ────────────────────────────────────────────────────────────

/** Sorted cheapest → most expensive so cards read naturally. */
const CATALOG_ENTRIES: DatacenterSpec[] = Object.values(DATACENTER_CATALOG).sort(
  (a, b) => a.capexCost - b.capexCost,
);

function tierLabel(spec: DatacenterSpec): string {
  if (spec.capexCost < 500_000)   return "STARTER";
  if (spec.capexCost < 5_000_000) return "PROFESSIONAL";
  return "ENTERPRISE";
}

function formatBtu(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M BTU/hr`;
  if (n >= 1_000)     return `${(n / 1_000).toFixed(0)}K BTU/hr`;
  return `${n} BTU/hr`;
}

// ── Modal ──────────────────────────────────────────────────────────────────────

export function NewDatacenterModal({ onClose, regionId, lotId }: NewDatacenterModalProps) {
  const cash = useSelector(selectCash);
  const dispatch = useGameDispatch();
  const datacenters = useSelector(selectAllDatacenters);
  const region = useSelector((s) => selectRegionById(s, regionId));
  const map = useSelector((s) => s.map);

  // Free lots in auto-pick order (game-logic query): [0] is the lot `BuildDatacenter` picks when no lotId is sent.
  const freeLots = useMemo(
    () => availableRegionLots({ map, datacenters }, regionId),
    [map, datacenters, regionId],
  );
  const [chosenLotId, setChosenLotId] = useState<string | undefined>(lotId);
  const selectedLot = freeLots.find((lot) => lot.id === chosenLotId) ?? freeLots[0];

  // Filter catalog by regional availability
  const availableSpecs = useMemo(() => {
    if (!region) return CATALOG_ENTRIES;
    return CATALOG_ENTRIES.filter((spec) => canBuildInRegion(region, spec, datacenters));
  }, [region, datacenters]);

  // Default to first affordable available spec, else first available spec.
  const defaultSpec =
    availableSpecs.find((s) => cash >= s.capexCost) ?? availableSpecs[0] ?? CATALOG_ENTRIES[0]!;
  const [selectedId, setSelectedId] = useState<string>(defaultSpec.id);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(closeButtonRef);

  const selectedSpec = CATALOG_ENTRIES.find((s) => s.id === selectedId)!;
  const canAfford = cash >= selectedSpec.capexCost;
  const blockReason = region ? regionBuildBlockReason(region, selectedSpec, datacenters) : null;
  const canBuild = blockReason === null;
  const regionHasNoFreeLots = freeLots.length === 0 && !!region;

  // ESC closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleBuild = useCallback(() => {
    if (!canAfford || !canBuild) return;
    const dcId = nextDcId();
    dispatch({
      type: "BuildDatacenter",
      specId: selectedSpec.id,
      dcId,
      regionId,
      // Omit the key entirely when there is no lot to send (the reducer then auto-picks / reports region_full).
      ...(selectedLot ? { lotId: selectedLot.id } : {}),
    });
    navigateToDc(dcId);
    onClose();
  }, [canAfford, canBuild, dispatch, selectedSpec.id, regionId, selectedLot, onClose]);

  return (
    /* Backdrop */
    <div
      className={styles.backdrop}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      role="presentation"
    >
      {/* Panel */}
      <div
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-dc-title"
      >
        {/* ── Header ── */}
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <h2 id="new-dc-title" className={styles.title}>BUILD DATACENTER</h2>
            <span className={styles.budget}>
              Budget: <strong className={styles.budgetAmt}>{formatMoney(cash)}</strong>
            </span>
            {region && (
              <span className={styles.regionTag}>
                {region.name}
              </span>
            )}
          </div>
          <button
            ref={closeButtonRef}
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Close modal"
          >✕</button>
        </div>

        {/* ── Lot picker ── */}
        <div className={styles.lotRow}>
          <label className={styles.lotLabel} htmlFor="new-dc-lot">LOT</label>
          {regionHasNoFreeLots ? (
            <span className={styles.regionFull}>—</span>
          ) : (
            <select
              id="new-dc-lot"
              className={styles.lotSelect}
              value={selectedLot?.id ?? ""}
              onChange={(event) => setChosenLotId(event.target.value)}
              aria-describedby="new-dc-lot-hint"
            >
              {freeLots.map((lot, index) => (
                <option key={lot.id} value={lot.id}>
                  {lotLabel(lot)} · col {lot.col + 1}, row {lot.row + 1}{index === 0 ? " (nearest power)" : ""}
                </option>
              ))}
            </select>
          )}
          <span id="new-dc-lot-hint" className={styles.lotHint}>
            {regionHasNoFreeLots ? "Every buildable lot in this region is taken." : `${freeLots.length} free ${freeLots.length === 1 ? "lot" : "lots"} in this region`}
          </span>
        </div>

        {/* ── Catalog cards ── */}
        <div className={styles.catalog}>
          {CATALOG_ENTRIES.map(spec => {
            const isAvailable = !region || canBuildInRegion(region, spec, datacenters);
            return (
              <DcCard
                key={spec.id}
                spec={spec}
                cash={cash}
                selected={spec.id === selectedId}
                onSelect={() => setSelectedId(spec.id)}
                disabled={!isAvailable}
              />
            );
          })}
        </div>

        {/* ── Footer ── */}
        <div className={styles.footer}>
          {!canAfford && (
            <InsufficientFunds
              shortfall={selectedSpec.capexCost - cash}
              size="md"
            />
          )}
          {blockReason === "no_free_lots" ? (
            <span className={styles.regionFull} role="status">Region full — no free lots</span>
          ) : (
            !canBuild && canAfford && (
              <span className={styles.regionFull}>Region at capacity — cannot build this size</span>
            )
          )}
          <div className={styles.footerBtns}>
            <button className={styles.cancelBtn} onClick={onClose}>
              CANCEL
            </button>
            <button
              className={styles.buildBtn}
              onClick={handleBuild}
              disabled={!canAfford || !canBuild}
              title={!canAfford ? `Need ${formatMoney(selectedSpec.capexCost - cash)} more` : blockReason === "no_free_lots" ? "Region full — no free lots" : !canBuild ? "Region capacity exceeded" : undefined}
            >
              BUILD — {formatMoney(selectedSpec.capexCost)}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── DC Card ────────────────────────────────────────────────────────────────────

interface DcCardProps {
  spec:     DatacenterSpec;
  cash:     number;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
}

const DC_ICONS: Record<string, string> = {
  garage:     "🏠",
  warehouse:  "🏭",
  hyperscale: "🌐",
};

function DcCard({ spec, cash, selected, onSelect, disabled = false }: DcCardProps) {
  const affordable = cash >= spec.capexCost;
  const shortfall  = spec.capexCost - cash;
  const totalSlots = spec.rows * spec.positionsPerRow;

  return (
    <button
      className={[
        styles.card,
        selected    ? styles.cardSelected    : "",
        !affordable ? styles.cardUnaffordable : "",
        disabled    ? styles.cardDisabled    : "",
      ].filter(Boolean).join(" ")}
      onClick={onSelect}
      aria-pressed={selected}
      aria-disabled={!affordable || disabled}
      disabled={disabled}
    >
      {/* ── Card header ── */}
      <div className={styles.cardHeader}>
        <span className={styles.cardIcon}>{DC_ICONS[spec.id] ?? "🖥"}</span>
        <div className={styles.cardTitles}>
          <span className={styles.cardName}>{spec.name}</span>
          <span className={[
            styles.tierBadge,
            styles[`tier-${tierLabel(spec).toLowerCase()}`],
          ].join(" ")}>
            {tierLabel(spec)}
          </span>
        </div>
      </div>

      {/* ── Spec grid ── */}
      <dl className={styles.specs}>
        <SpecRow label="GRID"      value={`${spec.rows} × ${spec.positionsPerRow}  (${totalSlots} slots)`} />
        <SpecRow label="POWER"     value={`${spec.powerCapacityKw.toLocaleString()} kW`} />
        <SpecRow label="COOLING"   value={formatBtu(spec.coolingCapacityBtuPerHr)}
                                   badge={spec.coolingType.toUpperCase()} badgeKind={spec.coolingType} />
        <SpecRow label="BANDWIDTH" value={`${spec.bandwidthGbps.toLocaleString()} Gbps`} />
        <SpecRow label="STAFF"     value={`${spec.staffCount.toLocaleString()} employees`} dim />
      </dl>

      {/* ── Price + affordability ── */}
      <div className={styles.cardFooter}>
        <span className={[styles.capex, affordable ? styles.capexOk : styles.capexNo].join(" ")}>
          {formatMoney(spec.capexCost)}
        </span>
        {!affordable && <InsufficientFunds shortfall={shortfall} />}
        {affordable  && <span className={styles.affordBadge}>✓ AFFORDABLE</span>}
      </div>
    </button>
  );
}

function SpecRow({
  label, value, dim, badge, badgeKind,
}: {
  label: string;
  value: string;
  dim?: boolean;
  badge?: string;
  badgeKind?: string;
}) {
  return (
    <>
      <dt className={styles.specKey}>{label}</dt>
      <dd className={[styles.specVal, dim ? styles.specDim : ""].join(" ")}>
        {value}
        {badge && (
          <span className={[styles.specBadge, badgeKind ? styles[`badge-${badgeKind}`] : ""].join(" ")}>
            {badge}
          </span>
        )}
      </dd>
    </>
  );
}
