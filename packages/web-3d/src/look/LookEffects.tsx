import { Bloom, EffectComposer, LUT, N8AO, SMAA, TiltShift, ToneMapping } from "@react-three/postprocessing";
import { BlendFunction, KernelSize, ToneMappingMode } from "postprocessing";
import { HalfFloatType } from "three";
import type { ReactNode } from "react";
import { getGradeLut } from "./lut";
import { patchN8aoDispose } from "./n8aoDispose";
import type { QualitySettings } from "./quality";

/**
 * The post-processing chain (#150), mounted only when the quality tier asks for it. Order:
 *
 * 1. **N8AO** — ambient occlusion, a modest world-space radius (racks sit 0.3–1 m apart). Runs under both projections: the
 *    hall and the district are always orthographic, and n8ao 2.1 reads `camera.isOrthographicCamera` itself (an `ORTHO`
 *    shader define and linear depth), so there is nothing to configure. (It was once switched off for orthographic
 *    cameras as a precaution, which silently removed AO from the hall and district when #190 made them ortho-only.)
 *    Orthographic depth is linear over near..far (16 km for the district), which the AO shaders read in `highp`: the
 *    contact darkening is clean at the 1.6 m radius, no banding.
 * 2. One merged effect pass: **Bloom** (luminance threshold above anything a lit surface reaches, so only the unlit /
 *    HDR-boosted LEDs, windows and signs glow) → subtle **TiltShift** miniature blur → **ToneMapping** → **colour-grading
 *    LUT** (display-referred, so it must follow tone mapping; this is how the neutral tone mapper's muted look is lifted
 *    back to the saturated cover-art palette).
 * 3. **SMAA** — a separate pass (it needs the finished image), instead of the composer's MSAA.
 *
 * `children` are extra effects injected before tone mapping (the selection `Outline` from the interaction epic, #141).
 */

/**
 * Miniature blur, kept deliberately faint: a wide sharp band (most of the screen stays in focus) and only a light,
 * full-resolution blur toward the top and bottom edges. A narrow band with a big kernel made too much of the scene
 * unreadable.
 */
const TILT_SHIFT = {
  focusArea: 0.9,
  feather: 0.3,
  offset: 0,
  kernelSize: KernelSize.VERY_SMALL,
  resolutionScale: 1,
} as const;
export interface LookEffectsProps {
  settings: QualitySettings;
  children?: ReactNode;
}

/** Bloom only picks up luminance above this (linear HDR): lit palette surfaces stay below ~1.0, LEDs are boosted above. */
export const BLOOM_THRESHOLD = 1.05;

export function LookEffects({ settings, children }: LookEffectsProps) {
  return (
    <EffectComposer multisampling={0} frameBufferType={HalfFloatType} depthBuffer>
      <N8AO
        ref={patchN8aoDispose}
        enabled={settings.ao}
        aoRadius={1.6}
        distanceFalloff={1.2}
        intensity={2.1}
        quality={settings.aoQuality}
        halfRes={settings.aoHalfRes}
        color="#1d2c5e"
      />
      {settings.bloom ? (
        <Bloom
          mipmapBlur
          luminanceThreshold={BLOOM_THRESHOLD}
          luminanceSmoothing={0.12}
          intensity={0.9}
          radius={0.55}
          levels={5}
          resolutionScale={settings.bloomResolutionScale}
        />
      ) : (
        <></>
      )}
      {settings.tiltShift ? <TiltShift blendFunction={BlendFunction.NORMAL} {...TILT_SHIFT} /> : <></>}
      {children}
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      {settings.lut ? <LUT lut={getGradeLut()} tetrahedralInterpolation /> : <></>}
      {settings.smaa ? <SMAA /> : <></>}
    </EffectComposer>
  );
}
