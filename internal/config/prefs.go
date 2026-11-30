package config

import (
	"fmt"
	"reflect"
	"strconv"
)

// Pref is one preference that "Reset to default settings" can put back: the settings key, the
// words the user knows it by and the page it lives on. Sessions, accounts, passwords, folders,
// buttons, snippets, device types, paths, teams, sync and AI keys are not preferences: they are never
// listed and never reset.
type Pref struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Group string `json:"group"`
}

// PrefDiff is a preference whose value is not the default.
type PrefDiff struct {
	Pref
	Current string `json:"current"`
	Default string `json:"default"`
}

// Prefs are the preferences, in the order of the settings pages.
var Prefs = []Pref{
	{"theme", "Theme", "Appearance"}, {"language", "Language", "Appearance"}, {"style", "Style", "Appearance"},
	{"uiFont", "Interface font", "Appearance"}, {"uiFontSize", "Interface text size", "Appearance"},
	{"fontFamily", "Terminal font", "Appearance"}, {"fontSize", "Terminal font size", "Appearance"}, {"lineHeight", "Terminal line spacing", "Appearance"},
	{"iconStyle", "Icons", "Appearance"}, {"iconFinish", "Folder and file icons", "Appearance"}, {"folderColors", "Folder colours", "Appearance"},
	{"compactRows", "Compact Session Manager", "Appearance"}, {"quickButtons", "Start page buttons", "Appearance"},
	{"sessionEditor", "Session properties open in", "Appearance"}, {"mapLook", "Network map look", "Appearance"},
	{"accentColor", "Accent colour", "Appearance"}, {"highlightStyle", "Keyword highlighting style", "Appearance"},

	{"showSessionManager", "Session Manager shown", "Layout"}, {"sessionManagerRight", "Session Manager on the right", "Layout"},
	{"autoHideSessions", "Fold the Session Manager on NetBench, API, Syslog and SNMP tabs", "Layout"},
	{"autoHideSessionsIdle", "Hide the Session Manager when it is not used for 10 seconds", "Layout"},
	{"showHomeCards", "Favourites and Recent cards on the start page", "Layout"},
	{"showButtonBar", "Button bar shown", "Layout"}, {"showCommandWindow", "Command Window shown", "Layout"},
	{"showConnectBar", "Connect bar shown", "Layout"}, {"inWindowMenu", "Menu bar inside the window", "Layout"},
	{"hideTerminalBar", "Hide the bar under SSH, Telnet and local tabs", "Layout"},

	{"terminalScheme", "Terminal colour scheme", "Terminal"}, {"forceTerminalScheme", "Global scheme wins over session schemes", "Terminal"},
	{"cursorStyle", "Cursor", "Terminal"}, {"cursorBlink", "Cursor blinks", "Terminal"}, {"scrollback", "Scrollback lines", "Terminal"},
	{"copyOnSelect", "Copy on select", "Terminal"}, {"rightClickPaste", "Right click pastes", "Terminal"},
	{"pasteLineDelayMs", "Delay between pasted lines (ms)", "Terminal"}, {"keywordsOn", "Keyword highlighting", "Terminal"},
	{"defaultKeywordSet", "Default keyword set", "Terminal"},
	{"suggestKey", "Command suggestions key", "Terminal"}, {"suggestNoLibrary", "Suggestions without the Command Library", "Terminal"},
	{"suggestUntyped", "Suggestions for sessions without a device type", "Terminal"},

	{"confirmClose", "Confirm before closing", "Behaviour"}, {"confirmPaste", "Confirm multi-line paste", "Behaviour"},
	{"quickConnectSave", "Quick Connect saves the session", "Behaviour"},
	{"noMoveConfirm", "Moving sessions does not ask", "Behaviour"}, {"noDeleteConfirm", "Deleting sessions does not ask", "Behaviour"},
	{"restoreTabs", "Reopen the tabs at start", "Behaviour"}, {"recordHistory", "Record the command history", "Behaviour"},
	{"acceptChangedHostKeys", "Accept a changed SSH host key", "Behaviour"}, {"keepAwake", "Keep the computer awake while busy", "Behaviour"},
	{"recordSessions", "Record every connection", "Behaviour"}, {"recordKeepDays", "Days to keep recordings", "Behaviour"},
	{"showReachability", "Reachability dots in the Session Manager", "Behaviour"},
	{"sftpCwdAuto", "SFTP: turn on folder reporting", "Behaviour"}, {"sftpFollowTerminal", "SFTP follows the terminal folder", "Behaviour"},
	{"sftpFollowUser", "SFTP browses as the terminal's user", "Behaviour"},
	{"nameAfterDevice", "Name sessions after devices", "Behaviour"}, {"nameFormat", "Device name format", "Behaviour"},
	{"smartCardPinEachTime", "Smart card PIN for every login", "Behaviour"},
	{"updateChannel", "Update channel", "Behaviour"}, {"updateOnStart", "Check for updates at start", "Behaviour"},
	{"labEventsShow", "NetBench Events shown", "Behaviour"}, {"labEventsKeepDays", "Days of NetBench Events kept", "Behaviour"},
	{"labDupMode", "Duplicate Several", "Behaviour"},
}

// prefFields maps a settings key to its field.
func prefFields() map[string]int {
	t := reflect.TypeOf(Settings{})
	m := map[string]int{}
	for i := 0; i < t.NumField(); i++ {
		tag := t.Field(i).Tag.Get("json")
		for j := 0; j < len(tag); j++ {
			if tag[j] == ',' {
				tag = tag[:j]
				break
			}
		}
		if tag != "" && tag != "-" {
			m[tag] = i
		}
	}
	return m
}

// prefShow is a value in words: On / Off, a number, the text, or "default" for an empty one.
func prefShow(v reflect.Value) string {
	switch v.Kind() {
	case reflect.Ptr: // *bool: nil = on
		if v.IsNil() {
			return "On"
		}
		return prefShow(v.Elem())
	case reflect.Bool:
		if v.Bool() {
			return "On"
		}
		return "Off"
	case reflect.Int, reflect.Int64:
		return strconv.FormatInt(v.Int(), 10)
	case reflect.Float64:
		return strconv.FormatFloat(v.Float(), 'f', -1, 64)
	case reflect.String:
		if v.String() == "" {
			return "default"
		}
		return v.String()
	}
	return fmt.Sprint(v.Interface())
}

// PrefDiffs are the preferences of s that are not the defaults, in the order of Prefs.
func PrefDiffs(s, def Settings) []PrefDiff {
	idx := prefFields()
	cv, dv := reflect.ValueOf(s), reflect.ValueOf(def)
	var out []PrefDiff
	for _, p := range Prefs {
		i, ok := idx[p.Key]
		if !ok {
			continue
		}
		c, d := prefShow(cv.Field(i)), prefShow(dv.Field(i))
		if c == d {
			continue
		}
		out = append(out, PrefDiff{Pref: p, Current: c, Default: d})
	}
	return out
}

// ResetPrefs puts the given preferences of s back to their defaults (a key that is not a preference is ignored).
func ResetPrefs(s *Settings, def Settings, keys []string) {
	idx := prefFields()
	allowed := map[string]bool{}
	for _, p := range Prefs {
		allowed[p.Key] = true
	}
	sv, dv := reflect.ValueOf(s).Elem(), reflect.ValueOf(def)
	for _, k := range keys {
		if i, ok := idx[k]; ok && allowed[k] {
			sv.Field(i).Set(dv.Field(i))
		}
	}
}

// Defaults of this Manager's data folder.
func (m *Manager) Defaults() Settings { return Defaults(m.dataDir) }
