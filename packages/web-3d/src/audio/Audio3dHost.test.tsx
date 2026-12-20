import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { StoreProvider } from "@datacenter-tycoon/web/store/storeContext";
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const playSound = vi.fn();
const setUsage = vi.fn();
vi.mock("@datacenter-tycoon/web/audio/AudioEngine", () => ({ playSound, ambient: { setUsage } }));

const { Audio3dHost } = await import("./Audio3dHost.js");
const { buildDatacenter, createTestGame } = await import("../testing/gameStates.js");

beforeEach(() => {
  playSound.mockClear();
  setUsage.mockClear();
});

describe("Audio3dHost (#146)", () => {
  it("plays the build chime when a datacenter appears, not for the initial state, and honours the sfx toggle", () => {
    const store = createGameStore(createTestGame());
    render(
      <StoreProvider store={store}>
        <Audio3dHost model={undefined} />
      </StoreProvider>,
    );
    expect(playSound).not.toHaveBeenCalled();
    act(() => store.dispatch({ type: "UpdateAudioSettings", settings: { sfx: false } }));
    act(() => {
      const built = buildDatacenter(store.getState(), "dc-a", "garage");
      store.dispatch({ type: "BuildDatacenter", specId: built.datacenters[0]!.spec.id, dcId: built.datacenters[0]!.id, regionId: built.datacenters[0]!.regionId });
    });
    expect(playSound).not.toHaveBeenCalled(); // sfx off
    act(() => store.dispatch({ type: "UpdateAudioSettings", settings: { sfx: true } }));
    act(() => {
      const built = buildDatacenter(store.getState(), "dc-b", "garage");
      const dc = built.datacenters.find((d) => d.id === ("dc-b" as never))!;
      store.dispatch({ type: "BuildDatacenter", specId: dc.spec.id, dcId: dc.id, regionId: dc.regionId });
    });
    expect(playSound).toHaveBeenCalledWith("success", false);
  });
});
