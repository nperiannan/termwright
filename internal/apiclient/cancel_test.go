package apiclient

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// A request that is cancelled while the server is still thinking returns at once with the error "cancelled".
func TestSendCancelled(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { <-release }))
	defer srv.Close()
	defer close(release)
	ctx, cancel := context.WithCancel(context.Background())
	go func() { time.Sleep(150 * time.Millisecond); cancel() }()
	start := time.Now()
	res := Send(ctx, Request{Method: "GET", URL: srv.URL + "/slow"}, &Target{Timeout: 30 * time.Second})
	if res.Error != "cancelled" {
		t.Fatalf("error = %q, want cancelled", res.Error)
	}
	if d := time.Since(start); d > 5*time.Second {
		t.Fatalf("took %v, a cancel must not wait for the timeout", d)
	}
}
