/**
 * Phone-touch audit helpers (shared by `touch/mobile-audit.spec.ts`).
 *
 * Everything is driven with real touch input: `page.touchscreen.tap` and `Input.synthesizeScrollGesture` over CDP with
 * `gestureSourceType: "touch"` (a swipe, not a mouse wheel), so `touch-action`, `overflow: hidden` on an ancestor, a canvas
 * swallowing touches or an overlay with `pointer-events: none` all show up as failures.
 *
 * The page-side code is passed as source strings: the specs are compiled with a transformer that injects helper
 * references (`__name`) into serialised functions, which do not exist in the browser.
 */
import type { CDPSession, Page } from "@playwright/test";

export interface Viewport {
  name: string;
  width: number;
  height: number;
}

/** A modern phone and a small one. */
export const PHONES: Viewport[] = [
  { name: "390x844", width: 390, height: 844 },
  { name: "360x640", width: 360, height: 640 },
];

/**
 * Raw touch drags need CDP (`Input.dispatchTouchEvent`), which only Chromium has; Playwright's touchscreen can only tap. On WebKit
 * (iOS Safari's engine) and Firefox a drag is replaced by a scroll of the container under the same point (`SCROLL_UNDER_FINGER`): it still proves the
 * scroll container is reachable (overflow, nothing covering the lane, last control scrolls into view) but NOT `touch-action`
 * or a canvas swallowing touch events: those stay Chromium-only checks.
 */
export function hasTouchDrag(page: Page): boolean {
  return page.context().browser()?.browserType().name() === "chromium";
}

/**
 * What a drag does on engines without raw touch input: scrolls the scroll container the browser would pick under the finger
 * (nearest ancestor of the element at the point with `overflow: auto|scroll` on that axis and room to move; the page itself only
 * when neither `html` nor `body` is `overflow: hidden`). Mobile WebKit has no `mouse.wheel` either, so this is a programmatic `scrollBy`.
 */
const SCROLL_UNDER_FINGER = `(x, y, dx, dy) => {
  const axis = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
  const room = (el) => (axis === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth);
  const free = (el) => { const o = getComputedStyle(el)[axis === "y" ? "overflowY" : "overflowX"]; return o === "auto" || o === "scroll" || o === "overlay"; };
  let el = document.elementFromPoint(x, y);
  while (el && el !== document.body && el !== document.documentElement) {
    if (free(el) && room(el) > 1) { el.scrollBy({ left: dx, top: dy, behavior: "instant" }); return true; }
    el = el.parentElement;
  }
  const doc = document.scrollingElement;
  const hidden = [document.documentElement, document.body].some((e) => getComputedStyle(e)[axis === "y" ? "overflowY" : "overflowX"] === "hidden");
  if (doc && !hidden) { doc.scrollBy({ left: dx, top: dy, behavior: "instant" }); return true; }
  return false;
}`;

/** One straight finger drag (touch events on Chromium, wheel fallback elsewhere, see `hasTouchDrag`). */
async function dragBetween(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, pauseMs: number): Promise<void> {
  if (!hasTouchDrag(page)) {
    await page.evaluate(`(${SCROLL_UNDER_FINGER})(${from.x}, ${from.y}, ${from.x - to.x}, ${from.y - to.y})`);
    await page.waitForTimeout(pauseMs);
    return;
  }
  const session = await cdp(page);
  const point = (p: { x: number; y: number }) => [{ x: Math.round(p.x), y: Math.round(p.y) }];
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(from) });
  const steps = 8;
  for (let i = 1; i <= steps; i += 1) {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: point({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }),
    });
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(120);
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

const sessions = new WeakMap<Page, CDPSession>();
async function cdp(page: Page): Promise<CDPSession> {
  let session = sessions.get(page);
  if (!session) {
    session = await page.context().newCDPSession(page);
    sessions.set(page, session);
  }
  return session;
}

/**
 * One touch drag with raw touch events (`Input.dispatchTouchEvent`) from `(x, fromY)` to `(x, toY)`. Dragging up scrolls
 * the content down. (`Input.synthesizeScrollGesture` with a touch source does not scroll in headless Chromium, and its
 * mouse/default variants are wheel scrolls, which would not catch `touch-action` problems.) The finger pauses before
 * lifting so there is no fling: each swipe moves the content by about the drag distance.
 */
export async function drag(page: Page, x: number, fromY: number, toY: number): Promise<void> {
  await dragBetween(page, { x, y: fromY }, { x, y: toY }, 120);
}

/** The same drag sideways, at height `y` (a row of chips, the build bar). Dragging left scrolls towards the end. */
export async function swipeAcross(page: Page, y: number, fromX: number, toX: number): Promise<void> {
  await dragBetween(page, { x: fromX, y }, { x: toX, y }, 120);
}

export interface ScrollerInfo {
  /** Index into the page-side list produced by `SCROLLER_SOURCE` (stable between calls while the DOM is unchanged). */
  index: number;
  label: string;
  /** Where a finger can swipe inside the scroller (its visible part, topmost hit target is inside it): x, and a low and a high y. */
  x: number;
  yLow: number;
  yHigh: number;
  scrollTop: number;
  maxScroll: number;
}

const FIND_SCROLLERS = `(rootSelector) => {
  const root = rootSelector ? document.querySelector(rootSelector) : document.body;
  if (!root) return null;
  const list = [];
  // The page itself only matters for full-page screens (no root): a dialog's own scroller is what a finger reaches.
  const all = [rootSelector ? null : document.scrollingElement, root, ...Array.from(root.querySelectorAll("*"))].filter(Boolean);
  const seen = new Set();
  for (const el of all) {
    if (seen.has(el)) continue;
    seen.add(el);
    const style = getComputedStyle(el);
    const isDoc = el === document.scrollingElement;
    const scrollable = isDoc || style.overflowY === "auto" || style.overflowY === "scroll";
    if (!scrollable) continue;
    const client = isDoc ? window.innerHeight : el.clientHeight;
    const max = el.scrollHeight - client;
    if (max <= 1) continue;
    const rect = isDoc ? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight } : el.getBoundingClientRect();
    if (!isDoc && (rect.width === 0 || rect.height === 0)) continue;
    // Swipe lane: a column through the visible part of the scroller whose top and bottom thirds are really the scroller's.
    let point = null;
    const top = Math.max(rect.top, 0), bottom = Math.min(rect.bottom, window.innerHeight);
    for (const g of [0.5, 0.2, 0.8, 0.35, 0.65]) {
      const x = rect.left + (Math.min(rect.right, window.innerWidth) - rect.left) * g;
      const yLow = top + (bottom - top) * 0.72, yHigh = top + (bottom - top) * 0.28;
      const a = document.elementFromPoint(x, yLow), b = document.elementFromPoint(x, yHigh);
      if (a && b && (isDoc || (el.contains(a) && el.contains(b)))) { point = { x, yLow, yHigh }; break; }
    }
    const id = isDoc ? "document" : (el.getAttribute("data-testid") || el.className.toString().split(" ")[0] || el.tagName.toLowerCase());
    list.push({ el, id, point, isDoc, max, top: isDoc ? window.scrollY : el.scrollTop, hidden: isDoc && style.overflowY === "hidden" });
  }
  return list;
}`;

/** Scroll containers (with overflow) inside `rootSelector`, plus the page itself. */
export async function findScrollers(page: Page, rootSelector: string | null): Promise<ScrollerInfo[]> {
  const data = (await page.evaluate(
    `(${FIND_SCROLLERS})(${JSON.stringify(rootSelector)})` +
      `.map((s, index) => ({ index, label: s.id, x: s.point ? s.point.x : -1, yLow: s.point ? s.point.yLow : -1, yHigh: s.point ? s.point.yHigh : -1, scrollTop: s.top, maxScroll: s.max }))`,
  )) as ScrollerInfo[] | null;
  return data ?? [];
}

/** True when the page's own scroll is `overflow: hidden` but the content is taller than the viewport (unreachable). */
export async function pageClipsContent(page: Page): Promise<string | null> {
  return (await page.evaluate(`(function () {
    var d = document.scrollingElement; if (!d) return null;
    var overflowing = d.scrollHeight - window.innerHeight > 1;
    var hiddenY = getComputedStyle(document.body).overflowY === "hidden" || getComputedStyle(document.documentElement).overflowY === "hidden";
    return overflowing && hiddenY ? "page content is " + d.scrollHeight + "px tall in a " + window.innerHeight + "px viewport with overflow:hidden" : null;
  })()`)) as string | null;
}

async function scrollTopOf(page: Page, rootSelector: string | null, index: number): Promise<{ top: number; max: number }> {
  return (await page.evaluate(
    `(function () { var s = (${FIND_SCROLLERS})(${JSON.stringify(rootSelector)}); var e = s && s[${index}]; return e ? { top: e.top, max: e.max } : { top: 0, max: 0 }; })()`,
  )) as { top: number; max: number };
}

export interface SwipeResult {
  label: string;
  moved: boolean;
  reachedEnd: boolean;
  swipes: number;
  maxScroll: number;
}

/**
 * How many swipes may be needed for a scroller: each moves it by about the drag distance, so a long list in a short box
 * needs many. Only a bound on the loop: a scroller that stops moving ends it at once.
 */
function swipeBudget(scroller: ScrollerInfo): number {
  return Math.max(40, Math.ceil((1.5 * scroller.maxScroll) / Math.max(1, scroller.yLow - scroller.yHigh)));
}

/** Swipes one scroller to its last pixel with touch gestures, then back to the top. */
export async function swipeToEnd(
  page: Page,
  rootSelector: string | null,
  scroller: ScrollerInfo,
  onStep?: () => Promise<void>,
): Promise<SwipeResult> {
  const result: SwipeResult = { label: scroller.label, moved: false, reachedEnd: false, swipes: 0, maxScroll: scroller.maxScroll };
  if (scroller.x < 0) return result;
  let last = scroller.scrollTop;
  for (let i = 0; i < swipeBudget(scroller); i += 1) {
    result.swipes += 1;
    await drag(page, scroller.x, scroller.yLow, scroller.yHigh);
    await page.waitForTimeout(60);
    const now = await scrollTopOf(page, rootSelector, scroller.index);
    if (now.top > last + 1) result.moved = true;
    if (onStep) await onStep();
    if (now.top >= now.max - 1) {
      result.reachedEnd = true;
      return result;
    }
    if (now.top <= last + 1) return result; // stuck
    last = now.top;
  }
  return result;
}

export async function swipeToTop(page: Page, rootSelector: string | null, scroller: ScrollerInfo, onStep?: () => Promise<void>): Promise<void> {
  for (let i = 0; i < swipeBudget(scroller); i += 1) {
    await drag(page, scroller.x, scroller.yHigh, scroller.yLow);
    await page.waitForTimeout(40);
    if (onStep) await onStep();
    if ((await scrollTopOf(page, rootSelector, scroller.index)).top <= 1) return;
  }
}

export interface TapProblem {
  target: string;
  problem: string;
}

const INTERACTIVE = `button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="option"], [role="switch"], [role="menuitem"], [tabindex]:not([tabindex="-1"])`;

/**
 * Every interactive element inside `rootSelector`, brought into view, must be hit by `elementFromPoint` at its centre
 * (nothing covers it, no `pointer-events: none`, not clipped by an `overflow: hidden` ancestor) and be at least 24 px
 * in both directions (WCAG 2.2 minimum; the design target is 44 px, reported separately by `small`).
 */
export async function tappableProblems(page: Page, rootSelector: string | null): Promise<TapProblem[]> {
  return (await page.evaluate(`(function (rootSelector) {
    var root = rootSelector ? document.querySelector(rootSelector) : document.body;
    if (!root) return [{ target: String(rootSelector), problem: "root not found" }];
    var problems = [];
    var els = Array.prototype.slice.call(root.querySelectorAll(${JSON.stringify(INTERACTIVE)}));
    function name(el) {
      var text = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.getAttribute("href") || "").trim().replace(/\\s+/g, " ").slice(0, 40);
      return el.tagName.toLowerCase() + (el.getAttribute("data-testid") ? "[" + el.getAttribute("data-testid") + "]" : "") + (text ? ' "' + text + '"' : "");
    }
    for (var el of els) {
      var style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || el.disabled) continue;
      var r0 = el.getBoundingClientRect();
      if (r0.width === 0 && r0.height === 0) continue;
      if (el.closest("[inert], [aria-hidden='true']")) continue;
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      var r = el.getBoundingClientRect();
      var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) { problems.push({ target: name(el), problem: "centre (" + Math.round(cx) + "," + Math.round(cy) + ") is outside the viewport" }); continue; }
      var hit = document.elementFromPoint(cx, cy);
      var ok = hit && (el === hit || el.contains(hit) || hit.contains(el) || (el.closest("label") && el.closest("label") === hit.closest("label")));
      if (!ok) problems.push({ target: name(el), problem: "covered by " + (hit ? name(hit) || hit.tagName.toLowerCase() : "nothing") });
      else if (r.width < 24 || r.height < 24) problems.push({ target: name(el), problem: "only " + Math.round(r.width) + "x" + Math.round(r.height) + " px" });
    }
    return problems;
  })(${JSON.stringify(rootSelector)})`)) as TapProblem[];
}

/** After the swipe-to-end, the last interactive element must be fully on screen and hit-testable, with no programmatic scrolling. */
export async function lastControlReachable(page: Page, rootSelector: string | null): Promise<TapProblem | null> {
  return (await page.evaluate(`(function (rootSelector) {
    var root = rootSelector ? document.querySelector(rootSelector) : document.body;
    if (!root) return { target: String(rootSelector), problem: "root not found" };
    var els = Array.prototype.slice.call(root.querySelectorAll(${JSON.stringify(INTERACTIVE)})).filter(function (el) {
      var s = getComputedStyle(el); var r = el.getBoundingClientRect();
      return s.visibility !== "hidden" && s.display !== "none" && !el.disabled && r.width > 0 && r.height > 0;
    });
    var el = els[els.length - 1]; if (!el) return null;
    var r = el.getBoundingClientRect();
    var label = (el.getAttribute("aria-label") || el.innerText || el.tagName).trim().slice(0, 40);
    // The last control in document order is not always the lowest on the page (plain text can follow it): when it has been scrolled
    // out of its scroll container the container's real bottom holds something else, which the per-control checks cover.
    for (var anc = el.parentElement; anc && anc !== document.body; anc = anc.parentElement) {
      var oy = getComputedStyle(anc).overflowY;
      if ((oy === "auto" || oy === "scroll") && anc.scrollHeight > anc.clientHeight + 1) {
        var ar = anc.getBoundingClientRect();
        if (r.bottom <= ar.top + 1 || r.top >= ar.bottom - 1) return null;
        break;
      }
    }
    if (r.bottom > window.innerHeight + 1 || r.top < -1) return { target: label, problem: "last control is off screen after swiping to the end (top " + Math.round(r.top) + ", bottom " + Math.round(r.bottom) + ", viewport " + window.innerHeight + ")" };
    var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!(hit && (el === hit || el.contains(hit) || hit.contains(el)))) return { target: label, problem: "last control is covered by " + (hit ? hit.tagName.toLowerCase() + ' "' + (hit.getAttribute("aria-label") || hit.innerText || "").trim().slice(0, 30) + '" (control at y ' + Math.round(r.top) + "-" + Math.round(r.bottom) + ", viewport " + window.innerHeight + ")" : "nothing") };
    return null;
  })(${JSON.stringify(rootSelector)})`)) as TapProblem | null;
}

const FIND_HSCROLLERS = `(rootSelector) => {
  const root = rootSelector ? document.querySelector(rootSelector) : document.body;
  if (!root) return [];
  const list = [];
  const seen = new Set();
  for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
    if (seen.has(el)) continue;
    seen.add(el);
    const style = getComputedStyle(el);
    if (style.overflowX !== "auto" && style.overflowX !== "scroll") continue;
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 1) continue;
    if (el.getBoundingClientRect().width === 0 || el.getBoundingClientRect().height === 0) continue;
    // Bring the row on screen first: a finger can only swipe what is visible (the vertical reach is audited separately).
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    const rect = el.getBoundingClientRect();
    const y = Math.min(Math.max(rect.top + rect.height / 2, 1), window.innerHeight - 1);
    const left = Math.max(rect.left, 0), right = Math.min(rect.right, window.innerWidth);
    list.push({ el, label: el.getAttribute("data-testid") || el.getAttribute("aria-label") || el.className.toString().split(" ")[0] || el.tagName.toLowerCase(), y, xLeft: left + (right - left) * 0.25, xRight: left + (right - left) * 0.75, max, pos: el.scrollLeft });
  }
  return list;
}`;

/** Swipes every horizontally scrollable row (filter chips, tab bars) inside `rootSelector` to its end and back. */
export async function swipeHorizontalScrollers(page: Page, rootSelector: string | null, onStep: () => Promise<void>): Promise<SwipeResult[]> {
  const infos = (await page.evaluate(
    `(${FIND_HSCROLLERS})(${JSON.stringify(rootSelector)}).map((s, index) => ({ index, label: s.label, y: s.y, xLeft: s.xLeft, xRight: s.xRight, max: s.max }))`,
  )) as Array<{ index: number; label: string; y: number; xLeft: number; xRight: number; max: number }>;
  const results: SwipeResult[] = [];
  const position = async (index: number): Promise<number> =>
    (await page.evaluate(`(function () { var s = (${FIND_HSCROLLERS})(${JSON.stringify(rootSelector)})[${index}]; return s ? s.pos : 0; })()`)) as number;
  for (const info of infos) {
    const result: SwipeResult = { label: `${info.label} (horizontal)`, moved: false, reachedEnd: false, swipes: 0, maxScroll: info.max };
    // An earlier audit (its tap check scrolls each control into view) can leave the row scrolled: rewind with swipes first.
    for (let i = 0; i < 20 && (await position(info.index)) > 1; i += 1) {
      await swipeAcross(page, info.y, info.xLeft, info.xRight);
      await onStep();
    }
    let last = 0;
    for (let i = 0; i < 20; i += 1) {
      result.swipes += 1;
      await swipeAcross(page, info.y, info.xRight, info.xLeft);
      await page.waitForTimeout(60);
      const now = await position(info.index);
      if (now > last + 1) result.moved = true;
      await onStep();
      if (now >= info.max - 1) {
        result.reachedEnd = true;
        break;
      }
      if (now <= last + 1) break;
      last = now;
    }
    for (let i = 0; i < 20 && (await position(info.index)) > 1; i += 1) await swipeAcross(page, info.y, info.xLeft, info.xRight);
    results.push(result);
  }
  return results;
}

export interface Hittable {
  names: string[];
  hit: number[];
}

/** Which interactive elements are, right now and without any programmatic scrolling, hit by `elementFromPoint` at their centre. */
export async function hittableNow(page: Page, rootSelector: string | null): Promise<Hittable> {
  return (await page.evaluate(`(function (rootSelector) {
    var root = rootSelector ? document.querySelector(rootSelector) : document.body;
    var names = [], hit = [];
    if (!root) return { names: names, hit: hit };
    var els = Array.prototype.slice.call(root.querySelectorAll(${JSON.stringify(INTERACTIVE)}));
    for (var el of els) {
      var style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || el.disabled) continue;
      var r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (el.closest("[inert], [aria-hidden='true']")) continue;
      var text = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.getAttribute("href") || "").trim().replace(/\\s+/g, " ").slice(0, 40);
      var i = names.length;
      names.push(el.tagName.toLowerCase() + (el.getAttribute("data-testid") ? "[" + el.getAttribute("data-testid") + "]" : "") + (text ? ' "' + text + '"' : ""));
      var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) continue;
      var h = document.elementFromPoint(cx, cy);
      if (h && (el === h || el.contains(h) || h.contains(el) || (el.closest("label") && el.closest("label") === h.closest("label")))) hit.push(i);
    }
    return { names: names, hit: hit };
  })(${JSON.stringify(rootSelector)})`)) as Hittable;
}

export interface ScreenAudit {
  screen: string;
  problems: string[];
  scrollers: SwipeResult[];
}

/** The full audit of whatever is on screen inside `rootSelector` (null = the whole page). */
export async function auditScreen(page: Page, screen: string, rootSelector: string | null): Promise<ScreenAudit> {
  const audit: ScreenAudit = { screen, problems: [], scrollers: [] };
  const clipped = await pageClipsContent(page);
  if (clipped) audit.problems.push(clipped);
  const scrollers = await findScrollers(page, rootSelector);
  // Every control must be hit-testable at the top or after some swipe: what no finger can reach is a bug.
  const first = await hittableNow(page, rootSelector);
  const reached = new Set<number>(first.hit);
  const onStep = async (): Promise<void> => {
    for (const index of (await hittableNow(page, rootSelector)).hit) reached.add(index);
  };
  for (const scroller of scrollers) {
    if (scroller.x < 0) {
      audit.problems.push(`scroller "${scroller.label}" has no point that a finger can start a swipe on (covered)`);
      continue;
    }
    // A list may open already scrolled (to its cursor): rewind with swipes first, so what is above is seen too.
    if (scroller.scrollTop > 1) {
      await swipeToTop(page, rootSelector, scroller, onStep);
      scroller.scrollTop = (await scrollTopOf(page, rootSelector, scroller.index)).top;
    }
    const result = await swipeToEnd(page, rootSelector, scroller, onStep);
    audit.scrollers.push(result);
    if (!result.moved) audit.problems.push(`scroller "${scroller.label}" (${Math.round(scroller.maxScroll)} px of overflow) did not move on a touch swipe`);
    else if (!result.reachedEnd) audit.problems.push(`scroller "${scroller.label}" stopped before its end on touch swipes`);
    else if (scrollers.length === 1) {
      const last = await lastControlReachable(page, rootSelector);
      if (last) audit.problems.push(`${last.target}: ${last.problem}`);
    }
    await swipeToTop(page, rootSelector, scroller);
  }
  for (const result of await swipeHorizontalScrollers(page, rootSelector, onStep)) {
    audit.scrollers.push(result);
    if (!result.moved) audit.problems.push(`row "${result.label}" (${Math.round(result.maxScroll)} px of overflow) did not move on a touch swipe`);
    else if (!result.reachedEnd) audit.problems.push(`row "${result.label}" stopped before its end on touch swipes`);
  }
  first.names.forEach((name, index) => {
    if (!reached.has(index)) audit.problems.push(`${name}: never on screen and tappable at any touch-scroll position`);
  });
  for (const problem of await tappableProblems(page, rootSelector)) audit.problems.push(`${problem.target}: ${problem.problem}`);
  return audit;
}
