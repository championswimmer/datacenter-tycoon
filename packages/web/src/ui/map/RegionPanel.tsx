import { useCallback, useMemo, useState } from "react";
import { canBuildInRegion, datacenterLot, DATACENTER_CATALOG, regionalOpexMultiplierLabel } from "@datacenter-tycoon/game-logic";
import type { Datacenter, Region, RegionUpgradeCategory } from "@datacenter-tycoon/game-logic";
import { ProgressBar } from "../../theme/primitives/index.js";
import { navigateToDc } from "../../router/hashRouter.js";
import styles from "./RegionPanel.module.css";
import { RegionLotMap } from "./RegionLotMap.js";
import { lotLabel } from "./lotLabels.js";
import { RegionFabricSection } from "./RegionFabricSection.js";
import { RegionUtilityModal } from "./RegionUtilityModal.js";

interface RegionPanelProps {
  region: Region;
  datacenters: Datacenter[];
  onClose: () => void;
  /** Called with the tapped lot's id when the player picks a free lot on the site plan; no argument for "BUILD HERE". */
  onBuild: (lotId?: string) => void;
}

export function RegionPanel({ region, datacenters, onClose, onBuild }: RegionPanelProps) {
  const [utility, setUtility] = useState<RegionUpgradeCategory | null>(null);
  const regionDcs = useMemo(
    () => datacenters.filter((dc) => dc.regionId === region.id),
    [datacenters, region.id],
  );

  const powerRemaining = region.totalPowerAvailable - region.powerUsed;
  const staffRemaining = region.totalStaffAvailable - region.staffUsed;
  const opexProfileLabel = regionalOpexMultiplierLabel(region.id);

  const powerRemainingPct = region.totalPowerAvailable > 0
    ? powerRemaining / region.totalPowerAvailable
    : 0;
  const staffRemainingPct = region.totalStaffAvailable > 0
    ? staffRemaining / region.totalStaffAvailable
    : 0;

  // Color based on how much is USED (not remaining)
  const powerUsedPct = region.totalPowerAvailable > 0
    ? region.powerUsed / region.totalPowerAvailable
    : 0;
  const staffUsedPct = region.totalStaffAvailable > 0
    ? region.staffUsed / region.totalStaffAvailable
    : 0;

  const powerColor = powerUsedPct >= 0.9 ? "red" : powerUsedPct >= 0.7 ? "amber" : "cyan";
  const staffColor = staffUsedPct >= 0.9 ? "red" : staffUsedPct >= 0.7 ? "amber" : "cyan";

  // Check if any datacenter spec can be built in this region
  const canBuildAnything = Object.values(DATACENTER_CATALOG).some((spec) =>
    canBuildInRegion(region, spec, datacenters),
  );

  const handleBuild = useCallback(() => {
    if (!canBuildAnything) return;
    onBuild();
  }, [canBuildAnything, onBuild]);

  const handleBuildLot = useCallback((lotId: string) => {
    if (!canBuildAnything) return;
    onBuild(lotId);
  }, [canBuildAnything, onBuild]);

  const lotQueryState = useMemo(
    () => ({ map: { regions: [region] }, datacenters }),
    [region, datacenters],
  );

  return (
    <div className={styles.panel}>
      <div className={styles.panelInner}>
        {/* ── Header ── */}
        <div className={styles.header}>
          <div className={styles.headerCopy}>
            <span className={styles.regionMeta}>{region.code} · {region.city}</span>
            <h3 className={styles.name}>{region.name}</h3>
          </div>
          <button className={styles.closeBtn} onClick={onClose} aria-label="Close panel">
            ✕
          </button>
        </div>

        {/* ── Economics ── */}
        <div className={styles.econGrid}>
          <EconTile label="Power Cost" value={`$${region.powerCostPerKwh.toFixed(3)}/kWh`} color="cyan" />
          <EconTile label="Staff Wage" value={`$${region.staffWage.toLocaleString()}/mo`} color="lime" />
          <EconTile label="Tax Rate" value={`${(region.taxRate * 100).toFixed(0)}%`} color="amber" />
        </div>
        <p className={`${styles.fabricHint} ${styles.opexProfile}`}>Regional OpEx profile: {opexProfileLabel} vs US East baseline.</p>

        {/* ── Availability ── */}
        <div className={styles.availability}>
          <h4 className={styles.sectionTitle}>AVAILABILITY</h4>

          <div className={styles.barGroup}>
            <div className={styles.barHeader}>
              <span className={styles.barLabel}>Grid Power</span>
              <span className={styles.barValue}>
                {powerRemaining.toLocaleString()} / {region.totalPowerAvailable.toLocaleString()} kW
              </span>
            </div>
            <ProgressBar value={powerRemainingPct * 100} max={100} segments={20} color={powerColor} height={6} />
          </div>

          <div className={styles.barGroup}>
            <div className={styles.barHeader}>
              <span className={styles.barLabel}>Skilled Staff</span>
              <span className={styles.barValue}>
                {staffRemaining.toLocaleString()} / {region.totalStaffAvailable.toLocaleString()}
              </span>
            </div>
            <ProgressBar value={staffRemainingPct * 100} max={100} segments={20} color={staffColor} height={6} />
          </div>
        </div>

        {/* ── Site plan (region lot grid) ── */}
        <RegionLotMap
          region={region}
          datacenters={regionDcs}
          onBuildLot={handleBuildLot}
          onOpenDatacenter={navigateToDc}
          onOpenUtility={setUtility}
          buildDisabled={!canBuildAnything}
        />

        <RegionFabricSection regionId={region.id} />

        {/* ── Datacenters in region ── */}
        {regionDcs.length > 0 && (
          <div className={styles.dcList}>
            <h4 className={styles.sectionTitle}>DATACENTERS</h4>
            {regionDcs.map((dc) => {
              const lot = datacenterLot(lotQueryState, dc.id);
              return (
                <button
                  key={dc.id}
                  className={styles.dcItem}
                  onClick={() => navigateToDc(dc.id)}
                >
                  <span className={styles.dcItemName}>{dc.name}</span>
                  <span className={styles.dcItemSpec}>
                    {dc.spec.name}
                    {lot ? <span className={styles.dcItemLot}> · LOT {lotLabel(lot)}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* ── Build button ── */}
        <div className={styles.footer}>
          {!canBuildAnything && (
            <span className={styles.fullNotice}>Region at capacity — no more builds possible</span>
          )}
          <button
            className={styles.buildBtn}
            onClick={handleBuild}
            disabled={!canBuildAnything}
          >
            BUILD HERE
          </button>
        </div>
      </div>
      {utility && <RegionUtilityModal regionId={region.id} category={utility} onClose={() => setUtility(null)} />}
    </div>
  );
}

function EconTile({ label, value, color }: { label: string; value: string; color: "cyan" | "lime" | "amber" | "red" }) {
  return (
    <div className={styles.econTile}>
      <span className={styles.econLabel}>{label}</span>
      <span className={[styles.econValue, styles[`econ-${color}`]].join(" ")}>{value}</span>
    </div>
  );
}
