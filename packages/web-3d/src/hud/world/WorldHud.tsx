import { ContractHints } from "./ContractHints.js";
import { OverlaySwitcher } from "./OverlaySwitcher.js";
import { RegionPanelHost } from "./RegionPanelHost.js";
import styles from "./WorldHud.module.css";

/** World-map-specific HUD (#123): data overlay switcher + legend, contract hints and the region panel. */
export function WorldHud() {
  return (
    <>
      <div className={`${styles.panel} ${styles.hintsPanel}`}>
        <ContractHints />
      </div>
      <div className={`${styles.panel} ${styles.overlayPanel}`}>
        <OverlaySwitcher />
      </div>
      <div className={styles.panel}>
        <RegionPanelHost />
      </div>
    </>
  );
}
