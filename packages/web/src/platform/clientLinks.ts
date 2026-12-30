/**
 * Links between the 3D client at `/` and the explicit 2D client at `/2d/`.
 * Same-origin production saves, player identity and online run state carry over in both directions. Dev servers remain
 * independently addressable on ports 5173 and 5174, so their links point at the other server.
 */

export interface ClientLinkEnvironment {
  readonly BASE_URL: string;
  readonly DEV?: boolean;
  readonly VITE_COMPOSED_WEB_DEV?: string | boolean;
}

export const DEV_2D_URL = "http://localhost:5173/";
export const DEV_3D_URL = "http://localhost:5174/";

function withTrailingSlash(base: string): string {
  return base.endsWith("/") ? base : `${base}/`;
}

function productionRoot(baseUrl: string): string {
  const base = withTrailingSlash(baseUrl);
  if (base.endsWith("/2d/")) return base.slice(0, -"2d/".length);
  if (base.endsWith("/3d/")) return base.slice(0, -"3d/".length);
  return base;
}

/** Where the 3D client lives relative to this (2D) build. */
export function playIn3dUrl(env: ClientLinkEnvironment = import.meta.env): string {
  if (env.VITE_COMPOSED_WEB_DEV === true || env.VITE_COMPOSED_WEB_DEV === "true") {
    return productionRoot(env.BASE_URL);
  }
  if (env.DEV === true) return DEV_3D_URL;
  return productionRoot(env.BASE_URL);
}

/** Where the explicit 2D client lives relative to the 3D build. */
export function view2dUrl(env: ClientLinkEnvironment = import.meta.env): string {
  if (env.VITE_COMPOSED_WEB_DEV === true || env.VITE_COMPOSED_WEB_DEV === "true") {
    return `${productionRoot(env.BASE_URL)}2d/`;
  }
  if (env.DEV === true) return DEV_2D_URL;
  return `${productionRoot(env.BASE_URL)}2d/`;
}
