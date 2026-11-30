package team

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/termwright/termwright/internal/clirun"
)

// The cloud status: the environments table names the server address; opening a device reads it, with a
// notice for whoever opened it; every member gets it in the status; EXOS and VOSS outputs are read their
// own way; Read Cloud Status Now reads every device; members' pushes cannot set or wipe it.
func TestCloudStatus(t *testing.T) {
	s, code, ts := start(t)
	ctx := context.Background()
	anon := NewClient(addr(ts), s.Fingerprint(), "")
	own, _ := anon.Join(ctx, JoinRequest{OwnerCode: code, Name: "Owner"})
	oc := NewClient(addr(ts), s.Fingerprint(), own.Token)
	var mu sync.Mutex
	exosState, lastUser, exosReads := "CONNECTED TO XIQ", "", 0
	s.mu.Lock()
	s.startedAt = time.Now().Add(-time.Hour) // not just started: notices are given
	s.runCLI = func(_ context.Context, t clirun.Target, paging string, cmds []string) ([]string, string, error) {
		mu.Lock()
		defer mu.Unlock()
		switch strings.Join(cmds, "|") {
		case "show iqagent":
			exosReads++
			return []string{"XIQ Address                         dl2r1.qa.xcloudiq.com\nStatus                              " + exosState + "\nLast Health Status                  SUCCESS\n"}, "SHA256:k", nil
		case "show application iqagent":
			return []string{"Agent Oper State        : disconnected\nServer Address          : dl3r2.qa.xcloudiq.com\n"}, "SHA256:v", nil
		case "show aruba-central":
			lastUser = t.User
			return []string{"Location : central.example.com\nConnection State : Connected\n"}, "SHA256:c", nil
		}
		return []string{""}, "SHA256:k", nil
	}
	s.mu.Unlock()
	wait := func() {
		for i := 0; i < 300; i++ {
			s.mu.Lock()
			r := s.cloud.Running || s.facts.Running
			s.mu.Unlock()
			if !r {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatal("still reading")
	}
	if err := oc.SaveDevices(ctx, []Device{{Name: "se-1", Host: "10.0.0.1", Protocol: "SSH2", DeviceType: "EXOS"}, {Name: "fe-1", Host: "10.0.0.2", Protocol: "SSH2", DeviceType: "VOSS"}}); err != nil {
		t.Fatal(err)
	}
	wait()
	// opening the EXOS switch reads it with the check the server starts with, with a notice
	if err := oc.Presence(ctx, []DeviceRef{{Host: "10.0.0.1", Port: 22, Protocol: "SSH2", Since: "2026-11-30T10:00:00Z"}}); err != nil {
		t.Fatal(err)
	}
	wait()
	st, err := oc.Status(ctx, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(st.Cloud) != 1 || st.Cloud[0].Device.Host != "10.0.0.1" || st.Cloud[0].State != "connected" || st.Cloud[0].Server != "dl2r1.qa.xcloudiq.com" || st.Cloud[0].LastConnected == "" {
		t.Fatalf("cloud %+v", st.Cloud)
	}
	found := false
	for _, n := range st.Notes {
		found = found || strings.Contains(n.Text, "se-1 is connected to dl2r1.qa.xcloudiq.com")
	}
	if !found {
		t.Fatalf("notes %+v", st.Notes)
	}
	// closed and opened again at once: not read again (read moments ago), and no second notice
	_ = oc.Presence(ctx, nil)
	_ = oc.Presence(ctx, []DeviceRef{{Host: "10.0.0.1", Port: 22, Protocol: "SSH2", Since: "2026-11-30T10:05:00Z"}})
	wait()
	st, _ = oc.Status(ctx, 0, 0)
	mu.Lock()
	reads := exosReads
	mu.Unlock()
	n := 0
	for _, x := range st.Notes {
		if strings.Contains(x.Text, "se-1 is connected") {
			n++
		}
	}
	if reads != 1 || n != 0 { // read once (when opened); the first notice was delivered above
		t.Fatalf("reads %d notices %d", reads, n)
	}
	// just after the server started: a device opened is read, without a notice (Termwright reports the
	// tabs everyone still has open again)
	s.mu.Lock()
	s.startedAt = time.Now()
	s.mu.Unlock()
	_ = oc.Presence(ctx, []DeviceRef{{Host: "10.0.0.1", Port: 22, Protocol: "SSH2", Since: "2026-11-30T10:05:00Z"}, {Host: "10.0.0.2", Port: 22, Protocol: "SSH2", Since: "2026-11-30T10:06:00Z"}})
	wait()
	st, _ = oc.Status(ctx, 0, 0)
	s.mu.Lock()
	feRead := s.st.Inventory[1].Cloud != nil
	s.startedAt = time.Now().Add(-time.Hour)
	s.mu.Unlock()
	for _, x := range st.Notes {
		if strings.Contains(x.Text, "fe-1") {
			t.Fatalf("a notice just after the start: %q", x.Text)
		}
	}
	if !feRead {
		t.Fatal("fe-1 was not read when opened")
	}
	// Read Now: both; the VOSS one is set to a server and not connected; the EXOS one is not connected now
	// and keeps when it last was
	mu.Lock()
	exosState = "NOT CONNECTED TO XIQ"
	mu.Unlock()
	var rr struct{ Started int }
	if err := oc.call(ctx, "POST", "/api/admin/cloud/read", map[string]any{}, &rr); err != nil || rr.Started != 2 {
		t.Fatal(err, rr)
	}
	wait()
	s.mu.Lock()
	se, fe := *s.st.Inventory[0].Cloud, *s.st.Inventory[1].Cloud
	s.mu.Unlock()
	if se.State != "disconnected" || se.LastConnected == "" || fe.State != "disconnected" || fe.Server != "dl3r2.qa.xcloudiq.com" || fe.LastConnected != "" {
		t.Fatalf("after read now %+v %+v", se, fe)
	}
	// a check of the owner's own for another device type, with a login for it; the test box reads a device
	var cs CloudSettings
	chk := CloudCheck{Types: "ArubaOS-CX", Command: "show aruba-central", Server: `Location\s*:\s*(\S+)`, Connected: `Connection State\s*:\s*Connected`}
	if err := oc.call(ctx, "POST", "/api/admin/cloud", CloudSettings{Checks: append(append([]CloudCheck{}, DefaultCloudChecks...), chk), OnTake: false, Every: 0}, &cs); err != nil {
		t.Fatal(err)
	}
	if len(cs.Checks) != 3 || cs.Defaults || cs.OnTake || cs.Every != 0 || cs.Checks[2].ID == "" {
		t.Fatalf("settings %+v", cs)
	}
	if err := oc.call(ctx, "POST", "/api/admin/cloud", CloudSettings{Checks: []CloudCheck{{Types: "x", Command: "y", Server: `no group`}}}, &cs); err == nil || !strings.Contains(err.Error(), "( ) group") {
		t.Fatalf("a pattern without a group: %v", err)
	}
	var lv struct{ OK bool }
	if err := oc.call(ctx, "POST", "/api/admin/logins", map[string]any{"factsOnAdd": true, "typeLogins": []TypeLogin{{Types: "ArubaOS-CX", User: "admin", Password: "pw"}}}, &lv); err != nil {
		t.Fatal(err)
	}
	if err := oc.SaveDevices(ctx, []Device{{Name: "cx-1", Host: "10.0.0.3", Protocol: "SSH2", DeviceType: "ArubaOS-CX"}}); err != nil {
		t.Fatal(err)
	}
	wait()
	s.mu.Lock()
	cx := s.st.Inventory[2].ID
	s.mu.Unlock()
	var tr struct {
		Output string
		Cloud  struct {
			Server    string
			Connected bool
			ConnLine  int
		}
	}
	if err := oc.call(ctx, "POST", "/api/admin/cloud/test", map[string]any{"check": chk, "device": cx}, &tr); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	user := lastUser
	mu.Unlock()
	if tr.Cloud.Server != "central.example.com" || !tr.Cloud.Connected || tr.Cloud.ConnLine != 1 || user != "admin" {
		t.Fatalf("test %+v user %q", tr, user)
	}
	// pasted output, no device
	if err := oc.call(ctx, "POST", "/api/admin/cloud/test", map[string]any{"check": DefaultCloudChecks[1], "output": "Agent Oper State : connected\nServer Address : x.y\n"}, &tr); err != nil || tr.Cloud.Server != "x.y" || !tr.Cloud.Connected {
		t.Fatal(err, tr)
	}
	// back to the defaults
	if err := oc.call(ctx, "POST", "/api/admin/cloud", CloudSettings{Defaults: true, OnTake: true, Every: 60}, &cs); err != nil || !cs.Defaults || len(cs.Checks) != 2 || !cs.OnTake || cs.Every != 60 {
		t.Fatal(err, cs)
	}
	// editing a device keeps its cloud status (a push cannot set it)
	inv, _ := oc.Inventory(ctx, 0, 0)
	d := *inv.Devices[1]
	d.Description, d.Cloud = "edited", &DeviceCloud{State: "connected"}
	if err := oc.SaveDevices(ctx, []Device{d}); err != nil {
		t.Fatal(err)
	}
	s.mu.Lock()
	fe = *s.st.Inventory[1].Cloud
	s.mu.Unlock()
	if fe.State != "disconnected" {
		t.Fatalf("a push changed the cloud status %+v", fe)
	}
	// another address: the status of the old one is dropped (read again)
	d.Host = "10.0.0.22"
	if err := oc.SaveDevices(ctx, []Device{d}); err != nil {
		t.Fatal(err)
	}
	s.mu.Lock()
	gone := s.st.Inventory[1].Cloud == nil
	s.mu.Unlock()
	if !gone {
		t.Fatal("a new address kept the old cloud status")
	}
}

func TestCloudText(t *testing.T) {
	if cloudText("x", &DeviceCloud{State: "off"}) == "" || cloudText("x", &DeviceCloud{State: "connected", Err: "e"}) != "" ||
		cloudText("x", &DeviceCloud{State: "disconnected", Server: "a.b"}) != "☁ x is set to a.b but not connected" {
		t.Fatal("texts")
	}
}
