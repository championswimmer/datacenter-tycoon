package telemetry

import (
	"context"
	"fmt"
	"log/slog"
	"time"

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

// durationBuckets are explicit histogram boundaries in seconds, from 1 ms to 10 s, which spans a
// username lookup through a full goja replay.
var durationBuckets = []float64{0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10}

// RecordOperation runs fn inside a span named name and counts it in
// dctycoon.<name>.total{outcome}, plus a dctycoon.<name>.duration{outcome} histogram in seconds.
// Domain errors (4xx) are not span errors; only unexpected failures mark the span as failed and are
// logged. Log records carry the error type only: error text can embed player-supplied values.
func RecordOperation(ctx context.Context, name string, fn func(context.Context) error) error {
	ctx, span := tracer().Start(ctx, name)
	defer span.End()
	start := time.Now()
	err := fn(ctx)
	elapsed := time.Since(start)
	oc := Outcome(err)
	span.SetAttributes(attribute.String("dctycoon.outcome", oc))
	if oc == "internal_error" {
		span.RecordError(err)
		span.SetStatus(codes.Error, "internal error")
		slog.ErrorContext(ctx, "operation failed", "operation", name, "error.type", fmt.Sprintf("%T", err))
	}
	outcome := metric.WithAttributes(attribute.String("outcome", oc))
	counter, cerr := meter().Int64Counter("dctycoon."+name+".total",
		metric.WithDescription("Count of "+name+" operations by outcome"))
	if cerr == nil {
		counter.Add(ctx, 1, outcome)
	}
	hist, herr := meter().Float64Histogram("dctycoon."+name+".duration",
		metric.WithUnit("s"),
		metric.WithDescription("Duration of "+name+" operations by outcome"),
		metric.WithExplicitBucketBoundaries(durationBuckets...))
	if herr == nil {
		hist.Record(ctx, elapsed.Seconds(), outcome)
	}
	return err
}

// RecordGameLogicDuration records one goja bundle call in dctycoon.game_logic.duration (seconds),
// labelled by the bundle entry point (a small fixed set: genesis, replay, ...) and whether it threw.
// It has no context, so it carries no exemplar.
func RecordGameLogicDuration(function string, d time.Duration, err error) {
	outcome := "ok"
	if err != nil {
		outcome = "error"
	}
	hist, herr := meter().Float64Histogram("dctycoon.game_logic.duration",
		metric.WithUnit("s"),
		metric.WithDescription("Duration of game-logic bundle executions in the goja runtime"),
		metric.WithExplicitBucketBoundaries(durationBuckets...))
	if herr == nil {
		hist.Record(context.Background(), d.Seconds(), metric.WithAttributes(
			attribute.String("function", function), attribute.String("outcome", outcome)))
	}
}
