import { memo } from "react";
import type { RackActivityView, RackPlacement, RackSpec } from "@datacenter-tycoon/game-logic";
import type { RackMaintenanceView } from "../../store/selectors.js";
import { RackTile } from "./RackTile.js";
import styles from "./Slot.module.css";

export interface SlotProps {
  row:               number;
  position:          number;
  placement?:        RackPlacement;
  spec?:             RackSpec;
  maintenanceView?:  RackMaintenanceView;
  rackActivityView?: RackActivityView;
  hasActiveContract: boolean;
  hasFault:          boolean;
  /** Empty slot activated. `viaKeyboard` lets the grid move focus on to the next free slot. */
  onSlotClick:       (row: number, position: number, viaKeyboard: boolean) => void;
  /** The rack type being built, if any: the empty slot takes its colour and previews it on hover / focus. */
  armedSpec?:        RackSpec;
  onDecommission:    (placementId: RackPlacement["id"]) => void;
  onMove:            (placementId: RackPlacement["id"]) => void;
  layoutMode?:       "desktop" | "phone";
  slotLabel?:        string;
  /** Liquid-cooled floor: add the decorative pipe branch (coupling on racks, capped stub when empty). */
  plumbed?:          boolean;
  /** Windowed floors place each rendered slot on its own grid column (1 is the row label) so skipped slots leave their tracks. */
  gridColumn?:       number;
}

export const Slot = memo(function Slot({
  row,
  position,
  placement,
  spec,
  maintenanceView,
  rackActivityView,
  hasActiveContract,
  hasFault,
  onSlotClick,
  armedSpec,
  onDecommission,
  onMove,
  layoutMode = "desktop",
  slotLabel,
  plumbed = false,
  gridColumn,
}: SlotProps) {
  const className = [
    styles.slot,
    layoutMode === "phone" ? styles.phone : "",
    slotLabel ? styles.phoneLabeled : "",
  ].join(" ");
  const style = gridColumn === undefined ? undefined : { gridColumn };
  const branch = plumbed ? (
    <span
      className={styles.pipeBranch}
      data-pipe-branch
      data-state={placement && spec ? "occupied" : "empty"}
      aria-hidden="true"
    />
  ) : null;
  if (placement && spec && maintenanceView) {
    return (
      <div
        className={className}
        style={style}
        data-slot-row={row}
        data-slot-position={position}
        data-slot-label={slotLabel}
      >
        <RackTile
          placement={placement}
          maintenanceView={maintenanceView}
          rackActivity={rackActivityView}
          spec={spec}
          hasActiveContract={hasActiveContract}
          hasFault={hasFault}
          onDecommission={onDecommission}
          onMove={onMove}
          layoutMode={layoutMode}
        />
        {branch}
      </div>
    );
  }

  const rowLabel = String.fromCharCode(65 + row);
  const action = armedSpec ? `place ${armedSpec.name}` : "pick a rack from the build bar";

  return (
    <button
      type="button"
      className={className}
      style={style}
      data-slot-row={row}
      data-slot-position={position}
      data-slot-label={slotLabel}
      data-kind={armedSpec?.kind}
      // Native <button>: Enter and Space arrive as a click (detail 0). A held key repeats that click, and focus moves on to
      // the next free slot after each placement, so a repeat would keep buying: only the first press counts.
      onKeyDown={(event) => {
        if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
      }}
      onClick={(event) => onSlotClick(row, position, event.detail === 0)}
      title={armedSpec ? undefined : `Empty slot — Row ${rowLabel}, Position ${position + 1}`}
      aria-label={`Empty slot row ${rowLabel} position ${position + 1} — ${action}`}
    >
      {armedSpec ? (
        <span className={styles.ghost} data-ghost={armedSpec.id} aria-hidden="true" />
      ) : (
        <span className={styles.emptyPlus}>+</span>
      )}
      {branch}
    </button>
  );
});
