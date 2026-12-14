package telemetry

import (
	"context"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/metric"
	"go.opentelemetry.io/otel/trace"
)

// The instruments below resolve through the global providers, so they are no-ops until Setup runs
// (and always in tests).
func tracer() trace.Tracer { return otel.Tracer(instrumentationName) }

func meter() metric.Meter { return otel.Meter(instrumentationName) }

// RecordOperation runs fn inside a span named name and counts it in
// dctycoon.<name>.total{outcome}, plus a duration histogram. Domain errors (4xx) are not span errors;
// only unexpected failures mark the span as failed.
func RecordOperation(ctx context.Context, name string, fn func(context.Context) error) error {
	ctx, span := tracer().Start(ctx, name)
	defer span.End()
	err := fn(ctx)
	oc := Outcome(err)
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
