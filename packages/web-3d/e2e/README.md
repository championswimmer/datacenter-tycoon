# Headless-Chrome end-to-end scripts (manual)

Not part of `npm test`: they need a browser with WebGL (SwiftShader is fine) and `playwright-core`.

```bash
npm run build -w @datacenter-tycoon/web-3d && npx vite preview --port 4173 &
PLAYWRIGHT_PKG=/path/to/a/package.json-that-has-playwright-core CHROME_PATH=/path/to/chrome \
  E2E_OUT=/tmp/shots node e2e/build-loop.e2e.mjs        # new game → build DC → hall → place racks → accept a contract
node e2e/move-and-labels.e2e.mjs                         # two DCs, labels vs HUD, "Move on map" → MoveRackModal
node e2e/phone.e2e.mjs                                   # 390×844 touch: bottom sheets, tap-to-place, inspector
```

They read `window.__web3d` / `window.__web3dInteraction`, which exist only with `?debug=1`.
Screenshots land in `$E2E_OUT/web3d-*`.
