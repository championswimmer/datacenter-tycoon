import type { HudPanel, HudPanelKind } from "../hudPanels.js";
import type { SceneRoute } from "../../engine/types.js";
import styles from "./HudMenu.module.css";

export interface HudMenuProps {
  route: SceneRoute;
  active: HudPanelKind | null;
  onOpen(panel: HudPanel): void;
  onClose(): void;
}

/**
 * The 3D entry point for every 2D management screen (#144): datacenter list, contracts, finances, event log and — inside
 * a hall — the datacenter's resources / staffing / upgrades / contracts page. Buttons toggle their panel.
 */
export function HudMenu({ route, active, onOpen, onClose }: HudMenuProps) {
  const item = (panel: HudPanel, label: string, icon: string, testId: string) => (
    <button
      key={testId}
      type="button"
      className={styles.button}
      data-testid={testId}
      aria-pressed={active === panel.kind}
      title={label}
      onClick={() => (active === panel.kind ? onClose() : onOpen(panel))}
    >
      <span aria-hidden="true">{icon}</span>
      <span className={styles.label}>{label}</span>
    </button>
  );
  return (
    <nav className={styles.menu} aria-label="Management">
      {item({ kind: "datacenters" }, "Datacenters", "🏢", "hud-open-datacenters")}
      {item({ kind: "contracts" }, "Contracts", "📋", "hud-open-contracts")}
      {item({ kind: "finances" }, "Finances", "💹", "hud-open-finances")}
      {item({ kind: "log" }, "Log", "📜", "hud-open-log")}
      {route.scene === "hall" && item({ kind: "dc", dcId: route.datacenterId, tab: "power" }, "Resources", "⚡", "hud-open-resources")}
    </nav>
  );
}
