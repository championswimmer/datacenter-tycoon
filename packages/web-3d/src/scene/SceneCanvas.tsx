import { Canvas, useFrame } from "@react-three/fiber";
import { PerformanceMonitor } from "@react-three/drei";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WebGLRenderer } from "three";
import { AssetLoader, createGltfBackend } from "../engine/assetLoader.js";
import type { Engine } from "../engine/engine.js";
import { DebugProbe } from "./DebugProbe.js";
import { LoadingOverlay } from "../engine/LoadingOverlay.js";
import { SceneHost } from "../engine/SceneHost.js";
import { useRenderModel } from "../model/useRenderModel.js";
import { setActiveEngine } from "../interaction/engineRegistry.js";
import { InteractionHost } from "../interaction/InteractionHost.js";
import { LabelsHost } from "../labels/LabelsHost.js";
import { Audio3dHost } from "../audio/Audio3dHost.js";
import {
  applyRendererSettings,
  createRenderer,
  detectWebGL2,
  getContextLossGuard,
} from "../engine/rendererFactory.js";
import { createDefaultSceneFactories } from "../engine/scenes/defaultScenes.js";
import { LookRig } from "../look/LookRig.js";
import type { SimClock } from "../look/lookController.js";
import { withShadowFlagsFactories } from "../look/shadows.js";
import { useQuality } from "../look/useQuality.js";
import type { Projection, SceneRoute } from "../engine/types.js";
import styles from "./SceneCanvas.module.css";

export interface SceneCanvasProps {
  route: SceneRoute;
  projection: Projection;
  /**
   * Benchmark mode (`?bench=1`): the world scene is the 5k-box performance scene, the camera orbits and every frame is
   * rendered (`frameloop="always"`), so fps on a device reflects the worst case rather than the idle on-demand case.
   */
  bench?: boolean;
  /** Show a tiny fps/frame-time readout (for real-device measurement). */
  showFps?: boolean;
  /** `?debug=1`: expose `window.__web3d = { engine, gl }` and `window.__web3dProbe` (per-frame renderer.info) for headless tests. */
  debug?: boolean;
}

type ContextStatus = "ok" | "recovering" | "failed";

/** Remount budget for unrecoverable context loss: more than this many within the window shows an error instead. */
const MAX_REMOUNTS = 3;
const REMOUNT_WINDOW_MS = 60_000;
const BENCH_ORBIT_DEG_PER_SEC = 8;

/**
 * Canvas host: R3F `<Canvas frameloop="demand">` + the engine (`SceneHost`), loading overlay, transition fade cover and
 * WebGL2 / context-loss handling. All three.js objects live in the engine; this component only wires props.
 */
export default function SceneCanvas({ route, projection, bench = false, showFps = false, debug = false }: SceneCanvasProps) {
  const model = useRenderModel();
  const webgl2 = useMemo(() => detectWebGL2(), []);
  const quality = useQuality();
  const { dpr, onPerformanceChange, onFrame, settings: qualitySettings, look, reducedMotion } = quality;
  const sim = useRef<SimClock>({ tick: 0, subtick: 0, running: false });
  sim.current = { tick: model.tick, subtick: model.subtick, running: !model.game.paused && model.game.speed > 0 };
  const [fps, setFps] = useState<string>("idle (on-demand)");
  const [assets, setAssets] = useState<AssetLoader | null>(null);
  const [canvasKey, setCanvasKey] = useState(0);
  const [contextStatus, setContextStatus] = useState<ContextStatus>("ok");
  const rendererRef = useRef<WebGLRenderer | null>(null);
  const fadeRef = useRef<HTMLDivElement>(null);
  const exitHintRef = useRef<HTMLDivElement>(null);
  const unsubscribeGuard = useRef<(() => void) | null>(null);
  const remounts = useRef<number[]>([]);
  // Every scene gets sensible castShadow/receiveShadow flags (look/shadows.ts) without knowing about the look epic.
  const factories = useMemo(() => withShadowFlagsFactories(createDefaultSceneFactories({ bench })), [bench]);

  // The loader is created in an effect (not during render) so React StrictMode's mount/unmount/mount cycle is safe.
  useEffect(() => {
    const loader = new AssetLoader(createGltfBackend({ getRenderer: () => rendererRef.current }));
    setAssets(loader);
    return () => {
      setAssets(null);
      loader.dispose();
    };
  }, []);

  useEffect(
    () => () => {
      unsubscribeGuard.current?.();
    },
    [],
  );

  const onFade = useCallback((opacity: number) => {
    const el = fadeRef.current;
    if (!el) return;
    el.style.opacity = String(opacity);
    el.style.visibility = opacity > 0 ? "visible" : "hidden";
  }, []);

  // Zooming out past the furthest zoom in the hall leaves for the region: show a hint while the player is overshooting.
  const onZoomOutProgress = useCallback((progress: number) => {
    const el = exitHintRef.current;
    if (!el) return;
    el.style.opacity = String(Math.min(1, progress * 1.5));
    el.style.visibility = progress > 0 ? "visible" : "hidden";
  }, []);

  const onEngine = useCallback(
    (engine: Engine | null) => {
      setActiveEngine(engine); // the interaction layer and HUD read the live engine from the registry (#141)
      if (!debug) return;
      const win = window as unknown as { __web3d?: unknown };
      win.__web3d = engine ? { engine, gl: rendererRef.current, assets } : undefined;
    },
    [debug, assets],
  );

  const handleCreated = useCallback(({ gl }: { gl: WebGLRenderer }) => {
    rendererRef.current = gl;
    // R3F installs its own tone mapping after a custom `gl` factory returns; re-apply ours (single source of truth).
    applyRendererSettings(gl);
    unsubscribeGuard.current?.();
    unsubscribeGuard.current =
      getContextLossGuard(gl)?.subscribe((event) => {
        if (event === "lost") setContextStatus("recovering");
        else if (event === "restored") setContextStatus("ok");
        else if (event === "unrecoverable") {
          const now = Date.now();
          remounts.current = remounts.current.filter((t) => now - t < REMOUNT_WINDOW_MS);
          if (remounts.current.length >= MAX_REMOUNTS) {
            setContextStatus("failed");
            return;
          }
          remounts.current.push(now);
          // Fresh canvas + renderer, no page reload: game state, route and camera prefs all survive.
          setCanvasKey((key) => key + 1);
          setContextStatus("ok");
        }
      }) ?? null;
  }, []);

  if (!webgl2.supported) {
    return (
      <div className={styles.canvasHost} data-testid="scene-canvas">
        <div className={styles.notice} role="alert">
          <strong>3D view unavailable</strong>
          <span>{webgl2.reason ?? "WebGL 2 is required."} Try a different browser, or use the 2D client.</span>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.canvasHost} data-testid="scene-canvas">
      {assets && (
        <Canvas
          key={canvasKey}
          frameloop={bench ? "always" : "demand"}
          dpr={dpr}
          gl={createRenderer as never}
          onCreated={handleCreated}
        >
          <PerformanceMonitor onChange={onPerformanceChange} />
          <FrameTicker onFrame={onFrame} />
          <SceneHost
            route={route}
            model={model}
            projection={projection}
            assets={assets}
            factories={factories}
            orbitDegPerSec={bench ? BENCH_ORBIT_DEG_PER_SEC : undefined}
            onFade={onFade}
            onZoomOutProgress={onZoomOutProgress}
            onEngine={onEngine}
            onError={(error) => console.warn("[web-3d] scene error", error)}
          />
          <InteractionHost model={model} />
          <LookRig settings={qualitySettings} dayNight={look.dayNight} reducedMotion={reducedMotion} sim={sim} />
          {showFps && <FpsProbe onSample={setFps} />}
          {debug && <DebugProbe />}
        </Canvas>
      )}
      <LabelsHost model={model} />
      <Audio3dHost model={model} />
      <div ref={fadeRef} className={styles.fade} aria-hidden="true" data-testid="scene-fade" />
      <div ref={exitHintRef} className={styles.exitHint} aria-hidden="true" data-testid="zoom-out-hint">
        Keep zooming out to leave the datacenter
      </div>
      {assets && <LoadingOverlay assets={assets} />}
      {showFps && <output className={styles.fps}>{fps}</output>}
      {contextStatus === "recovering" && (
        <div className={styles.notice} role="status">
          Graphics context lost — recovering…
        </div>
      )}
      {contextStatus === "failed" && (
        <div className={styles.notice} role="alert">
          <strong>The graphics context could not be recovered.</strong>
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      )}
    </div>
  );
}

/** Counts rendered frames and reports "fps · ms" twice a second. Only mounted when `showFps` is set. */
function FpsProbe({ onSample }: { onSample: (text: string) => void }) {
  const frames = useRef(0);
  const last = useRef(performance.now());
  useFrame(() => {
    frames.current += 1;
    const now = performance.now();
    const elapsed = now - last.current;
    if (elapsed >= 500) {
      const fps = (frames.current * 1000) / elapsed;
      onSample(`${fps.toFixed(0)} fps · ${(elapsed / frames.current).toFixed(1)} ms`);
      frames.current = 0;
      last.current = now;
    }
  });
  return null;
}

/** Feeds frame timestamps to the quality governor so on-demand idle gaps are not mistaken for slow frames. */
function FrameTicker({ onFrame }: { onFrame: (nowMs: number) => void }) {
  useFrame(() => onFrame(performance.now()));
  return null;
}
