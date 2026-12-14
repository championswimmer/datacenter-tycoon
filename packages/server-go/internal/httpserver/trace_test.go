package httpserver

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/championswimmer/datacenter-tycoon/server-go/internal/db/dbtest"
	"github.com/championswimmer/datacenter-tycoon/server-go/internal/leaderboard"
	lbpg "github.com/championswimmer/datacenter-tycoon/server-go/internal/leaderboard/pgrepo"
	"github.com/championswimmer/datacenter-tycoon/server-go/internal/players"
	playerspg "github.com/championswimmer/datacenter-tycoon/server-go/internal/players/pgrepo"
	"github.com/championswimmer/datacenter-tycoon/server-go/internal/ratelimit"
	"go.opentelemetry.io/otel"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace"
)

// traceEnv records every span the handler emits. Each request runs under a synthetic root span
// standing in for the otelhttp server span.
type traceEnv struct {
	rec *tracetest.SpanRecorder
	h   http.Handler
}

func newTraceEnv(t *testing.T, ps players.PlayersRepository, lr leaderboard.LeaderboardRepository) *traceEnv {
	t.Helper()
	rec := tracetest.NewSpanRecorder()
	tp := sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(rec))
	prev := otel.GetTracerProvider()
	otel.SetTracerProvider(tp)
	t.Cleanup(func() { otel.SetTracerProvider(prev) })

	inner := lbEnv{players: ps, leaderboard: lr, limiter: ratelimit.NewInMemoryFixedWindow()}.app(t)
	root := tp.Tracer("test")
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, span := root.Start(r.Context(), "root "+r.Method+" "+r.URL.Path)
		defer span.End()
		inner.ServeHTTP(w, r.WithContext(ctx))
	})
	return &traceEnv{rec: rec, h: h}
}

// request performs one request and returns the spans it produced, keyed by name.
func (e *traceEnv) request(t *testing.T, method, path, body string) (int, map[string][]sdktrace.ReadOnlySpan) {
	t.Helper()
	before := len(e.rec.Ended())
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("content-type", "application/json")
	w := httptest.NewRecorder()
	e.h.ServeHTTP(w, req)
	out := map[string][]sdktrace.ReadOnlySpan{}
	for _, s := range e.rec.Ended()[before:] {
		out[s.Name()] = append(out[s.Name()], s)
	}
	return w.Code, out
}

func requireSpans(t *testing.T, spans map[string][]sdktrace.ReadOnlySpan, names ...string) {
	t.Helper()
	for _, n := range names {
		if len(spans[n]) == 0 {
			got := make([]string, 0, len(spans))
			for k := range spans {
				got = append(got, k)
			}
			t.Errorf("missing span %q; got %v", n, got)
		}
	}
}

func requireParent(t *testing.T, spans map[string][]sdktrace.ReadOnlySpan, child, parent string) {
	t.Helper()
	if len(spans[child]) == 0 || len(spans[parent]) == 0 {
		t.Errorf("cannot check %q under %q: span missing", child, parent)
		return
	}
	var want trace.SpanID = spans[parent][0].SpanContext().SpanID()
	if got := spans[child][0].Parent().SpanID(); got != want {
		t.Errorf("span %q is not a child of %q", child, parent)
	}
}

func runTraceScenario(t *testing.T, pg bool) {
	var ps players.PlayersRepository = players.NewInMemoryPlayersRepository()
	var lr leaderboard.LeaderboardRepository = leaderboard.NewInMemoryLeaderboardRepository(nil)
	if pg {
		pool := dbtest.NewMigratedPool(t)
		ps, lr = playerspg.New(pool), lbpg.New(pool)
	}
	e := newTraceEnv(t, ps, lr)

	// --- sign-up
	code, spans := e.request(t, http.MethodPost, "/players", `{"username":"Trace Co"}`)
	if code != 201 {
		t.Fatalf("register status %d", code)
	}
	requireSpans(t, spans, "rate_limit.check", "http.request.read_body", "http.request.decode_json",
		"player.register", "player.username.validate", "player.create", "http.response.write")
	if n := len(spans["rate_limit.check"]); n != 2 {
		t.Errorf("want global + registration rate-limit spans, got %d", n)
	}
	requireParent(t, spans, "player.username.validate", "player.register")
	requireParent(t, spans, "player.create", "player.register")
	if pg {
		requireSpans(t, spans, "player.record.build", "db.pool.acquire", "INSERT players")
		requireParent(t, spans, "INSERT players", "player.create")
		requireParent(t, spans, "player.record.build", "player.create")
	}

	// the player id is recorded on the operation span
	var playerID string
	for _, kv := range spans["player.register"][0].Attributes() {
		if kv.Key == "dctycoon.player.id" {
			playerID = kv.Value.AsString()
		}
	}
	if playerID == "" {
		t.Fatal("player.register span is missing dctycoon.player.id")
	}

	// --- duplicate sign-up is an expected outcome, not a span error
	code, spans = e.request(t, http.MethodPost, "/players", `{"username":"trace co"}`)
	if code != 409 {
		t.Fatalf("duplicate status %d", code)
	}
	if s := spans["player.create"][0]; s.Status().Code != 0 {
		t.Errorf("409 must not mark player.create as failed, got %v", s.Status())
	}

	// --- availability
	_, spans = e.request(t, http.MethodGet, "/players/availability?username=Someone", "")
	requireSpans(t, spans, "player.check_availability", "player.username.validate")

	// --- verified run submission
	code, spans = e.request(t, http.MethodPost, "/leaderboard/runs", genesisPayload(playerID, "trace-run-1"))
	if code != 201 {
		t.Fatalf("submit status %d", code)
	}
	requireSpans(t, spans, "leaderboard.submit_run", "leaderboard.submission.parse", "game_logic.hash_request",
		"game_logic.genesis", "game_logic.hash_root", "leaderboard.state.decode_tick", "game_logic.replay",
		"game_logic.hash_state", "game_logic.hash_head", "leaderboard.commit_run")
	requireParent(t, spans, "game_logic.replay", "leaderboard.submit_run")
	requireParent(t, spans, "leaderboard.commit_run", "leaderboard.submit_run")
	if pg {
		requireSpans(t, spans, "SELECT players", "UPDATE players", "SELECT verified_leaderboard_run_heads",
			"db.transaction leaderboard.commit_run", "SELECT FOR UPDATE verified_leaderboard_run_heads",
			"INSERT leaderboard_runs", "INSERT verified_leaderboard_run_heads")
		requireParent(t, spans, "db.transaction leaderboard.commit_run", "leaderboard.commit_run")
		requireParent(t, spans, "INSERT leaderboard_runs", "db.transaction leaderboard.commit_run")
	}

	// --- idempotent resubmission reuses the stored head
	_, spans = e.request(t, http.MethodPost, "/leaderboard/runs", genesisPayload(playerID, "trace-run-1"))
	requireSpans(t, spans, "game_logic.summarize")

	// --- leaderboard read (a run with revenue so the per-run player lookup happens)
	seed(t, lr, seedRun{playerID: playerID, clientRunID: "trace-run-2", money: 5, cumulativeRevenue: 10,
		totalServers: 1, compute: 1, gameMonth: 1, submittedAt: time.Now()})
	_, spans = e.request(t, http.MethodGet, "/leaderboard?metric=money&visibility=all&limit=5", "")
	requireSpans(t, spans, "leaderboard.query", "leaderboard.query.parse", "leaderboard.list_runs",
		"leaderboard.resolve_players", "http.response.write")
	requireParent(t, spans, "leaderboard.list_runs", "leaderboard.query")
	if pg {
		requireSpans(t, spans, "SELECT leaderboard_runs", "SELECT players")
		requireParent(t, spans, "SELECT players", "leaderboard.resolve_players")
	}
}

func TestTraceBreakdownInMemory(t *testing.T) { runTraceScenario(t, false) }

func TestTraceBreakdownPostgres(t *testing.T) {
	dbtest.AdminURL(t) // skips without TEST_DATABASE_URL
	runTraceScenario(t, true)
}
