package telemetry

import (
	"context"
	"errors"
	"testing"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
)

func histogramPoints(t *testing.T, m metricdata.Metrics) []metricdata.HistogramDataPoint[float64] {
	t.Helper()
	h, ok := m.Data.(metricdata.Histogram[float64])
	if !ok {
		t.Fatalf("%s data is %T, want Histogram[float64]", m.Name, m.Data)
	}
	return h.DataPoints
}

func TestRecordOperationRecordsCounterAndDurationHistogram(t *testing.T) {
	reader := useMeter(t)
	useTracer(t)

	_ = RecordOperation(context.Background(), "leaderboard.query", func(context.Context) error {
		time.Sleep(2 * time.Millisecond)
		return nil
	})
	_ = RecordOperation(context.Background(), "leaderboard.query", func(context.Context) error { return nil })
	_ = RecordOperation(context.Background(), "leaderboard.query", func(context.Context) error { return codedErr{"INVALID_QUERY"} })

	got := collect(t, reader)
	dur, ok := got["dctycoon.leaderboard.query.duration"]
	if !ok {
		t.Fatalf("no duration histogram; metrics = %v", got)
	}
	if dur.Unit != "s" {
		t.Errorf("unit = %q, want s", dur.Unit)
	}
	points := histogramPoints(t, dur)
	byOutcome := map[string]metricdata.HistogramDataPoint[float64]{}
	for _, p := range points {
		v, _ := p.Attributes.Value(attribute.Key("outcome"))
		byOutcome[v.AsString()] = p
	}
	if p := byOutcome["ok"]; p.Count != 2 || p.Sum < 0.002 {
		t.Errorf("ok point count=%d sum=%v, want 2 observations summing >= 2ms", p.Count, p.Sum)
	}
	if p := byOutcome["INVALID_QUERY"]; p.Count != 1 {
		t.Errorf("INVALID_QUERY count = %d, want 1", p.Count)
	}
	if len(byOutcome["ok"].Bounds) != len(durationBuckets) {
		t.Errorf("bounds = %v", byOutcome["ok"].Bounds)
	}
	if _, ok := got["dctycoon.leaderboard.query.total"]; !ok {
		t.Error("the existing counter must still be recorded")
	}
}

func TestRecordGameLogicDuration(t *testing.T) {
	reader := useMeter(t)
	RecordGameLogicDuration("replay", 40*time.Millisecond, nil)
	RecordGameLogicDuration("replay", 10*time.Millisecond, errors.New("rejected"))
	RecordGameLogicDuration("genesis", time.Millisecond, nil)

	m, ok := collect(t, reader)["dctycoon.game_logic.duration"]
	if !ok {
		t.Fatal("no game_logic duration histogram")
	}
	if m.Unit != "s" {
		t.Errorf("unit = %q", m.Unit)
	}
	type key struct{ fn, outcome string }
	counts := map[key]uint64{}
	for _, p := range histogramPoints(t, m) {
		fn, _ := p.Attributes.Value(attribute.Key("function"))
		oc, _ := p.Attributes.Value(attribute.Key("outcome"))
		counts[key{fn.AsString(), oc.AsString()}] = p.Count
	}
	want := map[key]uint64{{"replay", "ok"}: 1, {"replay", "error"}: 1, {"genesis", "ok"}: 1}
	for k, n := range want {
		if counts[k] != n {
			t.Errorf("%v count = %d, want %d (all: %v)", k, counts[k], n, counts)
		}
	}
}
