import { navigateToScene } from "../engine/routes.js";
import type { SceneRoute } from "../engine/types.js";
import { ContractsPage } from "@datacenter-tycoon/web/ui/contracts/ContractsPage";
import { DatacenterView } from "@datacenter-tycoon/web/ui/dc-view/DatacenterView";
import { FinancesPage } from "@datacenter-tycoon/web/ui/finances/FinancesPage";
import { DatacenterList } from "@datacenter-tycoon/web/ui/left-rail/DatacenterList";
import { LogFeed } from "@datacenter-tycoon/web/ui/log/LogFeed";
import { CreditsPanel } from "../ui/credits/index.js";
import { HudDialog } from "./dialogs/HudDialog.js";
import type { HudPanel } from "./hudPanels.js";

export interface HudPanelHostProps {
  panel: HudPanel | null;
  route: SceneRoute;
  onOpen(panel: HudPanel): void;
  onClose(): void;
}

/**
 * Renders the open management panel (#144) with the shared 2D page inside a `HudDialog`. Every 2D shell destination has a
 * panel here: datacenter rail, contracts, finances, event log and a datacenter's resources / contracts tabs.
 */
export function HudPanelHost({ panel, route, onOpen, onClose }: HudPanelHostProps) {
  if (!panel) return null;
  switch (panel.kind) {
    case "datacenters":
      return (
        <HudDialog title="Datacenters" variant="drawer-left" onClose={onClose} testId="hud-panel-datacenters">
          <DatacenterList
            currentRoute={route.scene === "hall" ? { view: "dc", dcId: route.datacenterId, tab: "floor" } : { view: "home" }}
            onOpenRegions={() => {
              navigateToScene({ scene: "world" });
              onClose();
            }}
            onOpenFinances={() => onOpen({ kind: "finances" })}
          />
        </HudDialog>
      );
    case "contracts": {
      const currentDatacenterId =
        panel.currentDatacenterId ?? (route.scene === "hall" ? route.datacenterId : undefined);
      return (
        <HudDialog title="Contracts" onClose={onClose} testId="hud-panel-contracts">
          <ContractsPage {...(currentDatacenterId ? { currentDatacenterId } : {})} />
        </HudDialog>
      );
    }
    case "finances":
      return (
        <HudDialog title="Finances" onClose={onClose} testId="hud-panel-finances">
          <FinancesPage />
        </HudDialog>
      );
    case "log":
      return (
        <HudDialog title="Event log" variant="drawer-right" onClose={onClose} testId="hud-panel-log">
          <LogFeed />
        </HudDialog>
      );
    case "credits":
      return (
        <HudDialog title="Credits" onClose={onClose} testId="hud-panel-credits">
          <CreditsPanel embedded />
        </HudDialog>
      );
    case "dc":
      return (
        <HudDialog title="Datacenter" onClose={onClose} testId="hud-panel-dc">
          <DatacenterView dcId={panel.dcId} tab={panel.tab} />
        </HudDialog>
      );
  }
}
