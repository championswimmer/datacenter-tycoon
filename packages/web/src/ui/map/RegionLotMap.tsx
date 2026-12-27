import { useId, useMemo } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { regionGridRoads, regionLotCounts, regionLotViews, regionUpgradeCategoryForLotKind } from "@datacenter-tycoon/game-logic";
import type {
  Datacenter,
  DatacenterId,
  InfrastructureKind,
  Region,
  RegionLotView,
  RegionUpgradeCategory,
} from "@datacenter-tycoon/game-logic";
import styles from "./RegionLotMap.module.css";
import { INFRASTRUCTURE_LEGEND, LOT_KIND_LABEL, lotLabel } from "./lotLabels.js";

/** SVG units per lot. A lot (col,row) covers [col,col+1]×[row,row+1] in grid space; roads sit on the grid lines. */
const UNIT = 40;
const ROAD_WIDTH = 4;
const PERIMETER_ROAD_WIDTH = 7;
const MARGIN = 4;

interface RegionLotMapProps {
  region: Region;
  datacenters: readonly Datacenter[];
  /** Tap on a free buildable lot. When omitted, free lots are not interactive. */
  onBuildLot?: (lotId: string) => void;
  /** Tap on an occupied lot. */
  onOpenDatacenter?: (dcId: DatacenterId) => void;
  /** Tap on a power station, substation or network exchange. When omitted they are not interactive. */
  onOpenUtility?: (category: RegionUpgradeCategory) => void;
  /** Free lots cannot be built on right now (power/staff exhausted): shown but disabled. */
  buildDisabled?: boolean;
}

export function RegionLotMap({ region, datacenters, onBuildLot, onOpenDatacenter, onOpenUtility, buildDisabled = false }: RegionLotMapProps) {
  const descId = useId();
  const titleId = useId();
  const queryState = useMemo(
    () => ({ map: { regions: [region] }, datacenters: [...datacenters] }),
    [region, datacenters],
  );
  const lots = useMemo(() => regionLotViews(queryState, region.id), [queryState, region.id]);
  const counts = useMemo(() => regionLotCounts(queryState, region.id), [queryState, region.id]);
  const roads = useMemo(() => regionGridRoads(region.grid), [region.grid]);
  const dcById = useMemo(() => new Map(datacenters.map((dc) => [dc.id, dc] as const)), [datacenters]);

  const { cols, rows } = region.grid;
  const width = cols * UNIT + MARGIN * 2;
  const height = rows * UNIT + MARGIN * 2;

  const infraKinds = INFRASTRUCTURE_LEGEND.filter((kind) => lots.some((lot) => lot.kind === kind));

  return (
    <section className={styles.wrap} aria-labelledby={titleId}>
      <div className={styles.headerRow}>
        <h4 id={titleId} className={styles.title}>SITE PLAN</h4>
        <span className={styles.counts} data-testid="region-lot-counts">
          {counts.free} / {counts.buildable} lots free
        </span>
      </div>

      {/* Horizontal-only scroller: on phones the plan keeps ≥44px lots and pans sideways; vertical swipes pass through. */}
      <div className={styles.scroller}>
        <svg
          className={styles.svg}
          style={{ ["--lot-cols" as string]: cols }}
          viewBox={`${-MARGIN} ${-MARGIN} ${width} ${height}`}
          role="group"
          aria-labelledby={titleId}
          aria-describedby={descId}
          preserveAspectRatio="xMidYMid meet"
        >
          <rect className={styles.ground} x={-MARGIN} y={-MARGIN} width={width} height={height} rx={4} />

          {roads.map((road) => {
            const w = road.perimeter ? PERIMETER_ROAD_WIDTH : ROAD_WIDTH;
            const key = `${road.orientation}-${road.position}`;
            const line = road.orientation === "horizontal"
              ? { x1: road.from * UNIT, x2: road.to * UNIT, y1: road.position * UNIT, y2: road.position * UNIT }
              : { x1: road.position * UNIT, x2: road.position * UNIT, y1: road.from * UNIT, y2: road.to * UNIT };
            return (
              <g key={key} aria-hidden="true" data-road={road.orientation} data-perimeter={road.perimeter || undefined}>
                <line {...line} className={road.perimeter ? styles.roadPerimeter : styles.road} strokeWidth={w} />
                <line {...line} className={styles.roadCenter} />
              </g>
            );
          })}

          {lots.map((lot) => (
            <LotCell
              key={lot.id}
              lot={lot}
              cols={cols}
              rows={rows}
              datacenter={lot.occupantDatacenterId ? dcById.get(lot.occupantDatacenterId) : undefined}
              onBuildLot={onBuildLot}
              onOpenDatacenter={onOpenDatacenter}
              onOpenUtility={onOpenUtility}
              buildDisabled={buildDisabled}
            />
          ))}
        </svg>
      </div>

      <p id={descId} className={styles.description}>
        Top-down site plan: {cols} by {rows} lots separated by roads, with{" "}
        {infraKinds.length > 0 ? infraKinds.map((kind) => LOT_KIND_LABEL[kind].toLowerCase()).join(", ") : "no infrastructure"}.{" "}
        {counts.free} of {counts.buildable} buildable lots are free, {counts.occupied} hold a datacenter.
      </p>

      <ul className={styles.legend} aria-label="Site plan legend">
        <li className={styles.legendItem}><span className={`${styles.swatch} ${styles.swatchFree}`} aria-hidden="true" />Free lot</li>
        <li className={styles.legendItem}><span className={`${styles.swatch} ${styles.swatchDc}`} aria-hidden="true" />Datacenter</li>
        {infraKinds.map((kind) => (
          <li key={kind} className={styles.legendItem}>
            <span className={`${styles.swatch} ${styles[`swatch_${kind}`]}`} aria-hidden="true" />
            {LOT_KIND_LABEL[kind]}
          </li>
        ))}
      </ul>
    </section>
  );
}

interface LotCellProps {
  lot: RegionLotView;
  cols: number;
  rows: number;
  datacenter: Datacenter | undefined;
  onBuildLot: RegionLotMapProps["onBuildLot"];
  onOpenDatacenter: RegionLotMapProps["onOpenDatacenter"];
  onOpenUtility: RegionLotMapProps["onOpenUtility"];
  buildDisabled: boolean;
}

function LotCell({ lot, cols, rows, datacenter, onBuildLot, onOpenDatacenter, onOpenUtility, buildDisabled }: LotCellProps) {
  const left = (lot.col === 0 ? PERIMETER_ROAD_WIDTH : ROAD_WIDTH) / 2;
  const right = (lot.col === cols - 1 ? PERIMETER_ROAD_WIDTH : ROAD_WIDTH) / 2;
  const top = (lot.row === 0 ? PERIMETER_ROAD_WIDTH : ROAD_WIDTH) / 2;
  const bottom = (lot.row === rows - 1 ? PERIMETER_ROAD_WIDTH : ROAD_WIDTH) / 2;
  const x = lot.col * UNIT + left;
  const y = lot.row * UNIT + top;
  const w = UNIT - left - right;
  const h = UNIT - top - bottom;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const name = lotLabel(lot);

  if (lot.kind !== "buildable") {
    const category = regionUpgradeCategoryForLotKind(lot.kind);
    const interactive = !!onOpenUtility && category !== null;
    const open = () => {
      if (category) onOpenUtility?.(category);
    };
    const label = `${LOT_KIND_LABEL[lot.kind]}, lot ${name}${interactive ? `. Open ${category} upgrades` : ""}`;
    return (
      <g
        role={interactive ? "button" : "img"}
        tabIndex={interactive ? 0 : undefined}
        aria-label={label}
        className={`${styles.lot} ${styles.lotInfra} ${styles[`lot_${lot.kind}`]} ${interactive ? styles.lotInteractive : ""}`}
        data-lot-id={lot.id}
        onClick={interactive ? open : undefined}
        onKeyDown={interactive ? (event) => activateOnKey(event, open) : undefined}
      >
        <title>{label}</title>
        <rect className={styles.lotRect} x={x} y={y} width={w} height={h} rx={3} />
        <g transform={`translate(${cx - 11} ${cy - 11}) scale(${22 / 24})`}>
          <InfraIcon kind={lot.kind} />
        </g>
      </g>
    );
  }

  if (datacenter) {
    const label = `${datacenter.name} (${datacenter.spec.name}), lot ${name}. Open datacenter`;
    const open = () => onOpenDatacenter?.(datacenter.id);
    const interactive = !!onOpenDatacenter;
    return (
      <g
        role={interactive ? "button" : "img"}
        tabIndex={interactive ? 0 : undefined}
        aria-label={label}
        className={`${styles.lot} ${styles.lotDc} ${interactive ? styles.lotInteractive : ""}`}
        data-lot-id={lot.id}
        data-lot-state="occupied"
        onClick={interactive ? open : undefined}
        onKeyDown={interactive ? (event) => activateOnKey(event, open) : undefined}
      >
        <title>{`${datacenter.name} · lot ${name}`}</title>
        <rect className={styles.lotRect} x={x} y={y} width={w} height={h} rx={3} />
        <g transform={`translate(${cx - 11} ${cy - 11}) scale(${22 / 24})`}>
          <DatacenterIcon />
        </g>
      </g>
    );
  }

  const interactive = !!onBuildLot && !buildDisabled;
  // Deliberately not "build here": queries for the panel's "BUILD HERE" button must stay unique.
  const label = `Free lot ${name}${interactive ? ", select to build a datacenter on it" : ""}`;
  const build = () => onBuildLot?.(lot.id);
  return (
    <g
      role={onBuildLot ? "button" : "img"}
      tabIndex={interactive ? 0 : undefined}
      aria-label={label}
      aria-disabled={onBuildLot && !interactive ? true : undefined}
      className={`${styles.lot} ${styles.lotFree} ${interactive ? styles.lotInteractive : ""}`}
      data-lot-id={lot.id}
      data-lot-state="free"
      onClick={interactive ? build : undefined}
      onKeyDown={interactive ? (event) => activateOnKey(event, build) : undefined}
    >
      <title>{`Free lot ${name}`}</title>
      <rect className={styles.lotRect} x={x} y={y} width={w} height={h} rx={3} />
      <path className={styles.plus} d={`M${cx - 5} ${cy}H${cx + 5}M${cx} ${cy - 5}V${cy + 5}`} />
    </g>
  );
}

function activateOnKey(event: KeyboardEvent, action: () => void) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    action();
  }
}

/** 24×24 glyphs, stroke-only so the lot colour comes from CSS `currentColor`. */
function InfraIcon({ kind }: { kind: InfrastructureKind }): ReactElement {
  switch (kind) {
    case "power_station":
      return <path className={styles.icon} d="M13 2 5 13h6l-1 9 8-11h-6z" />;
    case "network_switch":
      return (
        <g className={styles.icon}>
          <rect x="3" y="8" width="18" height="8" rx="1.5" />
          <path d="M7 12h.01M11 12h.01M15 12h.01M7 8V4M12 8V4M17 8V4" />
        </g>
      );
    case "substation":
      return (
        <g className={styles.icon}>
          <path d="M12 3v4M5 7h14M7 7v5M17 7v5M4 12h6M14 12h6M7 12v3M17 12v3M5 18h4M15 18h4M7 15v3M17 15v3" />
        </g>
      );
    case "cooling_plant":
      return <path className={styles.icon} d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 2 3-2M9 20l3-2 3 2" />;
  }
}

function DatacenterIcon() {
  return (
    <g className={styles.icon}>
      <rect x="4" y="4" width="16" height="6" rx="1" />
      <rect x="4" y="14" width="16" height="6" rx="1" />
      <path d="M7.5 7h.01M7.5 17h.01" />
    </g>
  );
}
