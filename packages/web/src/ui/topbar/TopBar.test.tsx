import { describe, it, expect, afterEach } from "vitest";
import { render, screen, act, fireEvent } from "@testing-library/react";
import { newGame } from "@datacenter-tycoon/game-logic";
import type { Contract, GameState } from "@datacenter-tycoon/game-logic";
import { createGameStore } from "../../store/gameStore.js";
import { StoreProvider } from "../../store/storeContext.js";
import { setTickFraction } from "../../store/tickFractionStore.js";
import { TopBar } from "./TopBar.js";

function Wrapper({
  children,
  state = newGame(42, { playerName: "Acme Corp" }),
}: {
  children: React.ReactNode;
  state?: GameState;
}) {
  const store = createGameStore(state);
  return <StoreProvider store={store}>{children}</StoreProvider>;
}

afterEach(() => {
  // Reset fraction to 0 between tests so they don't bleed into each other
  act(() => setTickFraction(0));
});

describe("TopBar", () => {
  it("highlights the play button only while paused and highlightPlay is set, and renders the underBar slot", () => {
    const { rerender } = render(
      <Wrapper>
        <TopBar speed={0} onSpeedChange={() => {}} highlightPlay underBar={<p>under the bar</p>} />
      </Wrapper>,
    );
    expect(screen.getByTitle("1× speed").getAttribute("data-highlight")).toBe("true");
    expect(screen.getByTitle("2× speed").getAttribute("data-highlight")).toBeNull();
    expect(screen.getByText("under the bar")).toBeTruthy();

    rerender(
      <Wrapper>
        <TopBar speed={1} onSpeedChange={() => {}} highlightPlay />
      </Wrapper>,
    );
    expect(screen.getByTitle("1× speed").getAttribute("data-highlight")).toBeNull();
  });

  it("renders player name and difficulty badge", () => {
    render(
      <Wrapper>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );
    expect(screen.getByText("Acme Corp")).toBeTruthy();
    expect(screen.getByText("HARD")).toBeTruthy();
  });

  it("renders all 4 speed buttons", () => {
    render(
      <Wrapper>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );
    expect(screen.getByTitle("Pause")).toBeTruthy();
    expect(screen.getByTitle("1× speed")).toBeTruthy();
    expect(screen.getByTitle("2× speed")).toBeTruthy();
    expect(screen.getByTitle("3× speed")).toBeTruthy();
  });

  it("marks the active speed button as pressed", () => {
    render(
      <Wrapper>
        <TopBar speed={2} onSpeedChange={() => {}} />
      </Wrapper>,
    );
    const btn = screen.getByTitle("2× speed");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
  });

  it("renders CASH hudLabel", () => {
    render(
      <Wrapper>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );
    expect(screen.getByText("CASH")).toBeTruthy();
  });

  it("renders DATE hudLabel instead of TICK", () => {
    render(
      <Wrapper>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );
    expect(screen.getByText("DATE")).toBeTruthy();
    expect(screen.queryByText("TICK")).toBeNull();
  });

  it("shows total cumulative revenue derived from revenue ledger entries", () => {
    const base = newGame(42, { playerName: "Acme Corp" });
    const revenueState: GameState = {
      ...base,
      financialHistory: [],
      ledger: [
        { id: "ledger-rev-1" as GameState["ledger"][number]["id"], tick: 0, type: "revenue", amount: 5_000, reason: "Contract Alpha" },
        { id: "ledger-opex-1" as GameState["ledger"][number]["id"], tick: 0, type: "opex", amount: -2_000, reason: "Operations" },
        { id: "ledger-rev-2" as GameState["ledger"][number]["id"], tick: 1, type: "revenue", amount: 7_000, reason: "Contract Beta" },
        { id: "ledger-penalty-1" as GameState["ledger"][number]["id"], tick: 1, type: "penalty", amount: -300, reason: "SLA breach" },
      ],
    };

    render(
      <Wrapper state={revenueState}>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );

    expect(screen.getByText("TOTAL REV")).toBeTruthy();
    expect(screen.getByText("$12.0K")).toBeTruthy();
  });

  it("renders reliability score and market effect count in the persistent HUD", () => {
    render(
      <Wrapper>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );
    expect(screen.getByText("RELIABILITY")).toBeTruthy();
    expect(screen.getByText("50 · GOLD")).toBeTruthy();
    expect(screen.getByText("— steady · 6 offers")).toBeTruthy();
  });

  it("shows formatted date at tick 0 as '1 Jan 2025'", () => {
    render(
      <Wrapper>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );
    // tick 0, fraction 0 → "1 Jan 2025"
    expect(screen.getByText("1 Jan 2025")).toBeTruthy();
  });

  it("uses authoritative date state while tick fraction animates within the day", () => {
    render(
      <Wrapper>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );
    act(() => setTickFraction(0.5));
    expect(screen.getByText("1 Jan 2025")).toBeTruthy();
  });

  it("uses authoritative subtick plus animation fraction for the displayed date", () => {
    const base = newGame(42, { playerName: "Acme Corp" });
    const midMonthState: GameState = { ...base, tick: 0, subtick: 10 };

    render(
      <Wrapper state={midMonthState}>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );

    expect(screen.getByText("11 Jan 2025")).toBeTruthy();
    act(() => setTickFraction(0.5));
    expect(screen.getByText("11 Jan 2025")).toBeTruthy();
  });

  it("shows platinum reliability changes in the HUD when store state changes", () => {
    const base = newGame(42, { playerName: "Acme Corp" });
    const trustedState: GameState = {
      ...base,
      player: {
        ...base.player,
        reliability: {
          score: 77,
          lastDelta: 3,
          recentOutcomes: [
            {
              contractId: "contract-good" as Contract["id"],
              contractName: "Trusted Anchor",
              tick: 1,
              kind: "fulfilled",
            },
          ],
        },
      },
    };

    render(
      <Wrapper state={trustedState}>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );

    expect(screen.getByText("77 · PLATINUM")).toBeTruthy();
    expect(screen.getByText("▲ +3 · 8 offers")).toBeTruthy();
  });

  it("shows an expiring contracts banner that navigates to contracts", () => {
    const base = newGame(42, { playerName: "Acme Corp" });
    const warnedState: GameState = {
      ...base,
      contractMarket: [{
        id: "contract-warning" as Contract["id"],
        name: "Near Expiry",
        requirements: { vCpu: 1, ramGb: 0, storageTb: 0, gpuFlops: 0 },
        monthlyPayment: 1000,
        penaltyPerMonth: 100,
        termMonths: 1,
        slaTargetPercent: 90,
        currentSlaWindow: { sampledDays: 0, servedDays: 0, failedDays: 0 },
        lifecycleState: "market_open",
        status: "offered",
        urgency: "standard",
        tier: 1,
        offeredAtTick: 0,
        expiresAtTick: 1,
      }],
    };

    render(
      <Wrapper state={warnedState}>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );

    const badge = screen.getByTitle("Open contracts");
    expect(badge.textContent).toContain("expiring within 1 month");
    badge.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(window.location.hash).toBe("#/contracts");
  });

  it("preserves the current datacenter when opening contracts", () => {
    const base = newGame(42, { playerName: "Acme Corp" });
    const warnedState: GameState = {
      ...base,
      contractMarket: [{
        id: "contract-context" as Contract["id"],
        name: "Contextual Offer",
        requirements: { vCpu: 1, ramGb: 0, storageTb: 0, gpuFlops: 0 },
        monthlyPayment: 1000,
        penaltyPerMonth: 100,
        termMonths: 1,
        slaTargetPercent: 90,
        currentSlaWindow: { sampledDays: 0, servedDays: 0, failedDays: 0 },
        lifecycleState: "market_open",
        status: "offered",
        urgency: "standard",
        tier: 1,
        offeredAtTick: 0,
        expiresAtTick: 1,
      }],
    };

    render(
      <Wrapper state={warnedState}>
        <TopBar
          speed={1}
          onSpeedChange={() => {}}
          currentDatacenterId="dc-current"
        />
      </Wrapper>,
    );

    fireEvent.click(screen.getByTitle("Open contracts"));
    expect(window.location.hash).toBe("#/contracts/dc-current");
  });

  it("shows a link to the other client only when one is given (2D passes Play in 3D, the 3D client passes none)", () => {
    const { rerender } = render(
      <Wrapper>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );
    expect(screen.queryByTestId("topbar-play-in-3d-link")).toBeNull();

    rerender(
      <Wrapper>
        <TopBar
          speed={1}
          onSpeedChange={() => {}}
          alternateClient={{ label: "3D", href: "/", title: "Play in 3D (same save)", testId: "topbar-play-in-3d-link" }}
        />
      </Wrapper>,
    );
    const link = screen.getByRole("link", { name: "Play in 3D (same save)" });
    expect(link.getAttribute("href")).toBe("/");
    expect(link.textContent).toBe("3D");
  });

  it("uses the session handoff callback for a normal client switch click", () => {
    const onSelect = vi.fn();
    render(
      <Wrapper>
        <TopBar
          speed={1}
          onSpeedChange={() => {}}
          alternateClient={{
            label: "3D",
            href: "/",
            title: "Play in 3D (same game)",
            onSelect,
          }}
        />
      </Wrapper>,
    );

    fireEvent.click(screen.getByRole("link", { name: "Play in 3D (same game)" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("writes a negative cash balance with the sign before the currency symbol", () => {
    const base = newGame(42, { playerName: "Acme Corp" });
    const broke = { ...base, player: { ...base.player, cash: -9888.79 } } as GameState;
    const { container } = render(
      <Wrapper state={broke}>
        <TopBar speed={1} onSpeedChange={() => {}} />
      </Wrapper>,
    );
    expect(container.textContent).toContain("-$9.9K");
    expect(container.textContent).not.toContain("$-");
  });

  describe("compact (phone, 3D client)", () => {
    it("shows only the essentials: cash, net/mo, date and the speed controls", () => {
      render(
        <Wrapper>
          <TopBar speed={1} onSpeedChange={() => {}} onOpenTutorial={() => {}} compact />
        </Wrapper>,
      );
      expect(screen.getByText("CASH")).toBeTruthy();
      expect(screen.getByText("NET/mo")).toBeTruthy();
      expect(screen.getByText("DATE")).toBeTruthy();
      expect(screen.getByTitle("Pause")).toBeTruthy();
      expect(screen.getByTitle("3× speed")).toBeTruthy();
      for (const secondary of ["TOTAL REV", "REV/mo", "OPEX/mo", "RELIABILITY"]) expect(screen.queryByText(secondary)).toBeNull();
      expect(screen.queryByText("Acme Corp")).toBeNull();
    });

    it("moves the secondary stats behind a tap-to-expand toggle", () => {
      render(
        <Wrapper>
          <TopBar speed={1} onSpeedChange={() => {}} compact />
        </Wrapper>,
      );
      const toggle = screen.getByRole("button", { name: "Show more stats" });
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(toggle);
      const hide = screen.getByRole("button", { name: "Hide more stats" });
      expect(hide.getAttribute("aria-expanded")).toBe("true");
      for (const secondary of ["TOTAL REV", "REV/mo", "OPEX/mo", "RELIABILITY", "Acme Corp"]) expect(screen.getByText(secondary)).toBeTruthy();
      fireEvent.click(hide);
      expect(screen.queryByText("TOTAL REV")).toBeNull();
    });

    it("keeps the default layout when not compact (no toggle, every stat visible)", () => {
      render(
        <Wrapper>
          <TopBar speed={1} onSpeedChange={() => {}} />
        </Wrapper>,
      );
      expect(screen.queryByRole("button", { name: /more stats/i })).toBeNull();
      for (const label of ["CASH", "TOTAL REV", "REV/mo", "OPEX/mo", "NET/mo", "RELIABILITY", "DATE"]) expect(screen.getByText(label)).toBeTruthy();
    });

    it("still drives the speed and help buttons", () => {
      const speeds: number[] = [];
      let helpOpened = 0;
      render(
        <Wrapper>
          <TopBar speed={1} onSpeedChange={(value) => speeds.push(value as number)} onOpenTutorial={() => (helpOpened += 1)} compact />
        </Wrapper>,
      );
      fireEvent.click(screen.getByTitle("2× speed"));
      fireEvent.click(screen.getByRole("button", { name: "How to Play" }));
      expect(speeds).toEqual([2]);
      expect(helpOpened).toBe(1);
    });
  });
});
