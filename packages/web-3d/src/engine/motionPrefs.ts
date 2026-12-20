/**
 * `prefers-reduced-motion` (#160), read live from one place so every system that eases or animates asks the same question:
 * camera damping (`CameraRig`), the scene dolly (`SceneTransition`), the cosmetic clock behind walking workers, driving
 * vehicles and blinking LEDs (`AnimationClock`), the sun (`LookController`) and the post chain (tilt-shift). Pure, no three.js.
 *
 * Tests and QA can force a value with `setReducedMotionOverride(true | false)`; `null` goes back to the media query.
 */
const QUERY = "(prefers-reduced-motion: reduce)";

let override: boolean | null = null;
let list: MediaQueryList | null | undefined;

function mediaQuery(): MediaQueryList | null {
  if (list === undefined) list = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(QUERY) : null;
  return list;
}

export function prefersReducedMotion(): boolean {
  return override ?? mediaQuery()?.matches ?? false;
}

export function setReducedMotionOverride(value: boolean | null): void {
  override = value;
}

/** Test hook: forget the cached `MediaQueryList` (jsdom `matchMedia` is re-mocked per test). */
export function resetMotionPrefsCache(): void {
  list = undefined;
  override = null;
}
