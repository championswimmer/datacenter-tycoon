/**
 * HighlightRenderer (#141): draws a `HighlightPlan` with pooled thin-box frames plus one translucent ghost rack.
 * Lives in its own group on the engine's scene (a sibling of the scene modules' roots), so scene switches and module
 * disposal never touch it; every resource is created here and freed in `dispose()`.
 */
import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Uint16BufferAttribute,
  type Material,
} from "three";
import { markShared } from "../engine/disposal";
import { getRackGeometry } from "../render/rack";
import { planSignature, type FramePlan, type GhostPlan, type HighlightPlan, type HighlightRole } from "./highlightPlan";

export const HIGHLIGHT_COLORS: Readonly<Record<HighlightRole, { color: string; opacity: number }>> = {
  hover: { color: "#ffffff", opacity: 0.75 },
  selection: { color: "#ffc93c", opacity: 1 },
  legal: { color: "#4fdc7a", opacity: 0.95 },
  illegal: { color: "#ff5a4f", opacity: 0.95 },
  buildLot: { color: "#7be0ff", opacity: 0.9 },
};

const BOX_INDICES = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 3, 2, 6, 3, 6, 7, 1, 5, 6, 1, 6, 2, 0, 3, 7, 0, 7, 4];

/** Twelve thin bars (the edges of a w × h × d box) as one geometry centred on the origin. */
export function frameGeometry(w: number, h: number, d: number, t: number): BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const addBar = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): void => {
    const base = positions.length / 3;
    const hx = sx / 2;
    const hy = sy / 2;
    const hz = sz / 2;
    positions.push(
      cx - hx, cy - hy, cz - hz, cx + hx, cy - hy, cz - hz, cx + hx, cy + hy, cz - hz, cx - hx, cy + hy, cz - hz,
      cx - hx, cy - hy, cz + hz, cx + hx, cy - hy, cz + hz, cx + hx, cy + hy, cz + hz, cx - hx, cy + hy, cz + hz,
    );
    for (const i of BOX_INDICES) indices.push(base + i);
  };
  const tx = Math.min(t, w);
  const ty = Math.min(t, h);
  const tz = Math.min(t, d);
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) addBar(0, (sy * (h - ty)) / 2, (sz * (d - tz)) / 2, w, ty, tz); // along X
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) addBar((sx * (w - tx)) / 2, 0, (sz * (d - tz)) / 2, tx, h, tz); // along Y
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) addBar((sx * (w - tx)) / 2, (sy * (h - ty)) / 2, 0, tx, ty, d); // along Z
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(new Uint16BufferAttribute(indices, 1));
  return geometry;
}

interface FrameSlot {
  mesh: Mesh;
  dims: string;
}

export class HighlightRenderer {
  readonly object = new Group();
  private readonly frames: FrameSlot[] = [];
  private readonly materials = new Map<HighlightRole, MeshBasicMaterial>();
  private readonly ghostMaterials: { legal: MeshLambertMaterial; illegal: MeshLambertMaterial };
  private ghostMesh: Mesh | null = null;
  private signature = "";
  private disposed = false;

  constructor() {
    this.object.name = "interaction-highlights";
    for (const [role, { color, opacity }] of Object.entries(HIGHLIGHT_COLORS) as [HighlightRole, { color: string; opacity: number }][]) {
      const material = new MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthTest: false, depthWrite: false, toneMapped: false });
      this.materials.set(role, markShared(material));
    }
    const ghost = (color: string) =>
      markShared(new MeshLambertMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false, emissive: color, emissiveIntensity: 0.25 }));
    this.ghostMaterials = { legal: ghost("#4fdc7a"), illegal: ghost("#ff5a4f") };
  }

  get activeFrameCount(): number {
    return this.frames.filter((slot) => slot.mesh.visible).length;
  }

  get ghost(): Mesh | null {
    return this.ghostMesh?.visible ? this.ghostMesh : null;
  }

  /** Applies a plan; returns `true` when anything visible changed (so the caller can request a frame). */
  apply(plan: HighlightPlan): boolean {
    if (this.disposed) return false;
    const signature = planSignature(plan);
    if (signature === this.signature) return false;
    this.signature = signature;
    plan.frames.forEach((frame, index) => this.applyFrame(index, frame));
    for (let i = plan.frames.length; i < this.frames.length; i++) this.frames[i]!.mesh.visible = false;
    this.applyGhost(plan.ghost);
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const slot of this.frames) slot.mesh.geometry.dispose();
    for (const material of this.materials.values()) material.dispose();
    this.ghostMaterials.legal.dispose();
    this.ghostMaterials.illegal.dispose();
    this.object.clear();
    this.object.removeFromParent();
    this.frames.length = 0;
  }

  private applyFrame(index: number, frame: FramePlan): void {
    let slot = this.frames[index];
    if (!slot) {
      const mesh = new Mesh(new BufferGeometry(), this.materials.get(frame.role) as Material);
      mesh.renderOrder = 998;
      mesh.frustumCulled = false;
      mesh.name = "highlight-frame";
      this.object.add(mesh);
      slot = { mesh, dims: "" };
      this.frames[index] = slot;
    }
    const dims = `${frame.w.toFixed(3)},${frame.h.toFixed(3)},${frame.d.toFixed(3)},${frame.t.toFixed(3)}`;
    if (dims !== slot.dims) {
      slot.mesh.geometry.dispose();
      slot.mesh.geometry = frameGeometry(frame.w, frame.h, frame.d, frame.t);
      slot.dims = dims;
    }
    slot.mesh.material = this.materials.get(frame.role) as Material;
    slot.mesh.position.set(frame.cx, frame.cy, frame.cz);
    slot.mesh.visible = true;
  }

  private applyGhost(plan: GhostPlan | null): void {
    if (!plan) {
      if (this.ghostMesh) this.ghostMesh.visible = false;
      return;
    }
    const geometry = getRackGeometry(plan.heightU, plan.widthClass);
    if (!this.ghostMesh) {
      this.ghostMesh = new Mesh(geometry, this.ghostMaterials.legal);
      this.ghostMesh.name = "ghost-rack";
      this.ghostMesh.renderOrder = 997;
      this.object.add(this.ghostMesh);
    }
    const mesh = this.ghostMesh;
    mesh.geometry = geometry;
    mesh.material = plan.legal ? this.ghostMaterials.legal : this.ghostMaterials.illegal;
    mesh.position.set(plan.x, plan.y, plan.z);
    mesh.rotation.set(0, plan.yaw, 0);
    mesh.visible = true;
  }
}
