/**
 * Verifies the assembled GitHub Pages site: serves `packages/web/dist` (3D at `/`, 2D copied to `/2d/`) with a
 * plain static file server (like Pages: no rewrites, no custom headers) and checks over HTTP that
 *   - `/` and `/2d/` load, and every script / stylesheet / font / image they reference resolves under its own prefix;
 *   - the 3D lazy payloads resolve under `/`: `models/world.glb` and the KTX2 (Basis) transcoder JS + wasm;
 *   - both builds point at the same backend API URL (same server-go instance);
 *   - the 2D build links to the default 3D root and the 3D build links to explicit `/2d/`;
 *   - the former `/3d/` URL is a static compatibility redirect to `/`;
 *   - asset filenames are content-hashed (Pages cannot set cache headers, so hashing is what busts caches).
 *
 *   node packages/web-3d/scripts/check-pages-layout.mjs packages/web/dist
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const ROOT = path.resolve(process.argv[2] ?? "packages/web/dist");
const API_HOST = "dctycoon-api-v2-production.up.railway.app";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".woff2": "font/woff2", ".jpg": "image/jpeg", ".png": "image/png", ".json": "application/json" };

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404).end("not found");
    return;
  }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

async function get(url) {
  const res = await fetch(origin + url);
  return { ok: res.ok, status: res.status, body: Buffer.from(await res.arrayBuffer()) };
}

/** Every `src` / `href` in an index.html that is a same-origin file (not an anchor to another client). */
function references(html) {
  return [...html.matchAll(/(?:src|href)="([^"#]+)"/g)].map((m) => m[1]).filter((u) => u.startsWith("/"));
}

try {
  for (const [name, prefix] of [["3D client", "/"], ["2D client", "/2d/"]]) {
    const page = await get(prefix);
    check(page.ok, `${name}: ${prefix} loads (${page.status})`);
    const html = page.body.toString();
    const refs = references(html).filter((u) => !u.endsWith("/") || u === prefix);
    check(refs.length > 0, `${name}: index.html references assets`);
    for (const ref of refs) {
      if (ref === prefix) continue;
      const inScope = prefix === "/" ? !ref.startsWith("/2d/") && !ref.startsWith("/3d/") : ref.startsWith(prefix);
      check(inScope, `${name}: ${ref} lives under its own prefix`);
      const res = await get(ref);
      check(res.ok, `${name}: ${ref} -> ${res.status}`);
    }

    check(/assets\/[^"]*-[A-Za-z0-9_-]{8}\.(js|css)/.test(html), `${name}: entry filenames are content-hashed`);
  }

  const sharedRootAssets = [
    "/CNAME",
    "/android-chrome-192x192.png",
    "/android-chrome-512x512.png",
    "/apple-touch-icon.png",
    "/favicon-16x16.png",
    "/og-image.jpg",
    "/robots.txt",
    "/site.webmanifest",
    "/sitemap.xml",
  ];
  for (const asset of sharedRootAssets) {
    const response = await get(asset);
    check(response.ok && response.body.length > 0, `3D root: shared asset ${asset} -> ${response.status}`);
  }
  const rootHtml = (await get("/")).body.toString();
  check(rootHtml.includes('name="robots" content="index, follow"'), "3D root: production indexing metadata is enabled");
  const manifest = JSON.parse((await get("/site.webmanifest")).body.toString());
  for (const icon of manifest.icons) check((await get(icon.src)).ok, `PWA manifest icon ${icon.src} resolves`);

  // url() references inside the stylesheets (fonts, images) resolve under each client's prefix.
  for (const [name, prefix, dir] of [["3D", "/", ROOT], ["2D", "/2d/", path.join(ROOT, "2d")]]) {
    const cssFiles = fs.readdirSync(path.join(dir, "assets")).filter((f) => f.endsWith(".css"));
    const urls = new Set();
    for (const css of cssFiles) {
      const text = fs.readFileSync(path.join(dir, "assets", css), "utf8");
      for (const m of text.matchAll(/url\(["']?([^"')]+)["']?\)/g)) if (!m[1].startsWith("data:")) urls.add(new URL(m[1], `${origin}${prefix}assets/${css}`).pathname);
    }
    if (name === "3D") check(urls.size > 0, `${name}: stylesheets reference ${urls.size} fonts/images`);
    for (const url of urls) {
      const res = await get(url);
      check(res.ok && url.startsWith(prefix === "/" ? "/assets/" : prefix), `${name}: css url ${url} -> ${res.status}`);
    }
  }

  // Route-level lazy chunks (#48): Vite's preload helper resolves every `import()` dependency as `<base> + "assets/X"`
  // (the `__vite__mapDeps` list), so each client's list must exist on disk under its own prefix: `/assets/` for 3D and
  // `/2d/assets/` for 2D. A wrong base would 404 every lazy route on Pages (no rewrites there).
  for (const [name, prefix, dir] of [["3D", "/", ROOT], ["2D", "/2d/", path.join(ROOT, "2d")]]) {
    const chunks = fs.readdirSync(path.join(dir, "assets")).filter((f) => f.endsWith(".js"));
    const deps = new Set();
    let baseFn = null;
    for (const file of chunks) {
      const code = fs.readFileSync(path.join(dir, "assets", file), "utf8");
      for (const m of code.matchAll(/__vite__mapDeps=\(i,m=__vite__mapDeps,d=\(m\.f\|\|\(m\.f=\[([^\]]*)\]\)\)\)/g)) {
        for (const d of m[1].matchAll(/"([^"]+)"/g)) deps.add(d[1]);
      }
      baseFn ??= code.match(/function\(\w+\)\{return"(\/[^"]*)"\+\w+\}/)?.[1] ?? null;
    }
    check(deps.size > 0, `${name}: entry lists ${deps.size} lazy chunk files to preload`);
    check(baseFn === prefix, `${name}: lazy chunk URLs are resolved against base ${prefix} (found ${baseFn})`);
    for (const dep of deps) {
      const res = await get(`${prefix}${dep}`);
      check(res.ok, `${name}: lazy chunk ${prefix}${dep} -> ${res.status}`);
    }
  }

  // 3D lazy payloads (fetched at runtime, so they are not in index.html): taken from the built JS.
  const dist3d = ROOT;
  const jsFiles = fs.readdirSync(path.join(dist3d, "assets")).filter((f) => f.endsWith(".js"));
  const js3d = jsFiles.map((f) => fs.readFileSync(path.join(dist3d, "assets", f), "utf8")).join("\n");
  const lazyUrls = new Set([...js3d.matchAll(/["'`](\/assets\/basis_transcoder-[\w-]+\.(?:js|wasm))["'`]/g)].map((m) => m[1]));
  check(lazyUrls.size === 2, `3D: KTX2 transcoder js + wasm URLs are under /assets (${[...lazyUrls].join(", ")})`);
  for (const url of lazyUrls) {
    const res = await get(url);
    check(res.ok && res.body.length > 1000, `3D: ${url} -> ${res.status} (${res.body.length} B)`);
  }
  check(js3d.includes("${vp}models/world.glb") || /\$\{\w+\}models\/world\.glb/.test(js3d) || js3d.includes("models/world.glb"), "3D: world.glb is referenced by the scene chunk");
  const glb = await get("/models/world.glb");
  check(glb.ok && glb.body.subarray(0, 4).toString() === "glTF", `3D: /models/world.glb is a GLB (${glb.status}, ${glb.body.length} B)`);

  // Same backend for both clients.
  const js2d = fs.readdirSync(path.join(ROOT, "2d", "assets")).filter((f) => f.endsWith(".js")).map((f) => fs.readFileSync(path.join(ROOT, "2d", "assets", f), "utf8")).join("\n");
  check(js2d.includes(API_HOST), `2D build embeds the API host ${API_HOST}`);
  check(js3d.includes(API_HOST), `3D build embeds the same API host ${API_HOST}`);
  const hosts = (src) => new Set([...src.matchAll(/https:\/\/dctycoon-api[\w-]*\.up\.railway\.app/g)].map((m) => m[0]));
  check([...hosts(js2d)].sort().join() === [...hosts(js3d)].sort().join(), `2D and 3D reference the same set of API origins (${[...hosts(js2d)].join(", ")})`);

  // Links between the clients.
  check(js2d.includes("Play in 3D"), "2D build contains the Play in 3D label");
  check(js3d.includes("2D version") && js3d.includes("Switch to 2D"), "3D build contains the explicit 2D links (start screen + settings)");
  check(js3d.includes("/2d/"), "3D build contains the /2d/ client link target");

  const legacy = await get("/3d/");
  const legacyHtml = legacy.body.toString();
  check(legacy.ok && legacyHtml.includes('url=/') && legacyHtml.includes('href="/'), "Legacy /3d/ page redirects to the 3D default at /");
} finally {
  server.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nPages layout OK");
