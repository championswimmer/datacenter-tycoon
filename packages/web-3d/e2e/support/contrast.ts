/**
 * WCAG contrast of text over a *rendered* scene: the pure maths and the in-page probe used by `a11y/scene-contrast.spec.ts`.
 *
 * `axe-core`'s color-contrast rule cannot see through to a WebGL canvas (it reports "incomplete" for everything that floats
 * over the scene), so the scene-facing text is measured here instead: the probe lists every visible text run with its colour
 * and the stack of translucent backgrounds behind it, the spec screenshots the page with the DOM hidden (canvas only), and
 * `worstContrast` composites the text over each backing layer over every canvas pixel in the text's box.
 */

/** sRGB colour, 0…255 per channel, alpha 0…1. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** A background layer: its alternatives (a gradient lists every stop; the worst one is used). */
export interface BackdropLayer {
  /** CSS colours (computed, `rgb()` / `rgba()` / `color(srgb …)`), already multiplied by the opacity of the layer's ancestors. */
  colors: Rgba[];
}

export interface TextRun {
  /** `data-label-id` of a scene label, else a short selector. */
  id: string;
  /** "label" for the in-world label layer, "hud" for everything else on the HUD. */
  group: "label" | "hud";
  text: string;
  /** Box of the text in CSS px (viewport coordinates, clamped to the viewport). */
  rect: { left: number; top: number; right: number; bottom: number };
  fontSizePx: number;
  fontWeight: number;
  color: Rgba;
  /** Backing layers, nearest to the text first, up to (not including) whatever sits behind the canvas. */
  layers: BackdropLayer[];
  /** True when the layers do not add up to an opaque backdrop, so the canvas pixels show through. */
  overCanvas: boolean;
  /** A `url()` background image: contrast cannot be computed. */
  unresolved: boolean;
}

export function parseColor(css: string): Rgba {
  const trimmed = css.trim();
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(trimmed);
  if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: alpha(rgb[4]) };
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(trimmed);
  if (srgb) return { r: Number(srgb[1]) * 255, g: Number(srgb[2]) * 255, b: Number(srgb[3]) * 255, a: alpha(srgb[4]) };
  if (trimmed === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  throw new Error(`unsupported CSS colour: ${css}`);
}

function alpha(raw: string | undefined): number {
  if (raw === undefined) return 1;
  return raw.endsWith("%") ? Number.parseFloat(raw) / 100 : Number(raw);
}

/** `top` painted over `bottom` (straight-alpha "over" operator). */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance(c: Pick<Rgba, "r" | "g" | "b">): number {
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

export function contrastRatio(a: Pick<Rgba, "r" | "g" | "b">, b: Pick<Rgba, "r" | "g" | "b">): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** WCAG "large text": ≥ 24 px, or ≥ 18.66 px (14 pt) and bold. */
export function isLargeText(fontSizePx: number, fontWeight: number): boolean {
  return fontSizePx >= 24 || (fontSizePx >= 18.66 && fontWeight >= 700);
}

export function requiredRatio(run: Pick<TextRun, "fontSizePx" | "fontWeight">): number {
  return isLargeText(run.fontSizePx, run.fontWeight) ? 3 : 4.5;
}

/** RGBA pixels of the canvas-only screenshot (CSS px = device px: the specs run at deviceScaleFactor 1). */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface WorstContrast {
  ratio: number;
  /** The canvas pixel (or `null` over an opaque backdrop) and the backdrop colour it produced. */
  at: { x: number; y: number } | null;
  backdrop: Rgba;
}

/**
 * The lowest contrast of the run's text colour against everything that can sit behind it: every sampled canvas pixel inside
 * its box, under every combination of the layer alternatives (gradient stops), composited back to front.
 */
export function worstContrast(run: TextRun, pixels: Pixels | null, maxSamples = 1500): WorstContrast {
  // Alternatives of every layer, expanded: a handful at most (gradients have 2–3 stops).
  let stacks: Rgba[][] = [[]];
  for (const layer of run.layers) {
    const next: Rgba[][] = [];
    for (const stack of stacks) for (const colour of layer.colors) next.push([...stack, colour]);
    stacks = next.length > 64 ? next.slice(0, 64) : next;
  }
  const backdrops: Array<{ colour: Rgba; at: { x: number; y: number } | null }> = [];
  const compose = (stack: Rgba[], base: Rgba): Rgba => {
    // `stack` is nearest-first: paint it back to front over the base.
    let result = base;
    for (let i = stack.length - 1; i >= 0; i -= 1) result = over(stack[i]!, result);
    return result;
  };
  if (run.overCanvas) {
    if (!pixels) throw new Error("canvas pixels are needed for text over the scene");
    const left = Math.max(0, Math.floor(run.rect.left));
    const top = Math.max(0, Math.floor(run.rect.top));
    const right = Math.min(pixels.width, Math.ceil(run.rect.right));
    const bottom = Math.min(pixels.height, Math.ceil(run.rect.bottom));
    const area = Math.max(1, (right - left) * (bottom - top));
    const step = Math.max(1, Math.floor(Math.sqrt(area / maxSamples)));
    for (let y = top; y < bottom; y += step) {
      for (let x = left; x < right; x += step) {
        const i = (y * pixels.width + x) * 4;
        const pixel: Rgba = { r: pixels.data[i]!, g: pixels.data[i + 1]!, b: pixels.data[i + 2]!, a: 1 };
        for (const stack of stacks) backdrops.push({ colour: compose(stack, pixel), at: { x, y } });
      }
    }
  } else {
    for (const stack of stacks) backdrops.push({ colour: compose(stack, { r: 255, g: 255, b: 255, a: 1 }), at: null });
  }
  let worst: WorstContrast = { ratio: Number.POSITIVE_INFINITY, at: null, backdrop: { r: 255, g: 255, b: 255, a: 1 } };
  for (const { colour, at } of backdrops) {
    const text = over(run.color, { ...colour, a: 1 });
    const ratio = contrastRatio(text, colour);
    if (ratio < worst.ratio) worst = { ratio, at, backdrop: colour };
  }
  return worst;
}

/**
 * Runs in the page (serialised by Playwright: no imports, no closure). Lists every visible text run on the HUD and the
 * label layer, with its text colour and the translucent layers behind it. Pure DOM reads.
 */
export function collectTextRuns(): TextRun[] {
  const canvas = document.querySelector('[data-testid="scene-canvas"] canvas') as HTMLCanvasElement | null;
  if (!canvas) throw new Error("no scene canvas");
  const view = { width: window.innerWidth, height: window.innerHeight };
  const runs: TextRun[] = [];
  const SKIP = new Set(["SCRIPT", "STYLE", "CANVAS", "NOSCRIPT", "OPTION"]);

  const parse = (css: string): Rgba => {
    const t = css.trim();
    const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(t);
    const al = (raw: string | undefined) => (raw === undefined ? 1 : raw.endsWith("%") ? Number.parseFloat(raw) / 100 : Number(raw));
    if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: al(rgb[4]) };
    const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(t);
    if (srgb) return { r: Number(srgb[1]) * 255, g: Number(srgb[2]) * 255, b: Number(srgb[3]) * 255, a: al(srgb[4]) };
    if (t === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    throw new Error(`unsupported CSS colour: ${css}`);
  };
  const scale = (c: Rgba, k: number): Rgba => ({ ...c, a: c.a * k });
  // Every rgb()/rgba()/color(srgb) literal inside a gradient's computed value.
  const gradientStops = (image: string): Rgba[] => {
    const stops = image.match(/rgba?\([^)]*\)|color\(srgb[^)]*\)/g) ?? [];
    return stops.map(parse);
  };

  interface Candidate {
    el: Element;
    pseudo: "::before" | "::after" | null;
    text: string;
    rect: TextRun["rect"];
  }
  const candidates: Candidate[] = [];
  const clamp = (r: { left: number; top: number; right: number; bottom: number }) => ({
    left: Math.max(0, r.left),
    top: Math.max(0, r.top),
    right: Math.min(view.width, r.right),
    bottom: Math.min(view.height, r.bottom),
  });
  const range = document.createRange();

  // Real text: one candidate per element that owns text nodes (its own, not its children's), boxed tightly.
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set<Element>();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!el || seen.has(el) || SKIP.has(el.tagName)) continue;
    seen.add(el);
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    let text = "";
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType !== Node.TEXT_NODE || !(child.textContent ?? "").trim()) continue;
      text += `${child.textContent} `;
      range.selectNodeContents(child);
      for (const r of Array.from(range.getClientRects())) {
        if (r.width === 0 || r.height === 0) continue;
        left = Math.min(left, r.left);
        top = Math.min(top, r.top);
        right = Math.max(right, r.right);
        bottom = Math.max(bottom, r.bottom);
      }
    }
    text = text.replace(/\s+/g, " ").trim();
    if (text && Number.isFinite(left)) candidates.push({ el, pseudo: null, text, rect: clamp({ left, top, right, bottom }) });
  }
  // Generated text (`content: attr(data-g)` on the bar glyphs): boxed by its element.
  for (const el of Array.from(document.body.querySelectorAll("*"))) {
    if (SKIP.has(el.tagName)) continue;
    for (const pseudo of ["::before", "::after"] as const) {
      const content = getComputedStyle(el, pseudo).content;
      const m = /^"(.*)"$/.exec(content);
      if (!m || !m[1]!.trim()) continue;
      const r = el.getBoundingClientRect();
      candidates.push({ el, pseudo, text: m[1]!, rect: clamp(r) });
    }
  }

  for (const { el, pseudo, text, rect } of candidates) {
    if (rect.right - rect.left < 1 || rect.bottom - rect.top < 1) continue;
    // Inactive controls are exempt (WCAG 1.4.3).
    if ((el as HTMLButtonElement).disabled || el.closest("[aria-disabled='true'], :disabled")) continue;
    const style = getComputedStyle(el, pseudo);
    const elStyle = getComputedStyle(el);
    if (elStyle.visibility !== "visible" || elStyle.display === "none") continue;
    // `aria-hidden` is deliberately not a filter: the label layer is hidden from assistive tech (the selection list is the
    // accessible route) but sighted players still read it.

    // Not covered: for an element that takes pointer events, the topmost hit at the middle of its text must be the element or
    // a relative (a dialog or panel painted over it, or a scroller that clips it, hides it). Labels are `pointer-events: none`
    // (the label layer already hides any label under an occluder), so there is nothing to hit-test for them.
    if (elStyle.pointerEvents !== "none") {
      const hit = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
      if (!hit || !(el.contains(hit) || hit.contains(el))) continue;
    }

    // Backing layers, nearest first, up to the first ancestor that also contains the canvas (what is behind the canvas is
    // not behind the text).
    const layers: BackdropLayer[] = [];
    let opacity = 1;
    for (let a: Element | null = el; a; a = a.parentElement) opacity *= Number(getComputedStyle(a).opacity);
    let unresolved = false;
    let opaque = false;
    let layerOpacity = opacity; // opacity of this element and everything above it
    for (let a: Element | null = el; a && a !== document.documentElement; a = a.parentElement) {
      if (a.contains(canvas)) break;
      const s = getComputedStyle(a);
      const colours: Rgba[] = [];
      const bg = parse(s.backgroundColor);
      const image = s.backgroundImage;
      if (image !== "none") {
        if (/url\(/.test(image)) unresolved = true;
        const stops = gradientStops(image);
        if (stops.length) {
          // The gradient (every stop, as the worst case) sits over the layer's own colour.
          for (const stop of stops) colours.push(scale(stop, layerOpacity));
          if (bg.a > 0 && stops.every((stop) => stop.a >= 1)) {
            /* the gradient hides the colour */
          } else if (bg.a > 0) {
            colours.push(scale(bg, layerOpacity));
          }
        } else if (bg.a > 0) colours.push(scale(bg, layerOpacity));
      } else if (bg.a > 0) colours.push(scale(bg, layerOpacity));
      if (colours.length) {
        layers.push({ colors: colours });
        if (colours.every((colour) => colour.a >= 0.999)) {
          opaque = true;
          break;
        }
      }
      layerOpacity /= Math.max(0.0001, Number(s.opacity));
    }

    const label = el.closest("[data-label-id]");
    const fontSize = Number.parseFloat(style.fontSize);
    const weight = Number.parseInt(style.fontWeight, 10) || (style.fontWeight === "bold" ? 700 : 400);
    runs.push({
      id: label?.getAttribute("data-label-id") ?? `${el.tagName.toLowerCase()}${pseudo ?? ""}${el.getAttribute("data-testid") ? `[${el.getAttribute("data-testid")}]` : ""}${el.className && typeof el.className === "string" ? `.${el.className.split(/\s+/)[0]}` : ""}`,
      group: label ? "label" : "hud",
      text: text.slice(0, 60),
      rect,
      fontSizePx: fontSize,
      fontWeight: weight,
      color: scale(parse(style.color), opacity),
      layers,
      overCanvas: !opaque,
      unresolved,
    });
  }
  return runs;
}
