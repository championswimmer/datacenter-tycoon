import { Suspense, useCallback, useContext, useMemo, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { RACK_CATALOG } from "@datacenter-tycoon/game-logic";
import type { DatacenterId, RackPlacementId, RackSpecId } from "@datacenter-tycoon/game-logic";
import { useSelector, useGameDispatch } from "../../store/storeContext.js";
import {
  selectActiveContracts,
  selectDatacenter,
  selectDatacenterRackActivityViews,
  selectDatacenterInfrastructureSummary,
  selectDatacenterRackMaintenanceViews,
} from "../../store/selectors.js";
import { Grid } from "./Grid.js";
import { RackPalette } from "./RackPalette.js";
import { usePlaceRack } from "./placeRack.js";
import { BuildDockContext } from "./buildDock.js";
import { lazyWithPreload, useIdlePrefetch } from "../lazy.js";
import styles from "./FloorView.module.css";

// Only opened from a rack's context action: own chunk, prefetched while idle (#48).
const MoveRackModal = lazyWithPreload(() => import("./MoveRackModal.js").then((m) => ({ default: m.MoveRackModal })));
const FLOOR_IDLE_PREFETCH = [MoveRackModal.preload];

export const PICK_FIRST_MESSAGE = "Pick a rack from the build bar first";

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
  const placeRack = usePlaceRack();
  const buildDock = useContext(BuildDockContext);
  useIdlePrefetch(FLOOR_IDLE_PREFETCH);

  const [movePlacementId, setMovePlacementId] = useState<RackPlacementId | null>(null);

  // ── Build mode (UI state only). Keyed by datacenter, so leaving one disarms. ──
  const [armed, setArmed] = useState<{ dcId: DatacenterId; specId: RackSpecId } | null>(null);
  const armedSpecId = armed?.dcId === dcId ? armed.specId : null;
  const armedSpecIdRef = useRef(armedSpecId);
  armedSpecIdRef.current = armedSpecId;
  const [notice, setNotice] = useState<string | null>(null);
  const [attention, setAttention] = useState(0);

  const handleArm = useCallback((specId: RackSpecId | null) => {
    setArmed(specId ? { dcId, specId } : null);
    setNotice(null);
  }, [dcId]);
  const handleSlotClick = useCallback((row: number, position: number) => {
    const specId = armedSpecIdRef.current;
    if (!specId) {
      setNotice(PICK_FIRST_MESSAGE);
      setAttention((count) => count + 1);
      return;
    }
    const result = placeRack({ dcId, specId, row, position });
    setNotice(result.ok ? null : result.message);
  }, [dcId, placeRack]);
  /** Right-click on the floor stops building; the browser menu is left alone otherwise (and for long presses). */
  const handleContextMenu = useCallback((event: MouseEvent) => {
    if (!armedSpecIdRef.current) return;
    if ((event.nativeEvent as Partial<PointerEvent>).pointerType === "touch") return;
    event.preventDefault();
    handleArm(null);
  }, [handleArm]);

  const datacenterContracts = useMemo(
    () => activeContracts.filter((contract) => contract.assignedDcId === dcId),
    [activeContracts, dcId],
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
    dispatch({ type: "RemoveRack", dcId, placementId });
  }, [dcId, dispatch]);
  const handleMove = useCallback((placementId: RackPlacementId) => {
    setMovePlacementId(placementId);
  }, []);
  const rackMaintenanceByPlacementId = useMemo(
    () => new Map(rackMaintenanceViews.map((view) => [view.placementId, view] as const)),
    [rackMaintenanceViews],
  );
  const rackActivityByPlacementId = useMemo(
    () => new Map(rackActivityViews.map((view) => [view.placementId, view] as const)),
    [rackActivityViews],
  );

  if (!datacenter) return null;

  const palette = (
    <RackPalette
      className={styles.dock}
      datacenter={datacenter}
      armedSpecId={armedSpecId}
      onArm={handleArm}
      notice={notice}
      attention={attention}
    />
  );

  return (
    <div className={styles.floor} data-testid="floor-view">
      <div className={styles.stage} onContextMenu={handleContextMenu}>
        <Grid
          datacenter={datacenter}
          armedSpec={armedSpecId ? RACK_CATALOG[armedSpecId] : undefined}
          rackMaintenanceByPlacementId={rackMaintenanceByPlacementId}
          rackActivityByPlacementId={rackActivityByPlacementId}
          hasActiveContract={hasActiveContract}
          hasFault={hasFault}
          liquidCooled={effectiveCooling === "liquid"}
          onSlotClick={handleSlotClick}
          onDecommission={handleDecommission}
          onMove={handleMove}
        />
      </div>

      {buildDock === undefined ? palette : buildDock && createPortal(palette, buildDock)}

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
