import type { Projection, SceneRoute } from "../engine/types.js";
import { navigateToScene } from "../engine/routes.js";
import styles from "./SceneNav.module.css";

export interface SceneNavProps {
  route: SceneRoute;
  projection: Projection;
  onProjectionChange: (projection: Projection) => void;
}

/** Where the player is, with a way back to the world map and the camera projection setting (#91). */
export function sceneTitle(route: SceneRoute): string {
  switch (route.scene) {
    case "world":
      return "World";
    case "district":
      return `Region ${route.regionId}`;
    case "hall":
      return `Datacenter ${route.datacenterId}`;
  }
}

export function SceneNav({ route, projection, onProjectionChange }: SceneNavProps) {
  return (
    <nav className={styles.nav} aria-label="Scene">
      {route.scene !== "world" && (
        <button type="button" className={styles.button} onClick={() => navigateToScene({ scene: "world" })}>
          ← World
        </button>
      )}
      <span className={styles.title} data-testid="scene-title" aria-current="page">
        {sceneTitle(route)}
      </span>
      <button
        type="button"
        className={styles.button}
        aria-pressed={projection === "orthographic"}
        onClick={() => onProjectionChange(projection === "orthographic" ? "perspective" : "orthographic")}
      >
        {projection === "orthographic" ? "Orthographic" : "Perspective"}
      </button>
    </nav>
  );
}
