package app

import (
	"strings"
	"testing"

	"github.com/termwright/termwright/internal/config"
	"github.com/termwright/termwright/internal/session"
)

const specV1 = `openapi: 3.0.3
info: {title: Lab API, version: "1.0"}
paths:
  /vlans:
    get: {summary: List VLANs, tags: [vlans], responses: {"200": {description: ok}}}
`

func TestHTTPSpecs(t *testing.T) {
	dir := t.TempDir()
	cfg, err := config.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	st, _ := session.NewStore(dir + "/Sessions")
	a := &App{cfg: cfg, store: st}
	c, err := a.HTTPImport(specV1, "", "")
	if err != nil {
		t.Fatal(err)
	}
	l := a.HTTPSpecs()
	if len(l) != 1 || l[0].Name != "Lab API" || l[0].Collection != c.ID || l[0].Operations != 1 || l[0].Version != "1.0" {
		t.Fatalf("specs: %+v", l)
	}
	// a change the person made to the request is kept; a new operation is added
	c.Requests[0].Tests = "pm.test('x', () => {})"
	if _, err := a.httpStore().Save(c); err != nil {
		t.Fatal(err)
	}
	v2 := specV1 + "  /vlans/{id}:\n    delete: {summary: Delete a VLAN, tags: [vlans], responses: {\"204\": {description: gone}}}\n"
	v, err := a.HTTPSaveSpec(l[0].ID, v2)
	if err != nil || len(v.Ops) != 2 || v.Spec.Collection != c.ID {
		t.Fatal(err, v)
	}
	msg, err := a.HTTPSpecSync(l[0].ID)
	if err != nil || !strings.Contains(msg, "Added 1") {
		t.Fatal(err, msg)
	}
	c2, _ := a.httpStore().Find(c.ID)
	if len(c2.Requests) != 2 || c2.Requests[0].Tests == "" {
		t.Fatalf("%+v", c2.Requests)
	}
	if msg, _ := a.HTTPSpecSync(l[0].ID); !strings.Contains(msg, "already") {
		t.Fatal(msg)
	}
	if _, err := a.HTTPSaveSpec(l[0].ID, "not: a spec"); err == nil {
		t.Fatal("a non-spec was saved")
	}
	if err := a.HTTPDeleteSpec(l[0].ID); err != nil || len(a.HTTPSpecs()) != 0 {
		t.Fatal(err)
	}
	if _, err := a.httpStore().Find(c.ID); err != nil {
		t.Fatal("the collection went with the spec")
	}
}

func TestSpecFlowParse(t *testing.T) {
	ans := "Here:\n```json\n{\"requests\":[{\"name\":\"Create a VLAN\",\"method\":\"post\",\"url\":\"{{baseUrl}}/vlans\",\"body\":\"{\\\"id\\\": 10}\",\"tests\":\"pm.test('201', () => pm.response.to.have.status(201)); pm.collectionVariables.set('vlans_id', pm.response.json().id);\"}," +
		"{\"name\":\"Get it\",\"method\":\"GET\",\"url\":\"{{baseUrl}}/vlans/{{vlans_id}}\",\"body\":{\"x\":1},\"tests\":\"pm.test('200', () => {})\"},{\"name\":\"no url\"}]}\n```"
	r, err := specFlowParse(ans, "vlans")
	if err != nil || len(r) != 2 || r[0].Method != "POST" || r[0].Body.Mode != "json" || r[0].Folder != "vlans" || !strings.Contains(r[1].Body.Raw, `"x": 1`) {
		t.Fatal(err, r)
	}
	if _, err := specFlowParse("no json here", "x"); err == nil {
		t.Fatal("bad answer accepted")
	}
	sys, user := aiPrompt(AIRequest{Kind: "apiflow", DeviceType: "vlans", Text: "paths: {}"}, "paths: {}")
	if !strings.Contains(sys, "collectionVariables") || !strings.Contains(user, "The group: vlans") {
		t.Fatal(sys, user)
	}
}
