import { useEffect, useState } from "react";
import type { RegionId, RegionUpgradeCategory } from "@datacenter-tycoon/game-logic";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { selectAllDatacenters, selectRegionById } from "@datacenter-tycoon/web/store/selectors";
import { RegionUtilityModal } from "@datacenter-tycoon/web/ui/map/RegionUtilityModal";
import { NewDatacenterModal } from "@datacenter-tycoon/web/ui/onboarding/NewDatacenterModal";
import { onBuildDatacenterRequest, onRegionUtilityRequest } from "../../scenes/district/districtEvents.js";
import styles from "./DistrictPanel.module.css";

export interface DistrictPanelProps {
  regionId: string;
}

/**
 * Small panel for the district scene (#131): region name, datacenter count and a button that opens the existing
 * `NewDatacenterModal` for this region. Tapping a free lot in the scene opens the same dialog with that lot selected;
 * tapping a power station, substation or network exchange opens that utility's `RegionUtilityModal`.
 */
export function DistrictPanel({ regionId }: DistrictPanelProps) {
  const region = useSelector((state) => selectRegionById(state, regionId as RegionId));
  const datacenterCount = useSelector((state) => selectAllDatacenters(state).filter((dc) => String(dc.regionId) === regionId).length);
  const [building, setBuilding] = useState(false);
  /** The lot the player picked in the scene; `undefined` lets the dialog preselect the default lot. */
  const [lotId, setLotId] = useState<string | undefined>(undefined);

  useEffect(
    () =>
      onBuildDatacenterRequest((id, lot) => {
        if (id !== regionId) return;
        setLotId(lot);
        setBuilding(true);
      }),
    [regionId],
  );
  const [utility, setUtility] = useState<RegionUpgradeCategory | null>(null);
  useEffect(
    () =>
      onRegionUtilityRequest((id, category) => {
        if (id === regionId) setUtility(category);
      }),
    [regionId],
  );
  useEffect(() => {
    setUtility(null);
    setBuilding(false);
    setLotId(undefined);
  }, [regionId]);

  return (
    <>
      <section className={styles.panel} aria-label="Region" data-testid="district-panel">
        <h2 className={styles.title}>{region ? `${region.city} · ${region.name}` : regionId}</h2>
        <p className={styles.meta}>
          {datacenterCount} {datacenterCount === 1 ? "datacenter" : "datacenters"} here
        </p>
        <button
          type="button"
          className={styles.button}
          onClick={() => {
            setLotId(undefined);
            setBuilding(true);
          }}
        >
          + Build datacenter here
        </button>
      </section>
      {utility && <RegionUtilityModal regionId={regionId as RegionId} category={utility} onClose={() => setUtility(null)} />}
      {building && <NewDatacenterModal regionId={regionId as RegionId} {...(lotId ? { lotId } : {})} onClose={() => setBuilding(false)} />}
    </>
  );
}
