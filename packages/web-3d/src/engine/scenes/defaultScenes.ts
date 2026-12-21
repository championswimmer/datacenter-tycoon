import type { SceneModule, SceneModuleFactories } from "../sceneModule.js";
import { createBenchScene } from "./benchScene.js";
import { interactionStore } from "../../interaction/interactionStore.js";
import { createDistrictScene } from "../../scenes/district/districtScene.js";
import { createHallScene } from "../../scenes/hall/hallScene.js";
import { createWorldScene } from "../../scenes/world/worldScene.js";

export interface DefaultSceneOptions {
  /** `?bench=1`: the world scene shows the 5k-box performance scene instead of the world map. */
  bench?: boolean;
}

/** The scene registry. Later epics swap these factories for the real world / district / hall modules. */
export function createDefaultSceneFactories(options: DefaultSceneOptions = {}): SceneModuleFactories {
  return {
    world: options.bench ? () => createBenchScene() : () => createWorldScene() as unknown as SceneModule,
    district: () => createDistrictScene({ overview: () => interactionStore.get().move !== null }) as unknown as SceneModule,
    hall: () => createHallScene() as unknown as SceneModule,
  };
}
