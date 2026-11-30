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
	exosState := "CONNECTED TO XIQ"
	s.mu.Lock()
	s.runCLI = func(_ context.Context, t clirun.Target, paging string, cmds []string) ([]string, string, error) {
		mu.Lock()
		defer mu.Unlock()
		switch strings.Join(cmds, "|") {
		case "show iqagent":
			return []string{"XIQ Address                         dl2r1.qa.xcloudiq.com\nStatus                              " + exosState + "\nLast Health Status                  SUCCESS\n"}, "SHA256:k", nil
		case "show application iqagent":
			return []string{"Agent Oper State        : disconnected\nServer Address          : dl3r2.qa.xcloudiq.com\n"}, "SHA256:v", nil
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
	var cs CloudSettings
	if err := oc.call(ctx, "POST", "/api/admin/cloud", CloudSettings{Envs: []CloudEnv{{Name: "DL2R1", Match: "DL2R1", Color: "green"}}, OnTake: true, Every: 60}, &cs); err != nil {
		t.Fatal(err)
	}
	if len(cs.Envs) != 1 || !cs.OnTake || cs.Every != 60 {
		t.Fatalf("settings %+v", cs)
	}
	// opening the EXOS switch reads it, with a notice for the one who opened it
	if err := oc.Presence(ctx, []DeviceRef{{Host: "10.0.0.1", Port: 22, Protocol: "SSH2", Since: "2026-11-30T10:00:00Z"}}); err != nil {
		t.Fatal(err)
	}
	wait()
	st, err := oc.Status(ctx, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(st.Cloud) != 1 || st.Cloud[0].Device.Host != "10.0.0.1" || st.Cloud[0].State != "connected" || st.Cloud[0].Env != "DL2R1" || st.Cloud[0].Server != "dl2r1.qa.xcloudiq.com" {
		t.Fatalf("cloud %+v", st.Cloud)
	}
	found := false
	for _, n := range st.Notes {
		found = found || strings.Contains(n.Text, "se-1 is in DL2R1 and connected")
	}
	if !found {
		t.Fatalf("notes %+v", st.Notes)
	}
	// the same device again (a heartbeat) is not read again
	s.mu.Lock()
	at := s.st.Inventory[0].Cloud.At
	s.mu.Unlock()
	_ = oc.Presence(ctx, []DeviceRef{{Host: "10.0.0.1", Port: 22, Protocol: "SSH2", Since: "2026-11-30T10:00:00Z"}})
	wait()
	// Read Now: both; the VOSS one is in no environment of the table (its address shows), not connected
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
	if se.State != "disconnected" || se.Env != "DL2R1" || fe.State != "disconnected" || fe.Env != "" || fe.Server != "dl3r2.qa.xcloudiq.com" || at == "" {
		t.Fatalf("after read now %+v %+v", se, fe)
	}
	// a new environment names the VOSS one at once
	if err := oc.call(ctx, "POST", "/api/admin/cloud", CloudSettings{Envs: []CloudEnv{{Name: "DL2R1", Match: "dl2r1"}, {Name: "DL3R2", Match: "dl3r2", Color: "blue"}}, OnTake: false, Every: 0}, &cs); err != nil {
		t.Fatal(err)
	}
	s.mu.Lock()
	fe = *s.st.Inventory[1].Cloud
	every, take := s.st.CloudEvery, s.st.NoCloudOnTake
	s.mu.Unlock()
	if fe.Env != "DL3R2" || fe.Color != "blue" || every != -1 || !take || cs.Every != 0 || cs.OnTake {
		t.Fatalf("env %+v every %d %v %+v", fe, every, take, cs)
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
}

func TestCloudText(t *testing.T) {
	if cloudText("x", &DeviceCloud{State: "off"}) == "" || cloudText("x", &DeviceCloud{State: "connected", Err: "e"}) != "" ||
		cloudText("x", &DeviceCloud{State: "disconnected", Server: "a.b"}) != "☁ x is onboarded in a.b but not connected" {
		t.Fatal("texts")
	}
}
