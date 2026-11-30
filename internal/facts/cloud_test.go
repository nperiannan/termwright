package facts

import (
	"strings"
	"testing"
)

const vossIQ = `================================================================================
                                  IQAgent Info
================================================================================
Agent Admin State       : false
Agent Version           : 0.9.36
Agent Oper State        : disconnected
Server Address          : dl2r1.qa.xcloudiq.com
Server Address Origin   : Configured
Proxy Address           : 0.0.0.0
Serial Number           : AR032207Q-40016
`

const exosIQ = `----------------------------------  --------------------------------------------
State                               Enabled                                     
XIQ Address                         dl2r1.qa.xcloudiq.com                       
----------------------------------  --------------------------------------------
Status                              CONNECTED TO XIQ                            
Last Health Status                  SUCCESS                                     
`

// The patterns the team server starts with for EXOS / Switch Engine and VOSS / Fabric Engine.
const (
	exosServer, exosConn = `^\s*XIQ Address\s+(\S+)`, `^\s*Status\s+CONNECTED TO XIQ\s*$`
	vossServer, vossConn = `^\s*Server Address\s*:\s*(\S*)`, `^\s*Agent Oper State\s*:\s*connected\s*$`
)

func TestParseCloudWith(t *testing.T) {
	cases := []struct {
		text, srv, conn string
		server          string
		connected       bool
		found           bool
	}{
		{vossIQ, vossServer, vossConn, "dl2r1.qa.xcloudiq.com", false, true},
		{strings.Replace(vossIQ, ": disconnected", ": connected", 1), vossServer, vossConn, "dl2r1.qa.xcloudiq.com", true, true},
		{strings.Replace(vossIQ, ": dl2r1.qa.xcloudiq.com", ": 0.0.0.0", 1), vossServer, vossConn, "", false, true},
		{exosIQ, exosServer, exosConn, "dl2r1.qa.xcloudiq.com", true, true},
		{strings.Replace(exosIQ, "CONNECTED TO XIQ", "NOT CONNECTED TO XIQ", 1), exosServer, exosConn, "dl2r1.qa.xcloudiq.com", false, true},
		{"% Invalid input detected at '^' marker.", exosServer, exosConn, "", false, false},
	}
	for i, c := range cases {
		got, err := ParseCloudWith(c.text, c.srv, c.conn)
		if err != nil || got.Server != c.server || got.Connected != c.connected || got.Found != c.found {
			t.Errorf("%d: %+v %v", i, got, err)
		}
	}
	if c, _ := ParseCloudWith(exosIQ, exosServer, exosConn); c.ServerLine != 2 || c.ConnLine != 4 {
		t.Errorf("lines %+v", c)
	}
	if _, err := ParseCloudWith("x", "(", ""); err == nil {
		t.Error("a bad pattern must say so")
	}
}
