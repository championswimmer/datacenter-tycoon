import { useEffect, useState } from "react";
import { RACK_CATALOG, type DatacenterId, type RackPlacementId } from "@datacenter-tycoon/game-logic";
import { useGameDispatch, useSelector } from "@datacenter-tycoon/web/store/storeContext";
import {
  selectDatacenter,
  selectDatacenterRackActivityViews,
  selectDatacenterRackMaintenanceViews,
} from "@datacenter-tycoon/web/store/selectors";
import { navigateToScene } from "../../engine/routes.js";
import { interactionStore } from "../../interaction/interactionStore.js";
import { useInteraction } from "../../interaction/useInteraction.js";
import type { HudPanel } from "../hudPanels.js";
import styles from "./RackInspector.module.css";

function money(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toLocaleString()}`;
}

function slotLabel(row: number, position: number): string {
  return `Row ${String.fromCharCode(65 + row)}, slot ${position + 1}`;
}

export interface RackInspectorProps {
  onOpenPanel(panel: HudPanel): void;
}

/**
 * Inspector for the selected rack (#144 / #143): what it is, how it is doing, and the same actions as the 2D rack tile —
 * move (shared `MoveRackModal`, or pick a destination on the district map) and decommission (`RemoveRack`).
 */
export function RackInspector({ onOpenPanel }: RackInspectorProps) {
  const selection = useInteraction((state) => state.selection);
  const rackSel = selection?.kind === "rack" ? selection : null;
  const dcId = rackSel?.datacenterId as DatacenterId | undefined;
  const rackId = rackSel?.rackId as RackPlacementId | undefined;
  const dispatch = useGameDispatch();
  const datacenter = useSelector((state) => (dcId ? selectDatacenter(state, dcId) : undefined));
  const placement = datacenter?.placements.find((entry) => entry.id === rackId);
  const maintenance = useSelector((state) =>
    placement && dcId ? selectDatacenterRackMaintenanceViews(state, dcId).find((view) => view.placementId === placement.id) : undefined,
  );
  const activity = useSelector((state) =>
    placement && dcId ? selectDatacenterRackActivityViews(state, dcId).find((view) => view.placementId === placement.id) : undefined,
  );
  const [confirming, setConfirming] = useState(false);

  useEffect(() => setConfirming(false), [rackId]);
  // The rack is gone (decommissioned, moved away, datacenter reset): drop the stale selection.
  useEffect(() => {
    if (rackSel && !placement) interactionStore.select(null);
  }, [rackSel, placement]);

  if (!rackSel || !placement || !datacenter) return null;
  const spec = RACK_CATALOG[placement.specId];
  if (!spec) return null;
  const repairing = maintenance?.status === "repairing";
  const status = activity?.status ?? (repairing ? "repairing" : "idle");

  return (
    <section className={styles.panel} aria-label="Rack inspector" data-testid="rack-inspector">
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>{spec.name}</h2>
          <p className={styles.sub}>
            {spec.id} · Tier {spec.tier} · {spec.kind} · {slotLabel(placement.row, placement.position)}
          </p>
        </div>
        <button type="button" className={styles.close} aria-label="Close inspector" onClick={() => interactionStore.select(null)}>
          ✕
        </button>
      </header>

      <div className={styles.badges}>
        <span className={[styles.badge, repairing ? styles.badgeWarn : styles.badgeOk].join(" ")}>{repairing ? "REPAIRING" : "HEALTHY"}</span>
        <span className={styles.badge}>{status.toUpperCase()}</span>
      </div>

      <dl className={styles.details}>
        <dt>Age</dt>
        <dd>{maintenance ? `${maintenance.ageMonths} mo` : "—"}</dd>
        <dt>Fail risk</dt>
        <dd>{repairing ? "paused" : maintenance ? `${(maintenance.failureProbability * 100).toFixed(1)}%/mo` : "—"}</dd>
        {repairing && maintenance && (
          <>
            <dt>Repair</dt>
            <dd>
              {maintenance.repairCompletionPercent}% · ETA {maintenance.repairEtaDays} {maintenance.repairEtaDays === 1 ? "day" : "days"}
            </dd>
          </>
        )}
        <dt>Power</dt>
        <dd>{(activity?.billedPowerKw ?? spec.powerDrawKw).toFixed(1)} kW billed · {spec.powerDrawKw} kW reserved</dd>
        <dt>Upkeep</dt>
        <dd>{money(spec.monthlyMaintenance)}/mo</dd>
        <dt>Capex</dt>
        <dd>{money(spec.capexCost)}</dd>
      </dl>

      {confirming ? (
        <div className={styles.confirm} role="group" aria-label="Confirm decommission">
          <span>Decommission this rack?</span>
          <button
            type="button"
            className={styles.danger}
            onClick={() => {
              dispatch({ type: "RemoveRack", dcId: datacenter.id, placementId: placement.id });
              interactionStore.select(null);
            }}
          >
            Yes, remove
          </button>
          <button type="button" className={styles.button} onClick={() => setConfirming(false)}>
            No
          </button>
        </div>
      ) : (
        <div className={styles.actions}>
          <button type="button" className={styles.button} onClick={() => interactionStore.beginMove(String(datacenter.id), String(placement.id), "modal")}>
            Move…
          </button>
          <button
            type="button"
            className={styles.button}
            title="Pick the destination datacenter in the district view"
            onClick={() => {
              interactionStore.beginMove(String(datacenter.id), String(placement.id), "map");
              navigateToScene({ scene: "district", regionId: String(datacenter.regionId) });
            }}
          >
            Move on map
          </button>
          <button type="button" className={styles.button} onClick={() => onOpenPanel({ kind: "dc", dcId: String(datacenter.id), tab: "power" })}>
            Details
          </button>
          <button type="button" className={styles.danger} onClick={() => setConfirming(true)}>
            Decommission
          </button>
        </div>
      )}
    </section>
  );
}
