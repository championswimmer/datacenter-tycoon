/**
 * Ambient server hum scaled by zoom level and activity (#146). The shared `AmbientEngine` has one hum whose loudness and
 * brightness follow `setUsage(load, scale)`. In 3D the same hum gets quieter the further the camera is from the racks
 * (world map ≪ district < hall, and within a scene the closer the louder) and louder with the number of active racks in
 * view.
 */
import type { SceneBounds, SceneId } from "../engine/types";

/** Base loudness of a scene: far away you hear a distant murmur, inside the hall the full hum. */
export const SCENE_HUM: Readonly<Record<SceneId, number>> = { world: 0.3, district: 0.6, hall: 1 };

/** 0 when the camera is at its closest allowed distance, 1 at the furthest. */
export function zoomFraction(distance: number, bounds: Pick<SceneBounds, "minDistance" | "maxDistance">): number {
  const span = bounds.maxDistance - bounds.minDistance;
  if (!(span > 0)) return 0;
  return Math.min(1, Math.max(0, (distance - bounds.minDistance) / span));
}

export interface HumInput {
  scene: SceneId;
  /** `zoomFraction` of the camera. */
  zoom: number;
  /** Racks currently active (serving load) in what the player is looking at. */
  activeRacks: number;
  /** All racks there; load is the active share. */
  totalRacks: number;
}

export interface HumParams {
  /** 0..1, brightness / loudness input of `AmbientEngine.setUsage`. */
  load: number;
  /** "Servers" input of `AmbientEngine.setUsage` (adds loudness and brightness). */
  scale: number;
}

/** Hum parameters for the current view. Quantised so tiny camera moves do not retrigger the audio graph. */
export function humFor(input: HumInput): HumParams {
  const closeness = 1 - input.zoom * 0.6; // closest 1.0, furthest 0.4
  const gain = SCENE_HUM[input.scene] * closeness;
  const share = input.totalRacks > 0 ? input.activeRacks / input.totalRacks : 0;
  const quantise = (value: number, step: number): number => Math.round(value / step) * step;
  return { load: quantise(share * gain, 0.05), scale: quantise(input.activeRacks * gain, 1) };
}

export interface AmbientOps {
  setUsage(load: number, scale: number): void;
}

/** Pushes `humFor` to the ambient engine, only when it changed and only while the player has ambient sound on. */
export class AmbientHum {
  private last = "";
  constructor(private readonly ambient: AmbientOps) {}

  update(input: HumInput, settings: { master: boolean; ambient: boolean }): HumParams | null {
    if (!settings.master || !settings.ambient) {
      this.last = "";
      return null; // `AmbientEngine.updateVolume` would un-mute a stopped hum
    }
    const params = humFor(input);
    const key = `${params.load}|${params.scale}`;
    if (key === this.last) return params;
    this.last = key;
    this.ambient.setUsage(params.load, params.scale);
    return params;
  }

  /** Forget the last value (the shared audio events just wrote their own usage). */
  invalidate(): void {
    this.last = "";
  }
}
