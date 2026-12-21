/**
 * What gets a label (#145): pure builders from the RenderModel / scene layouts to `LabelSpec`s, one per scene.
 * Datacenter names and alerts only — never per-rack text beyond the few racks that are being repaired.
 */
import type { InfrastructureKind } from "@datacenter-tycoon/game-logic";
import { INFRASTRUCTURE_LOT_LABELS } from "../render/infrastructureLots";
import type { DistrictLayout } from "../scenes/district/districtLayout";
import { infrastructurePlacement } from "../scenes/district/infraProps";
import type { RenderDatacenter, RenderModel, RenderRack, RenderRegion } from "../model/types";
import { getRackFormFactor, rackHeightWorld } from "../render/rackFormFactor";
import { hallSlotPosition } from "../scenes/hall/hallLayout";
import type { LabelSpec } from "./labelLayer";

/** Height above the ground at which district labels float (above the tallest campus shell). */
export const DISTRICT_LABEL_Y = 15;

/** Height at which an infrastructure lot's label floats (above its tallest stack). */
export const INFRASTRUCTURE_LABEL_Y = 30;

/** Name shown for an infrastructure lot while it is hovered (desktop) or tapped (touch). */
export function infrastructureLabel(layout: DistrictLayout, lotId: string): LabelSpec | null {
  const site = layout.infrastructure.find((candidate) => candidate.lotId === lotId);
  if (!site) return null;
  const { origin } = infrastructurePlacement({ world: site.rect, center: site.center });
  return { id: `infra:${site.lotId}`, kind: "region", text: INFRASTRUCTURE_LOT_LABELS[site.kind as InfrastructureKind], x: origin.x, y: INFRASTRUCTURE_LABEL_Y, z: origin.z, priority: 60 };
}

export function districtLabels(layout: DistrictLayout, model: RenderModel, breachedDcIds: ReadonlySet<string>, hoveredLotId: string | null = null): LabelSpec[] {
  const labels: LabelSpec[] = [];
  const hovered = hoveredLotId ? infrastructureLabel(layout, hoveredLotId) : null;
  if (hovered) labels.push(hovered);
  for (const lot of layout.lots) {
    const dc = model.datacenters.get(lot.datacenterId as never);
    if (!dc) continue;
    const x = (lot.hitBox.min.x + lot.hitBox.max.x) / 2;
    const z = (lot.hitBox.min.z + lot.hitBox.max.z) / 2;
    labels.push({ id: `dc:${dc.id}`, kind: "datacenter", text: dc.name, x, y: DISTRICT_LABEL_Y, z, priority: 10 });
    const breached = breachedDcIds.has(String(dc.id));
    if (breached) labels.push({ id: `breach:${dc.id}`, kind: "alert", tone: "danger", text: "⚠ Contract breach", x, y: DISTRICT_LABEL_Y + 3.5, z, priority: 100 });
    if (dc.power.repairingRackCount > 0) {
      labels.push({ id: `repair:${dc.id}`, kind: "alert", tone: "warn", text: `🔧 ${dc.power.repairingRackCount} repairing`, x, y: DISTRICT_LABEL_Y + (breached ? 7 : 3.5), z, priority: 50 });
    }
  }
  return labels;
}

/** Repairing racks (with progress) and a breach banner over the hall; the pool caps how many are shown. */
export function hallLabels(dc: RenderDatacenter, racks: readonly RenderRack[], breached: boolean): LabelSpec[] {
  const labels: LabelSpec[] = [];
  if (breached) labels.push({ id: `breach:${dc.id}`, kind: "alert", tone: "danger", text: "⚠ Contract breach", x: 0, y: 4.2, z: 0, priority: 100 });
  for (const rack of racks) {
    if (rack.health !== "repairing") continue;
    const base = hallSlotPosition(dc, rack.slot.row, rack.slot.position);
    const height = rackHeightWorld(getRackFormFactor({ specId: rack.specId, kind: rack.kind, tier: rack.tier }).heightU);
    labels.push({
      id: `repair:${rack.id}`,
      kind: "alert",
      tone: "warn",
      text: `🔧 ${Math.round(rack.repairCompletionPercent)}%`,
      x: base.x,
      y: base.y + height + 0.35,
      z: base.z,
      priority: 50,
    });
  }
  return labels;
}

/** Region markers for the world map; the world scene supplies where each region sits (it owns the geography). */
export function regionLabels(
  regions: Iterable<RenderRegion>,
  positionOf: (region: RenderRegion) => { x: number; y: number; z: number } | null,
): LabelSpec[] {
  const labels: LabelSpec[] = [];
  for (const region of regions) {
    const at = positionOf(region);
    if (!at) continue;
    labels.push({ id: `region:${region.id}`, kind: "region", text: region.city, x: at.x, y: at.y, z: at.z, priority: 5 + region.datacenterIds.length });
  }
  return labels;
}
