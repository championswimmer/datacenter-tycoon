import { useCallback, useEffect, useRef, useState } from "react";
import { selectTotalRacks } from "./selectors.js";
import { useSelector } from "./storeContext.js";

export interface FirstRackNudge {
  /** True while the "start the clock" prompt should be on screen. */
  active: boolean;
  dismiss: () => void;
}

/**
 * A new game starts paused (`createFreshSession`). The moment the player places their first rack, nudge them to press play.
 * Shared by the 2D `Shell` and the 3D `Hud`.
 *
 * - Fires only on the 0 → ≥1 transition of the total rack count *while mounted*: mounting with racks already there (a loaded
 *   save, a remount) never fires.
 * - Fires only if the game is paused at that moment, and at most once per mount (= per game session).
 * - Clears as soon as the game runs (speed > 0, from the nudge's button, the top bar or the keyboard) or on `dismiss()`.
 */
export function useFirstRackNudge(): FirstRackNudge {
  const racks = useSelector(selectTotalRacks);
  const speed = useSelector((state) => state.game.speed);
  const [active, setActive] = useState(false);
  const previousRacks = useRef(racks);
  const fired = useRef(false);

  useEffect(() => {
    const previous = previousRacks.current;
    previousRacks.current = racks;
    if (fired.current || previous !== 0 || racks < 1 || speed !== 0) return;
    fired.current = true;
    setActive(true);
  }, [racks, speed]);

  useEffect(() => {
    if (speed > 0) setActive(false);
  }, [speed]);

  const dismiss = useCallback(() => setActive(false), []);
  return { active: active && speed === 0, dismiss };
}
