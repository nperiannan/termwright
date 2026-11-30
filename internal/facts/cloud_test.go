package facts

import "testing"

const vossIQ = `************************************************************************************
                Command Execution Time: Mon Nov 30 13:43:05 2026 UTC
************************************************************************************
================================================================================
                                  IQAgent Info
================================================================================
Agent Admin State       : false
Agent Version           : 0.9.36
Agent Oper State        : disconnected
Server Address          : dl2r1.qa.xcloudiq.com
Server Address Origin   : Configured
Proxy Address           : 0.0.0.0
Proxy TCP Port          : 0
Proxy Username          : 
Serial Number           : AR032207Q-40016
`

const exosIQ = `----------------------------------  --------------------------------------------
State                               Enabled                                     
Active VR                           VR-Mgmt                                     
User VR                             VR-Mgmt                                     
XIQ Address                         dl2r1.qa.xcloudiq.com                       
Serial Number                       AR042205Q-40009                             
----------------------------------  --------------------------------------------
Status                              CONNECTED TO XIQ                            
Version                             1.9.45                                      
Last Onboard Time                   09:08:42 11 27 2026 UTC                     
----------------------------------  --------------------------------------------
Last Health Status                  SUCCESS                                     
Last Poll Status                    SUCCESS                                     
`

func TestParseCloud(t *testing.T) {
	cases := []struct {
		fam, text string
		want      Cloud
	}{
		{"voss", vossIQ, Cloud{Server: "dl2r1.qa.xcloudiq.com", Connected: false, Found: true}},
		{"voss", replace(vossIQ, ": disconnected", ": connected"), Cloud{Server: "dl2r1.qa.xcloudiq.com", Connected: true, Found: true}},
		{"voss", replace(vossIQ, ": dl2r1.qa.xcloudiq.com", ": 0.0.0.0"), Cloud{Found: true}},
		{"exos", exosIQ, Cloud{Server: "dl2r1.qa.xcloudiq.com", Connected: true, Found: true}},
		{"exos", replace(exosIQ, "CONNECTED TO XIQ", "NOT CONNECTED TO XIQ"), Cloud{Server: "dl2r1.qa.xcloudiq.com", Found: true}},
		{"exos", replace(exosIQ, "CONNECTED TO XIQ", "DISCOVERING"), Cloud{Server: "dl2r1.qa.xcloudiq.com", Found: true}},
		{"exos", "% Invalid input detected at '^' marker.", Cloud{}},
	}
	for i, c := range cases {
		if got := ParseCloud(c.fam, c.text); got != c.want {
			t.Errorf("%d %s: got %+v, want %+v", i, c.fam, got, c.want)
		}
	}
	if CloudCommand("exos") != "show iqagent" || CloudCommand("voss") != "show application iqagent" || CloudCommand("cisco") != "" {
		t.Fatal("commands")
	}
}

func replace(s, a, b string) string {
	for i := 0; i+len(a) <= len(s); i++ {
		if s[i:i+len(a)] == a {
			return s[:i] + b + s[i+len(a):]
		}
	}
	panic("not found: " + a)
}
