package db

import (
	"context"

	"github.com/championswimmer/datacenter-tycoon/server-go/internal/telemetry"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"go.opentelemetry.io/otel/attribute"
)

// RowQuerier is satisfied by *pgxpool.Pool, *pgxpool.Conn and pgx.Tx.
type RowQuerier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// Acquire takes a connection from the pool inside a "db.pool.acquire" span, so time spent waiting
// for (or establishing) a connection is separate from query execution. The pool occupancy at
// acquire time is recorded to make saturation visible.
func Acquire(ctx context.Context, pool *pgxpool.Pool) (*pgxpool.Conn, error) {
	before := pool.Stat()
	ctx, span := telemetry.StartDBInternalSpan(ctx, "db.pool.acquire",
		attribute.Int("dctycoon.db.pool.total_conns", int(before.TotalConns())),
		attribute.Int("dctycoon.db.pool.idle_conns", int(before.IdleConns())),
		attribute.Int("dctycoon.db.pool.acquired_conns", int(before.AcquiredConns())),
		attribute.Int("dctycoon.db.pool.max_conns", int(before.MaxConns())),
	)
	conn, err := pool.Acquire(ctx)
	if err == nil {
		// A new connection (TCP + TLS + auth) was dialed when the pool had no idle one.
		span.SetAttributes(attribute.Bool("dctycoon.db.pool.new_connection", before.IdleConns() == 0 &&
			pool.Stat().NewConnsCount() > before.NewConnsCount()))
	}
	span.End(err)
	return conn, err
}

// QueryRow acquires a connection, runs one single-row statement in its own span, scans it with scan
// and releases the connection. The span covers the round trip plus row scan.
func QueryRow[T any](ctx context.Context, pool *pgxpool.Pool, op, table, sql string,
	scan func(pgx.Row) (T, error), args ...any) (T, error) {
	var zero T
	conn, err := Acquire(ctx, pool)
	if err != nil {
		return zero, err
	}
	defer conn.Release()
	return QueryRowOn(ctx, conn, op, table, sql, scan, args...)
}

// QueryRowOn runs one single-row statement on an already acquired connection or transaction.
func QueryRowOn[T any](ctx context.Context, q RowQuerier, op, table, sql string,
	scan func(pgx.Row) (T, error), args ...any) (T, error) {
	ctx, span := telemetry.StartDBSpan(ctx, op, table, sql)
	v, err := scan(q.QueryRow(ctx, sql, args...))
	span.End(err)
	return v, err
}

// Exec acquires a connection and runs one statement that returns no rows, in its own span.
func Exec(ctx context.Context, pool *pgxpool.Pool, op, table, sql string, args ...any) (pgconn.CommandTag, error) {
	conn, err := Acquire(ctx, pool)
	if err != nil {
		return pgconn.CommandTag{}, err
	}
	defer conn.Release()
	ctx, span := telemetry.StartDBSpan(ctx, op, table, sql)
	tag, err := conn.Exec(ctx, sql, args...)
	if err == nil {
		span.SetAttributes(attribute.Int64("db.response.affected_rows", tag.RowsAffected()))
	}
	span.End(err)
	return tag, err
}
