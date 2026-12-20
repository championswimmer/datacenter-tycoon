import { describe, expect, it } from "vitest";
import { DEV_2D_URL, DEV_3D_URL, playIn3dUrl, view2dUrl } from "./clientLinks.js";

describe("2D ⇄ 3D client links (#161)", () => {
  it("production: the 3D client is /3d/ next to the 2D client", () => {
    expect(playIn3dUrl({ BASE_URL: "/" })).toBe("/3d/");
    expect(playIn3dUrl({ BASE_URL: "/sub" })).toBe("/sub/3d/");
  });

  it("production: the 3D build links back to the site root", () => {
    expect(view2dUrl({ BASE_URL: "/3d/" })).toBe("/");
    expect(view2dUrl({ BASE_URL: "/sub/3d/" })).toBe("/sub/");
  });

  it("dev servers link to each other; a standalone 3D host links to /", () => {
    expect(playIn3dUrl({ BASE_URL: "/", DEV: true })).toBe(DEV_3D_URL);
    expect(view2dUrl({ BASE_URL: "/", DEV: true })).toBe(DEV_2D_URL);
    expect(view2dUrl({ BASE_URL: "/" })).toBe("/");
  });
});
