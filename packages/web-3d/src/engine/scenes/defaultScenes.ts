import type { SceneModule, SceneModuleFactories } from "../sceneModule.js";
import { createBenchScene } from "./benchScene.js";
import { createHallScene } from "../../scenes/hall/hallScene.js";
import { createPlaceholderScene, DISTRICT_SPEC, WORLD_SPEC } from "./placeholderScene.js";

export interface DefaultSceneOptions {
  /** `?bench=1`: the world scene shows the 5k-box performance scene instead of the placeholder. */
  bench?: boolean;
}

/** The scene registry. Later epics swap these factories for the real world / district / hall modules. */
export function createDefaultSceneFactories(options: DefaultSceneOptions = {}): SceneModuleFactories {
  return {
    world: options.bench ? () => createBenchScene() : () => createPlaceholderScene(WORLD_SPEC),
    district: () => createPlaceholderScene(DISTRICT_SPEC),
    hall: () => createHallScene() as unknown as SceneModule,
  };
}
