import { useCallback, useRef, useState } from "react";
import type { RegionId } from "@datacenter-tycoon/game-logic";
import { selectAllDatacenters, selectRegionById } from "@datacenter-tycoon/web/store/selectors";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { RegionPanel } from "@datacenter-tycoon/web/ui/map/RegionPanel";
import { NewDatacenterModal } from "@datacenter-tycoon/web/ui/onboarding/NewDatacenterModal";
import { navigateToScene } from "../../engine/routes.js";
import { setWorldUi, useWorldUi } from "../../scenes/world/worldUiStore.js";
import styles from "./WorldHud.module.css";

/**
 * The selected region's `RegionPanel` (#127) with a button to enter its district and the `NewDatacenterModal` build flow.
 * After a successful build the shared modal jumps to `#/dc/<id>`; we replace that with the region's district so the
 * player lands among the roads and the new campus (back returns to the world map).
 */
export function RegionPanelHost() {
  const selectedId = useWorldUi((s) => s.selectedRegionId);
  const region = useSelector((state) => (selectedId ? selectRegionById(state, selectedId as RegionId) ?? null : null));
  const datacenters = useSelector(selectAllDatacenters);
  const [buildingIn, setBuildingIn] = useState<RegionId | null>(null);
  /** The lot the player tapped on the region's site plan (`RegionPanel` calls `onBuild(lotId)`); `undefined` = let the dialog preselect. */
  const [buildingLotId, setBuildingLotId] = useState<string | undefined>(undefined);

  const buildingRef = useRef<RegionId | null>(null);
  buildingRef.current = buildingIn;

  const closeBuild = useCallback(() => {
    // `NewDatacenterModal` navigates to the new hall right before closing; redirect to the district instead.
    const regionId = buildingRef.current;
    if (regionId && window.location.hash.startsWith("#/dc/")) {
      navigateToScene({ scene: "district", regionId }, { replace: true });
    }
    setBuildingIn(null);
    setBuildingLotId(undefined);
  }, []);

  return (
    <>
      {region && (
        <aside className={styles.regionPanel} data-testid="region-panel-host" aria-label={`${region.name} details`}>
          <button
            type="button"
            className={styles.enterButton}
            onClick={() => navigateToScene({ scene: "district", regionId: region.id })}
          >
            Enter {region.city} district →
          </button>
          <p className={styles.openHint} data-testid="region-open-hint">
            <span className={styles.openHintMouse}>Tip: double-click a region on the map to open it.</span>
            <span className={styles.openHintTouch}>Tip: double-tap a region on the map to open it.</span>
          </p>
          <RegionPanel
            region={region}
            datacenters={datacenters}
            onClose={() => setWorldUi({ selectedRegionId: null })}
            onBuild={(lotId) => {
              setBuildingLotId(lotId);
              setBuildingIn(region.id as RegionId);
            }}
          />
        </aside>
      )}
      {buildingIn && <NewDatacenterModal regionId={buildingIn} {...(buildingLotId ? { lotId: buildingLotId } : {})} onClose={closeBuild} />}
    </>
  );
}
