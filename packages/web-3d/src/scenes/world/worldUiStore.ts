/**
 * Tiny external store shared by the world scene (plain TS) and the world HUD (React): the selected region, the active
 * data overlay and the regions highlighted by a viewed contract (#127, #126, #128). Module-level, `useSyncExternalStore` ready.
 */
import { useSyncExternalStore } from "react";
import type { OverlayMode } from "./overlayModes";

export interface WorldUiState {
  selectedRegionId: string | null;
  overlay: OverlayMode;
  /** Id of the contract being viewed, if any (set by whichever HUD panel shows contracts; see `highlightedContract`). */
  highlightedContractId: string | null;
  /** Regions the viewed contract allows (resolved by the HUD bridge from the canonical affinity selectors); `null` = no hint. */
  highlightedRegionIds: readonly string[] | null;
}

const INITIAL: WorldUiState = {
  selectedRegionId: null,
  overlay: "none",
  highlightedContractId: null,
  highlightedRegionIds: null,
};

let state: WorldUiState = INITIAL;
const listeners = new Set<() => void>();

export function getWorldUi(): WorldUiState {
  return state;
}

export function subscribeWorldUi(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setWorldUi(patch: Partial<WorldUiState>): void {
  const next = { ...state, ...patch };
  const changed = (Object.keys(patch) as (keyof WorldUiState)[]).some((key) => {
    const a = state[key];
    const b = next[key];
    if (Array.isArray(a) && Array.isArray(b)) return a.length !== b.length || a.some((v, i) => v !== b[i]);
    return a !== b;
  });
  if (!changed) return;
  state = next;
  for (const listener of [...listeners]) listener();
}

export function resetWorldUi(): void {
  state = INITIAL;
  for (const listener of [...listeners]) listener();
}

export function useWorldUi<T>(select: (state: WorldUiState) => T): T {
  return useSyncExternalStore(subscribeWorldUi, () => select(state), () => select(INITIAL));
}

// ── Highlighted contract (#128) ────────────────────────────────────────────────

/**
 * "A contract is being viewed": call from any HUD panel that opens or hovers a contract (the world HUD's contract hints
 * panel does; the future contracts dialog can too). The id is resolved to allowed regions by `ContractRegionHints`.
 */
export function setHighlightedContract(contractId: string | null): void {
  setWorldUi({ highlightedContractId: contractId });
}
