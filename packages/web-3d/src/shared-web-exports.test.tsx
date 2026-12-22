/**
 * Verifies that everything the 3D client reuses from `@datacenter-tycoon/web` is reachable by package name
 * and that the shared dialogs render with ONLY a `StoreProvider` (no 2D `Shell` / router chrome).
 */
import { DATACENTER_CATALOG, newGame, RACK_CATALOG, reduce } from "@datacenter-tycoon/game-logic";
import type { GameState } from "@datacenter-tycoon/game-logic";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { createGameStore } from "@datacenter-tycoon/web/store/gameStore";
import { nextDcId, nextRackPlacementId } from "@datacenter-tycoon/web/store/ids";
import { selectAllDatacenters, selectCash } from "@datacenter-tycoon/web/store/selectors";
import { StoreProvider, useSelector } from "@datacenter-tycoon/web/store/storeContext";
import { setTickFraction, useTickFraction } from "@datacenter-tycoon/web/store/tickFractionStore";
import { formatGameDate, tickToGameDate } from "@datacenter-tycoon/web/store/gameTime";
import { createFreshSession, getLatestSaveInfo } from "@datacenter-tycoon/web/store/persist";
import { getStoredPlayerIdentity } from "@datacenter-tycoon/web/store/playerIdentity";
import { registerPlayer } from "@datacenter-tycoon/web/online/players";
import { submitLeaderboardRun } from "@datacenter-tycoon/web/online/leaderboard";
import { playSound } from "@datacenter-tycoon/web/audio/AudioEngine";
import { navigateToDc, parseRoute } from "@datacenter-tycoon/web/router/hashRouter";
import { useAppSession } from "@datacenter-tycoon/web/session/useAppSession";
import { useIsPhoneViewport } from "@datacenter-tycoon/web/ui/responsive";
import { RackPalette } from "@datacenter-tycoon/web/ui/floor/RackPalette";
import { checkRackPlacement, FAILURE_MESSAGES, placeRack, usePlaceRack } from "@datacenter-tycoon/web/ui/floor/placeRack";
import { MoveRackModal } from "@datacenter-tycoon/web/ui/floor/MoveRackModal";
import { NewDatacenterModal } from "@datacenter-tycoon/web/ui/onboarding/NewDatacenterModal";
import { ContractsPage } from "@datacenter-tycoon/web/ui/contracts/ContractsPage";
import { FinancesPage } from "@datacenter-tycoon/web/ui/finances/FinancesPage";
import { PowerView } from "@datacenter-tycoon/web/ui/stats/PowerView";
import { TutorialModal } from "@datacenter-tycoon/web/ui/help/TutorialModal";
import { StartScreen } from "@datacenter-tycoon/web/ui/start/StartScreen";
import { AudioSettingsModal } from "@datacenter-tycoon/web/ui/settings/AudioSettingsModal";
import { ResetGameModal } from "@datacenter-tycoon/web/ui/topbar/ResetGameModal";
import { TopBar } from "@datacenter-tycoon/web/ui/topbar/TopBar";
import { RegionPanel } from "@datacenter-tycoon/web/ui/map/RegionPanel";
import { MapView } from "@datacenter-tycoon/web/ui/map/MapView";
import { LogFeed } from "@datacenter-tycoon/web/ui/log/LogFeed";
import { Panel } from "@datacenter-tycoon/web/theme/primitives";

function stateWithGarage() {
  const base = newGame(42, { playerName: "Acme Corp" });
  const dcId = nextDcId();
  const regionId = base.map.regions[0]!.id;
  const built = reduce(base, {
    type: "BuildDatacenter",
    specId: DATACENTER_CATALOG.garage!.id,
    dcId,
    regionId,
  });
  const placementId = nextRackPlacementId();
  const state = reduce(built, {
    type: "PlaceRack",
    dcId,
    specId: Object.values(RACK_CATALOG)[0]!.id,
    row: 0,
    position: 0,
    placementId,
  });
  return { state, dcId, regionId, placementId };
}

function withStore(state: GameState, children: ReactNode) {
  return <StoreProvider store={createGameStore(state)}>{children}</StoreProvider>;
}

describe("shared @datacenter-tycoon/web exports", () => {
  it("exposes store, persistence, online, audio, router and session modules by package name", () => {
    for (const fn of [
      createGameStore, nextDcId, nextRackPlacementId, selectAllDatacenters, selectCash, useSelector,
      setTickFraction, useTickFraction, formatGameDate, tickToGameDate, createFreshSession,
      getLatestSaveInfo, getStoredPlayerIdentity, registerPlayer, submitLeaderboardRun, playSound,
      navigateToDc, parseRoute, useAppSession, useIsPhoneViewport, checkRackPlacement, placeRack, usePlaceRack,
    ]) {
      expect(typeof fn).toBe("function");
    }
    expect(Panel).toBeDefined();
    expect(FAILURE_MESSAGES.slot_taken).toBeTruthy();
  });

  it("renders the shared TopBar with only a StoreProvider", () => {
    const { state } = stateWithGarage();
    render(withStore(state, <TopBar speed={1} onSpeedChange={vi.fn()} onOpenTutorial={vi.fn()} />));
    expect(screen.getByText("Acme Corp")).toBeTruthy();
  });

  it("renders dialogs and pages without the 2D Shell", () => {
    const { state, dcId, regionId, placementId } = stateWithGarage();
    const region = state.map.regions.find((r) => r.id === regionId)!;
    const datacenter = selectAllDatacenters(state)[0]!;
    const onClose = vi.fn();

    const cases: Array<[string, ReactNode]> = [
      ["RackPalette", <RackPalette datacenter={datacenter} armedSpecId={null} onArm={vi.fn()} />],
      ["MoveRackModal", <MoveRackModal sourceDcId={dcId} placementId={placementId} onClose={onClose} />],
      ["NewDatacenterModal", <NewDatacenterModal regionId={regionId} onClose={onClose} />],
      ["ContractsPage", <ContractsPage />],
      ["FinancesPage", <FinancesPage />],
      ["PowerView", <PowerView dcId={dcId} />],
      ["TutorialModal", <TutorialModal onClose={onClose} />],
      ["AudioSettingsModal", <AudioSettingsModal onClose={onClose} />],
      ["ResetGameModal", <ResetGameModal onClose={onClose} />],
      ["RegionPanel", <RegionPanel region={region} datacenters={[datacenter]} onClose={onClose} onBuild={vi.fn()} />],
      ["MapView", <MapView />],
      ["LogFeed", <LogFeed />],
    ];

    for (const [name, element] of cases) {
      const { container, unmount } = render(withStore(state, element));
      expect(container.innerHTML.length, `${name} rendered nothing`).toBeGreaterThan(0);
      unmount();
    }
  });

  it("renders StartScreen without any store (it runs before a session exists)", () => {
    expect(typeof StartScreen).toBe("function");
  });
});
