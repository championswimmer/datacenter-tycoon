import { useId, useState } from "react";
import { DESKTOP_CONTROLS, TOUCH_CONTROLS, type ControlHelpEntry } from "./controlsHelp.js";
import styles from "./ControlsHelp.module.css";

function Table({ title, entries }: { title: string; entries: readonly ControlHelpEntry[] }) {
  return (
    <section aria-label={title}>
      <h3 className={styles.heading}>{title}</h3>
      <dl className={styles.list}>
        {entries.map((entry) => (
          <div key={entry.input} className={styles.row}>
            <dt className={styles.input}>{entry.input}</dt>
            <dd className={styles.action}>{entry.action}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * Camera controls cheat-sheet. A disclosure (not a modal), so it never steals the keyboard from the camera controls
 * while it is open; the tutorial adaptation for 3D (#147) can fold this into `TutorialModal` later.
 */
export function ControlsHelp() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className={styles.root}>
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        Controls
      </button>
      {open && (
        <div id={panelId} className={styles.panel} data-testid="controls-help">
          <Table title="Mouse and keyboard" entries={DESKTOP_CONTROLS} />
          <Table title="Touch" entries={TOUCH_CONTROLS} />
        </div>
      )}
    </div>
  );
}
