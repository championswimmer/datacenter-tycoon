import { fileURLToPath } from "node:url";
import { preview, type PreviewServer } from "vite";

const PACKAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));

export interface RunningPreview {
  /** e.g. `http://localhost:4174/` (production base). */
  url: string;
  close(): Promise<void>;
}

/** Serves `packages/web-3d/dist` exactly like `vite preview` (the same root base as production). Build first. */
export async function startPreview(port = 4174): Promise<RunningPreview> {
  const server: PreviewServer = await preview({ root: PACKAGE_ROOT, preview: { port, strictPort: true, host: "127.0.0.1" } });
  const url = server.resolvedUrls?.local[0] ?? `http://127.0.0.1:${port}/`;
  return { url, close: () => server.close() };
}
