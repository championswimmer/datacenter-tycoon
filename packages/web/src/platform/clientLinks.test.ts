import { describe, expect, it } from "vitest";
import { DEV_2D_URL, DEV_3D_URL, playIn3dUrl, view2dUrl } from "./clientLinks.js";

describe("2D ⇄ 3D client links (#161)", () => {
  it("production: the 3D client is the default at the site root", () => {
    expect(playIn3dUrl({ BASE_URL: "/2d/" })).toBe("/");
    expect(playIn3dUrl({ BASE_URL: "/sub/2d/" })).toBe("/sub/");
    expect(playIn3dUrl({ BASE_URL: "/" })).toBe("/");
  });

  it("production: 2D is explicit at /2d/", () => {
    expect(view2dUrl({ BASE_URL: "/" })).toBe("/2d/");
    expect(view2dUrl({ BASE_URL: "/sub/" })).toBe("/sub/2d/");
    expect(view2dUrl({ BASE_URL: "/3d/" })).toBe("/2d/");
  });

  it("dev servers link to each other directly", () => {
    expect(playIn3dUrl({ BASE_URL: "/", DEV: true })).toBe(DEV_3D_URL);
    expect(view2dUrl({ BASE_URL: "/", DEV: true })).toBe(DEV_2D_URL);
  });

  it("composed dev keeps both clients on one origin", () => {
    expect(playIn3dUrl({ BASE_URL: "/2d/", DEV: true, VITE_COMPOSED_WEB_DEV: "true" })).toBe("/");
    expect(view2dUrl({ BASE_URL: "/", DEV: true, VITE_COMPOSED_WEB_DEV: "true" })).toBe("/2d/");
  });
});
