package facts

import (
	"regexp"
	"strings"
)

// Cloud is what a switch's ExtremeCloud IQ agent (iqagent) reports: the cloud server it is set to and
// whether it is connected to it now.
type Cloud struct {
	// Server: the XIQ address (EXOS / Switch Engine) or Server Address (VOSS / Fabric Engine); "" none.
	Server string `json:"server,omitempty"`
	// Connected: EXOS Status "CONNECTED TO XIQ", VOSS Agent Oper State "connected".
	Connected bool `json:"connected"`
	// Found: the output had the agent's fields (false: the command is not known or failed).
	Found bool `json:"found"`
}

// CloudCommand shows the iqagent of a family ("" when the family has none).
func CloudCommand(fam string) string {
	switch fam {
	case "exos":
		return "show iqagent"
	case "voss":
		return "show application iqagent"
	}
	return ""
}

var (
	exosXIQ    = regexp.MustCompile(`(?mi)^\s*XIQ Address\s+(\S+)`)
	exosStatus = regexp.MustCompile(`(?mi)^\s*Status\s+(\S.*?)\s*$`)
	vossServer = regexp.MustCompile(`(?mi)^\s*Server Address\s*:\s*(\S*)`)
	vossOper   = regexp.MustCompile(`(?mi)^\s*Agent Oper State\s*:\s*(\S+)`)
)

// ParseCloud reads the output of CloudCommand(fam). EXOS / Switch Engine: XIQ Address, and Status
// "CONNECTED TO XIQ" is connected (anything else is not); VOSS / Fabric Engine: Server Address, and
// Agent Oper State "connected" is connected.
func ParseCloud(fam, text string) Cloud {
	var c Cloud
	switch fam {
	case "exos":
		if m := exosXIQ.FindStringSubmatch(text); m != nil {
			c.Found, c.Server = true, m[1]
		}
		if m := exosStatus.FindStringSubmatch(text); m != nil {
			c.Found = true
			st := strings.ToUpper(m[1])
			c.Connected = strings.Contains(st, "CONNECTED TO XIQ") && !strings.Contains(st, "NOT CONNECTED") && !strings.Contains(st, "DISCONNECTED")
		}
	case "voss":
		if m := vossServer.FindStringSubmatch(text); m != nil {
			c.Found, c.Server = true, m[1]
		}
		if m := vossOper.FindStringSubmatch(text); m != nil {
			c.Found = true
			c.Connected = strings.EqualFold(m[1], "connected")
		}
	}
	switch strings.ToLower(c.Server) {
	case "none", "-", "n/a", "0.0.0.0", "::", "(none)", "not configured":
		c.Server = ""
	}
	if c.Server == "" {
		c.Connected = false
	}
	return c
}
