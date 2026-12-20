import { useEffect } from "react";
import { RACK_CATALOG, type DatacenterId, type RackPlacementId } from "@datacenter-tycoon/game-logic";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { selectDatacenter, selectRackMoveTargets } from "@datacenter-tycoon/web/store/selectors";
import { MoveRackModal } from "@datacenter-tycoon/web/ui/floor/MoveRackModal";
import { navigateToScene } from "../../engine/routes.js";
import { interactionStore } from "../../interaction/interactionStore.js";
import { useInteraction } from "../../interaction/useInteraction.js";
import styles from "./MoveHost.module.css";

/** Datacenters that can take the rack right now (`listRackMoveTargets`), as a stable comma-joined key. */
function legalTargetKey(state: Parameters<typeof selectRackMoveTargets>[0], sourceDcId: string, placementId: string): string {
  try {
    return selectRackMoveTargets(state, sourceDcId as DatacenterId, placementId as RackPlacementId)
      .filter((target) => target.availableSlots > 0)
      .map((target) => target.targetDcId)
      .join(",");
  } catch {
    return ""; // the rack or datacenter no longer exists
  }
}

/**
 * "Move a rack" (#143). Legal destinations come from `listRackMoveTargets` (via the shared selector) and are written to the
 * interaction store, where the district scene highlights exactly those campuses. Confirmation is the shared
 * `MoveRackModal`, which dispatches the same `MoveRack` command as 2D.
 */
export function MoveHost() {
  const move = useInteraction((state) => state.move);
  const notice = useInteraction((state) => state.notice);
  const key = useSelector((state) => (move ? legalTargetKey(state, move.sourceDcId, move.placementId) : ""));
  const source = useSelector((state) => (move ? selectDatacenter(state, move.sourceDcId as DatacenterId) : undefined));
  const placement = source?.placements.find((entry) => entry.id === move?.placementId);

  useEffect(() => {
    if (move) interactionStore.setMoveTargets(key ? key.split(",") : []);
  }, [move?.sourceDcId, move?.placementId, key]); // eslint-disable-line react-hooks/exhaustive-deps

  // The rack left (moved, decommissioned) or the datacenter vanished: the flow is over.
  useEffect(() => {
    if (move && !placement) interactionStore.endMove();
  }, [move, placement]);

  if (!move || !placement) return null;
  const specName = RACK_CATALOG[placement.specId]?.name ?? placement.specId;

  if (move.stage === "modal") {
    return (
      <div className={styles.modalHost}>
        <MoveRackModal
          sourceDcId={move.sourceDcId as DatacenterId}
          placementId={move.placementId as RackPlacementId}
          initialTargetDcId={move.targetDcId as DatacenterId | undefined}
          onClose={() => interactionStore.endMove()}
        />
      </div>
    );
  }

  return (
    <aside className={styles.banner} role="status" data-testid="move-banner">
      <strong>Moving {specName}</strong>
      <span>
        {move.legalTargets.length === 0
          ? "No other datacenter can take this rack right now."
          : `Pick a highlighted datacenter (${move.legalTargets.length} can take it).`}
      </span>
      {notice && <span className={styles.notice}>{notice}</span>}
      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={() => navigateToScene({ scene: "district", regionId: String(source!.regionId) })}>
          Show district
        </button>
        <button type="button" className={styles.button} onClick={() => interactionStore.endMove()}>
          Cancel
        </button>
      </div>
    </aside>
  );
}
