import { useEffect, useRef } from "react";
import { useGameDispatch, useSelector } from "./storeContext.js";

/**
 * Pauses the simulation while a blocking modal (the first-run tutorial) is open and puts the previous speed back when it
 * closes, so the player never loses months reading. Shared by the 2D `Shell` and the 3D `Hud`.
 *
 * - Already paused when it opens: nothing changes, and nothing is resumed on close.
 * - The speed is only restored if it is still 0 on close: a speed the player picked in the meantime is kept.
 */
export function usePauseWhileOpen(open: boolean): void {
  const dispatch = useGameDispatch();
  const speed = useSelector((state) => state.game.speed);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const resumeTo = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const previous = speedRef.current;
    if (previous > 0) {
      resumeTo.current = previous;
      dispatch({ type: "SetSpeed", speed: 0 });
    }
    return () => {
      const target = resumeTo.current;
      resumeTo.current = null;
      if (target !== null && speedRef.current === 0) dispatch({ type: "SetSpeed", speed: target });
    };
  }, [open, dispatch]);
}
