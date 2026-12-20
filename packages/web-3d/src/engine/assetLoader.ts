/**
 * Asset loader service (#95): one place that loads, caches, tracks and disposes every glTF asset.
 *
 * - **Backend** (`AssetBackend`) does the I/O: fetch bytes with progress, then parse. The default backend wires
 *   `GLTFLoader` + `MeshoptDecoder` + `KTX2Loader` (Basis transcoder emitted by Vite as a same-origin asset, see `GltfBackendOptions.transcoderPath`).
 *   Tests inject a mock backend.
 * - **Cache** by URL: concurrent and repeated requests share one fetch/parse; a failed load is evicted so it can retry.
 * - **Scene ownership**: `preload(sceneId, urls)` / `load(url, sceneId)` register the scene as an owner of the asset;
 *   `releaseScene(sceneId)` drops ownership and disposes assets nobody else owns (geometries, materials, textures).
 * - **Progress**: `getSnapshot()` / `subscribe()` (shaped for `useSyncExternalStore`) report real bytes received for
 *   everything in flight, which the loading overlay renders.
 */
import type { Object3D, WebGLRenderer } from "three";
import { disposeObject3D } from "./disposal.js";

/** Anything the backend can return; glTF results expose their root as `scene`. */
export interface LoadedAsset {
  scene: Object3D;
}

export interface AssetBackend<TAsset extends LoadedAsset = LoadedAsset> {
  /** Fetches the raw bytes, reporting progress. `total` is 0 when the size is unknown. */
  fetchBytes(url: string, onProgress: (loaded: number, total: number) => void, signal: AbortSignal): Promise<ArrayBuffer>;
  parse(bytes: ArrayBuffer, url: string): Promise<TAsset>;
  dispose?(): void;
}

export interface AssetProgress {
  /** Number of assets currently downloading or parsing. */
  pending: number;
  loadedBytes: number;
  /** Sum of known totals; `totalKnown` is false when any in-flight asset has no content-length. */
  totalBytes: number;
  totalKnown: boolean;
  /** 0..1, or `null` when the total is unknown. */
  fraction: number | null;
  /** Assets completed since the loader went from idle to busy. */
  completed: number;
}

interface Entry<TAsset extends LoadedAsset> {
  url: string;
  promise: Promise<TAsset>;
  asset?: TAsset;
  owners: Set<string>;
  loaded: number;
  total: number;
  status: "loading" | "ready" | "failed";
  abort: AbortController;
}

export const GLOBAL_OWNER = "__global__";

const IDLE: AssetProgress = {
  pending: 0,
  loadedBytes: 0,
  totalBytes: 0,
  totalKnown: true,
  fraction: null,
  completed: 0,
};

export class AssetLoader<TAsset extends LoadedAsset = LoadedAsset> {
  private readonly entries = new Map<string, Entry<TAsset>>();
  private readonly listeners = new Set<() => void>();
  private snapshot: AssetProgress = IDLE;
  private completed = 0;
  private disposed = false;

  constructor(private readonly backend: AssetBackend<TAsset>) {}

  /** Loads (or reuses) an asset. `owner` is the scene that holds it; omit for an app-lifetime asset. */
  load(url: string, owner: string = GLOBAL_OWNER): Promise<TAsset> {
    if (this.disposed) return Promise.reject(new Error("AssetLoader is disposed"));
    const existing = this.entries.get(url);
    if (existing) {
      existing.owners.add(owner);
      return existing.promise;
    }
    const abort = new AbortController();
    const entry: Entry<TAsset> = {
      url,
      owners: new Set([owner]),
      loaded: 0,
      total: 0,
      status: "loading",
      abort,
      promise: undefined as unknown as Promise<TAsset>,
    };
    entry.promise = this.run(entry);
    this.entries.set(url, entry);
    this.publish();
    return entry.promise;
  }

  /** Starts loading everything a scene needs, owned by that scene. Resolves when all are ready. */
  async preload(sceneId: string, urls: readonly string[]): Promise<TAsset[]> {
    return Promise.all(urls.map((url) => this.load(url, sceneId)));
  }

  /** The cached asset if it has finished loading. */
  get(url: string): TAsset | undefined {
    return this.entries.get(url)?.asset;
  }

  has(url: string): boolean {
    return this.entries.has(url);
  }

  /** Number of cached or in-flight assets. */
  get size(): number {
    return this.entries.size;
  }

  /** Drops a scene's ownership; assets nobody else owns are aborted (if loading) or disposed (if ready). */
  releaseScene(sceneId: string): number {
    let released = 0;
    for (const entry of [...this.entries.values()]) {
      if (!entry.owners.delete(sceneId) || entry.owners.size > 0) continue;
      this.evict(entry);
      released += 1;
    }
    this.publish();
    return released;
  }

  /** Explicitly releases one asset regardless of owners. */
  release(url: string): void {
    const entry = this.entries.get(url);
    if (!entry) return;
    this.evict(entry);
    this.publish();
  }

  getSnapshot = (): AssetProgress => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of [...this.entries.values()]) this.evict(entry);
    this.backend.dispose?.();
    this.snapshot = IDLE;
    this.notify();
    this.listeners.clear();
  }

  private async run(entry: Entry<TAsset>): Promise<TAsset> {
    try {
      const bytes = await this.backend.fetchBytes(
        entry.url,
        (loaded, total) => {
          entry.loaded = loaded;
          entry.total = total > 0 ? Math.max(total, loaded) : 0;
          this.publish();
        },
        entry.abort.signal,
      );
      entry.loaded = Math.max(entry.loaded, bytes.byteLength);
      if (entry.total > 0) entry.total = Math.max(entry.total, entry.loaded);
      const asset = await this.backend.parse(bytes, entry.url);
      if (entry.abort.signal.aborted || this.entries.get(entry.url) !== entry) {
        // Released while loading: free it straight away so nothing leaks.
        disposeObject3D(asset.scene);
        throw new Error(`Asset load cancelled: ${entry.url}`);
      }
      entry.asset = asset;
      entry.status = "ready";
      this.completed += 1;
      return asset;
    } catch (error) {
      entry.status = "failed";
      if (this.entries.get(entry.url) === entry) this.entries.delete(entry.url); // allow retry
      throw error;
    } finally {
      this.publish();
    }
  }

  private evict(entry: Entry<TAsset>): void {
    this.entries.delete(entry.url);
    if (entry.status === "loading") entry.abort.abort();
    if (entry.asset) disposeObject3D(entry.asset.scene);
  }

  private publish(): void {
    let pending = 0;
    let loaded = 0;
    let total = 0;
    let known = true;
    for (const entry of this.entries.values()) {
      if (entry.status !== "loading") continue;
      pending += 1;
      loaded += entry.loaded;
      total += entry.total;
      if (entry.total === 0) known = false;
    }
    if (pending === 0) {
      if (this.snapshot === IDLE) return;
      this.completed = 0;
      this.snapshot = IDLE;
    } else {
      const next: AssetProgress = {
        pending,
        loadedBytes: loaded,
        totalBytes: total,
        totalKnown: known,
        fraction: known && total > 0 ? Math.min(1, loaded / total) : null,
        completed: this.completed,
      };
      const prev = this.snapshot;
      if (
        prev.pending === next.pending &&
        prev.loadedBytes === next.loadedBytes &&
        prev.totalBytes === next.totalBytes &&
        prev.totalKnown === next.totalKnown &&
        prev.completed === next.completed
      ) {
        return;
      }
      this.snapshot = next;
    }
    this.notify();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

/** Streams `url` into memory, reporting bytes received. Falls back to `arrayBuffer()` when streaming is unavailable. */
export async function fetchWithProgress(
  url: string,
  onProgress: (loaded: number, total: number) => void,
  signal: AbortSignal,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<ArrayBuffer> {
  const response = await fetchImpl(url, { signal });
  if (!response.ok) throw new Error(`Failed to load ${url}: ${response.status} ${response.statusText}`);
  const total = Number(response.headers.get("content-length")) || 0;
  onProgress(0, total);
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    onProgress(buffer.byteLength, total || buffer.byteLength);
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

export interface GltfBackendOptions {
  /**
   * URL prefix to serve the Basis transcoder from. Default: unset, which makes three's `KTX2Loader` resolve
   * `basis_transcoder.{js,wasm}` through `new URL(..., import.meta.url)`; Vite then emits them as hashed assets of
   * our own build (same origin, long-cacheable, no copy step, always the pinned three version).
   */
  transcoderPath?: string;
  /** Supplies the renderer for KTX2 format detection once it exists. */
  getRenderer?: () => WebGLRenderer | null;
  fetchImpl?: typeof fetch;
}

/** Default backend: GLTFLoader + MeshoptDecoder + KTX2Loader, imported lazily so they only cost bytes when needed. */
export function createGltfBackend(options: GltfBackendOptions = {}): AssetBackend<import("three/examples/jsm/loaders/GLTFLoader.js").GLTF> {
  type Loaders = {
    gltf: import("three/examples/jsm/loaders/GLTFLoader.js").GLTFLoader;
    ktx2: import("three/examples/jsm/loaders/KTX2Loader.js").KTX2Loader;
  };
  let loaders: Promise<Loaders> | null = null;
  let ktx2Detected = false;

  const ensureLoaders = (): Promise<Loaders> => {
    loaders ??= (async () => {
      const [{ GLTFLoader }, { KTX2Loader }, { MeshoptDecoder }] = await Promise.all([
        import("three/examples/jsm/loaders/GLTFLoader.js"),
        import("three/examples/jsm/loaders/KTX2Loader.js"),
        import("three/examples/jsm/libs/meshopt_decoder.module.js"),
      ]);
      const ktx2 = new KTX2Loader();
      if (options.transcoderPath) ktx2.setTranscoderPath(options.transcoderPath);
      const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2);
      return { gltf, ktx2 };
    })();
    return loaders;
  };

  return {
    fetchBytes: (url, onProgress, signal) => fetchWithProgress(url, onProgress, signal, options.fetchImpl),
    async parse(bytes, url) {
      const { gltf, ktx2 } = await ensureLoaders();
      const renderer = options.getRenderer?.();
      if (renderer && !ktx2Detected) {
        ktx2.detectSupport(renderer);
        ktx2Detected = true;
      }
      const basePath = url.slice(0, url.lastIndexOf("/") + 1);
      return new Promise((resolve, reject) => gltf.parse(bytes, basePath, resolve, reject));
    },
    dispose() {
      void loaders?.then(({ ktx2 }) => ktx2.dispose());
      loaders = null;
    },
  };
}
