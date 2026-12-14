package telemetry

import (
	"context"
	"errors"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"
)

// coded is implemented by expected domain errors (validation failures, conflicts, rate limits...).
// They are client outcomes, not span failures.
type coded interface{ ErrorCode() string }

// Outcome maps an error to a bounded label: ok, a domain error code, canceled, or internal_error.
func Outcome(err error) string {
	if err == nil {
		return "ok"
	}
	var c coded
	if errors.As(err, &c) && c.ErrorCode() != "" {
		return c.ErrorCode()
	}
	if errors.Is(err, context.Canceled) {
		return "canceled"
	}
	return "internal_error"
}

// Span is a thin wrapper that classifies errors consistently when it ends.
type Span struct{ span trace.Span }

// StartSpan starts an internal child span of whatever span is in ctx. Without a configured tracer
// provider it is a no-op.
func StartSpan(ctx context.Context, name string, attrs ...attribute.KeyValue) (context.Context, *Span) {
	return start(ctx, name, trace.SpanKindInternal, attrs)
}

func start(ctx context.Context, name string, kind trace.SpanKind, attrs []attribute.KeyValue) (context.Context, *Span) {
	ctx, s := tracer().Start(ctx, name, trace.WithSpanKind(kind), trace.WithAttributes(attrs...))
	return ctx, &Span{span: s}
}

// SetAttributes adds attributes to the span.
func (s *Span) SetAttributes(kv ...attribute.KeyValue) { s.span.SetAttributes(kv...) }

// AddEvent records a point-in-time event on the span.
func (s *Span) AddEvent(name string, kv ...attribute.KeyValue) {
	s.span.AddEvent(name, trace.WithAttributes(kv...))
}

// End finishes the span. Domain errors only set dctycoon.outcome; unexpected failures also mark the
// span as an error.
func (s *Span) End(err error) {
	oc := Outcome(err)
	s.span.SetAttributes(attribute.String("dctycoon.outcome", oc))
	if oc == "internal_error" {
		s.span.RecordError(err)
		s.span.SetStatus(codes.Error, "internal error")
	}
	s.span.End()
}

// Annotate adds attributes to the span already active in ctx (for example the enclosing operation).
func Annotate(ctx context.Context, kv ...attribute.KeyValue) {
	trace.SpanFromContext(ctx).SetAttributes(kv...)
}

// Trace runs fn inside a child span named name.
func Trace[T any](ctx context.Context, name string, fn func(context.Context) (T, error), attrs ...attribute.KeyValue) (T, error) {
	ctx, span := StartSpan(ctx, name, attrs...)
	v, err := fn(ctx)
	span.End(err)
	return v, err
}
