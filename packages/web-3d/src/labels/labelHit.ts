/**
 * Hit-testing the in-world DOM labels. The label layer is `pointer-events: none` (it must never block the canvas), so a
 * click on a region's label reaches the canvas, where the 3D pick usually misses (the label floats above its pin). This
 * resolves the label under a client point instead, so clicking, hovering and double-clicking a label acts on its region.
 */
import type { ScenePick } from "../engine/scenePick";

export const REGION_LABEL_PREFIX = "region:";
/** Extra reach around a label's box, in CSS px (labels are small targets on a phone). */
export const LABEL_HIT_PAD_PX = 4;

/** The region whose visible label contains the client point, or `null`. The topmost (last in the DOM) label wins. */
export function pickRegionLabel(root: ParentNode, clientX: number, clientY: number): ScenePick | null {
  const labels = root.querySelectorAll<HTMLElement>('[data-kind="region"][data-label-id]');
  for (let i = labels.length - 1; i >= 0; i--) {
    const el = labels[i]!;
    if (el.style.display === "none") continue;
    const id = el.dataset.labelId ?? "";
    if (!id.startsWith(REGION_LABEL_PREFIX)) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (clientX >= r.left - LABEL_HIT_PAD_PX && clientX <= r.right + LABEL_HIT_PAD_PX && clientY >= r.top - LABEL_HIT_PAD_PX && clientY <= r.bottom + LABEL_HIT_PAD_PX) {
      return { kind: "region", regionId: id.slice(REGION_LABEL_PREFIX.length) };
    }
  }
  return null;
}
