import { REGION_CATALOG, type GameState, type Region } from "@datacenter-tycoon/game-logic";

/** A region of this game by id, code or city (case-insensitive). */
export function findRegion(state: Pick<GameState, "map">, query: string): Region {
	const needle = query.trim().toLowerCase();
	const region = state.map.regions.find(
		(candidate) =>
			candidate.id.toLowerCase() === needle ||
			candidate.code.toLowerCase() === needle ||
			candidate.city.toLowerCase() === needle,
	);
	if (!region) {
		const known = state.map.regions.map((candidate) => candidate.id).join(", ");
		throw Object.assign(new Error(`Unknown region: ${query}. Known regions: ${known}`), {
			data: { code: "unknown_region", regionId: query },
		});
	}
	return region;
}

export function formatRegionLabel(regionId: string): string {
	const region = REGION_CATALOG[regionId] ?? Object.values(REGION_CATALOG).find((entry) => entry.id === regionId);
	if (!region) {
		return regionId;
	}

	return `${region.code} · ${region.city} · ${region.name}`;
}
