/**
 * Region infrastructure lot props (plan 057, phase 3): one procedural prop per `InfrastructureKind` of the region lot
 * grid — power station, network exchange, substation and cooling plant. Each fills exactly ONE lot.
 *
 * Contract (see `InfrastructureLotOptions` / `InfrastructureLotProp`): a merged, palette-painted `BufferGeometry`
 * (render it with `getMaterials().palette`) centred on the origin, ground at y = 0, front (road side) = +Z, plus local
 * anchor points for effects and links. Pure and deterministic: variety comes from `hash01(seed, …)`.
 *
 * Authoring: every prop is laid out on a 24 × 24 m reference lot (x, z ∈ [-12, 12]) and mapped onto the requested
 * footprint (`sx = width / 24`, `sz = depth / 24`); heights scale with `sy` (the smaller side, clamped) and round parts
 * with the smaller of `sx` / `sz`, so nothing can leave the footprint whatever the aspect ratio. The seed may mirror the
 * layout along X (the +Z front, gate and road side never move).
 */
import { BufferGeometry, CylinderGeometry, Vector3 } from "three";
import type { InfrastructureKind } from "@datacenter-tycoon/game-logic";
import { buildChillerGeometry, buildCoolingTowerGeometry, buildDryCoolerGeometry } from "./cooling";
import { box, cylinder, cone, gableRoof, mergeParts, part } from "./geo";
import type { SwatchName } from "./palette";
import { hash01 } from "./random";

export interface InfrastructureLotOptions {
  /** Footprint in world metres the prop must fit inside, centred on the origin, ground at y = 0. */
  width: number;
  depth: number;
  /** Deterministic variation seed (e.g. a hash of the lot id). */
  seed: number;
  /** "high" (default) or "low" (fewer details: thinner fence, fewer segments, no small clutter). */
  tier?: "high" | "low";
}

export interface InfrastructureLotProp {
  /** Merged, painted with palette swatches: render with `getMaterials().palette`. Shared by nothing; the caller owns it. */
  geometry: BufferGeometry;
  anchors: {
    /**
     * Where the utility links attach (local space, inside the footprint): the gantry beam (power_station, substation),
     * the fibre trench end on the road-side edge (network_switch) or the water-pipe stub on the road-side edge
     * (cooling_plant).
     */
    feed: Vector3;
    /** Stack / tower tops for steam and smoke (power_station: the two stacks, cooling_plant: every tower). */
    stacks?: Vector3[];
    /** Middle of the road-side (+Z) edge at ground level (inside the gate): where a road or path should meet the lot. */
    gate: Vector3;
  };
  footprint: { width: number; depth: number };
}

export const INFRASTRUCTURE_LOT_KINDS: readonly InfrastructureKind[] = ["power_station", "network_switch", "substation", "cooling_plant"];

export const INFRASTRUCTURE_LOT_LABELS: Record<InfrastructureKind, string> = {
  power_station: "Power station",
  network_switch: "Network exchange",
  substation: "Substation",
  cooling_plant: "Cooling plant",
};

const REF = 24;
const LED_SWATCHES: readonly SwatchName[] = ["ledCompute", "ledStorage", "ledMemory", "ledGpu", "ledStorage", "ledCompute"];
const KIND_SALT: Record<InfrastructureKind, number> = { power_station: 11, network_switch: 23, substation: 37, cooling_plant: 51 };

/** Reference-lot drawing context: ref-metre coordinates in, scaled / mirrored geometry parts out. */
class Lot {
  readonly parts: BufferGeometry[] = [];
  readonly sx: number;
  readonly sz: number;
  readonly sy: number;
  readonly sr: number;
  readonly flip: 1 | -1;
  readonly low: boolean;
  readonly rnd: (k: number) => number;

  constructor(kind: InfrastructureKind, o: InfrastructureLotOptions) {
    const width = Number.isFinite(o.width) ? Math.max(4, o.width) : REF;
    const depth = Number.isFinite(o.depth) ? Math.max(4, o.depth) : REF;
    this.sx = width / REF;
    this.sz = depth / REF;
    this.sr = Math.min(this.sx, this.sz);
    this.sy = Math.min(1.6, Math.max(0.5, this.sr));
    this.low = o.tier === "low";
    const seed = Number.isFinite(o.seed) ? Math.trunc(o.seed) : 0;
    this.rnd = (k) => hash01(seed, KIND_SALT[kind], k);
    this.flip = this.rnd(1000) < 0.5 ? -1 : 1;
  }

  X(x: number): number {
    return x * this.sx * this.flip;
  }
  Z(z: number): number {
    return z * this.sz;
  }
  Y(y: number): number {
    return y * this.sy;
  }
  /** Reference point → local-space point. */
  pt(x: number, y: number, z: number): Vector3 {
    return new Vector3(this.X(x), this.Y(y), this.Z(z));
  }
  seg(n: number): number {
    return this.low ? Math.max(5, n - 3) : n;
  }

  /** Box centred on (cx, cz), `y0` is the bottom. */
  box(cx: number, cz: number, w: number, d: number, h: number, swatch: SwatchName, y0 = 0): void {
    this.parts.push(box(w * this.sx, h * this.sy, d * this.sz, swatch, { x: this.X(cx), y: this.Y(y0), z: this.Z(cz) }));
  }

  /** Upright cylinder / truncated cone. */
  cyl(cx: number, cz: number, rTop: number, rBottom: number, h: number, swatch: SwatchName, y0 = 0, segments = 8): void {
    this.parts.push(cylinder(rTop * this.sr, rBottom * this.sr, h * this.sy, swatch, { x: this.X(cx), y: this.Y(y0), z: this.Z(cz) }, this.seg(segments)));
  }

  cone(cx: number, cz: number, r: number, h: number, swatch: SwatchName, y0: number, segments = 8): void {
    this.parts.push(cone(r * this.sr, h * this.sy, swatch, { x: this.X(cx), y: this.Y(y0), z: this.Z(cz) }, this.seg(segments)));
  }

  /** Gable roof, ridge along X. */
  gable(cx: number, cz: number, length: number, span: number, rise: number, swatch: SwatchName, y0: number): void {
    this.parts.push(gableRoof(length * this.sx, span * this.sz, rise * this.sy, swatch, { x: this.X(cx), y: this.Y(y0), z: this.Z(cz) }));
  }

  /** Horizontal pipe along X (`z` fixed) or along Z (`x` fixed), between two reference coordinates. */
  pipe(axis: "x" | "z", from: number, to: number, fixed: number, y: number, r: number, swatch: SwatchName, segments = 7): void {
    const len = Math.abs(to - from) * (axis === "x" ? this.sx : this.sz);
    const mid = (from + to) / 2;
    const g = new CylinderGeometry(r * this.sr, r * this.sr, len, this.seg(segments));
    if (axis === "x") g.rotateZ(Math.PI / 2);
    else g.rotateX(Math.PI / 2);
    const [px, pz] = axis === "x" ? [this.X(mid), this.Z(fixed)] : [this.X(fixed), this.Z(mid)];
    this.parts.push(part(g, swatch, { x: px, y: this.Y(y), z: pz }));
  }

  /** Satellite / microwave dish with its wide face pointing along `yaw` (0 = +Z). Centre at the reference point. */
  dish(cx: number, y: number, cz: number, yaw: number, r: number, swatch: SwatchName = "white"): void {
    const rr = r * this.sr;
    const g = new CylinderGeometry(rr, rr * 0.15, rr * 0.5, this.low ? 6 : 8);
    g.rotateX(Math.PI / 2);
    g.rotateY(yaw * this.flip);
    this.parts.push(part(g, swatch, { x: this.X(cx), y: this.Y(y), z: this.Z(cz) }));
  }

  /** Add a ready-made geometry (built in metres), uniformly scaled (default `sr`) and placed at a reference point. */
  place(g: BufferGeometry, cx: number, cz: number, y0 = 0, scale = this.sr): void {
    g.scale(scale, scale, scale);
    g.translate(this.X(cx), this.Y(y0), this.Z(cz));
    this.parts.push(g);
  }

  /** Ground slab (the lot's pad), fixed 0.12 m thick, a hair inside the footprint. */
  pad(swatch: SwatchName): void {
    this.parts.push(box(this.sx * REF - 0.1, 0.12, this.sz * REF - 0.1, swatch));
  }

  /** Thin ground detail layer (aprons, gravel, trenches). */
  ground(cx: number, cz: number, w: number, d: number, swatch: SwatchName): void {
    this.parts.push(box(w * this.sx, 0.04, d * this.sz, swatch, { x: this.X(cx), y: 0.12, z: this.Z(cz) }));
  }

  /** Perimeter fence at ±`e` with an optional gate gap centred on the +Z (front) side. `front: false` leaves the front open. */
  fence(opts: { e?: number; front: "gate" | "open"; gateW?: number }): void {
    const e = opts.e ?? 11.3;
    const step = this.low ? 100 : 3.2;
    const rails: readonly number[] = this.low ? [1.2] : [0.5, 1.45];
    const run = (x0: number, z0: number, x1: number, z1: number): void => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.2) return;
      const n = Math.max(1, Math.round(len / step));
      for (let i = 0; i <= n; i += 1) this.box(x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n, 0.14, 0.14, 1.75, "metalDark");
      for (const y of rails) {
        if (z0 === z1) this.box((x0 + x1) / 2, z0, len, 0.07, 0.07, "metal", y);
        else this.box(x0, (z0 + z1) / 2, 0.07, len, 0.07, "metal", y);
      }
    };
    run(-e, -e, e, -e);
    run(-e, -e, -e, e);
    run(e, -e, e, e);
    if (opts.front === "gate") {
      const g = (opts.gateW ?? 5) / 2;
      run(-e, e, -g, e);
      run(g, e, e, e);
      for (const sx of [-1, 1]) this.box(sx * g, e, 0.6, 0.6, 2.4, "concreteDark");
    }
  }

  build(): BufferGeometry {
    return mergeParts(this.parts);
  }
}

interface Built {
  lot: Lot;
  feed: Vector3;
  stacks?: Vector3[];
}

/** Pad-mounted power transformer (ref metres): slab, tank, cooling fins and bushings. */
function transformer(L: Lot, cx: number, cz: number, w: number, d: number, h: number): void {
  L.box(cx, cz, w + 0.4, d + 0.4, 0.15, "concreteDark");
  L.box(cx, cz, w, d, h, "metal", 0.15);
  L.box(cx, cz, w + 0.2, d + 0.2, 0.12, "metalDark", h + 0.15);
  if (!L.low) for (const s of [-1, 1]) L.box(cx + s * (w / 2 + 0.06), cz, 0.12, d * 0.8, h * 0.8, "metalLight", 0.3);
  for (const k of [-1, 0, 1]) {
    L.cyl(cx + (k * w) / 3.2, cz, 0.09, 0.15, 0.9, "concreteLight", h + 0.27, 6);
    if (!L.low) L.cyl(cx + (k * w) / 3.2, cz, 0.06, 0.06, 0.2, "metalDark", h + 1.17, 5);
  }
}

/** Open-frame gantry spanning along X (ref metres): two posts, two beams and hanging insulator strings. */
function gantry(L: Lot, cx: number, cz: number, span: number, h: number): void {
  for (const s of [-1, 1]) {
    L.box(cx + (s * span) / 2, cz, 0.9, 0.9, 0.35, "concreteDark");
    L.box(cx + (s * span) / 2, cz, 0.4, 0.4, h, "metalDark", 0.2);
  }
  L.box(cx, cz, span + 0.8, 0.36, 0.36, "metalDark", h);
  if (L.low) return;
  L.box(cx, cz, span, 0.26, 0.26, "metal", h - 1.5);
  for (const k of [-1, 0, 1]) L.cyl(cx + (k * span) / 3, cz, 0.1, 0.1, 1.2, "concreteLight", h - 1.5, 6);
}

function buildPowerStation(L: Lot): Built {
  const hall: SwatchName = (["concreteLight", "plasterWhite", "metalLight"] as const)[Math.floor(L.rnd(2) * 3)]!;
  L.pad("concreteDark");
  L.ground(0, 6.4, 6, 10.8, "asphalt");
  // Turbine hall (front, left) with ribs, a window band and a warning stripe.
  L.box(-3, -2, 14, 8, 7, hall);
  L.box(-3, -2, 14.6, 8.6, 0.4, "concreteDark", 7);
  L.box(-3, -2, 10, 3, 1.2, "metalDark", 7.4);
  L.box(-3, 2.03, 12, 0.14, 1.4, "glassDark", 3.5);
  L.box(-3, 2.03, 13.6, 0.16, 0.35, "warning", 1.4);
  L.box(-6, 2.03, 2.4, 0.16, 3, "metalDark");
  const ribs = L.low ? [-9.5, 0.5] : [-9.5, -6.5, -3, 0.5, 3.5];
  for (const x of ribs) L.box(x, 2.1, 0.5, 0.3, 7, "concreteDark");
  // Boiler house, flue duct and the two stacks.
  L.box(-7, -9, 6, 5, 12, "metalLight");
  L.box(-7, -9, 6.4, 5.4, 0.4, "metalDark", 12);
  L.cyl(-7, -9, 0.5, 0.6, 1.4, "metalDark", 12.4, 6);
  L.box(0.5, -9, 9, 1.2, 1.3, "metalDark", 9);
  const stacks: Vector3[] = [];
  [5.8, 9].forEach((x, i) => {
    const h = 16 + 4 * L.rnd(10 + i);
    const r = (y: number): number => 1.2 - (0.4 * y) / h;
    L.cyl(x, -9, r(h), 1.2, h, "concrete", 0, 10);
    if (!L.low) {
      L.cyl(x, -9, r(h - 3) + 0.05, r(h - 5) + 0.05, 2, "repair", h - 5, 10);
      L.cyl(x, -9, r(h - 5) + 0.05, r(h - 7) + 0.05, 2, "white", h - 7, 10);
    }
    L.cyl(x, -9, r(h) + 0.1, r(h) + 0.1, 0.35, "black", h, 10);
    stacks.push(L.pt(x, h + 0.35, -9));
  });
  // Gas tank, transformer yard and the outgoing gantry.
  if (!L.low) {
    L.cyl(8.5, -4.5, 2, 2, 3.4, "concreteLight", 0, 10);
    L.cone(8.5, -4.5, 2.05, 0.9, "metalLight", 3.4, 10);
  }
  const n = L.low ? 1 : L.rnd(3) < 0.5 ? 2 : 3;
  for (let i = 0; i < n; i += 1) transformer(L, 7.2, 0.4 + i * 3.3, 3.2, 2.4, 2.4);
  gantry(L, 7.5, 9, 6, 7);
  // Gate: guard hut and pillars; fence all round.
  L.box(-8.5, 8.6, 3, 2.4, 2.5, "plasterWhite");
  L.box(-8.5, 8.6, 3.4, 2.8, 0.25, "concreteDark", 2.5);
  if (!L.low) L.box(-8.5, 9.82, 1.2, 0.1, 0.9, "glassDark", 1.1);
  L.fence({ front: "gate", gateW: 6 });
  return { lot: L, feed: L.pt(7.5, 7.36, 9), stacks };
}

function buildNetworkSwitch(L: Lot): Built {
  L.pad("concreteDark");
  L.ground(0, 7.9, 14, 7.8, "sidewalk");
  // Windowless block: plinth, cladding, parapet, panel grooves.
  L.box(-1, -2.5, 16.4, 12.4, 0.6, "concreteDark");
  L.box(-1, -2.5, 16, 12, 5.5, "metalLight");
  L.box(-1, -2.5, 16.6, 12.6, 0.5, "concreteDark", 5.5);
  const gx = L.low ? 4 : 2;
  for (let x = -7; x <= 5; x += gx) L.box(x, 3.57, 0.16, 0.12, 4.6, "metalDark", 0.8);
  if (!L.low) for (let z = -7.5; z <= 2; z += 3.1) for (const x of [-9.06, 7.06]) L.box(x, z, 0.12, 0.16, 4.6, "metalDark", 0.8);
  L.box(-6.5, 3.57, 2.2, 0.14, 2.7, "metalDark");
  L.box(-4.9, 3.6, 0.3, 0.1, 0.3, "ledStorage", 2.1);
  // Status-LED strip along the front, seeded colours, plus corner accents.
  L.box(-1, 3.55, 13.6, 0.14, 0.72, "black", 3.7);
  const leds = L.low ? 5 : 11;
  const pitch = 13.2 / leds;
  for (let i = 0; i < leds; i += 1) {
    const swatch = LED_SWATCHES[Math.floor(L.rnd(20 + i) * LED_SWATCHES.length)]!;
    L.box(-1 - 6.6 + pitch * (i + 0.5), 3.58, pitch * 0.72, 0.1, 0.38, swatch, 3.87);
  }
  L.box(6.6, 3.57, 0.4, 0.14, 4.2, "black", 0.8);
  L.box(6.6, 3.6, 0.16, 0.1, 3.8, "ledCompute", 1.0);
  // Roof: lattice mast with cross arms, dishes, beacon, HVAC units.
  const roof = 6;
  L.cyl(-5, -6, 0.12, 0.3, 13, "metal", roof, 7);
  L.box(-5, -6, 1.4, 1.4, 0.2, "concreteDark", roof);
  for (const y of L.low ? [roof + 8] : [roof + 8, roof + 11]) L.box(-5, -6, 2.6, 0.12, 0.12, "metalDark", y);
  L.box(-5, -6, 0.3, 0.3, 0.3, "repair", roof + 13);
  const dishes = L.low ? 2 : 2 + (L.rnd(3) < 0.5 ? 1 : 0);
  for (let i = 0; i < dishes; i += 1) {
    const yaw = (i / dishes) * Math.PI * 2 + L.rnd(4 + i) * 1.2 + 0.4;
    L.dish(-5 + Math.sin(yaw) * 0.85, roof + 11.2 - i * 1.9, -6 + Math.cos(yaw) * 0.85, yaw, 0.95);
  }
  if (!L.low) {
    L.box(-5, -6, 0.1, 0.1, 0.1, "metalDark", roof + 0.4); // keeps the mast foot readable at small zoom
    for (const [x, z] of [[3, -5.5], [3, -1.2]] as const) {
      L.box(x, z, 2.6, 1.3, 1.4, "metalLight", roof);
      L.cyl(x, z, 0.45, 0.45, 0.06, "black", roof + 1.4, 8);
    }
  }
  // Backup generator on the forecourt.
  L.box(6, 8.6, 5.2, 2.6, 2.4, "orange");
  L.box(6, 8.6, 5.4, 2.8, 0.18, "orangeDark", 2.4);
  if (!L.low) L.cyl(7.8, 8.6, 0.12, 0.12, 1.2, "metalDark", 2.5, 6);
  // Fibre risers up the wall, pull box and the trench to the road-side edge.
  const colours: readonly SwatchName[] = ["orange", "skyDeep", "warning"];
  colours.forEach((c, i) => L.cyl(7.4, -6.3 + i * 0.6, 0.17, 0.17, 5.9, c, 0.1, 6));
  L.box(8.8, -5.4, 2.6, 2.4, 0.3, "concreteDark", 0.12);
  L.ground(8.8, 3.4, 0.5, 16.6, "black");
  L.box(8.8, 11.2, 0.9, 0.9, 0.2, "concreteDark", 0.12);
  // Open front with bollards; fence on the other three sides.
  L.fence({ front: "open" });
  if (!L.low) for (let x = -10.5; x <= 10.6; x += 3.5) if (Math.abs(x - 8.8) > 0.8) L.cyl(x, 11.3, 0.13, 0.13, 0.9, "warning", 0, 6);
  return { lot: L, feed: L.pt(8.8, 0.3, 11.9) };
}

function buildSubstation(L: Lot): Built {
  L.pad("concreteDark");
  L.ground(0, -3, 21, 17, "concrete");
  if (!L.low) L.ground(1, 8.5, 5, 6, "asphalt");
  // Two gantries across the back.
  gantry(L, -5.5, -9.5, 9, 8.5);
  gantry(L, 5.5, -9.5, 9, 8.5);
  // Transformers.
  for (const x of L.low ? [-4.5, 4.5] : [-7.5, 0, 7.5]) transformer(L, x, -3.5, 4.4, 3.2, 3.2);
  // Insulator stacks with disconnect blades.
  const n = L.low ? 3 : 4 + Math.floor(L.rnd(5) * 2);
  for (let i = 0; i < n; i += 1) {
    const x = -8.5 + (17 * i) / (n - 1);
    L.box(x, 2.8, 0.6, 0.6, 0.5, "concreteDark");
    L.cyl(x, 2.8, 0.16, 0.18, 2.4, "concreteLight", 0.5, 6);
    if (!L.low) for (const y of [1.0, 1.7]) L.cyl(x, 2.8, 0.34, 0.34, 0.07, "concreteDark", y, 6);
    if (!L.low) L.box(x, 2.8, 0.32, 0.32, 0.2, "metalLight", 2.9);
    L.box(x, 2.8, 1.7, 0.1, 0.1, "metal", 3.1);
  }
  // Control building (front-left) with door, window, AC unit and a warning sign on the fence.
  L.box(-6.5, 8.2, 7.5, 4, 3.4, "concreteLight");
  L.box(-6.5, 8.2, 8, 4.5, 0.3, "concreteDark", 3.4);
  L.box(-4.5, 10.22, 1.4, 0.14, 2.3, "metalDark");
  if (!L.low) {
    L.box(-8.2, 10.22, 2.4, 0.14, 1.1, "glassDark", 1.2);
    L.box(-10.1, 8.2, 0.9, 1.6, 1, "metalLight");
    L.box(4, 11.3, 1.2, 0.1, 0.9, "warning", 1);
  }
  L.fence({ front: "gate", gateW: 5 });
  return { lot: L, feed: L.pt(-5.5, 8.86, -9.5) };
}

function buildCoolingPlant(L: Lot): Built {
  L.pad("concreteDark");
  L.ground(-6, 9, 4, 5, "asphalt");
  // Cooling towers along the back.
  const three = !L.low && L.rnd(2) < 0.5;
  const xs = three ? [-8, 0, 8] : [-6, 6];
  const radius = three ? 3.2 : 4;
  const stacks: Vector3[] = [];
  xs.forEach((x, i) => {
    const h = (three ? 10 : 11.5) + 2 * L.rnd(10 + i);
    L.place(buildCoolingTowerGeometry({ height: h * L.sy, baseRadius: radius * L.sr, segments: L.low ? 8 : 12 }), x, -6.5, 0, 1);
    stacks.push(L.pt(x, h, -6.5));
  });
  // Hot / cold pipes: from each tower to the elevated rack.
  for (const x of xs) {
    L.pipe("z", -2.6, 1.9, x - 0.8, 1, 0.28, "skyDeep", 6);
    L.pipe("z", -2.6, 2.7, x + 0.8, 1, 0.28, "copper", 6);
    L.cyl(x - 0.8, 1.9, 0.28, 0.28, 2.3, "skyDeep", 1, 6);
    L.cyl(x + 0.8, 2.7, 0.28, 0.28, 2.3, "copper", 1, 6);
  }
  // Pipe rack.
  for (const x of L.low ? [-10.5, 10.5] : [-10.5, -4, 4, 10.5]) {
    L.box(x, 2.3, 0.36, 0.36, 3.4, "metalDark");
    L.box(x, 2.3, 0.3, 2.4, 0.2, "metalDark", 2.9);
  }
  L.pipe("x", -10.8, 10.8, 1.9, 3.3, 0.32, "skyDeep", 8);
  L.pipe("x", -10.8, 10.8, 2.7, 3.3, 0.32, "copper", 8);
  // Pump house with a band, door and vent, plus the water stubs to the road-side edge.
  L.box(-6, 8, 8, 5, 3.8, "concreteLight");
  L.box(-6, 8, 8.6, 5.6, 0.4, "metalDark", 3.8);
  L.box(-6, 10.54, 8, 0.1, 0.5, "skyDeep", 2.6);
  L.box(-8.5, 10.54, 1.8, 0.14, 2.6, "metalDark");
  if (!L.low) {
    L.cyl(-3.5, 6.8, 0.4, 0.4, 0.8, "metalLight", 4.2, 8);
    L.box(-5, 10.54, 1.6, 0.14, 0.8, "metalLight", 1.4);
  }
  L.pipe("z", 10.5, 11.9, -6.4, 0.55, 0.33, "skyDeep", 6);
  L.pipe("z", 10.5, 11.9, -5.6, 0.55, 0.33, "copper", 6);
  // Chiller and a dry cooler on the right (full detail only).
  if (!L.low) {
    L.place(buildChillerGeometry(), 7.5, 8.8);
    L.place(buildDryCoolerGeometry(2), 7, 5.2);
  }
  L.fence({ front: "open" });
  if (!L.low) for (let x = 0; x <= 10.6; x += 3.5) L.cyl(x, 11.3, 0.13, 0.13, 0.9, "warning", 0, 6);
  return { lot: L, feed: L.pt(-6, 0.55, 11.9), stacks };
}

const BUILDERS: Record<InfrastructureKind, (L: Lot) => Built> = {
  power_station: buildPowerStation,
  network_switch: buildNetworkSwitch,
  substation: buildSubstation,
  cooling_plant: buildCoolingPlant,
};

/** Build the merged prop for one infrastructure lot. Pure; the same `(kind, width, depth, seed, tier)` gives identical geometry. */
export function buildInfrastructureLot(kind: InfrastructureKind, opts: InfrastructureLotOptions): InfrastructureLotProp {
  const lot = new Lot(kind, opts);
  const built = BUILDERS[kind](lot);
  const geometry = lot.build();
  geometry.name = `infrastructure-lot-${kind}`;
  return {
    geometry,
    anchors: { feed: built.feed, ...(built.stacks ? { stacks: built.stacks } : {}), gate: lot.pt(0, 0, REF / 2 - 0.1) },
    footprint: { width: Number.isFinite(opts.width) ? Math.max(4, opts.width) : REF, depth: Number.isFinite(opts.depth) ? Math.max(4, opts.depth) : REF },
  };
}
