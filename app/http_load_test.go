package app

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/termwright/termwright/internal/apiclient"
	"github.com/termwright/termwright/internal/config"
	"github.com/termwright/termwright/internal/session"
)

func TestHTTPLoadTest(t *testing.T) {
	var n atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if n.Add(1)%10 == 0 {
			w.WriteHeader(500)
			return
		}
		_, _ = w.Write([]byte("ok"))
	}))
	defer srv.Close()
	dir := t.TempDir()
	cfg, err := config.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	st, _ := session.NewStore(dir + "/Sessions")
	a := &App{cfg: cfg, store: st}
	s, err := a.HTTPLoadTest(HTTPLoadRequest{Send: HTTPSendRequest{Request: apiclient.Request{Method: "GET", URL: srv.URL, Tests: "pm.test('x', () => {})"}}, Count: 50, Parallel: 5})
	if err != nil {
		t.Fatal(err)
	}
	if s.Done != 50 || s.Errors != 5 || s.Codes["200"] != 45 || s.Codes["500"] != 5 || s.Running || s.P95 < s.P50 || len(s.Series) != 50 {
		t.Fatalf("stats: %+v", s)
	}
	if _, err := a.HTTPLoadTest(HTTPLoadRequest{Count: 0}); err == nil {
		t.Fatal("0 requests accepted")
	}
}
