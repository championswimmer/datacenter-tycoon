/**
 * WebGL context loss/restore handling (#90).
 *
 * Mobile browsers (iOS Safari in particular) drop the GL context under memory pressure or when the tab is
 * backgrounded. Recovery has three escalating steps:
 *   1. `preventDefault()` on `webglcontextlost` (without it the browser never restores the context);
 *   2. if no `webglcontextrestored` arrives, ask the context to restore itself (`WEBGL_lose_context.restoreContext()`);
 *   3. if it still does not come back, report `unrecoverable` so the host can remount the canvas with a fresh
 *      renderer — still no page reload, and the game state, route and camera prefs survive.
 * All timing is injectable so the logic is unit-tested without a GPU.
 */

export type ContextLossEvent = "lost" | "restored" | "unrecoverable";
export type ContextLossListener = (event: ContextLossEvent) => void;

export interface ContextLossOptions {
  /** Wait for the browser to restore the context on its own before nudging it. Default 2000 ms. */
  restoreDelayMs?: number;
  /** After nudging, wait this long for a restore before declaring the context unrecoverable. Default 3000 ms. */
  unrecoverableDelayMs?: number;
  log?: (message: string) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/** The slice of `WebGLRenderer` the guard needs. */
export interface ContextLossRenderer {
  getContext(): { getExtension(name: string): { restoreContext(): void } | null };
  resetState(): void;
}

export class ContextLossGuard {
  private lost = false;
  private losses = 0;
  private timer: unknown = null;
  private readonly listeners = new Set<ContextLossListener>();
  private readonly restoreDelayMs: number;
  private readonly unrecoverableDelayMs: number;
  private readonly log: (message: string) => void;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(
    private readonly canvas: Pick<HTMLCanvasElement, "addEventListener" | "removeEventListener">,
    private readonly renderer: ContextLossRenderer,
    options: ContextLossOptions = {},
  ) {
    this.restoreDelayMs = options.restoreDelayMs ?? 2000;
    this.unrecoverableDelayMs = options.unrecoverableDelayMs ?? 3000;
    this.log = options.log ?? (() => undefined);
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    canvas.addEventListener("webglcontextlost", this.onLost as EventListener, false);
    canvas.addEventListener("webglcontextrestored", this.onRestored as EventListener, false);
  }

  get isLost(): boolean {
    return this.lost;
  }

  /** Number of context losses seen so far. */
  get lossCount(): number {
    return this.losses;
  }

  subscribe(listener: ContextLossListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.cancelTimer();
    this.canvas.removeEventListener("webglcontextlost", this.onLost as EventListener, false);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored as EventListener, false);
    this.listeners.clear();
  }

  private readonly onLost = (event: Pick<Event, "preventDefault">): void => {
    // Required: cancelling the event is what allows the browser to restore the context later.
    event.preventDefault();
    this.lost = true;
    this.losses += 1;
    this.log(`WebGL context lost (#${this.losses}); waiting for restore`);
    this.emit("lost");
    this.cancelTimer();
    this.timer = this.setTimer(this.nudgeRestore, this.restoreDelayMs);
  };

  private readonly onRestored = (): void => {
    if (!this.lost) return;
    this.cancelTimer();
    this.lost = false;
    // three re-initialises its GL state on this same event; clear our cached bindings so the next render re-uploads.
    this.renderer.resetState();
    this.log("WebGL context restored");
    this.emit("restored");
  };

  private readonly nudgeRestore = (): void => {
    this.timer = null;
    if (!this.lost) return;
    try {
      this.renderer.getContext().getExtension("WEBGL_lose_context")?.restoreContext();
    } catch (error) {
      this.log(`restoreContext() failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.timer = this.setTimer(this.giveUp, this.unrecoverableDelayMs);
  };

  private readonly giveUp = (): void => {
    this.timer = null;
    if (!this.lost) return;
    this.log("WebGL context could not be restored; requesting a fresh renderer");
    this.emit("unrecoverable");
  };

  private cancelTimer(): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
  }

  private emit(event: ContextLossEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }
}
