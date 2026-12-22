import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { describe, expect, it, vi } from "vitest";
import { checkRackPlacement } from "@datacenter-tycoon/web/ui/floor/placeRack";
import { buildDatacenter, createTestGame, dcId, placeRack } from "../testing/gameStates";
import { createSlotStatusCheck } from "./slotStatus";

vi.mock("@datacenter-tycoon/web/ui/floor/placeRack", async (original) => {
  const actual = await original<typeof import("@datacenter-tycoon/web/ui/floor/placeRack")>();
  return { ...actual, checkRackPlacement: vi.fn(actual.checkRackPlacement) };
});

describe("slot status for the ghost", () => {
  const initial = placeRack(buildDatacenter(createTestGame(), "dc-a", "warehouse"), dcId("dc-a"), "C0", "rack-1").state;

  it("answers with the shared placement check: free, taken, or not allowed", () => {
    const check = createSlotStatusCheck(createGameStore(initial));
    expect(check("dc-a", "C1" as never, 0, 1)).toBe("ok");
    expect(check("dc-a", "C1" as never, 0, 0)).toBe("taken");
    expect(check("dc-a", "C1" as never, 99, 0)).toBe("illegal");
    expect(check("missing", "C1" as never, 0, 1)).toBe("illegal");
    const broke = createGameStore({ ...initial, player: { ...initial.player, cash: 0 } });
    expect(createSlotStatusCheck(broke)("dc-a", "C1" as never, 0, 1)).toBe("illegal");
  });

  it("is computed once per state and question (it is asked every frame), and again after the game changes", () => {
    const store = createGameStore(initial);
    vi.mocked(checkRackPlacement).mockClear();
    const check = createSlotStatusCheck(store);
    for (let frame = 0; frame < 5; frame += 1) expect(check("dc-a", "C1" as never, 0, 1)).toBe("ok");
    expect(checkRackPlacement).toHaveBeenCalledTimes(1);
    store.dispatch({ type: "PlaceRack", dcId: dcId("dc-a"), specId: "C1" as never, row: 0, position: 1, placementId: "rack-2" as never });
    expect(check("dc-a", "C1" as never, 0, 1)).toBe("taken");
  });
});
