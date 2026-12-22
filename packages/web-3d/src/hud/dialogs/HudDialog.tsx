import { useEffect, useRef, type ReactNode } from "react";
import { useDialogFocus } from "@datacenter-tycoon/web/ui/dialogFocus";
import { useIsPhoneViewport } from "@datacenter-tycoon/web/ui/responsive";
import styles from "./HudDialog.module.css";

export interface HudDialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** `modal` (default): centred panel — a bottom sheet on phones — that blocks the canvas. */
  variant?: "modal" | "drawer-left" | "drawer-right";
  testId?: string;
}

/**
 * Frame for the shared management pages (contracts, finances, log, datacenter resources…) over the canvas (#144).
 *
 * `role="dialog" aria-modal="true"` is what tells the engine to ignore canvas input while it is open (the same signal the
 * shared 2D dialogs give). Phones get a bottom sheet / overlay drawer with safe-area padding, a grab handle and its own
 * scrolling body, following `packages/web/AGENTS.md`; on desktop the datacenter and log lists are non-modal side panels
 * so the camera stays usable next to them.
 */
export function HudDialog({ title, onClose, children, variant = "modal", testId }: HudDialogProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const phone = useIsPhoneViewport();
  const nonModal = variant !== "modal" && !phone;
  useDialogFocus(closeRef);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // Non-modal side panels sit beside the build bar, which takes the first Escape to stop building.
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const panelClass = [
    styles.panel,
    variant === "modal" ? styles.sheet : variant === "drawer-left" ? styles.drawerLeft : styles.drawerRight,
    phone ? styles.phone : "",
  ].join(" ");

  const panel = (
    <section
      className={panelClass}
      role={nonModal ? "complementary" : "dialog"}
      aria-modal={nonModal ? undefined : true}
      aria-label={title}
      data-testid={testId}
    >
      <div className={styles.grab} aria-hidden="true" />
      <header className={styles.header}>
        <h2 className={styles.title}>{title}</h2>
        <button ref={closeRef} type="button" className={styles.close} onClick={onClose} aria-label={`Close ${title}`}>
          ✕
        </button>
      </header>
      <div className={styles.body}>{children}</div>
    </section>
  );

  if (nonModal) return panel;
  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {panel}
    </div>
  );
}
