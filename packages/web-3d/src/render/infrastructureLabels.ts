/** Display names of the region infrastructure lots. No three.js here: the HUD imports it into the entry chunk. */
import type { InfrastructureKind } from "@datacenter-tycoon/game-logic";

export const INFRASTRUCTURE_LOT_LABELS: Record<InfrastructureKind, string> = {
  power_station: "Power station",
  network_switch: "Network exchange",
  substation: "Substation",
  cooling_plant: "Cooling plant",
};
