package apiclient

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// Spec is an imported OpenAPI / Swagger document, kept as it was given, and the collection made from it.
type Spec struct {
	ID         string `json:"id"`
	Name       string `json:"name"`              // its title
	Version    string `json:"version,omitempty"` // info.version
	Kind       string `json:"kind"`              // "OpenAPI 3.0.3", "Swagger 2.0"
	Format     string `json:"format"`            // yaml or json
	Collection string `json:"collection,omitempty"`
	Imported   string `json:"imported"` // RFC 3339
	Updated    string `json:"updated,omitempty"`
	Operations int    `json:"operations"`
}

// SpecOp is one operation of a spec (for its list of endpoints).
type SpecOp struct {
	Method string `json:"method"`
	Path   string `json:"path"`
	Name   string `json:"name"`
	Folder string `json:"folder,omitempty"`
}

// SpecStore keeps specs in Dir: <id>.json (the facts) and <id>.<format> (the document).
type SpecStore struct{ Dir string }

// IsSpec: the text is an OpenAPI or Swagger document.
func IsSpec(text string) bool {
	var doc map[string]any
	if yaml.Unmarshal([]byte(strings.TrimSpace(text)), &doc) != nil || doc == nil {
		return false
	}
	return doc["openapi"] != nil || doc["swagger"] != nil
}

// ParseSpec reads a document's facts and operations.
func ParseSpec(text string) (Spec, []SpecOp, error) {
	var doc map[string]any
	t := strings.TrimSpace(text)
	if err := yaml.Unmarshal([]byte(t), &doc); err != nil || doc == nil || (doc["openapi"] == nil && doc["swagger"] == nil) {
		return Spec{}, nil, errors.New("not an OpenAPI or Swagger document")
	}
	s := Spec{Format: "yaml"}
	if strings.HasPrefix(t, "{") {
		s.Format = "json"
	}
	if v := doc["openapi"]; v != nil {
		s.Kind = fmt.Sprint("OpenAPI ", v)
	} else {
		s.Kind = fmt.Sprint("Swagger ", doc["swagger"])
	}
	if info, ok := doc["info"].(map[string]any); ok {
		s.Name, _ = info["title"].(string)
		if v := info["version"]; v != nil {
			s.Version = fmt.Sprint(v)
		}
	}
	c, err := Import(t, "")
	if err != nil {
		return s, nil, err
	}
	if s.Name == "" {
		s.Name = c.Name
	}
	ops := make([]SpecOp, 0, len(c.Requests))
	for _, r := range c.Requests {
		ops = append(ops, SpecOp{Method: r.Method, Path: r.URL, Name: r.Name, Folder: r.Folder})
	}
	s.Operations = len(ops)
	return s, ops, nil
}

func (st SpecStore) meta(id string) string { return realName(st.Dir, id+".json") }

// List the specs by name.
func (st SpecStore) List() []Spec {
	ents, _ := os.ReadDir(st.Dir)
	var out []Spec
	for _, e := range ents {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") || strings.Contains(e.Name(), ".spec.") {
			continue
		}
		b, err := os.ReadFile(filepath.Join(st.Dir, e.Name()))
		var s Spec
		if err != nil || json.Unmarshal(b, &s) != nil || s.ID == "" {
			continue
		}
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	return out
}

// Get a spec and its document.
func (st SpecStore) Get(id string) (Spec, string, error) {
	if id == "" || idClean.MatchString(id) || strings.HasPrefix(id, ".") {
		return Spec{}, "", fmt.Errorf("bad spec id %q", id)
	}
	b, err := os.ReadFile(st.meta(id))
	if err != nil {
		return Spec{}, "", fmt.Errorf("no spec %s", id)
	}
	var s Spec
	if err := json.Unmarshal(b, &s); err != nil {
		return s, "", err
	}
	doc, err := os.ReadFile(filepath.Join(st.Dir, s.ID+".spec."+s.Format))
	return s, string(doc), err
}

// Save the document (a new spec when id is ""); its facts are read from the text.
func (st SpecStore) Save(id, text, collection string) (Spec, error) {
	s, _, err := ParseSpec(text)
	if err != nil {
		return s, err
	}
	if err := os.MkdirAll(st.Dir, 0o700); err != nil {
		return s, err
	}
	now := time.Now().UTC().Format(time.RFC3339)
	if id != "" {
		old, _, err := st.Get(id)
		if err != nil {
			return s, err
		}
		s.ID, s.Imported, s.Updated = old.ID, old.Imported, now
		if collection == "" {
			collection = old.Collection
		}
		if old.Format != s.Format {
			_ = os.Rename(filepath.Join(st.Dir, old.ID+".spec."+old.Format), filepath.Join(st.Dir, old.ID+".spec."+old.Format+".old"))
		}
	} else {
		base := strings.Trim(idClean.ReplaceAllString(strings.ToLower(s.Name), "-"), "-")
		if base == "" {
			base = "spec"
		}
		s.ID = base
		for i := 2; ; i++ {
			if _, err := os.Stat(filepath.Join(st.Dir, s.ID+".json")); err != nil {
				break
			}
			s.ID = fmt.Sprintf("%s-%d", base, i)
		}
		s.Imported = now
	}
	s.Collection = collection
	if err := os.WriteFile(filepath.Join(st.Dir, s.ID+".spec."+s.Format), []byte(text), 0o600); err != nil {
		return s, err
	}
	b, _ := json.MarshalIndent(s, "", "  ")
	return s, os.WriteFile(filepath.Join(st.Dir, s.ID+".json"), b, 0o600)
}

// Delete a spec (its collection is kept); the files are renamed *.deleted, not removed.
func (st SpecStore) Delete(id string) error {
	s, _, err := st.Get(id)
	if err != nil {
		return err
	}
	for _, f := range []string{s.ID + ".json", s.ID + ".spec." + s.Format} {
		p := filepath.Join(st.Dir, f)
		if err := os.Rename(p, p+".deleted"); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}

// MergeRequests adds to c the requests of fresh that c does not have yet (same method, URL and folder):
// the requests already there, with their changes, scripts and examples, are kept as they are.
func MergeRequests(c Collection, fresh []Request) (Collection, int) {
	key := func(r Request) string { return strings.ToUpper(r.Method) + " " + r.URL + " " + r.Folder }
	have := map[string]bool{}
	for _, r := range c.Requests {
		have[key(r)] = true
	}
	n := 0
	for _, r := range fresh {
		if !have[key(r)] {
			r.ID = ""
			c.Requests = append(c.Requests, r)
			have[key(r)] = true
			n++
		}
	}
	return c, n
}
