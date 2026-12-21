import type { DatacenterId, RegionId } from "@datacenter-tycoon/game-logic";
import { selectDatacenter, selectRegionById } from "@datacenter-tycoon/web/store/selectors";
import { useSelector } from "@datacenter-tycoon/web/store/storeContext";
import type { Projection, SceneRoute } from "../engine/types.js";
import { navigateToScene } from "../engine/routes.js";
import styles from "./SceneNav.module.css";

export interface SceneNavProps {
  route: SceneRoute;
  projection: Projection;
  onProjectionChange: (projection: Projection) => void;
}

export interface SceneNames {
  /** `City · Region name`, the way the 2D region panel and the district panel label a region. */
  regionLabel?: string | undefined;
  /** The datacenter's display name (`Datacenter.name`), as the 2D datacenter list shows it. */
  datacenterName?: string | undefined;
}

/** Where the player is: display names, never raw ids (ids are only a fallback for entities that do not exist). */
export function sceneTitle(route: SceneRoute, names: SceneNames = {}): string {
  switch (route.scene) {
    case "world":
      return "World";
    case "district":
      return names.regionLabel ?? `Region ${route.regionId}`;
    case "hall":
      return names.datacenterName ?? `Datacenter ${route.datacenterId}`;
  }
}

function useSceneTitle(route: SceneRoute): string {
  const regionLabel = useSelector((state) => {
    if (route.scene !== "district") return undefined;
    const region = selectRegionById(state, route.regionId as RegionId);
    return region ? `${region.city} · ${region.name}` : undefined;
  });
  const datacenterName = useSelector((state) =>
    route.scene === "hall" ? selectDatacenter(state, route.datacenterId as DatacenterId)?.name : undefined,
  );
  return sceneTitle(route, { regionLabel, datacenterName });
}

/** Where the player is, with a way back to the world map and (world map only) the camera projection setting (#91). */
export function SceneNav({ route, projection, onProjectionChange }: SceneNavProps) {
  const title = useSceneTitle(route);
  return (
    <nav className={styles.nav} aria-label="Scene">
      {route.scene !== "world" && (
        <button type="button" className={styles.button} onClick={() => navigateToScene({ scene: "world" })}>
          ← World
        </button>
      )}
      <span className={styles.title} data-testid="scene-title" aria-current="page">
        {title}
      </span>
      {/* The region view and the datacenter hall are always orthographic, so the projection choice only exists on the world map. */}
      {route.scene === "world" && (
        <button
          type="button"
          className={`${styles.button} ${styles.projectionButton}`}
          aria-pressed={projection === "orthographic"}
          onClick={() => onProjectionChange(projection === "orthographic" ? "perspective" : "orthographic")}
        >
          {projection === "orthographic" ? "Orthographic" : "Perspective"}
        </button>
      )}
    </nav>
  );
}
