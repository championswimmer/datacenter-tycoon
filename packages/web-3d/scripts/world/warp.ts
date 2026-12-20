/**
 * Smooth displacement warp (Gaussian radial basis interpolation) in the 2D map's pixel space.
 *
 * `controls` pair a point as the plate-carrée projection puts it (`from`) with where it must end up (`to`, the region's
 * `coordinates`). The warp interpolates those displacements exactly and decays to zero far from every control point, so
 * the continents keep their shape while each region city lands precisely on its pin.
 */
export interface WarpControl {
  from: { x: number; y: number };
  to: { x: number; y: number };
}

export type Warp = (x: number, y: number) => [number, number];

const gaussian = (d2: number, sigma: number): number => Math.exp(-d2 / (2 * sigma * sigma));

/** Solves `a · x = b` (square, Gaussian elimination with partial pivoting). */
export function solveLinear(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    const diag = m[col]![col]!;
    if (Math.abs(diag) < 1e-12) throw new Error("solveLinear: singular matrix");
    for (let row = col + 1; row < n; row += 1) {
      const factor = m[row]![col]! / diag;
      for (let k = col; k <= n; k += 1) m[row]![k]! -= factor * m[col]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = m[row]![n]!;
    for (let k = row + 1; k < n; k += 1) sum -= m[row]![k]! * x[k]!;
    x[row] = sum / m[row]![row]!;
  }
  return x;
}

export function createWarp(controls: readonly WarpControl[], sigma = 55): Warp {
  const n = controls.length;
  const kernel = controls.map((ci) =>
    controls.map((cj) => gaussian((ci.from.x - cj.from.x) ** 2 + (ci.from.y - cj.from.y) ** 2, sigma)),
  );
  const alphaX = solveLinear(kernel, controls.map((c) => c.to.x - c.from.x));
  const alphaY = solveLinear(kernel, controls.map((c) => c.to.y - c.from.y));
  return (x, y) => {
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < n; i += 1) {
      const c = controls[i]!;
      const w = gaussian((x - c.from.x) ** 2 + (y - c.from.y) ** 2, sigma);
      dx += alphaX[i]! * w;
      dy += alphaY[i]! * w;
    }
    return [x + dx, y + dy];
  };
}
