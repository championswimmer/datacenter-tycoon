/**
 * One-line readout under the overlay legend. Numbers come from the same canonical selectors the 2D PowerView uses
 * (`selectDatacenterRackPowerSummary`, `selectDatacenterResourceUsage`, `selectDatacenterInfrastructureSummary`), so
 * the 3D legend and the 2D stats can never disagree.
 */
import type { RackPowerSummary } from "@datacenter-tycoon/game-logic";
import type { HallOverlayMode } from "../../scenes/hall/hallOverlayLegend";

export interface HallOverlayFacts {
  power: RackPowerSummary | undefined;
  usage: { heatOutputBtuPerHr: number; bandwidthGbps: number } | undefined;
  effective: { coolingCapacityBtuPerHr: number; bandwidthGbps: number } | undefined;
}

const pct = (used: number, capacity: number): string => (capacity > 0 ? `${Math.round((used / capacity) * 100)}%` : "–");

export function hallOverlaySummary(mode: HallOverlayMode, facts: HallOverlayFacts): string {
  const { power, usage, effective } = facts;
  switch (mode) {
    case "power":
      return power
        ? `Billed ${power.billedPowerKw.toFixed(1)} kW of ${power.reservedPowerKw.toFixed(1)} kW reserved · ${power.activeRackCount} active, ${power.idleRackCount} idle`
        : "";
    case "thermal":
      return usage && effective
        ? `Heat ${Math.round(usage.heatOutputBtuPerHr).toLocaleString()} BTU/hr · cooling ${pct(usage.heatOutputBtuPerHr, effective.coolingCapacityBtuPerHr)} used`
        : "";
    case "network":
      return usage && effective
        ? `${usage.bandwidthGbps.toFixed(0)} of ${effective.bandwidthGbps.toFixed(0)} Gbps · ${pct(usage.bandwidthGbps, effective.bandwidthGbps)} used`
        : "";
    case "health":
      return power ? `${power.repairingRackCount} of ${power.totalRackCount} racks repairing` : "";
    default:
      return "";
  }
}
