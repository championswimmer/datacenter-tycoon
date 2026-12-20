import { describe, expect, it } from "vitest";
import { DOLLY_IN, DOLLY_OUT, REDUCED_TRANSITION_DURATION_MS, SceneTransition, TRANSITION_DURATION_MS, TRANSITION_MAX_HOLD_MS } from "./transition.js";

function run(transition: SceneTransition, ready: (ms: number) => boolean, stepMs = 16, maxMs = 10_000) {
  const frames: Array<{ ms: number; opacity: number; dolly: number; swap: boolean; done: boolean }> = [];
  let ms = 0;
  while (transition.isActive && ms < maxMs) {
    ms += stepMs;
    const frame = transition.advance(stepMs / 1000, ready(ms));
    frames.push({ ms, ...frame });
  }
  return frames;
}

describe("SceneTransition", () => {
  it("is idle until started", () => {
    const transition = new SceneTransition();
    expect(transition.isActive).toBe(false);
    expect(transition.advance(0.016, true)).toMatchObject({ active: false, opacity: 0, dolly: 1, swap: false });
  });

  it("finishes in under one second when the next scene is ready, swapping exactly once at full cover", () => {
    const transition = new SceneTransition();
    transition.start();
    const frames = run(transition, () => true);
    const swaps = frames.filter((f) => f.swap);
    expect(swaps).toHaveLength(1);
    expect(swaps[0]!.opacity).toBe(1);
    expect(swaps[0]!.ms).toBeGreaterThanOrEqual(TRANSITION_DURATION_MS / 2);
    expect(swaps[0]!.ms).toBeLessThan(TRANSITION_DURATION_MS / 2 + 40);
    const last = frames[frames.length - 1]!;
    expect(last.done).toBe(true);
    expect(last.ms).toBeLessThan(1000);
    expect(last.opacity).toBe(0);
    expect(last.dolly).toBe(1);
  });

  it("fades out then in, with a dolly that pushes in then settles", () => {
    const transition = new SceneTransition();
    transition.start();
    const frames = run(transition, () => true);
    const swapIndex = frames.findIndex((f) => f.swap);
    const before = frames.slice(0, swapIndex);
    const after = frames.slice(swapIndex + 1);
    expect(before.every((f, i) => i === 0 || f.opacity >= before[i - 1]!.opacity)).toBe(true);
    expect(after.every((f, i) => i === 0 || f.opacity <= after[i - 1]!.opacity)).toBe(true);
    expect(Math.min(...before.map((f) => f.dolly))).toBeGreaterThanOrEqual(DOLLY_OUT);
    expect(Math.max(...after.map((f) => f.dolly))).toBeLessThanOrEqual(DOLLY_IN);
    expect(swapIndex).toBeGreaterThan(0);
  });

  it("holds the screen covered while the next scene is still preloading, then swaps once it is ready", () => {
    const transition = new SceneTransition();
    transition.start();
    const frames = run(transition, (ms) => ms > 1500);
    const swap = frames.find((f) => f.swap)!;
    expect(swap.ms).toBeGreaterThan(1500);
    const held = frames.filter((f) => f.ms > 400 && f.ms < 1500);
    expect(held.every((f) => f.opacity === 1 && !f.swap)).toBe(true);
  });

  it("never hangs: swaps after the maximum hold even if preloading never finishes", () => {
    const transition = new SceneTransition();
    transition.start();
    const frames = run(transition, () => false, 50);
    const swap = frames.find((f) => f.swap)!;
    expect(swap.ms).toBeLessThanOrEqual(TRANSITION_DURATION_MS / 2 + TRANSITION_MAX_HOLD_MS + 100);
    expect(frames[frames.length - 1]!.done).toBe(true);
  });

  it("copes with a long frame (tab was backgrounded) without skipping the swap", () => {
    const transition = new SceneTransition();
    transition.start();
    const first = transition.advance(5, true);
    expect(first.swap).toBe(true);
    const second = transition.advance(5, true);
    expect(second.done).toBe(true);
  });

  it("can be cancelled and restarted", () => {
    const transition = new SceneTransition();
    transition.start();
    transition.advance(0.1, true);
    expect(transition.isBeforeSwap).toBe(true);
    transition.cancel();
    expect(transition.isActive).toBe(false);
    transition.start();
    expect(transition.isBeforeSwap).toBe(true);
  });
});

describe("SceneTransition under prefers-reduced-motion (#160)", () => {
  it("never dollies and is much shorter, but still swaps exactly once at full cover", () => {
    const transition = new SceneTransition();
    transition.setReducedMotion(true);
    transition.start();
    const frames = run(transition, () => true);
    expect(frames.every((f) => f.dolly === 1)).toBe(true);
    expect(frames.filter((f) => f.swap)).toHaveLength(1);
    expect(frames.filter((f) => f.swap)[0]!.opacity).toBe(1);
    expect(frames.at(-1)!.ms).toBeLessThan(REDUCED_TRANSITION_DURATION_MS + 50);
  });
});
