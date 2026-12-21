package telemetry

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"

	"go.opentelemetry.io/otel"
	logglobal "go.opentelemetry.io/otel/log/global"
	"go.opentelemetry.io/otel/trace"
)

func envOf(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func resourceAttrs(t *testing.T, env map[string]string, version string) map[string]string {
	t.Helper()
	res, err := NewResource(context.Background(), envOf(env), version)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, kv := range res.Attributes() {
		out[string(kv.Key)] = kv.Value.Emit()
	}
	return out
}

func TestResourceMapsRailwayVariables(t *testing.T) {
	got := resourceAttrs(t, map[string]string{
		"RAILWAY_ENVIRONMENT_NAME": "production",
		"RAILWAY_SERVICE_NAME":     "dctycoon-api-v2",
		"RAILWAY_GIT_COMMIT_SHA":   "7d91b47aa0",
	}, "1.2.3")
	want := map[string]string{
		"service.name":                "dctycoon-api",
		"service.version":             "1.2.3",
		"deployment.environment.name": "production",
		"railway.service.name":        "dctycoon-api-v2",
		"vcs.ref.head.revision":       "7d91b47aa0",
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s = %q, want %q", k, got[k], v)
		}
	}
}

func TestResourceOmitsUnsetRailwayVariables(t *testing.T) {
	got := resourceAttrs(t, nil, "")
	for _, k := range []string{"deployment.environment.name", "railway.service.name", "vcs.ref.head.revision", "service.version"} {
		if _, ok := got[k]; ok {
			t.Errorf("%s must be absent when its source is unset", k)
		}
	}
	if got["service.name"] != DefaultServiceName {
		t.Errorf("service.name = %q, want default %q", got["service.name"], DefaultServiceName)
	}
}

func TestResourceEnvOverridesDefaults(t *testing.T) {
	t.Setenv("OTEL_SERVICE_NAME", "custom-api")
	t.Setenv("OTEL_RESOURCE_ATTRIBUTES", "deployment.environment.name=staging,service.version=9.9.9")
	got := resourceAttrs(t, map[string]string{"RAILWAY_ENVIRONMENT_NAME": "production"}, "1.2.3")
	if got["service.name"] != "custom-api" {
		t.Errorf("service.name = %q", got["service.name"])
	}
	if got["deployment.environment.name"] != "staging" {
		t.Errorf("OTEL_RESOURCE_ATTRIBUTES must win over Railway: got %q", got["deployment.environment.name"])
	}
	if got["service.version"] != "9.9.9" {
		t.Errorf("service.version = %q", got["service.version"])
	}
}

func TestResourceServiceNameFromResourceAttributes(t *testing.T) {
	t.Setenv("OTEL_RESOURCE_ATTRIBUTES", "service.name=from-attrs")
	if got := resourceAttrs(t, nil, "v")["service.name"]; got != "from-attrs" {
		t.Errorf("service.name = %q", got)
	}
}

// TestSetupExportsAllThreeSignals points the real OTLP/HTTP exporters at a local server, checks that
// shutdown flushes traces, metrics and logs, and that the resource reaches the wire.
func TestSetupExportsAllThreeSignals(t *testing.T) {
	var mu sync.Mutex
	bodies := map[string][]byte{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		bodies[r.URL.Path] = append(bodies[r.URL.Path], b...)
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", srv.URL)
	t.Setenv("OTEL_EXPORTER_OTLP_PROTOCOL", "http/protobuf")
	t.Setenv("RAILWAY_ENVIRONMENT_NAME", "production")
	t.Setenv("RAILWAY_GIT_COMMIT_SHA", "deadbeefcafe")

	prevTP, prevMP, prevLP := otel.GetTracerProvider(), otel.GetMeterProvider(), logglobal.GetLoggerProvider()
	t.Cleanup(func() {
		otel.SetTracerProvider(prevTP)
		otel.SetMeterProvider(prevMP)
		logglobal.SetLoggerProvider(prevLP)
	})

	logger := NewLogger(&bytes.Buffer{}, os.Getenv)
	shutdown, err := Setup(context.Background(), os.Getenv, "1.2.3")
	if err != nil {
		t.Fatal(err)
	}
	ctx, span := otel.Tracer("test").Start(context.Background(), "op")
	logger.InfoContext(ctx, "exported line")
	RecordGameLogicDuration("replay", 1, nil)
	span.End()
	if !trace.SpanContextFromContext(ctx).IsValid() {
		t.Fatal("global tracer provider is not recording")
	}
	if err := shutdown(context.Background()); err != nil {
		t.Fatalf("shutdown: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	for path, needle := range map[string]string{
		"/v1/logs":    "exported line",
		"/v1/traces":  "op",
		"/v1/metrics": "dctycoon.game_logic.duration",
	} {
		b := bodies[path]
		if len(b) == 0 {
			t.Errorf("nothing exported to %s (got paths %v)", path, keys(bodies))
			continue
		}
		if !bytes.Contains(b, []byte(needle)) {
			t.Errorf("%s payload lacks %q", path, needle)
		}
		for _, attr := range []string{DefaultServiceName, "deployment.environment.name", "deadbeefcafe"} {
			if !bytes.Contains(b, []byte(attr)) {
				t.Errorf("%s payload lacks resource value %q", path, attr)
			}
		}
	}
}

func keys(m map[string][]byte) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}
