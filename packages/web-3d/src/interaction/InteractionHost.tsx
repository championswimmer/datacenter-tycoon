import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type { RenderModel } from "../model/types";
import { navigateToScene } from "../engine/routes";
import { requestBuildDatacenter } from "../scenes/district/districtEvents";
import { subscribeActiveEngine } from "./engineRegistry";
import { InteractionController } from "./interactionController";
import { interactionStore } from "./interactionStore";

/**
 * Mounts the `InteractionController` inside the R3F tree (it needs the canvas element, the scene and `invalidate`).
 * Renders nothing; the engine arrives through the engine registry because `SceneHost` owns its lifetime.
 */
export function InteractionHost({ model }: { model: RenderModel | undefined }) {
  const scene = useThree((state) => state.scene);
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  const controllerRef = useRef<InteractionController | null>(null);
  const modelRef = useRef(model);
  modelRef.current = model;

  useEffect(() => {
    let controller: InteractionController | null = null;
    const unsubscribe = subscribeActiveEngine((engine) => {
      controller?.dispose();
      controller = null;
      controllerRef.current = null;
      if (!engine) return;
      controller = new InteractionController({
        engine,
        domElement: gl.domElement,
        scene,
        store: interactionStore,
        actions: { navigate: (route) => navigateToScene(route), requestBuild: requestBuildDatacenter },
        invalidate,
      });
      controller.setModel(modelRef.current);
      controllerRef.current = controller;
    });
    return () => {
      unsubscribe();
      controller?.dispose();
      controllerRef.current = null;
    };
  }, [gl, scene, invalidate]);

  useEffect(() => {
    controllerRef.current?.setModel(model);
  }, [model]);

  // Scene swaps and animations land in rendered frames; re-plan there (the plan signature makes this near-free).
  useFrame(() => controllerRef.current?.sync());
  return null;
}
