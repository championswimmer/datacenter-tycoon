import { useCallback, useEffect } from "react";
import type { DatacenterId, RackSpec } from "@datacenter-tycoon/game-logic";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { selectCash, selectDatacenter } from "@datacenter-tycoon/web/store/selectors";
import { RackPicker } from "@datacenter-tycoon/web/ui/floor/RackPicker";
import { interactionStore } from "../../interaction/interactionStore.js";
import { slotLegality } from "../../interaction/placement.js";
import { useInteraction } from "../../interaction/useInteraction.js";
import styles from "./PlacementPanel.module.css";

/**
 * "Place a rack" (#142). Clicking an empty slot in the hall opens the shared `RackPicker` for that slot — the very
 * component, legality (`canPlaceRack`) and `PlaceRack` command the 2D floor uses. Hovering a spec card shows a ghost rack
 * at the slot, green when it can be installed and red when not (the card itself says why: power, cooling, occupied…).
 */
export function PlacementPanel() {
  const placement = useInteraction((state) => state.placement);
  const datacenter = useSelector((state) => (placement ? selectDatacenter(state, placement.datacenterId as DatacenterId) : undefined));
  const cash = useSelector(selectCash);

  const close = useCallback(() => interactionStore.closePlacement(), []);
  const row = placement?.row;
  const position = placement?.position;
  const onPreviewSpec = useCallback(
    (spec: RackSpec | null) => {
      if (!spec || !datacenter || row === undefined || position === undefined) return interactionStore.previewSpec(null);
      interactionStore.previewSpec(spec.id, slotLegality(datacenter, spec, { row, position }, cash).ok);
    },
    [datacenter, row, position, cash],
  );

  // The datacenter disappeared (reset, loaded another save): nothing to place into.
  useEffect(() => {
    if (placement && !datacenter) interactionStore.closePlacement();
  }, [placement, datacenter]);

  if (!placement || !datacenter) return null;
  return (
    <div className={styles.host} data-testid="placement-panel">
      <RackPicker datacenter={datacenter} row={placement.row} position={placement.position} onClose={close} onPreviewSpec={onPreviewSpec} />
    </div>
  );
}
