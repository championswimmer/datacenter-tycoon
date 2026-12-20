import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { routeToHash } from "@datacenter-tycoon/web/router/hashRouter";
import { navigateToScene, parseSceneRoute, sceneRouteToHash, useSceneRoute, validateSceneRoute } from "./routes.js";
import type { SceneRoute } from "./types.js";

describe("scene routes", () => {
  it.each([
    ["", { scene: "world" }],
    ["#", { scene: "world" }],
    ["#/", { scene: "world" }],
    ["#/world", { scene: "world" }],
    ["#/region/us_east", { scene: "district", regionId: "us_east" }],
    ["#region/eu_west", { scene: "district", regionId: "eu_west" }],
    ["#/dc/dc-1", { scene: "hall", datacenterId: "dc-1" }],
    ["#/dc/dc-1/power", { scene: "hall", datacenterId: "dc-1" }],
    ["#/dc/a%20b", { scene: "hall", datacenterId: "a b" }],
    ["#/region/%E0%A4%A", { scene: "district", regionId: "%E0%A4%A" }],
    ["#/region", { scene: "world" }],
    ["#/contracts", { scene: "world" }],
    ["#/whatever/else", { scene: "world" }],
  ] as Array<[string, SceneRoute]>)("parses %j", (hash, expected) => {
    expect(parseSceneRoute(hash)).toEqual(expected);
  });

  it("serialises routes and round-trips them", () => {
    const routes: SceneRoute[] = [
      { scene: "world" },
      { scene: "district", regionId: "ap_southeast" },
      { scene: "hall", datacenterId: "dc 7/x" },
    ];
    expect(sceneRouteToHash(routes[0]!)).toBe("#/world");
    expect(sceneRouteToHash(routes[1]!)).toBe("#/region/ap_southeast");
    for (const route of routes) expect(parseSceneRoute(sceneRouteToHash(route))).toEqual(route);
  });

  it("agrees with the 2D hashRouter on what a datacenter deep link looks like", () => {
    const twoD = routeToHash({ view: "dc", dcId: "dc-9", tab: "floor" });
    expect(parseSceneRoute(twoD)).toEqual({ scene: "hall", datacenterId: "dc-9" });
    expect(sceneRouteToHash({ scene: "hall", datacenterId: "dc-9" })).toBe("#/dc/dc-9");
  });

  it("falls back to the world for unknown regions and datacenters", () => {
    const known = { regionIds: new Set(["us_east"]), datacenterIds: new Set(["dc-1"]) };
    expect(validateSceneRoute({ scene: "district", regionId: "us_east" }, known)).toEqual({ scene: "district", regionId: "us_east" });
    expect(validateSceneRoute({ scene: "district", regionId: "mars" }, known)).toEqual({ scene: "world" });
    expect(validateSceneRoute({ scene: "hall", datacenterId: "dc-2" }, known)).toEqual({ scene: "world" });
    expect(validateSceneRoute({ scene: "hall", datacenterId: "dc-1" }, known)).toEqual({ scene: "hall", datacenterId: "dc-1" });
  });
});

describe("useSceneRoute / navigateToScene", () => {
  beforeEach(() => {
    window.location.hash = "";
  });

  it("deep links open the right scene on mount", () => {
    window.location.hash = "#/region/eu_west";
    const { result } = renderHook(() => useSceneRoute());
    expect(result.current).toEqual({ scene: "district", regionId: "eu_west" });
  });

  it("follows hash changes (back/forward) and keeps identity when only the 2D tab changes", () => {
    const { result } = renderHook(() => useSceneRoute());
    act(() => {
      window.location.hash = "#/dc/dc-1/floor";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    const hall = result.current;
    expect(hall).toEqual({ scene: "hall", datacenterId: "dc-1" });
    act(() => {
      window.location.hash = "#/dc/dc-1/power";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(result.current).toBe(hall);
  });

  it("navigateToScene pushes a hash entry; replace rewrites in place and notifies", () => {
    const { result } = renderHook(() => useSceneRoute());
    const listener = vi.fn();
    window.addEventListener("hashchange", listener);
    act(() => {
      navigateToScene({ scene: "district", regionId: "us_west" });
      window.dispatchEvent(new HashChangeEvent("hashchange")); // jsdom fires hashchange async; force for determinism
    });
    expect(window.location.hash).toBe("#/region/us_west");
    expect(result.current).toEqual({ scene: "district", regionId: "us_west" });

    act(() => navigateToScene({ scene: "world" }, { replace: true }));
    expect(window.location.hash).toBe("#/world");
    expect(result.current).toEqual({ scene: "world" });
    window.removeEventListener("hashchange", listener);
  });
});
