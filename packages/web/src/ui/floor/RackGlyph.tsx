import type { RackKind } from "@datacenter-tycoon/game-logic";
import type { ReactNode } from "react";

/**
 * One silhouette per rack kind, drawn in `currentColor` so the kind token paints it: a square chip (compute), a RAM
 * stick (memory), a stack of disks (storage) and a fanned card (GPU). Decorative: the code next to it carries the name.
 */
export function RackGlyph({ kind, className }: { kind: RackKind; className?: string }) {
  return (
    <svg
      className={className}
      data-glyph={kind}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {GLYPHS[kind]}
    </svg>
  );
}

const GLYPHS: Record<RackKind, ReactNode> = {
  compute: (
    <>
      <rect x="5.5" y="5.5" width="13" height="13" rx="2" />
      <rect x="9.25" y="9.25" width="5.5" height="5.5" rx="0.5" fill="currentColor" />
      <path d="M9 2.5v3M15 2.5v3M9 18.5v3M15 18.5v3M2.5 9h3M2.5 15h3M18.5 9h3M18.5 15h3" />
    </>
  ),
  memory: (
    <>
      <path d="M2 6.5h20v10.5h-8.5v-2h-3v2H2z" />
      <path d="M4.5 9.5h3v3h-3zM10.5 9.5h3v3h-3zM16.5 9.5h3v3h-3z" fill="currentColor" strokeWidth="0.8" />
      <path d="M4.5 17v2.5M8 17v2.5M16 17v2.5M19.5 17v2.5" />
    </>
  ),
  storage: (
    <>
      <ellipse cx="12" cy="5" rx="8" ry="2.75" fill="currentColor" fillOpacity="0.35" />
      <path d="M4 5v14c0 1.5 3.6 2.75 8 2.75s8-1.25 8-2.75V5" />
      <path d="M4 9.75c0 1.5 3.6 2.75 8 2.75s8-1.25 8-2.75M4 14.5c0 1.5 3.6 2.75 8 2.75s8-1.25 8-2.75" />
    </>
  ),
  gpu: (
    <>
      <path d="M2.5 3.5v17" />
      <rect x="2.5" y="6" width="19.5" height="11" rx="1.5" />
      <circle cx="14.5" cy="11.5" r="3.75" />
      <circle cx="14.5" cy="11.5" r="0.9" fill="currentColor" />
      <path d="M14.5 10.6c0-1.4.7-2.2 1.8-2.4M15.3 12c1.2.7 1.6 1.7 1.2 2.8M13.7 12c-1.2.7-2.3.6-3-.3M6 9.5v4" />
      <path d="M7 17v2.5h8V17" />
    </>
  ),
};
