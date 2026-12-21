import { lazyWithPreload } from "../lazy.js";

/**
 * Route pages and the first-run tutorial are not needed for first paint: the floor (default route) stays in the entry
 * chunk and these load as their own chunks (#48). Defined here, not in `Shell.tsx`, so `App` can prefetch them while
 * the player is still on the start screen.
 */
export const ContractsPage = lazyWithPreload(() => import("../contracts/ContractsPage.js").then((m) => ({ default: m.ContractsPage })));
export const MapView = lazyWithPreload(() => import("../map/MapView.js").then((m) => ({ default: m.MapView })));
export const FinancesPage = lazyWithPreload(() => import("../finances/FinancesPage.js").then((m) => ({ default: m.FinancesPage })));
export const TutorialModal = lazyWithPreload(() => import("../help/TutorialModal.js").then((m) => ({ default: m.TutorialModal })));

/** First-run path (start -> tutorial -> "build a datacenter" map): fetched while the start screen is idle. */
export const START_SCREEN_IDLE_PREFETCH: ReadonlyArray<() => Promise<unknown>> = [TutorialModal.preload, MapView.preload];

/** Everything else the shell can navigate to, fetched when the shell is idle. */
export const SHELL_IDLE_PREFETCH: ReadonlyArray<() => Promise<unknown>> = [
  ContractsPage.preload,
  FinancesPage.preload,
  MapView.preload,
  TutorialModal.preload,
];
