import { PALETTE_GRID, swatchIndex, type SwatchName } from "../../src/render/palette";

/** Accumulates deduplicated vertices (position + flat normal + palette swatch) and triangles. */
export class MeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];
  private readonly lookup = new Map<string, number>();

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, swatch: SwatchName): number {
    const qx = Math.round(x * 100);
    const qy = Math.round(y * 100);
    const qz = Math.round(z * 100);
    const key = `${qx},${qy},${qz},${Math.round(nx * 20)},${Math.round(ny * 20)},${Math.round(nz * 20)},${swatch}`;
    const found = this.lookup.get(key);
    if (found !== undefined) return found;
    const id = this.positions.length / 3;
    this.positions.push(qx / 100, qy / 100, qz / 100);
    this.normals.push(Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127));
    const idx = swatchIndex(swatch);
    const u = ((idx % PALETTE_GRID) + 0.5) / PALETTE_GRID;
    const v = (Math.floor(idx / PALETTE_GRID) + 0.5) / PALETTE_GRID;
    this.uvs.push(Math.round(u * 255), Math.round(v * 255));
    this.lookup.set(key, id);
    return id;
  }

  /** Adds a triangle, flipping it if needed so its geometric normal points along (nx, ny, nz). */
  triangle(a: number, b: number, c: number, nx: number, ny: number, nz: number): void {
    const p = this.positions;
    const ax = p[a * 3]!, ay = p[a * 3 + 1]!, az = p[a * 3 + 2]!;
    const ux = p[b * 3]! - ax, uy = p[b * 3 + 1]! - ay, uz = p[b * 3 + 2]! - az;
    const vx = p[c * 3]! - ax, vy = p[c * 3 + 1]! - ay, vz = p[c * 3 + 2]! - az;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (cx === 0 && cy === 0 && cz === 0) return; // degenerate
    if (cx * nx + cy * ny + cz * nz >= 0) this.indices.push(a, b, c);
    else this.indices.push(a, c, b);
  }

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  toTypedArrays() {
    const indices = this.vertexCount < 65536 ? new Uint16Array(this.indices) : new Uint32Array(this.indices);
    return {
      positions: new Float32Array(this.positions),
      normals: new Int8Array(this.normals),
      uvs: new Uint8Array(this.uvs),
      indices,
    };
  }
}
