/**
 * Links between the 2D client (served at `/`) and the 3D client (served at `/3d/` on the same GitHub Pages origin, #161).
 * Same origin means one `localStorage`: saves, player identity and online run state carry over in both directions.
 * Dev servers are separate origins (2D on 5173, 3D on 5174), so the dev links point at the other dev server.
 */

export interface ClientLinkEnvironment {
  readonly BASE_URL: string;
  readonly DEV?: boolean;
}

export const DEV_2D_URL = "http://localhost:5173/";
export const DEV_3D_URL = "http://localhost:5174/";

function withTrailingSlash(base: string): string {
  return base.endsWith("/") ? base : `${base}/`;
}

/** Where the 3D client lives relative to this (2D) build. */
export function playIn3dUrl(env: ClientLinkEnvironment = import.meta.env): string {
  if (env.DEV === true) return DEV_3D_URL;
  return `${withTrailingSlash(env.BASE_URL)}3d/`;
}

/** Where the 2D client lives relative to the 3D build (whose Vite base is `<2d base>3d/` in production). */
export function view2dUrl(env: ClientLinkEnvironment = import.meta.env): string {
  const base = withTrailingSlash(env.BASE_URL);
  if (base.endsWith("/3d/")) return base.slice(0, -"3d/".length);
  return env.DEV === true ? DEV_2D_URL : "/";
}
