/**
 * Interaction state shared between the canvas (picking, highlights) and the HUD (inspector, picker, move dialog).
 * A tiny external store (no React, no three.js) so both sides subscribe without prop drilling; React reads it through
 * `useInteraction` (`useSyncExternalStore`). All gameplay legality comes from game-logic helpers — this holds only what
 * the player is pointing at and which build-loop step they are in.
 */
import { scenePickKey, type ScenePick } from "../engine/scenePick";

/** A rack the player selected (hall). */
export interface RackSelection {
  kind: "rack";
  datacenterId: string;
  rackId: string;
  row: number;
  position: number;
}

export type Selection = RackSelection | { kind: "datacenter"; datacenterId: string };

/** "Place a rack here" flow: the empty slot the picker is open for and the spec being previewed as a ghost. */
export interface PlacementState {
  datacenterId: string;
  row: number;
  position: number;
  previewSpecId: string | null;
  /** Whether the previewed spec may be installed here (power, cooling, bandwidth, cash…): tints the ghost green / red. */
  previewLegal: boolean;
}

/**
 * "Move a rack" flow. `map`: the player is choosing a destination datacenter in the district (legal lots glow);
 * `modal`: the shared `MoveRackModal` is open (optionally with a destination chosen on the map).
 */
export interface MoveState {
  sourceDcId: string;
  placementId: string;
  stage: "map" | "modal";
  targetDcId?: string;
  /** Datacenters that can take the rack right now (`listRackMoveTargets`, filled in by the HUD). */
  legalTargets: readonly string[];
}

export interface InteractionState {
  hover: ScenePick | null;
  selection: Selection | null;
  placement: PlacementState | null;
  move: MoveState | null;
  /** Short transient message ("No free slot in dc-2"), cleared on the next interaction. */
  notice: string | null;
}

export const INITIAL_INTERACTION: InteractionState = { hover: null, selection: null, placement: null, move: null, notice: null };

export interface InteractionStore {
  get(): InteractionState;
  subscribe(listener: () => void): () => void;
  setHover(pick: ScenePick | null): void;
  select(selection: Selection | null): void;
  openPlacement(datacenterId: string, row: number, position: number): void;
  previewSpec(specId: string | null, legal?: boolean): void;
  closePlacement(): void;
  beginMove(sourceDcId: string, placementId: string, stage: MoveState["stage"]): void;
  chooseMoveTarget(targetDcId: string): void;
  setMoveTargets(ids: readonly string[]): void;
  endMove(): void;
  setNotice(message: string | null): void;
  /** Drops what is tied to the scene that was left (hover, selection, placement). A move in progress survives navigation. */
  reset(options?: { keepMove?: boolean }): void;
}

export function createInteractionStore(): InteractionStore {
  let state: InteractionState = INITIAL_INTERACTION;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<InteractionState>): void => {
    const next = { ...state, ...patch };
    if ((Object.keys(patch) as (keyof InteractionState)[]).every((key) => next[key] === state[key])) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setHover(pick) {
      if (scenePickKey(pick) === scenePickKey(state.hover)) return;
      set({ hover: pick });
    },
    select(selection) {
      set({ selection, notice: null });
    },
    openPlacement(datacenterId, row, position) {
      set({ placement: { datacenterId, row, position, previewSpecId: null, previewLegal: true }, selection: null, notice: null });
    },
    previewSpec(specId, legal = true) {
      if (!state.placement || (state.placement.previewSpecId === specId && state.placement.previewLegal === legal)) return;
      set({ placement: { ...state.placement, previewSpecId: specId, previewLegal: legal } });
    },
    closePlacement() {
      set({ placement: null });
    },
    beginMove(sourceDcId, placementId, stage) {
      set({ move: { sourceDcId, placementId, stage, legalTargets: [] }, notice: null });
    },
    chooseMoveTarget(targetDcId) {
      if (!state.move) return;
      set({ move: { ...state.move, stage: "modal", targetDcId } });
    },
    setMoveTargets(ids) {
      if (!state.move) return;
      const current = state.move.legalTargets;
      if (current.length === ids.length && current.every((id, i) => id === ids[i])) return;
      set({ move: { ...state.move, legalTargets: [...ids] } });
    },
    endMove() {
      set({ move: null });
    },
    setNotice(notice) {
      set({ notice });
    },
    reset(options) {
      set({ hover: null, selection: null, placement: null, ...(options?.keepMove ? {} : { move: null }), notice: null });
    },
  };
}

/** The app-wide store: one canvas / HUD pair per page. Tests create their own with `createInteractionStore`. */
export const interactionStore: InteractionStore = createInteractionStore();
