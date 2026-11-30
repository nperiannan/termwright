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
	At     string `json:"at"`              // when it was read (or tried)
	Since  string `json:"since,omitempty"` // when State became what it is
	// LastConnected: the last reading that found it connected ("" never seen connected).
	LastConnected string `json:"lastConnected,omitempty"`
	Err           string `json:"err,omitempty"` // why the last reading failed
}

// CloudCheck is how the server reads the cloud status of devices of some device types: a command, the
// pattern whose first ( ) group is the cloud server, and the pattern found when it is connected.
type CloudCheck struct {
	ID        string `json:"id"`
	Types     string `json:"types"`            // device types it is for, by comma: "EXOS, Switch Engine" (a device type containing one)
	Command   string `json:"command"`          // e.g. show iqagent
	Paging    string `json:"paging,omitempty"` // the command that turns paging off first ("" none)
	Server    string `json:"server"`           // pattern: its first ( ) group is the cloud server
	Connected string `json:"connected"`        // pattern found when it is connected
}

// TypeLogin is a login of the server for devices of some device types (besides EXOS, VOSS and Cisco IOS).
type TypeLogin struct {
	ID       string `json:"id"`
	Types    string `json:"types"`
	User     string `json:"user"`
	Password string `json:"password,omitempty"`
}

// TypeLoginView is a TypeLogin as the admin page sees it (never the password).
type TypeLoginView struct {
	ID          string `json:"id"`
	Types       string `json:"types"`
	User        string `json:"user"`
	HasPassword bool   `json:"hasPassword"`
}

// CloudSettings: the checks and when the server reads the cloud status.
type CloudSettings struct {
	Checks   []CloudCheck `json:"checks"`
	Defaults bool         `json:"defaults"` // the checks are the ones the server starts with
	OnTake   bool         `json:"onTake"`   // when a member opens or reserves a device
	Every    int          `json:"every"`    // minutes between readings of every device (0 = never)
	OnAdd    bool         `json:"onAdd"`    // when devices are added
}

// CloudStatus is one device's cloud status in the team status.
type CloudStatus struct {
	Device DeviceRef `json:"device"`
	DeviceCloud
}

const defaultCloudEvery = 60

// DefaultCloudChecks are the checks a team starts with: the ExtremeCloud IQ agent of EXOS / Switch Engine
// and VOSS / Fabric Engine. Owners change, remove or add to them on the admin page.
var DefaultCloudChecks = []CloudCheck{
	{ID: "exos", Types: "EXOS, Switch Engine", Command: "show iqagent", Paging: "disable clipaging",
		Server: `^\s*XIQ Address\s+(\S+)`, Connected: `^\s*Status\s+CONNECTED TO XIQ\s*$`},
	{ID: "voss", Types: "VOSS, Fabric Engine, VSP", Command: "show application iqagent", Paging: "terminal more disable",
		Server: `^\s*Server Address\s*:\s*(\S*)`, Connected: `^\s*Agent Oper State\s*:\s*connected\s*$`},
}

func (s *Server) cloudChecks() []CloudCheck {
	if !s.st.CloudChecksSet {
		return DefaultCloudChecks
	}
	return s.st.CloudChecks
}

func (s *Server) cloudSettings() CloudSettings {
	c := CloudSettings{Checks: append([]CloudCheck{}, s.cloudChecks()...), Defaults: !s.st.CloudChecksSet, OnTake: !s.st.NoCloudOnTake, Every: s.st.CloudEvery, OnAdd: s.st.CloudOnAdd}
	switch {
	case c.Every == 0:
		c.Every = defaultCloudEvery
	case c.Every < 0:
		c.Every = 0
	}
	return c
}

// typesMatch: the device type contains one of types (by comma; case does not matter).
func typesMatch(types, deviceType string) bool {
	dt := strings.ToLower(deviceType)
	for _, t := range strings.Split(types, ",") {
		if t = strings.ToLower(strings.TrimSpace(t)); t != "" && strings.Contains(dt, t) {
			return true
		}
	}
	return false
}

// cloudCheckFor: the first check for the device's type (nil none).
func (s *Server) cloudCheckFor(deviceType string) *CloudCheck {
	for _, c := range s.cloudChecks() {
		if typesMatch(c.Types, deviceType) {
			c := c
			return &c
		}
	}
	return nil
}

// loginForType: the login for a device type: EXOS, VOSS or Cisco IOS, else the first type login for it.
func (s *Server) loginForType(deviceType string) (Login, bool) {
	if fam := facts.Family(deviceType); fam != "" {
		if l, ok := s.loginFor(fam); ok {
			return l, true
		}
	}
	for _, l := range s.st.TypeLogins {
		if l.User != "" && typesMatch(l.Types, deviceType) {
			return Login{User: l.User, Password: l.Password}, true
		}
	}
	return Login{}, false
}

func (s *Server) typeLoginViews() []TypeLoginView {
	out := []TypeLoginView{}
	for _, l := range s.st.TypeLogins {
		out = append(out, TypeLoginView{ID: l.ID, Types: l.Types, User: l.User, HasPassword: l.Password != ""})
	}
	return out
}

// cloudTarget: how to read a device's cloud status, or why it cannot be (mu held).
func (s *Server) cloudTarget(d *Device) (*CloudCheck, clirun.Target, string) {
	c := s.cloudCheckFor(d.DeviceType)
	if c == nil {
		return nil, clirun.Target{}, "no cloud connector check for " + strings.TrimSpace(d.DeviceType+" devices")
	}
	if d.Protocol != "SSH2" && d.Protocol != "Telnet" {
		return nil, clirun.Target{}, "not SSH or Telnet"
	}
	l, ok := s.loginForType(d.DeviceType)
	if !ok {
		return nil, clirun.Target{}, "no login for " + d.DeviceType
	}
	return c, clirun.Target{Protocol: d.Protocol, Host: d.Host, Port: d.Port, User: l.User, Password: l.Password, HostKey: s.st.HostKeys[devKey(d)]}, ""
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
		id, known string
		check     CloudCheck
		t         clirun.Target
	}
	var jobs []job
	for _, d := range s.st.Inventory {
		if !want[d.ID] || s.cloudBusy[d.ID] {
			continue
		}
		c, t, reason := s.cloudTarget(d)
		if reason != "" {
			skipped++
			reasons[reason] = true
			continue
		}
		jobs = append(jobs, job{id: d.ID, known: t.HostKey, check: *c, t: t})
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
			outs, key, err := run(ctx, j.t, j.check.Paging, []string{j.check.Command})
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
			c, perr := facts.ParseCloudWith(strings.Join(outs, "\n"), j.check.Server, j.check.Connected)
			if err == nil && perr != nil {
				err = perr
			}
			s.applyCloud(j.id, c, err, j.check.Command, notify)
			if s.cloud.Done++; s.cloud.Done >= s.cloud.Total {
				s.cloud.Running = false
			}
		}()
	}
	return len(jobs), skipped, why
}

// applyCloud keeps a reading, tells the members when it changed, and gives notify its notice (mu held).
func (s *Server) applyCloud(id string, c facts.Cloud, err error, command, notify string) {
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
		nc.Err = "the output of " + command + " matched neither pattern of the check"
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
	switch {
	case old != nil && old.State == nc.State && nc.Since == "":
		nc.Since = old.Since
	case nc.Since == "":
		nc.Since = now
	}
	if old != nil {
		nc.LastConnected = old.LastConnected
	}
	if nc.State == "connected" && nc.Err == "" {
		nc.LastConnected = now
	}
	d.Cloud = nc
	changed := old == nil || old.State != nc.State || old.Server != nc.Server || old.Err != nc.Err
	if notify != "" {
		if t := cloudText(d.Name, nc); t != "" {
			s.note(notify, "%s", t)
		}
	}
	// team.json is written when something changed (a check of every device in a big lab is not a write
	// per device); the time of the last reading follows with the next write
	if changed || notify != "" || s.cloud.Done+1 >= s.cloud.Total {
		_ = s.save()
	}
	if changed || notify != "" {
		s.wake(changed)
	}
}

// cloudText is the notice of a reading ("" when it failed).
func cloudText(name string, c *DeviceCloud) string {
	if c.Err != "" {
		return ""
	}
	switch c.State {
	case "connected":
		return fmt.Sprintf("☁ %s is connected to %s", name, c.Server)
	case "disconnected":
		return fmt.Sprintf("☁ %s is set to %s but not connected", name, c.Server)
	case "off":
		return fmt.Sprintf("☁ %s has no cloud server set (not onboarded)", name)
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
	// A device read moments ago is not read again (several members opening it, a tab reconnecting): its
	// notice comes from that reading. A member gets one notice per device in half an hour, and none for
	// the devices everyone still had open when the server started (their Termwright reports them again).
	now := s.now()
	quiet := now.Sub(s.startedAt) >= 0 && now.Sub(s.startedAt) < 3*time.Minute
	if s.cloudNoted == nil {
		s.cloudNoted = map[string]time.Time{}
	}
	var read []string
	for _, id := range ids {
		var d *Device
		for _, x := range s.st.Inventory {
			if x.ID == id {
				d = x
			}
		}
		k := me.ID + "|" + id
		tell := !quiet && now.Sub(s.cloudNoted[k]) >= 30*time.Minute
		if tell {
			s.cloudNoted[k] = now
		}
		if at, err := time.Parse(time.RFC3339, cloudAt(d)); err == nil && now.Sub(at) < 2*time.Minute && d.Cloud.Err == "" {
			if t := cloudText(d.Name, d.Cloud); tell && t != "" {
				s.note(me.ID, "%s", t)
				s.wake(false)
			}
			continue
		}
		if tell {
			s.startCloud([]string{id}, me.ID)
		} else {
			read = append(read, id)
		}
	}
	if len(read) > 0 {
		s.startCloud(read, "")
	}
}

func cloudAt(d *Device) string {
	if d == nil || d.Cloud == nil {
		return ""
	}
	return d.Cloud.At
}

// cloudLoop reads every device's cloud status every CloudSettings.Every minutes.
func (s *Server) cloudLoop() {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	var last time.Time // the server's start (read under the lock: tests change s.now)
	for range t.C {
		s.mu.Lock()
		if last.IsZero() {
			// the first reading of all comes two minutes after the server starts (an update brings it up to date)
			last = s.now().Add(-time.Duration(max(s.cloudSettings().Every, 2)-2) * time.Minute)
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

// saveCloud: POST /api/admin/cloud {checks, defaults, onTake, every, onAdd} (owner and co-owners);
// defaults: back to the checks the server starts with.
func (s *Server) saveCloud(w http.ResponseWriter, r *http.Request, me *memberRec) {
	if !manager(me) {
		fail(w, 403, "only the owner and co-owners can change the cloud connector checks")
		return
	}
	var b CloudSettings
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&b) != nil || len(b.Checks) > 100 {
		fail(w, 400, "bad request")
		return
	}
	var checks []CloudCheck
	for _, c := range b.Checks {
		c.Types, c.Command, c.Paging = clean(c.Types, 200), clean(c.Command, 200), clean(c.Paging, 200)
		c.Server, c.Connected = strings.TrimSpace(c.Server), strings.TrimSpace(c.Connected)
		if c.Types == "" && c.Command == "" {
			continue
		}
		if c.Types == "" || c.Command == "" || c.Server == "" {
			fail(w, 400, "each check needs device types, a command and the cloud server pattern")
			return
		}
		if len(c.Server) > 300 || len(c.Connected) > 300 {
			fail(w, 400, "a pattern is too long")
			return
		}
		if _, err := facts.ParseCloudWith("", c.Server, c.Connected); err != nil {
			fail(w, 400, err.Error())
			return
		}
		if re, _ := facts.CloudPattern(c.Server); re != nil && re.NumSubexp() < 1 {
			fail(w, 400, "the cloud server pattern needs a ( ) group around the server: "+c.Server)
			return
		}
		if c.ID == "" {
			c.ID = randToken(6)
		}
		checks = append(checks, c)
	}
	if b.Defaults {
		s.st.CloudChecks, s.st.CloudChecksSet = nil, false
	} else {
		s.st.CloudChecks, s.st.CloudChecksSet = checks, true
	}
	s.st.NoCloudOnTake, s.st.CloudOnAdd = !b.OnTake, b.OnAdd
	switch {
	case b.Every <= 0:
		s.st.CloudEvery = -1
	case b.Every == defaultCloudEvery:
		s.st.CloudEvery = 0
	default:
		s.st.CloudEvery = min(b.Every, 7*24*60)
	}
	s.log(me.Name, "changed the cloud connector checks")
	if err := s.save(); err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, s.cloudSettings())
}

// testCloud: POST /api/admin/cloud/test {check, output, device}: what the check finds in output, or in
// what the command answers on that device (its id) - nothing is kept.
func (s *Server) testCloud(w http.ResponseWriter, r *http.Request, me *memberRec) {
	if !manager(me) {
		fail(w, 403, "only the owner and co-owners can test cloud connector checks")
		return
	}
	var b struct {
		Check  CloudCheck `json:"check"`
		Output string     `json:"output"`
		Device string     `json:"device"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&b) != nil {
		fail(w, 400, "bad request")
		return
	}
	out := b.Output
	if b.Device != "" {
		var d *Device
		for _, x := range s.st.Inventory {
			if x.ID == b.Device {
				d = x
			}
		}
		if d == nil {
			fail(w, 404, "no such device")
			return
		}
		if strings.TrimSpace(b.Check.Command) == "" {
			fail(w, 400, "type the command first")
			return
		}
		l, ok := s.loginForType(d.DeviceType)
		if !ok {
			fail(w, 400, "no login for "+d.DeviceType+" (add one on Discover → Device logins)")
			return
		}
		t := clirun.Target{Protocol: d.Protocol, Host: d.Host, Port: d.Port, User: l.User, Password: l.Password, HostKey: s.st.HostKeys[devKey(d)]}
		run := s.runCLI
		if run == nil {
			run = clirun.Run
		}
		// the device answers while the lock is free: the rest of the team goes on
		s.mu.Unlock()
		ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
		outs, _, err := run(ctx, t, strings.TrimSpace(b.Check.Paging), []string{strings.TrimSpace(b.Check.Command)})
		cancel()
		s.mu.Lock()
		if err != nil {
			fail(w, 502, d.Name+": "+err.Error())
			return
		}
		out = strings.Join(outs, "\n")
	}
	c, err := facts.ParseCloudWith(out, b.Check.Server, b.Check.Connected)
	res := map[string]any{"output": out, "cloud": c}
	if err != nil {
		res["error"] = err.Error()
	}
	writeJSON(w, 200, res)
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
