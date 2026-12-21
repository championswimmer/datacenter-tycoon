/**
 * N8AO disposal fix. `@react-three/postprocessing` builds a new `N8AOPostPass` whenever the camera object changes (the
 * district and hall are orthographic, the world map is perspective, so every scene change swaps it) and disposes the old
 * one with `Pass.dispose()`. Three things survived that, one GPU texture per camera swap in
 * `renderer.info.memory.textures` (caught by `perf:budgets`' leak check):
 *
 * 1. Helpers that own GPU resources behind their own `dispose()`: the depth-mip atlas render target, the half-res depth
 *    down-sample target and the materials of the full-screen quads.
 * 2. Stale uniform references. N8AO builds its quad materials from shared shader objects (`{...EffectCompositer}` is a
 *    shallow copy: every pass's material uses the *same* `uniforms` objects), so the last pass to render leaves its
 *    render-target textures in them. The next pass's draw uploads that stale texture again, which re-creates the GPU
 *    texture of the already disposed pass for good. They are cleared here, after the pass's own textures are freed.
 *
 * `patchN8aoDispose` is passed as the `ref` of `<N8AO>`: it makes the pass's `dispose()` release these first.
 *
 * Explicit on purpose: the pass also holds the `renderer`, the scene, the camera and the composer's shared depth texture
 * (`depthTexture`), none of which it owns, so "dispose everything that has a dispose()" would tear the renderer down.
 */

type Disposable = { dispose?: () => void };
interface Uniforms {
  [name: string]: { value: unknown } | undefined;
}
type Quad = { material?: Disposable & { uniforms?: Uniforms } } | null | undefined;
interface Target extends Disposable {
  texture?: unknown;
  textures?: unknown[];
  depthTexture?: Disposable | null;
}

/** Full-screen quads (and the transparency depth-copy pass) the pass builds; their geometry is a shared singleton, so only the material is freed. */
const QUAD_KEYS = [
  "accumulationQuad",
  "copyQuad",
  "depthCopyPass",
  "depthDownsampleQuad",
  "effectCompositerQuad",
  "effectShaderQuad",
  "poissonBlurQuad",
] as const;

/** Render targets the pass owns (the stock `Pass.dispose()` frees most of them; `depthDownsampleTarget` is a compat subclass it also frees). */
const TARGET_KEYS = [
  "accumulationRenderTarget",
  "depthDownsampleTarget",
  "outputTargetInternal",
  "readTargetInternal",
  "transparencyRenderTargetDWFalse",
  "transparencyRenderTargetDWTrue",
  "writeTargetInternal",
] as const;

type N8aoPassLike = Record<string, unknown> & { dispose?: () => void };

/** The textures this pass allocated (never the composer's shared `depthTexture`). */
function ownedTextures(props: N8aoPassLike): Set<unknown> {
  const owned = new Set<unknown>();
  if (props.bluenoise) owned.add(props.bluenoise);
  for (const key of TARGET_KEYS) {
    const target = props[key] as Target | null | undefined;
    if (!target) continue;
    if (target.texture) owned.add(target.texture);
    for (const texture of target.textures ?? []) owned.add(texture);
    if (target.depthTexture) owned.add(target.depthTexture);
  }
  const atlas = props.depthMipAtlas as { target?: Target | null } | null | undefined;
  if (atlas?.target?.texture) owned.add(atlas.target.texture);
  return owned;
}

function quadsOf(props: N8aoPassLike): Quad[] {
  const quads = QUAD_KEYS.map((key) => props[key] as Quad);
  quads.push((props.depthMipAtlas as { quad?: Quad } | null | undefined)?.quad);
  return quads;
}

/** Frees what `Pass.dispose()` leaves behind. Safe to run more than once. */
export function releaseN8aoResources(pass: object): void {
  const props = pass as N8aoPassLike;
  const owned = ownedTextures(props);
  const quads = quadsOf(props);

  // The shared uniform objects must not keep pointing at textures that are about to be freed.
  for (const quad of quads) {
    const uniforms = quad?.material?.uniforms;
    if (!uniforms) continue;
    for (const uniform of Object.values(uniforms)) {
      if (uniform && owned.has(uniform.value)) uniform.value = null;
    }
  }

  for (const key of TARGET_KEYS) {
    const target = props[key] as Target | null | undefined;
    target?.depthTexture?.dispose?.();
    target?.dispose?.();
  }
  (props.bluenoise as Disposable | null | undefined)?.dispose?.();
  (props.depthMipAtlas as { releaseTarget?: () => void } | null | undefined)?.releaseTarget?.();
  for (const quad of quads) quad?.material?.dispose?.();
}

const patched = new WeakSet<object>();

/** Makes `pass.dispose()` also release those helpers. Idempotent; `null` (the ref callback of an unmount) is ignored. */
export function patchN8aoDispose(pass: (object & { dispose?: () => void }) | null): void {
  if (!pass || patched.has(pass)) return;
  patched.add(pass);
  const original = pass.dispose?.bind(pass);
  pass.dispose = () => {
    releaseN8aoResources(pass);
    original?.();
  };
}
