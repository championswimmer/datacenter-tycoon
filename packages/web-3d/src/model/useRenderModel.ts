/**
 * React glue for the sim → scene bridge: projects the live `GameState` into a `RenderModel`, reusing the previous
 * projection so unchanged racks/datacenters keep their identity (SceneSync then uploads only what changed).
 *
 * Runs once per store dispatch (daily sub-ticks and commands), not per frame.
 */
import { useMemo, useRef } from "react";
import { useFullGameState } from "@datacenter-tycoon/web/store/storeContext";
import { projectRenderModel } from "./renderModel.js";
import type { RenderModel } from "./types.js";

export function useRenderModel(): RenderModel {
  const state = useFullGameState();
  const previous = useRef<RenderModel | undefined>(undefined);
  return useMemo(() => {
    const next = projectRenderModel(state, previous.current);
    previous.current = next;
    return next;
  }, [state]);
}
