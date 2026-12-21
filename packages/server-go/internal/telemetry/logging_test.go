package telemetry

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"go.opentelemetry.io/contrib/bridges/otelslog"
	"go.opentelemetry.io/otel/attribute"
)

func attrValue(r interface {
	WalkAttributes(func(attribute.KeyValue) bool)
}, key string) (string, bool) {
	var got string
	var found bool
	r.WalkAttributes(func(kv attribute.KeyValue) bool {
		if string(kv.Key) == key {
			got, found = kv.Value.AsString(), true
			return false
		}
		return true
	})
	return got, found
}

func TestLogsCarryTraceAndSpanIDs(t *testing.T) {
	lp, exp := newLogProvider(t)
	tp, _ := useTracer(t)
	var stdout bytes.Buffer
	logger := newLogger(&stdout, otelslog.NewHandler(instrumentationName, otelslog.WithLoggerProvider(lp)))

	ctx, span := tp.Tracer("test").Start(context.Background(), "op")
	logger.InfoContext(ctx, "inside span", "operation", "leaderboard.query")
	span.End()
	logger.Info("outside span")

	records := exp.all()
	if len(records) != 2 {
		t.Fatalf("exported %d records, want 2", len(records))
	}
	in, out := records[0], records[1]
	if in.Body().AsString() != "inside span" {
		t.Errorf("body = %q", in.Body().AsString())
	}
	if in.TraceID() != span.SpanContext().TraceID() || in.SpanID() != span.SpanContext().SpanID() {
		t.Errorf("exported record ids %s/%s, want %s/%s",
			in.TraceID(), in.SpanID(), span.SpanContext().TraceID(), span.SpanContext().SpanID())
	}
	if v, ok := attrValue(&in, "operation"); !ok || v != "leaderboard.query" {
		t.Errorf("operation attr = %q, %v", v, ok)
	}
	if out.TraceID().IsValid() || out.SpanID().IsValid() {
		t.Error("a record logged outside any span must not carry trace ids")
	}

	// The stdout half of the tee is human-readable text with the same ids.
	lines := strings.Split(strings.TrimSpace(stdout.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("stdout lines = %d: %q", len(lines), stdout.String())
	}
	if !strings.Contains(lines[0], "trace_id="+span.SpanContext().TraceID().String()) ||
		!strings.Contains(lines[0], "span_id="+span.SpanContext().SpanID().String()) ||
		!strings.Contains(lines[0], `msg="inside span"`) {
		t.Errorf("stdout line lacks ids: %s", lines[0])
	}
	if strings.Contains(lines[1], "trace_id=") {
		t.Errorf("no-span stdout line must not carry ids: %s", lines[1])
	}
}

func TestLoggerKeepsAttrsAndGroupsOnStdoutAndOTel(t *testing.T) {
	lp, exp := newLogProvider(t)
	tp, _ := useTracer(t)
	var stdout bytes.Buffer
	logger := newLogger(&stdout, otelslog.NewHandler(instrumentationName, otelslog.WithLoggerProvider(lp))).
		With("component", "db")
	ctx, span := tp.Tracer("test").Start(context.Background(), "op")
	defer span.End()
	logger.WarnContext(ctx, "slow")
	if !strings.Contains(stdout.String(), "component=db") || !strings.Contains(stdout.String(), "trace_id=") {
		t.Errorf("stdout = %q", stdout.String())
	}
	records := exp.all()
	if len(records) != 1 {
		t.Fatalf("records = %d", len(records))
	}
	if v, ok := attrValue(&records[0], "component"); !ok || v != "db" {
		t.Errorf("component attr = %q, %v", v, ok)
	}
}

func TestLoggerWithoutEndpointIsStdoutOnly(t *testing.T) {
	var stdout bytes.Buffer
	logger := NewLogger(&stdout, noEnv)
	// A no-op path: no exporter exists, nothing may panic, and the text still appears.
	logger.Info("hello", "k", "v")
	logger.ErrorContext(context.Background(), "boom")
	if !strings.Contains(stdout.String(), `msg=hello k=v`) || !strings.Contains(stdout.String(), "level=ERROR") {
		t.Errorf("stdout = %q", stdout.String())
	}
	if _, ok := logger.Handler().(*traceHandler); !ok {
		t.Errorf("handler = %T, want the bare stdout handler (no OTel tee) without an endpoint", logger.Handler())
	}
}

func TestLoggerWithEndpointTeesToOTel(t *testing.T) {
	logger := NewLogger(&bytes.Buffer{}, func(k string) string {
		if k == "OTEL_EXPORTER_OTLP_ENDPOINT" {
			return "http://localhost:4318"
		}
		return ""
	})
	if _, ok := logger.Handler().(*traceHandler); ok {
		t.Error("with an endpoint the handler must tee stdout and the OTel bridge")
	}
	if !logger.Enabled(context.Background(), slog.LevelInfo) {
		t.Error("info must be enabled")
	}
}

func TestInternalErrorsAreLoggedWithTraceAndNoErrorText(t *testing.T) {
	lp, exp := newLogProvider(t)
	useTracer(t)
	useMeter(t)
	var stdout bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(newLogger(&stdout, otelslog.NewHandler(instrumentationName, otelslog.WithLoggerProvider(lp))))
	t.Cleanup(func() { slog.SetDefault(prev) })

	_ = RecordOperation(context.Background(), "player.register", func(context.Context) error {
		return errors.New("duplicate key (username)=(secret-player)")
	})
	_ = RecordOperation(context.Background(), "player.register", func(context.Context) error {
		return codedErr{"USERNAME_UNAVAILABLE"}
	})

	records := exp.all()
	if len(records) != 1 {
		t.Fatalf("want exactly one log (internal errors only), got %d", len(records))
	}
	r := records[0]
	if !r.TraceID().IsValid() || !r.SpanID().IsValid() {
		t.Error("the failure log must be correlated with the operation span")
	}
	if v, _ := attrValue(&r, "operation"); v != "player.register" {
		t.Errorf("operation = %q", v)
	}
	if v, _ := attrValue(&r, "error.type"); v != "*errors.errorString" {
		t.Errorf("error.type = %q", v)
	}
	if strings.Contains(stdout.String(), "secret-player") || strings.Contains(r.Body().AsString(), "secret-player") {
		t.Error("error text must not leak into logs")
	}
}
