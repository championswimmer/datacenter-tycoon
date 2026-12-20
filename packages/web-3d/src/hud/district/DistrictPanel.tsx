import { useEffect, useState } from "react";
import type { RegionId } from "@datacenter-tycoon/game-logic";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { selectAllDatacenters, selectRegionById } from "@datacenter-tycoon/web/store/selectors";
import { NewDatacenterModal } from "@datacenter-tycoon/web/ui/onboarding/NewDatacenterModal";
import { onBuildDatacenterRequest } from "../../scenes/district/districtEvents.js";
import styles from "./DistrictPanel.module.css";

export interface DistrictPanelProps {
  regionId: string;
}

/**
 * Small panel for the district scene (#131): region name, datacenter count and a button that opens the existing
 * `NewDatacenterModal` for this region. Tapping the "BUILD HERE" lot in the scene opens the same dialog.
 */
export function DistrictPanel({ regionId }: DistrictPanelProps) {
  const region = useSelector((state) => selectRegionById(state, regionId as RegionId));
  const datacenterCount = useSelector((state) => selectAllDatacenters(state).filter((dc) => String(dc.regionId) === regionId).length);
  const [building, setBuilding] = useState(false);

  useEffect(() => onBuildDatacenterRequest((id) => id === regionId && setBuilding(true)), [regionId]);
  useEffect(() => setBuilding(false), [regionId]);

  return (
    <>
      <section className={styles.panel} aria-label="Region" data-testid="district-panel">
        <h2 className={styles.title}>{region ? `${region.city} · ${region.name}` : regionId}</h2>
        <p className={styles.meta}>
          {datacenterCount} {datacenterCount === 1 ? "datacenter" : "datacenters"} here
        </p>
        <button type="button" className={styles.button} onClick={() => setBuilding(true)}>
          + Build datacenter here
        </button>
      </section>
      {building && <NewDatacenterModal regionId={regionId as RegionId} onClose={() => setBuilding(false)} />}
    </>
  );
}
