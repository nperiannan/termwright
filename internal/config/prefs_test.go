package config

import "testing"

func TestPrefsExistAndReset(t *testing.T) {
	idx := prefFields()
	seen := map[string]bool{}
	for _, p := range Prefs {
		if _, ok := idx[p.Key]; !ok {
			t.Errorf("%s is not a settings key", p.Key)
		}
		if seen[p.Key] {
			t.Errorf("%s twice", p.Key)
		}
		seen[p.Key] = true
	}
	for _, never := range []string{"sessionsDir", "buttons", "favorites", "snippets", "credentials", "masterHash", "deviceTypes", "teams", "ai", "folderDefaults", "environments", "syncFolder"} {
		if seen[never] {
			t.Errorf("%s must not be a preference", never)
		}
	}
	def := Defaults(t.TempDir())
	if d := PrefDiffs(def, def); len(d) != 0 {
		t.Fatalf("defaults differ from themselves: %v", d)
	}
	s := def
	no := false
	s.Theme, s.FontSize, s.CursorBlink, s.RecordHistory, s.ShowHomeCards = "dark", 18, false, &no, true
	s.Favorites, s.Buttons = []string{"a/b"}, nil
	got := PrefDiffs(s, def)
	if len(got) != 5 {
		t.Fatalf("%d differences: %v", len(got), got)
	}
	ResetPrefs(&s, def, []string{"theme", "recordHistory", "favorites", "buttons", "nope"}) // favorites and buttons are not preferences
	if s.Theme != "system" || s.RecordHistory != nil || s.FontSize != 18 || len(s.Favorites) != 1 || s.Buttons != nil {
		t.Fatalf("reset wrong: %+v", s.Theme)
	}
	if n := len(PrefDiffs(s, def)); n != 3 {
		t.Fatalf("%d left, want fontSize, cursorBlink and showHomeCards", n)
	}
}
