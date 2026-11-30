package apiclient

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// An answer without headers (the request failed before the server answered) has empty lists, not null:
// the window counts them.
func TestFailedAnswerHasEmptyLists(t *testing.T) {
	res := Send(context.Background(), Request{Method: "GET", URL: "http://127.0.0.1:1/never"}, &Target{})
	if res.Error == "" {
		t.Fatal("expected an error")
	}
	b, _ := json.Marshal(res)
	if strings.Contains(string(b), `"headers":null`) || strings.Contains(string(b), `"reqHeaders":null`) {
		t.Fatalf("null lists in %s", b)
	}
	res = Run(context.Background(), Request{Method: "GET", URL: "http://127.0.0.1:1/never"}, &Target{})
	b, _ = json.Marshal(res)
	if strings.Contains(string(b), `"headers":null`) {
		t.Fatalf("null headers from Run: %s", b)
	}
}
