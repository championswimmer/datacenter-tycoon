import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { PerformanceMonitor } from "@react-three/drei";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { InstancedBufferAttribute, type InstancedMesh } from "three";
import {
  computeIsoCameraPose,
  distanceToFit,
  ISO_DEFAULT_YAW_DEG,
  ISO_FOV_DEG,
  ISO_PITCH_DEG,
} from "./cameraRig.js";
import { layoutPlaceholderBoxes, SPIKE_BOX_COUNT } from "./placeholderBoxes.js";
import styles from "./SceneCanvas.module.css";

export interface SceneCanvasProps {
  /** Number of placeholder boxes in the single InstancedMesh. */
  boxCount?: number;
  /**
   * Benchmark mode: render every frame (`frameloop="always"`) while slowly orbiting, so fps on a device reflects
   * the worst case rather than the idle on-demand case.
   */
  bench?: boolean;
  /** Show a tiny fps/frame-time readout (for real-device measurement). */
  showFps?: boolean;
}

const GROUND_SIZE = 600;

/**
 * #87 spike scene: ground grid + one InstancedMesh of placeholder boxes under a near-isometric perspective camera.
 * The camera rig, controls, scene controller and look all replace pieces of this in later issues.
 */
export default function SceneCanvas({
  boxCount = SPIKE_BOX_COUNT,
  bench = false,
  showFps = false,
}: SceneCanvasProps) {
  const [dprMax, setDprMax] = useState(() => (isCoarsePointer() ? 1.5 : 2));
  const [fps, setFps] = useState<string>("idle (on-demand)");
  const layout = useMemo(
    () => layoutPlaceholderBoxes({ count: boxCount, columns: 100, spacing: 2 }),
    [boxCount],
  );

  return (
    <div className={styles.canvasHost} data-testid="scene-canvas">
      <Canvas
        frameloop={bench ? "always" : "demand"}
        dpr={[1, dprMax]}
        camera={{ fov: ISO_FOV_DEG, near: 1, far: 3000 }}
        gl={{ antialias: true, powerPreference: "high-performance" }}
      >
        <PerformanceMonitor onDecline={() => setDprMax(1)} />
        <color attach="background" args={["#bfe3ff"]} />
        <hemisphereLight args={["#e6f4ff", "#7fae6a", 1.1]} />
        <directionalLight color="#fff1d0" intensity={2.2} position={[120, 200, 80]} />
        <IsoCamera orbit={bench} extent={layout.halfExtent.x * 2} />
        <Ground />
        <PlaceholderBoxes layout={layout} count={boxCount} />
        {showFps && <FpsProbe onSample={setFps} />}
      </Canvas>
      {showFps && <output className={styles.fps}>{fps}</output>}
    </div>
  );
}

function isCoarsePointer(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(pointer: coarse)").matches
    : false;
}

function IsoCamera({ orbit, extent }: { orbit: boolean; extent: number }) {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const distance = distanceToFit(extent * 0.9);

  const place = (yawDeg: number) => {
    const pose = computeIsoCameraPose({
      target: [0, 0, 0],
      yawDeg,
      pitchDeg: ISO_PITCH_DEG,
      distance,
    });
    camera.position.set(...pose.position);
    camera.lookAt(...pose.target);
    camera.updateMatrixWorld();
  };

  useLayoutEffect(() => {
    place(ISO_DEFAULT_YAW_DEG);
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `place` closes over stable camera + distance
  }, [camera, distance, invalidate]);

  useFrame(({ clock }) => {
    if (orbit) place(ISO_DEFAULT_YAW_DEG + clock.elapsedTime * 8);
  });

  return null;
}

function Ground() {
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
        <planeGeometry args={[GROUND_SIZE, GROUND_SIZE]} />
        <meshLambertMaterial color="#9bd37a" />
      </mesh>
      <gridHelper args={[GROUND_SIZE, GROUND_SIZE / 2, "#6faa55", "#82bd68"]} />
    </group>
  );
}

function PlaceholderBoxes({
  layout,
  count,
}: {
  layout: ReturnType<typeof layoutPlaceholderBoxes>;
  count: number;
}) {
  const meshRef = useRef<InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    (mesh.instanceMatrix.array as Float32Array).set(layout.matrices);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor = new InstancedBufferAttribute(layout.colors, 3);
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [layout, invalidate]);

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]} frustumCulled>
      <boxGeometry args={[1, 1, 1]} />
      <meshLambertMaterial />
    </instancedMesh>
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
