import { addAfterEffect, useStore } from "@react-three/fiber";
import { useEffect } from "react";

/**
 * Feeds the quality governor (`FrameContinuity`) the renderer's own idle signal: after every rendered frame it reports
 * whether another frame was already requested. R3F counts requested frames in `internal.frames`; `invalidate()` called from
 * inside a frame (the engine's animations, the sim) leaves it above zero, so the demand loop drives itself and the gap to
 * the next frame is render cost. A frame that leaves it at zero ends the loop, and the next one is woken by an event after
 * an idle gap. Looking at the gap length instead cannot tell a 5 fps device from an idle page.
 *
 * Runs as an after-effect, i.e. after every `useFrame` subscriber (the engine) had its chance to call `invalidate()`.
 */
export function FrameTicker({ onFrame }: { onFrame: (nowMs: number, requestedNext: boolean) => void }): null {
  const store = useStore();
  useEffect(
    () =>
      addAfterEffect(() => {
        const state = store.getState();
        onFrame(performance.now(), state.frameloop === "always" || state.internal.frames > 0);
      }),
    [store, onFrame],
  );
  return null;
}
