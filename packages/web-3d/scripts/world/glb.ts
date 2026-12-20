/** Tiny dependency-free GLB writer for one indexed triangle mesh (position f32, normal i8, uv u8, indices u16/u32). */
export interface GlbMeshData {
  name: string;
  /** xyz floats. */
  positions: Float32Array;
  /** Normalised int8 xyz (padded to 4 bytes per vertex by the writer). */
  normals: Int8Array;
  /** Normalised uint8 uv. */
  uvs: Uint8Array;
  indices: Uint16Array | Uint32Array;
  extras?: Record<string, unknown>;
}

const pad4 = (n: number): number => (n + 3) & ~3;

export function writeGlb(mesh: GlbMeshData): Uint8Array {
  const vertexCount = mesh.positions.length / 3;
  const posBytes = mesh.positions.byteLength;
  const normalBytes = vertexCount * 4;
  const uvBytes = vertexCount * 4;
  const idxBytes = pad4(mesh.indices.byteLength);
  const total = posBytes + normalBytes + uvBytes + idxBytes;
  const bin = new Uint8Array(total);
  const view = new DataView(bin.buffer);
  let offset = 0;
  const posOffset = offset;
  bin.set(new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, posBytes), offset);
  offset += posBytes;
  const normalOffset = offset;
  for (let i = 0; i < vertexCount; i += 1) {
    for (let k = 0; k < 3; k += 1) view.setInt8(offset + i * 4 + k, mesh.normals[i * 3 + k]!);
  }
  offset += normalBytes;
  const uvOffset = offset;
  for (let i = 0; i < vertexCount; i += 1) {
    view.setUint8(offset + i * 4, mesh.uvs[i * 2]!);
    view.setUint8(offset + i * 4 + 1, mesh.uvs[i * 2 + 1]!);
  }
  offset += uvBytes;
  const idxOffset = offset;
  bin.set(new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength), offset);

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertexCount; i += 1) {
    for (let k = 0; k < 3; k += 1) {
      const v = mesh.positions[i * 3 + k]!;
      if (v < min[k]!) min[k] = v;
      if (v > max[k]!) max[k] = v;
    }
  }
  const json = {
    asset: { version: "2.0", generator: "datacenter-tycoon web-3d scripts/world" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: mesh.name, mesh: 0, ...(mesh.extras ? { extras: mesh.extras } : {}) }],
    meshes: [{ name: mesh.name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0, mode: 4 }] }],
    materials: [{ name: "palette", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertexCount, type: "VEC3", min, max },
      { bufferView: 1, componentType: 5120, normalized: true, count: vertexCount, type: "VEC3" },
      { bufferView: 2, componentType: 5121, normalized: true, count: vertexCount, type: "VEC2" },
      { bufferView: 3, componentType: mesh.indices instanceof Uint16Array ? 5123 : 5125, count: mesh.indices.length, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: posOffset, byteLength: posBytes, byteStride: 12, target: 34962 },
      { buffer: 0, byteOffset: normalOffset, byteLength: normalBytes, byteStride: 4, target: 34962 },
      { buffer: 0, byteOffset: uvOffset, byteLength: uvBytes, byteStride: 4, target: 34962 },
      { buffer: 0, byteOffset: idxOffset, byteLength: mesh.indices.byteLength, target: 34963 },
    ],
    buffers: [{ byteLength: total }],
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadded = new Uint8Array(pad4(jsonBytes.length)).fill(0x20);
  jsonPadded.set(jsonBytes);
  const length = 12 + 8 + jsonPadded.length + 8 + total;
  const out = new Uint8Array(length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, length, true);
  dv.setUint32(12, jsonPadded.length, true);
  dv.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(jsonPadded, 20);
  const binHeader = 20 + jsonPadded.length;
  dv.setUint32(binHeader, total, true);
  dv.setUint32(binHeader + 4, 0x004e4942, true); // "BIN\0"
  out.set(bin, binHeader + 8);
  return out;
}
