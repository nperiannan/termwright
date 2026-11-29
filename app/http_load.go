package app

import (
	"context"
	"errors"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/termwright/termwright/internal/apiclient"
	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// HTTPLoadRequest is a load test: the same request sent Count times, Parallel at once.
type HTTPLoadRequest struct {
	Send     HTTPSendRequest `json:"send"`
	Count    int             `json:"count"`    // requests in all (1–100000)
	Parallel int             `json:"parallel"` // at once (1–200)
}

// HTTPLoadStats is how a load test is going (sent as "http:load" while it runs, and returned at the end).
type HTTPLoadStats struct {
	Done     int            `json:"done"`
	Total    int            `json:"total"`
	Errors   int            `json:"errors"` // not answered, or 4xx/5xx
	Avg      float64        `json:"avg"`    // ms
	Min      float64        `json:"min"`
	Max      float64        `json:"max"`
	P50      float64        `json:"p50"`
	P95      float64        `json:"p95"`
	P99      float64        `json:"p99"`
	RPS      float64        `json:"rps"`
	Codes    map[string]int `json:"codes"`  // "200": 180, "error": 2
	Series   []float64      `json:"series"` // the latency of up to the last 300 requests
	Running  bool           `json:"running"`
	Stopped  bool           `json:"stopped,omitempty"`
	FirstErr string         `json:"firstErr,omitempty"`
}

var httpLoad struct {
	mu     sync.Mutex
	cancel context.CancelFunc
}

func loadStats(lat []float64, st HTTPLoadStats, since time.Time) HTTPLoadStats {
	s := append([]float64(nil), lat...)
	sort.Float64s(s)
	if n := len(s); n > 0 {
		sum := 0.0
		for _, v := range s {
			sum += v
		}
		pick := func(p float64) float64 { return s[min(n-1, int(float64(n)*p))] }
		st.Avg, st.Min, st.Max, st.P50, st.P95, st.P99 = sum/float64(n), s[0], s[n-1], pick(.5), pick(.95), pick(.99)
	}
	if d := time.Since(since).Seconds(); d > 0 {
		st.RPS = float64(st.Done) / d
	}
	st.Series = lat[max(0, len(lat)-300):]
	return st
}

// HTTPLoadTest sends one request many times (no scripts, no history) and reports the latency; HTTPLoadStop ends it.
func (a *App) HTTPLoadTest(r HTTPLoadRequest) (HTTPLoadStats, error) {
	if r.Count < 1 || r.Count > 100000 {
		return HTTPLoadStats{}, errors.New("requests: 1 to 100000")
	}
	r.Parallel = max(1, min(r.Parallel, 200, r.Count))
	t, _, prod, err := a.httpTarget(r.Send)
	if err != nil {
		return HTTPLoadStats{}, err
	}
	if prod && apiclient.Changes(strings.ToUpper(r.Send.Request.Method)) {
		return HTTPLoadStats{}, errors.New("a load test does not change a Production API")
	}
	base := a.ctx
	if base == nil {
		base = context.Background()
	}
	ctx, cancel := context.WithCancel(base)
	httpLoad.mu.Lock()
	if httpLoad.cancel != nil {
		httpLoad.cancel()
	}
	httpLoad.cancel = cancel
	httpLoad.mu.Unlock()
	defer cancel()
	req := r.Send.Request
	req.PreScript, req.Tests = "", ""
	var (
		mu   sync.Mutex
		lat  []float64
		st   = HTTPLoadStats{Total: r.Count, Codes: map[string]int{}, Running: true}
		next = make(chan struct{})
		at   = time.Now()
		wg   sync.WaitGroup
	)
	emit := func() {
		if a.ctx != nil {
			mu.Lock()
			s := loadStats(lat, st, at)
			mu.Unlock()
			wruntime.EventsEmit(a.ctx, "http:load", s)
		}
	}
	for range r.Parallel {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range next {
				res := apiclient.Send(ctx, req, t)
				mu.Lock()
				if ctx.Err() == nil {
					st.Done++
					lat = append(lat, float64(res.Ms))
					code := "error"
					if res.Status > 0 {
						code = strings.Fields(res.StatusText + " x")[0]
					}
					st.Codes[code]++
					if res.Status == 0 || res.Status >= 400 {
						st.Errors++
						if st.FirstErr == "" {
							st.FirstErr = strings.TrimSpace(res.StatusText + " " + res.Error)
						}
					}
				}
				mu.Unlock()
			}
		}()
	}
	tick, quit := time.NewTicker(300*time.Millisecond), make(chan struct{})
	go func() {
		for {
			select {
			case <-tick.C:
				emit()
			case <-quit:
				return
			}
		}
	}()
feed:
	for range r.Count {
		select {
		case next <- struct{}{}:
		case <-ctx.Done():
			break feed
		}
	}
	close(next)
	wg.Wait()
	tick.Stop()
	close(quit)
	mu.Lock()
	st.Running, st.Stopped = false, ctx.Err() != nil && st.Done < st.Total
	out := loadStats(lat, st, at)
	mu.Unlock()
	if a.ctx != nil {
		wruntime.EventsEmit(a.ctx, "http:load", out)
	}
	return out, nil
}

// HTTPLoadStop ends the running load test.
func (a *App) HTTPLoadStop() {
	httpLoad.mu.Lock()
	if httpLoad.cancel != nil {
		httpLoad.cancel()
	}
	httpLoad.mu.Unlock()
}
