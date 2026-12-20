import type { SceneModuleFactories } from "../sceneModule.js";
import { createBenchScene } from "./benchScene.js";
import { createPlaceholderScene, DISTRICT_SPEC, HALL_SPEC, WORLD_SPEC } from "./placeholderScene.js";

export interface DefaultSceneOptions {
  /** `?bench=1`: the world scene shows the 5k-box performance scene instead of the placeholder. */
  bench?: boolean;
}

/** The scene registry. Later epics swap these factories for the real world / district / hall modules. */
export function createDefaultSceneFactories(options: DefaultSceneOptions = {}): SceneModuleFactories {
  return {
    world: options.bench ? () => createBenchScene() : () => createPlaceholderScene(WORLD_SPEC),
    district: () => createPlaceholderScene(DISTRICT_SPEC),
    hall: () => createPlaceholderScene(HALL_SPEC),
  };
}
