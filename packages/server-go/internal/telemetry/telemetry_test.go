package telemetry

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func noEnv(string) string { return "" }

func TestDisabledWithoutEndpoint(t *testing.T) {
	if Enabled(noEnv) {
		t.Fatal("telemetry must be disabled without an OTLP endpoint")
	}
	shutdown, err := Setup(context.Background(), noEnv, "test")
	if err != nil || shutdown(context.Background()) != nil {
		t.Fatalf("no-op setup failed: %v", err)
	}
	next := http.HandlerFunc(func(http.ResponseWriter, *http.Request) {})
	w := WrapHandler(next, noEnv)
	if _, ok := w.(http.HandlerFunc); !ok {
		t.Fatal("handler must be returned unwrapped when disabled")
	}
}

func TestRouteNameIsBounded(t *testing.T) {
	cases := map[string]string{
		"GET /leaderboard":       "GET /leaderboard",
		"GET /leaderboard/":      "GET /leaderboard",
		"HEAD /healthz":          "GET /healthz",
		"POST /leaderboard/runs": "POST /leaderboard/runs",
		"GET /random/abc123":     "GET unmatched",
		"DELETE /players":        "DELETE unmatched",
	}
	for in, want := range cases {
		var method, path string
		for i := range in {
			if in[i] == ' ' {
				method, path = in[:i], in[i+1:]
				break
			}
		}
		r := httptest.NewRequest(method, path, nil)
		if got := RouteName(r); got != want {
			t.Errorf("%s: got %q want %q", in, got, want)
		}
	}
}

type codedErr struct{ code string }

func (e codedErr) Error() string     { return "coded" }
func (e codedErr) ErrorCode() string { return e.code }

func TestOutcomeClassification(t *testing.T) {
	cases := []struct {
		err  error
		want string
	}{
		{nil, "ok"},
		{codedErr{"USERNAME_UNAVAILABLE"}, "USERNAME_UNAVAILABLE"},
		{fmt.Errorf("wrapped: %w", codedErr{"RATE_LIMITED"}), "RATE_LIMITED"},
		{codedErr{""}, "internal_error"},
		{context.Canceled, "canceled"},
		{errors.New("boom"), "internal_error"},
	}
	for _, c := range cases {
		if got := Outcome(c.err); got != c.want {
			t.Errorf("Outcome(%v) = %q, want %q", c.err, got, c.want)
		}
	}
}

func TestLogsEndpointAloneEnablesTelemetry(t *testing.T) {
	if !Enabled(func(k string) string {
		if k == "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT" {
			return "http://localhost:4318/v1/logs"
		}
		return ""
	}) {
		t.Fatal("a logs endpoint must enable telemetry")
	}
}
