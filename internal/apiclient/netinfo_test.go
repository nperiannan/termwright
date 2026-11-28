package apiclient

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSendNetInfo(t *testing.T) {
	s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("ok")) }))
	defer s.Close()
	res := Send(context.Background(), Request{Method: "GET", URL: s.URL}, &Target{Insecure: true})
	if res.Error != "" || res.Net == nil {
		t.Fatalf("no net info: %+v", res)
	}
	n := res.Net
	if n.Remote == "" || n.TLS == "" || n.Cipher == "" || n.CertExpires == "" {
		t.Fatalf("net info incomplete: %+v", n)
	}
}
