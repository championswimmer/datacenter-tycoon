package leaderboard

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"go.opentelemetry.io/otel/attribute"

	"github.com/championswimmer/datacenter-tycoon/server-go/internal/players"
	"github.com/championswimmer/datacenter-tycoon/server-go/internal/telemetry"
	"github.com/championswimmer/datacenter-tycoon/server-go/jsbridge"
)

// VerificationConfig holds the leaderboard verification settings.
type VerificationConfig struct {
	ProtocolVersion string
	RulesetID       string
	MaxActionCount  int
	MaxTickDelta    int
}

// Engine is the game-logic runtime used for hashing/replay; *jsbridge.Runtime implements it.
type Engine interface {
	SHA256Canonical(value any) (string, error)
	Genesis(descriptor any) (json.RawMessage, error)
	Replay(state, actions any) (*jsbridge.ReplayResult, error)
	Summarize(state any) (jsbridge.Summary, error)
}

var _ Engine = (*jsbridge.Runtime)(nil)

// VerifiedCheckpointResponse is the body of a successful submission (key order is part of the API).
type VerifiedCheckpointResponse struct {
	Created   bool               `json:"created"`
	RootHash  string             `json:"rootHash"`
	HeadHash  string             `json:"headHash"`
	GameMonth int                `json:"gameMonth"`
	Metrics   LeaderboardMetrics `json:"metrics"`
}

// engineCall runs one game-logic (goja) call inside a "game_logic.<name>" span.
func engineCall[T any](ctx context.Context, name string, fn func() (T, error), attrs ...attribute.KeyValue) (T, error) {
	return telemetry.Trace(ctx, "game_logic."+name, func(context.Context) (T, error) { return fn() }, attrs...)
}

func strPtrEq(a, b *string) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

// SubmitVerifiedCheckpoint replays a checkpoint and commits the new verified head.
func SubmitVerifiedCheckpoint(
	ctx context.Context, engine Engine, repo LeaderboardRepository,
	player *players.RegisteredPlayer, submission *VerifiedRunCheckpointSubmission, cfg VerificationConfig,
) (*VerifiedCheckpointResponse, error) {
	if len(submission.Actions) > cfg.MaxActionCount {
		return nil, NewValidationError(fmt.Sprintf("actions may contain at most %d entries.", cfg.MaxActionCount))
	}

	existing, err := repo.FindRunHead(ctx, submission.PlayerID, submission.ClientRunID)
	if err != nil {
		return nil, err
	}
	telemetry.Annotate(ctx, attribute.Bool("dctycoon.run.is_new", existing == nil))
	// A run stays on the ruleset it started on: one from an earlier ruleset can no longer be continued.
	if existing != nil && existing.RulesetID != cfg.RulesetID {
		return nil, NewRulesetUnsupportedError(fmt.Sprintf("Unsupported verified-run ruleset: %s.", existing.RulesetID))
	}
	requestHash, err := engineCall(ctx, "hash_request", func() (string, error) {
		return engine.SHA256Canonical(map[string]any{
			"parentHeadHash": submission.ParentHeadHash,
			"actions":        submission.Actions,
		})
	}, attribute.Int("dctycoon.run.actions", len(submission.Actions)))
	if err != nil {
		return nil, err
	}

	if existing != nil {
		if strPtrEq(existing.PreviousHeadHash, submission.ParentHeadHash) && existing.LastRequestHash == requestHash {
			telemetry.Annotate(ctx, attribute.Bool("dctycoon.run.idempotent_replay", true))
			return responseFromHead(ctx, engine, existing)
		}
		if submission.Genesis != nil {
			return nil, NewValidationError("genesis must be omitted after the server has accepted a verified run head.")
		}
		if submission.ParentHeadHash == nil || *submission.ParentHeadHash != existing.HeadHash {
			return nil, NewStaleRunHeadError(fmt.Sprintf("Run %s expected parent %s, received %s.",
				submission.ClientRunID, existing.HeadHash, jsString(submission.ParentHeadHash)))
		}
		return commitReplay(ctx, engine, repo, player, submission, cfg, existing, requestHash)
	}

	if submission.Genesis == nil {
		return nil, NewUnknownRunHeadError(fmt.Sprintf(
			"Run %s has no accepted verified head yet; genesis is required.", submission.ClientRunID))
	}
	if submission.ParentHeadHash != nil {
		return nil, NewUnknownRunHeadError(fmt.Sprintf(
			"Run %s cannot continue from unknown parent %s.", submission.ClientRunID, *submission.ParentHeadHash))
	}
	if submission.Genesis.RulesetID != cfg.RulesetID {
		return nil, NewRulesetUnsupportedError(fmt.Sprintf("Unsupported verified-run ruleset: %s.", submission.Genesis.RulesetID))
	}
	return commitReplay(ctx, engine, repo, player, submission, cfg, nil, requestHash)
}

func responseFromHead(ctx context.Context, engine Engine, head *VerifiedLeaderboardRunHeadRecord) (*VerifiedCheckpointResponse, error) {
	summary, err := engineCall(ctx, "summarize", func() (jsbridge.Summary, error) {
		return engine.Summarize(head.AuthoritativeState)
	}, attribute.Int("dctycoon.run.state_bytes", len(head.AuthoritativeState)))
	if err != nil {
		return nil, err
	}
	return &VerifiedCheckpointResponse{
		Created: false, RootHash: head.RootHash, HeadHash: head.HeadHash,
		GameMonth: summary.GameMonth, Metrics: LeaderboardMetrics(summary.Metrics),
	}, nil
}

func commitReplay(
	ctx context.Context, engine Engine, repo LeaderboardRepository, player *players.RegisteredPlayer,
	submission *VerifiedRunCheckpointSubmission, cfg VerificationConfig,
	existing *VerifiedLeaderboardRunHeadRecord, requestHash string,
) (*VerifiedCheckpointResponse, error) {
	var genesisDescriptor json.RawMessage
	var initialState json.RawMessage
	if existing != nil {
		genesisDescriptor, initialState = existing.GenesisDescriptor, existing.AuthoritativeState
	} else {
		d, err := json.Marshal(struct {
			Seed       int64  `json:"seed"`
			Difficulty string `json:"difficulty"`
			GameID     string `json:"gameId"`
			PlayerName string `json:"playerName"`
		}{submission.Genesis.Seed, submission.Genesis.Difficulty, submission.ClientRunID, player.Username})
		if err != nil {
			return nil, err
		}
		genesisDescriptor = d
		if initialState, err = engineCall(ctx, "genesis", func() (json.RawMessage, error) {
			return engine.Genesis(genesisDescriptor)
		}, attribute.Int64("dctycoon.run.genesis_seed", submission.Genesis.Seed),
			attribute.String("dctycoon.run.genesis_difficulty", submission.Genesis.Difficulty)); err != nil {
			return nil, err
		}
	}
	_, probeSpan := telemetry.StartSpan(ctx, "leaderboard.state.decode_tick",
		attribute.Int("dctycoon.run.state_bytes", len(initialState)))
	var tickProbe struct {
		Tick int `json:"tick"`
	}
	if err := json.Unmarshal(initialState, &tickProbe); err != nil {
		probeSpan.End(err)
		return nil, fmt.Errorf("decode state tick: %w", err)
	}
	probeSpan.End(nil)
	previousTick := tickProbe.Tick

	var rootHash string
	if existing != nil {
		rootHash = existing.RootHash
	} else {
		h, err := engineCall(ctx, "hash_root", func() (string, error) {
			return engine.SHA256Canonical(map[string]any{
				"protocolVersion":   cfg.ProtocolVersion,
				"rulesetId":         cfg.RulesetID,
				"genesisDescriptor": genesisDescriptor,
				"genesisState":      initialState,
			})
		}, attribute.Int("dctycoon.run.state_bytes", len(initialState)))
		if err != nil {
			return nil, err
		}
		rootHash = h
	}

	_, replaySpan := telemetry.StartSpan(ctx, "game_logic.replay",
		attribute.Int("dctycoon.run.actions", len(submission.Actions)),
		attribute.Int("dctycoon.run.state_bytes_in", len(initialState)),
		attribute.Int("dctycoon.run.previous_tick", previousTick))
	replayed, err := engine.Replay(initialState, submission.Actions)
	if err == nil {
		replaySpan.SetAttributes(
			attribute.Int("dctycoon.run.state_bytes_out", len(replayed.State)),
			attribute.Int("dctycoon.run.game_month", replayed.Summary.GameMonth),
			attribute.Int("dctycoon.run.tick_delta", replayed.Summary.GameMonth-previousTick))
	}
	replaySpan.End(err)
	if err != nil {
		var rejected *jsbridge.ReplayRejectedError
		if errors.As(err, &rejected) {
			return nil, NewReplayRejectedError(rejected.Message)
		}
		return nil, err
	}

	tickDelta := replayed.Summary.GameMonth - previousTick
	if tickDelta > cfg.MaxTickDelta {
		return nil, NewTickGapExceededError(fmt.Sprintf(
			"Verified replay advanced %d completed month(s), exceeding the limit of %d.", tickDelta, cfg.MaxTickDelta))
	}

	stateHash, err := engineCall(ctx, "hash_state", func() (string, error) {
		return engine.SHA256Canonical(replayed.State)
	}, attribute.Int("dctycoon.run.state_bytes", len(replayed.State)))
	if err != nil {
		return nil, err
	}
	headHash, err := engineCall(ctx, "hash_head", func() (string, error) {
		return engine.SHA256Canonical(map[string]any{
			"rootHash":       rootHash,
			"parentHeadHash": submission.ParentHeadHash,
			"requestHash":    requestHash,
			"stateHash":      stateHash,
		})
	})
	if err != nil {
		return nil, err
	}

	metrics := LeaderboardMetrics(replayed.Summary.Metrics)
	commitCtx, commitSpan := telemetry.StartSpan(ctx, "leaderboard.commit_run",
		attribute.Int("dctycoon.run.game_month", replayed.Summary.GameMonth),
		attribute.Int("dctycoon.run.state_bytes", len(replayed.State)))
	committed, err := repo.CommitVerifiedRun(commitCtx, CommitVerifiedRunInput{
		ExpectedParentHeadHash: submission.ParentHeadHash,
		Run: CreateLeaderboardRunRecord(CreateLeaderboardRunInput{
			RunID: "placeholder", PlayerID: submission.PlayerID, ClientRunID: submission.ClientRunID,
			VerificationStatus: VerificationVerified, Metrics: metrics, GameMonth: replayed.Summary.GameMonth,
			UpdatedAt: time.Now(),
		}),
		Head: VerifiedLeaderboardRunHeadRecord{
			PlayerID: submission.PlayerID, ClientRunID: submission.ClientRunID,
			ProtocolVersion: cfg.ProtocolVersion, RulesetID: cfg.RulesetID,
			GenesisDescriptor: genesisDescriptor, RootHash: rootHash, HeadHash: headHash, StateHash: stateHash,
			PreviousHeadHash: submission.ParentHeadHash, LastRequestHash: requestHash,
			AuthoritativeState: replayed.State, GameMonth: replayed.Summary.GameMonth,
		},
	})
	commitSpan.End(err)
	if err != nil {
		var stale *StaleRunHeadError
		if errors.As(err, &stale) {
			telemetry.Annotate(ctx, attribute.Bool("dctycoon.run.stale_head_recovery", true))
			current, ferr := repo.FindRunHead(ctx, submission.PlayerID, submission.ClientRunID)
			if ferr != nil {
				return nil, ferr
			}
			if current != nil && strPtrEq(current.PreviousHeadHash, submission.ParentHeadHash) && current.LastRequestHash == requestHash {
				return responseFromHead(ctx, engine, current)
			}
		}
		return nil, err
	}
	telemetry.Annotate(ctx, attribute.Bool("dctycoon.run.created", committed.Created))

	return &VerifiedCheckpointResponse{
		Created: committed.Created, RootHash: committed.Head.RootHash, HeadHash: committed.Head.HeadHash,
		GameMonth: committed.Run.GameMonth, Metrics: committed.Run.Metrics,
	}, nil
}
