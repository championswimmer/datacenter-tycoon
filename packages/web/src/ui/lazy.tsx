import { lazy, useEffect, type ComponentType, type LazyExoticComponent } from "react";
import styles from "./lazy.module.css";

/**
 * Route-level code splitting helpers (#48).
 *
 * `lazyWithPreload` wraps `React.lazy` and exposes the underlying `import()` as `.preload()`, so the same chunk can be
 * fetched ahead of time (idle prefetch, or right when a click is about to need it) without rendering anything. Calling
 * `.preload()` more than once, or before/after rendering, shares one network request.
 */
// `any` mirrors React.lazy's own signature: a props-generic `ComponentType<P>` cannot be inferred contravariantly here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>;

export type PreloadableLazy<T extends AnyComponent> = LazyExoticComponent<T> & {
  preload: () => Promise<unknown>;
};

export function lazyWithPreload<T extends AnyComponent>(
  load: () => Promise<{ default: T }>,
): PreloadableLazy<T> {
  let pending: ReturnType<typeof load> | null = null;
  const loadOnce = () => (pending ??= load());
  const component = lazy(loadOnce) as PreloadableLazy<T>;
  component.preload = () => loadOnce().catch(() => {
    // A failed prefetch must stay silent and retryable: let a later render (or preload) try the import again.
    pending = null;
  });
  return component;
}

/**
 * Runs `loaders` one at a time while the browser is idle (`requestIdleCallback`, falling back to a short timeout), so
 * prefetching never competes with first paint or a running simulation frame. Returns a canceller.
 * Prefetch is skipped on Save-Data connections.
 */
export function scheduleIdlePrefetch(loaders: ReadonlyArray<() => Promise<unknown>>): () => void {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (loaders.length === 0 || connection?.saveData) {
    return () => undefined;
  }

  let cancelled = false;
  let handle: number | undefined;
  let usedIdleCallback = false;
  let index = 0;

  const schedule = () => {
    if (cancelled || index >= loaders.length) return;
    if (typeof window.requestIdleCallback === "function") {
      usedIdleCallback = true;
      handle = window.requestIdleCallback(runNext, { timeout: 4000 });
    } else {
      usedIdleCallback = false;
      handle = window.setTimeout(runNext, 250);
    }
  };

  const runNext = () => {
    if (cancelled) return;
    const loader = loaders[index++]!;
    void loader().finally(schedule);
  };

  schedule();

  return () => {
    cancelled = true;
    if (handle === undefined) return;
    if (usedIdleCallback) window.cancelIdleCallback(handle);
    else window.clearTimeout(handle);
  };
}

/** Prefetches the given lazy chunks once the browser is idle after mount. Pass a stable (module-level) array. */
export function useIdlePrefetch(loaders: ReadonlyArray<() => Promise<unknown>>): void {
  useEffect(() => scheduleIdlePrefetch(loaders), [loaders]);
}

/** Suspense fallback for a lazy page/panel: fills its parent and matches the in-app placeholder style. */
export function PanelFallback({ label = "Loading…" }: { label?: string }) {
  return (
    <div className={styles.panelFallback} role="status" aria-live="polite" data-testid="lazy-fallback">
      {label}
    </div>
  );
}
