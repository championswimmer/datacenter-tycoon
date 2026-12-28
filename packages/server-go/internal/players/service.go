package players

import (
	"context"
	"errors"

	"github.com/championswimmer/datacenter-tycoon/server-go/internal/telemetry"
	"go.opentelemetry.io/otel/attribute"
)

// StatusError is an error with a known response (status, code, message) produced by the
// service layers. The HTTP layer should map it to {error:{code,message}} responses.
type StatusError struct {
	Status  int
	Code    string
	Message string
}

func (e *StatusError) Error() string { return e.Message }

// ErrorCode lets telemetry classify the error as an expected domain outcome.
func (e *StatusError) ErrorCode() string { return e.Code }

// NewStatusError builds a StatusError.
func NewStatusError(status int, code, message string) *StatusError {
	return &StatusError{Status: status, Code: code, Message: message}
}

// AvailabilityResult is the body of GET /players/availability.
type AvailabilityResult struct {
	Username  string `json:"username"`
	Available bool   `json:"available"`
}

// RegisteredResult is the body of POST /players.
type RegisteredResult struct {
	PlayerID string `json:"playerId"`
	Username string `json:"username"`
}

// parseUsernameTraced runs ParseUsernameRegistration inside a "player.username.validate" span.
func parseUsernameTraced(ctx context.Context, raw string) (UsernameRegistration, error) {
	_, span := telemetry.StartSpan(ctx, "player.username.validate",
		attribute.Int("dctycoon.player.username_length", UTF16Len(raw)))
	parsed, err := ParseUsernameRegistration(raw)
	span.End(err)
	return parsed, err
}

// CheckUsernameAvailability reports whether a normalized username is free.
func CheckUsernameAvailability(ctx context.Context, repo PlayersRepository, rawUsername string) (*AvailabilityResult, error) {
	parsed, err := parseUsernameTraced(ctx, rawUsername)
	if err != nil {
		return nil, normalizePlayerError(err)
	}
	existing, err := repo.FindByNormalizedUsername(ctx, parsed.NormalizedUsername)
	if err != nil {
		return nil, normalizePlayerError(err)
	}
	telemetry.Annotate(ctx, attribute.Bool("dctycoon.player.username_available", existing == nil))
	return &AvailabilityResult{Username: parsed.Username, Available: existing == nil}, nil
}

// RegisterPlayerUsername claims a username and returns the new player.
func RegisterPlayerUsername(ctx context.Context, repo PlayersRepository, rawUsername string) (*RegisteredResult, error) {
	parsed, err := parseUsernameTraced(ctx, rawUsername)
	if err != nil {
		return nil, normalizePlayerError(err)
	}
	createCtx, createSpan := telemetry.StartSpan(ctx, "player.create")
	p, err := repo.CreatePlayer(createCtx, RegisterPlayerInput{Username: parsed.Username})
	if err != nil {
		createSpan.End(err)
		return nil, normalizePlayerError(err)
	}
	createSpan.SetAttributes(attribute.String("dctycoon.player.id", p.PlayerID))
	createSpan.End(nil)
	telemetry.Annotate(ctx, attribute.String("dctycoon.player.id", p.PlayerID))
	return &RegisteredResult{PlayerID: p.PlayerID, Username: p.Username}, nil
}

func normalizePlayerError(err error) error {
	var unavailable *UsernameUnavailableError
	if errors.As(err, &unavailable) {
		return NewStatusError(409, "USERNAME_UNAVAILABLE", unavailable.Message)
	}
	var invalid *UsernameValidationError
	if errors.As(err, &invalid) {
		return NewStatusError(400, invalid.Code, invalid.Message)
	}
	return err
}
