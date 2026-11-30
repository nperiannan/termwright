package facts

import (
	"fmt"
	"regexp"
	"strings"
)

// Cloud is what a device's cloud connector (ExtremeCloud IQ agent, Aruba Central, …) reports: the cloud
// server it is set to and whether it is connected now. The command and patterns come from the team
// server's Cloud connector checks; nothing here knows a vendor.
type Cloud struct {
	// Server: the first ( ) group of the server pattern; "" when it found none, or none is set
	// (none, 0.0.0.0, - …).
	Server string `json:"server,omitempty"`
	// Connected: the connected pattern matched (only with a server).
	Connected bool `json:"connected"`
	// Found: one of the patterns matched (false: the command is not known, or failed).
	Found bool `json:"found"`
	// ServerLine and ConnLine: the 0-based lines of the output the patterns matched (-1 none), to show them.
	ServerLine int `json:"serverLine"`
	ConnLine   int `json:"connLine"`
}

// CloudPattern compiles a pattern of a check: lines are matched one by one (^ and $ are a line's start and
// end) and case does not matter, unless the pattern starts with its own (?flags).
func CloudPattern(p string) (*regexp.Regexp, error) {
	p = strings.TrimSpace(p)
	if p == "" {
		return nil, nil
	}
	if !strings.HasPrefix(p, "(?") {
		p = "(?mi)" + p
	}
	re, err := regexp.Compile(p)
	if err != nil {
		return nil, fmt.Errorf("the pattern %q: %w", p, err)
	}
	return re, nil
}

// ParseCloudWith reads a check's output: server is the pattern whose first ( ) group is the cloud server,
// connected the pattern that is found when it is connected now.
func ParseCloudWith(text, server, connected string) (Cloud, error) {
	c := Cloud{ServerLine: -1, ConnLine: -1}
	sre, err := CloudPattern(server)
	if err != nil {
		return c, err
	}
	cre, err := CloudPattern(connected)
	if err != nil {
		return c, err
	}
	text = strings.ReplaceAll(text, "\r\n", "\n")
	line := func(at int) int { return strings.Count(text[:at], "\n") }
	if sre != nil {
		if m := sre.FindStringSubmatchIndex(text); m != nil {
			c.Found, c.ServerLine = true, line(m[0])
			if len(m) >= 4 && m[2] >= 0 {
				c.Server = strings.TrimSpace(text[m[2]:m[3]])
			}
		}
	}
	if cre != nil {
		if m := cre.FindStringIndex(text); m != nil {
			c.Found, c.Connected, c.ConnLine = true, true, line(m[0])
		}
	}
	switch strings.ToLower(c.Server) {
	case "none", "-", "n/a", "0.0.0.0", "::", "(none)", "not configured", "\"\"":
		c.Server = ""
	}
	if c.Server == "" {
		c.Connected = false
	}
	return c, nil
}
