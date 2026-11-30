package team

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/termwright/termwright/internal/clirun"
	"github.com/termwright/termwright/internal/facts"
)

// The cloud status of team devices: the team server logs in with the login it keeps for EXOS / Switch
// Engine and VOSS / Fabric Engine (the one it reads device facts with), runs "show iqagent" or "show
// application iqagent", and keeps which ExtremeCloud IQ server the switch is set to and whether it is
// connected. The server address names an environment (DL2R1 …) by the owner's table. Every member gets
// it with the team status; whoever opens or reserves a device gets a notice with it.

// DeviceCloud is a device's cloud status.
type DeviceCloud struct {
	// State: connected; disconnected (set to a server, not connected now); off (no server set); "" not read (Err says why).
	State  string `json:"state"`
	Server string `json:"server,omitempty"`
	Env    string `json:"env,omitempty"`   // the environment its server is in ("" none matches)
	Color  string `json:"color,omitempty"` // the environment's colour
	At     string `json:"at"`              // when it was read (or tried)
	Since  string `json:"since,omitempty"` // when State became what it is
	Err    string `json:"err,omitempty"`   // why the last reading failed
}

// CloudEnv names the cloud servers whose address contains Match (case does not matter).
type CloudEnv struct {
	Name  string `json:"name"`
	Match string `json:"match"`
	Color string `json:"color,omitempty"` // green, blue, red, amber, violet, grey
}

// CloudSettings: the environments and when the server reads the cloud status.
type CloudSettings struct {
	Envs   []CloudEnv `json:"envs"`
	OnTake bool       `json:"onTake"` // when a member opens or reserves a device
	Every  int        `json:"every"`  // minutes between readings of every device (0 = never)
	OnAdd  bool       `json:"onAdd"`  // when devices are added
}

// CloudStatus is one device's cloud status in the team status.
type CloudStatus struct {
	Device DeviceRef `json:"device"`
	DeviceCloud
}

const defaultCloudEvery = 60

var cloudColors = map[string]bool{"green": true, "blue": true, "red": true, "amber": true, "violet": true, "grey": true}

func (s *Server) cloudSettings() CloudSettings {
	c := CloudSettings{Envs: s.st.CloudEnvs, OnTake: !s.st.NoCloudOnTake, Every: s.st.CloudEvery, OnAdd: s.st.CloudOnAdd}
	switch {
	case c.Every == 0:
		c.Every = defaultCloudEvery
	case c.Every < 0:
		c.Every = 0
	}
	if c.Envs == nil {
		c.Envs = []CloudEnv{}
	}
	return c
}

// cloudEnv: the environment whose Match the server address contains (the first in the table).
func (s *Server) cloudEnv(server string) (string, string) {
	a := strings.ToLower(server)
	for _, e := range s.st.CloudEnvs {
		if a != "" && e.Match != "" && strings.Contains(a, strings.ToLower(e.Match)) {
			return e.Name, e.Color
		}
	}
	return "", ""
}

// cloudFamily: "exos" or "voss" when the server can read the device's cloud status ("" and why not).
func (s *Server) cloudFamily(d *Device) (string, Login, string) {
	fam := facts.Family(d.DeviceType)
	if facts.CloudCommand(fam) == "" {
		return "", Login{}, "not EXOS / Switch Engine or VOSS / Fabric Engine"
	}
	if d.Protocol != "SSH2" && d.Protocol != "Telnet" {
		return "", Login{}, "not SSH or Telnet"
	}
	l, ok := s.loginFor(fam)
	if !ok {
		return "", Login{}, "no login for " + d.DeviceType
	}
	return fam, l, ""
}

// startCloud reads the cloud status of devices in the background; notify gets a notice with the result
// (a member id, "" none). Returns how many it reads, skipped and why (mu held).
func (s *Server) startCloud(ids []string, notify string) (n, skipped int, why string) {
	want := map[string]bool{}
	for _, id := range ids {
		want[id] = true
	}
	if s.cloudBusy == nil {
		s.cloudBusy = map[string]bool{}
	}
	reasons := map[string]bool{}
	type job struct {
		id, fam, known string
		t              clirun.Target
	}
	var jobs []job
	for _, d := range s.st.Inventory {
		if !want[d.ID] || s.cloudBusy[d.ID] {
			continue
		}
		fam, l, reason := s.cloudFamily(d)
		if reason != "" {
			skipped++
			reasons[reason] = true
			continue
		}
		known := s.st.HostKeys[devKey(d)]
		jobs = append(jobs, job{id: d.ID, fam: fam, known: known,
			t: clirun.Target{Protocol: d.Protocol, Host: d.Host, Port: d.Port, User: l.User, Password: l.Password, HostKey: known}})
	}
	for r := range reasons {
		why = strings.TrimPrefix(why+"; "+r, "; ")
	}
	if len(jobs) == 0 {
		return 0, skipped, why
	}
	if !s.cloud.Running {
		s.cloud = FactsRun{}
	}
	s.cloud.Running = true
	s.cloud.Total += len(jobs)
	if s.factsSem == nil {
		s.factsSem = make(chan struct{}, factsAtOnce)
	}
	run := s.runCLI
	if run == nil {
		run = clirun.Run
	}
	for _, j := range jobs {
		s.cloudBusy[j.id] = true
		go func() {
			s.factsSem <- struct{}{}
			ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
			outs, key, err := run(ctx, j.t, facts.PagingOff(j.fam), []string{facts.CloudCommand(j.fam)})
			cancel()
			<-s.factsSem
			s.mu.Lock()
			defer s.mu.Unlock()
			delete(s.cloudBusy, j.id)
			if key != "" && j.known == "" && err == nil {
				if s.st.HostKeys == nil {
					s.st.HostKeys = map[string]string{}
				}
				for _, d := range s.st.Inventory {
					if d.ID == j.id {
						s.st.HostKeys[devKey(d)] = key
					}
				}
			}
			s.applyCloud(j.id, facts.ParseCloud(j.fam, strings.Join(outs, "\n")), err, notify)
			if s.cloud.Done++; s.cloud.Done >= s.cloud.Total {
				s.cloud.Running = false
			}
		}()
	}
	return len(jobs), skipped, why
}

// applyCloud keeps a reading, tells the members when it changed, and gives notify its notice (mu held).
func (s *Server) applyCloud(id string, c facts.Cloud, err error, notify string) {
	var d *Device
	for _, x := range s.st.Inventory {
		if x.ID == id {
			d = x
		}
	}
	if d == nil {
		return
	}
	now := s.now().UTC().Format(time.RFC3339)
	old := d.Cloud
	nc := &DeviceCloud{At: now}
	var he *clirun.HostKeyError
	switch {
	case errors.Is(err, clirun.ErrLogin):
		nc.Err = "the login was refused (set it on Discover → Device logins)"
	case errors.As(err, &he):
		nc.Err = he.Error() + " (read the device facts on Inventory to take the new key)"
	case err != nil:
		nc.Err = clean(err.Error(), 200)
	case !c.Found:
		nc.Err = "the switch does not know " + facts.CloudCommand(facts.Family(d.DeviceType))
	case c.Server == "":
		nc.State = "off"
	case c.Connected:
		nc.State = "connected"
	default:
		nc.State = "disconnected"
	}
	if nc.Err != "" && old != nil && old.State != "" {
		// a failed reading keeps what was known, with the error
		nc.State, nc.Server, nc.Since = old.State, old.Server, old.Since
	} else {
		nc.Server = clean(c.Server, 200)
	}
	nc.Env, nc.Color = s.cloudEnv(nc.Server)
	switch {
	case old != nil && old.State == nc.State && nc.Since == "":
		nc.Since = old.Since
	case nc.Since == "":
		nc.Since = now
	}
	d.Cloud = nc
	changed := old == nil || old.State != nc.State || old.Server != nc.Server || old.Err != nc.Err
	if notify != "" {
		if t := cloudText(d.Name, nc); t != "" {
			s.note(notify, "%s", t)
		}
	}
	_ = s.save()
	if changed || notify != "" {
		s.wake(changed)
	}
}

// cloudText is the notice of a reading ("" when it failed).
func cloudText(name string, c *DeviceCloud) string {
	where := c.Env
	if where == "" {
		where = c.Server
	}
	if c.Err != "" {
		return ""
	}
	switch c.State {
	case "connected":
		return fmt.Sprintf("☁ %s is in %s and connected", name, where)
	case "disconnected":
		return fmt.Sprintf("☁ %s is onboarded in %s but not connected", name, where)
	case "off":
		return fmt.Sprintf("☁ %s is not onboarded in ExtremeCloud IQ (iqagent has no server)", name)
	}
	return ""
}

// cloudFor: the cloud statuses of the inventory for the team status (mu held).
func (s *Server) cloudFor() []CloudStatus {
	out := []CloudStatus{}
	for _, d := range s.st.Inventory {
		if d.Cloud == nil {
			continue
		}
		port := d.Port
		if port == 0 {
			port = DefaultPortOf(d.Protocol)
		}
		out = append(out, CloudStatus{Device: DeviceRef{Host: d.Host, Port: port, Protocol: d.Protocol, MAC: d.MAC, Name: d.Name}, DeviceCloud: *d.Cloud})
	}
	return out
}

// cloudOnTake reads the devices a member just opened or reserved, when the owner wants it (mu held).
func (s *Server) cloudOnTake(me *memberRec, refs []DeviceRef) {
	if s.st.NoCloudOnTake || len(refs) == 0 {
		return
	}
	var ids []string
	for _, r := range refs {
		if d := s.find2(r.dev()); d != nil && Tracked(d.DeviceType) {
			ids = append(ids, d.ID)
		}
	}
	if len(ids) > 0 {
		s.startCloud(ids, me.ID)
	}
}

// cloudLoop reads every device's cloud status every CloudSettings.Every minutes.
func (s *Server) cloudLoop() {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	var last time.Time // the server's start (read under the lock: tests change s.now)
	for range t.C {
		s.mu.Lock()
		if last.IsZero() {
			last = s.now()
		}
		every := s.cloudSettings().Every
		if every > 0 && s.now().Sub(last) >= time.Duration(every)*time.Minute {
			last = s.now()
			var ids []string
			for _, d := range s.st.Inventory {
				if Tracked(d.DeviceType) {
					ids = append(ids, d.ID)
				}
			}
			s.startCloud(ids, "")
		}
		s.mu.Unlock()
	}
}

// saveCloud: POST /api/admin/cloud {envs, onTake, every, onAdd} (owner and co-owners).
func (s *Server) saveCloud(w http.ResponseWriter, r *http.Request, me *memberRec) {
	if !manager(me) {
		fail(w, 403, "only the owner and co-owners can change the cloud environments")
		return
	}
	var b CloudSettings
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&b) != nil || len(b.Envs) > 100 {
		fail(w, 400, "bad request")
		return
	}
	var envs []CloudEnv
	for _, e := range b.Envs {
		e.Name, e.Match = clean(e.Name, 40), clean(strings.TrimSpace(e.Match), 120)
		if e.Name == "" && e.Match == "" {
			continue
		}
		if e.Name == "" || e.Match == "" {
			fail(w, 400, "each environment needs a name and the text its server address contains")
			return
		}
		if !cloudColors[e.Color] {
			e.Color = "green"
		}
		envs = append(envs, e)
	}
	s.st.CloudEnvs, s.st.NoCloudOnTake, s.st.CloudOnAdd = envs, !b.OnTake, b.OnAdd
	switch {
	case b.Every <= 0:
		s.st.CloudEvery = -1
	case b.Every == defaultCloudEvery:
		s.st.CloudEvery = 0
	default:
		s.st.CloudEvery = min(b.Every, 7*24*60)
	}
	// the environment names follow the table
	for _, d := range s.st.Inventory {
		if d.Cloud != nil {
			d.Cloud.Env, d.Cloud.Color = s.cloudEnv(d.Cloud.Server)
		}
	}
	s.log(me.Name, "changed the cloud environments")
	if err := s.save(); err != nil {
		fail(w, 500, err.Error())
		return
	}
	s.wake(true)
	writeJSON(w, 200, s.cloudSettings())
}

// readCloud: POST /api/admin/cloud/read {ids} reads the cloud status now (no ids: every device).
func (s *Server) readCloud(w http.ResponseWriter, r *http.Request, me *memberRec) {
	if !manager(me) {
		fail(w, 403, "only the owner and co-owners can read the cloud status")
		return
	}
	var b idsBody
	_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&b)
	if len(b.IDs) == 0 {
		for _, d := range s.st.Inventory {
			if Tracked(d.DeviceType) {
				b.IDs = append(b.IDs, d.ID)
			}
		}
	}
	n, skipped, why := s.startCloud(b.IDs, "")
	if n > 0 {
		s.log(me.Name, "reads the cloud status of %s", plural(n))
	}
	writeJSON(w, 200, map[string]any{"started": n, "skipped": skipped, "why": why})
}
