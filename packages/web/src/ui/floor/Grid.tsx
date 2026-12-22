import { RACK_CATALOG } from "@datacenter-tycoon/game-logic";
import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type {
  Datacenter,
  RackActivityView,
  RackPlacement,
  RackPlacementId,
  RackSpec,
} from "@datacenter-tycoon/game-logic";
import type { RackMaintenanceView } from "../../store/selectors.js";
import { useIsPhoneViewport } from "../responsive.js";
import { Slot } from "./Slot.js";
import {
  EMPTY_RANGE,
  isUnlaidOut,
  rangeContains,
  sameRange,
  shouldVirtualizeFloor,
  useViewportWindow,
  visibleIndexRange,
  type IndexRange,
} from "./virtualization.js";
import styles from "./Grid.module.css";

export interface GridProps {
  datacenter:        Datacenter;
  rackMaintenanceByPlacementId: Map<RackPlacementId, RackMaintenanceView>;
  rackActivityByPlacementId: Map<RackPlacementId, RackActivityView>;
  hasActiveContract: boolean;
  hasFault:          boolean;
  /** Effective cooling is liquid: draw the decorative under-floor pipe loop. */
  liquidCooled?:     boolean;
  /** The rack type being built, if any. */
  armedSpec?:        RackSpec;
  onSlotClick:       (row: number, position: number) => void;
  onDecommission:    (placementId: RackPlacementId) => void;
  onMove:            (placementId: RackPlacementId) => void;
}

interface GridCoordinate {
  row: number;
  position: number;
  rowLabel: string;
  slotLabel: string;
  key: string;
}

interface GridRowModel {
  row: number;
  rowLabel: string;
  slots: readonly GridCoordinate[];
}

const placementLookupCache = new WeakMap<readonly RackPlacement[], ReadonlyMap<string, RackPlacement>>();
const rowCoordinateCache = new Map<string, readonly GridRowModel[]>();
const columnIndexCache = new Map<number, readonly number[]>();

export function getRackPlacementLookup(
  placements: readonly RackPlacement[],
): ReadonlyMap<string, RackPlacement> {
  const cached = placementLookupCache.get(placements);
  if (cached) {
    return cached;
  }

  const lookup = new Map<string, RackPlacement>();
  for (const placement of placements) {
    lookup.set(`${placement.row},${placement.position}`, placement);
  }
  placementLookupCache.set(placements, lookup);
  return lookup;
}

export function getGridRowModels(rows: number, positionsPerRow: number): readonly GridRowModel[] {
  const cacheKey = `${rows}x${positionsPerRow}`;
  const cached = rowCoordinateCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const rowModels = Array.from({ length: rows }, (_, row) => ({
    row,
    rowLabel: String.fromCharCode(65 + row),
    slots: Array.from({ length: positionsPerRow }, (_, position) => ({
      row,
      position,
      rowLabel: String.fromCharCode(65 + row),
      slotLabel: `Slot ${position + 1}`,
      key: `${row}:${position}`,
    })),
  }));
  rowCoordinateCache.set(cacheKey, rowModels);
  return rowModels;
}

export function getGridColumnIndexes(positionsPerRow: number): readonly number[] {
  const cached = columnIndexCache.get(positionsPerRow);
  if (cached) {
    return cached;
  }

  const columns = Array.from({ length: positionsPerRow }, (_, index) => index);
  columnIndexCache.set(positionsPerRow, columns);
  return columns;
}


// ── Windowing (large floors only; see virtualization.ts) ─────────────────────────────────────────────────

interface SlotCoordinate {
  row: number;
  position: number;
}

type FloorWindow =
  | { mode: "desktop"; rows: IndexRange; cols: IndexRange; version: number }
  | { mode: "phone"; lists: readonly IndexRange[]; version: number };

/** Measured sizes survive scrolling so spacers and placeholders keep the content height stable. */
interface SizeCache {
  sizes: Map<number, number>;
  version: number;
  /** Desktop only: horizontal distance between neighbouring slot columns (slot width + gap). */
  colPitch: number;
  /** Phone only: the flex gap of the slot list. */
  gap: number;
}

const DESKTOP_ROW_ESTIMATE = 100;
const DESKTOP_GAP = 4;
const DESKTOP_LABEL_WIDTH = 36;
const DESKTOP_MIN_TRACK = 64;
const DESKTOP_ROW_OVERSCAN = 150;
const DESKTOP_COL_OVERSCAN = 200;
const PHONE_CARD_ESTIMATE = 140;
const PHONE_GAP = 12;
const PHONE_OVERSCAN = 600;

function createSizeCache(): SizeCache {
  return { sizes: new Map(), version: 0, colPitch: DESKTOP_MIN_TRACK + DESKTOP_GAP, gap: PHONE_GAP };
}

function recordSize(cache: SizeCache, key: number, size: number): void {
  if (!(size > 0)) return;
  const previous = cache.sizes.get(key);
  if (previous !== undefined && Math.abs(previous - size) <= 0.5) return;
  cache.sizes.set(key, size);
  cache.version += 1;
}

function viewportSize(): { width: number; height: number } {
  if (typeof window === "undefined") return { width: 1280, height: 800 };
  return { width: window.innerWidth || 1280, height: window.innerHeight || 800 };
}

/** First-paint guess (the grid mounts scrolled to its top-left); corrected before paint by the layout effect. */
function guessFloorWindow(mode: "desktop" | "phone", rows: number, cols: number): FloorWindow {
  const { width, height } = viewportSize();
  if (mode === "phone") {
    const first = { start: 0, end: Math.min(cols, Math.ceil(height / PHONE_CARD_ESTIMATE) + 4) };
    return {
      mode,
      lists: Array.from({ length: rows }, (_, row) => (row === 0 ? first : EMPTY_RANGE)),
      version: 0,
    };
  }
  return {
    mode,
    rows: { start: 0, end: Math.min(rows, Math.ceil(height / (DESKTOP_ROW_ESTIMATE + DESKTOP_GAP)) + 3) },
    cols: { start: 0, end: Math.min(cols, Math.ceil(width / (DESKTOP_MIN_TRACK + DESKTOP_GAP)) + 3) },
    version: 0,
  };
}

function measureFloorWindow(
  root: HTMLElement | null,
  mode: "desktop" | "phone",
  rows: number,
  cols: number,
  cache: SizeCache,
): FloorWindow | null {
  if (!root) return null;
  const { width, height } = viewportSize();

  if (mode === "phone") {
    const lists = Array.from(root.querySelectorAll<HTMLElement>("[data-floor-list]"));
    if (lists.length === 0) return null;
    const ranges: IndexRange[] = Array.from({ length: rows }, () => EMPTY_RANGE);
    for (const list of lists) {
      const rect = list.getBoundingClientRect();
      if (isUnlaidOut(rect)) return null;
      const row = Number(list.dataset.floorList);
      const rowGap = parseFloat(window.getComputedStyle(list).rowGap);
      if (rowGap >= 0) cache.gap = rowGap;
      for (const child of Array.from(list.children) as HTMLElement[]) {
        if (child.dataset.slotPosition === undefined) continue;
        recordSize(cache, row * cols + Number(child.dataset.slotPosition), child.offsetHeight);
      }
      ranges[row] = visibleIndexRange(
        rect.top,
        cols,
        (position) => cache.sizes.get(row * cols + position) ?? PHONE_CARD_ESTIMATE,
        cache.gap,
        0,
        height,
        PHONE_OVERSCAN,
      );
    }
    return { mode, lists: ranges, version: cache.version };
  }

  const rowsEl = root.querySelector<HTMLElement>("[data-floor-rows]");
  if (!rowsEl) return null;
  const rect = rowsEl.getBoundingClientRect();
  if (isUnlaidOut(rect)) return null;

  let labelWidth = DESKTOP_LABEL_WIDTH;
  for (const child of Array.from(rowsEl.children) as HTMLElement[]) {
    if (child.dataset.placeholder !== undefined) continue;
    recordSize(cache, Number(child.dataset.floorRow), child.offsetHeight);
    const label = child.firstElementChild as HTMLElement | null;
    if (label && label.offsetWidth > 0) labelWidth = label.offsetWidth;
    // Tracks are `minmax(64px, 1fr)`; scrollWidth covers the overflowing tracks of a wide hall.
    const contentWidth = Math.max(child.scrollWidth, labelWidth + cols * (DESKTOP_MIN_TRACK + DESKTOP_GAP));
    cache.colPitch = (contentWidth - labelWidth) / cols;
  }

  const rowRange = visibleIndexRange(
    rect.top,
    rows,
    (row) => cache.sizes.get(row) ?? DESKTOP_ROW_ESTIMATE,
    DESKTOP_GAP,
    0,
    height,
    DESKTOP_ROW_OVERSCAN,
  );
  const colRange = visibleIndexRange(
    rect.left + labelWidth + DESKTOP_GAP,
    cols,
    () => cache.colPitch - DESKTOP_GAP,
    DESKTOP_GAP,
    0,
    width,
    DESKTOP_COL_OVERSCAN,
  );
  return { mode, rows: rowRange, cols: colRange, version: cache.version };
}

function sameFloorWindow(a: FloorWindow | null, b: FloorWindow | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.mode !== b.mode || a.version !== b.version) return false;
  if (a.mode === "desktop" && b.mode === "desktop") {
    return sameRange(a.rows, b.rows) && sameRange(a.cols, b.cols);
  }
  if (a.mode === "phone" && b.mode === "phone") {
    return a.lists.length === b.lists.length && a.lists.every((range, row) => sameRange(range, b.lists[row]!));
  }
  return false;
}

function slotCoordinateOf(target: EventTarget | null): SlotCoordinate | null {
  const slot = (target as HTMLElement | null)?.closest?.<HTMLElement>("[data-slot-row]");
  if (!slot) return null;
  return { row: Number(slot.dataset.slotRow), position: Number(slot.dataset.slotPosition) };
}

function sameCoordinate(a: SlotCoordinate | null, b: SlotCoordinate | null): boolean {
  return a === b || (!!a && !!b && a.row === b.row && a.position === b.position);
}

/** Description of the whole floor for assistive tech when only a window of it is in the DOM. */
function floorSummaryLabel(rows: number, positionsPerRow: number): string {
  return `Datacenter floor: ${rows} rows by ${positionsPerRow} slots. Only nearby slots are loaded; arrow keys and Tab move through all of them.`;
}

/** Decorative key for the under-floor loop; the cooling text elsewhere stays the accessible source. */
function LiquidLoopLegend() {
  return (
    <div className={styles.pipeLegend} aria-hidden="true" data-liquid-loop-legend>
      <span className={styles.pipeLegendTitle}>Liquid loop</span>
      <span className={styles.pipeLegendKey}>
        <span className={`${styles.pipeSwatch} ${styles.pipeSwatchSupply}`} />
        supply
      </span>
      <span className={styles.pipeLegendSep}>/</span>
      <span className={styles.pipeLegendKey}>
        <span className={`${styles.pipeSwatch} ${styles.pipeSwatchReturn}`} />
        return
      </span>
    </div>
  );
}

export const Grid = memo(function Grid({
  datacenter,
  rackMaintenanceByPlacementId,
  rackActivityByPlacementId,
  hasActiveContract,
  hasFault,
  liquidCooled = false,
  armedSpec,
  onSlotClick,
  onDecommission,
  onMove,
}: GridProps) {
  const { rows, positionsPerRow } = datacenter.spec;
  const isPhoneViewport = useIsPhoneViewport();
  const placementMap = getRackPlacementLookup(datacenter.placements);
  const rowModels = getGridRowModels(rows, positionsPerRow);
  const columnIndexes = getGridColumnIndexes(positionsPerRow);
  const desktopGridStyle = useMemo(
    () => ({ "--cols": positionsPerRow } as React.CSSProperties),
    [positionsPerRow],
  );

  // ── Windowing: only floors above the slot threshold; small grids render every slot as before ──
  const virtualized = shouldVirtualizeFloor(rows, positionsPerRow);
  const mode = isPhoneViewport ? "phone" : "desktop";
  const rootRef = useRef<HTMLDivElement>(null);
  const caches = useRef({ desktop: createSizeCache(), phone: createSizeCache() });
  const [pinned, setPinned] = useState<SlotCoordinate | null>(null);
  const [focusTarget, setFocusTarget] = useState<SlotCoordinate | null>(null);
  const measured = useViewportWindow<FloorWindow>(
    virtualized,
    () => guessFloorWindow(mode, rows, positionsPerRow),
    () => measureFloorWindow(rootRef.current, mode, rows, positionsPerRow, caches.current[mode]),
    sameFloorWindow,
  );
  const floorWindow = virtualized && measured?.mode === mode ? measured : null;
  const sizeCache = caches.current[mode];
  // The focused slot (and a slot we are about to focus) stay mounted wherever the window is.
  const keep = [pinned, focusTarget].filter((slot): slot is SlotCoordinate => slot !== null);

  const isRowRendered = (row: number): boolean => {
    if (!floorWindow) return true;
    if (floorWindow.mode === "desktop" && rangeContains(floorWindow.rows, row)) return true;
    return keep.some((slot) => slot.row === row);
  };
  const isSlotRendered = (row: number, position: number): boolean => {
    if (!floorWindow) return true;
    const inWindow =
      floorWindow.mode === "desktop"
        ? rangeContains(floorWindow.rows, row) && rangeContains(floorWindow.cols, position)
        : rangeContains(floorWindow.lists[row] ?? EMPTY_RANGE, position);
    return inWindow || keep.some((slot) => slot.row === row && slot.position === position);
  };

  useLayoutEffect(() => {
    if (!focusTarget) return;
    const slot = rootRef.current?.querySelector<HTMLElement>(
      `[data-slot-row="${focusTarget.row}"][data-slot-position="${focusTarget.position}"]`,
    );
    const focusable = slot?.matches("button") ? slot : slot?.querySelector<HTMLElement>("button");
    focusable?.focus({ preventScroll: true });
    slot?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    setFocusTarget(null);
  }, [focusTarget]);

  // ── Keyboard building: after a placement the slot is gone, so move on to the next free one ──
  const advanceFrom = useRef<SlotCoordinate | null>(null);
  const armedRef = useRef(armedSpec);
  armedRef.current = armedSpec;
  const handleSlotClick = useCallback((row: number, position: number, viaKeyboard: boolean) => {
    advanceFrom.current = viaKeyboard && armedRef.current ? { row, position } : null;
    onSlotClick(row, position);
  }, [onSlotClick]);
  useLayoutEffect(() => {
    const from = advanceFrom.current;
    if (!from || !placementMap.has(`${from.row},${from.position}`)) return;
    advanceFrom.current = null;
    const total = rows * positionsPerRow;
    const start = from.row * positionsPerRow + from.position;
    for (let step = 1; step < total; step += 1) {
      const flat = (start + step) % total;
      const next = { row: Math.floor(flat / positionsPerRow), position: flat % positionsPerRow };
      if (!placementMap.has(`${next.row},${next.position}`)) {
        setFocusTarget(next);
        return;
      }
    }
  }, [placementMap, rows, positionsPerRow]);

  const handleFocus = (event: FocusEvent<HTMLElement>) => {
    const slot = slotCoordinateOf(event.target);
    if (slot) setPinned((previous) => (sameCoordinate(previous, slot) ? previous : slot));
  };
  const handleBlur = (event: FocusEvent<HTMLElement>) => {
    if (!rootRef.current?.contains(event.relatedTarget as Node | null)) setPinned(null);
  };

  /** Arrow keys / Home / End move between any two slots; Tab keeps following row-major order across unmounted slots. */
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const from = slotCoordinateOf(event.target);
    if (!from) return;
    let to: SlotCoordinate | null = null;
    switch (event.key) {
      case "ArrowRight": to = { row: from.row, position: from.position + 1 }; break;
      case "ArrowLeft":  to = { row: from.row, position: from.position - 1 }; break;
      case "ArrowDown":  to = { row: from.row + 1, position: from.position }; break;
      case "ArrowUp":    to = { row: from.row - 1, position: from.position }; break;
      case "Home":       to = { row: from.row, position: 0 }; break;
      case "End":        to = { row: from.row, position: positionsPerRow - 1 }; break;
      case "Tab": {
        const slotEl = (event.target as HTMLElement).closest<HTMLElement>("[data-slot-row]")!;
        const stops = slotEl.matches("button") ? [slotEl] : Array.from(slotEl.querySelectorAll("button"));
        const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
        if (event.target !== edge) return;
        const flat = from.row * positionsPerRow + from.position + (event.shiftKey ? -1 : 1);
        to = { row: Math.floor(flat / positionsPerRow), position: ((flat % positionsPerRow) + positionsPerRow) % positionsPerRow };
        // Mounted neighbours: the browser's own Tab order already reaches them.
        if (flat >= 0 && flat < rows * positionsPerRow && isSlotRendered(to.row, to.position)) return;
        break;
      }
      default: return;
    }
    if (to.row < 0 || to.row >= rows || to.position < 0 || to.position >= positionsPerRow) return;
    if (sameCoordinate(from, to)) return;
    event.preventDefault();
    setFocusTarget(to);
  };

  const windowProps = virtualized
    ? {
        role: "group" as const,
        "aria-label": floorSummaryLabel(rows, positionsPerRow),
        onFocus: handleFocus,
        onBlur: handleBlur,
        onKeyDown: handleKeyDown,
      }
    : {};

  const renderSlot = (slot: GridCoordinate, layoutMode: "desktop" | "phone", windowed: boolean): ReactNode => {
    const placement = placementMap.get(`${slot.row},${slot.position}`);
    const spec = placement ? RACK_CATALOG[placement.specId] : undefined;
    const maintenanceView = placement ? rackMaintenanceByPlacementId.get(placement.id) : undefined;
    const rackActivityView = placement ? rackActivityByPlacementId.get(placement.id) : undefined;
    return (
      <Slot
        key={slot.key}
        row={slot.row}
        position={slot.position}
        slotLabel={layoutMode === "phone" ? slot.slotLabel : undefined}
        placement={placement}
        spec={spec}
        maintenanceView={maintenanceView}
        rackActivityView={rackActivityView}
        hasActiveContract={hasActiveContract}
        hasFault={hasFault}
        onSlotClick={handleSlotClick}
        armedSpec={placement ? undefined : armedSpec}
        onDecommission={onDecommission}
        onMove={onMove}
        layoutMode={layoutMode}
        plumbed={liquidCooled}
        gridColumn={windowed && layoutMode === "desktop" ? slot.position + 2 : undefined}
      />
    );
  };

  if (isPhoneViewport) {
    const cardSize = (row: number, position: number) =>
      sizeCache.sizes.get(row * positionsPerRow + position) ?? PHONE_CARD_ESTIMATE;
    const renderPhoneSlots = (rowModel: GridRowModel): ReactNode[] => {
      const children: ReactNode[] = [];
      let hiddenFrom = -1;
      const flushHidden = (until: number) => {
        if (hiddenFrom < 0) return;
        let height = (until - hiddenFrom - 1) * sizeCache.gap;
        for (let position = hiddenFrom; position < until; position += 1) {
          height += cardSize(rowModel.row, position);
        }
        children.push(
          <div key={`gap-${hiddenFrom}`} data-virtual-spacer aria-hidden="true" style={{ height }} />,
        );
        hiddenFrom = -1;
      };
      for (const slot of rowModel.slots) {
        if (isSlotRendered(slot.row, slot.position)) {
          flushHidden(slot.position);
          children.push(renderSlot(slot, "phone", false));
        } else if (hiddenFrom < 0) {
          hiddenFrom = slot.position;
        }
      }
      flushHidden(rowModel.slots.length);
      return children;
    };

    return (
      <div
        ref={rootRef}
        className={`${styles.mobileWrapper} ${liquidCooled ? styles.liquid : ""}`}
        {...windowProps}
      >
        {liquidCooled && <LiquidLoopLegend />}
        {rowModels.map((rowModel) => (
          <section
            key={rowModel.row}
            className={styles.mobileRowGroup}
            role="group"
            aria-labelledby={`mobile-row-${rowModel.row}`}
          >
            <div id={`mobile-row-${rowModel.row}`} className={styles.mobileRowHeader}>
              <span className={styles.mobileRowLabel}>ROW {rowModel.rowLabel}</span>
              <span className={styles.mobileRowMeta}>{positionsPerRow} slots</span>
            </div>

            <div
              className={`${styles.mobileSlotList} ${liquidCooled ? styles.mobileSlotListPlumbed : ""}`}
              data-floor-list={virtualized ? rowModel.row : undefined}
            >
              {floorWindow
                ? renderPhoneSlots(rowModel)
                : rowModel.slots.map((slot) => renderSlot(slot, "phone", false))}
            </div>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className={`${styles.wrapper} ${liquidCooled ? styles.liquid : ""}`}
      {...windowProps}
    >
      {liquidCooled && <LiquidLoopLegend />}
      {/* ── Column headers ── */}
      <div
        className={styles.colHeaders}
        style={desktopGridStyle}
      >
        <div className={styles.corner} />
        {columnIndexes.map((index) => (
          <div key={index} className={styles.colLabel}>{index + 1}</div>
        ))}
      </div>

      {/* ── Row grid ── */}
      <div className={styles.rows} data-floor-rows={virtualized ? "" : undefined}>
        {rowModels.map((rowModel) => {
          const rowClassName = `${styles.row} ${liquidCooled ? styles.rowPlumbed : ""}`;
          if (!isRowRendered(rowModel.row)) {
            // Same box as the real row (height measured when it was last mounted) so the scroll extent
            // and the pipe trunks stay put; nothing inside for assistive tech or tab order.
            return (
              <div
                key={rowModel.row}
                className={rowClassName}
                style={{
                  ...desktopGridStyle,
                  height: sizeCache.sizes.get(rowModel.row) ?? DESKTOP_ROW_ESTIMATE,
                }}
                data-floor-row={rowModel.row}
                data-placeholder=""
                aria-hidden="true"
              />
            );
          }
          // A row mounted only for the focused slot shows just that slot; otherwise the column window.
          const rowInWindow =
            !floorWindow ||
            (floorWindow.mode === "desktop" && rangeContains(floorWindow.rows, rowModel.row));
          return (
            <div
              key={rowModel.row}
              className={rowClassName}
              style={desktopGridStyle}
              data-floor-row={virtualized ? rowModel.row : undefined}
              role={virtualized ? "group" : undefined}
              aria-label={virtualized ? `Row ${rowModel.rowLabel}` : undefined}
            >
              {/* Row label (A, B, C…) */}
              <div className={styles.rowLabel}>
                {rowModel.rowLabel}
              </div>

              {/* Slots */}
              {rowModel.slots.map((slot) => {
                if (floorWindow) {
                  const visible = rowInWindow
                    ? isSlotRendered(slot.row, slot.position)
                    : keep.some((k) => k.row === slot.row && k.position === slot.position);
                  if (!visible) return null;
                }
                return renderSlot(slot, "desktop", !!floorWindow);
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
});
