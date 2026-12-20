import type { WebGLRenderer } from "three";
import type { Engine } from "../../src/engine/engine.js";

// Types for the `?debug=1` hooks the browser tests read. Imported (for side effects on `Window`) by browser.ts.
declare global {
  interface Window {
    __web3d?: { engine: Engine; gl: WebGLRenderer; assets: unknown };
  }
}

export {};
