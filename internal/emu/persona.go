package emu

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"path"
	"regexp"
	"strconv"
	"strings"
	"text/template"
)

// A persona makes a plain VM image act as a given device: a file the image
// reads at boot (for example the model, serial numbers, modules and stack
// members it should be), written into the VM's disk while it is off, then
// booted. The image profile defines the file (its path in the VM and a Go
// text/template), the models to choose from and extra values; each VM keeps
// its choice. Termwright knows no persona of its own - image profiles bring them.

// PersonaDef is an image's persona file.
type PersonaDef struct {
	Name      string         `json:"name"`     // what it is called ("Lab identity")
	File      string         `json:"file"`     // its path in the VM (/scratch/config.yaml)
	Template  string         `json:"template"` // Go text/template over PersonaData
	Models    []PersonaModel `json:"models"`
	Values    []PersonaValue `json:"values"`              // more fields, the same for all slots
	Stack     bool           `json:"stack"`               // the persona can be a stack of several slots
	Modules   string         `json:"modules"`             // what a module is called ("VIM")
	OSName    string         `json:"osName"`              // what the image is called as such a device (shown after the model)
	FSHas     []string       `json:"fsHas,omitempty"`     // names at the top of the filesystem the file goes on, when the image mounts it from its own scripts
	Check     string         `json:"check"`               // a CLI command whose output names the model once the persona took ("show version")
	SerialMax int            `json:"serialMax,omitempty"` // the longest serial number the image takes: a longer one keeps its last characters
	SerialSIM bool           `json:"serialSim,omitempty"` // the image takes only SIMxxxx-xxxx: any serial becomes that, from its last 8 letters and digits
	Extra     []PersonaFile  `json:"extra,omitempty"`     // more files written with it (an image that keeps its own copy of the identity elsewhere)
}

// PersonaFile is a second file a persona writes into the disk, from its own template over PersonaData.
type PersonaFile struct {
	File     string   `json:"file"`            // its path in the VM (/boot/flash/net.conf)
	Mount    string   `json:"mount"`           // where its filesystem is mounted in the VM (/boot): the file goes at File's place under it
	Template string   `json:"template"`        // Go text/template over PersonaData
	FSHas    []string `json:"fsHas,omitempty"` // names at the top of that filesystem, which pick it
}

// ExtraFor is the persona's extra file i as a file to write: its text and its place in its filesystem.
func (d *PersonaDef) ExtraFor(i int, vm VM, p *Persona) (text, mount, rel string, err error) {
	if d == nil || i < 0 || i >= len(d.Extra) {
		return "", "", "", nil
	}
	x := d.Extra[i]
	mount = path.Clean("/" + x.Mount)
	rel = strings.TrimPrefix(path.Clean("/"+x.File), mount)
	rel = strings.TrimPrefix(rel, "/")
	if rel == "" || strings.HasPrefix(rel, "..") {
		return "", "", "", fmt.Errorf("persona file %s is not under %s", x.File, x.Mount)
	}
	text, err = d.render(x.Template, vm, p)
	return text, mount, rel, err
}

var simSerial = regexp.MustCompile(`^SIM[0-9A-Z]{4}-[0-9A-Z]{4}$`)

// SerialFor is a slot's serial number as the image takes it.
func (d *PersonaDef) SerialFor(s string) string {
	if d != nil && d.SerialSIM && !simSerial.MatchString(s) {
		var b []byte
		for _, c := range strings.ToUpper(s) {
			if c >= '0' && c <= '9' || c >= 'A' && c <= 'Z' {
				b = append(b, byte(c))
			}
		}
		for len(b) < 8 {
			b = append([]byte{'0'}, b...)
		}
		b = b[len(b)-8:]
		return "SIM" + string(b[:4]) + "-" + string(b[4:])
	}
	if d != nil && d.SerialMax > 0 && len(s) > d.SerialMax {
		return s[len(s)-d.SerialMax:]
	}
	return s
}

// PersonaModel is a model a VM can be, with the modules it can take.
type PersonaModel struct {
	Name    string   `json:"name"`
	Modules []string `json:"modules"`
}

// PersonaValue is a field of the persona (a licence…).
type PersonaValue struct {
	Key     string `json:"key"`
	Label   string `json:"label"`
	Default string `json:"default"`
}

// Persona is a VM's choice.
type Persona struct {
	Slots   []Slot            `json:"slots"`
	Values  map[string]string `json:"values"`
	Applied string            `json:"applied,omitempty"` // hash of the file last written into its disk
	Took    string            `json:"took,omitempty"`    // Applied when the switch showed the model on its CLI
	Fail    string            `json:"fail,omitempty"`    // why the check after boot found another model (for Applied)
}

// Slot is one device of the persona (one stack member).
type Slot struct {
	Num    int       `json:"num"`
	Model  string    `json:"model"`
	Serial string    `json:"serial"`
	Module string    `json:"module"`
	Master bool      `json:"master"`
	Ports  []PortMap `json:"ports"`
}

// PortMap maps a front-panel port of a slot to one of the VM's network ports.
type PortMap struct {
	Port int `json:"port"`
	VIF  int `json:"vif"`
}

// PersonaData is what a persona template sees.
type PersonaData struct {
	Name   string // the VM's name (hostname)
	Stack  bool   // more than one slot
	Slots  []Slot
	Values map[string]string
}

// Render makes the persona file for a VM ("" when it has none).
func (d *PersonaDef) Render(vm VM, p *Persona) (string, error) {
	if d == nil {
		return "", nil
	}
	return d.render(d.Template, vm, p)
}

func (d *PersonaDef) render(tpl string, vm VM, p *Persona) (string, error) {
	if d == nil || p == nil || len(p.Slots) == 0 {
		return "", nil
	}
	t, err := template.New("persona").Funcs(template.FuncMap{"contains": strings.Contains, "hasPrefix": strings.HasPrefix, "trimPrefix": strings.TrimPrefix}).Option("missingkey=zero").Parse(tpl)
	if err != nil {
		return "", fmt.Errorf("persona template: %w", err)
	}
	vals := map[string]string{}
	for _, v := range d.Values {
		vals[v.Key] = v.Default
	}
	for k, v := range p.Values {
		if v != "" {
			vals[k] = v
		}
	}
	slots := append([]Slot(nil), p.Slots...)
	master := false
	for i := range slots {
		if slots[i].Num == 0 {
			slots[i].Num = i + 1
		}
		slots[i].Serial = d.SerialFor(slots[i].Serial)
		master = master || slots[i].Master
	}
	if !master {
		slots[0].Master = true
	}
	var b bytes.Buffer
	if err := t.Execute(&b, PersonaData{Name: vm.Name, Stack: len(slots) > 1, Slots: slots, Values: vals}); err != nil {
		return "", fmt.Errorf("persona template: %w", err)
	}
	return b.String(), nil
}

// Hash says whether a persona file changed since it was written. It names
// the writer too: a file written by an older writer (which could miss the
// partition: w2 took an empty mount-point folder) is written again.
func Hash(s string) string {
	h := sha256.Sum256([]byte(s))
	return "w3-" + hex.EncodeToString(h[:8])
}

// ParsePorts reads "10:1, 3:3" (front-panel port : VM port).
func ParsePorts(s string) ([]PortMap, error) {
	var out []PortMap
	for _, f := range strings.FieldsFunc(s, func(r rune) bool { return r == ',' || r == ' ' || r == ';' }) {
		a, b, ok := strings.Cut(f, ":")
		p, err1 := strconv.Atoi(a)
		v, err2 := strconv.Atoi(b)
		if !ok || err1 != nil || err2 != nil || p < 1 || v < 1 {
			return nil, fmt.Errorf("%q is not port:vm-port", f)
		}
		out = append(out, PortMap{Port: p, VIF: v})
	}
	return out, nil
}

// WriteFileScript writes content into the file at file (a path in the VM)
// in a VM's disk with libguestfs, on the host, while the VM is off. The
// filesystem is the one the image mounts at the file's folder: from the
// image's /etc/fstab (LABEL=, UUID= or a device), else one labelled like the
// folder (a "scratch" partition), else the folder itself on the root
// filesystem when nothing is mounted there. The file is read back. It prints
// "ok <filesystem> <path> (<how>)" or "fail <why>"; "fail no filesystem…"
// when the folder's filesystem does not exist yet (made on the first boot).
// has: names at the top of the wanted filesystem (from the profile), which
// pick it when nothing else says where the folder is (a partition the image
// mounts from its own start scripts). An empty folder on a root filesystem is
// taken for a mount point, not the place to write.
func (l *Lab) WriteFileScript(v VM, file, content string, has ...string) string {
	return l.WriteFileScriptAt(v, file, content, "", has...)
}

// WriteFileScriptAt is WriteFileScript with where the image keeps the file, as an earlier write found it
// ("<filesystem> <folder> <how>"): written straight there in one start of libguestfs (a third of the time),
// else found again as WriteFileScript does.
func (l *Lab) WriteFileScriptAt(v VM, file, content, known string, has ...string) string {
	return l.writeFileIn(v, path.Dir(file), path.Base(file), content, known, has...)
}

// WriteFileInScript is WriteFileScriptAt for a file below its filesystem's mount point: mount is where
// that filesystem is mounted in the VM, rel the file's path under it. The filesystem is the one has names.
func (l *Lab) WriteFileInScript(v VM, mount, rel, content string, has ...string) string {
	return l.writeFileIn(v, mount, rel, content, "", has...)
}

func (l *Lab) writeFileIn(v VM, dir, base, content, known string, has ...string) string {
	disk := l.VMDir() + "/" + v.ID + ".qcow2"
	label := path.Base(dir)
	tmp := l.VMDir() + "/" + v.ID + ".persona"
	return fmt.Sprintf(`command -v guestfish >/dev/null 2>&1 || { echo "fail libguestfs-tools (guestfish) is not installed on the host: use Set Up QEMU/KVM"; exit 0; }
export LIBGUESTFS_BACKEND=direct
for k in /boot/vmlinuz-*; do [ -e "$k" ] && [ ! -r "$k" ] && { sudo -n chmod 0644 /boot/vmlinuz-* 2>/dev/null; break; }; done # a kernel update: readable again where sudo allows it
kv=$(uname -r); kst="not needed"; kro=""; for k in /boot/vmlinuz-*; do [ -e "$k" ] && [ ! -r "$k" ] && kro=1; done
# libguestfs takes the newest kernel in /boot: one installed by an update, not booted yet and root only, stops it - so the running one is named
if [ -n "$kro" ] && [ -r "/boot/vmlinuz-$kv" ] && [ -d "/lib/modules/$kv" ]; then export SUPERMIN_KERNEL="/boot/vmlinuz-$kv" SUPERMIN_MODULES="/lib/modules/$kv" SUPERMIN_KERNEL_VERSION="$kv"; kst="used the running kernel /boot/vmlinuz-$kv"; fi
if [ -n "$kro" ] && [ ! -r "/boot/vmlinuz-$kv" ]; then # the running one is root only too: the same kernel from the distribution's package, in the lab folder (no root needed)
 kd="$HOME/%[8]s/kernel"; kf="$kd/vmlinuz-$kv"; mkdir -p "$kd"
 if [ ! -s "$kf" ]; then
  if command -v apt-get >/dev/null 2>&1 && command -v dpkg-deb >/dev/null 2>&1; then
   kst=$( exec 9>"$kd/.lock"; flock -w 300 9 2>/dev/null; [ -s "$kf" ] && { echo ok; exit 0; }
    kt=$(mktemp -d) || exit 0; cd "$kt" || exit 0
    o=$(apt-get download "linux-image-unsigned-$kv" 2>&1) || o=$(apt-get download "linux-image-$kv" 2>&1) || { echo "the package linux-image-unsigned-$kv could not be downloaded ($(echo $o | tr '\n' ' ' | cut -c1-150)) - sudo apt update on the host may help"; rm -rf "$kt"; exit 0; }
    for p in ./*.deb; do dpkg-deb -x "$p" x; done
    if cp "x/boot/vmlinuz-$kv" "$kf.part" 2>/dev/null && chmod 0644 "$kf.part" && mv -f "$kf.part" "$kf"; then echo ok; else echo "the package has no boot/vmlinuz-$kv"; fi
    cd / && rm -rf "$kt" )
  else kst="no apt-get on the host to fetch it"; fi
 fi
 if [ -s "$kf" ]; then export SUPERMIN_KERNEL="$kf" SUPERMIN_MODULES="/lib/modules/$kv" SUPERMIN_KERNEL_VERSION="$kv"; kst="used its own copy $kf"; fi
fi
d=%[1]s; t=%[2]s; dir=%[3]s
hint() { case "$1" in *vmlinuz*|*"Permission denied"*|*supermin*) echo "fail libguestfs cannot start: it needs to read the host's kernel, and $(for k in /boot/vmlinuz-*; do [ -r "$k" ] || printf '%%s ' "$k"; done)can be read by root only (a kernel update puts it there). Termwright's own copy of the kernel: $kst. libguestfs said: $(echo $1 | tr '\n' ' ' | cut -c1-240) - Set Up QEMU/KVM on the host (Hosts) makes the kernel readable for good, then Configure → Persona → Apply";; *) echo "fail $2$(echo $1 | tr '\n' ' ' | cut -c1-300)";; esac; rm -f "$t" "$t.gf"; exit 0; }
cat > "$t" <<'TW_PERSONA_END'
%[4]sTW_PERSONA_END
known=%[9]s
if [ -n "$known" ]; then set -- $known; kfs=$1; kat=$2; shift 2; kp="$kat/%[6]s"; [ "$kat" = / ] && kp="/%[6]s"
 out=$(guestfish -a "$d" -m "$kfs" upload "$t" "$kp" : cat "$kp" 2>&1) && [ "$out" = "$(cat "$t")" ] && { echo "ok $kfs $kp ($*, as for the other switches of this image)"; rm -f "$t" "$t.gf"; exit 0; }
fi
fsl=$(guestfish --ro -a "$d" run : list-filesystems 2>&1) || hint "$fsl" "libguestfs: "
{ echo run
  echo "$fsl" | while IFS= read -r line; do f=${line%%%%:*}; ty=${line#*: }
    case "$ty" in unknown|swap|"") continue;; esac
    echo "echo @fs $f $ty"; echo "echo @label"; echo "-vfs-label $f"; echo "echo @uuid"; echo "-vfs-uuid $f"
    echo "-mount-ro $f /"; echo "echo @isdir"; echo "-is-dir $dir"; echo "echo @ls"; echo "-ls /"; echo "echo @dirls"; echo "-ls $dir"; echo "echo @fstab"; echo "-cat /etc/fstab"; echo "echo @end"; echo "-umount-all"
  done; } > "$t.gf"
info=$(guestfish --ro -a "$d" < "$t.gf" 2>/dev/null)
pick=$(echo "$info" | awk -v dir="$dir" -v lab=%[5]s -v has=%[7]s '
BEGIN{nh=split(has, hl, " "); for (i=1;i<=nh;i++) H[hl[i]]=1}
/^@fs /{f=$2; ty[f]=$3; n++; ord[n]=f; s=""; next}
/^@(label|uuid|isdir|ls|dirls|fstab|end)$/{s=substr($0,2); next}
s=="ls"{ if (nt[f]<8) T[f]=T[f] (nt[f]++ ? "," : "") $0; if ($0 ~ /^(etc|bin|sbin|usr|lib)$/) ISR[f]=1; if ($0 in H) HIT[f]++; next}
s=="dirls"{ if ($0!="" && $0!="lost+found") DC[f]++; next}
s=="label"{L[f]=$0; next}
s=="uuid"{U[f]=$0; next}
s=="isdir"{D[f]=$0; next}
s=="fstab"{R[f]=1; if ($0 !~ /^[ \t]*#/ && ($2==dir || $2==dir"/")) spec=$1; next}
END{
 if (spec!="") { x=spec; sub(/^\/dev\/disk\/by-label\//,"LABEL=",x); sub(/^\/dev\/disk\/by-uuid\//,"UUID=",x); gsub(/"/,"",x)
  y=x; sub(/^\/dev\/(hd|vd|xvd)/,"/dev/sd",y)
  for (i=1;i<=n;i++) { f=ord[i]
   if ((x ~ /^LABEL=/ && L[f]==substr(x,7)) || (x ~ /^UUID=/ && tolower(U[f])==tolower(substr(x,6))) || y==f) { print "use", f, "/", "fstab: " spec; exit } } }
 best=""; for (i=1;i<=n;i++) { f=ord[i]; if (HIT[f]>0 && HIT[f]>HIT[best]) best=f }
 if (best!="") { print "use", best, "/", "it has " T[best]; exit }
 for (i=1;i<=n;i++) { f=ord[i]; if (L[f]!="" && tolower(L[f])==tolower(lab)) { print "use", f, "/", "label " L[f]; exit } }
 others=0; for (i=1;i<=n;i++) if (!ISR[ord[i]]) others++
 if (spec=="") for (i=1;i<=n;i++) { f=ord[i]; if (D[f]=="true" && (DC[f]>0 || !ISR[f] || others==0)) { print "use", f, dir, "folder"; exit } }
 printf "none"; for (i=1;i<=n;i++) { f=ord[i]; printf " %%s %%s%%s%%s [%%s];", f, ty[f], (L[f]!="" ? " label " L[f] : ""), (ISR[f] ? " root" (D[f]=="true" ? ", " dir " empty: a mount point" : "") : ""), T[f] }
 if (spec!="") printf " the image mounts %%s from %%s", dir, spec
 print "" }')
case "$pick" in use*) ;; *) echo "fail no filesystem with $dir in the disk (has the switch booted once?) - found:${pick#none}"; rm -f "$t" "$t.gf"; exit 0;; esac
set -- $pick; fs=$2; at=$3; shift 3; how="$*"
p="$at/%[6]s"; [ "$at" = / ] && p="/%[6]s"
out=$(guestfish -a "$d" -m "$fs" upload "$t" "$p" : cat "$p" 2>&1) || hint "$out" ""
if [ "$out" = "$(cat "$t")" ]; then echo "ok $fs $p ($how)"; else echo "fail the file read back from $fs $p differs: $(echo $out | cut -c1-200)"; fi
rm -f "$t" "$t.gf"
`, Q(disk), Q(tmp), Q(dir), ensureNL(content), Q(label), base, Q(strings.Join(has, " ")), l.Dir, Q(known))
}

// ShutdownScript asks VMs to power off (ACPI) and waits up to secs seconds,
// then stops the ones still running.
func (l *Lab) ShutdownScript(ids []string, secs int) string {
	var b strings.Builder
	dir := l.VMDir()
	for _, id := range ids {
		v := l.VMByID(id)
		if v == nil {
			continue
		}
		fmt.Fprintf(&b, "(printf 'system_powerdown\\r\\n'; sleep 1) | timeout 5 sh -c 'exec 3<>/dev/tcp/127.0.0.1/%d 2>/dev/null && cat >&3' 2>/dev/null || true\n", l.MonitorPort(*v))
		_ = dir
	}
	fmt.Fprintf(&b, "for i in $(seq %d); do alive=0; for id in %s; do p=$(cat %s/$id.pid 2>/dev/null) && [ -n \"$p\" ] && grep -q qemu /proc/$p/comm 2>/dev/null && alive=1; done; : %s; [ $alive = 0 ] && break; sleep 1; done\n",
		secs, strings.Join(ids, " "), Q(dir), Q(dir))
	b.WriteString(l.StopScript(ids))
	return b.String()
}

func ensureNL(s string) string {
	if strings.HasSuffix(s, "\n") {
		return s
	}
	return s + "\n"
}
