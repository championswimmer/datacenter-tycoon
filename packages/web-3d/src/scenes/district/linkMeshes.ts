/** Meshes for the infrastructure links (#132): the merged power network and the glowing fibre conduits. */
import { BufferGeometry, Group, InstancedMesh, Matrix4, type Mesh } from "three";
import { buildPowerLine, getMaterials } from "../../render";
import { box, groupOf, mergeParts, meshOf } from "../../render/geo";
import type { FiberLink, Point } from "./infrastructureLinks";

/** One pole mesh + one wire mesh for any number of polylines (≤ 2 draw calls). */
export function buildPowerNetwork(polylines: readonly Point[][]): Group {
  const g = groupOf("power-network");
  const wires: BufferGeometry[] = [];
  const poleMatrices: Matrix4[] = [];
  let poleGeometry: BufferGeometry | null = null;
  for (const path of polylines) {
    if (path.length < 2) continue;
    const line = buildPowerLine({ path, poleSpacing: 30, sag: 1.4, poleHeight: 7.5 });
    line.updateMatrixWorld(true);
    line.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      if (mesh.name === "wires") wires.push(mesh.geometry);
      else if (mesh.name === "poles") {
        const inst = mesh as InstancedMesh;
        poleGeometry ??= inst.geometry;
        for (let i = 0; i < inst.count; i += 1) {
          const m = new Matrix4();
          inst.getMatrixAt(i, m);
          poleMatrices.push(m);
        }
      }
    });
  }
  const palette = getMaterials().palette;
  if (wires.length) g.add(meshOf(mergeParts(wires), palette, "power-wires"));
  if (poleGeometry && poleMatrices.length) {
    const poles = new InstancedMesh(poleGeometry, palette, poleMatrices.length);
    poleMatrices.forEach((m, i) => poles.setMatrixAt(i, m));
    poles.instanceMatrix.needsUpdate = true;
    poles.frustumCulled = false;
    poles.name = "power-poles";
    g.add(poles);
  }
  return g;
}

/** Glowing buried-conduit strips along each fibre path (unlit, so they read at a glance), one mesh. */
export function buildFiberLinks(links: readonly FiberLink[]): Group {
  const g = groupOf("fiber-links");
  const parts: BufferGeometry[] = [];
  for (const link of links) {
    const swatch = link.kind === "hub" ? "ledMemory" : "ledCompute";
    for (let i = 0; i + 1 < link.path.length; i += 1) {
      const a = link.path[i]!;
      const b = link.path[i + 1]!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      parts.push(box(len + 0.3, 0.12, 0.45, swatch, { x: (a.x + b.x) / 2, y: 0.22, z: (a.z + b.z) / 2, ry: Math.atan2(-dz, dx) }));
    }
    for (const p of [link.path[0], link.path[link.path.length - 1]]) {
      if (p && link.kind === "datacenter") parts.push(box(1.1, 0.3, 1.1, "metalDark", { x: p.x, y: 0.1, z: p.z }));
    }
  }
  if (parts.length) g.add(meshOf(mergeParts(parts), getMaterials().emissive, "fiber-conduits"));
  return g;
}
