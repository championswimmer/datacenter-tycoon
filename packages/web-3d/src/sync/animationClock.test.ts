import { reduce, type GameState } from "@datacenter-tycoon/game-logic";
import { getTickFraction, setTickFraction } from "@datacenter-tycoon/web/store/tickFractionStore";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnimationClock, speedMultiplier, type TickFractionSource } from "./animationClock.js";
import { tickFractionStoreSource } from "./tickFractionSource.js";
import { createTestGame } from "../testing/gameStates.js";

function fakeSource(initial = 0) {
  let value = initial;
  const listeners = new Set<() => void>();
  const source: TickFractionSource = {
    get: () => value,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    set(next: number) {
      value = next;
      for (const listener of listeners) listener();
    },
    listenerCount: () => listeners.size,
  };
}

afterEach(() => setTickFraction(0));

describe("AnimationClock", () => {
  it("advances animation time at the game speed multiplier", () => {
    const fake = fakeSource();
    const clock = new AnimationClock({ source: fake.source });
    clock.setSim({ speed: 1, paused: false });
    clock.frameAt(0);
    expect(clock.frameAt(50).animationTime).toBeCloseTo(0.05, 10);
    expect(clock.frameAt(100).deltaTime).toBeCloseTo(0.05, 10);
    expect(clock.animationTime).toBeCloseTo(0.1, 10);

    clock.setSim({ speed: 3, paused: false });
    const frame = clock.frameAt(150);
    expect(frame.deltaTime).toBeCloseTo(0.15, 10);
    expect(frame.speed).toBe(3);
    expect(frame.paused).toBe(false);
    expect(clock.running).toBe(true);
  });

  it("freezes while paused, holding the last tick fraction instead of snapping to the store's 0", () => {
    const fake = fakeSource(0.6);
    const clock = new AnimationClock({ source: fake.source });
    clock.setSim({ speed: 2, paused: false });
    clock.frameAt(0);
    const running = { ...clock.frameAt(16) };
    expect(running.tickFraction).toBe(0.6);

    clock.setSim({ speed: 2, paused: true });
    fake.set(0); // the tick driver reports 0 while paused
    const first = { ...clock.frameAt(32) };
    const later = { ...clock.frameAt(1000) };
    expect(first.paused).toBe(true);
    expect(first.deltaTime).toBe(0);
    expect(later.animationTime).toBe(first.animationTime);
    expect(later.animationTime).toBe(running.animationTime);
    expect(later.tickFraction).toBe(0.6);
    expect(clock.running).toBe(false);

    clock.setSim({ speed: 2, paused: false });
    fake.set(0.1);
    expect(clock.frameAt(1016).tickFraction).toBe(0.1);
    expect(clock.frameAt(1032).animationTime).toBeGreaterThan(later.animationTime);
  });

  it("treats speed 0 like paused and clamps long frame gaps and out-of-range fractions", () => {
    const fake = fakeSource(1.7);
    const clock = new AnimationClock({ source: fake.source, maxFrameMs: 100 });
    expect(speedMultiplier({ speed: 0, paused: false })).toBe(0);
    expect(speedMultiplier({ speed: 2, paused: true })).toBe(0);
    expect(speedMultiplier({ speed: 2, paused: false })).toBe(2);
    clock.setSim({ speed: 1, paused: false });
    clock.frameAt(0);
    const frame = clock.frameAt(60_000); // a backgrounded tab
    expect(frame.deltaTime).toBeCloseTo(0.1, 10);
    expect(frame.tickFraction).toBe(1);
    fake.set(-3);
    expect(clock.frameAt(60_016).tickFraction).toBe(0);
    expect(clock.frameAt(10).deltaTime).toBe(0); // time going backwards never rewinds
  });

  it("notifies fraction changes only while running and unsubscribes cleanly", () => {
    const fake = fakeSource();
    const clock = new AnimationClock({ source: fake.source });
    const listener = vi.fn();
    clock.setSim({ speed: 1, paused: false });
    const unsubscribe = clock.onFractionChange(listener);
    fake.set(0.2);
    expect(listener).toHaveBeenCalledTimes(1);
    clock.setSim({ speed: 1, paused: true });
    fake.set(0.4);
    expect(listener).toHaveBeenCalledTimes(1);

    clock.setSim({ speed: 1, paused: false });
    clock.onFractionChange(listener); // replaces the previous subscription
    expect(fake.listenerCount()).toBe(1);
    unsubscribe();
    expect(fake.listenerCount()).toBe(0);
    clock.onFractionChange(listener);
    clock.dispose();
    expect(fake.listenerCount()).toBe(0);
    clock.dispose();
  });

  it("reads the real tickFractionStore through the adapter", () => {
    const clock = new AnimationClock({ source: tickFractionStoreSource });
    const listener = vi.fn();
    clock.onFractionChange(listener);
    clock.setSim({ speed: 1, paused: false });
    setTickFraction(0.75);
    expect(getTickFraction()).toBe(0.75);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(clock.frameAt(0).tickFraction).toBe(0.75);
    clock.dispose();
  });

  it("is driven by the sim's own pause/speed commands, and never touches gameplay state", () => {
    const clock = new AnimationClock({ source: fakeSource().source });
    let state: GameState = createTestGame();
    const before = JSON.stringify(state);
    clock.setSim(state.game);
    expect(clock.running).toBe(true);
    state = reduce(state, { type: "SetPaused", paused: true });
    clock.setSim(state.game);
    expect(clock.running).toBe(false);
    state = reduce(state, { type: "SetSpeed", speed: 3 });
    clock.setSim(state.game);
    expect(clock.running).toBe(true);
    state = reduce(state, { type: "SetSpeed", speed: 0 });
    clock.setSim(state.game);
    expect(clock.running).toBe(false);
    expect(before).toBe(JSON.stringify(createTestGame()));
  });
});

describe("AnimationClock under prefers-reduced-motion (#160)", () => {
  it("holds its pose like a paused game, even while the sim runs, and resumes when the preference is off", () => {
    const fake = fakeSource(0.4);
    let reduced = true;
    const clock = new AnimationClock({ source: fake.source, reducedMotion: () => reduced });
    clock.setSim({ speed: 3, paused: false });
    clock.frameAt(0);
    const frame = clock.frameAt(80);
    expect(frame.animationTime).toBe(0);
    expect(frame.paused).toBe(true);
    expect(clock.running).toBe(false);
    reduced = false;
    expect(clock.frameAt(160).animationTime).toBeGreaterThan(0);
    expect(clock.running).toBe(true);
  });
});
