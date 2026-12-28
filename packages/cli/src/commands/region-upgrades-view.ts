import type { RegionUpgradeSummary } from "@datacenter-tycoon/game-logic";

/** Text shared by the one-shot commands and the TUI. Levels and effects come from `regionUpgradeSummaries`. */

export function formatDollars(amount: number): string {
	return `$${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

export function formatRegionUtilities(region: {
	powerCostPerKwh: number;
	powerUsedKw: number;
	totalPowerAvailableKw: number;
}): string {
	return `Power $${region.powerCostPerKwh.toFixed(3)}/kWh · grid ${region.powerUsedKw.toLocaleString("en-US")}/${region.totalPowerAvailableKw.toLocaleString("en-US")} kW in use`;
}

/** Every track with its level, e.g. `Grid expansion 1/3 · Power tariff 0/3 · Carrier peering 0/3`. */
export function formatRegionUpgradeLevels(summaries: readonly RegionUpgradeSummary[]): string {
	return summaries.map((summary) => `${summary.label} ${summary.level}/${summary.maxLevel}`).join(" · ");
}

/** Only the purchased tracks and what they do; empty when nothing is owned. */
export function formatOwnedRegionUpgrades(summaries: readonly RegionUpgradeSummary[]): string {
	return summaries
		.filter((summary) => summary.level > 0)
		.map((summary) => `${summary.label} ${summary.level}/${summary.maxLevel} (${summary.currentEffect})`)
		.join(" · ");
}

/** Two lines per track: what the region has, then what the next level costs and does. */
export function renderRegionUpgradeTracks(summaries: readonly RegionUpgradeSummary[]): string[] {
	return summaries.flatMap((summary) => {
		const { next } = summary;
		return [
			`  ${summary.label} [${summary.trackId}] ${summary.level}/${summary.maxLevel}: ${summary.currentEffect}`,
			next
				? `    next: ${next.label}, ${formatDollars(next.capexCost)}${next.affordable ? "" : " (not enough cash)"} → ${next.effect}`
				: "    next: MAXED",
		];
	});
}
