// Package telemetry wires OpenTelemetry traces, metrics and logs, exported over OTLP/HTTP (for example to
// duckparq). It is configured only through the standard OTEL_* environment variables and is a no-op
// unless OTEL_EXPORTER_OTLP_ENDPOINT (or a per-signal *_TRACES/_METRICS/_LOGS_ENDPOINT) is set, so tests
// and local runs behave exactly as before.
package telemetry

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/contrib/instrumentation/runtime"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlplog/otlploghttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	logglobal "go.opentelemetry.io/otel/log/global"
	"go.opentelemetry.io/otel/propagation"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.45.0"
)

const instrumentationName = "github.com/championswimmer/datacenter-tycoon/server-go"

// DefaultServiceName is the service.name used when neither OTEL_SERVICE_NAME nor OTEL_RESOURCE_ATTRIBUTES
// sets one. duckparq tags hang off service.name, so it must be explicit and distinct from other apps.
const DefaultServiceName = "dctycoon-api"

// NewResource describes this process. Railway's deployment variables map to the current semantic
// conventions; anything left unset is omitted. The standard OTEL_SERVICE_NAME and
// OTEL_RESOURCE_ATTRIBUTES variables are applied last, so they override every default here.
//
//	RAILWAY_ENVIRONMENT_NAME → deployment.environment.name
//	RAILWAY_SERVICE_NAME     → railway.service.name (service.name stays dctycoon-api)
//	RAILWAY_GIT_COMMIT_SHA   → vcs.ref.head.revision
func NewResource(ctx context.Context, getenv func(string) string, serviceVersion string) (*resource.Resource, error) {
	attrs := []attribute.KeyValue{semconv.ServiceName(DefaultServiceName)}
	if serviceVersion != "" {
		attrs = append(attrs, semconv.ServiceVersion(serviceVersion))
	}
	if v := strings.TrimSpace(getenv("RAILWAY_ENVIRONMENT_NAME")); v != "" {
		attrs = append(attrs, semconv.DeploymentEnvironmentNameKey.String(v))
	}
	if v := strings.TrimSpace(getenv("RAILWAY_SERVICE_NAME")); v != "" {
		attrs = append(attrs, attribute.String("railway.service.name", v))
	}
	if v := strings.TrimSpace(getenv("RAILWAY_GIT_COMMIT_SHA")); v != "" {
		attrs = append(attrs, semconv.VCSRefHeadRevision(v))
	}
	return resource.New(ctx,
		resource.WithTelemetrySDK(),
		resource.WithProcess(),
		resource.WithAttributes(attrs...),
		resource.WithFromEnv(), // last: later detectors win, so OTEL_* settings override the defaults
	)
}

// Setup installs global tracer, meter and logger providers when an OTLP endpoint is configured. The
// returned shutdown function flushes pending telemetry and is always safe to call.
func Setup(ctx context.Context, getenv func(string) string, serviceVersion string) (func(context.Context) error, error) {
	if !Enabled(getenv) {
		return func(context.Context) error { return nil }, nil
	}
	res, err := NewResource(ctx, getenv, serviceVersion)
	if err != nil {
		return nil, err
	}

	var shutdowns []func(context.Context) error
	shutdown := func(ctx context.Context) error {
		var errs []error
		for _, fn := range shutdowns {
			errs = append(errs, fn(ctx))
		}
		return errors.Join(errs...)
	}
	fail := func(err error) (func(context.Context) error, error) {
		_ = shutdown(ctx)
		return nil, err
	}

	traceExp, err := otlptracehttp.New(ctx)
	if err != nil {
		return fail(err)
	}
	tp := sdktrace.NewTracerProvider(sdktrace.WithBatcher(traceExp), sdktrace.WithResource(res))
	shutdowns = append(shutdowns, tp.Shutdown)

	metricExp, err := otlpmetrichttp.New(ctx)
	if err != nil {
		return fail(err)
	}
	mp := sdkmetric.NewMeterProvider(
		sdkmetric.WithReader(sdkmetric.NewPeriodicReader(metricExp, sdkmetric.WithInterval(30*time.Second))),
		sdkmetric.WithResource(res),
	)
	shutdowns = append(shutdowns, mp.Shutdown)

	logExp, err := otlploghttp.New(ctx)
	if err != nil {
		return fail(err)
	}
	lp := sdklog.NewLoggerProvider(
		sdklog.WithProcessor(sdklog.NewBatchProcessor(logExp)),
		sdklog.WithResource(res),
	)
	shutdowns = append(shutdowns, lp.Shutdown)

	otel.SetTracerProvider(tp)
	otel.SetMeterProvider(mp)
	logglobal.SetLoggerProvider(lp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}))
	if err := runtime.Start(); err != nil {
		return fail(err)
	}

	return shutdown, nil
}

// Enabled reports whether an OTLP endpoint is configured.
func Enabled(getenv func(string) string) bool {
	for _, k := range []string{
		"OTEL_EXPORTER_OTLP_ENDPOINT",
		"OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
		"OTEL_EXPORTER_OTLP_METRICS_ENDPOINT",
		"OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
	} {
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
