/**
 * The build bar: every rack product as one icon. Pick ("arm") a type here, then click slots to keep placing it.
 * Shared by the 2D floor and the 3D hall. The armed type is controlled by the host; everything that must behave the same
 * in both (tooltip, keyboard, Esc, the B hotkey, auto-stop, blocked reasons, the status line) lives here.
 */
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  RACK_CATALOG,
  type Datacenter,
  type RackKind,
  type RackSpec,
  type RackSpecId,
} from "@datacenter-tycoon/game-logic";
import { useSelector } from "../../store/storeContext.js";
import { selectCash } from "../../store/selectors.js";
import { formatMoney, formatMoneyExact } from "../../store/formatMoney.js";
import { FAILURE_MESSAGES, rackBuildBlocks, type PlacementProblem } from "./placeRack.js";
import { RackGlyph } from "./RackGlyph.js";
import styles from "./RackPalette.module.css";

export interface RackPaletteProps {
  datacenter: Datacenter;
  /** The type being built, or `null`. Controlled: the palette only asks for changes through `onArm`. */
  armedSpecId: RackSpecId | null;
  /** Arm a type, or `null` to stop (re-click, ✕, Esc, or the armed type became impossible to build). */
  onArm: (specId: RackSpecId | null) => void;
  /** Something the host wants said in the status line ("Slot is already occupied"). */
  notice?: string | null;
  /** Bump to pulse the bar and repeat the notice ("you have to pick a rack first"). */
  attention?: number;
  className?: string;
}

const KINDS: readonly { kind: RackKind; label: string }[] = [
  { kind: "compute", label: "Compute" },
  { kind: "memory", label: "Memory" },
  { kind: "storage", label: "Storage" },
  { kind: "gpu", label: "GPU" },
];

const GROUPS = KINDS.map(({ kind, label }) => ({
  kind,
  label,
  specs: Object.values(RACK_CATALOG)
    .filter((spec) => spec.kind === kind)
    .sort((a, b) => a.tier - b.tier),
}));
const SPECS: readonly RackSpec[] = GROUPS.flatMap((group) => group.specs);
const TIERS_PER_KIND = GROUPS[0]!.specs.length;
const TIER_PIPS = [1, 2, 3] as const;
const VIEWPORT_MARGIN = 8;

function capacityLabel(spec: RackSpec): string {
  switch (spec.kind) {
    case "compute": return `${spec.vCpu.toLocaleString()} vCPU`;
    case "memory": return `${spec.ramGb.toLocaleString()} GB RAM`;
    case "storage": return `${spec.storageTb.toLocaleString()} TB`;
    case "gpu": return `${spec.gpuFlops.toLocaleString()} TFLOPS`;
  }
}

/** The other resources the rack brings along (contracts need several at once). */
function secondaryLabel(spec: RackSpec): string {
  const parts = [
    spec.kind !== "compute" && `${spec.vCpu.toLocaleString()} vCPU`,
    spec.kind !== "memory" && `${spec.ramGb.toLocaleString()} GB RAM`,
    spec.kind !== "storage" && `${spec.storageTb.toLocaleString()} TB`,
  ];
  return parts.filter(Boolean).join(" · ");
}

function specSummary(spec: RackSpec): string {
  return `${spec.id} · ${capacityLabel(spec)} · ${spec.powerDrawKw} kW · ${formatMoneyExact(spec.capexCost)}`;
}

function blockText(problem: PlacementProblem, spec: RackSpec, cash: number): string {
  if (problem !== "insufficient_funds") return FAILURE_MESSAGES[problem];
  return `${FAILURE_MESSAGES[problem]}: need ${formatMoney(Math.ceil(spec.capexCost - cash))} more`;
}

function prefersNoHover(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(hover: none)").matches
    : false;
}

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element?.tagName) return false;
  if (element.isContentEditable || element.tagName === "TEXTAREA" || element.tagName === "SELECT") return true;
  if (element.tagName !== "INPUT") return false;
  return !["button", "checkbox", "radio", "range"].includes((element as HTMLInputElement).type);
}

function modalIsOpen(): boolean {
  return document.querySelector('[aria-modal="true"]') !== null;
}

interface Message {
  text: string;
  /** `host`: from the `notice` prop. `blocked`: a blocked icon was picked. `stopped`: auto-stop. */
  source: "host" | "blocked" | "stopped";
  /** `blocked` / `stopped`: the rack type the message is about. It goes away once that type can be built again. */
  specId?: RackSpecId;
}

export const RackPalette = memo(function RackPalette({
  datacenter,
  armedSpecId,
  onArm,
  notice = null,
  attention = 0,
  className,
}: RackPaletteProps) {
  const cash = useSelector(selectCash);
  const id = useId();
  const tooltipId = `${id}-tooltip`;
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const buttonsRef = useRef<(HTMLButtonElement | null)[]>([]);

  const [focusIndex, setFocusIndex] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [touch, setTouch] = useState(prefersNoHover);
  const [message, setMessage] = useState<Message | null>(null);
  const [initialAttention] = useState(attention);
  const pointerDownRef = useRef(false);

  const blocks = useMemo(
    () => new Map(SPECS.map((spec) => [spec.id, rackBuildBlocks(datacenter, spec, cash)] as const)),
    [datacenter, cash],
  );
  const armedSpec = armedSpecId ? RACK_CATALOG[armedSpecId] : undefined;
  const describeBlocks = (spec: RackSpec): string =>
    (blocks.get(spec.id) ?? []).map((problem) => blockText(problem, spec, cash)).join(". ");

  // ── Status line: latest event wins ──────────────────────────────────────
  // Arming starts clean; stopping keeps only the reason for an automatic stop.
  useEffect(() => {
    setMessage((current) => (armedSpecId === null && current?.source === "stopped" ? current : null));
  }, [armedSpecId]);
  useEffect(() => {
    if (notice) setMessage({ text: notice, source: "host" });
    else setMessage((current) => (current?.source === "host" ? null : current));
  }, [notice, attention]);
  useEffect(() => {
    setMessage((current) => (current?.source === "blocked" ? null : current));
  }, [datacenter.placements.length]);
  useEffect(() => {
    setMessage((current) => (current?.specId && blocks.get(current.specId)?.length === 0 ? null : current));
  }, [blocks]);

  // ── Auto-stop: the armed type can no longer be built anywhere ───────────
  useEffect(() => {
    if (!armedSpec) return;
    const problems = blocks.get(armedSpec.id) ?? [];
    if (problems.length === 0) return;
    setMessage({
      text: `Stopped placing ${armedSpec.id}: ${problems.map((problem) => blockText(problem, armedSpec, cash)).join(". ")}`,
      source: "stopped",
      specId: armedSpec.id,
    });
    onArm(null);
  }, [armedSpec, blocks, cash, onArm]);

  // ── Esc stops, B jumps to the bar. Capture phase: an open dialog is still in the DOM when we look. ──
  const keyState = useRef({ armedSpecId, onArm, focusIndex });
  keyState.current = { armedSpecId, onArm, focusIndex };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Any key means keyboard use again (Safari never focuses a clicked button, so blur cannot be relied on).
      pointerDownRef.current = false;
      if (event.key !== "Escape" && event.key !== "b" && event.key !== "B") return;
      if (modalIsOpen()) return;
      const current = keyState.current;
      if (event.key === "Escape") {
        setHovered(null);
        setFocused(null);
        if (current.armedSpecId) {
          event.preventDefault();
          current.onArm(null);
        }
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      event.preventDefault();
      const armedIndex = SPECS.findIndex((spec) => spec.id === current.armedSpecId);
      buttonsRef.current[armedIndex >= 0 ? armedIndex : current.focusIndex]?.focus();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // ── Edge fades on the scrolling row ─────────────────────────────────────
  const [more, setMore] = useState({ left: false, right: false });
  const measureOverflow = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setMore((current) => (current.left === left && current.right === right ? current : { left, right }));
  }, []);
  useLayoutEffect(() => {
    measureOverflow();
    window.addEventListener("resize", measureOverflow);
    return () => window.removeEventListener("resize", measureOverflow);
  }, [measureOverflow]);
  // A mouse wheel scrolls the row sideways (React's wheel listener is passive, so this one is added by hand).
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const before = el.scrollLeft;
      el.scrollLeft += event.deltaY;
      if (el.scrollLeft !== before) event.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // ── Interaction ─────────────────────────────────────────────────────────
  const pick = (spec: RackSpec) => {
    if ((blocks.get(spec.id) ?? []).length > 0) {
      setMessage({
        text: touch ? `${specSummary(spec)} — ${describeBlocks(spec)}` : `${spec.name}: ${describeBlocks(spec)}`,
        source: "blocked",
        specId: spec.id,
      });
      return;
    }
    setMessage(null);
    onArm(armedSpecId === spec.id ? null : spec.id);
  };

  const onToolbarKeyDown = (event: ReactKeyboardEvent) => {
    const last = SPECS.length - 1;
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = focusIndex === last ? 0 : focusIndex + 1; break;
      case "ArrowLeft": next = focusIndex === 0 ? last : focusIndex - 1; break;
      // Same tier, next or previous kind.
      case "ArrowDown": next = Math.min(last, focusIndex + TIERS_PER_KIND); break;
      case "ArrowUp": next = Math.max(0, focusIndex - TIERS_PER_KIND); break;
      case "Home": next = 0; break;
      case "End": next = last; break;
      default: return;
    }
    event.preventDefault();
    setHovered(null);
    setFocusIndex(next);
    buttonsRef.current[next]?.focus();
  };

  const onPointerDown = (event: ReactPointerEvent) => {
    pointerDownRef.current = true;
    const isTouch = event.pointerType === "touch";
    setTouch(isTouch);
    if (isTouch) {
      setHovered(null);
      setFocused(null);
    }
  };

  const onFocusButton = (index: number) => {
    setFocusIndex(index);
    // Tooltips follow keyboard focus only; a mouse gets them from hover and a finger from the status line.
    if (!pointerDownRef.current) setFocused(index);
  };
  const onBlurButton = () => setFocused(null);

  const tipIndex = hovered ?? focused;
  const tipSpec = tipIndex === null ? null : SPECS[tipIndex]!;

  const idleText = touch ? "Tap a rack, then tap slots" : "Pick a rack, then click slots";
  const armedText = armedSpec
    ? touch
      ? `Placing ${specSummary(armedSpec)}`
      : `Placing ${armedSpec.id} · ${formatMoneyExact(armedSpec.capexCost)} each · Esc to stop`
    : null;
  const statusText = message?.text ?? armedText ?? idleText;
  const tone = message ? "alert" : armedSpec ? "armed" : "idle";
  // The hotkey only means something with a keyboard at hand.
  const showKeycap = tone === "idle" && !touch;

  let index = -1;
  return (
    <div
      ref={rootRef}
      className={[styles.root, className].filter(Boolean).join(" ")}
      data-testid="rack-palette"
      data-armed={armedSpec ? armedSpec.id : undefined}
    >
      {attention !== initialAttention && <span key={attention} className={styles.pulse} aria-hidden="true" />}

      <div className={styles.status} data-kind={armedSpec?.kind}>
        <p className={styles.statusText} data-tone={tone} role="status" aria-live="polite">
          {statusText}
          {showKeycap && (
            <kbd className={styles.keycap} title="Press B to focus the build bar">
              <span aria-hidden="true">B</span>
              <span className={styles.srOnly}>. Press B to focus the build bar</span>
            </kbd>
          )}
        </p>
        {armedSpec && (
          <button type="button" className={styles.stop} onClick={() => onArm(null)} aria-label={`Stop placing ${armedSpec.id}`}>
            <span aria-hidden="true">✕</span>
            <span className={styles.stopLabel} aria-hidden="true">Stop</span>
          </button>
        )}
      </div>

      <div
        ref={scrollerRef}
        className={styles.scroller}
        onScroll={measureOverflow}
        data-more-left={more.left || undefined}
        data-more-right={more.right || undefined}
      >
        <div
          className={styles.toolbar}
          role="toolbar"
          aria-label="Build racks"
          aria-orientation="horizontal"
          aria-keyshortcuts="B"
          onKeyDown={onToolbarKeyDown}
          onPointerDown={onPointerDown}
        >
          {GROUPS.map((group) => (
            <div key={group.kind} className={styles.group} data-kind={group.kind} role="group" aria-label={`${group.label} racks`}>
              <span className={styles.caption} aria-hidden="true">{group.label}</span>
              <div className={styles.items}>
                {group.specs.map((spec) => {
                  index += 1;
                  const i = index;
                  const problems = blocks.get(spec.id) ?? [];
                  const armed = armedSpecId === spec.id;
                  const describedBy = tipIndex === i ? tooltipId : `${id}-desc-${spec.id}`;
                  return (
                    <button
                      key={spec.id}
                      ref={(el) => { buttonsRef.current[i] = el; }}
                      type="button"
                      className={styles.item}
                      data-spec-id={spec.id}
                      data-blocked={problems.length === 0 ? undefined : problems[0] === "insufficient_funds" ? "funds" : "locked"}
                      tabIndex={focusIndex === i ? 0 : -1}
                      aria-label={`${spec.name}, ${formatMoneyExact(spec.capexCost)}`}
                      aria-pressed={armed}
                      aria-disabled={problems.length > 0 || undefined}
                      aria-describedby={describedBy}
                      onClick={() => pick(spec)}
                      onFocus={() => onFocusButton(i)}
                      onBlur={onBlurButton}
                      onPointerEnter={(event) => { if (event.pointerType !== "touch") setHovered(i); }}
                      onPointerLeave={() => setHovered((current) => (current === i ? null : current))}
                    >
                      <RackGlyph kind={spec.kind} className={styles.glyph} />
                      <span className={styles.code} aria-hidden="true">{spec.id}</span>
                      <span className={styles.pips} aria-hidden="true">
                        {TIER_PIPS.map((pip) => (
                          <span key={pip} className={styles.pip} data-on={pip <= spec.tier || undefined} />
                        ))}
                      </span>
                      {problems.length > 0 && <BlockBadge funds={problems[0] === "insufficient_funds"} />}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Descriptions for assistive tech while the visual tooltip is elsewhere or closed. */}
      <div hidden>
        {SPECS.map((spec) => (
          <span key={spec.id} id={`${id}-desc-${spec.id}`}>
            {`Tier ${spec.tier}. ${capacityLabel(spec)}, ${secondaryLabel(spec)}. ${spec.powerDrawKw} kW, ${spec.heatOutputBtuPerHr.toLocaleString()} BTU/h, ${spec.bandwidthGbps} Gbps. Maintenance ${formatMoneyExact(spec.monthlyMaintenance)} per month. ${describeBlocks(spec)}`}
          </span>
        ))}
      </div>

      {tipSpec && (
        <RackTooltip
          id={tooltipId}
          spec={tipSpec}
          armed={armedSpecId === tipSpec.id}
          problems={(blocks.get(tipSpec.id) ?? []).map((problem) => blockText(problem, tipSpec, cash))}
          anchor={() => buttonsRef.current[tipIndex!] ?? null}
          bar={() => rootRef.current}
        />
      )}
    </div>
  );
});

function BlockBadge({ funds }: { funds: boolean }) {
  return (
    <span className={styles.badge} data-badge={funds ? "funds" : "locked"} aria-hidden="true">
      {funds ? (
        "$"
      ) : (
        <svg viewBox="0 0 12 12" width="9" height="9" focusable="false">
          <path d="M3.5 5V3.8a2.5 2.5 0 0 1 5 0V5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <rect x="2" y="5" width="8" height="5.5" rx="1" fill="currentColor" />
        </svg>
      )}
    </span>
  );
}

interface RackTooltipProps {
  id: string;
  spec: RackSpec;
  armed: boolean;
  problems: readonly string[];
  anchor: () => HTMLElement | null;
  bar: () => HTMLElement | null;
}

/**
 * Portalled to `<body>` so no transformed or clipping ancestor (3D HUD panels) can trap it. Sits above the bar, inside
 * the viewport, and never takes pointer events.
 */
function RackTooltip({ id, spec, armed, problems, anchor, bar }: RackTooltipProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; arrow: number; maxHeight?: number; below: boolean }>();

  const position = () => {
    const tip = ref.current;
    const button = anchor();
    const host = bar();
    if (!tip || !button || !host) return;
    const at = button.getBoundingClientRect();
    const barRect = host.getBoundingClientRect();
    const width = tip.offsetWidth;
    const height = tip.scrollHeight;
    const centre = at.left + at.width / 2;
    const left = Math.max(VIEWPORT_MARGIN, Math.min(centre - width / 2, window.innerWidth - width - VIEWPORT_MARGIN));
    const above = barRect.top - height - VIEWPORT_MARGIN;
    const fitsBelow = barRect.bottom + VIEWPORT_MARGIN + height <= window.innerHeight;
    const below = above < VIEWPORT_MARGIN && fitsBelow;
    const top = below ? barRect.bottom + VIEWPORT_MARGIN : Math.max(VIEWPORT_MARGIN, above);
    const maxHeight = !below && above < VIEWPORT_MARGIN ? Math.max(0, barRect.top - 2 * VIEWPORT_MARGIN) : undefined;
    const arrow = Math.max(12, Math.min(centre - left, width - 12));
    setPlace((current) =>
      current && current.left === left && current.top === top && current.arrow === arrow
      && current.maxHeight === maxHeight && current.below === below
        ? current
        : { left, top, arrow, maxHeight, below },
    );
  };
  useLayoutEffect(position);
  useEffect(() => {
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  });

  return createPortal(
    <div
      ref={ref}
      id={id}
      role="tooltip"
      className={styles.tooltip}
      data-kind={spec.kind}
      data-below={place?.below || undefined}
      style={{
        left: place?.left ?? 0,
        top: place?.top ?? 0,
        maxHeight: place?.maxHeight,
        overflow: place?.maxHeight === undefined ? undefined : "hidden",
        visibility: place ? "visible" : "hidden",
        ["--arrow-x" as string]: `${place?.arrow ?? 0}px`,
      }}
    >
      <div className={styles.tipHead}>
        <RackGlyph kind={spec.kind} className={styles.tipGlyph} />
        <span className={styles.tipName}>{spec.name}</span>
        <span className={styles.tipTier}>Tier {spec.tier}</span>
      </div>
      <p className={styles.tipCapacity}>{capacityLabel(spec)}</p>
      <p className={styles.tipSecondary}>{secondaryLabel(spec)}</p>
      <dl className={styles.tipSpecs}>
        <dt>Power</dt><dd>{spec.powerDrawKw} kW</dd>
        <dt>Heat</dt><dd>{spec.heatOutputBtuPerHr.toLocaleString()} BTU/h</dd>
        <dt>Bandwidth</dt><dd>{spec.bandwidthGbps} Gbps</dd>
        <dt>Maintenance</dt><dd>{formatMoneyExact(spec.monthlyMaintenance)}/mo</dd>
      </dl>
      <p className={styles.tipPrice}>{formatMoneyExact(spec.capexCost)}</p>
      {problems.length > 0 ? (
        <ul className={styles.tipProblems}>
          {problems.map((problem) => <li key={problem}>{problem}</li>)}
        </ul>
      ) : (
        <p className={styles.tipHint}>{armed ? "Placing — click again or Esc to stop" : "Click to build"}</p>
      )}
    </div>,
    document.body,
  );
}
