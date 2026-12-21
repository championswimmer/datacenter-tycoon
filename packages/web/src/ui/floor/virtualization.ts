import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * Floor-grid windowing (issue #49).
 *
 * Only large floors are windowed: a hyperscale hall is 8 rows × 25 positions = 200 slots, the largest
 * floor in the catalogue (upgrades never change `rows` / `positionsPerRow`). Garage (8) and warehouse (40)
 * keep rendering every slot, exactly as before.
 *
 * The strategy is geometry-based rather than scroll-container-based: the host may scroll the grid itself
 * (desktop), the whole DC view (phone) or a 3D dialog body (web-3d), so we measure where the grid sits
 * relative to the window viewport (`getBoundingClientRect`) and listen for scroll events from any
 * ancestor (capture phase). The window viewport is a superset of what an ancestor clips, so this can
 * only over-render, never leave a visible gap.
 */
export const VIRTUALIZE_MIN_SLOTS = 120;

export function shouldVirtualizeFloor(rows: number, positionsPerRow: number): boolean {
  return rows * positionsPerRow > VIRTUALIZE_MIN_SLOTS;
}

/** Half-open index range `[start, end)`. */
export interface IndexRange {
  start: number;
  end: number;
}

export const EMPTY_RANGE: IndexRange = { start: 0, end: 0 };

export function rangeContains(range: IndexRange, index: number): boolean {
  return index >= range.start && index < range.end;
}

export function sameRange(a: IndexRange, b: IndexRange): boolean {
  return a.start === b.start && a.end === b.end;
}

/**
 * Items laid out one after another along an axis, the first starting at `origin` (viewport px). Returns the
 * contiguous range intersecting `[viewStart - overscan, viewEnd + overscan]`. `sizeOf(i)` may vary per item
 * (measured heights); `gap` separates neighbours.
 */
export function visibleIndexRange(
  origin: number,
  count: number,
  sizeOf: (index: number) => number,
  gap: number,
  viewStart: number,
  viewEnd: number,
  overscan: number,
): IndexRange {
  const lo = viewStart - overscan;
  const hi = viewEnd + overscan;
  let start = -1;
  let end = 0;
  let position = origin;
  for (let index = 0; index < count; index += 1) {
    const itemEnd = position + sizeOf(index);
    if (position > hi) break;
    if (itemEnd >= lo) {
      if (start < 0) start = index;
      end = index + 1;
    }
    position = itemEnd + gap;
  }
  return start < 0 ? EMPTY_RANGE : { start, end };
}

/** True when an element has no layout box (jsdom, `display: none`): callers then render everything. */
export function isUnlaidOut(rect: { width: number; height: number }): boolean {
  return rect.width === 0 && rect.height === 0;
}

/**
 * Keeps `compute()`'s result in state. `compute` runs after every render (layout effect, so the corrected
 * window lands before paint) and, rAF-throttled, on any scroll or resize. State only changes when `equal`
 * says the window did, so scrolling inside one window costs no React work. `compute` returning `null`
 * means "not laid out": render everything.
 */
export function useViewportWindow<T>(
  enabled: boolean,
  initial: () => T | null,
  compute: () => T | null,
  equal: (a: T | null, b: T | null) => boolean,
): T | null {
  const [value, setValue] = useState<T | null>(() => (enabled ? initial() : null));
  const computeRef = useRef(compute);
  const equalRef = useRef(equal);
  const frameRef = useRef(0);

  useLayoutEffect(() => {
    computeRef.current = compute;
    equalRef.current = equal;
  });

  const sync = useCallback(() => {
    const next = computeRef.current();
    setValue((previous) => (equalRef.current(previous, next) ? previous : next));
  }, []);

  useLayoutEffect(() => {
    if (enabled) sync();
  });

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;
    const schedule = () => {
      if (frameRef.current) return;
      if (typeof window.requestAnimationFrame !== "function") {
        sync();
        return;
      }
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = 0;
        sync();
      });
    };
    // `scroll` does not bubble: capture catches every scrolling ancestor of the grid.
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      if (frameRef.current && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(frameRef.current);
      }
      frameRef.current = 0;
    };
  }, [enabled, sync]);

  return enabled ? value : null;
}
