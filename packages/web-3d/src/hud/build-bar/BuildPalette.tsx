import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { DatacenterId, RackSpecId } from "@datacenter-tycoon/game-logic";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { selectDatacenter } from "@datacenter-tycoon/web/store/selectors";
import { RackPalette } from "@datacenter-tycoon/web/ui/floor/RackPalette";
import { usePlaceRack } from "@datacenter-tycoon/web/ui/floor/placeRack";
import { interactionStore } from "../../interaction/interactionStore.js";
import { useInteraction } from "../../interaction/useInteraction.js";
import styles from "./BuildPalette.module.css";

export interface BuildPaletteProps {
  datacenterId: string;
  /** The room the docked bar takes (px, 0 while hidden), so the HUD can keep its bottom panels above it. */
  onHeight?: (height: number) => void;
}

/**
 * The hall's build bar: the shared 2D `RackPalette` docked at the bottom, bound to the 3D interaction store. It owns the
 * armed type (`InteractionState.build`, which the ghost and `routePick` read) and performs the placements that slot clicks
 * and the Selection list ask for, with the same `placeRack` as the 2D floor. Not a modal: the camera keeps working.
 */
export function BuildPalette({ datacenterId, onHeight }: BuildPaletteProps) {
  const id = datacenterId as DatacenterId;
  const datacenter = useSelector((state) => selectDatacenter(state, id));
  const armedSpecId = useInteraction((state) => (state.build?.datacenterId === datacenterId ? state.build.specId : null));
  const notice = useInteraction((state) => state.notice);
  const attention = useInteraction((state) => state.attention);
  const inspecting = useInteraction((state) => state.selection?.kind === "rack");
  const placeRack = usePlaceRack();
  const dockRef = useRef<HTMLDivElement>(null);
  const present = datacenter !== undefined;

  const arm = useCallback(
    (specId: RackSpecId | null) => (specId ? interactionStore.arm(datacenterId, specId) : interactionStore.disarm()),
    [datacenterId],
  );

  useEffect(
    () =>
      interactionStore.onPlacementRequest((request) => {
        if (request.datacenterId !== datacenterId) return;
        const result = placeRack({ dcId: id, specId: request.specId, row: request.row, position: request.position });
        if (result.ok) interactionStore.confirmPlacement(request);
        else interactionStore.setNotice(result.message);
      }),
    [datacenterId, id, placeRack],
  );

  // Leaving the hall (or losing the datacenter to a reset / another save) stops building.
  useEffect(() => () => interactionStore.disarm(), [datacenterId, present]);

  useLayoutEffect(() => {
    const dock = dockRef.current;
    if (!dock || !onHeight) return;
    const report = () => onHeight(Math.ceil(dock.getBoundingClientRect().height));
    report();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(report);
    observer?.observe(dock);
    return () => {
      observer?.disconnect();
      onHeight(0);
    };
  }, [onHeight, present]);

  if (!datacenter) return null;
  return (
    <div ref={dockRef} className={styles.dock} data-testid="build-palette" data-inspecting={inspecting || undefined}>
      <RackPalette
        className={styles.bar}
        datacenter={datacenter}
        armedSpecId={armedSpecId}
        onArm={arm}
        notice={notice}
        attention={attention}
      />
    </div>
  );
}
