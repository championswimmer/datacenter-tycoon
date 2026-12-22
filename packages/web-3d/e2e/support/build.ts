/**
 * Driving the rack build bar (`RackPalette`) like a player: swipe to an icon, tap it, tap empty slots. Shared by the 2D
 * floor and the 3D hall specs. The `tap…` helpers use real touch (`page.touchscreen`) at screen points and never scroll
 * anything for the player, so a bar that cannot be swiped or an icon under something else fails.
 */
import type { Locator, Page } from "@playwright/test";
import { RACK_CATALOG } from "@datacenter-tycoon/game-logic";
import { hallSlotPosition } from "../../src/scenes/hall/hallLayout.js";
import "./globals.js";
import { swipeAcross } from "./touch.js";

export const BAR = '[data-testid="rack-palette"]';

const KIND_ORDER = ["compute", "memory", "storage", "gpu"];
/** Every rack product, in the order the bar shows them. */
export const BAR_SPEC_IDS: readonly string[] = Object.values(RACK_CATALOG)
  .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.tier - b.tier)
  .map((spec) => String(spec.id));

export const paletteIcon = (page: Page, specId: string): Locator => page.locator(`${BAR} [data-spec-id="${specId}"]`);
export const barStatus = (page: Page): Locator => page.locator(BAR).getByRole("status");
export const stopButton = (page: Page): Locator => page.locator(BAR).getByRole("button", { name: /^Stop placing / });

export interface Point {
  x: number;
  y: number;
}

interface IconView {
  /** Fully inside the viewport and the bar's scroll box, and the topmost thing at its centre. */
  reachable: boolean;
  centre: Point;
  width: number;
  height: number;
  /** The scroll box, for swiping. */
  row: { left: number; right: number; y: number };
}

export async function iconView(page: Page, specId: string): Promise<IconView> {
  return paletteIcon(page, specId).evaluate((icon) => {
    const scroller = icon.closest('[role="toolbar"]')!.parentElement!;
    const box = icon.getBoundingClientRect();
    const row = scroller.getBoundingClientRect();
    const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    const hit = document.elementFromPoint(centre.x, centre.y);
    const inside =
      box.left >= Math.max(row.left, 0) - 1 && box.right <= Math.min(row.right, window.innerWidth) + 1 && box.top >= 0 && box.bottom <= window.innerHeight + 1;
    return {
      reachable: inside && hit !== null && icon.contains(hit),
      centre,
      width: box.width,
      height: box.height,
      row: { left: Math.max(row.left, 0), right: Math.min(row.right, window.innerWidth), y: centre.y },
    };
  });
}

/** Swipes the bar with a finger until the icon is fully on screen. Throws when swiping never gets there. */
export async function swipeToIcon(page: Page, specId: string): Promise<IconView> {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const view = await iconView(page, specId);
    if (view.reachable) return view;
    const { left, right, y } = view.row;
    const near = left + (right - left) * 0.3;
    const far = left + (right - left) * 0.7;
    if (view.centre.x > (left + right) / 2) await swipeAcross(page, y, far, near);
    else await swipeAcross(page, y, near, far);
    await page.waitForTimeout(80);
  }
  throw new Error(`swiping the build bar never brought ${specId} fully on screen`);
}

/** Swipe to the icon, then tap it with a finger. Blocked (`aria-disabled`) icons can be tapped too. */
export async function tapIcon(page: Page, specId: string): Promise<void> {
  const view = await swipeToIcon(page, specId);
  await page.touchscreen.tap(view.centre.x, view.centre.y);
}

export interface SlotRef {
  row: number;
  position: number;
}

export interface HallSlot extends SlotRef, Point {}

interface HallView {
  grid: { rows: number; positionsPerRow: number };
  occupied: Array<SlotRef & { specId: string }>;
}

async function hallView(page: Page): Promise<HallView> {
  return page.evaluate(() => {
    const hall = window.__web3d!.engine.controller.activeModule as unknown as {
      getDatacenter(): { grid: { rows: number; positionsPerRow: number } };
      getRackAt(row: number, position: number): { specId: string } | undefined;
    };
    const { grid } = hall.getDatacenter();
    const occupied: Array<{ row: number; position: number; specId: string }> = [];
    for (let row = 0; row < grid.rows; row += 1) {
      for (let position = 0; position < grid.positionsPerRow; position += 1) {
        const rack = hall.getRackAt(row, position);
        if (rack) occupied.push({ row, position, specId: String(rack.specId) });
      }
    }
    return { grid: { rows: grid.rows, positionsPerRow: grid.positionsPerRow }, occupied };
  });
}

/** The racks standing in the hall on screen. */
export async function hallRacks(page: Page): Promise<HallView["occupied"]> {
  return (await hallView(page)).occupied;
}

export async function hallRackAt(page: Page, slot: SlotRef): Promise<string | null> {
  return (await hallRacks(page)).find((rack) => rack.row === slot.row && rack.position === slot.position)?.specId ?? null;
}

/** Where a slot's floor tile is on screen, if a pointer there reaches the canvas and picks that very slot. */
async function slotPoints(page: Page, slots: ReadonlyArray<SlotRef & { x: number; z: number; y: number }>): Promise<HallSlot[]> {
  return page.evaluate((wanted) => {
    const { engine } = window.__web3d!;
    const camera = engine.rig.camera;
    camera.updateMatrixWorld();
    const Vector = camera.position.constructor as unknown as new (x: number, y: number, z: number) => { x: number; y: number; project(c: unknown): void };
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="scene-canvas"] canvas')!;
    const rect = canvas.getBoundingClientRect();
    const size = { width: canvas.clientWidth, height: canvas.clientHeight };
    const module = engine.controller.activeModule!;
    const found: Array<{ row: number; position: number; x: number; y: number; d: number }> = [];
    for (const slot of wanted) {
      const v = new Vector(slot.x, slot.y, slot.z);
      v.project(camera);
      const x = rect.left + (v.x * 0.5 + 0.5) * rect.width;
      const y = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
      if (document.elementFromPoint(x, y) !== canvas) continue;
      const pick = module.pick!(v.x, v.y, camera, size) as { kind: string; row?: number; position?: number } | null;
      if (pick?.kind !== "slot" || pick.row !== slot.row || pick.position !== slot.position) continue;
      found.push({ row: slot.row, position: slot.position, x, y, d: Math.hypot(x - (rect.left + rect.width / 2), y - (rect.top + rect.height / 2)) });
    }
    return found.sort((a, b) => a.d - b.d).map(({ row, position, x, y }) => ({ row, position, x, y }));
  }, slots);
}

/** `count` empty slots the player can tap right now, nearest the middle of the screen first. */
export async function emptyHallSlots(page: Page, count: number): Promise<HallSlot[]> {
  const { grid, occupied } = await hallView(page);
  const taken = new Set(occupied.map((rack) => `${rack.row}:${rack.position}`));
  const empty: Array<SlotRef & { x: number; y: number; z: number }> = [];
  for (let row = 0; row < grid.rows; row += 1) {
    for (let position = 0; position < grid.positionsPerRow; position += 1) {
      if (!taken.has(`${row}:${position}`)) empty.push({ row, position, ...hallSlotPosition({ grid }, row, position) });
    }
  }
  const points = await slotPoints(page, empty);
  if (points.length < count) throw new Error(`only ${points.length} empty slots are tappable on screen, wanted ${count}`);
  return points.slice(0, count);
}

/** Is the translucent preview rack drawn in the 3D scene? */
export async function ghostShown(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const controller = window.__web3d!.engine.controller as unknown as {
      options: { container: { getObjectByName(name: string): { visible: boolean } | undefined } };
    };
    return controller.options.container.getObjectByName("ghost-rack")?.visible ?? false;
  });
}
