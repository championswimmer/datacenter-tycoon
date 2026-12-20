/**
 * Test-side save plumbing shared by the perf-budget script (#156), the visual-regression specs (#158) and the keyboard
 * e2e (#160): turns a `GameState` into the exact `localStorage` entries the shared persistence module
 * (`@datacenter-tycoon/web/store/persist`) reads, so the app is started through its real "Load Game" path.
 *
 * Drift guard: `src/session/saveCompat.test.tsx` writes saves with `persist.ts` and checks the keys and format used here.
 */
import { serialize, type GameState } from "@datacenter-tycoon/game-logic";

/** Keep in sync with `packages/web/src/store/persist.ts` (a vitest test fails when they drift). */
export const SAVE_KEY_PREFIX = "datacenter-tycoon:save-v1";
export const SAVE_INDEX_KEY = "datacenter-tycoon:save-index";

export interface SeededSave {
  gameKey: string;
  gameJson: string;
  indexKey: string;
  indexJson: string;
}

export function saveKeyFor(gameId: string): string {
  return `${SAVE_KEY_PREFIX}:${gameId}`;
}

/** The two `localStorage` entries (game + index) for a state. The bare `serialize()` form is accepted by `loadSaveData`. */
export function seedSave(state: GameState): SeededSave {
  const info = {
    gameId: state.gameId,
    tick: state.tick,
    cash: state.player.cash,
    playerName: state.player.name,
    updatedAt: 1_700_000_000_000,
  };
  return {
    gameKey: saveKeyFor(state.gameId),
    gameJson: serialize(state),
    indexKey: SAVE_INDEX_KEY,
    indexJson: JSON.stringify([info]),
  };
}

/** A state that stays put: speed 0 means no ticks and a frozen cosmetic clock (LEDs, traffic, workers hold their pose). */
export function paused(state: GameState): GameState {
  return { ...state, game: { ...state.game, speed: 0, paused: true } } as GameState;
}
