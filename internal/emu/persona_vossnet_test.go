package emu

import (
	"strings"
	"testing"
)

// the net.conf template of a VOSS-style pack renders what the image's boot script would have written
func TestPersonaNetConfLike(t *testing.T) {
	tpl := "{\n\t\"voss-vm\":\t\"yes\",\n\t\"platform\":\t\"{{with index .Slots 0}}{{if hasPrefix .Model \"5520\"}}X455{{trimPrefix .Model \"5520\"}}{{else if hasPrefix .Model \"5420\"}}X445{{trimPrefix .Model \"5420\"}}{{else}}{{.Model}}{{end}}{{end}}\",\n{{- with index .Slots 0}}{{if .Serial}}\n\t\"serial_number\":\"{{.Serial}}\",{{end}}{{end}}\n\t\"license-type\":\"{{if and (contains .Values.license \"PRMR\") (contains .Values.license \"MACSEC\")}}3{{else if contains .Values.license \"MACSEC\"}}2{{else if contains .Values.license \"PRMR\"}}1{{else}}0{{end}}\",\n{{- with index .Slots 0}}{{if .Module}}\n\t\"vim-type\":\"{{.Module}}\",{{end}}{{end}}\n}\n"
	d := &PersonaDef{Template: "x", Extra: []PersonaFile{{File: "/boot/flash/net.conf", Mount: "/boot", Template: tpl}}}
	for model, want := range map[string]string{"5520-48T": "X455-48T", "5720-24MXW": "5720-24MXW"} {
		p := &Persona{Slots: []Slot{{Model: model, Serial: "SIM11G0-0415", Module: "5520-VIM-4X"}}, Values: map[string]string{"license": "PRD-5000-PRMR,PRD-5000-MACSEC"}}
		txt, _, _, err := d.ExtraFor(0, VM{}, p)
		if err != nil || !strings.Contains(txt, `"platform":	"`+want+`",`) || !strings.Contains(txt, "\"license-type\":\"3\",\n\t\"vim-type\":\"5520-VIM-4X\",\n}") {
			t.Errorf("%s: %v\n%s", model, err, txt)
		}
	}
}
