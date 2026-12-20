import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Texture } from "three";
import { describe, expect, it, vi } from "vitest";
import { AssetLoader, fetchWithProgress, type AssetBackend, type LoadedAsset } from "./assetLoader.js";

interface TestAsset extends LoadedAsset {
  geometry: BoxGeometry;
  material: MeshBasicMaterial;
  texture: Texture;
}

/** Mock backend whose fetches are completed manually, so progress and ordering are deterministic. */
function mockBackend() {
  const fetches: Array<{
    url: string;
    progress: (loaded: number, total: number) => void;
    finish: (bytes?: number) => void;
    fail: (error: Error) => void;
    signal: AbortSignal;
  }> = [];
  const created: TestAsset[] = [];
  const backend: AssetBackend<TestAsset> = {
    fetchBytes: (url, progress, signal) =>
      new Promise((resolve, reject) => {
        fetches.push({
          url,
          progress,
          signal,
          finish: (bytes = 10) => resolve(new ArrayBuffer(bytes)),
          fail: reject,
        });
      }),
    parse: async () => {
      const geometry = new BoxGeometry();
      const texture = new Texture();
      const material = new MeshBasicMaterial({ map: texture });
      const scene = new Group();
      scene.add(new Mesh(geometry, material));
      const asset = { scene, geometry, material, texture };
      for (const resource of [geometry, material, texture]) vi.spyOn(resource, "dispose");
      created.push(asset);
      return asset;
    },
    dispose: vi.fn(),
  };
  return { backend, fetches, created };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("AssetLoader", () => {
  it("loads each URL once: concurrent and later requests share one fetch and one parsed asset", async () => {
    const { backend, fetches, created } = mockBackend();
    const loader = new AssetLoader(backend);
    const first = loader.load("/a.glb", "world");
    const second = loader.load("/a.glb", "district");
    fetches[0]!.finish();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    expect(await loader.load("/a.glb", "hall")).toBe(a);
    expect(fetches).toHaveLength(1);
    expect(created).toHaveLength(1);
    expect(loader.get("/a.glb")).toBe(a);
    expect(loader.get("/missing.glb")).toBeUndefined();
  });

  it("reports real bytes received across everything in flight, then goes idle", async () => {
    const { backend, fetches } = mockBackend();
    const loader = new AssetLoader(backend);
    const listener = vi.fn();
    loader.subscribe(listener);
    expect(loader.getSnapshot().pending).toBe(0);

    const a = loader.preload("district", ["/a.glb", "/b.glb"]);
    expect(loader.getSnapshot()).toMatchObject({ pending: 2, loadedBytes: 0, totalKnown: false, fraction: null });

    fetches[0]!.progress(250, 1000);
    fetches[1]!.progress(500, 1000);
    expect(loader.getSnapshot()).toMatchObject({ pending: 2, loadedBytes: 750, totalBytes: 2000, totalKnown: true, fraction: 0.375 });

    fetches[0]!.finish(1000);
    await tick();
    expect(loader.getSnapshot()).toMatchObject({ pending: 1, loadedBytes: 500, completed: 1 });
    fetches[1]!.finish(1000);
    await a;
    expect(loader.getSnapshot()).toMatchObject({ pending: 0, loadedBytes: 0, fraction: null });
    expect(listener).toHaveBeenCalled();
  });

  it("keeps the snapshot object stable between unchanged states (useSyncExternalStore-safe)", () => {
    const { backend, fetches } = mockBackend();
    const loader = new AssetLoader(backend);
    void loader.load("/a.glb").catch(() => undefined);
    fetches[0]!.progress(10, 100);
    const snapshot = loader.getSnapshot();
    fetches[0]!.progress(10, 100);
    expect(loader.getSnapshot()).toBe(snapshot);
    fetches[0]!.progress(20, 100);
    expect(loader.getSnapshot()).not.toBe(snapshot);
  });

  it("disposes an asset's geometry, material and texture when its last owning scene unloads", async () => {
    const { backend, fetches, created } = mockBackend();
    const loader = new AssetLoader(backend);
    const shared = loader.load("/shared.glb", "district");
    const only = loader.load("/only-hall.glb", "hall");
    void loader.load("/shared.glb", "hall");
    fetches[0]!.finish();
    fetches[1]!.finish();
    await Promise.all([shared, only]);

    // Hall unloads: shared stays (district still owns it), hall-only is disposed.
    expect(loader.releaseScene("hall")).toBe(1);
    const [sharedAsset, onlyAsset] = created as [TestAsset, TestAsset];
    expect(onlyAsset.geometry.dispose).toHaveBeenCalledTimes(1);
    expect(onlyAsset.material.dispose).toHaveBeenCalledTimes(1);
    expect(onlyAsset.texture.dispose).toHaveBeenCalledTimes(1);
    expect(sharedAsset.geometry.dispose).not.toHaveBeenCalled();
    expect(loader.has("/only-hall.glb")).toBe(false);

    expect(loader.releaseScene("district")).toBe(1);
    expect(sharedAsset.geometry.dispose).toHaveBeenCalledTimes(1);
    expect(sharedAsset.texture.dispose).toHaveBeenCalledTimes(1);
    expect(loader.size).toBe(0);
  });

  it("aborts in-flight loads of a released scene and frees anything that finishes late", async () => {
    const { backend, fetches, created } = mockBackend();
    const loader = new AssetLoader(backend);
    const pending = loader.load("/a.glb", "hall");
    const rejected = expect(pending).rejects.toThrow(/cancelled/);
    loader.releaseScene("hall");
    expect(fetches[0]!.signal.aborted).toBe(true);
    fetches[0]!.finish();
    await rejected;
    expect(created[0]!.geometry.dispose).toHaveBeenCalledTimes(1);
    expect(loader.getSnapshot().pending).toBe(0);
  });

  it("evicts failed loads so they can be retried", async () => {
    const { backend, fetches } = mockBackend();
    const loader = new AssetLoader(backend);
    const first = loader.load("/a.glb", "world");
    fetches[0]!.fail(new Error("404"));
    await expect(first).rejects.toThrow("404");
    expect(loader.has("/a.glb")).toBe(false);
    const retry = loader.load("/a.glb", "world");
    fetches[1]!.finish();
    await expect(retry).resolves.toBeDefined();
  });

  it("never disposes app-lifetime assets via scene release, and releases them explicitly", async () => {
    const { backend, fetches, created } = mockBackend();
    const loader = new AssetLoader(backend);
    const promise = loader.load("/palette.glb");
    fetches[0]!.finish();
    await promise;
    loader.releaseScene("world");
    expect(created[0]!.geometry.dispose).not.toHaveBeenCalled();
    loader.release("/palette.glb");
    expect(created[0]!.geometry.dispose).toHaveBeenCalledTimes(1);
  });

  it("dispose() frees everything, stops the backend and rejects further loads", async () => {
    const { backend, fetches, created } = mockBackend();
    const loader = new AssetLoader(backend);
    const ready = loader.load("/a.glb", "world");
    fetches[0]!.finish();
    await ready;
    loader.dispose();
    expect(created[0]!.material.dispose).toHaveBeenCalledTimes(1);
    expect(backend.dispose).toHaveBeenCalledTimes(1);
    await expect(loader.load("/b.glb")).rejects.toThrow(/disposed/);
  });
});

describe("fetchWithProgress", () => {
  function streamResponse(chunks: number[], headers: Record<string, string> = {}): Response {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const size of chunks) controller.enqueue(new Uint8Array(size).fill(7));
        controller.close();
      },
    });
    return new Response(stream, { headers });
  }

  it("reports cumulative bytes per chunk and returns the concatenated body", async () => {
    const progress = vi.fn();
    const fetchImpl = vi.fn(async () => streamResponse([100, 200, 50], { "content-length": "350" })) as unknown as typeof fetch;
    const buffer = await fetchWithProgress("/x.glb", progress, new AbortController().signal, fetchImpl);
    expect(buffer.byteLength).toBe(350);
    expect(new Uint8Array(buffer)[349]).toBe(7);
    expect(progress.mock.calls.map((call) => call[0])).toEqual([0, 100, 300, 350]);
    expect(progress).toHaveBeenLastCalledWith(350, 350);
  });

  it("reports an unknown total as 0 and rejects HTTP errors", async () => {
    const progress = vi.fn();
    await fetchWithProgress("/x.glb", progress, new AbortController().signal, (async () => streamResponse([10])) as unknown as typeof fetch);
    expect(progress).toHaveBeenLastCalledWith(10, 0);
    await expect(
      fetchWithProgress("/x.glb", progress, new AbortController().signal, (async () => new Response("no", { status: 404 })) as unknown as typeof fetch),
    ).rejects.toThrow(/404/);
  });
});
