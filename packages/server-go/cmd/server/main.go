// Command server runs the Datacenter Tycoon HTTP backend (Go port of packages/server).
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/championswimmer/datacenter-tycoon/server-go/internal/config"
	"github.com/championswimmer/datacenter-tycoon/server-go/internal/httpserver"
	"github.com/championswimmer/datacenter-tycoon/server-go/internal/telemetry"
	"github.com/championswimmer/datacenter-tycoon/server-go/jsbridge"
)

const shutdownTimeout = 10 * time.Second

func main() {
	if err := run(); err != nil {
		var cfgErr *config.Error
		prefix := "Server failed to start"
		if errors.As(err, &cfgErr) {
			prefix = "Invalid server configuration"
		}
		fmt.Fprintf(os.Stderr, "%s: %s\n", prefix, err.Error())
		os.Exit(1)
	}
}

func envMap() map[string]string {
	env := map[string]string{}
	for _, kv := range os.Environ() {
		if k, v, ok := strings.Cut(kv, "="); ok {
			env[k] = v
		}
	}
	return env
}

func run() error {
	// Fail fast on bad configuration before spending time on the JS runtime.
	if _, err := config.Load(envMap()); err != nil {
		return err
	}
	runtime, err := jsbridge.Default()
	if err != nil {
		return fmt.Errorf("load game-logic runtime: %w", err)
	}
	config.DefaultGameLogicVersion = runtime.Version()
	cfg, err := config.Load(envMap())
	if err != nil {
		return err
	}

	// Logging goes through slog: text on stderr (as before), teed to OTel when an endpoint is set.
	// The OTel bridge binds to the global logger provider lazily, so it is safe to install first.
	slog.SetDefault(telemetry.NewLogger(os.Stderr, os.Getenv))

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	shutdownTelemetry, err := telemetry.Setup(ctx, os.Getenv, cfg.ServerVersion)
	if err != nil {
		// Telemetry must never keep the game backend from starting.
		slog.Error("telemetry disabled", "error", err)
		shutdownTelemetry = func(context.Context) error { return nil }
	}
	defer func() {
		flushCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
		defer cancel()
		if err := shutdownTelemetry(flushCtx); err != nil {
			slog.Error("telemetry shutdown", "error", err)
		}
	}()

	deps, err := httpserver.NewRuntimeServices(ctx, cfg)
	if err != nil {
		return err
	}
	defer func() {
		if deps.Close != nil {
			_ = deps.Close(context.Background())
		}
	}()

	server := &http.Server{
		Handler:           telemetry.WrapHandler(httpserver.NewApp(deps, cfg), os.Getenv),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	listener, err := net.Listen("tcp", net.JoinHostPort(cfg.Host, strconv.Itoa(cfg.Port)))
	if err != nil {
		return err
	}
	info := config.RuntimeInfo(cfg)
	slog.Info("Datacenter Tycoon server listening",
		"addr", listener.Addr().String(), "runtime", "go", "framework", "net/http",
		"db.mode", info.Mode, "db.provider", info.Provider, "game_logic.version", cfg.GameLogicVersion,
		"telemetry", telemetry.Enabled(os.Getenv))

	serveErr := make(chan error, 1)
	go func() { serveErr <- server.Serve(listener) }()

	select {
	case err := <-serveErr:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	case <-ctx.Done():
		slog.Info("shutdown signal received; draining connections")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
		defer cancel()
		if err := server.Shutdown(shutdownCtx); err != nil {
			_ = server.Close()
			return fmt.Errorf("graceful shutdown: %w", err)
		}
		return nil
	}
}
