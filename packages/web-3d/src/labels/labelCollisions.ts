/**
 * Label collision avoidance (pure maths, no DOM): given the screen anchors and box sizes of a set of labels, decide for
 * each one where it goes and whether it uses its compact text, so the labels stay readable instead of piling up.
 *
 * Labels are placed in priority order (higher first; ties keep input order). For each one the candidates are tried in
 * turn and the first that is inside the viewport and clear of everything already placed wins:
 *   in place: the full text, then the compact text (e.g. the code without the city name);
 *   then one label height up (full, compact), then the compact text below its anchor, two up, two down.
 *   Staying next to the pin is preferred over keeping the long text.
 * A label with a bar block (#179) tries, in this order: full text with bars → compact text with bars (both only at the
 * `barsNudges`, so a tall label does not float far away from its pin) → compact text *without* bars at every nudge above
 * → hidden. The bars are dropped before the label is.
 * `compactOnly` (the zoomed-out level of detail) skips the full-text candidates altogether.
 * A label that fits none of them is hidden; the lower-priority label always yields to the higher-priority one.
 */
export interface LabelBox {
  id: string;
  /** Screen anchor: the bottom centre of the label, in CSS px. */
  x: number;
  y: number;
  /** Box size of the full text. */
  width: number;
  height: number;
  /** Box width of the compact text; omit when the label has no shorter form. */
  compactWidth?: number;
  /** Never show the full text (zoomed-out level of detail): only the compact text is tried. Ignored without `compactWidth`. */
  compactOnly?: boolean;
  /** Extra size of the bar block under the text; omit when the label has no bars. The box grows by `height`, and is at least `width` wide. */
  bars?: { width: number; height: number };
  priority?: number;
}

export interface ResolvedLabel {
  id: string;
  visible: boolean;
  /** Final bottom-centre position (anchor plus nudge, clamped into the viewport horizontally). */
  x: number;
  y: number;
  compact: boolean;
  /** Whether the bar block is shown (always false for a label without bars). */
  bars: boolean;
  /** The box size the label was placed with (text and, when shown, bars). */
  boxWidth: number;
  boxHeight: number;
}

export interface ResolveOptions {
  /** Viewport size; labels are kept horizontally inside `margin` and vertically below it. */
  width: number;
  height: number;
  margin?: number;
  /** Breathing room between two label boxes. */
  gap?: number;
  /** Nudges (in label heights, positive = up) tried for the full text, in order of preference. Default `[0, 1]`. */
  fullNudges?: readonly number[];
  /** Nudges tried for the compact text (it may also drop below its anchor). Default `[0, 1, -1, 2, -2]`. */
  compactNudges?: readonly number[];
  /** Nudges (in label heights, positive = up) at which the bar variants are tried. Default `[0, 1]`. */
  barsNudges?: readonly number[];
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function resolveLabelOverlaps(boxes: readonly LabelBox[], options: ResolveOptions): ResolvedLabel[] {
  const margin = options.margin ?? 4;
  const gap = options.gap ?? 3;
  const fullNudges = options.fullNudges ?? [0, 1];
  const compactNudges = options.compactNudges ?? [0, 1, -1, 2, -2];
  const barsNudges = options.barsNudges ?? [0, 1];
  const order = boxes.map((box, index) => index).sort((a, b) => (boxes[b]!.priority ?? 0) - (boxes[a]!.priority ?? 0) || a - b);
  const placed: Rect[] = [];
  const result: ResolvedLabel[] = boxes.map((box) => ({ id: box.id, visible: false, x: box.x, y: box.y, compact: false, bars: false, boxWidth: box.width, boxHeight: box.height }));

  for (const index of order) {
    const box = boxes[index]!;
    const hasCompact = box.compactWidth !== undefined && box.compactWidth < box.width;
    const compactOnly = hasCompact && box.compactOnly === true;
    // Staying next to the pin beats keeping the long text: at every nudge distance try the full text, then the compact one.
    const candidates: { width: number; height: number; compact: boolean; bars: boolean; nudge: number; rank: number }[] = [];
    const add = (compact: boolean, withBars: boolean, nudges: readonly number[]): void => {
      const text = compact ? box.compactWidth! : box.width;
      const width = withBars ? Math.max(text, box.bars!.width) : text;
      const height = withBars ? box.height + box.bars!.height : box.height;
      nudges.forEach((nudge, rank) => candidates.push({ width, height, compact, bars: withBars, nudge, rank }));
    };
    if (box.bars) {
      // Bar variants first (rank-major, full before compact), then the label without its bars.
      if (!compactOnly) add(false, true, fullNudges.filter((n) => barsNudges.includes(n)));
      if (hasCompact) add(true, true, compactNudges.filter((n) => barsNudges.includes(n)));
      const barsFirst = candidates.length;
      if (hasCompact) add(true, false, compactNudges);
      else if (!compactOnly) add(false, false, fullNudges);
      const withBars = candidates.slice(0, barsFirst).sort((a, b) => a.rank - b.rank || Number(a.compact) - Number(b.compact));
      const without = candidates.slice(barsFirst).sort((a, b) => a.rank - b.rank);
      candidates.length = 0;
      candidates.push(...withBars, ...without);
    } else {
      if (!compactOnly) add(false, false, fullNudges);
      if (hasCompact) add(true, false, compactNudges);
      candidates.sort((a, b) => a.rank - b.rank || Number(a.compact) - Number(b.compact));
    }
    for (const candidate of candidates) {
      // Keep the box inside the viewport horizontally: shift it, never let it hang off the edge.
      const half = candidate.width / 2;
      const minCentre = margin + half;
      const maxCentre = options.width - margin - half;
      const x = minCentre > maxCentre ? options.width / 2 : Math.min(Math.max(box.x, minCentre), maxCentre);
      const y = box.y - candidate.nudge * (candidate.height + gap);
      if (y - candidate.height < margin || y > options.height - margin) continue; // outside the viewport
      const rect: Rect = { left: x - half - gap / 2, right: x + half + gap / 2, top: y - candidate.height - gap / 2, bottom: y + gap / 2 };
      if (placed.some((other) => overlaps(rect, other))) continue;
      placed.push(rect);
      result[index] = { id: box.id, visible: true, x, y, compact: candidate.compact, bars: candidate.bars, boxWidth: candidate.width, boxHeight: candidate.height };
      break;
    }
  }
  return result;
}

/** Rough box width of a label's text (12px UI font + padding) for collision maths when no DOM measurement exists. */
export function estimateLabelWidth(text: string): number {
  return Math.ceil(text.length * 6.7 + 18);
}
