package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/termwright/termwright/internal/apiclient"
)

// HTTPSpecTags lists a spec's operation groups (tags) with their counts.
func (a *App) HTTPSpecTags(id string) ([]apiclient.SpecTag, error) {
	_, text, err := a.httpSpecStore().Get(id)
	if err != nil {
		return nil, err
	}
	return apiclient.SpecTags(text), nil
}

var jsonBlock = regexp.MustCompile("(?s)```(?:json)?\\s*\\n(.*?)```")

// specFlowParse reads the AI's answer: {"requests":[...]} into requests in the tag's folder.
func specFlowParse(answer, folder string) ([]apiclient.Request, error) {
	t := answer
	if m := jsonBlock.FindStringSubmatch(answer); m != nil {
		t = m[1]
	} else if i, j := strings.Index(answer, "{"), strings.LastIndex(answer, "}"); i >= 0 && j > i {
		t = answer[i : j+1]
	}
	var out struct {
		Requests []struct {
			Name      string          `json:"name"`
			Method    string          `json:"method"`
			URL       string          `json:"url"`
			Headers   []apiclient.KV  `json:"headers"`
			Body      json.RawMessage `json:"body"`
			PreScript string          `json:"preScript"`
			Tests     string          `json:"tests"`
		} `json:"requests"`
	}
	if err := json.Unmarshal([]byte(t), &out); err != nil {
		return nil, fmt.Errorf("the AI's answer is not the expected JSON: %v", err)
	}
	var reqs []apiclient.Request
	for _, x := range out.Requests {
		if strings.TrimSpace(x.URL) == "" {
			continue
		}
		r := apiclient.Request{Name: x.Name, Method: strings.ToUpper(strings.TrimSpace(x.Method)), URL: strings.TrimSpace(x.URL), Folder: folder,
			Headers: x.Headers, PreScript: x.PreScript, Tests: x.Tests}
		if r.Method == "" {
			r.Method = "GET"
		}
		// the body may come as a JSON string (as asked) or as an object
		var raw string
		if len(x.Body) > 0 && x.Body[0] == '"' {
			_ = json.Unmarshal(x.Body, &raw)
		} else if len(x.Body) > 0 && string(x.Body) != "null" {
			var v any
			if json.Unmarshal(x.Body, &v) == nil {
				b, _ := json.MarshalIndent(v, "", "  ")
				raw = string(b)
			}
		}
		if strings.TrimSpace(raw) != "" {
			r.Body = apiclient.Body{Mode: "json", Raw: raw}
		}
		reqs = append(reqs, r)
	}
	if len(reqs) == 0 {
		return nil, errors.New("the AI wrote no requests")
	}
	return reqs, nil
}

// HTTPSpecFlow has the AI write the test flow of one group of a spec (create, retrieve, list, update,
// delete and negative checks, with the ids chained between them). Nothing is saved.
func (a *App) HTTPSpecFlow(id, tag, extra string) ([]apiclient.Request, error) {
	_, text, err := a.httpSpecStore().Get(id)
	if err != nil {
		return nil, err
	}
	sub, _, err := apiclient.SpecSubset(text, tag)
	if err != nil {
		return nil, err
	}
	group := tag
	if group == "" {
		group = "operations without a tag"
	}
	ans, err := a.AIAsk(AIRequest{Kind: "apiflow", Text: sub, Question: extra, DeviceType: group, Protocol: "HTTP"})
	if err != nil {
		return nil, err
	}
	folder := tag
	if folder == "" {
		folder = "General"
	}
	return specFlowParse(ans.Text, folder)
}

// HTTPSpecFlowSave saves test-flow requests as a new collection with the spec's variables (baseUrl and the path parameters).
func (a *App) HTTPSpecFlowSave(id, name string, reqs []apiclient.Request) (apiclient.Collection, error) {
	s, text, err := a.httpSpecStore().Get(id)
	if err != nil {
		return apiclient.Collection{}, err
	}
	if len(reqs) == 0 {
		return apiclient.Collection{}, errors.New("no requests")
	}
	c, err := apiclient.Import(text, s.Name)
	if err != nil {
		return c, err
	}
	if name = strings.TrimSpace(name); name == "" {
		name = s.Name + " - tests"
	}
	c.ID, c.Name, c.Requests = "", name, nil
	for _, r := range reqs {
		r.ID = ""
		c.Requests = append(c.Requests, r)
	}
	if old, err := a.httpStore().Find(s.Collection); err == nil && old.Session != "" {
		c.Session = old.Session
	}
	return a.httpStore().Save(c)
}
