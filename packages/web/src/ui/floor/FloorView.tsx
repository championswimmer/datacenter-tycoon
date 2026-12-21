import { Suspense, useCallback, useMemo, useState } from "react";
import type { DatacenterId, GridPosition, RackPlacementId } from "@datacenter-tycoon/game-logic";
import { useSelector, useGameDispatch } from "../../store/storeContext.js";
import {
  selectActiveContracts,
  selectDatacenter,
  selectDatacenterRackActivityViews,
  selectDatacenterInfrastructureSummary,
  selectDatacenterRackMaintenanceViews,
} from "../../store/selectors.js";
import { Grid } from "./Grid.js";
import { RackPicker } from "./RackPicker.js";
import { lazyWithPreload, useIdlePrefetch } from "../lazy.js";
import styles from "./FloorView.module.css";

// Only opened from a rack's context action: own chunk, prefetched while idle (#48).
const MoveRackModal = lazyWithPreload(() => import("./MoveRackModal.js").then((m) => ({ default: m.MoveRackModal })));
const FLOOR_IDLE_PREFETCH = [MoveRackModal.preload];

interface FloorViewProps {
  dcId: DatacenterId;
}

export function FloorView({ dcId }: FloorViewProps) {
  const datacenter = useSelector((state) => selectDatacenter(state, dcId));
  const activeContracts = useSelector(selectActiveContracts);
  const rackMaintenanceViews = useSelector((state) => selectDatacenterRackMaintenanceViews(state, dcId));
  const rackActivityViews = useSelector((state) => selectDatacenterRackActivityViews(state, dcId));
  // Effective (upgrade-aware) cooling, never `spec.coolingType`; a primitive keeps re-renders cheap.
  const effectiveCooling = useSelector(
    (state) => selectDatacenterInfrastructureSummary(state, dcId)?.effective.coolingType,
  );
  const dispatch = useGameDispatch();
  useIdlePrefetch(FLOOR_IDLE_PREFETCH);

  const [pickerSlot, setPickerSlot] = useState<GridPosition | null>(null);
  const [movePlacementId, setMovePlacementId] = useState<RackPlacementId | null>(null);

  if (!datacenter) return null;

  const datacenterContracts = useMemo(
    () => activeContracts.filter((contract) => contract.assignedDcId === datacenter.id),
    [activeContracts, datacenter.id],
  );
  const hasActiveContract = useMemo(
    () => datacenterContracts.some((contract) => contract.lifecycleState === "serving"),
    [datacenterContracts],
  );
  const hasFault = useMemo(
    () => datacenterContracts.some((contract) => contract.lifecycleState === "breached"),
    [datacenterContracts],
  );

  const handleDecommission = useCallback((placementId: RackPlacementId) => {
    dispatch({ type: "RemoveRack", dcId: datacenter.id, placementId });
  }, [datacenter.id, dispatch]);
  const handleMove = useCallback((placementId: RackPlacementId) => {
    setMovePlacementId(placementId);
  }, []);
  const handleSlotClick = useCallback((row: number, position: number) => {
    setPickerSlot({ row, position });
  }, []);
  const rackMaintenanceByPlacementId = useMemo(
    () => new Map(rackMaintenanceViews.map((view) => [view.placementId, view] as const)),
    [rackMaintenanceViews],
  );
  const rackActivityByPlacementId = useMemo(
    () => new Map(rackActivityViews.map((view) => [view.placementId, view] as const)),
    [rackActivityViews],
  );

  return (
    <div className={styles.floor} data-testid="floor-view">
      <Grid
        datacenter={datacenter}
        rackMaintenanceByPlacementId={rackMaintenanceByPlacementId}
        rackActivityByPlacementId={rackActivityByPlacementId}
        hasActiveContract={hasActiveContract}
        hasFault={hasFault}
        liquidCooled={effectiveCooling === "liquid"}
        onSlotClick={handleSlotClick}
        onDecommission={handleDecommission}
        onMove={handleMove}
      />

      {pickerSlot && (
        <RackPicker
          datacenter={datacenter}
          row={pickerSlot.row}
          position={pickerSlot.position}
          onClose={() => setPickerSlot(null)}
        />
      )}

      {movePlacementId && (
        <Suspense fallback={null}>
          <MoveRackModal
            sourceDcId={dcId}
            placementId={movePlacementId}
            onClose={() => setMovePlacementId(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
