package app

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/termwright/termwright/internal/apiclient"
	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

func (a *App) httpSpecStore() apiclient.SpecStore {
	return apiclient.SpecStore{Dir: filepath.Join(a.cfg.DataDir(), "api", "specs")}
}

// HTTPSpecView is a spec with its document and operations.
type HTTPSpecView struct {
	Spec apiclient.Spec     `json:"spec"`
	Text string             `json:"text"`
	Ops  []apiclient.SpecOp `json:"ops"`
	Err  string             `json:"err,omitempty"` // the document does not read (after an edit)
}

// HTTPSpecs lists the imported OpenAPI / Swagger documents.
func (a *App) HTTPSpecs() []apiclient.Spec { return a.httpSpecStore().List() }

// HTTPSpec reads one spec, its document and operations.
func (a *App) HTTPSpec(id string) (HTTPSpecView, error) {
	s, text, err := a.httpSpecStore().Get(id)
	if err != nil {
		return HTTPSpecView{}, err
	}
	v := HTTPSpecView{Spec: s, Text: text}
	if _, ops, err := apiclient.ParseSpec(text); err != nil {
		v.Err = err.Error()
	} else {
		v.Ops = ops
	}
	return v, nil
}

// HTTPSaveSpec saves an edited document ("" id: a new spec, without a collection).
func (a *App) HTTPSaveSpec(id, text string) (HTTPSpecView, error) {
	s, err := a.httpSpecStore().Save(id, text, "")
	if err != nil {
		return HTTPSpecView{}, err
	}
	return a.HTTPSpec(s.ID)
}

// HTTPDeleteSpec deletes a spec (its collection is kept).
func (a *App) HTTPDeleteSpec(id string) error { return a.httpSpecStore().Delete(id) }

// HTTPSpecSync brings the spec's collection up to date: the operations it does not have yet are added
// (the requests already there keep their changes); without a collection, one is made.
func (a *App) HTTPSpecSync(id string) (string, error) {
	st := a.httpSpecStore()
	s, text, err := st.Get(id)
	if err != nil {
		return "", err
	}
	fresh, err := apiclient.Import(text, s.Name)
	if err != nil {
		return "", err
	}
	cs := a.httpStore()
	if c, err := cs.Find(s.Collection); s.Collection != "" && err == nil {
		c, n := apiclient.MergeRequests(c, fresh.Requests)
		if n == 0 {
			return fmt.Sprintf("%s already has every operation of %s.", c.Name, s.Name), nil
		}
		if _, err := cs.Save(c); err != nil {
			return "", err
		}
		return fmt.Sprintf("Added %d new operations to %s.", n, c.Name), nil
	}
	fresh.ID = ""
	c, err := cs.Save(fresh)
	if err != nil {
		return "", err
	}
	if _, err := st.Save(s.ID, text, c.ID); err != nil {
		return "", err
	}
	return fmt.Sprintf("Made the collection %s (%d requests).", c.Name, len(c.Requests)), nil
}

// HTTPSpecExport saves the document to a file the person chooses.
func (a *App) HTTPSpecExport(id string) (string, error) {
	s, text, err := a.httpSpecStore().Get(id)
	if err != nil {
		return "", err
	}
	p, err := wruntime.SaveFileDialog(a.ctx, wruntime.SaveDialogOptions{Title: "Export Spec", DefaultFilename: s.ID + "." + s.Format, CanCreateDirectories: true})
	if err != nil || p == "" {
		return "", err
	}
	return p, os.WriteFile(p, []byte(text), 0o600)
}
