import type { InfrastructureKind, RegionLot, RegionLotKind } from "@datacenter-tycoon/game-logic";

/** Display names for lot kinds (presentation only: which lots exist and what is on them comes from game-logic). */
export const LOT_KIND_LABEL: Record<RegionLotKind, string> = {
  buildable: "Buildable lot",
  power_station: "Power station",
  network_switch: "Network switch",
  substation: "Substation",
  cooling_plant: "Cooling plant",
};

export const INFRASTRUCTURE_LEGEND: readonly InfrastructureKind[] = [
  "power_station",
  "network_switch",
  "substation",
  "cooling_plant",
];

/** Short human lot name: column letter + 1-based row, e.g. `C4`. Purely a label for `RegionLot.col/row`. */
export function lotLabel(lot: Pick<RegionLot, "col" | "row">): string {
  return `${String.fromCharCode(65 + (lot.col % 26))}${lot.row + 1}`;
}
