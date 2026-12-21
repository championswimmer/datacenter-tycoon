/** Region labels for the pooled in-world label layer (#145): city, owned datacenters and the active overlay value. */
import type { LabelBar, LabelSpec } from "../../labels/labelLayer";
import { regionLabels } from "../../labels/labelSources";
import type { RenderModel } from "../../model/types";
import { overlayModeInfo } from "./overlayModes";
import { computeRegionMetricBars } from "./regionMetricBars";
import type { WorldUiState } from "./worldUiStore";

export function worldRegionLabelSpecs(
  model: RenderModel,
  anchorOf: (regionId: string) => { x: number; y: number; z: number } | null,
  ui: Pick<WorldUiState, "overlay" | "highlightedRegionIds" | "selectedRegionId">,
  options: { /** Draw the metric bars under each region's name (#180). */ showBars?: boolean } = {},
): LabelSpec[] {
  const info = overlayModeInfo(ui.overlay);
  const allowed = ui.highlightedRegionIds ? new Set(ui.highlightedRegionIds) : null;
  const regions = [...model.regions.values()];
  // Same normalisation as the data overlays (every region on the map), so the bars and the overlay always agree.
  const metricBars = options.showBars ? computeRegionMetricBars(regions.map((r) => [r.id as string, r] as const)) : null;
  return regionLabels(regions, (region) => anchorOf(region.id)).map((spec, i) => {
    const region = regions.find((r) => `region:${r.id}` === spec.id) ?? regions[i]!;
    const mark = allowed?.has(region.id) ? "✓ " : "";
    const extras: string[] = [];
    const owned = region.datacenterIds.length;
    if (owned > 0) extras.push(`${owned} DC`);
    if (info) extras.push(info.format(info.value(region)));
    const bars: LabelBar[] | undefined = metricBars?.get(region.id)?.map((bar) => ({
      id: bar.id,
      short: bar.short,
      length: bar.length,
      color: bar.color,
      title: bar.title,
      emphasis: bar.id === ui.overlay,
    }));
    const join = (head: string): string => [head, ...extras].join(" · ");
    return {
      ...spec,
      text: join(`${mark}${region.code} · ${region.city}`),
      // Dense map: when two labels collide the lower-priority one nudges up, then drops its city name, then hides.
      avoidOverlap: true,
      compactText: join(`${mark}${region.code}`),
      ...(bars ? { bars } : {}),
      // Selected and hinted regions win the pool when labels have to be dropped.
      priority: (spec.priority ?? 0) + (ui.selectedRegionId === region.id ? 50 : 0) + (allowed?.has(region.id) ? 20 : 0),
    };
  });
}
