import { describe, expect, it } from "vitest";
import { Box3, Mesh } from "three";
import { buildGallery } from "./gallery";
import { countDrawCallsByMaterial, getMaterialRegistry, usesOnlyRegisteredMaterials } from "./materials";
import { fingerprint } from "./testUtils";

describe("gallery", () => {
  const gallery = buildGallery();

  it("lays out every builder family in labelled sections", () => {
    expect(gallery.sections).toEqual(["racks", "infrastructure", "roads", "hall equipment", "world", "buildings"]);
    const names = gallery.items.map((i) => i.name);
    for (const expected of ["12U (0.7m)", "48U (2.3m)", "cooling liquid", "road cross", "network fiber", "tree pine", "building office", "workers", "garage", "hyperscale"]) {
      expect(names, expected).toContain(expected);
    }
    expect(gallery.items.length).toBeGreaterThan(40);
  });

  it("uses only the shared materials (rack + worker shader materials included)", () => {
    expect(usesOnlyRegisteredMaterials(gallery.group)).toBe(true);
    const used = Object.keys(countDrawCallsByMaterial(gallery.group).byName).sort();
    expect(used).toEqual(["emissive", "glass", "palette", "rack", "worker"]);
    expect(getMaterialRegistry().size).toBeGreaterThanOrEqual(used.length);
  });

  it("does not overlap neighbouring items in the same row", () => {
    gallery.group.updateMatrixWorld(true);
    const boxes = gallery.items.map((i) => new Box3().setFromObject(i.object, true));
    let overlaps = 0;
    for (let a = 0; a < boxes.length; a += 1) {
      for (let b = a + 1; b < boxes.length; b += 1) {
        const x = Math.min(boxes[a]!.max.x, boxes[b]!.max.x) - Math.max(boxes[a]!.min.x, boxes[b]!.min.x);
        const z = Math.min(boxes[a]!.max.z, boxes[b]!.max.z) - Math.max(boxes[a]!.min.z, boxes[b]!.min.z);
        // shells carry attachments outside their own footprint; ignore the buildings section
        if (x > 0.5 && z > 0.5 && gallery.items[a]!.section !== "buildings" && gallery.items[b]!.section !== "buildings") overlaps += 1;
      }
    }
    expect(overlaps).toBe(0);
  });

  it("is deterministic and can skip shells", () => {
    expect(fingerprint(buildGallery().group)).toBe(fingerprint(gallery.group));
    const light = buildGallery({ includeShells: false });
    expect(light.sections).not.toContain("buildings");
    expect(light.group.getObjectByName("label-GARAGE")).toBeUndefined();
    expect((light.group.children.find((c) => (c as Mesh).isMesh) as Mesh).name).toMatch(/^label-/);
  });
});
