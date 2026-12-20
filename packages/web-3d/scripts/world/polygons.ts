/** Planar polygon helpers for the world build: simplification, area, conforming triangle refinement. */
export type Pt = [number, number];

export function signedArea(ring: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[(i + 1) % ring.length]!;
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function perpDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / Math.sqrt(len2);
}

function douglasPeucker(points: readonly Pt[], epsilon: number): Pt[] {
  if (points.length <= 2) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    for (let i = lo + 1; i < hi; i += 1) {
      const d = perpDistance(points[i]!, points[lo]!, points[hi]!);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > epsilon) {
      keep[idx] = 1;
      stack.push([lo, idx], [idx, hi]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/** Simplifies a closed ring (no repeated closing point). Returns at least 3 points when the input has them. */
export function simplifyRing(ring: readonly Pt[], epsilon: number): Pt[] {
  if (ring.length <= 4) return [...ring];
  // Split at the point farthest from the first so both halves are open polylines.
  let far = 0;
  let farD = -1;
  for (let i = 1; i < ring.length; i += 1) {
    const d = Math.hypot(ring[i]![0] - ring[0]![0], ring[i]![1] - ring[0]![1]);
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  const first = douglasPeucker(ring.slice(0, far + 1), epsilon);
  const second = douglasPeucker([...ring.slice(far), ring[0]!], epsilon);
  return [...first.slice(0, -1), ...second.slice(0, -1)];
}

export function dropClosingPoint(ring: readonly Pt[]): Pt[] {
  const last = ring[ring.length - 1]!;
  const first = ring[0]!;
  return last[0] === first[0] && last[1] === first[1] ? ring.slice(0, -1) as Pt[] : [...ring];
}

export interface TriMesh {
  vertices: Pt[];
  triangles: [number, number, number][];
}

/**
 * Conforming longest-edge refinement: every edge longer than `maxEdge` gets one shared midpoint, triangles are split to
 * match (1→2/3/4), and the process repeats. Neighbours always agree on midpoints so the surface stays watertight.
 */
export function refine(mesh: TriMesh, maxEdge: number, maxPasses = 6): TriMesh {
  let { vertices, triangles } = mesh;
  vertices = [...vertices];
  for (let pass = 0; pass < maxPasses; pass += 1) {
    const mids = new Map<number, number>();
    const key = (a: number, b: number): number => (a < b ? a * 4_000_000 + b : b * 4_000_000 + a);
    let split = false;
    for (const [a, b, c] of triangles) {
      for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
        const k = key(u, v);
        if (mids.has(k)) continue;
        const p = vertices[u]!;
        const q = vertices[v]!;
        if (Math.hypot(p[0] - q[0], p[1] - q[1]) > maxEdge) {
          mids.set(k, vertices.length);
          vertices.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
          split = true;
        }
      }
    }
    if (!split) break;
    const next: [number, number, number][] = [];
    for (const [a, b, c] of triangles) {
      const mab = mids.get(key(a, b));
      const mbc = mids.get(key(b, c));
      const mca = mids.get(key(c, a));
      const count = (mab === undefined ? 0 : 1) + (mbc === undefined ? 0 : 1) + (mca === undefined ? 0 : 1);
      if (count === 0) next.push([a, b, c]);
      else if (count === 3) next.push([a, mab!, mca!], [mab!, b, mbc!], [mca!, mbc!, c], [mab!, mbc!, mca!]);
      else if (count === 1) {
        if (mab !== undefined) next.push([a, mab, c], [mab, b, c]);
        else if (mbc !== undefined) next.push([b, mbc, a], [mbc, c, a]);
        else next.push([c, mca!, b], [mca!, a, b]);
      } else {
        // Two split edges: rotate so the unsplit edge is (c, a).
        if (mab === undefined) next.push(...two(b, c, a, mbc!, mca!));
        else if (mbc === undefined) next.push(...two(c, a, b, mca!, mab));
        else next.push(...two(a, b, c, mab, mbc));
      }
    }
    triangles = next;
  }
  return { vertices, triangles };
}

/** Triangle (a, b, c) with midpoints on (a,b) = m1 and (b,c) = m2: split into three. */
function two(a: number, b: number, c: number, m1: number, m2: number): [number, number, number][] {
  return [
    [m1, b, m2],
    [a, m1, m2],
    [a, m2, c],
  ];
}
