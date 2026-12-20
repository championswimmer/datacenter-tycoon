import { describe, expect, it } from "vitest";
import { Mesh, type Object3D } from "three";
import { DATACENTER_CATALOG } from "@datacenter-tycoon/game-logic";
import { SHELL_SIDES, buildShell, shellBox, shellStyleForSpec, type ShellStyle } from "./shells";
import { buildSignGeometry, buildTextGeometry, textWidth } from "./signText";
import { buildWallGeometries } from "./shellModules";
import { HALL_MARGIN, SLOT_PITCH_X, SLOT_PITCH_Z, WALL_THICKNESS, hallInterior, slotCenter } from "./dimensions";
import { UpgradeAttachmentParams, buildUpgradeAttachments, planAttachments } from "./attachments";
import { countDrawCallsByMaterial, getMaterials, usesOnlyRegisteredMaterials } from "./materials";
import { boxOf, fingerprint, sizeOf } from "./testUtils";
import { countVertices } from "./geo";

const styles: ShellStyle[] = ["garage", "warehouse", "hyperscale"];

describe("dimensions", () => {
  it("interior fits the grid including margins", () => {
    const i = hallInterior(2, 4);
    expect(i.width).toBeCloseTo(4 * SLOT_PITCH_X + 2 * HALL_MARGIN);
    expect(i.depth).toBeCloseTo(2 * SLOT_PITCH_Z + 2 * HALL_MARGIN);
    const first = slotCenter(0, 0, 2, 4);
    const last = slotCenter(1, 3, 2, 4);
    expect(first.x).toBeCloseTo(-last.x);
    expect(Math.abs(last.x) + 0.5).toBeLessThanOrEqual(i.width / 2);
    expect(Math.abs(last.z) + 0.5).toBeLessThanOrEqual(i.depth / 2);
  });
});

describe("sign text", () => {
  it("builds text from merged quads, scales with pixel size, and is deterministic", () => {
    const a = buildTextGeometry("CLOUD FACILITY", 0.1, "signText");
    a.computeBoundingBox();
    expect(a.boundingBox!.max.x - a.boundingBox!.min.x).toBeLessThanOrEqual(textWidth("CLOUD FACILITY", 0.1) + 1e-6);
    expect(a.boundingBox!.max.y - a.boundingBox!.min.y).toBeCloseTo(0.7, 5);
    expect(Array.from(buildTextGeometry("CLOUD FACILITY", 0.1, "signText").getAttribute("position").array)).toEqual(Array.from(a.getAttribute("position").array));
    expect(a.getAttribute("position").count).toBeLessThan(1500);
    expect(buildTextGeometry("", 0.1, "white").getAttribute("position")).toBeUndefined();
  });

  it("builds a sign board slightly wider than its text", () => {
    const s = buildSignGeometry({ text: "GARAGE" });
    s.computeBoundingBox();
    expect(s.boundingBox!.max.x - s.boundingBox!.min.x).toBeGreaterThan(textWidth("GARAGE", 0.12));
  });
});

describe("wall module", () => {
  it("leaves doorways open and fills windows with glass", () => {
    const { solid, glass } = buildWallGeometries({
      length: 10,
      height: 3,
      swatch: "wood",
      openings: [
        { x: -2, width: 2, y0: 0, y1: 2.5, glass: false },
        { x: 2, width: 2, y0: 1, y1: 2, glass: true },
      ],
    });
    expect(glass).not.toBeNull();
    // no solid wall vertex strictly inside the doorway's open volume (x ∈ (-2.9, -1.1), y ∈ (0.05, 2.45))
    const p = solid.getAttribute("position");
    let inside = 0;
    for (let i = 0; i < p.count; i += 1) {
      if (p.getX(i) > -2.9 && p.getX(i) < -1.1 && p.getY(i) > 0.05 && p.getY(i) < 2.45) inside += 1;
    }
    expect(inside).toBe(0);
  });
});

describe.each(styles)("%s shell", (style) => {
  const spec = DATACENTER_CATALOG[style]!;
  const shell = buildShell({ style, rows: spec.rows, positionsPerRow: spec.positionsPerRow });

  it("sizes its interior floor to fit the grid", () => {
    const need = hallInterior(spec.rows, spec.positionsPerRow);
    expect(shell.interior.width).toBeGreaterThanOrEqual(need.width - 1e-9);
    expect(shell.interior.depth).toBeGreaterThanOrEqual(need.depth - 1e-9);
    const floor = shell.frame.getObjectByName("floor") as Mesh;
    floor.geometry.computeBoundingBox();
    const fs = floor.geometry.boundingBox!;
    expect(fs.max.x - fs.min.x).toBeCloseTo(shell.interior.width + 2 * WALL_THICKNESS, 3);
    expect(fs.max.z - fs.min.z).toBeCloseTo(shell.interior.depth + 2 * WALL_THICKNESS, 3);
    // every grid slot falls inside the interior
    for (const [r, c] of [[0, 0], [spec.rows - 1, spec.positionsPerRow - 1]] as const) {
      const s = slotCenter(r, c, spec.rows, spec.positionsPerRow);
      expect(Math.abs(s.x)).toBeLessThan(shell.interior.width / 2);
      expect(Math.abs(s.z)).toBeLessThan(shell.interior.depth / 2);
    }
  });

  it("has the roof as a separate child and one group per wall side", () => {
    expect(shell.group.getObjectByName("roof")).toBe(shell.roof);
    expect(shell.roof.parent).toBe(shell.group);
    expect(shell.roof.position.y).toBeCloseTo(shell.wallHeight);
    for (const side of SHELL_SIDES) {
      expect(shell.walls[side].userData.side).toBe(side);
      expect(shell.walls[side].parent).toBe(shell.group);
      expect(shell.walls[side].children.length).toBeGreaterThan(0);
    }
    // roof is not nested inside any wall, walls are not nested in the roof
    let roofInWall = false;
    for (const side of SHELL_SIDES) shell.walls[side].traverse((o) => { if (o === shell.roof) roofInWall = true; });
    expect(roofInWall).toBe(false);
  });

  it("wall outward normals point away from the centre", () => {
    const out = (side: (typeof SHELL_SIDES)[number]) => shell.walls[side].userData.outward as number[];
    expect(out("south")[2]).toBeGreaterThan(0.99);
    expect(out("north")[2]).toBeLessThan(-0.99);
    expect(out("east")[0]).toBeGreaterThan(0.99);
    expect(out("west")[0]).toBeLessThan(-0.99);
    expect(shell.walls.south.position.z).toBeGreaterThan(0);
    expect(shell.walls.east.position.x).toBeGreaterThan(0);
  });

  it("uses only shared materials and a small draw-call budget", () => {
    expect(usesOnlyRegisteredMaterials(shell.group)).toBe(true);
    const report = countDrawCallsByMaterial(shell.group);
    expect(report.total).toBeLessThanOrEqual(style === "hyperscale" ? 40 : 14);
    expect(Object.keys(report.byName).every((n) => ["palette", "glass"].includes(n))).toBe(true);
    // placeholder glass is the shared glass material, never a clone
    shell.group.traverse((o) => {
      if ((o as Mesh).isMesh && o.name.includes("glass")) expect((o as Mesh).material).toBe(getMaterials().glass);
    });
  });

  it("is deterministic and the walls enclose the outer footprint", () => {
    const again = buildShell({ style, rows: spec.rows, positionsPerRow: spec.positionsPerRow });
    expect(fingerprint(again.group)).toBe(fingerprint(shell.group));
    const b = boxOf(shell.walls.south);
    expect(b.max.z).toBeGreaterThan(shell.interior.depth / 2);
    const total = shellBox(shell);
    expect(total.max.x - total.min.x).toBeGreaterThanOrEqual(shell.footprint.width - 1e-6);
    expect(shell.bounds.maxX).toBeGreaterThan(shell.footprint.width / 2 - 1e-6);
  });
});

describe("tier specifics", () => {
  const mk = (style: ShellStyle) => {
    const s = DATACENTER_CATALOG[style]!;
    return buildShell({ style, rows: s.rows, positionsPerRow: s.positionsPerRow });
  };

  it("garage has an open south door and a gable roof", () => {
    const g = mk("garage");
    expect(g.doorSide).toBe("south");
    const roof = g.roof.children[0] as Mesh;
    roof.geometry.computeBoundingBox();
    expect(roof.geometry.boundingBox!.max.y).toBeGreaterThan(1.5);
    expect(g.walls.south.getObjectByName("wall-glass")).toBeUndefined();
  });

  it("warehouse has glass walls and a loading bay on the east side", () => {
    const w = mk("warehouse");
    expect(w.walls.north.getObjectByName("wall-glass")).toBeDefined();
    expect(w.doorSide).toBe("east");
    expect(w.group.getObjectByName("loading-bay")).toBeDefined();
  });

  it("hyperscale is a campus: several halls, an office block with the Cloud facility sign, and a yard", () => {
    const h = mk("hyperscale");
    expect(h.extras!.getObjectByName("hall-west")).toBeDefined();
    expect(h.extras!.getObjectByName("hall-north")).toBeDefined();
    const office = h.extras!.getObjectByName("office-block")!;
    expect(office).toBeDefined();
    expect(sizeOf(office).y).toBeGreaterThan(10);
    expect(h.extras!.getObjectByName("yard-apron")).toBeDefined();
    expect(countVertices(h.group)).toBeLessThan(60_000);
    // bigger campuses cost more than the tier below
    expect(sizeOf(h.group).x).toBeGreaterThan(sizeOf(mk("warehouse").group).x);
  });

  it("tiers grow with the grid", () => {
    const a = sizeOf(mk("garage").walls.south).x;
    const b = sizeOf(mk("warehouse").walls.south).x;
    expect(b).toBeGreaterThan(a);
  });

  it("maps spec ids to styles with a size-based fallback", () => {
    expect(shellStyleForSpec("garage")).toBe("garage");
    expect(shellStyleForSpec("mystery", 2, 3)).toBe("garage");
    expect(shellStyleForSpec("mystery", 4, 10)).toBe("warehouse");
    expect(shellStyleForSpec("mystery", 8, 25)).toBe("hyperscale");
  });
});

describe("upgrade attachments (#118)", () => {
  const base: UpgradeAttachmentParams = { coolingType: "air", onsiteGenerationKw: 0, gridImportKw: 60, networkType: "cat6" };
  const bounds = { minX: -10, maxX: 10, minZ: -8, maxZ: 8 };

  it("is a pure mapping: same params → same plan", () => {
    expect(planAttachments(base, bounds)).toEqual(planAttachments({ ...base }, bounds));
  });

  it("baseline has cooling + substation only; upgrades add generators, solar and the fibre hut", () => {
    const kinds = (p: UpgradeAttachmentParams) => planAttachments(p, bounds).map((i) => i.kind);
    expect(kinds(base)).toEqual(["cooling", "substation"]);
    expect(kinds({ ...base, onsiteGenerationKw: 80 })).toEqual(["cooling", "generators", "substation", "solar"]);
    expect(kinds({ ...base, networkType: "fiber" })).toContain("fiberHut");
    expect(kinds({ ...base, networkType: "cat8" })).not.toContain("fiberHut");
  });

  it("changes visibly with each upgrade track", () => {
    const fp = (p: UpgradeAttachmentParams) => fingerprint(buildUpgradeAttachments(p, bounds).group);
    const variants = [
      base,
      { ...base, coolingType: "hybrid" as const },
      { ...base, coolingType: "liquid" as const },
      { ...base, onsiteGenerationKw: 25 },
      { ...base, onsiteGenerationKw: 160 },
      { ...base, gridImportKw: 3000 },
      { ...base, networkType: "fiber" as const },
    ];
    expect(new Set(variants.map(fp)).size).toBe(variants.length);
  });

  it("places attachments outside the shell bounds, with shared materials only", () => {
    const att = buildUpgradeAttachments({ coolingType: "liquid", onsiteGenerationKw: 160, gridImportKw: 2500, networkType: "fiber" }, bounds);
    expect(usesOnlyRegisteredMaterials(att.group)).toBe(true);
    for (const item of att.plan) {
      const outside = item.x < bounds.minX || item.x > bounds.maxX || item.z < bounds.minZ || item.z > bounds.maxZ;
      expect(outside, item.kind).toBe(true);
    }
    expect(att.parts.cooling).toBeDefined();
    expect(Object.keys(att.parts).sort()).toEqual(["cooling", "fiberHut", "generators", "solar", "substation"]);
  });

  it("accepts a shell directly", () => {
    const shell = buildShell({ style: "garage", rows: 2, positionsPerRow: 4 });
    const att = buildUpgradeAttachments(base, shell);
    expect(att.group.children.length).toBe(2);
  });
});

export type { Object3D };
