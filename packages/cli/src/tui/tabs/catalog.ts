import { DATACENTER_CATALOG, RACK_CATALOG, REGION_CATALOG, regionLotCounts } from "@datacenter-tycoon/game-logic";
import type { GameState, RegionId } from "@datacenter-tycoon/game-logic";

const rackKindOrder = {
	compute: 0,
	memory: 1,
	storage: 2,
	gpu: 3,
} as const;

function regionLotSummary(snapshot: GameState, regionId: string): string {
	if (!snapshot.map.regions.some((region) => region.id === regionId)) {
		return "";
	}
	const counts = regionLotCounts(snapshot, regionId as RegionId);
	return `  lots free ${counts.free}/${counts.buildable}`;
}

/** With a snapshot, each region also shows its free lots (`regionLotCounts`). */
export function renderCatalogTab(snapshot?: GameState): string[] {
	const sortedRacks = Object.values(RACK_CATALOG).sort((a, b) => {
		if (a.kind !== b.kind) {
			return rackKindOrder[a.kind] - rackKindOrder[b.kind];
		}
		return a.tier - b.tier;
	});

	return [
		"Catalog",
		"",
		"Regions:",
		// The game's own map once loaded: its power prices vary by seed and drop with tariff upgrades.
		...(snapshot?.map.regions ?? Object.values(REGION_CATALOG)).map((region) => {
			const lotSummary = snapshot ? regionLotSummary(snapshot, region.id) : "";
			return `  ${region.code}  ${region.city.padEnd(10)} ${region.name.padEnd(12)} power=$${region.powerCostPerKwh.toFixed(3)}/kWh  labor=$${region.staffWage.toLocaleString()}/mo${lotSummary}`;
		}),
		"",
		"Datacenters:",
		...Object.values(DATACENTER_CATALOG).map(
			(spec) => `  ${spec.id}  ${spec.name}  rows=${spec.rows}  positions=${spec.positionsPerRow}  capex=$${spec.capexCost}`,
		),
		"",
		"Racks:",
		...sortedRacks.map(
			(spec) =>
				`  ${spec.id}  ${spec.name}  kind=${spec.kind}  tier=${spec.tier}  vcpu=${spec.vCpu}  ram=${spec.ramGb}  capex=$${spec.capexCost}`,
		),
	];
}
