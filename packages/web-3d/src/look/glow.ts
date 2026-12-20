/**
 * Shared "night glow" uniform (#152). One number, 0 (broad daylight) … 1 (deep night), written once per frame by the
 * look controller and read by every glowing thing: the fake-glass windows (`render/glass.ts`), the palette's window
 * emissive map, rack LEDs and the unlit emissive material.
 *
 * This file is intentionally dependency-free so `render/*` can import it without pulling in the look pipeline.
 */
export const nightGlow = { value: 0 };

/** Clamp + write the glow level. Returns true when the value actually changed (caller invalidates the frame). */
export function setNightGlow(level: number): boolean {
  const next = Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0));
  if (Math.abs(next - nightGlow.value) < 1e-4) return false;
  nightGlow.value = next;
  return true;
}
