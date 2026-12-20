import { describe, expect, it } from "vitest";
import { projectRenderModel } from "../../model/renderModel";
import type { RenderDatacenter } from "../../model/types";
import { countDrawCallsByMaterial } from "../../render/materials";
import { buildDatacenter, createTestGame, dcId } from "../../testing/gameStates";
import { buildHallEquipment, countEquipment, planHallEquipment } from "./hallEquipment";
import { hallDimensions } from "./hallLayout";

function dcModel(spec: string): RenderDatacenter {
  const model = projectRenderModel(buildDatacenter(createTestGame(), "dc-a", spec));
  return model.datacenters.get(dcId("dc-a"))!;
}

describe("hall equipment (#113 via #135)", () => {
  it("follows the effective cooling and network types of the RenderModel", () => {
    const warehouse = dcModel("warehouse");
    const plan = planHallEquipment(warehouse);
    expect(plan.coolingType).toBe(warehouse.infrastructure.coolingType);
    expect(plan.networkType).toBe(warehouse.infrastructure.networkType);

    // An upgraded datacenter (effective types differ from the blueprint) changes the equipment.
    const upgraded: RenderDatacenter = { ...warehouse, infrastructure: { ...warehouse.infrastructure, coolingType: "liquid", networkType: "fiber" } };
    const upgradedPlan = planHallEquipment(upgraded);
    expect(upgradedPlan.coolingType).toBe("liquid");
    expect(upgradedPlan.networkType).toBe("fiber");
    expect(buildHallEquipment(upgradedPlan).userData).toMatchObject({ coolingKind: "cdu", networkType: "fiber" });
    expect(buildHallEquipment(plan).userData.coolingKind).toBe("crac");
  });

  it("keeps the equipment inside the walls and out of the rack bank", () => {
    for (const spec of ["garage", "warehouse", "hyperscale"]) {
      const dc = dcModel(spec);
      const { width, depth, bankWidth, bankDepth } = hallDimensions(dc);
      const plan = planHallEquipment(dc);
      expect(countEquipment(plan, "cooling")).toBeGreaterThanOrEqual(1);
      expect(countEquipment(plan, "pdu")).toBeGreaterThanOrEqual(1);
      for (const item of plan.items) {
        expect(Math.abs(item.x)).toBeLessThan(width / 2);
        expect(Math.abs(item.z)).toBeLessThan(depth / 2);
        const insideBank = Math.abs(item.x) < bankWidth / 2 && Math.abs(item.z) < bankDepth / 2;
        expect(insideBank).toBe(false);
      }
    }
  });

  it("scales network racks with the network upgrade level and draws in at most 3 calls", () => {
    const dc = dcModel("warehouse");
    const base = planHallEquipment(dc);
    const maxed = planHallEquipment({ ...dc, upgrades: { ...dc.upgrades, networkType: { ...dc.upgrades.networkType!, level: 2 } } });
    expect(countEquipment(maxed, "network")).toBeGreaterThan(countEquipment(base, "network"));
    expect(countDrawCallsByMaterial(buildHallEquipment(maxed)).total).toBeLessThanOrEqual(3);
  });
});
