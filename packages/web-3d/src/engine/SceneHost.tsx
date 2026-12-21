import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type { AssetLoader } from "./assetLoader.js";
import { Engine } from "./engine.js";
import { isModalDialogOpen } from "./inputBlock.js";
import { getContextLossGuard } from "./rendererFactory.js";
import type { SceneModuleFactories } from "./sceneModule.js";
import { sceneRouteKey, type Projection, type SceneRoute } from "./types.js";

export interface SceneHostProps {
  route: SceneRoute;
  projection: Projection;
  assets: AssetLoader;
  factories: SceneModuleFactories;
  /** Latest render model (`useRenderModel`); forwarded to the active scene module's `update`. */
  model?: unknown;
  /** Benchmark mode: free-orbiting camera. */
  orbitDegPerSec?: number;
  onFade?: (opacity: number) => void;
  /** 0..1 progress of a zoom-out past the furthest zoom towards leaving the scene (hint), 0 when idle. */
  onZoomOutProgress?: (progress: number) => void;
  onEngine?: (engine: Engine | null) => void;
  onError?: (error: unknown) => void;
}

/**
 * The thin React wrapper (#89). It renders nothing: inside the R3F `<Canvas>` it creates ONE `Engine` (scene controller,
 * camera rig, input) on mount and disposes it on unmount. Props only forward route / projection / model; re-renders never
 * recreate three.js objects. The engine's `frame()` runs from `useFrame` and asks for another frame only while something
 * animates (`frameloop="demand"`).
 */
export function SceneHost({
  route,
  projection,
  assets,
  factories,
  model,
  orbitDegPerSec,
  onFade,
  onZoomOutProgress,
  onEngine,
  onError,
}: SceneHostProps) {
  const scene = useThree((state) => state.scene);
  const gl = useThree((state) => state.gl);
  const size = useThree((state) => state.size);
  const invalidate = useThree((state) => state.invalidate);
  const set = useThree((state) => state.set);
  const engineRef = useRef<Engine | null>(null);

  // Latest callbacks/props without re-creating the engine.
  const latest = useRef({ route, projection, model, onFade, onZoomOutProgress, onEngine, onError, size });
  latest.current = { route, projection, model, onFade, onZoomOutProgress, onEngine, onError, size };

  useEffect(() => {
    const engine = new Engine({
      scene,
      domElement: gl.domElement,
      invalidate,
      assets,
      factories,
      orbitDegPerSec,
      isInputBlocked: isModalDialogOpen,
      onCameraChange: (camera) => {
        set({ camera });
        invalidate();
      },
      onFade: (opacity) => latest.current.onFade?.(opacity),
      onZoomOutProgress: (progress) => latest.current.onZoomOutProgress?.(progress),
      onError: (error) => latest.current.onError?.(error),
    });
    engineRef.current = engine;
    const current = latest.current;
    engine.resize(current.size.width, current.size.height);
    engine.setProjection(current.projection);
    engine.setModel(current.model);
    engine.navigate(current.route);
    current.onEngine?.(engine);
    const unsubscribeContext = getContextLossGuard(gl)?.subscribe((event) => {
      if (event === "restored") {
        engine.handleContextRestored();
        invalidate();
      }
    });
    invalidate();
    return () => {
      unsubscribeContext?.();
      latest.current.onEngine?.(null);
      engine.dispose();
      engineRef.current = null;
    };
    // The engine is created once per canvas/renderer; everything else flows through `latest` and the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, gl, assets, factories, invalidate, set, orbitDegPerSec]);

  const routeKey = sceneRouteKey(route);
  useEffect(() => {
    engineRef.current?.navigate(latest.current.route);
  }, [routeKey]);

  useEffect(() => {
    engineRef.current?.setProjection(projection);
  }, [projection]);

  useEffect(() => {
    engineRef.current?.setModel(model);
  }, [model]);

  useEffect(() => {
    engineRef.current?.resize(size.width, size.height);
  }, [size.width, size.height]);

  useFrame((_state, delta) => {
    const engine = engineRef.current;
    if (engine?.frame(delta)) invalidate();
  });

  return null;
}
