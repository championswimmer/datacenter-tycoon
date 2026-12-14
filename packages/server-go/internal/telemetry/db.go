package telemetry

import (
	"context"

	"go.opentelemetry.io/otel/attribute"
	semconv "go.opentelemetry.io/otel/semconv/v1.45.0"
	"go.opentelemetry.io/otel/trace"
)

const maxQueryText = 1024

// StartDBSpan starts a client span for one parameterized SQL statement, named "<OP> <table>".
// query must contain placeholders only (never bound values).
func StartDBSpan(ctx context.Context, operation, table, query string) (context.Context, *Span) {
	if len(query) > maxQueryText {
		query = query[:maxQueryText]
	}
	return start(ctx, operation+" "+table, trace.SpanKindClient, []attribute.KeyValue{
		attribute.String("db.system.name", "postgresql"),
		semconv.DBOperationName(operation),
		semconv.DBCollectionName(table),
		semconv.DBQueryText(query),
	})
}

// StartDBInternalSpan starts a client span for a non-statement database step (pool acquire, begin...).
func StartDBInternalSpan(ctx context.Context, name string, attrs ...attribute.KeyValue) (context.Context, *Span) {
	attrs = append([]attribute.KeyValue{attribute.String("db.system.name", "postgresql")}, attrs...)
	return start(ctx, name, trace.SpanKindClient, attrs)
}
