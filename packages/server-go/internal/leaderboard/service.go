package leaderboard

import (
	"context"
	"errors"
	"net/url"
	"time"

	"github.com/championswimmer/datacenter-tycoon/server-go/internal/players"
	"github.com/championswimmer/datacenter-tycoon/server-go/internal/telemetry"
	"go.opentelemetry.io/otel/attribute"
)

// StatusError is the (status, code, message) error the HTTP layer renders; shared with players.
type StatusError = players.StatusError

// QueryResult is the result of QueryLeaderboardEntries.
type QueryResult struct {
	Query   LeaderboardQuery
	Entries []LeaderboardEntry
}

// QueryLeaderboardEntries returns the ranked entries for a query.
func QueryLeaderboardEntries(ctx context.Context, pr players.PlayersRepository, lr LeaderboardRepository, rulesetID string, params url.Values) (*QueryResult, error) {
	_, parseSpan := telemetry.StartSpan(ctx, "leaderboard.query.parse")
	query, err := ParseLeaderboardQuery(params)
	parseSpan.SetAttributes(
		attribute.String("dctycoon.leaderboard.metric", query.Metric),
		attribute.String("dctycoon.leaderboard.visibility", query.Visibility),
		attribute.Int("dctycoon.leaderboard.limit", query.Limit))
	parseSpan.End(err)
	if err != nil {
		return nil, NormalizeLeaderboardError(err)
	}
	telemetry.Annotate(ctx,
		attribute.String("dctycoon.leaderboard.metric", query.Metric),
		attribute.String("dctycoon.leaderboard.visibility", query.Visibility),
		attribute.Int("dctycoon.leaderboard.limit", query.Limit))
	query.RulesetID = rulesetID
	entries, err := QueryLeaderboard(ctx, pr, lr, query)
	if err != nil {
		return nil, NormalizeLeaderboardError(err)
	}
	telemetry.Annotate(ctx, attribute.Int("dctycoon.leaderboard.entries", len(entries)))
	return &QueryResult{Query: query, Entries: entries}, nil
}

// SubmitLeaderboardRun validates, verifies and commits a checkpoint. payload is a DecodeJSON result.
// Returned errors that are domain errors are *StatusError; anything else is an internal error (500).
func SubmitLeaderboardRun(
	ctx context.Context, engine Engine, pr players.PlayersRepository, lr LeaderboardRepository,
	payload any, cfg VerificationConfig,
) (*VerifiedCheckpointResponse, error) {
	_, parseSpan := telemetry.StartSpan(ctx, "leaderboard.submission.parse")
	submission, err := ParseVerifiedRunCheckpointSubmission(payload)
	if err != nil {
		parseSpan.End(err)
		return nil, NormalizeLeaderboardError(err)
	}
	submissionAttrs := []attribute.KeyValue{
		attribute.String("dctycoon.player.id", submission.PlayerID),
		attribute.String("dctycoon.run.client_run_id", submission.ClientRunID),
		attribute.Int("dctycoon.run.actions", len(submission.Actions)),
		attribute.Bool("dctycoon.run.has_genesis", submission.Genesis != nil),
		attribute.Bool("dctycoon.run.has_parent", submission.ParentHeadHash != nil),
	}
	parseSpan.SetAttributes(submissionAttrs...)
	parseSpan.End(nil)
	telemetry.Annotate(ctx, submissionAttrs...)

	player, err := pr.FindByPlayerID(ctx, submission.PlayerID)
	if err != nil {
		return nil, NormalizeLeaderboardError(err)
	}
	if player == nil {
		return nil, NormalizeLeaderboardError(NewPlayerNotFoundError("Unknown player id: " + submission.PlayerID))
	}
	result, err := SubmitVerifiedCheckpoint(ctx, engine, lr, player, submission, cfg)
	if err != nil {
		return nil, NormalizeLeaderboardError(err)
	}
	if err := pr.TouchPlayer(ctx, submission.PlayerID, time.Time{}); err != nil {
		return nil, NormalizeLeaderboardError(err)
	}
	return result, nil
}

// NormalizeLeaderboardError maps typed domain errors to *StatusError like normalizeLeaderboardError.
func NormalizeLeaderboardError(err error) error {
	var (
		validation  *ValidationError
		query       *QueryValidationError
		notFound    *PlayerNotFoundError
		unknownHead *UnknownRunHeadError
		stale       *StaleRunHeadError
		ruleset     *RulesetUnsupportedError
		tickGap     *TickGapExceededError
		replay      *ReplayRejectedError
	)
	switch {
	case errors.As(err, &validation):
		return players.NewStatusError(400, validation.Code, validation.Message)
	case errors.As(err, &query):
		return players.NewStatusError(400, query.Code, query.Message)
	case errors.As(err, &notFound):
		return players.NewStatusError(404, notFound.Code, notFound.Message)
	case errors.As(err, &unknownHead):
		return players.NewStatusError(404, unknownHead.Code, unknownHead.Message)
	case errors.As(err, &stale):
		return players.NewStatusError(409, stale.Code, stale.Message)
	case errors.As(err, &ruleset):
		return players.NewStatusError(409, ruleset.Code, ruleset.Message)
	case errors.As(err, &tickGap):
		return players.NewStatusError(409, tickGap.Code, tickGap.Message)
	case errors.As(err, &replay):
		return players.NewStatusError(409, replay.Code, replay.Message)
	}
	return err
}
