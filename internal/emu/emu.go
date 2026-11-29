// Package emu runs real network operating systems: the vendor's own VM images
// (qcow2 and the like), booted with QEMU/KVM on a Linux host that Termwright
// reaches over SSH. Nothing is installed on the host: Termwright copies the
// image there once, gives every switch a small copy-on-write disk on top of it
// and runs qemu-system-x86_64 for it, with
//
//   - the first network port as the management port: user-mode networking
//     with an SSH port forward on the host's 127.0.0.1 (no root needed), or a
//     tap on a bridge of the host (needs sudo);
//   - the other ports wired to each other point to point over UDP sockets on
//     the host's 127.0.0.1 - the lab's cables;
//   - the serial console and the QEMU monitor as telnet servers on the host's
//     127.0.0.1, reached through the SSH connection; the console is also
//     written to a log file, which shows how far the boot is;
//   - first-boot (day-0) commands typed on the console once the image is ready.
//
// This package builds the commands and reads their output; the app runs them.
package emu

import (
	"fmt"
	"net"
	"net/netip"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
)

// Image is a VM image and how to boot it (its profile).
type Image struct {
	ID              string              `json:"id"`
	Name            string              `json:"name"`
	File            string              `json:"file"`                  // the image on this computer
	FileName        string              `json:"fileName"`              // its name on the hosts
	Size            int64               `json:"size"`                  // bytes
	SHA256          string              `json:"sha256"`                // of the file, to know it is on a host already
	ServerImage     bool                `json:"serverImage,omitempty"` // a Server image: a Linux computer image with the server's packages in it (server.go)
	DeviceType      string              `json:"deviceType"`            // the sessions' device type (Linux, Cisco IOS…)
	CPUs            int                 `json:"cpus"`
	RAM             int                 `json:"ram"`      // MB
	NICs            int                 `json:"nics"`     // network ports, the first one is management
	NIC             string              `json:"nic"`      // e1000, virtio-net-pci, vmxnet3…
	Disk            string              `json:"disk"`     // virtio, ide, sata, scsi
	PortName        string              `json:"portName"` // data port n as the OS calls it: "{n}" or "1/{n}"
	Ready           string              `json:"ready"`    // console text when it can be logged in to ("login:")
	Login           string              `json:"login"`
	Password        string              `json:"password,omitempty"`        // in the keychain, never in the lab file
	DefaultPassword string              `json:"defaultPassword,omitempty"` // the factory password from the vendor's guide, used while none is set
	Prompt          string              `json:"prompt"`                    // regexp of the CLI prompt (default [>#$]\s*$)
	Day0            []string            `json:"day0"`                      // first-boot commands, with {hostname} {mgmtIp} …
	AddrSet         []string            `json:"addrSet,omitempty"`         // commands that give the management port a fixed address ({mgmtAddr} {mgmtBits} {mgmtMask} {gateway}), typed at each start when the lab's management has fixed addresses
	Answers         []Answer            `json:"answers"`                   // questions on the console and what to answer
	Extra           string              `json:"extra"`                     // more qemu options
	Source          string              `json:"source"`                    // where the profile came from (a GNS3 appliance…)
	AddrCmd         string              `json:"addrCmd"`                   // a CLI command that prints the management address (host's network mode)
	DHCPOn          []string            `json:"dhcpOn,omitempty"`          // commands that make the management port ask DHCP for its address, typed when it has none on the host's network (a first-boot wizard may have turned DHCP off)
	PortAddr        []string            `json:"portAddr,omitempty"`        // commands that give a data port a fixed address ({mac} its MAC, {addr} address/bits), typed at each start for the ports given one (Linux computers)
	PortShow        string              `json:"portShow,omitempty"`        // a command that prints "PA <mac> <address/bits>" for each address of each port (Linux computers)
	PortAddr6       []string            `json:"portAddr6,omitempty"`       // commands that give a data port a fixed IPv6 address ({mac} {addr})
	PortAuto6       []string            `json:"portAuto6,omitempty"`       // commands that make a data port take its IPv6 address from router advertisements ({mac})
	RouteSet        []string            `json:"routeSet,omitempty"`        // commands that set the default gateways and DNS server ({gw} {gw6} {dns})
	Elevate         string              `json:"elevate,omitempty"`         // typed after each login to become root when the console logs in as a plain user (Tiny Core: tc)
	PortDHCP        []string            `json:"portDhcp,omitempty"`        // commands that make a data port ask DHCP for its address ({mac}), for the ports set to dhcp
	LagCmd          string              `json:"lagCmd,omitempty"`          // a CLI command that lists the LAGs ("show sharing" on EXOS, "show mlt" on VOSS)
	LagSet          map[string][]string `json:"lagSet,omitempty"`          // CLI commands that make a LAG, per mode ("lacp", "static"): {id} {name} {ports} {master} {first} {last}
	LagDel          []string            `json:"lagDel,omitempty"`          // CLI commands that remove a LAG (the same names)
	TCGCPU          string              `json:"tcgCpu,omitempty"`
	NeedsKVM        bool                `json:"needsKvm,omitempty"`      // the image does not boot without /dev/kvm (the pack says so): starting it on a host without asks first
	Facts           []Fact              `json:"facts,omitempty"`         // CLI commands that read the switch's software version and serial number after it booted
	MgmtMACAlign    int                 `json:"mgmtMacAlign,omitempty"`  // the OS takes its management MAC from its first NIC's address rounded down to this block (a power of two; 0 = it uses the NIC's address)
	PackNIC         string              `json:"packNic,omitempty"`       // the device pack's network card the image last took (a newer pack's default replaces it once; the user's own choice stays)
	PortMACs        string              `json:"portMacs,omitempty"`      // data ports' MAC addresses: "" = the switch's base MAC + port number, "own" = a range of their own (as GNS3 gives)
	MgmtMACOffset   int                 `json:"mgmtMacOffset,omitempty"` // … plus this (Fabric Engine: block 1024, OOB at +0x81 = 129)          // the CPU model it gets on a host without KVM (for example Nehalem, for an image that wants an Intel CPU); "" = QEMU's default
	BootAnswers     []Answer            `json:"bootAnswers,omitempty"`   // menus the image may stop at while it boots (the end of its console log), and what to type
	BootFail        []string            `json:"bootFail,omitempty"`      // console lines (regular expressions) that say its boot failed: they go to Events
	NotReady        []string            `json:"notReady,omitempty"`      // console text that means its login is not ready yet ("(pending-AAA)"): nothing is typed until it is gone
	NeighborCmd     string              `json:"neighborCmd,omitempty"`   // a CLI command that lists the LLDP neighbours ("show lldp neighbors")
	Persona         *PersonaDef         `json:"persona,omitempty"`       // a file that makes the image act as a given device
	Version         string              `json:"version"`                 // the software version of the image (for the lists)
	Match           string              `json:"match,omitempty"`         // profiles: a regexp on the file name that picks this profile; a "version" group gives the version
	Serial          string              `json:"serial"`                  // serial number format for new switches ({N:5} {A:2} {YY} {WW} …; "" = none)
	URL             string              `json:"url,omitempty"`           // where the image file can be downloaded (from a GNS3 appliance)
	MD5             string              `json:"md5,omitempty"`           // its MD5 sum, to check a download
	Page            string              `json:"page,omitempty"`          // a web page where it can be had (an account may be needed)
	Disks           []Disk              `json:"disks,omitempty"`         // more files the VM needs: a second disk, a CD-ROM, a BIOS
	Board           string              `json:"board,omitempty"`         // a microcontroller's firmware (esp32s3, esp32c3…): the file is its flash image, run by Espressif's QEMU
	FlashMB         int                 `json:"flashMb,omitempty"`       // a microcontroller's flash size (the file is that size)
}

// Disk is another file an image boots with: "hdb", "hdc", "hdd" (more disks,
// each VM writes to a layer of its own), "cdrom" (read-only) or "bios".
type Disk struct {
	Slot     string `json:"slot"`
	FileName string `json:"fileName"` // its name on the hosts
	File     string `json:"file"`     // on this computer
	SHA256   string `json:"sha256"`
	Size     int64  `json:"size"`
	URL      string `json:"url,omitempty"`
	MD5      string `json:"md5,omitempty"`
	Page     string `json:"page,omitempty"`
	Bus      string `json:"bus,omitempty"` // hdb…: ide, sata, scsi, virtio ("" = the image's)
}

// HasFiles says the image has all its files on this computer.
func (im *Image) HasFiles() bool {
	if im.File == "" {
		return false
	}
	for _, d := range im.Disks {
		if d.File == "" {
			return false
		}
	}
	return true
}

// Answer: when the console shows Match (plain text), Send is typed (and Enter).
// "{password}" in Send is the image's password (a first login that asks for a
// new one); such an answer is not shown in the events.
// builtinNotReady: login prompts that are not ready yet on any image.
var builtinNotReady = []string{"(pending-AAA)"}

// NotReadyIn says whether the end of the console says its login is not ready yet.
func (im *Image) NotReadyIn(tail string) bool {
	if len(tail) > 160 {
		tail = tail[len(tail)-160:]
	}
	for _, m := range append(append([]string(nil), im.NotReady...), builtinNotReady...) {
		if m != "" && strings.Contains(tail, m) {
			return true
		}
	}
	return false
}

// BootStop is the boot answer the end of a console log waits for ("" when none).
func (im *Image) BootStop(log string) (Answer, bool) {
	tail := log
	if len(tail) > 400 {
		tail = tail[len(tail)-400:]
	}
	tail = strings.TrimRight(tail, " \r\n")
	for _, a := range im.BootAnswers {
		if a.Match != "" && strings.Contains(tail, a.Match) {
			return a, true
		}
	}
	return Answer{}, false
}

// BootFailIn are the lines of a console log that say the boot failed (the image's patterns).
func (im *Image) BootFailIn(log string) []string {
	var out []string
	for _, p := range im.BootFail {
		r, err := regexp.Compile(p)
		if err != nil {
			continue
		}
		for _, m := range r.FindAllString(log, 3) {
			if m = strings.TrimSpace(m); m != "" && !slices.Contains(out, m) {
				out = append(out, m)
			}
		}
	}
	return out
}

type Answer struct {
	Match  string `json:"match"`
	Send   string `json:"send"`
	Key    bool   `json:"key,omitempty"` // a boot menu that takes one key: typed without Enter (Enter follows only when the menu waits for it)
	secret bool
}

// answers are the image's console answers with its password filled in.
func (im *Image) answers() []Answer {
	out := make([]Answer, len(im.Answers))
	for i, a := range im.Answers {
		out[i] = a
		if a.Match == "[y/N/q]:" && a.Send == "q" {
			// q leaves such a questionnaire by logging out (the switch then asks to save
			// and to quit the session): its default, Enter, ends it at the prompt
			out[i].Send = ""
		}
		if strings.Contains(a.Send, "{password}") {
			out[i].Send, out[i].secret = strings.ReplaceAll(a.Send, "{password}", im.Password), true
		}
	}
	return out
}

// Template is a device to make switches from: an image with its resources,
// the persona model, and where serial numbers and MAC addresses start.
type Template struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Image       string            `json:"image"`
	CPUs        int               `json:"cpus"`
	RAM         int               `json:"ram"`    // MB
	DiskGB      int               `json:"diskGb"` // 0 = the image's size
	Model       string            `json:"model"`  // persona model ("" = none)
	Module      string            `json:"module"`
	Values      map[string]string `json:"values"`
	SerialStart string            `json:"serialStart"` // the first serial number; the next switches count up from it
	MACStart    string            `json:"macStart"`    // the first switch's base MAC; the next ones follow
}

// VM is one switch of the lab.
type VM struct {
	ID          string         `json:"id"`
	Name        string         `json:"name"` // hostname, also the session name
	Image       string         `json:"image"`
	Index       int            `json:"index"` // its number in the lab: ports and MACs come from it
	CPUs        int            `json:"cpus"`
	RAM         int            `json:"ram"`
	MgmtIP      string         `json:"mgmtIp"` // address/bits it gets on day 0
	Gateway     string         `json:"gateway"`
	Day0Done    bool           `json:"day0Done"`
	Host        string         `json:"host,omitempty"`    // the KVM host it runs on (a session path; "" = the lab's own host)
	Direct      bool           `json:"direct,omitempty"`  // its management address answers this computer straight (no jump host)
	Serial      string         `json:"serial,omitempty"`  // given to the VM as its SMBIOS serial number ("" = the VM's own)
	BaseMAC     string         `json:"baseMac,omitempty"` // port 0's MAC, the others follow ("" = from the lab)
	DiskGB      int            `json:"diskGb,omitempty"`  // grow its disk to this size (0 = the image's)
	Template    string         `json:"template,omitempty"`
	Persona     *Persona       `json:"persona,omitempty"`
	FastKey     string         `json:"fastKey,omitempty"`     // its running state was saved in its disk with this setup (FastKey): it resumes from it
	Uplinks     []int          `json:"uplinks,omitempty"`     // data ports on the host's network (its bridge, or macvtap on its port)
	LabDNS      []string       `json:"-"`                     // the lab's name servers, for {dns} in its day 0 (set when it starts)
	Checkpoints []Checkpoint   `json:"checkpoints,omitempty"` // its running state kept in its disk, newest last (restored with RestoreScript)
	Relayed     bool           `json:"relayed,omitempty"`     // moved while running: its cables listen on all addresses (relays on its old host forward to it)
	Incoming    string         `json:"-"`                     // started to receive a live migration ("tcp:0.0.0.0:port")
	FW          string         `json:"fw,omitempty"`          // the software version the switch reports (its CLI, after it booted)
	HWSerial    string         `json:"hwSerial,omitempty"`    // the serial number the switch reports
	AddrOn      string         `json:"addrOn,omitempty"`      // the management address the switch was seen to take (its day 0 checked it)
	GDB         bool           `json:"gdb,omitempty"`         // a microcontroller: its GDB server is on (the spare port of its slot)
	Machine     string         `json:"machine,omitempty"`     // the QEMU machine type it runs as, when pinned (a live move between QEMU versions: "pc" is each version's own)
	CPU         string         `json:"cpu,omitempty"`         // the CPU model it was started with ("host" = its host's own: a live move only to a host with the same CPU)
	Role        string         `json:"role,omitempty"`        // what it is drawn as ("access", "core", "router"…; "" = from its model)
	Addrs6      map[int]string `json:"addrs6,omitempty"`      // IPv6 of its data ports: "auto" (SLAAC) or address/bits (computers)
	DataGw      string         `json:"dataGw,omitempty"`      // its default gateway through a data port (computers; it replaces the management one)
	DataGw6     string         `json:"dataGw6,omitempty"`     // its IPv6 default gateway (computers)
	DNS         string         `json:"dns,omitempty"`         // its DNS server (computers)
	CPUMax      float64        `json:"cpuMax,omitempty"`      // at most this many host cores (0.5 = half of one; 0 = no limit), by a cgroup on its host
	CPUWeight   int            `json:"cpuWeight,omitempty"`   // its share of the host's CPU when they compete (cgroup cpu.weight 1-10000; 0 = 100, as the others)
	CPUReq      int            `json:"cpuReq,omitempty"`      // its CPU request in millicores (kubectl's 250m): its share when the host is busy (cpu.weight = request/10); nothing is reserved
	CPULim      int            `json:"cpuLim,omitempty"`      // its CPU limit in millicores (0 = none): the most it may use (cpu.max)
	Addrs       map[int]string `json:"addrs,omitempty"`       // data-port addresses typed on its console at each start (port number → address/bits, or "dhcp"), when its image has port address commands (Linux computers)
	Routing     *Routing       `json:"routing,omitempty"`     // a Linux computer as a route generator (OSPF or BGP with FRR)
	Desktop     bool           `json:"desktop,omitempty"`     // a Linux computer with a desktop and a web browser on its screen (a USB tablet for the mouse)
	Server      *Server        `json:"server,omitempty"`      // a Linux computer as a server: HTTP, FTP, TFTP and DHCP for the lab (server.go)
	Wipe        bool           `json:"wipe,omitempty"`        // a copy of another switch's disk: on its first boot its configuration is set back to factory default (its software stays)
	X           int            `json:"x"`
	Y           int            `json:"y"`
}

// Cable joins data port APort of A to BPort of B (port numbers from 1).
type Cable struct {
	A     string `json:"a"`
	APort int    `json:"aPort"`
	B     string `json:"b"`
	BPort int    `json:"bPort"`
	Down  bool   `json:"down,omitempty"` // pulled: the link is off on both ends
}

// HostNet is how a host's switches are managed (the fields of Lab for its own host).
// IconPick is how a kind of device is drawn: its role and the icon style ("" = the defaults).
type IconPick struct {
	Role  string `json:"role,omitempty"`
	Style string `json:"style,omitempty"`
}

// IconKey is the kind of device a VM is, for its drawing: its persona model, else its image.
func IconKey(v VM) string {
	if v.Persona != nil && len(v.Persona.Slots) > 0 && v.Persona.Slots[0].Model != "" {
		return "model:" + v.Persona.Slots[0].Model
	}
	return "image:" + v.Image
}

type HostNet struct {
	Mgmt     string `json:"mgmt"`
	LanIf    string `json:"lanIf,omitempty"`
	LanKind  string `json:"lanKind,omitempty"`
	NatBr    string `json:"natBr,omitempty"`
	MgmtNet  string `json:"mgmtNet,omitempty"`
	CloudGw  string `json:"cloudGw,omitempty"`
	CloudIf  string `json:"cloudIf,omitempty"`
	HostIP   string `json:"hostIp,omitempty"`
	LanFixed bool   `json:"lanFixed,omitempty"`
}

// Net is the management of a host of the lab (main: the lab's own host).
func (l *Lab) Net(host, main string) HostNet {
	if host == "" || host == main {
		return HostNet{Mgmt: l.Mgmt, LanIf: l.LanIf, LanKind: l.LanKind, NatBr: l.NatBr, MgmtNet: l.MgmtNet, CloudGw: l.CloudGw, CloudIf: l.CloudIf, HostIP: l.HostIP, LanFixed: l.LanFixed}
	}
	if n, ok := l.Nets[host]; ok {
		return n
	}
	return HostNet{Mgmt: "forward"}
}

// SetNet sets the management of a host of the lab.
func (l *Lab) SetNet(host, main string, n HostNet) {
	if host == "" || host == main {
		l.Mgmt, l.LanIf, l.LanKind, l.NatBr, l.MgmtNet, l.CloudGw, l.CloudIf, l.HostIP, l.LanFixed = n.Mgmt, n.LanIf, n.LanKind, n.NatBr, n.MgmtNet, n.CloudGw, n.CloudIf, n.HostIP, n.LanFixed
		return
	}
	if l.Nets == nil {
		l.Nets = map[string]HostNet{}
	}
	l.Nets[host] = n
}

// HostOf is the host a VM runs on.
func (l *Lab) HostOf(v VM, main string) string {
	if v.Host == "" {
		return main
	}
	return v.Host
}

// Hosts are the lab's hosts, its own first.
func (l *Lab) Hosts(main string) []string {
	out := []string{main}
	for _, v := range l.VMs {
		if h := l.HostOf(v, main); !slices.Contains(out, h) {
			out = append(out, h)
		}
	}
	return out
}

// For is the lab as one host runs it: that host's management, and the VMs on
// other hosts reached at their host's address (cables to them are UDP tunnels
// between the hosts).
func (l *Lab) For(host, main string) *Lab {
	c := *l
	c.SetNet("", "", l.Net(host, main))
	c.remote = map[string]string{}
	for _, v := range l.VMs {
		if h := l.HostOf(v, main); h != host {
			c.remote[v.ID] = orStr(l.Addrs[h], "0.0.0.0")
		}
	}
	return &c
}

// Slot is a VM's place among the VMs of its host (fixed management
// addresses count from the host's first address with it).
func (l *Lab) Slot(v VM) int {
	n := 0
	for _, o := range l.VMs {
		if _, far := l.remote[o.ID]; !far && o.Index < v.Index && o.Host == v.Host {
			n++
		}
	}
	return n
}

// Lag is a link aggregation on one switch: its data ports (VM port numbers),
// static or LACP, set in Termwright or read from the switch.
type Lag struct {
	VM     string `json:"vm"`
	Name   string `json:"name"`
	Mode   string `json:"mode"` // "lacp" or "static"
	Ports  []int  `json:"ports"`
	Source string `json:"source"` // "user" or "switch"
}

// LagOf is the LAG a VM's data port belongs to (nil = none); one read
// from the switch wins over one set in Termwright.
func (l *Lab) LagOf(vm string, port int) *Lag {
	var found *Lag
	for i := range l.Lags {
		g := &l.Lags[i]
		if g.VM != vm || !slices.Contains(g.Ports, port) {
			continue
		}
		if found == nil || g.Source == "switch" {
			found = g
		}
	}
	return found
}

// Lab is what a host runs.
type Lab struct {
	ID            string          `json:"id"`                 // short, part of the folder and interface names
	Dir           string          `json:"dir"`                // on the host, relative to the home folder
	Mgmt          string          `json:"mgmt"`               // "lan" (the host's network, DHCP), "cloud" (the host's network, routed by the host: fixed addresses), "nat" (the host's NAT network, DHCP), "bridge" (a lab bridge on the host) or "forward"
	LanIf         string          `json:"lanIf"`              // lan: the host's bridge (tap on it) or network port (macvtap on it)
	NatBr         string          `json:"natBr"`              // nat: the host's NAT bridge with a DHCP server (libvirt's virbr0)
	LanKind       string          `json:"lanKind"`            // lan: "bridge" or "macvtap"
	MgmtNet       string          `json:"mgmtNet"`            // bridge mode: the bridge's network (10.99.0.0/24); cloud: the first switch's address on the host's network (10.200.100.146/24)
	CloudGw       string          `json:"cloudGw"`            // cloud (and lan with fixed addresses): the host's network's gateway
	LanFixed      bool            `json:"lanFixed,omitempty"` // lan: fixed addresses from MgmtNet on (a network without DHCP)
	NoFast        bool            `json:"noFast,omitempty"`   // Stop shuts the switches down (no saved running state: they boot each time)
	CloudIf       string          `json:"cloudIf"`            // cloud: the host's port on its network
	HostIP        string          `json:"hostIp"`             // cloud: the host's own address there
	Base          int             `json:"base"`               // first TCP/UDP port on the host's 127.0.0.1
	KVM           bool            `json:"kvm"`                // false: software emulation (slow, for tests)
	CPU           string          `json:"-"`                  // the CPU model its switches get with KVM ("" = the host's own); set per host by the app
	Taken         map[string]bool `json:"-"`                  // management addresses other topologies have (they may run at the same time); set by the app
	VMs           []VM            `json:"vms"`
	Cables        []Cable         `json:"cables"`
	Lags          []Lag           `json:"lags,omitempty"`
	Testers       []Tester        `json:"testers,omitempty"`       // test ports of the traffic generator
	Notes         []Note          `json:"notes,omitempty"`         // notes and areas drawn on the canvas
	Hubs          []Hub           `json:"hubs,omitempty"`          // hubs and L2 switches (no VM: hub.py on the host joins their legs)
	NoCheckpoints bool            `json:"noCheckpoints,omitempty"` // no checkpoint of a switch before typed commands (Revert cannot undo them)
	Radius        *Radius         `json:"radius,omitempty"`
	CloudPorts    map[string]int  `json:"cloudPorts,omitempty"` // host → ports of its cloud (1-8; 1 when not set)        // the built-in RADIUS server (802.1X and MAC logins for the switches)
	DNS           []string        `json:"dns,omitempty"`        // the lab's name servers: computers without one get them, day 0 fills {dns} {dns2} {dnsList} (default 8.8.8.8 1.1.1.1)
	Streams       []Stream        `json:"streams,omitempty"`
	Tests         []TrafficTest   `json:"tests,omitempty"`  // saved traffic tests (RFC 2544, learning, convergence)
	Engine        string          `json:"engine,omitempty"` // what sends the streams on the KVM hosts: "" the built-in engine (Python), "fast" (the compiled helper)
	Trex          []TrexServer    `json:"trex,omitempty"`   // TRex servers whose ports are test ports
	// Nets: the management of the lab's other hosts (its own host's is above);
	// Addrs: each host's address the others send cable traffic to.
	Nets  map[string]HostNet `json:"nets,omitempty"`
	Addrs map[string]string  `json:"addrs,omitempty"`
	// Icons: how each kind of device is drawn in this topology (model or image → role and style)
	Icons map[string]IconPick `json:"icons,omitempty"`
	// set on a host's view (For): VMs elsewhere with their host's address
	remote map[string]string
}

// Ports on the host for VM i: SSH forward, console, monitor, and data port n's UDP socket.
func (l *Lab) SSHPort(v VM) int     { return l.Base + v.Index*4 }
func (l *Lab) ConsolePort(v VM) int { return l.Base + v.Index*4 + 1 }
func (l *Lab) MonitorPort(v VM) int { return l.Base + v.Index*4 + 2 }

// UDPPort is the UDP port a switch port listens on when it started with its cable on this host.
func (l *Lab) UDPPort(v VM, n int) int { return l.udpPort(v, n) }

func (l *Lab) udpPort(v VM, n int) int {
	return l.Base + 4000 + v.Index*64 + n
}

// VMDir is the lab's folder on the host; ImageDir the shared images.
func (l *Lab) VMDir() string    { return l.Dir + "/lab-" + l.ID }
func (l *Lab) ImageDir() string { return l.Dir + "/images" }

// VMByID finds a VM.
func (l *Lab) VMByID(id string) *VM {
	for i := range l.VMs {
		if l.VMs[i].ID == id {
			return &l.VMs[i]
		}
	}
	return nil
}

// MAC of port n (0 = management) of a VM: QEMU's own prefix, unique in the lab.
func (l *Lab) MAC(v VM, n int) string {
	if hw, err := net.ParseMAC(v.BaseMAC); err == nil && len(hw) == 6 {
		x := uint64(hw[0])<<40 | uint64(hw[1])<<32 | uint64(hw[2])<<24 | uint64(hw[3])<<16 | uint64(hw[4])<<8 | uint64(hw[5])
		x += uint64(n)
		return fmt.Sprintf("%02x:%02x:%02x:%02x:%02x:%02x", byte(x>>40), byte(x>>32), byte(x>>24), byte(x>>16), byte(x>>8), byte(x))
	}
	id, _ := strconv.ParseUint(l.ID, 16, 64)
	return fmt.Sprintf("52:54:%02x:%02x:%02x:%02x", byte(id), byte(v.Index>>8), byte(v.Index), byte(n))
}

// PortMAC is a data port's NIC MAC address (n ≥ 1): its base MAC + n, or with the image's "own" a
// range apart from the switch's own addresses (0c:<lab>:<switch>:00:<port>, like GNS3's).
func (l *Lab) PortMAC(v VM, im *Image, n int) string {
	if im == nil || im.PortMACs != "own" || n == 0 {
		return l.MAC(v, n)
	}
	id, _ := strconv.ParseUint(l.ID, 16, 64)
	return fmt.Sprintf("0c:%02x:%02x:%02x:00:%02x", byte(id), byte(v.Index>>8), byte(v.Index), byte(n))
}

// MgmtMAC is the MAC address the switch's OS uses on its management port: its first NIC's, unless the
// image derives it (Fabric Engine: the NIC's address rounded down to its MAC block, plus 0x81 for the OOB port).
func (l *Lab) MgmtMAC(v VM, im *Image) string {
	m := l.MAC(v, 0)
	if im == nil || im.MgmtMACAlign <= 0 {
		return m
	}
	hw, err := net.ParseMAC(m)
	if err != nil || len(hw) != 6 {
		return m
	}
	x := uint64(hw[0])<<40 | uint64(hw[1])<<32 | uint64(hw[2])<<24 | uint64(hw[3])<<16 | uint64(hw[4])<<8 | uint64(hw[5])
	x = x&^uint64(im.MgmtMACAlign-1) + uint64(im.MgmtMACOffset)
	return fmt.Sprintf("%02x:%02x:%02x:%02x:%02x:%02x", byte(x>>40), byte(x>>32), byte(x>>24), byte(x>>16), byte(x>>8), byte(x))
}

// tap is the management interface name in bridge mode (at most 15 characters).
func (l *Lab) tap(v VM) string { return fmt.Sprintf("tw%s%dm", l.ID, v.Index) }

// mgmtAddr is the switch's management address (the one typed on it; else from its slot).
func (l *Lab) mgmtAddr(v VM) string {
	ip := v.MgmtIP
	if ip == "" {
		ip, _ = l.Address(l.Slot(v))
	}
	return strings.Split(ip, "/")[0]
}

// relayKill ends the relays on this host that hold v's cable ports (a
// relay left by a switch that moved away while running).
func (l *Lab) relayKill(v VM, im *Image) string {
	var b strings.Builder
	for n := 1; n < max(im.NICs, 2); n++ {
		fmt.Fprintf(&b, " pkill -f '[t]w-relay-%s .*-%d-' 2>/dev/null\n", l.ID, l.udpPort(v, n))
	}
	return b.String()
}

// RelayScript runs on the host a switch left while running: for each of its
// cables, what its peers still send there goes on to the switch on its new
// host (newAddr), and for a peer on this host what the switch sends back
// comes to the peer's loopback port. It lasts until those switches restart.
func (l *Lab) RelayScript(v VM, here, newAddr string) string {
	var b strings.Builder
	code := `import socket,select,sys
a=sys.argv[2:]
socks={}
for i in range(0,len(a),4):
    bind,port,dst,dport=a[i],int(a[i+1].strip('-')),a[i+2],int(a[i+3])
    s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1);s.bind((bind,port));socks[s]=(dst,dport)
out=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
while True:
    r,_,_=select.select(list(socks),[],[])
    for s in r:
        d,_=s.recvfrom(65536);s.sendto(d,socks[s])`
	for _, c := range l.Cables {
		var n, m int
		var o *VM
		switch {
		case c.A == v.ID:
			n, m, o = c.APort, c.BPort, l.VMByID(c.B)
		case c.B == v.ID:
			n, m, o = c.BPort, c.APort, l.VMByID(c.A)
		default:
			continue
		}
		if o == nil {
			continue
		}
		pv, po := l.udpPort(v, n), l.udpPort(*o, m)
		args := fmt.Sprintf("0.0.0.0 -%d- %s %d", pv, newAddr, pv) // the peer → the switch on its new host
		if _, far := l.remote[o.ID]; !far && here != "" {          // a peer on this host listens on its loopback: the switch sends to this host
			args += fmt.Sprintf(" %s -%d- 127.0.0.1 %d", here, po, po)
		}
		fmt.Fprintf(&b, "nohup python3 -c %s tw-relay-%s %s >/dev/null 2>&1 &\n", Q(code), l.ID, args)
	}
	b.WriteString("sleep 0.5; echo relays\n")
	return b.String()
}

// upTap is the host's interface for data port n of v on the host's network.
func (l *Lab) upTap(v VM, n int) string { return fmt.Sprintf("tw%s%du%d", l.ID, v.Index, n) }

// upFD: the file descriptor of a data port's macvtap is upFD+n.
const upFD = 10

// upScript makes the host's interfaces for a VM's data ports on the host's
// network (" redir" for qemu's fds with macvtap).
func (l *Lab) upScript(v VM, im *Image) (string, string) {
	if len(v.Uplinks) == 0 || l.LanIf == "" {
		return "", ""
	}
	var b strings.Builder
	redir := ""
	for _, n := range v.Uplinks {
		if n < 1 || n >= im.NICs {
			continue
		}
		t := l.upTap(v, n)
		if l.LanKind == "macvtap" {
			fmt.Fprintf(&b, " ip link show %s >/dev/null 2>&1 || sudo -n ip link add link %s name %s address %s type macvtap mode bridge; sudo -n ip link set %s up\n", t, Q(l.LanIf), t, l.PortMAC(v, im, n), t)
			fmt.Fprintf(&b, " i%d=$(cat /sys/class/net/%s/ifindex); for i in 1 2 3 4 5 6 7 8 9 10; do [ -e /dev/tap$i%d ] && break; sleep 0.2; done; sudo -n chown \"$(id -un)\" /dev/tap$i%d\n", n, t, n, n)
			redir += fmt.Sprintf(" %d<>/dev/tap$i%d", upFD+n, n)
		} else {
			fmt.Fprintf(&b, " ip link show %s >/dev/null 2>&1 || sudo -n ip tuntap add %s mode tap user \"$(id -un)\"; sudo -n ip link set %s master %s up\n", t, t, t, Q(l.LanIf))
		}
	}
	return b.String(), redir
}

// Bridge is the host's management bridge in bridge mode.
func (l *Lab) Bridge() string { return "tw" + l.ID + "br" }

// NatBridge is the host's NAT bridge in nat mode.
func (l *Lab) NatBridge() string {
	if l.NatBr != "" {
		return l.NatBr
	}
	return "virbr0"
}

// tapped: the management port is a tap on a bridge of the host.
func (l *Lab) tapped() bool {
	return l.Mgmt == "bridge" || l.Mgmt == "cloud" || l.Mgmt == "nat" || l.Mgmt == "lan" && l.LanKind != "macvtap"
}

// Fixed: the switches get fixed addresses (typed on their console), not DHCP.
func (l *Lab) Fixed() bool {
	return l.Mgmt == "bridge" || l.Mgmt == "cloud" || l.Mgmt == "lan" && l.LanFixed
}

// DownLinks are the data ports of a running VM whose link must be down (the
// HMP set_link names): ports without a cable (a NIC without a network would
// show its link up) and pulled cables.
func (l *Lab) DownLinks(v VM, im *Image) []string {
	cabled := map[int]bool{}
	var out []string
	for _, c := range l.Cables {
		for _, e := range []struct {
			id string
			n  int
		}{{c.A, c.APort}, {c.B, c.BPort}} {
			if e.id == v.ID {
				cabled[e.n] = true
				if c.Down {
					out = append(out, fmt.Sprintf("n%d", e.n))
				}
			}
		}
	}
	for n := 1; n < im.NICs; n++ {
		if !cabled[n] && l.TesterOn(v.ID, n) == nil && l.HubOn(v.ID, n) == nil {
			out = append(out, fmt.Sprintf("nic%d", n))
		}
	}
	return out
}

// PortName is data port n as the switch calls it.
func (im *Image) PortNameOf(n int) string {
	f := im.PortName
	if f == "" {
		f = "{n}"
	}
	// {n*4-4}: a step and an offset (SONiC's Ethernet0, Ethernet4…)
	f = portFormula.ReplaceAllStringFunc(f, func(m string) string {
		p := portFormula.FindStringSubmatch(m)
		k, _ := strconv.Atoi(p[1])
		b, _ := strconv.Atoi(strings.ReplaceAll(p[2], "+", ""))
		return strconv.Itoa(n*k + b)
	})
	return strings.ReplaceAll(f, "{n}", strconv.Itoa(n))
}

var portFormula = regexp.MustCompile(`\{n\*(\d+)([+-]\d+)?\}`)

// DataPorts is how many ports can be cabled.
func (im *Image) DataPorts() int {
	if im.NICs <= 1 {
		return 0
	}
	return im.NICs - 1
}

// CommonCPU is the CPU model switches get when a topology can spread over several hosts: one every
// x86-64 host has (Intel since 2010, AMD alike), so a running switch can move live between hosts whose
// CPUs differ - with the host's own CPU it would use instructions the other host lacks, and crash there.
const CommonCPU = "Westmere"

// kvmCPU is the CPU model with KVM.
func (l *Lab) kvmCPU() string { return orStr(l.CPU, "host") }

// Fact is a CLI command (lines: several in turn, "enable" first) and the regular expressions that read
// the software version and the serial number from what it printed (their first group).
type Fact struct {
	Cmd     string `json:"cmd"`
	Version string `json:"version,omitempty"`
	Serial  string `json:"serial,omitempty"`
}

// tcgCPU is the image's CPU model for software emulation, when it is a plain model name (with its +feature options).
func (im *Image) tcgCPU() string {
	if regexp.MustCompile(`^[A-Za-z0-9_.,=+-]+$`).MatchString(im.TCGCPU) {
		return im.TCGCPU
	}
	return ""
}

// Args are the qemu-system-x86_64 options for a VM.
func (l *Lab) Args(v VM, im *Image) []string {
	dir := l.VMDir()
	a := []string{"-name", strings.ReplaceAll(v.Name, ",", ",,"), "-m", strconv.Itoa(orInt(v.RAM, im.RAM, 1024)), "-smp", strconv.Itoa(orInt(v.CPUs, im.CPUs, 1))}
	if v.Machine != "" {
		a = append(a, "-machine", v.Machine)
	}
	if l.KVM {
		a = append(a, "-enable-kvm", "-cpu", l.kvmCPU())
	} else {
		a = append(a, "-accel", "tcg")
		if c := im.tcgCPU(); c != "" {
			a = append(a, "-cpu", c)
		}
	}
	// disks: the VM's layer on the image, then its layers on more disks (hdb…)
	type hd struct{ file, bus string }
	hds := []hd{{dir + "/" + v.ID + ".qcow2", im.Disk}}
	for _, d := range im.Disks {
		if strings.HasPrefix(d.Slot, "hd") {
			hds = append(hds, hd{dir + "/" + v.ID + "-" + d.Slot + ".qcow2", orStr(d.Bus, im.Disk)})
		}
	}
	ahci := false
	for i, h := range hds {
		switch h.bus {
		case "ide", "scsi":
			a = append(a, "-drive", fmt.Sprintf("file=%s,if=%s,index=%d,format=qcow2", h.file, h.bus, i))
		case "sata":
			if !ahci {
				a, ahci = append(a, "-device", "ahci,id=ahci"), true
			}
			a = append(a, "-drive", fmt.Sprintf("file=%s,if=none,id=d%d,format=qcow2", h.file, i), "-device", fmt.Sprintf("ide-hd,drive=d%d,bus=ahci.%d", i, i))
		default:
			a = append(a, "-drive", "file="+h.file+",if=virtio,format=qcow2")
		}
	}
	for _, d := range im.Disks {
		switch d.Slot {
		case "cdrom": // read-only, straight from the image folder
			a = append(a, "-drive", "file="+l.ImageDir()+"/"+d.FileName+",media=cdrom,readonly=on,if=ide,index=3")
		case "bios":
			a = append(a, "-bios", l.ImageDir()+"/"+d.FileName)
		}
	}
	nic := im.NIC
	if nic == "" {
		nic = "e1000"
	}
	// management: the first port
	switch {
	case l.Mgmt == "lan" && l.LanKind == "macvtap":
		a = append(a, "-netdev", "tap,id=n0,fd=3") // the macvtap device, opened by the start script
	case l.tapped():
		a = append(a, "-netdev", "tap,id=n0,ifname="+l.tap(v)+",script=no,downscript=no")
	default:
		a = append(a, "-netdev", fmt.Sprintf("user,id=n0,hostfwd=tcp:127.0.0.1:%d-:22", l.SSHPort(v)))
	}
	a = append(a, "-device", nic+",netdev=n0,mac="+l.MAC(v, 0))
	// data ports: cabled ones get a UDP socket to the other end
	peer, peerAt := l.peersOf(v)
	for n := 1; n < im.NICs; n++ {
		if slices.Contains(v.Uplinks, n) && l.LanIf != "" { // on the host's network (like a cloud node on a data port)
			if l.LanKind == "macvtap" {
				a = append(a, "-netdev", fmt.Sprintf("tap,id=n%d,fd=%d", n, upFD+n))
			} else {
				a = append(a, "-netdev", fmt.Sprintf("tap,id=n%d,ifname=%s,script=no,downscript=no", n, l.upTap(v, n)))
			}
			a = append(a, "-device", fmt.Sprintf("%s,netdev=n%d,mac=%s", nic, n, l.PortMAC(v, im, n)))
		} else if _, ok := peer[n]; ok {
			a = append(a, "-netdev", fmt.Sprintf("socket,id=n%d,%s", n, l.dataSocket(v, n, peer, peerAt)),
				"-device", fmt.Sprintf("%s,netdev=n%d,mac=%s", nic, n, l.PortMAC(v, im, n)))
		} else { // no cable: a socket a test port can use (its link is down until then)
			a = append(a, "-netdev", fmt.Sprintf("socket,id=n%d,%s", n, l.dataSocket(v, n, peer, peerAt)),
				"-device", fmt.Sprintf("%s,id=nic%d,netdev=n%d,mac=%s", nic, n, n, l.PortMAC(v, im, n)))
		}
	}
	if v.Serial != "" {
		sn := strings.ReplaceAll(v.Serial, ",", ",,")
		a = append(a, "-smbios", "type=1,serial="+sn, "-smbios", "type=2,serial="+sn, "-smbios", "type=3,serial="+sn)
	}
	a = append(a,
		"-chardev", fmt.Sprintf("socket,id=con0,host=127.0.0.1,port=%d,server=on,wait=off,telnet=on,logfile=%s/%s.log", l.ConsolePort(v), dir, v.ID),
		"-serial", "chardev:con0",
		"-monitor", fmt.Sprintf("telnet:127.0.0.1:%d,server,nowait", l.MonitorPort(v)),
		"-display", "none", "-daemonize", "-pidfile", dir+"/"+v.ID+".pid")
	if v.Desktop { // clicks on its screen: an absolute pointer
		a = append(a, "-usb", "-device", "usb-tablet")
	}
	if v.Incoming != "" {
		a = append(a, "-incoming", v.Incoming)
	}
	if im.Extra != "" {
		a = append(a, splitArgs(im.Extra)...)
	}
	return a
}

// StartScript starts VMs (each with its image) on the host: their disks are
// made on first start, their console logs are emptied.
func (l *Lab) StartScript(vms []VM, imgs map[string]*Image) string {
	var b strings.Builder
	dir := l.VMDir()
	fmt.Fprintf(&b, "mkdir -p %s || exit 1\n", Q(dir))
	// Termwright's bridges left without ports (removed labs, an earlier management)
	// go: one with the same network would take the switches' traffic
	ours := ""
	if l.Mgmt == "bridge" || l.Mgmt == "cloud" {
		ours = l.Bridge()
	}
	fmt.Fprintf(&b, "for p in /sys/class/net/tw*br; do [ -d \"$p/bridge\" ] || continue; n=${p##*/}; [ \"$n\" = %q ] && continue; [ -z \"$(ls $p/brif 2>/dev/null)\" ] && sudo -n ip link del \"$n\" 2>/dev/null; done\n", ours)
	if l.Mgmt == "lan" && l.LanIf != "" {
		// like GNS3's cloud node: the host's port takes frames for the switches' own MACs too
		fmt.Fprintf(&b, "sudo -n ip link set %s promisc on 2>/dev/null\n", Q(l.LanIf))
	}
	if l.Mgmt == "bridge" {
		br := l.Bridge()
		gw := l.gatewayPrefix()
		fmt.Fprintf(&b, "ip link show %s >/dev/null 2>&1 || sudo -n ip link add %s type bridge\nsudo -n ip link set %s up\n", br, br, br)
		b.WriteString(onlyAddr(br, gw))
	}
	if l.Mgmt == "cloud" {
		// like GNS3's cloud, but routed: the switches sit on a bridge of the host and
		// the host answers ARP for their addresses on its network (proxy ARP) and
		// forwards for them, so the network only ever sees the host's own MAC address
		// (nothing to allow on a VM host's virtual switch, and Wi-Fi works too)
		br := l.Bridge()
		fmt.Fprintf(&b, "ip link show %s >/dev/null 2>&1 || sudo -n ip link add %s type bridge || { echo 'fail all could not make the bridge %s (sudo)'; exit 0; }\nsudo -n ip link set %s up\n", br, br, br, br)
		if ip := strings.Split(l.HostIP, "/")[0]; ip != "" {
			b.WriteString(onlyAddr(br, ip+"/32"))
		}
		fmt.Fprintf(&b, "sudo -n sysctl -qw net.ipv4.ip_forward=1 net.ipv4.conf.%s.proxy_arp=1 net.ipv4.conf.%s.proxy_arp=1 net.ipv4.conf.%s.rp_filter=0 >/dev/null\n", br, l.CloudIf, br)
		fmt.Fprintf(&b, "if command -v iptables >/dev/null 2>&1; then for d in -i -o; do sudo -n iptables -C FORWARD $d %s -j ACCEPT 2>/dev/null || sudo -n iptables -I FORWARD $d %s -j ACCEPT; done; fi\n", br, br)
		for _, v := range vms {
			if ip := l.mgmtAddr(v); ip != "" {
				fmt.Fprintf(&b, "sudo -n ip route replace %s/32 dev %s\n", ip, br)
			}
		}
	}
	if l.Mgmt == "nat" { // libvirt's default network: started when it is not up
		br := Q(l.NatBridge())
		fmt.Fprintf(&b, "ip link show %s >/dev/null 2>&1 || sudo -n virsh -c qemu:///system net-start default >/dev/null 2>&1\n", br)
		fmt.Fprintf(&b, "ip link show %s >/dev/null 2>&1 || { echo \"fail all the host has no NAT network %s: run Set Up QEMU/KVM, which sets up libvirt's default network\"; exit 0; }\n", br, l.NatBridge())
	}
	for _, v := range vms {
		im := imgs[v.Image]
		if im == nil {
			fmt.Fprintf(&b, "echo 'fail %s no image'\n", v.ID)
			continue
		}
		if bd := BoardOf(im.Board); bd != nil { // a microcontroller: Espressif's QEMU on its flash image
			b.WriteString(l.mcuStart(v, im, bd))
			continue
		}
		fmt.Fprintf(&b, "if %s; then echo 'up %s'; else\n", qemuUp(Q(dir)+"/"+v.ID+".pid"), v.ID)
		b.WriteString(l.diskCmd(v, im))
		t, redir := l.tap(v), ""
		switch {
		case l.Mgmt == "lan" && l.LanKind == "macvtap":
			// macvtap passes only frames for its own MAC: the one the switch's OS answers with on its management port
			mm := l.MgmtMAC(v, im)
			fmt.Fprintf(&b, " ip link show %s >/dev/null 2>&1 || sudo -n ip link add link %s name %s address %s type macvtap mode bridge; [ \"$(cat /sys/class/net/%s/address)\" = %s ] || { sudo -n ip link set %s down; sudo -n ip link set %s address %s; }; sudo -n ip link set %s up\n", t, Q(l.LanIf), t, mm, t, mm, t, t, mm, t)
			fmt.Fprintf(&b, " idx=$(cat /sys/class/net/%s/ifindex); for i in 1 2 3 4 5 6 7 8 9 10; do [ -e /dev/tap$idx ] && break; sleep 0.2; done; sudo -n chown \"$(id -un)\" /dev/tap$idx\n", t)
			redir = " 3<>/dev/tap$idx"
		case l.tapped():
			br := l.Bridge()
			switch l.Mgmt {
			case "lan":
				br = l.LanIf
			case "nat":
				br = l.NatBridge()
			}
			fmt.Fprintf(&b, " ip link show %s >/dev/null 2>&1 || sudo -n ip tuntap add %s mode tap user \"$(id -un)\"; sudo -n ip link set %s master %s up\n", t, t, t, Q(br))
		}
		if up, r := l.upScript(v, im); up != "" {
			b.WriteString(up)
			redir += r
		}
		fmt.Fprintf(&b, " : > %s/%s.log\n", Q(dir), v.ID)
		b.WriteString(l.relayKill(v, im))
		// its saved running state, while what it depends on is the same; else it boots (and the old state goes)
		if v.Incoming != "" {
			b.WriteString(" lv=\n") // it receives its running state from its old host
		} else if v.FastKey != "" && v.FastKey == l.FastKey(v, im) {
			fmt.Fprintf(&b, " lv=; qemu-img snapshot -l %s/%s.qcow2 2>/dev/null | grep -q ' %s ' && lv='-loadvm %s'\n", Q(dir), v.ID, FastSnap, FastSnap)
		} else {
			fmt.Fprintf(&b, " lv=; for d in %s; do [ -f \"$d\" ] && qemu-img snapshot -l \"$d\" 2>/dev/null | grep -q ' %s ' && qemu-img snapshot -d %s \"$d\" 2>/dev/null; done\n", l.disks(v.ID), FastSnap, FastSnap)
		}
		q := "qemu-system-x86_64 " + joinArgs(l.Args(v, im))
		// KVM as the host has it now (turned on or off since it was checked): -enable-kvm when /dev/kvm is usable, else software emulation
		kvmA, tcgA := "-enable-kvm -cpu "+l.kvmCPU(), "-accel tcg"
		if c := im.tcgCPU(); c != "" {
			tcgA += " -cpu " + c
		}
		if l.KVM {
			q = strings.Replace(q, kvmA, "$acc", 1)
		} else {
			q = strings.Replace(q, tcgA, "$acc", 1)
		}
		fmt.Fprintf(&b, " if [ -r /dev/kvm ] && [ -w /dev/kvm ]; then acc=%q; echo 'accel kvm %s'; else acc=%q; echo 'accel tcg %s'; fi\n", kvmA, v.ID, tcgA, v.ID)
		// full paths to its disks: QEMU opens them again after -daemonize went to "/" (a live move, giving up
		// write access when its state leaves)
		q = strings.ReplaceAll(q, "file="+l.Dir+"/", "file=$HOME/"+l.Dir+"/")
		// in a group, so a port it cannot open (/dev/tapN) is in its message too
		fmt.Fprintf(&b, " if out=$( { %s $lv%s; } 2>&1); then if [ -n \"$lv\" ]; then echo 'resumed %s'; else echo 'started %s'; fi\n", q, redir, v.ID, v.ID)
		// a saved state that does not load (another QEMU, another CPU): it boots instead
		fmt.Fprintf(&b, " elif [ -n \"$lv\" ] && for d in %s; do [ -f \"$d\" ] && qemu-img snapshot -d %s \"$d\" 2>/dev/null; done; out2=$( { %s%s; } 2>&1); then echo 'started %s'\n", l.disks(v.ID), FastSnap, q, redir, v.ID)
		// QEMU's own log when it said nothing
		fmt.Fprintf(&b, " else m=$(echo $out $out2 | tr '\\n' ' '); [ -n \"$m\" ] || m=$(tail -c 400 %s/%s.log 2>/dev/null | tr '\\n' ' '); echo \"fail %s ${m:-QEMU stopped at once and said nothing}\"; fi\nfi\n", Q(dir), v.ID, v.ID)
		// the command line it really runs with (for the log, and the CPU a live move needs)
		fmt.Fprintf(&b, "p=$(cat %s/%s.pid 2>/dev/null); [ -n \"$p\" ] && [ -r /proc/$p/cmdline ] && echo \"cmd %s $(tr '\\000' ' ' < /proc/$p/cmdline)\"\n", Q(dir), v.ID, v.ID)
		if v.CPUMax > 0 || v.CPUWeight > 0 {
			b.WriteString(l.CPUScript(v))
		}
	}
	return b.String()
}

// CmdLineScript prints a running VM's QEMU command line ("" when it is not running).
func (l *Lab) CmdLineScript(id string) string {
	return fmt.Sprintf("p=$(cat %s/%s.pid 2>/dev/null); [ -n \"$p\" ] && grep -q qemu /proc/$p/comm 2>/dev/null && tr '\\000' ' ' < /proc/$p/cmdline", Q(l.VMDir()), id)
}

// CPUOf is the CPU model in a QEMU command line (the last -cpu; "" when none: QEMU's default).
func CPUOf(cmd string) string {
	f := strings.Fields(cmd)
	cpu := ""
	for i := 0; i+1 < len(f); i++ {
		if f[i] == "-cpu" {
			cpu = strings.Split(f[i+1], ",")[0]
		}
	}
	return cpu
}

// FastSnap is the snapshot in a VM's disk that holds its saved running state.
const FastSnap = "tw-fast"

// FastKey sums up what a saved running state depends on: a VM resumes from it
// only while these stay the same (else it boots, with the snapshot dropped).
func (l *Lab) FastKey(v VM, im *Image) string {
	pa := ""
	if v.Persona != nil {
		pa = v.Persona.Applied
	}
	return Hash(fmt.Sprint(im.ID, im.FileName, im.NICs, im.NIC, im.Disk, im.Extra, im.PortMACs, orInt(v.CPUs, im.CPUs, 1), orInt(v.RAM, im.RAM, 1024), v.DiskGB,
		v.Serial, v.BaseMAC, pa, v.Host, l.Mgmt, l.MgmtNet, l.LanFixed, l.LanIf, v.MgmtIP, v.Uplinks) + l.CPU + v.Machine)[:12] // its saved state loads with the same CPU only
}

// disks lists a VM's disk files on the host.
func (l *Lab) disks(id string) string {
	d := Q(l.VMDir())
	return fmt.Sprintf("%s/%s.qcow2 %s/%s-hd?.qcow2", d, id, d, id)
}

// SaveScript saves the running state of VMs into their disks and stops them
// ("saved <id>"); a VM whose state could not be saved is stopped all the same
// ("fail <id> why"). It starts again from there in seconds.
func (l *Lab) SaveScript(ids []string) string {
	var b strings.Builder
	dir := Q(l.VMDir())
	for _, id := range ids {
		v := l.VMByID(id)
		if v == nil {
			continue
		}
		// the monitor: stop, save, and list the snapshots - its row (with a date) shows it is done
		fmt.Fprintf(&b, "if %s; then\n", qemuUp(dir+"/"+id+".pid"))
		fmt.Fprintf(&b, " r=$(timeout 900 bash -c 'exec 3<>/dev/tcp/127.0.0.1/%d || exit 1; printf \"stop\\r\\nsavevm %s\\r\\ninfo snapshots\\r\\n\" >&3; while IFS= read -r -t 900 l <&3; do case \"$l\" in *%s*[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*) echo ok; break;; *rror*) echo \"err $l\"; break;; esac; done; printf \"quit\\r\\n\" >&3; sleep 1' 2>&1 | tr -d '\\r' | tail -1)\n", l.MonitorPort(*v), FastSnap, FastSnap)
		fmt.Fprintf(&b, " for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 \"$(cat %s/%s.pid)\" 2>/dev/null || break; sleep 0.5; done\n", dir, id)
		fmt.Fprintf(&b, " case \"$r\" in ok*) echo 'saved %s';; *) echo \"fail %s ${r:-no answer from its monitor}\";; esac\nfi\n", id, id)
	}
	b.WriteString(l.StopScript(ids))
	return b.String()
}

// DropFastScript removes the saved running state of VMs: they boot next time.
func (l *Lab) DropFastScript(ids []string) string {
	var b strings.Builder
	for _, id := range ids {
		fmt.Fprintf(&b, "for d in %s; do [ -f \"$d\" ] && qemu-img snapshot -d %s \"$d\" 2>/dev/null; done; true\n", l.disks(id), FastSnap)
	}
	return b.String()
}

// onlyAddr gives a bridge this one address (one left from another management goes).
func onlyAddr(br, addr string) string {
	return fmt.Sprintf("for a in $(ip -4 -o addr show dev %s | awk '{print $4}'); do [ \"$a\" = %q ] || sudo -n ip addr del \"$a\" dev %s; done\nip -4 -o addr show dev %s | grep -q ' %s ' || sudo -n ip addr add %s dev %s\n", br, addr, br, br, addr, addr, br)
}

// diskCmd makes a VM's disk (a copy-on-write layer on the image) and grows it to its size.
func (l *Lab) diskCmd(v VM, im *Image) string {
	disk := l.VMDir() + "/" + v.ID + ".qcow2"
	// a layer on the image (its format read from the file: qcow2, or raw for an .iso or .img)
	layer := func(dst, base string, booted bool) string {
		pick := ""
		if booted { // a copy of the image booted once (its folders made): a persona can go in before the first boot
			pick = "[ -f \"$b" + BootedSuffix + "\" ] && b=\"$b" + BootedSuffix + "\"; "
		}
		// when it cannot be made, say why in plain words; a damaged image loses its .sha256 so the next Start copies it again
		return fmt.Sprintf(" [ -f %s ] || { b=\"$HOME/%s/%s\"; %sif [ ! -f \"$b\" ]; then rm -f \"$b.sha256\"; echo 'fail %s could not make its disk: the image %s is not on this host (Start copies it again)'; else f=$(qemu-img info \"$b\" 2>/dev/null | sed -n 's/^file format: //p' | head -1); [ -n \"$f\" ] || rm -f \"$HOME/%s/%s.sha256\"; e=$(qemu-img create -q -f qcow2 -F \"${f:-qcow2}\" -b \"$b\" %s 2>&1) || echo \"fail %s could not make its disk from %s: $(echo $e | tr '\\n' ' ' | cut -c1-200)$( [ -n \"$f\" ] || echo ' (the image on this host is damaged: Start again to copy it anew)')\"; fi; }\n", Q(dst), l.ImageDir(), base, pick, v.ID, base, l.ImageDir(), base, Q(dst), v.ID, base)
	}
	s := layer(disk, im.FileName, im.Persona != nil)
	for _, d := range im.Disks {
		if strings.HasPrefix(d.Slot, "hd") {
			s += layer(l.VMDir()+"/"+v.ID+"-"+d.Slot+".qcow2", d.FileName, false)
		}
	}
	if v.DiskGB > 0 {
		s += fmt.Sprintf(" cur=$(qemu-img info --output=json %s 2>/dev/null | sed -n 's/.*\"virtual-size\": *\\([0-9]*\\).*/\\1/p' | head -1); [ -n \"$cur\" ] && [ \"$cur\" -lt %d ] && qemu-img resize -q %s %dG\n", Q(disk), int64(v.DiskGB)<<30, Q(disk), v.DiskGB)
	}
	return s
}

// BootedSuffix names the copy of an image that booted once (next to it).
const BootedSuffix = ".booted.qcow2"

// BootedScript keeps a VM's disk, just after its first boot (powered off,
// nothing written into it yet), as the image's booted copy: the next switches
// from that image start on it, so their persona file goes in before their
// first boot and they boot once. "booted" when made, nothing when there is one.
func (l *Lab) BootedScript(v VM, im *Image) string {
	b := "$HOME/" + l.ImageDir() + "/" + im.FileName + BootedSuffix
	return fmt.Sprintf("b=\"%s\"; [ -f \"$b\" ] || { qemu-img convert -O qcow2 %s/%s.qcow2 \"$b.tmp\" && mv \"$b.tmp\" \"$b\" && echo booted; } 2>&1 | tail -1\n", b, Q(l.VMDir()), v.ID)
}

// PrepareScript makes the disks of VMs without starting them.
func (l *Lab) PrepareScript(vms []VM, imgs map[string]*Image) string {
	var b strings.Builder
	fmt.Fprintf(&b, "mkdir -p %s || exit 1\n", Q(l.VMDir()))
	for _, v := range vms {
		if im := imgs[v.Image]; im != nil {
			b.WriteString(l.diskCmd(v, im))
		}
	}
	return b.String()
}

// StopScript stops VMs (and removes their taps in bridge mode).
func (l *Lab) StopScript(ids []string) string {
	var b strings.Builder
	dir := l.VMDir()
	for _, id := range ids {
		fmt.Fprintf(&b, "if %s; then kill \"$p\" 2>/dev/null; fi; rm -f %s/%s.pid\n", qemuUp(Q(dir)+"/"+id+".pid"), Q(dir), id)
		if l.Mgmt != "forward" && l.Mgmt != "" {
			if v := l.VMByID(id); v != nil {
				fmt.Fprintf(&b, "sleep 0.3; sudo -n ip link del %s 2>/dev/null\n", l.tap(*v))
				if ip := l.mgmtAddr(*v); l.Mgmt == "cloud" && ip != "" {
					fmt.Fprintf(&b, "sudo -n ip route del %s/32 dev %s 2>/dev/null\n", ip, l.Bridge())
				}
			}
		}
		if v := l.VMByID(id); v != nil {
			for _, n := range v.Uplinks {
				fmt.Fprintf(&b, "sudo -n ip link del %s 2>/dev/null\n", l.upTap(*v, n))
			}
		}
		fmt.Fprintf(&b, "echo 'stopped %s'\n", id)
	}
	return b.String()
}

// ResetScript stops VMs and throws their disks away: they boot as from the image again.
func (l *Lab) ResetScript(ids []string) string {
	var b strings.Builder
	b.WriteString(l.StopScript(ids))
	for _, id := range ids {
		fmt.Fprintf(&b, "sleep 0.5; rm -f %s/%s.qcow2 %s/%s-hd?.qcow2 %s/%s.log\n", Q(l.VMDir()), id, Q(l.VMDir()), id, Q(l.VMDir()), id)
	}
	return b.String()
}

// StatusScript prints "clk <ticks per second>", a line per VM: "up <id> <CPU
// ticks used so far>" or "down <id>",
// then "log <id> <base64 of the console log's end>" for the ones in tails, and
// "ready <id>" when its console log (since it started) shows its ready text:
// the end alone loses it once the switch printed more (a login, show commands).
func (l *Lab) StatusScript(tails []string, ready ...map[string]string) string {
	dir := Q(l.VMDir())
	s := "cd " + dir + " 2>/dev/null || exit 0\nclk=$(getconf CLK_TCK 2>/dev/null || echo 100); echo \"clk $clk\"\n" + statusHost + "for p in *.pid; do [ -e \"$p\" ] || continue; n=${p%.pid}; pid=$(cat \"$p\")\n" +
		" if tw_up \"$pid\"; then echo \"up $n $(tw_use \"$pid\")\"; c=/sys/fs/cgroup/termwright/$n/cpu.stat; [ -r \"$c\" ] && echo \"thr $n $(awk '/^nr_throttled/{a=$2} /^throttled_usec/{b=$2} END{print a+0, b+0}' \"$c\")\"; else echo \"down $n\"; fi; done\n"
	if l.Mgmt == "nat" { // the DHCP leases of the NAT network (libvirt), then the host's neighbours
		br := Q(l.NatBridge())
		s += fmt.Sprintf("f=/var/lib/libvirt/dnsmasq/%s.status; { cat $f 2>/dev/null || sudo -n cat $f 2>/dev/null; } | awk -F'\"' '/\"ip-address\"/{ip=$4} /\"mac-address\"/{mac=$4} /}/{if(ip!=\"\"&&mac!=\"\")print \"lease\",mac,ip; ip=\"\";mac=\"\"}'\n", l.NatBridge())
		s += fmt.Sprintf("ip neigh show dev %s 2>/dev/null | awk '$2==\"lladdr\"&&$1~/^[0-9.]+$/{print \"lease\",$3,$1}'\n", br)
		s += fmt.Sprintf("echo \"natnet $(ip -4 -o addr show dev %s 2>/dev/null | awk '{print $4}' | head -1)\"\n", br)
	}
	for _, id := range tails {
		s += fmt.Sprintf("[ -f %s.log ] && echo \"log %s $(tail -c 4000 %s.log | base64 | tr -d '\\n')\"\n", id, id, id)
		if len(ready) > 0 && ready[0][id] != "" {
			var e []string
			for _, r := range ReadyTexts(ready[0][id]) {
				e = append(e, "-e "+Q(r))
			}
			s += fmt.Sprintf("grep -qaF %s %s.log 2>/dev/null && echo \"ready %s\"\n", strings.Join(e, " "), id, id)
		}
	}
	return s
}

// Status is what StatusScript found.
type Status struct {
	Clk      float64               // CPU ticks per second
	MemTotal int64                 // the host's memory, MB
	MemFree  int64                 // available now, MB
	Cores    int                   // the host's CPU cores
	Load     float64               // its load average
	Up       map[string]float64    // running VMs and the CPU ticks they used
	Thr      map[string][2]float64 // its cgroup's throttling so far: times held back by its CPU limit, and microseconds
	RSS      map[string]int64      // their memory in use (resident), MB
	Log      map[string]string     // console log ends
	Ready    map[string]bool       // the console log shows the image's ready text
	Leases   map[string]string     // nat: MAC address → IPv4 address on the NAT network
	NatNet   string                // nat: the host's address on it (192.168.122.1/24)
}

// ParseStatus reads StatusScript's output.
func ParseStatus(out string, b64 func(string) ([]byte, error)) Status {
	st := Status{Up: map[string]float64{}, RSS: map[string]int64{}, Log: map[string]string{}, Ready: map[string]bool{}, Leases: map[string]string{}}
	for _, line := range strings.Split(out, "\n") {
		f := strings.Fields(line)
		switch {
		case len(f) == 4 && f[0] == "thr":
			n, _ := strconv.ParseFloat(f[2], 64)
			us, _ := strconv.ParseFloat(f[3], 64)
			if st.Thr == nil {
				st.Thr = map[string][2]float64{}
			}
			st.Thr[f[1]] = [2]float64{n, us}
		case len(f) == 3 && f[0] == "mem":
			st.MemTotal, _ = strconv.ParseInt(f[1], 10, 64)
			st.MemFree, _ = strconv.ParseInt(f[2], 10, 64)
		case len(f) == 3 && f[0] == "cores":
			st.Cores, _ = strconv.Atoi(f[1])
			st.Load, _ = strconv.ParseFloat(f[2], 64)
		case len(f) == 3 && f[0] == "lease":
			if m := strings.ToLower(f[1]); st.Leases[m] == "" { // the leases first
				st.Leases[m] = f[2]
			}
		case len(f) == 2 && f[0] == "ready":
			st.Ready[f[1]] = true
		case len(f) == 2 && f[0] == "natnet":
			st.NatNet = f[1]
		case len(f) == 2 && f[0] == "clk":
			st.Clk, _ = strconv.ParseFloat(f[1], 64)
		case len(f) >= 2 && f[0] == "up":
			c := 0.0
			if len(f) > 2 {
				c, _ = strconv.ParseFloat(f[2], 64)
			}
			st.Up[f[1]] = c
			if len(f) > 3 {
				if kb, err := strconv.ParseInt(f[3], 10, 64); err == nil {
					st.RSS[f[1]] = kb / 1024
				}
			}
		case len(f) >= 2 && f[0] == "log":
			if len(f) == 3 {
				if raw, err := b64(f[2]); err == nil {
					st.Log[f[1]] = CleanConsole(string(raw))
				}
			} else {
				st.Log[f[1]] = ""
			}
		}
	}
	return st
}

var ansi = regexp.MustCompile(`\x1b\[[0-9;?]*[A-Za-z]|\x1b[()][A-Z0-9]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\r`)

// CleanConsole removes terminal escape sequences and telnet bytes from console text.
func CleanConsole(s string) string {
	s = ansi.ReplaceAllString(s, "")
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c == 0xff && i+1 < len(s) { // telnet IAC
			if s[i+1] >= 251 && s[i+1] <= 254 {
				i += 2
			} else {
				i++
			}
			continue
		}
		if c == '\n' || c == '\t' || c >= 0x20 && c != 0x7f {
			b.WriteByte(c)
		}
	}
	return b.String()
}

// Ready says whether the console log shows the image's ready text.
func (im *Image) ReadyIn(log string) bool {
	if im.Ready == "" {
		return true
	}
	for _, r := range ReadyTexts(im.Ready) {
		if strings.Contains(log, r) {
			return true
		}
	}
	// a Linux computer that logs in by itself shows no login prompt (an installed Alpine
	// gives root a shell on the serial console): a shell prompt waiting at the end of the console is as good
	if (strings.EqualFold(im.DeviceType, "Linux") || len(im.PortAddr) > 0) && im.Prompt != "" && log != "" { // "LINUX" when its type came from a device pack
		tail := log
		if len(tail) > 200 {
			tail = tail[len(tail)-200:]
		}
		if re, err := regexp.Compile(im.Prompt); err == nil && re.MatchString(tail) {
			return true
		}
	}
	return false
}

// ReadyTexts: an image's ready text can name several, separated by | (any of them means booted).
func ReadyTexts(r string) []string {
	var out []string
	for _, x := range strings.Split(r, "|") {
		if x = strings.TrimSpace(x); x != "" {
			out = append(out, x)
		}
	}
	return out
}

// gatewayPrefix: the bridge's own address (the network's first) with its bits.
func (l *Lab) gatewayPrefix() string {
	p, err := netip.ParsePrefix(l.MgmtNet)
	if err != nil {
		return "10.99.0.1/24"
	}
	return p.Masked().Addr().Next().String() + "/" + strconv.Itoa(p.Bits())
}

// Address gives VM index i its management address and gateway.
// FreeAddress is the management address a VM gets: its slot's, or the next one
// no other VM of the lab on the same host network has (a switch removed or moved
// earlier leaves the others' addresses as they were).
func (l *Lab) FreeAddress(v VM) (string, string) {
	i := l.Slot(v)
	ip, gw := l.Address(i)
	if ip == "" || ip == "10.0.2.15/24" {
		return ip, gw
	}
	used := map[string]bool{}
	for _, o := range l.VMs {
		if o.ID != v.ID && o.MgmtIP != "" {
			if _, far := l.remote[o.ID]; !far {
				used[o.MgmtIP] = true
			}
		}
	}
	for a := range l.Taken {
		used[a] = true
	}
	for k := 0; used[ip] && k < 250; k++ {
		i++
		ip, gw = l.Address(i)
	}
	return ip, gw
}

func (l *Lab) Address(i int) (string, string) {
	if l.Mgmt == "lan" && !l.LanFixed || l.Mgmt == "nat" {
		return "", "" // from the network's DHCP; learned from the switch or the host's DHCP leases
	}
	if l.Mgmt == "cloud" || l.Mgmt == "lan" { // from the first address on, the host's network's gateway
		p, err := netip.ParsePrefix(l.MgmtNet)
		if err != nil {
			return "", ""
		}
		a := p.Addr()
		for k := 0; k < i; k++ {
			a = a.Next()
		}
		return a.String() + "/" + strconv.Itoa(p.Bits()), l.CloudGw
	}
	if l.Mgmt != "bridge" {
		return "10.0.2.15/24", "10.0.2.2" // QEMU's user-mode network, the same in every VM
	}
	p, err := netip.ParsePrefix(l.MgmtNet)
	if err != nil {
		p = netip.MustParsePrefix("10.99.0.0/24")
	}
	gw := p.Masked().Addr().Next()
	a := gw
	for k := 0; k < 10+i; k++ {
		a = a.Next()
	}
	return a.String() + "/" + strconv.Itoa(p.Bits()), gw.String()
}

// FreeDataPort is the lowest data port of v without a cable.
func (l *Lab) FreeDataPort(v VM, im *Image) int {
	used := map[int]bool{}
	for _, c := range l.Cables {
		if c.A == v.ID {
			used[c.APort] = true
		}
		if c.B == v.ID {
			used[c.BPort] = true
		}
	}
	for n := 1; n <= im.DataPorts(); n++ {
		if !used[n] {
			return n
		}
	}
	return 0
}

// Wire cables new VMs: "leaf-spine" (the lab's first two VMs are the cores,
// linked to each other; every other VM to both), "chain", "ring" or "".
func (l *Lab) Wire(add []VM, kind string, imgs map[string]*Image) {
	link := func(a, b VM) {
		pa, pb := l.FreeDataPort(a, imgs[a.Image]), l.FreeDataPort(b, imgs[b.Image])
		if pa > 0 && pb > 0 {
			l.Cables = append(l.Cables, Cable{A: a.ID, APort: pa, B: b.ID, BPort: pb})
		}
	}
	switch kind {
	case "leaf-spine":
		if len(l.VMs) < 2 {
			return
		}
		cores := l.VMs[:2]
		isNew := map[string]bool{}
		for _, v := range add {
			isNew[v.ID] = true
		}
		if isNew[cores[1].ID] {
			link(cores[0], cores[1])
		}
		for _, v := range add {
			if v.ID == cores[0].ID || v.ID == cores[1].ID {
				continue
			}
			link(cores[0], v)
			link(cores[1], v)
		}
	case "chain", "ring":
		seq := add
		isNew := map[string]bool{}
		for _, v := range add {
			isNew[v.ID] = true
		}
		for i := len(l.VMs) - 1; i >= 0; i-- { // added to a lab: they go on from its last switch
			if !isNew[l.VMs[i].ID] {
				seq = append([]VM{l.VMs[i]}, add...)
				break
			}
		}
		for i := 0; i+1 < len(seq); i++ {
			link(seq[i], seq[i+1])
		}
		if kind == "ring" && len(seq) > 2 {
			link(seq[len(seq)-1], seq[0])
		}
	}
}

// WireOpts says how new VMs are cabled: the shape, which are spines (Leaf-spine)
// or the hub (Star: the first spine), how many cables per pair (2 or more make a
// LAG on both ends, in LagMode).
type WireOpts struct {
	Kind    string          // leaf-spine, full-mesh, star, line (chain), ring, "" or none
	Spines  map[string]bool // VM ids
	Per     int
	LagMode string // lacp, static ("" = cables only)
	Own     bool   // cable the new VMs only among themselves (never to the lab's other VMs)
}

// WireWith cables new VMs (see WireOpts). Leaf-spine without spines is Wire's (the lab's first two are the cores).
func (l *Lab) WireWith(add []VM, o WireOpts, imgs map[string]*Image) {
	if o.Own && len(l.VMs) > len(add) { // a lab of only the new ones: the shape cannot reach the others
		t := *l
		t.VMs, t.Cables, t.Lags = add, slices.Clone(l.Cables), slices.Clone(l.Lags)
		o.Own = false
		t.WireWith(add, o, imgs)
		l.Cables, l.Lags = t.Cables, t.Lags
		return
	}
	kind := o.Kind
	if kind == "line" {
		kind = "chain"
	}
	// hosts (Linux computers) are end users: each goes on one edge switch, not into the shape
	var hosts, sws []VM
	for _, v := range add {
		if im := imgs[v.Image]; v.Role == "host" || v.Role == "pc" || im != nil && len(im.PortAddr) > 0 {
			hosts = append(hosts, v)
		} else {
			sws = append(sws, v)
		}
	}
	if len(hosts) > 0 && kind != "" && kind != "none" {
		l.WireWith(sws, o, imgs)
		var edge []VM
		for _, v := range sws {
			if !o.Spines[v.ID] || kind == "full-mesh" || kind == "chain" || kind == "ring" {
				edge = append(edge, v)
			}
		}
		if len(edge) == 0 && kind == "star" {
			edge = sws
		}
		if len(edge) == 0 { // added to a lab: its own access switches, else any switch
			for _, v := range l.VMs {
				if im := imgs[v.Image]; v.Role != "host" && v.Role != "pc" && v.Role != "core" && (im == nil || len(im.PortAddr) == 0) && !slices.ContainsFunc(add, func(x VM) bool { return x.ID == v.ID }) {
					edge = append(edge, v)
				}
			}
		}
		for i, h := range hosts {
			if len(edge) == 0 {
				break
			}
			sw := edge[i%len(edge)]
			x, y := l.FreeDataPort(sw, imgs[sw.Image]), l.FreeDataPort(h, imgs[h.Image])
			if x != 0 && y != 0 {
				l.Cables = append(l.Cables, Cable{A: sw.ID, APort: x, B: h.ID, BPort: y})
			}
		}
		return
	}
	if len(o.Spines) == 0 && o.Per <= 1 && (kind == "leaf-spine" || kind == "chain" || kind == "ring") {
		l.Wire(add, kind, imgs)
		return
	}
	per := max(1, o.Per)
	link := func(a, b VM) {
		var pa, pb []int
		for range per {
			x, y := l.FreeDataPort(a, imgs[a.Image]), l.FreeDataPort(b, imgs[b.Image])
			if x == 0 || y == 0 {
				break
			}
			l.Cables = append(l.Cables, Cable{A: a.ID, APort: x, B: b.ID, BPort: y})
			pa, pb = append(pa, x), append(pb, y)
		}
		if len(pa) > 1 && o.LagMode != "" {
			l.addLag(a.ID, o.LagMode, pa)
			l.addLag(b.ID, o.LagMode, pb)
		}
	}
	var spines, leaves []VM
	for _, v := range add {
		if o.Spines[v.ID] {
			spines = append(spines, v)
		} else {
			leaves = append(leaves, v)
		}
	}
	switch kind {
	case "leaf-spine":
		if len(spines) == 0 { // the lab's own spines (added to a lab)
			for _, v := range l.VMs {
				if o.Spines[v.ID] || v.Role == "core" {
					spines = append(spines, v)
				}
			}
		}
		for _, lf := range leaves {
			for _, sp := range spines {
				link(sp, lf)
			}
		}
	case "full-mesh":
		for i := range add {
			for j := i + 1; j < len(add); j++ {
				link(add[i], add[j])
			}
		}
	case "star":
		if len(add) < 2 {
			return
		}
		hub := add[0]
		if len(spines) > 0 {
			hub = spines[0]
		}
		for _, v := range add {
			if v.ID != hub.ID {
				link(hub, v)
			}
		}
	case "chain", "ring":
		for i := 0; i+1 < len(add); i++ {
			link(add[i], add[i+1])
		}
		if kind == "ring" && len(add) > 2 {
			link(add[len(add)-1], add[0])
		}
	}
}

// addLag marks a LAG of ports on a VM (named LAG 1, LAG 2… on that VM).
func (l *Lab) addLag(vm, mode string, ports []int) {
	used := map[string]bool{}
	for _, g := range l.Lags {
		if g.VM == vm {
			used[g.Name] = true
		}
	}
	name := ""
	for n := 1; ; n++ {
		if name = "LAG " + strconv.Itoa(n); !used[name] {
			break
		}
	}
	l.Lags = append(l.Lags, Lag{VM: vm, Name: name, Mode: mode, Ports: slices.Sorted(slices.Values(ports)), Source: "user"})
}

// DefaultDNS: the name servers when the lab has none set.
var DefaultDNS = []string{"8.8.8.8", "1.1.1.1"}

// DNSServers: the lab's name servers (its own, or DefaultDNS).
func (l *Lab) DNSServers() []string {
	if len(l.DNS) > 0 {
		return l.DNS
	}
	return DefaultDNS
}

// Fill puts a VM's values into a day-0 command.
func Fill(cmd string, v VM, n int) string {
	addr, bits := v.MgmtIP, ""
	if p, err := netip.ParsePrefix(v.MgmtIP); err == nil {
		addr, bits = p.Addr().String(), strconv.Itoa(p.Bits())
	}
	mask := ""
	if b, err := strconv.Atoi(bits); err == nil {
		m := uint32(0xffffffff) << (32 - b)
		mask = fmt.Sprintf("%d.%d.%d.%d", m>>24, m>>16&255, m>>8&255, m&255)
	}
	dns := v.LabDNS
	if len(dns) == 0 {
		dns = DefaultDNS
	}
	if v.DNS != "" { // a computer's own comes first
		dns = append([]string{v.DNS}, slices.DeleteFunc(slices.Clone(dns), func(x string) bool { return x == v.DNS })...)
	}
	dns2 := dns[len(dns)-1]
	if len(dns) > 1 {
		dns2 = dns[1]
	}
	r := strings.NewReplacer("{hostname}", v.Name, "{mgmtIp}", v.MgmtIP, "{mgmtAddr}", addr, "{mgmtBits}", bits, "{mgmtMask}", mask, "{gateway}", v.Gateway, "{n}", strconv.Itoa(n),
		"{dnsList}", strings.Join(dns, " "), "{dns2}", dns2, "{dns}", dns[0])
	return r.Replace(cmd)
}

// Q quotes for a POSIX shell (paths relative to the home folder stay unquoted when safe).
func Q(s string) string {
	if regexp.MustCompile(`^[A-Za-z0-9_./:=,@+-]+$`).MatchString(s) {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// qemuUp is a shell test: the process in a pid file is alive and is QEMU (a pid file left from before a
// reboot, or from another machine sharing the home folder, can name some other process).
// peersOf is where a VM's cabled data ports send: the other end's UDP port by port, and its host's address
// ("" = this host).
func (l *Lab) peersOf(v VM) (peer map[int]int, peerAt map[int]string) {
	peer, peerAt = map[int]int{}, map[int]string{}
	for _, c := range l.Cables {
		if c.A == v.ID {
			if o := l.VMByID(c.B); o != nil {
				peer[c.APort], peerAt[c.APort] = l.udpPort(*o, c.BPort), l.remote[o.ID]
			}
		}
		if c.B == v.ID {
			if o := l.VMByID(c.A); o != nil {
				peer[c.BPort], peerAt[c.BPort] = l.udpPort(*o, c.APort), l.remote[o.ID]
			}
		}
	}
	if v.Relayed { // its peers may still send to its old host (a relay there forwards): listen on all addresses
		for n, at := range peerAt {
			if at == "" {
				peerAt[n] = "127.0.0.1" // the other end on this host
			}
		}
	}
	return peer, peerAt
}

// dataSocket is the UDP socket of a data port (QEMU's socket netdev options): to the other end of its cable (on
// another host: a tunnel between the hosts), or, without a cable, one a test port can use (its link is down until then).
func (l *Lab) dataSocket(v VM, n int, peer map[int]int, peerAt map[int]string) string {
	p, ok := peer[n]
	switch {
	case ok && peerAt[n] != "":
		return fmt.Sprintf("udp=%s:%d,localaddr=0.0.0.0:%d", peerAt[n], p, l.udpPort(v, n))
	case ok:
		return fmt.Sprintf("udp=127.0.0.1:%d,localaddr=127.0.0.1:%d", p, l.udpPort(v, n))
	}
	li, se := l.TesterPorts(v, n)
	return fmt.Sprintf("udp=127.0.0.1:%d,localaddr=127.0.0.1:%d", li, se)
}

func qemuUp(pidfile string) string {
	return `{ p=$(cat ` + pidfile + ` 2>/dev/null) && [ -n "$p" ] && { grep -q qemu /proc/$p/comm 2>/dev/null || { [ ! -d /proc/self ] && ps -p "$p" -o comm= 2>/dev/null | grep -q qemu; }; }; }`
}

// statusHost is the status script's part for the host itself (memory, cores, load) and its helpers tw_up (a pid
// is a running QEMU) and tw_use (its CPU ticks and resident KB): from /proc on Linux, from sysctl, vm_stat and
// ps on a Mac (microcontrollers run on this computer).
const statusHost = `if [ -d /proc/self ]; then
awk '/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} END{print "mem " int(t/1024) " " int(a/1024)}' /proc/meminfo
echo "cores $(nproc) $(cut -d' ' -f1 /proc/loadavg)"
tw_up() { kill -0 "$1" 2>/dev/null && grep -q qemu /proc/$1/comm 2>/dev/null; }
tw_use() { echo "$(awk '{print $14+$15}' /proc/$1/stat 2>/dev/null) $(awk '/^VmRSS:/{print $2}' /proc/$1/status 2>/dev/null)"; }
else
echo "mem $(( $(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1048576 )) $(vm_stat 2>/dev/null | awk '/page size of/{s=$8} /^Pages (free|inactive|speculative)/{f+=$NF} END{print int(f*s/1048576)}')"
echo "cores $(sysctl -n hw.ncpu 2>/dev/null) $(sysctl -n vm.loadavg 2>/dev/null | awk '{print $2}')"
tw_up() { kill -0 "$1" 2>/dev/null && ps -p "$1" -o comm= 2>/dev/null | grep -q qemu; }
tw_use() { ps -p "$1" -o time=,rss= 2>/dev/null | awk -v k="$clk" '{t=$1; d=0; if (index(t, "-")) { split(t, x, "-"); d=x[1]; t=x[2] } n=split(t, a, ":"); s=0; for (i=1; i<=n; i++) s=s*60+a[i]; print int((s+d*86400)*k), $2}'; }
fi
`

func joinArgs(a []string) string {
	q := make([]string, len(a))
	for i, s := range a {
		q[i] = Q(s)
	}
	return strings.Join(q, " ")
}

// splitArgs splits options at spaces, keeping "quoted parts" together.
func splitArgs(s string) []string {
	var out []string
	var cur strings.Builder
	quote := byte(0)
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case quote != 0 && c == quote:
			quote = 0
		case quote == 0 && (c == '"' || c == '\''):
			quote = c
		case quote == 0 && (c == ' ' || c == '\t' || c == '\n'):
			if cur.Len() > 0 {
				out = append(out, cur.String())
				cur.Reset()
			}
		default:
			cur.WriteByte(c)
		}
	}
	if cur.Len() > 0 {
		out = append(out, cur.String())
	}
	return out
}

func orInt(v ...int) int {
	for _, x := range v {
		if x > 0 {
			return x
		}
	}
	return 0
}

// SortVMs orders VMs by index.
func SortVMs(v []VM) { sort.Slice(v, func(i, j int) bool { return v[i].Index < v[j].Index }) }

// NextSerial is the serial number i steps after start: its last number
// counts up, keeping its width ("AR022205Q-40036", 2 → "AR022205Q-40038").
func NextSerial(start string, i int) string {
	if start == "" || i == 0 {
		return start
	}
	j := len(start)
	for j > 0 && start[j-1] >= '0' && start[j-1] <= '9' {
		j--
	}
	digits := start[j:]
	if digits == "" {
		return fmt.Sprintf("%s-%d", start, i)
	}
	n, _ := strconv.ParseUint(digits, 10, 64)
	return start[:j] + fmt.Sprintf("%0*d", len(digits), n+uint64(i))
}

// NextMAC is the base MAC of the i-th switch from start: each switch keeps a
// block of 64 addresses (its ports take the first ones).
func NextMAC(start string, i int) string {
	hw, err := net.ParseMAC(start)
	if err != nil || len(hw) != 6 {
		return ""
	}
	x := uint64(hw[0])<<40 | uint64(hw[1])<<32 | uint64(hw[2])<<24 | uint64(hw[3])<<16 | uint64(hw[4])<<8 | uint64(hw[5])
	x += uint64(i) * 64
	return fmt.Sprintf("%02x:%02x:%02x:%02x:%02x:%02x", byte(x>>40), byte(x>>32), byte(x>>24), byte(x>>16), byte(x>>8), byte(x))
}

// QemuMM is a QEMU version's major.minor ("8.2.2 (Debian…)" or "QEMU emulator version 8.2.2" → "8.2"); "" when not one.
func QemuMM(ver string) string {
	m := regexp.MustCompile(`(\d+)\.(\d+)(?:\.\d+)?`).FindStringSubmatch(ver)
	if m == nil {
		return ""
	}
	return m[1] + "." + m[2]
}

// QemuOlder: version a is older than b (major.minor; false when either is not known).
func QemuOlder(a, b string) bool {
	x, y := QemuMM(a), QemuMM(b)
	if x == "" || y == "" {
		return false
	}
	var a1, a2, b1, b2 int
	fmt.Sscanf(x, "%d.%d", &a1, &a2)
	fmt.Sscanf(y, "%d.%d", &b1, &b2)
	return a1 < b1 || a1 == b1 && a2 < b2
}

// QemuMin is the oldest QEMU Termwright's lab works with (filter-dump captures, migration settings, NBD disk mirroring).
const QemuMin = "4.2"

// CPUScript puts a running VM's QEMU in its CPU limit and share: a cgroup of
// its own under /sys/fs/cgroup/termwright (cgroup v2, with sudo), or, without
// them, a lower priority (nice) for a share under 100. It prints
// "cpu <id> cgroup|nice|none|fail <why>".
func (l *Lab) CPUScript(v VM) string {
	quota := "max"
	if v.CPUMax > 0 {
		quota = strconv.Itoa(max(1000, int(v.CPUMax*100000)))
	}
	w := v.CPUWeight
	if w <= 0 {
		w = 100
	}
	w = min(w, 10000)
	nice := 0
	if w < 100 {
		nice = 10
	}
	g := "/sys/fs/cgroup/termwright"
	return fmt.Sprintf(`p=$(cat %[1]s/%[2]s.pid 2>/dev/null)
if [ -z "$p" ] || ! [ -d /proc/$p ]; then echo "cpu %[2]s none not running"
elif [ -f /sys/fs/cgroup/cgroup.controllers ] && grep -qw cpu /sys/fs/cgroup/cgroup.controllers && sudo -n true 2>/dev/null; then
 sudo -n mkdir -p %[3]s/%[2]s && { grep -qw cpu %[3]s/cgroup.subtree_control || echo +cpu | sudo -n tee %[3]s/cgroup.subtree_control >/dev/null; } &&
 echo "%[4]s 100000" | sudo -n tee %[3]s/%[2]s/cpu.max >/dev/null && echo %[5]d | sudo -n tee %[3]s/%[2]s/cpu.weight >/dev/null &&
 echo $p | sudo -n tee %[3]s/%[2]s/cgroup.procs >/dev/null && echo "cpu %[2]s cgroup" || echo "cpu %[2]s fail could not use the cgroup %[3]s/%[2]s"
elif [ %[4]s = max ] && [ %[5]d -le 100 ]; then renice -n %[6]d -p $p >/dev/null 2>&1; echo "cpu %[2]s nice"
else echo "cpu %[2]s fail a CPU limit needs cgroup v2 and sudo without a password on the host"
fi
`, Q(l.VMDir()), v.ID, g, quota, w, nice)
}

// CPUReqM is its CPU request in millicores (from the older share when it has none: weight 50 = 500m).
func (v VM) CPUReqM() int {
	if v.CPUReq > 0 {
		return v.CPUReq
	}
	return v.CPUWeight * 10
}

// CPULimM is its CPU limit in millicores (0 = none).
func (v VM) CPULimM() int {
	if v.CPULim > 0 {
		return v.CPULim
	}
	return int(v.CPUMax*1000 + 0.5)
}

// SetCPUReq sets its request and limit (millicores, 0 = none) and the cgroup values they give.
func (v *VM) SetCPUReq(req, lim int) {
	v.CPUReq, v.CPULim = req, lim
	v.CPUMax = float64(lim) / 1000
	v.CPUWeight = 0
	if req > 0 {
		v.CPUWeight = min(10000, max(1, (req+5)/10))
	}
}

// HasNet says whether a computer has data-port addresses, gateways or a DNS server to type.
func (v VM) HasNet() bool {
	return len(v.Addrs) > 0 || len(v.Addrs6) > 0 || v.DataGw != "" || v.DataGw6 != "" || v.DNS != ""
}
