import { addAfterEffect, addEffect, useThree } from "@react-three/fiber";
import { useEffect } from "react";
import type { WebGLRenderer } from "three";

/** One rendered frame's `renderer.info`, as read by the perf-budget script (#156) and the leak checks. */
export interface FrameStats {
  /** Draw calls issued by the frame (all post-processing passes included). */
  calls: number;
  triangles: number;
  points: number;
  lines: number;
  /** Live GPU resources (not per frame): the leak check compares these across scene round trips. */
  geometries: number;
  textures: number;
  programs: number;
}

export interface Web3dProbe {
  /** Renders exactly one frame (`invalidate()`), counting only that frame's draw calls and triangles. */
  measureFrame(): Promise<FrameStats>;
  /** Live GPU resource counts right now, without rendering. */
  memory(): Pick<FrameStats, "geometries" | "textures" | "programs">;
}

declare global {
  interface Window {
    __web3dProbe?: Web3dProbe;
  }
}

function memory(gl: WebGLRenderer): Pick<FrameStats, "geometries" | "textures" | "programs"> {
  return { geometries: gl.info.memory.geometries, textures: gl.info.memory.textures, programs: gl.info.programs?.length ?? 0 };
}

/**
 * `?debug=1` only: `window.__web3dProbe`. Frame counters are reset by a before-effect of the next frame and read by its
 * after-effect, so the numbers describe one whole frame (the post chain renders several passes per R3F frame).
 */
export function DebugProbe() {
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    const probe: Web3dProbe = {
      measureFrame: () =>
        new Promise((resolve) => {
          const previousAutoReset = gl.info.autoReset;
          gl.info.autoReset = false;
          const offBefore = addEffect(() => {
            gl.info.reset();
            offBefore();
          });
          const offAfter = addAfterEffect(() => {
            offAfter();
            const { render } = gl.info;
            resolve({ calls: render.calls, triangles: render.triangles, points: render.points, lines: render.lines, ...memory(gl) });
            gl.info.autoReset = previousAutoReset;
          });
          invalidate();
        }),
      memory: () => memory(gl),
    };
    window.__web3dProbe = probe;
    return () => {
      if (window.__web3dProbe === probe) delete window.__web3dProbe;
    };
  }, [gl, invalidate]);
  return null;
}
