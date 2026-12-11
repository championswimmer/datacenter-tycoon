// Package telemetry wires OpenTelemetry traces and metrics, exported over OTLP/HTTP (for example to
// duckparq). It is configured only through the standard OTEL_* environment variables and is a no-op
// unless OTEL_EXPORTER_OTLP_ENDPOINT (or the per-signal *_TRACES/_METRICS_ENDPOINT) is set, so tests
// and local runs behave exactly as before.
package telemetry

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
	"time"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/contrib/instrumentation/runtime"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.45.0"
)

const instrumentationName = "github.com/championswimmer/datacenter-tycoon/server-go"

// Setup installs global tracer and meter providers when an OTLP endpoint is configured. The returned
// shutdown function flushes pending telemetry and is always safe to call.
func Setup(ctx context.Context, getenv func(string) string, serviceVersion string) (func(context.Context) error, error) {
	if !Enabled(getenv) {
		return func(context.Context) error { return nil }, nil
	}
	if getenv("OTEL_SERVICE_NAME") == "" && !strings.Contains(getenv("OTEL_RESOURCE_ATTRIBUTES"), "service.name=") {
		_ = os.Setenv("OTEL_SERVICE_NAME", "dctycoon-api")
	}
	res, err := resource.New(ctx,
		resource.WithFromEnv(),
		resource.WithTelemetrySDK(),
		resource.WithProcess(),
		resource.WithAttributes(semconv.ServiceVersion(serviceVersion)),
	)
	if err != nil {
		return nil, err
	}

	traceExp, err := otlptracehttp.New(ctx)
	if err != nil {
		return nil, err
	}
	tp := sdktrace.NewTracerProvider(sdktrace.WithBatcher(traceExp), sdktrace.WithResource(res))

	metricExp, err := otlpmetrichttp.New(ctx)
	if err != nil {
		_ = tp.Shutdown(ctx)
		return nil, err
	}
	mp := sdkmetric.NewMeterProvider(
		sdkmetric.WithReader(sdkmetric.NewPeriodicReader(metricExp, sdkmetric.WithInterval(30*time.Second))),
		sdkmetric.WithResource(res),
	)

	otel.SetTracerProvider(tp)
	otel.SetMeterProvider(mp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}))
	if err := runtime.Start(); err != nil {
		_ = tp.Shutdown(ctx)
		_ = mp.Shutdown(ctx)
		return nil, err
	}

	return func(ctx context.Context) error {
		return errors.Join(tp.Shutdown(ctx), mp.Shutdown(ctx))
	}, nil
}

// Enabled reports whether an OTLP endpoint is configured.
func Enabled(getenv func(string) string) bool {
	for _, k := range []string{"OTEL_EXPORTER_OTLP_ENDPOINT", "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT"} {
		if strings.TrimSpace(getenv(k)) != "" {
			return true
		}
	}
	return false
}

// knownRoutes bounds span-name cardinality: unknown paths must not each create a new name.
var knownRoutes = map[string]bool{
	"GET /healthz":              true,
	"GET /version":              true,
	"GET /players/availability": true,
	"POST /players":             true,
	"GET /leaderboard":          true,
	"POST /leaderboard/runs":    true,
}

// RouteName returns the bounded "METHOD path" span name for a request.
func RouteName(r *http.Request) string {
	method := r.Method
	if method == http.MethodHead {
		method = http.MethodGet
	}
	path := r.URL.Path
	if len(path) > 1 {
		path = strings.TrimSuffix(path, "/")
	}
	if key := method + " " + path; knownRoutes[key] {
		return key
	}
	return method + " unmatched"
}

// WrapHandler traces and measures every request. It does not alter responses. With no endpoint
// configured it returns the handler unchanged.
func WrapHandler(next http.Handler, getenv func(string) string) http.Handler {
	if !Enabled(getenv) {
		return next
	}
	return otelhttp.NewHandler(next, "http.server",
		otelhttp.WithSpanNameFormatter(func(_ string, r *http.Request) string { return RouteName(r) }),
		otelhttp.WithFilter(func(r *http.Request) bool { return r.URL.Path != "/healthz" }),
	)
}
