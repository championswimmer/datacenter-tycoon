/**
 * Interaction state shared between the canvas (picking, highlights) and the HUD (inspector, build bar, move dialog).
 * A tiny external store (no React, no three.js) so both sides subscribe without prop drilling; React reads it through
 * `useInteraction` (`useSyncExternalStore`). All gameplay legality comes from game-logic helpers — this holds only what
 * the player is pointing at and which build-loop step they are in.
 */
import type { RackSpecId } from "@datacenter-tycoon/game-logic";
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

/** Build mode: the rack type picked from the build bar. It stays armed, so every click on an empty slot places one. */
export interface BuildState {
  datacenterId: string;
  specId: RackSpecId;
}

/** A click on an empty slot while armed. The HUD's `BuildPalette` performs it with the shared place function. */
export interface PlaceRequest extends BuildState {
  row: number;
  position: number;
}

/** The last rack this build session put down, for the Selection list to announce. */
export type PlacedRack = PlaceRequest;

export const PICK_FIRST_MESSAGE = "Pick a rack from the build bar first";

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
  /** Never set together with `selection`: arming clears the selection and selecting stops building. */
  build: BuildState | null;
  placed: PlacedRack | null;
  move: MoveState | null;
  /** Short transient message ("No free slot in dc-2"), cleared on the next interaction. */
  notice: string | null;
  /** Bumped to make the build bar pulse and repeat the notice (a slot was clicked with nothing armed). Never reset. */
  attention: number;
}

export const INITIAL_INTERACTION: InteractionState = {
  hover: null,
  selection: null,
  build: null,
  placed: null,
  move: null,
  notice: null,
  attention: 0,
};

export interface InteractionStore {
  get(): InteractionState;
  subscribe(listener: () => void): () => void;
  setHover(pick: ScenePick | null): void;
  select(selection: Selection | null): void;
  /** Start (or switch) building `specId` in that datacenter. */
  arm(datacenterId: string, specId: RackSpecId): void;
  /** Stop building. A no-op when nothing is armed. */
  disarm(): void;
  /** A slot was clicked with nothing armed: say so and pulse the build bar. */
  askToPickRack(): void;
  /** Ask the host to place a rack. Dropped when nothing listens (there is no hall HUD then). */
  requestPlacement(request: PlaceRequest): void;
  onPlacementRequest(listener: (request: PlaceRequest) => void): () => void;
  /** The host's answer to a successful request: clears the notice and records what was placed. */
  confirmPlacement(placed: PlacedRack): void;
  beginMove(sourceDcId: string, placementId: string, stage: MoveState["stage"]): void;
  chooseMoveTarget(targetDcId: string): void;
  setMoveTargets(ids: readonly string[]): void;
  endMove(): void;
  setNotice(message: string | null): void;
  /** Drops what is tied to the scene that was left (hover, selection, build mode). A move in progress survives navigation. */
  reset(options?: { keepMove?: boolean }): void;
}

export function createInteractionStore(): InteractionStore {
  let state: InteractionState = INITIAL_INTERACTION;
  const listeners = new Set<() => void>();
  const placementListeners = new Set<(request: PlaceRequest) => void>();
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
      set({ selection, notice: null, placed: null, ...(selection ? { build: null } : {}) });
    },
    arm(datacenterId, specId) {
      if (state.build?.datacenterId === datacenterId && state.build.specId === specId) return;
      set({ build: { datacenterId, specId }, selection: null, notice: null, placed: null });
    },
    disarm() {
      // `placed` stays: the rack that filled the hall (or used the last of the cash) still gets announced.
      if (state.build) set({ build: null, notice: null });
    },
    askToPickRack() {
      set({ selection: null, notice: PICK_FIRST_MESSAGE, placed: null, attention: state.attention + 1 });
    },
    requestPlacement(request) {
      for (const listener of [...placementListeners]) listener(request);
    },
    onPlacementRequest(listener) {
      placementListeners.add(listener);
      return () => placementListeners.delete(listener);
    },
    confirmPlacement(placed) {
      set({ placed, notice: null });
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
      set({ notice, ...(notice ? { placed: null } : {}) });
    },
    reset(options) {
      set({ hover: null, selection: null, build: null, placed: null, ...(options?.keepMove ? {} : { move: null }), notice: null });
    },
  };
}

/** The app-wide store: one canvas / HUD pair per page. Tests create their own with `createInteractionStore`. */
export const interactionStore: InteractionStore = createInteractionStore();
