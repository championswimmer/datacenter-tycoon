package leaderboard

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/championswimmer/datacenter-tycoon/server-go/internal/players"
	"github.com/championswimmer/datacenter-tycoon/server-go/jsbridge"
)

// Replay compatibility of leaderboard-ruleset-v1 across the region lot grid (#190, SAVE_VERSION 15).
//
// testdata/pre-190-chains.json holds action chains recorded with game-logic at ec971d7, the commit before #190
// (same file as packages/game-logic/src/verification/fixtures/pre-190-chains.json). Submitting them today must verify
// and score exactly as they did; only the lot grid (map.regions[].grid, datacenters[].lotId) is new state.

type pre190Chain struct {
	Name           string            `json:"name"`
	Descriptor     genesisDesc       `json:"descriptor"`
	Actions        []json.RawMessage `json:"actions"`
	Summary        jsbridge.Summary  `json:"summary"`
	FinalStateHash string            `json:"finalStateHash"`
	MidActionIndex *int              `json:"midActionIndex"`
	MidState       json.RawMessage   `json:"midState"`
}

type genesisDesc struct {
	Seed       int64  `json:"seed"`
	Difficulty string `json:"difficulty"`
	GameID     string `json:"gameId"`
	PlayerName string `json:"playerName"`
}

func loadPre190(t *testing.T) []pre190Chain {
	t.Helper()
	b, err := os.ReadFile("../../testdata/pre-190-chains.json")
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		Chains []pre190Chain `json:"chains"`
	}
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatal(err)
	}
	if len(f.Chains) == 0 {
		t.Fatal("no chains in fixture")
	}
	return f.Chains
}

// preLotStateHash hashes the canonical state without the post-#190 lot data, comparable to the pre-#190 hash.
func preLotStateHash(t *testing.T, rt *jsbridge.Runtime, state json.RawMessage) string {
	t.Helper()
	var doc map[string]any
	if err := json.Unmarshal(state, &doc); err != nil {
		t.Fatal(err)
	}
	for _, r := range doc["map"].(map[string]any)["regions"].([]any) {
		delete(r.(map[string]any), "grid")
	}
	for _, d := range doc["datacenters"].([]any) {
		delete(d.(map[string]any), "lotId")
	}
	h, err := rt.SHA256Canonical(doc)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func actionsAny(t *testing.T, raw []json.RawMessage) []any {
	t.Helper()
	out := make([]any, len(raw))
	for i, r := range raw {
		if err := json.Unmarshal(r, &out[i]); err != nil {
			t.Fatal(err)
		}
	}
	return out
}

func assertScore(t *testing.T, name string, got *VerifiedCheckpointResponse, want jsbridge.Summary) {
	t.Helper()
	if got.GameMonth != want.GameMonth || LeaderboardMetrics(want.Metrics) != got.Metrics {
		t.Fatalf("%s: score changed\n got month %d %+v\nwant month %d %+v", name, got.GameMonth, got.Metrics, want.GameMonth, want.Metrics)
	}
}

// A pre-#190 chain submitted from genesis (in two checkpoints when it exceeds the tick gap) still verifies with the
// same score and the same economic state.
func TestPre190ChainsStillVerifyFromGenesis(t *testing.T) {
	rt, _ := jsbridge.Default()
	ctx := context.Background()
	for _, chain := range loadPre190(t) {
		t.Run(chain.Name, func(t *testing.T) {
			pr := players.NewInMemoryPlayersRepository()
			lr := NewInMemoryLeaderboardRepository(nil)
			reg, err := players.RegisterPlayerUsername(ctx, pr, chain.Descriptor.PlayerName)
			if err != nil {
				t.Fatal(err)
			}
			split := len(chain.Actions)
			if chain.MidActionIndex != nil {
				split = *chain.MidActionIndex
			}
			genesis := map[string]any{"seed": chain.Descriptor.Seed, "difficulty": chain.Descriptor.Difficulty, "rulesetId": testCfg.RulesetID}
			res, err := submit(t, rt, pr, lr, map[string]any{
				"playerId": reg.PlayerID, "clientRunId": chain.Descriptor.GameID, "genesis": genesis,
				"parentHeadHash": nil, "actions": actionsAny(t, chain.Actions[:split]),
			})
			if err != nil {
				t.Fatalf("first checkpoint rejected: %v", err)
			}
			if split < len(chain.Actions) {
				res, err = submit(t, rt, pr, lr, map[string]any{
					"playerId": reg.PlayerID, "clientRunId": chain.Descriptor.GameID,
					"parentHeadHash": res.HeadHash, "actions": actionsAny(t, chain.Actions[split:]),
				})
				if err != nil {
					t.Fatalf("second checkpoint rejected: %v", err)
				}
			}
			assertScore(t, chain.Name, res, chain.Summary)

			head, err := lr.FindRunHead(ctx, reg.PlayerID, chain.Descriptor.GameID)
			if err != nil || head == nil {
				t.Fatalf("head: %v %v", head, err)
			}
			if got := preLotStateHash(t, rt, head.AuthoritativeState); got != chain.FinalStateHash {
				t.Fatalf("final state differs from the pre-#190 replay: %s != %s", got, chain.FinalStateHash)
			}
		})
	}
}

// A run that was in flight when #190 shipped has an old-shape authoritative state (no grids, no lot ids) stored. The
// next checkpoint must continue from it to the same score.
func TestPre190StoredHeadStillContinues(t *testing.T) {
	rt, _ := jsbridge.Default()
	ctx := context.Background()
	for _, chain := range loadPre190(t) {
		if chain.MidActionIndex == nil {
			continue
		}
		t.Run(chain.Name, func(t *testing.T) {
			pr := players.NewInMemoryPlayersRepository()
			lr := NewInMemoryLeaderboardRepository(nil)
			reg, err := players.RegisterPlayerUsername(ctx, pr, chain.Descriptor.PlayerName)
			if err != nil {
				t.Fatal(err)
			}
			descriptor, _ := json.Marshal(chain.Descriptor)
			midHash := strings.Repeat("a", 64) // any 64-hex digest: the stored head only needs a parent hash
			if _, err := lr.CommitVerifiedRun(ctx, CommitVerifiedRunInput{
				Run: CreateLeaderboardRunRecord(CreateLeaderboardRunInput{
					RunID: "placeholder", PlayerID: reg.PlayerID, ClientRunID: chain.Descriptor.GameID,
					VerificationStatus: VerificationVerified, GameMonth: 7,
				}),
				Head: VerifiedLeaderboardRunHeadRecord{
					PlayerID: reg.PlayerID, ClientRunID: chain.Descriptor.GameID,
					ProtocolVersion: testCfg.ProtocolVersion, RulesetID: testCfg.RulesetID,
					GenesisDescriptor: descriptor, RootHash: "pre190-root", HeadHash: midHash,
					StateHash: "pre190-state", LastRequestHash: "pre190-request",
					AuthoritativeState: chain.MidState, GameMonth: 7,
				},
			}); err != nil {
				t.Fatal(err)
			}

			res, err := submit(t, rt, pr, lr, map[string]any{
				"playerId": reg.PlayerID, "clientRunId": chain.Descriptor.GameID,
				"parentHeadHash": midHash, "actions": actionsAny(t, chain.Actions[*chain.MidActionIndex:]),
			})
			if err != nil {
				t.Fatalf("continuation from the stored pre-#190 state rejected: %v", err)
			}
			assertScore(t, chain.Name, res, chain.Summary)
			head, err := lr.FindRunHead(ctx, reg.PlayerID, chain.Descriptor.GameID)
			if err != nil || head == nil {
				t.Fatalf("head: %v %v", head, err)
			}
			if got := preLotStateHash(t, rt, head.AuthoritativeState); got != chain.FinalStateHash {
				t.Fatalf("final state differs from the pre-#190 replay: %s != %s", got, chain.FinalStateHash)
			}
		})
	}
}
