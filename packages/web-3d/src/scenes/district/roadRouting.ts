/** Routing over the district's road lattice (#132): shortest road paths for power lines and fibre. Deterministic. */
import { isRoad, tileCenterX, tileCenterZ, type District, type TileCell } from "./districtGenerator";

const STEPS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [-1, 0],
  [0, -1],
];

/** Shortest path (inclusive) along road cells from `from` to `to`, or `null` when they are not connected. */
export function findRoadPath(d: District, from: TileCell, to: TileCell): TileCell[] | null {
  if (!isRoad(d, from.col, from.row) || !isRoad(d, to.col, to.row)) return null;
  const key = (c: number, r: number): number => r * d.cols + c;
  const prev = new Map<number, number>();
  const startKey = key(from.col, from.row);
  prev.set(startKey, -1);
  const queue: number[] = [startKey];
  const goal = key(to.col, to.row);
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    if (current === goal) break;
    const c = current % d.cols;
    const r = Math.floor(current / d.cols);
    for (const [dc, dr] of STEPS) {
      const nc = c + dc;
      const nr = r + dr;
      if (!isRoad(d, nc, nr)) continue;
      const k = key(nc, nr);
      if (prev.has(k)) continue;
      prev.set(k, current);
      queue.push(k);
    }
  }
  if (!prev.has(goal)) return null;
  const path: TileCell[] = [];
  for (let k = goal; k !== -1; k = prev.get(k)!) path.push({ col: k % d.cols, row: Math.floor(k / d.cols) });
  return path.reverse();
}

/** The road cell nearest to a world point (used for overflow lots south of the grid). */
export function nearestRoadCell(d: District, x: number, z: number): TileCell {
  let best: TileCell = { col: 0, row: 0 };
  let bestDist = Infinity;
  for (let row = 0; row < d.rows; row += 1) {
    for (let col = 0; col < d.cols; col += 1) {
      if (!isRoad(d, col, row)) continue;
      const dist = Math.hypot(tileCenterX(d, col) - x, tileCenterZ(d, row) - z);
      if (dist < bestDist) {
        bestDist = dist;
        best = { col, row };
      }
    }
  }
  return best;
}

export function cellToWorld(d: District, cell: TileCell): { x: number; z: number } {
  return { x: tileCenterX(d, cell.col), z: tileCenterZ(d, cell.row) };
}
