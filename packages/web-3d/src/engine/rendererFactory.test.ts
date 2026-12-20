import { NeutralToneMapping, NoToneMapping, PCFShadowMap, SRGBColorSpace, type WebGLRenderer } from "three";
import { describe, expect, it, vi } from "vitest";
import {
  applyRendererSettings,
  setToneMappingOwner,
  clampDpr,
  DPR_CAP_DESKTOP,
  DPR_CAP_MOBILE,
  dprCapFor,
  dprForFactor,
  detectWebGL2,
  isCoarsePointerDevice,
} from "./rendererFactory.js";
import { ContextLossGuard, type ContextLossEvent } from "./contextLoss.js";

describe("pixel ratio", () => {
  it("caps at 2 on desktop and 1.5 on coarse-pointer devices", () => {
    expect(dprCapFor(false)).toBe(DPR_CAP_DESKTOP);
    expect(dprCapFor(true)).toBe(DPR_CAP_MOBILE);
    expect(clampDpr(3, dprCapFor(false))).toBe(2);
    expect(clampDpr(3, dprCapFor(true))).toBe(1.5);
    expect(clampDpr(0.5, 2)).toBe(1);
    expect(clampDpr(Number.NaN, 2)).toBe(1);
  });

  it("detects coarse pointers through matchMedia", () => {
    expect(isCoarsePointerDevice({ matchMedia: () => ({ matches: true }) as MediaQueryList })).toBe(true);
    expect(isCoarsePointerDevice({ matchMedia: () => ({ matches: false }) as MediaQueryList })).toBe(false);
    expect(isCoarsePointerDevice(undefined)).toBe(false);
  });

  it("maps a performance factor to a quantised pixel ratio between 1 and the cap", () => {
    expect(dprForFactor(1, 2)).toBe(2);
    expect(dprForFactor(0, 2)).toBe(1);
    expect(dprForFactor(0.5, 2)).toBe(1.5);
    expect(dprForFactor(0.5, 1.5)).toBe(1.25);
    expect(dprForFactor(Number.NaN, 2)).toBe(2);
    expect(dprForFactor(5, 1.5)).toBe(1.5);
  });
});

describe("applyRendererSettings", () => {
  const fakeRenderer = () =>
    ({ shadowMap: { enabled: false, type: 0 }, toneMapping: 0, outputColorSpace: "", toneMappingExposure: 0 }) as unknown as WebGLRenderer;

  it("sets sRGB output, Neutral tone mapping and PCF shadows (idempotent, so it can be re-applied after R3F's defaults)", () => {
    const renderer = fakeRenderer();
    renderer.toneMapping = 4; // R3F's ACES default
    applyRendererSettings(renderer);
    applyRendererSettings(renderer);
    expect(renderer.outputColorSpace).toBe(SRGBColorSpace);
    expect(renderer.toneMapping).toBe(NeutralToneMapping);
    expect(renderer.shadowMap.enabled).toBe(true);
    expect(renderer.shadowMap.type).toBe(PCFShadowMap);
  });

  it("leaves tone mapping to the post-processing chain once it takes ownership", () => {
    const renderer = fakeRenderer();
    setToneMappingOwner("postprocessing");
    applyRendererSettings(renderer);
    expect(renderer.toneMapping).toBe(NoToneMapping);
    setToneMappingOwner("renderer");
    applyRendererSettings(renderer);
    expect(renderer.toneMapping).toBe(NeutralToneMapping);
  });
});

describe("detectWebGL2", () => {
  it("reports unsupported when no webgl2 context exists", () => {
    const doc = { createElement: () => ({ getContext: () => null }) } as unknown as Document;
    expect(detectWebGL2(doc)).toEqual({
      supported: false,
      reason: "This browser or device does not provide WebGL 2",
    });
  });

  it("reports supported and releases the probe context", () => {
    const loseContext = vi.fn();
    const doc = {
      createElement: () => ({ getContext: () => ({ getExtension: () => ({ loseContext }) }) }),
    } as unknown as Document;
    expect(detectWebGL2(doc)).toEqual({ supported: true });
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("treats a throwing probe as unsupported", () => {
    const doc = {
      createElement: () => {
        throw new Error("boom");
      },
    } as unknown as Document;
    expect(detectWebGL2(doc)).toEqual({ supported: false, reason: "boom" });
  });
});

describe("ContextLossGuard", () => {
  function setup() {
    const handlers = new Map<string, (event: unknown) => void>();
    const canvas = {
      addEventListener: (type: string, fn: (event: unknown) => void) => handlers.set(type, fn),
      removeEventListener: (type: string) => handlers.delete(type),
    };
    const restoreContext = vi.fn();
    const renderer = {
      getContext: () => ({ getExtension: () => ({ restoreContext }) }),
      resetState: vi.fn(),
    };
    const timers: Array<{ fn: () => void; ms: number; id: number; live: boolean }> = [];
    const guard = new ContextLossGuard(canvas, renderer, {
      restoreDelayMs: 100,
      unrecoverableDelayMs: 200,
      setTimer: (fn, ms) => {
        const timer = { fn, ms, id: timers.length, live: true };
        timers.push(timer);
        return timer.id;
      },
      clearTimer: (id) => {
        const timer = timers[id as number];
        if (timer) timer.live = false;
      },
    });
    const events: ContextLossEvent[] = [];
    guard.subscribe((event) => events.push(event));
    const fire = (type: string) => {
      const preventDefault = vi.fn();
      handlers.get(type)?.({ preventDefault });
      return preventDefault;
    };
    const runTimers = () => {
      for (const timer of [...timers]) {
        if (timer.live) {
          timer.live = false;
          timer.fn();
        }
      }
    };
    return { guard, renderer, restoreContext, events, fire, runTimers, handlers, timers };
  }

  it("cancels the loss event so the browser may restore, and tracks state", () => {
    const { guard, events, fire } = setup();
    const preventDefault = fire("webglcontextlost");
    expect(preventDefault).toHaveBeenCalled();
    expect(guard.isLost).toBe(true);
    expect(guard.lossCount).toBe(1);
    expect(events).toEqual(["lost"]);
  });

  it("recovers on webglcontextrestored: resets renderer state, notifies, cancels pending nudges", () => {
    const { guard, renderer, restoreContext, events, fire, runTimers } = setup();
    fire("webglcontextlost");
    fire("webglcontextrestored");
    expect(guard.isLost).toBe(false);
    expect(renderer.resetState).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["lost", "restored"]);
    runTimers();
    expect(restoreContext).not.toHaveBeenCalled();
    expect(events).toEqual(["lost", "restored"]);
  });

  it("nudges restoreContext when the browser does not restore, then reports unrecoverable", () => {
    const { restoreContext, events, fire, runTimers } = setup();
    fire("webglcontextlost");
    runTimers(); // restore delay elapsed
    expect(restoreContext).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["lost"]);
    runTimers(); // unrecoverable delay elapsed
    expect(events).toEqual(["lost", "unrecoverable"]);
  });

  it("recovers after a nudge if the restore event arrives late", () => {
    const { guard, events, fire, runTimers } = setup();
    fire("webglcontextlost");
    runTimers();
    fire("webglcontextrestored");
    runTimers();
    expect(guard.isLost).toBe(false);
    expect(events).toEqual(["lost", "restored"]);
  });

  it("counts repeated losses and ignores spurious restore events", () => {
    const { guard, events, fire } = setup();
    fire("webglcontextrestored");
    expect(events).toEqual([]);
    fire("webglcontextlost");
    fire("webglcontextrestored");
    fire("webglcontextlost");
    expect(guard.lossCount).toBe(2);
  });

  it("removes listeners and timers on dispose", () => {
    const { guard, handlers, fire, runTimers, events } = setup();
    fire("webglcontextlost");
    guard.dispose();
    expect(handlers.size).toBe(0);
    runTimers();
    expect(events).toEqual(["lost"]);
  });
});
