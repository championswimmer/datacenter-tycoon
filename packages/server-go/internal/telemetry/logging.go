package telemetry

import (
	"context"
	"io"
	"log/slog"

	"go.opentelemetry.io/contrib/bridges/otelslog"
	"go.opentelemetry.io/otel/trace"
)

// NewLogger builds the server's slog logger. Records always go to w in slog's human-readable text
// format, annotated with trace_id and span_id when the logging context carries a span. When an OTLP
// endpoint is configured, every record is also forwarded to the OTel logs pipeline through the
// otelslog bridge, which attaches the same trace and span IDs to the exported record.
//
// The bridge resolves the global OTel logger provider lazily, so the logger can be created (and
// installed with slog.SetDefault) before Setup runs.
func NewLogger(w io.Writer, getenv func(string) string) *slog.Logger {
	if !Enabled(getenv) {
		return newLogger(w, nil)
	}
	return newLogger(w, otelslog.NewHandler(instrumentationName))
}

// newLogger tees the stdout text handler and, when bridge is non-nil, the OTel bridge handler.
func newLogger(w io.Writer, bridge slog.Handler) *slog.Logger {
	var h slog.Handler = &traceHandler{Handler: slog.NewTextHandler(w, nil)}
	if bridge != nil {
		h = slog.NewMultiHandler(h, bridge)
	}
	return slog.New(h)
}

// traceHandler adds trace_id and span_id attributes to records logged with a span in their context.
type traceHandler struct{ slog.Handler }

func (h *traceHandler) Handle(ctx context.Context, r slog.Record) error {
	if sc := trace.SpanContextFromContext(ctx); sc.IsValid() {
		r.AddAttrs(slog.String("trace_id", sc.TraceID().String()), slog.String("span_id", sc.SpanID().String()))
	}
	return h.Handler.Handle(ctx, r)
}

func (h *traceHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &traceHandler{Handler: h.Handler.WithAttrs(attrs)}
}

func (h *traceHandler) WithGroup(name string) slog.Handler {
	return &traceHandler{Handler: h.Handler.WithGroup(name)}
}
