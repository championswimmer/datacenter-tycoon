package leaderboard

import (
	"context"
	"encoding/json"
	"net/url"
	"testing"

	"github.com/championswimmer/datacenter-tycoon/server-go/internal/players"
	"github.com/championswimmer/datacenter-tycoon/server-go/jsbridge"
)

// A run recorded under an earlier ruleset stays stored but is closed: it cannot be continued, and only the "all"
// board still lists it.
func TestEarlierRulesetRunIsClosedAndUnranked(t *testing.T) {
	g := loadFlow(t)
	rt, _ := jsbridge.Default()
	ctx := context.Background()
	pr := players.NewInMemoryPlayersRepository()
	lr := NewInMemoryLeaderboardRepository(nil)
	reg, err := players.RegisterPlayerUsername(ctx, pr, g.Username)
	if err != nil {
		t.Fatal(err)
	}

	oldCfg := testCfg
	oldCfg.RulesetID = "leaderboard-ruleset-v1"
	submitAs := func(cfg VerificationConfig, body string) (*VerifiedCheckpointResponse, error) {
		return SubmitLeaderboardRun(ctx, rt, pr, lr, decode(t, body), cfg)
	}
	first, err := submitAs(oldCfg, `{"playerId":"`+reg.PlayerID+`","clientRunId":"old","genesis":{"seed":42,"difficulty":"easy","rulesetId":"leaderboard-ruleset-v1"},"parentHeadHash":null,"actions":[]}`)
	if err != nil {
		t.Fatal(err)
	}
	second, err := submit(t, rt, pr, lr, map[string]any{"playerId": reg.PlayerID, "clientRunId": "old2", "genesis": map[string]any{"seed": 42, "difficulty": "easy", "rulesetId": testCfg.RulesetID}, "parentHeadHash": nil, "actions": []any{}})
	if err != nil || second.RootHash == first.RootHash {
		t.Fatalf("a v2 run must hash differently from a v1 run: %+v %v", second, err)
	}

	// Earn revenue on the old run (still accepted while the server runs the old ruleset).
	earn, err := json.Marshal(map[string]any{"playerId": reg.PlayerID, "clientRunId": "old", "parentHeadHash": first.HeadHash, "actions": g.Actions})
	if err != nil {
		t.Fatal(err)
	}
	earned, err := submitAs(oldCfg, string(earn))
	if err != nil {
		t.Fatal(err)
	}

	for visibility, want := range map[string]int{"verified": 0, "all": 1} {
		board, err := QueryLeaderboardEntries(ctx, pr, lr, testCfg.RulesetID, url.Values{"visibility": {visibility}})
		if err != nil || len(board.Entries) != want {
			t.Fatalf("%s board: got %+v %v, want %d entries", visibility, board, err, want)
		}
	}

	_, err = submit(t, rt, pr, lr, map[string]any{"playerId": reg.PlayerID, "clientRunId": "old", "parentHeadHash": earned.HeadHash, "actions": []any{map[string]any{"type": "Tick"}}})
	if se := status(t, err); se.Status != 409 || se.Code != CodeRunRulesetUnsupported {
		t.Fatalf("%+v", se)
	}
}

func TestUpgradeRegionActionIsVerified(t *testing.T) {
	rt, _ := jsbridge.Default()
	ctx := context.Background()
	pr := players.NewInMemoryPlayersRepository()
	lr := NewInMemoryLeaderboardRepository(nil)
	reg, err := players.RegisterPlayerUsername(ctx, pr, "grid-builder")
	if err != nil {
		t.Fatal(err)
	}
	genesis := map[string]any{"seed": 42, "difficulty": "easy", "rulesetId": testCfg.RulesetID}
	upgrade := func(level int) map[string]any {
		return map[string]any{"type": "UpgradeRegion", "regionId": "us_east", "trackId": "gridCapacity", "targetLevel": level}
	}

	first, err := submit(t, rt, pr, lr, map[string]any{"playerId": reg.PlayerID, "clientRunId": "r", "genesis": genesis, "parentHeadHash": nil, "actions": []any{upgrade(1)}})
	if err != nil {
		t.Fatal(err)
	}
	// Skipping a level is refused by game-logic, not by the Go validator.
	_, err = submit(t, rt, pr, lr, map[string]any{"playerId": reg.PlayerID, "clientRunId": "r", "parentHeadHash": first.HeadHash, "actions": []any{upgrade(3)}})
	if se := status(t, err); se.Code != "RUN_REPLAY_REJECTED" {
		t.Fatalf("%+v", se)
	}
}
