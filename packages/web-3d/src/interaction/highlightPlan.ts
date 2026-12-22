/**
 * Highlight plan (#141–#143): what to draw for the current interaction state, as plain data. `HighlightRenderer`
 * (`highlights.ts`) turns the plan into pooled meshes; keeping the decision pure means it is tested without a GPU.
 *
 * Highlights are deliberately cheap — thin box frames and one translucent ghost rack — instead of the pmndrs `Outline`
 * effect: `Outline` needs the look epic's `EffectComposer` (#148/#150) and a selection layer pass per frame, and the two
 * epics must not fight over the composer. #150 can add `Outline` on top of this plan (selection = `frames` with
 * `role: "selection"`) and drop the frames for it without touching picking or the HUD.
 */
import { RACK_DEPTH, RACK_WIDTH_BY_CLASS, getRackFormFactor, rackHeightWorld } from "../render/rackFormFactor";
import { SLOT_PITCH_X } from "../render/dimensions";
import { hallRackYaw, hallSlotPosition, type HallGridSource } from "../scenes/hall/hallLayout";
import type { InteractionState } from "./interactionStore";
import type { PickableRack } from "./hallPicking";
import type { SlotStatus } from "./slotStatus";

export type HighlightRole = "hover" | "selection" | "legal" | "illegal" | "buildLot";

export interface FramePlan {
  key: string;
  role: HighlightRole;
  /** Centre and size of the frame's box (world units). */
  cx: number;
  cy: number;
  cz: number;
  w: number;
  h: number;
  d: number;
  /** Bar thickness. */
  t: number;
}

export interface GhostPlan {
  specId: string;
  widthClass: "narrow" | "standard" | "wide";
  heightU: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  legal: boolean;
}

export interface HighlightPlan {
  frames: FramePlan[];
  ghost: GhostPlan | null;
}

export const EMPTY_PLAN: HighlightPlan = { frames: [], ghost: null };

export interface HallHighlightContext {
  datacenterId: string;
  grid: HallGridSource["grid"];
  rackById(id: string): PickableRack | undefined;
  /** May `specId` go into this slot right now? Asked every frame while a ghost is up, so it must be cheap when unchanged. */
  slotStatus(specId: string, row: number, position: number): SlotStatus;
}

export interface DistrictHighlightContext {
  /** Ground rectangle of each lot (world), by datacenter id. */
  lots: ReadonlyMap<string, { minX: number; maxX: number; minZ: number; maxZ: number }>;
  /** Ground rectangle of every free buildable lot and every infrastructure lot (world), by game-logic lot id. */
  lotRects: ReadonlyMap<string, { minX: number; maxX: number; minZ: number; maxZ: number }>;
  /** Destination datacenters that can take the rack being moved (from `listRackMoveTargets`). */
  legalTargets: ReadonlySet<string>;
}

export interface HighlightContext {
  hall?: HallHighlightContext;
  district?: DistrictHighlightContext;
}

const HALL_FRAME_T = 0.025;
const HALL_PAD = 0.07;

function rackFrame(ctx: HallHighlightContext, rack: PickableRack, role: HighlightRole, pad = HALL_PAD): FramePlan {
  const form = getRackFormFactor({ specId: rack.specId, kind: rack.kind, tier: rack.tier });
  const c = hallSlotPosition({ grid: ctx.grid }, rack.slot.row, rack.slot.position);
  const height = rackHeightWorld(form.heightU);
  return {
    key: `${role}:rack:${rack.id}`,
    role,
    cx: c.x,
    cy: c.y + height / 2,
    cz: c.z,
    w: RACK_WIDTH_BY_CLASS[form.widthClass] + pad * 2,
    h: height + pad * 2,
    d: RACK_DEPTH + pad * 2,
    t: HALL_FRAME_T,
  };
}

function slotFrame(ctx: HallHighlightContext, row: number, position: number, role: HighlightRole): FramePlan {
  const c = hallSlotPosition({ grid: ctx.grid }, row, position);
  return { key: `${role}:slot:${row}:${position}`, role, cx: c.x, cy: c.y + 0.02, cz: c.z, w: SLOT_PITCH_X * 0.94, h: 0.04, d: RACK_DEPTH + 0.2, t: 0.035 };
}

function lotFrame(rect: { minX: number; maxX: number; minZ: number; maxZ: number }, role: HighlightRole, key: string): FramePlan {
  return {
    key: `${role}:${key}`,
    role,
    cx: (rect.minX + rect.maxX) / 2,
    cy: 0.35,
    cz: (rect.minZ + rect.maxZ) / 2,
    w: rect.maxX - rect.minX,
    h: 0.7,
    d: rect.maxZ - rect.minZ,
    t: 0.7,
  };
}

/** Pure: interaction state + scene lookups → frames and ghost to draw. */
export function planHighlights(state: InteractionState, ctx: HighlightContext): HighlightPlan {
  const frames: FramePlan[] = [];
  let ghost: GhostPlan | null = null;
  const hall = ctx.hall;
  const district = ctx.district;

  if (hall) {
    const { selection, hover } = state;
    const build = state.build?.datacenterId === hall.datacenterId ? state.build : null;
    if (hover && "datacenterId" in hover && hover.datacenterId === hall.datacenterId) {
      // Hover: only when it is not already the selection. While building, a rack under the pointer is a "not here".
      if (hover.kind === "rack" && !(selection?.kind === "rack" && selection.rackId === hover.rackId)) {
        const rack = hall.rackById(hover.rackId);
        if (rack) frames.push(rackFrame(hall, rack, build ? "illegal" : "hover"));
      } else if (hover.kind === "slot" && !build) {
        frames.push(slotFrame(hall, hover.row, hover.position, "hover"));
      } else if (hover.kind === "slot" && build) {
        // A hover can lag behind the game by a frame (the slot was just filled): a taken slot gets no ghost.
        const status = hall.slotStatus(build.specId, hover.row, hover.position);
        if (status !== "taken") {
          const legal = status === "ok";
          frames.push(slotFrame(hall, hover.row, hover.position, legal ? "legal" : "illegal"));
          const form = getRackFormFactor(build.specId);
          const c = hallSlotPosition({ grid: hall.grid }, hover.row, hover.position);
          ghost = {
            specId: build.specId,
            widthClass: form.widthClass,
            heightU: form.heightU,
            x: c.x,
            y: c.y,
            z: c.z,
            yaw: hallRackYaw(hover.row),
            legal,
          };
        }
      }
    }
    if (selection?.kind === "rack" && selection.datacenterId === hall.datacenterId) {
      const rack = hall.rackById(selection.rackId);
      if (rack) frames.push(rackFrame(hall, rack, "selection", 0.1));
    }
  }

  if (district) {
    const moving = state.move?.stage === "map" ? state.move : null;
    if (moving) {
      // Only legal destinations glow; every other lot stays plain (and a click on it explains why not).
      for (const [id, rect] of district.lots) {
        if (district.legalTargets.has(id)) frames.push(lotFrame(rect, "legal", `target:${id}`));
      }
    }
    const hover = state.hover;
    if (hover?.kind === "datacenter") {
      const rect = district.lots.get(hover.datacenterId);
      if (rect && !(moving && district.legalTargets.has(hover.datacenterId))) frames.push(lotFrame(rect, moving ? "illegal" : "hover", `dc:${hover.datacenterId}`));
    } else if (hover?.kind === "buildLot" && !moving) {
      const rect = district.lotRects.get(hover.lotId);
      if (rect) frames.push(lotFrame(rect, "buildLot", `build:${hover.lotId}`));
    } else if (hover?.kind === "infrastructure" && !moving) {
      const rect = district.lotRects.get(hover.lotId);
      if (rect) frames.push(lotFrame(rect, "hover", `infra:${hover.lotId}`));
    }
    if (state.selection?.kind === "datacenter") {
      const rect = district.lots.get(state.selection.datacenterId);
      if (rect) frames.push(lotFrame(rect, "selection", `sel:${state.selection.datacenterId}`));
    }
  }

  return { frames, ghost };
}

/** Cheap identity of a plan, to skip redundant GPU updates. */
export function planSignature(plan: HighlightPlan): string {
  const g = plan.ghost;
  return `${plan.frames.map((f) => `${f.key}@${f.cx.toFixed(2)},${f.cz.toFixed(2)},${f.w.toFixed(2)},${f.h.toFixed(2)}`).join("|")}#${g ? `${g.specId}:${g.x.toFixed(2)},${g.z.toFixed(2)}:${g.legal}` : ""}`;
}

