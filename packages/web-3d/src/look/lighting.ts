/**
 * The one lighting setup every scene shares (#149): a `HemisphereLight` (sky / ground tint, which also gives shadows their
 * cool blue fill), ONE shadow-casting `DirectionalLight` sun whose orthographic shadow frustum is fitted to the visible
 * ground area (follows the camera target and zoom, texel-snapped so shadows do not shimmer), soft PCF shadows and the sky
 * background colour. There is exactly one shadow map in the whole app.
 *
 * `LightingRig` is plain TypeScript; `LookRig.tsx` is the thin R3F wrapper that owns an instance per canvas.
 */
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  SRGBColorSpace,
  Vector3,
  type Camera,
  type OrthographicCamera,
  type PerspectiveCamera,
  type Scene,
} from "three";
import { glassUniforms } from "../render/glass";
import type { Rgb, SkyState } from "./dayNight";
import { fitSunFrustum, footprintRadius } from "./sunFit";

/** Tallest thing that should still cast a shadow into view (cooling towers, trees on hills). */
export const CASTER_HEIGHT = 48;
const SHADOW_BIAS = -0.0003;

function setSrgb(target: Color, rgb: Rgb): Color {
  return target.setRGB(rgb[0], rgb[1], rgb[2], SRGBColorSpace);
}

export interface GroundView {
  focus: [number, number, number];
  radius: number;
}

const scratchPos = new Vector3();
const scratchDir = new Vector3();

/** Where `camera` looks on the ground plane and how big a disc covers what it sees. */
export function groundViewOf(camera: Camera, aspect: number): GroundView {
  camera.updateMatrixWorld();
  camera.getWorldPosition(scratchPos);
  camera.getWorldDirection(scratchDir);
  const t = scratchDir.y < -0.05 ? -scratchPos.y / scratchDir.y : 120;
  const focus: [number, number, number] = [scratchPos.x + scratchDir.x * t, 0, scratchPos.z + scratchDir.z * t];
  const perspective = camera as PerspectiveCamera;
  const ortho = camera as OrthographicCamera;
  const halfHeight = ortho.isOrthographicCamera
    ? (ortho.top - ortho.bottom) / 2 / Math.max(ortho.zoom, 1e-3)
    : t * Math.tan((perspective.fov * Math.PI) / 360);
  const pitch = Math.asin(Math.min(1, Math.max(0, -scratchDir.y)));
  return { focus, radius: footprintRadius({ halfHeight, aspect, pitch }) };
}

export class LightingRig {
  readonly hemisphere = new HemisphereLight("#ffffff", "#ffffff", 1);
  readonly sun = new DirectionalLight("#ffffff", 1);
  private readonly background = new Color("#8ccbff");
  private attachedTo: Scene | null = null;
  private previousBackground: Scene["background"] = null;
  private mapSize = 0;

  constructor(shadowMapSize = 2048) {
    this.sun.name = "look-sun";
    this.hemisphere.name = "look-hemisphere";
    this.sun.castShadow = true;
    this.sun.shadow.bias = SHADOW_BIAS;
    // PCFShadowMap is the soft-filtered one in this three version; the radius widens the penumbra.
    this.sun.shadow.radius = 3;
    this.sun.shadow.blurSamples = 8;
    this.setShadowMapSize(shadowMapSize);
  }

  get shadowMapSize(): number {
    return this.mapSize;
  }

  attach(scene: Scene): void {
    if (this.attachedTo === scene) return;
    this.detach();
    this.attachedTo = scene;
    this.previousBackground = scene.background;
    scene.background = this.background;
    scene.add(this.hemisphere, this.sun, this.sun.target);
  }

  detach(): void {
    const scene = this.attachedTo;
    if (!scene) return;
    scene.remove(this.hemisphere, this.sun, this.sun.target);
    if (scene.background === this.background) scene.background = this.previousBackground;
    this.attachedTo = null;
  }

  /** Resizes the (single) shadow map. The old render target is released; three recreates it on the next render. */
  setShadowMapSize(size: number): void {
    if (size === this.mapSize) return;
    this.mapSize = size;
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
  }

  /** Sky tint, sun colour/intensity/direction source, hemisphere tint and background for a time of day. */
  applySky(sky: SkyState): void {
    setSrgb(this.hemisphere.color, sky.hemisphereSky);
    setSrgb(this.hemisphere.groundColor, sky.hemisphereGround);
    this.hemisphere.intensity = sky.hemisphereIntensity;
    setSrgb(this.sun.color, sky.lightColor);
    this.sun.intensity = sky.lightIntensity;
    this.sun.castShadow = sky.lightIntensity > 0.03;
    setSrgb(this.background, sky.background);
    setSrgb(glassUniforms.uGlassSky.value, sky.glassSky);
    setSrgb(glassUniforms.uGlassHorizon.value, sky.glassHorizon);
    this.direction.set(sky.lightDirection[0], sky.lightDirection[1], sky.lightDirection[2]);
  }

  private readonly direction = new Vector3(0.4, 0.8, 0.45);

  /** Fits the sun and its shadow frustum to what `camera` currently sees. Call once per rendered frame. */
  fit(camera: Camera, aspect: number): void {
    const view = groundViewOf(camera, aspect);
    const fit = fitSunFrustum({
      focus: view.focus,
      radius: view.radius,
      direction: [this.direction.x, this.direction.y, this.direction.z],
      mapSize: this.mapSize,
      casterHeight: CASTER_HEIGHT,
    });
    const shadowCamera = this.sun.shadow.camera;
    this.sun.position.set(...fit.position);
    this.sun.target.position.set(...fit.target);
    this.sun.target.updateMatrixWorld();
    if (
      shadowCamera.left !== fit.left ||
      shadowCamera.right !== fit.right ||
      shadowCamera.top !== fit.top ||
      shadowCamera.bottom !== fit.bottom ||
      shadowCamera.near !== fit.near ||
      shadowCamera.far !== fit.far
    ) {
      shadowCamera.left = fit.left;
      shadowCamera.right = fit.right;
      shadowCamera.top = fit.top;
      shadowCamera.bottom = fit.bottom;
      shadowCamera.near = fit.near;
      shadowCamera.far = fit.far;
      shadowCamera.updateProjectionMatrix();
    }
    // Normal-offset scales with the texel so thin walls neither leak light nor self-shadow at any zoom.
    this.sun.shadow.normalBias = Math.min(0.5, Math.max(0.03, fit.texel * 1.5));
  }

  dispose(): void {
    this.detach();
    this.sun.shadow.map?.dispose();
    this.sun.shadow.dispose();
    this.hemisphere.dispose();
    this.sun.dispose();
  }
}
