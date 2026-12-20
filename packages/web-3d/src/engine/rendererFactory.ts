/**
 * Renderer factory — the ONLY module that constructs or configures the `WebGLRenderer` (#90).
 *
 * Keeping construction here means a future WebGPU renderer swaps in at one place. The R3F `<Canvas gl={...}>` prop
 * is given `createRenderer`, and `applyRendererSettings` is re-applied from `onCreated` because R3F installs its own
 * defaults (ACES tone mapping) after a custom `gl` factory returns.
 *
 * ## Decisions
 * - **Colour**: linear working space, `SRGBColorSpace` output (three default with `ColorManagement` enabled).
 * - **Tone mapping: Khronos PBR Neutral** (revised in the look epic, #150; it started as AgX). ACES skews hues (blues go
 *   purple, oranges go yellow/white) and AgX rolls everything toward grey — both wreck a flat, saturated, sunny palette whose
 *   swatches are meant to read as themselves. Neutral is linear below ~0.8 and only compresses highlights, so lit palette
 *   colours come out as authored; the colour-grading LUT (`look/lut.ts`) adds the last bit of contrast and warm/cool split
 *   toning. When the post-processing chain runs, its `ToneMapping` effect uses the same operator (`ToneMappingMode.NEUTRAL`)
 *   and `LookRig` calls `setToneMappingOwner("postprocessing")` so it is applied exactly once; on the low tier (no composer)
 *   the renderer applies it directly.
 * - **Shadows**: `PCFShadowMap`. `PCFSoftShadowMap` was removed in the three version we pin (it warns and falls back);
 *   `PCFShadowMap` is now the soft-filtered one.
 * - **DPR**: capped at 2 on desktop, 1.5 on coarse-pointer (mobile) devices; an adaptive hook steps it down when the
 *   frame rate drops (`adaptiveDpr.ts`).
 */
import {
  NeutralToneMapping,
  NoToneMapping,
  PCFShadowMap,
  SRGBColorSpace,
  WebGLRenderer,
  type WebGLRendererParameters,
} from "three";
import { ContextLossGuard, type ContextLossOptions } from "./contextLoss.js";

export const RENDERER_TONE_MAPPING = NeutralToneMapping;
export const RENDERER_SHADOW_MAP_TYPE = PCFShadowMap;

/** Pixel-ratio ceilings (#90). */
export const DPR_CAP_DESKTOP = 2;
export const DPR_CAP_MOBILE = 1.5;
export const DPR_MIN = 1;

type ToneMappingOwner = "renderer" | "postprocessing";
let toneMappingOwner: ToneMappingOwner = "renderer";

/** The post-processing chain (#150) calls this so tone mapping is applied exactly once, last. */
export function setToneMappingOwner(owner: ToneMappingOwner): void {
  toneMappingOwner = owner;
}

/** True on touch-first devices (phones/tablets), which get the lower DPR cap and start on lower quality. */
export function isCoarsePointerDevice(win: Pick<Window, "matchMedia"> | undefined = globalThis.window): boolean {
  if (!win || typeof win.matchMedia !== "function") return false;
  return win.matchMedia("(pointer: coarse)").matches;
}

export function dprCapFor(coarsePointer: boolean): number {
  return coarsePointer ? DPR_CAP_MOBILE : DPR_CAP_DESKTOP;
}

/** Device pixel ratio clamped into `[DPR_MIN, cap]`. */
export function clampDpr(dpr: number, cap: number): number {
  if (!Number.isFinite(dpr)) return DPR_MIN;
  return Math.min(Math.max(dpr, DPR_MIN), Math.max(DPR_MIN, cap));
}

/**
 * Maps a drei `PerformanceMonitor` factor (0 = struggling, 1 = comfortable) to a pixel ratio between `min` and `cap`,
 * quantised to `step` so small fluctuations do not resize the drawing buffer.
 */
export function dprForFactor(factor: number, cap: number, min = DPR_MIN, step = 0.25): number {
  const f = Math.min(1, Math.max(0, Number.isFinite(factor) ? factor : 1));
  const hi = Math.max(min, cap);
  const raw = min + (hi - min) * f;
  const quantised = Math.round(raw / step) * step;
  return Math.min(hi, Math.max(min, quantised));
}

export interface WebGL2Support {
  supported: boolean;
  reason?: string;
}

/** Feature-detects WebGL2 on a throw-away canvas and releases its context immediately. */
export function detectWebGL2(doc: Pick<Document, "createElement"> | undefined = globalThis.document): WebGL2Support {
  if (!doc) return { supported: false, reason: "No document available" };
  try {
    const canvas = doc.createElement("canvas") as HTMLCanvasElement;
    const gl = canvas.getContext("webgl2") as WebGL2RenderingContext | null;
    if (!gl) return { supported: false, reason: "This browser or device does not provide WebGL 2" };
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return { supported: true };
  } catch (error) {
    return { supported: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** Colour management, tone mapping and shadow settings. Idempotent; safe to call again from `onCreated`. */
export function applyRendererSettings(renderer: WebGLRenderer): void {
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = toneMappingOwner === "renderer" ? RENDERER_TONE_MAPPING : NoToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = RENDERER_SHADOW_MAP_TYPE;
}

const guards = new WeakMap<WebGLRenderer, ContextLossGuard>();

/** The context-loss guard attached to a renderer built by `createRenderer`. */
export function getContextLossGuard(renderer: WebGLRenderer): ContextLossGuard | undefined {
  return guards.get(renderer);
}

export interface CreateRendererOptions {
  contextLoss?: ContextLossOptions;
}

/**
 * Builds the renderer: WebGL2, `high-performance` GPU preference, colour management and shadow settings applied, and a
 * `ContextLossGuard` attached to its canvas. Usable as R3F's `gl` factory.
 */
export function createRenderer(
  params: WebGLRendererParameters,
  options: CreateRendererOptions = {},
): WebGLRenderer {
  const renderer = new WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
    ...params,
  });
  applyRendererSettings(renderer);
  const canvas = renderer.domElement;
  guards.set(
    renderer,
    new ContextLossGuard(canvas, renderer, {
      log: (message) => console.warn(`[web-3d] ${message}`),
      ...options.contextLoss,
    }),
  );
  return renderer;
}

/** Disposes the guard (listeners, timers) and the renderer. */
export function disposeRenderer(renderer: WebGLRenderer): void {
  guards.get(renderer)?.dispose();
  guards.delete(renderer);
  renderer.dispose();
}
