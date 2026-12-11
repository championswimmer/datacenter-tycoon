package telemetry

import (
	"context"
	"errors"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/metric"
	"go.opentelemetry.io/otel/trace"

	"github.com/championswimmer/datacenter-tycoon/server-go/internal/players"
)

// The instruments below resolve through the global providers, so they are no-ops until Setup runs
// (and always in tests).
func tracer() trace.Tracer { return otel.Tracer(instrumentationName) }

func meter() metric.Meter { return otel.Meter(instrumentationName) }

// outcome maps a service error to a bounded label: ok, a domain error code, or internal_error.
func outcome(err error) string {
	if err == nil {
		return "ok"
	}
	var se *players.StatusError
	if errors.As(err, &se) && se.Code != "" {
		return se.Code
	}
	return "internal_error"
}

// RecordOperation runs fn inside a span named name and counts it in
// dctycoon.<name>.total{outcome}, plus a duration histogram. Domain errors (4xx) are not span errors;
// only unexpected failures mark the span as failed.
func RecordOperation(ctx context.Context, name string, fn func(context.Context) error) error {
	ctx, span := tracer().Start(ctx, name)
	defer span.End()
	err := fn(ctx)
	oc := outcome(err)
	span.SetAttributes(attribute.String("dctycoon.outcome", oc))
	if oc == "internal_error" {
		span.RecordError(err)
		span.SetStatus(codes.Error, "internal error")
	}
	counter, cerr := meter().Int64Counter("dctycoon."+name+".total",
		metric.WithDescription("Count of "+name+" operations by outcome"))
	if cerr == nil {
		counter.Add(ctx, 1, metric.WithAttributes(attribute.String("outcome", oc)))
	}
	return err
}
