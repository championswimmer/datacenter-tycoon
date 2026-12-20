import { reduce, type GameState } from "@datacenter-tycoon/game-logic";
import { describe, expect, it, vi } from "vitest";
import { buildDatacenter, createTestGame, dcId, placeRack } from "../testing/gameStates";
import { AmbientHum, SCENE_HUM, humFor, zoomFraction } from "./ambient3d";
import { deriveSfx } from "./sfx3d";

function withRepairing(state: GameState, repairing: boolean): GameState {
  return {
    ...state,
    datacenters: state.datacenters.map((dc) => ({
      ...dc,
      placements: dc.placements.map((placement, i) => (i === 0 ? { ...placement, health: repairing ? ("repairing" as const) : ("healthy" as const), repairProgressDays: repairing ? 1 : 0 } : placement)),
    })),
  };
}

describe("3D sound effects (#146)", () => {
  const empty = createTestGame();
  const built = buildDatacenter(empty, "dc-a", "garage");
  const withRack = placeRack(built, dcId("dc-a"), "C0", "r1").state;

  it("chimes when a datacenter comes up, buzzes when a rack fails and chimes when the repair is done", () => {
    expect(deriveSfx(empty, built)).toEqual(["success"]);
    expect(deriveSfx(withRack, withRepairing(withRack, true))).toEqual(["error"]);
    expect(deriveSfx(withRepairing(withRack, true), withRepairing(withRack, false))).toEqual(["success"]);
  });

  it("stays silent for everything else (placing a rack is handled by the picker and the spend sound)", () => {
    expect(deriveSfx(built, withRack)).toEqual([]);
    expect(deriveSfx(withRack, withRack)).toEqual([]);
    expect(deriveSfx(withRack, reduce(withRack, { type: "Subtick" }))).toEqual([]);
  });

  it("respects the audio settings toggles", () => {
    const off = (patch: object): GameState => ({ ...built, audioSettings: { master: true, music: true, sfx: true, money: true, ambient: true, ...patch } });
    expect(deriveSfx(empty, off({ sfx: false }))).toEqual([]);
    expect(deriveSfx(empty, off({ master: false }))).toEqual([]);
    expect(deriveSfx(empty, off({ sfx: true }))).toEqual(["success"]);
  });
});

describe("ambient hum by zoom and activity (#146)", () => {
  it("normalises zoom within the scene's distance bounds", () => {
    const bounds = { minDistance: 10, maxDistance: 110 };
    expect(zoomFraction(10, bounds)).toBe(0);
    expect(zoomFraction(60, bounds)).toBeCloseTo(0.5);
    expect(zoomFraction(500, bounds)).toBe(1);
    expect(zoomFraction(5, { minDistance: 5, maxDistance: 5 })).toBe(0);
  });

  it("is louder close up, in the hall and with more active racks", () => {
    const base = { scene: "hall" as const, zoom: 0, activeRacks: 40, totalRacks: 50 };
    const near = humFor(base);
    expect(humFor({ ...base, zoom: 1 }).scale).toBeLessThan(near.scale);
    expect(humFor({ ...base, scene: "district" }).scale).toBeLessThan(near.scale);
    expect(humFor({ ...base, scene: "world" }).load).toBeLessThan(humFor({ ...base, scene: "district" }).load);
    expect(humFor({ ...base, activeRacks: 10 }).scale).toBeLessThan(near.scale);
    expect(humFor({ ...base, activeRacks: 0 })).toEqual({ load: 0, scale: 0 });
    expect(SCENE_HUM.hall).toBeGreaterThan(SCENE_HUM.district);
  });

  it("pushes to the engine only on change and never while ambient sound is off", () => {
    const setUsage = vi.fn();
    const hum = new AmbientHum({ setUsage });
    const input = { scene: "hall" as const, zoom: 0.2, activeRacks: 8, totalRacks: 10 };
    hum.update(input, { master: true, ambient: true });
    hum.update(input, { master: true, ambient: true });
    expect(setUsage).toHaveBeenCalledTimes(1);
    hum.update({ ...input, zoom: 0.9 }, { master: true, ambient: true });
    expect(setUsage).toHaveBeenCalledTimes(2);
    expect(hum.update(input, { master: true, ambient: false })).toBeNull();
    expect(hum.update(input, { master: false, ambient: true })).toBeNull();
    expect(setUsage).toHaveBeenCalledTimes(2);
    hum.invalidate();
    hum.update({ ...input, zoom: 0.9 }, { master: true, ambient: true });
    expect(setUsage).toHaveBeenCalledTimes(3);
  });
});
