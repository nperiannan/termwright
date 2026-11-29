package apiclient

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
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

func TestSpecSubset(t *testing.T) {
	doc := `openapi: 3.0.3
info: {title: T, version: "1"}
paths:
  /vlans:
    post: {tags: [vlans], requestBody: {content: {application/json: {schema: {$ref: '#/components/schemas/Vlan'}}}}, responses: {"201": {description: ok}}}
  /ports:
    get: {tags: [ports], responses: {"200": {description: ok}}}
components:
  schemas:
    Vlan: {type: object, properties: {id: {type: integer}, tag: {$ref: '#/components/schemas/Tag'}}}
    Tag: {type: string}
    Port: {type: object}
`
	s, n, err := SpecSubset(doc, "vlans")
	if err != nil || n != 1 || !strings.Contains(s, "/vlans") || strings.Contains(s, "/ports") || !strings.Contains(s, "Tag:") || strings.Contains(s, "Port:") {
		t.Fatalf("%v %d\n%s", err, n, s)
	}
	if tags := SpecTags(doc); len(tags) != 2 || tags[0].Operations != 1 {
		t.Fatal(tags)
	}
}
