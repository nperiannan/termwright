import { Component, ElementRef, HostListener, OnDestroy, Signal, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { ChartSeries } from './traffic-chart';
import { StreamDetail } from './stream-detail';
import { TrafficPage, TrafficView } from './traffic-page';
import { ReportKind, ReportMenu } from './report-menu';
import { TrafficEngines } from './traffic-engines';
import { TrafficStats } from './traffic-stats';
import { TrafficLibrary } from './traffic-library';
import { RadiusDialog } from './radius-dialog';
import { VmScreen } from './vm-screen';
import { LabOverview, OverviewAct } from './lab-overview';
import { CmdPalette, PaletteCmd } from './cmd-palette';
import type { EmuHostStat, LabEvent, LabHub, LabNote } from '../core/models';
import { LabService } from '../core/lab.service';
import { Backend, errText } from '../core/backend';
import { LOCAL_HOST, EmuHostNIC, EmuServer, LabHubDetail, EmuBoard, EmuClientState, EmuSTPState, EmuVRRPState, EmuBFDState, EmuEncap, EmuCapture, EmuPacket, EmuPacketDetail, EmuStream, EmuStreamResult, EmuTester, EmuTrafficView, EmuDeviceType, EmuHostUse, EmuTemplate, EmuTopoInfo, LabDevice, LabLag, LabLink, LabModel, EmuChange } from '../core/models';
import { TabView, Tabs } from '../core/tabs.service';
import { Ui } from '../core/ui.service';
import { labWorkflowHidden } from '../dialogs/lab-workflow';
import { tr } from '../core/i18n';
import { TableView, TvBar, TvHead } from '../core/table-view';
import { LabConfigure, LabNew } from './lab-pages';
import { LabAppliances } from './lab-appliances';
import { LabHosts } from './lab-hosts';
import { PcWindow } from './pc-window';
import { TerminalView } from './terminal-view';
import { Icon } from './icon';
import { BAD_FRAMES, QuickKey, TrafficQuick } from './traffic-quick';
import { DevIcon, DevRole, ICON_STYLES, IconStyle, ROLES, iconReach, roleOf } from './dev-icon';
import { PacketView, PacketWindow } from './packet-view';
import { TrafficTests } from './traffic-tests';

const BW = 104, BH = 64;
type Pal = { key: string; name: string; sub: string; group: string; ver: string; os: string; cls: string; pc?: boolean; board?: string; sample?: boolean; dt?: EmuDeviceType; m?: LabModel; tpl?: EmuTemplate };

/** The lab as a workspace tab: device palette, canvas with cables, the
 *  selected switch, the topology summary and the Events log. */
import { LabServer } from './lab-server';
/** The next free name like name: 5520-24t-1 → 5520-24t-2 (the highest number in use + 1), core → core-2 (as the backend's emuNextName). */
export function nextDevName(name: string, used: Set<string>) {
  const m = /^(.*?)(\d+)$/.exec(name), base = m ? m[1] : name + '-', width = m ? m[2].length : 0;
  let hi = 1;
  for (const n of used) if (n.startsWith(base)) { const r = n.slice(base.length); if (/^\d+$/.test(r)) hi = Math.max(hi, +r); }
  for (let k = hi + 1; ; k++) { let s = String(k); if (width > 1 && s.length < width) s = '0'.repeat(width - s.length) + s; if (!used.has(base + s)) return base + s; }
}

@Component({
  selector: 'app-lab-workspace',
  imports: [FormsModule, DecimalPipe, NgTemplateOutlet, Icon, TrafficQuick, ReportMenu, TrafficEngines, LabServer, LabConfigure, LabHosts, LabAppliances, LabNew, TerminalView, DevIcon, PacketView, PacketWindow, TrafficTests, PcWindow, TvBar, TvHead, StreamDetail, TrafficPage, TrafficStats, TrafficLibrary, RadiusDialog, VmScreen, LabOverview, CmdPalette],
  template: `
  <div class="ws" [style.--ctbh.px]="page() === 'new' ? 0 : tbMode() === 'labels' ? 54 : 44" (click)="menu.set(null); topos.set(null); mgOpen.set(false); hsOpen.set(false); moreOpen.set(null)" [style.grid-template-rows]="'auto minmax(0, 1fr) ' + (dockLow() ? 40 : dockH()) + 'px 26px'">
        @if (pcWin() && pcDev(); as d) { <app-pc-window [dev]="d" [links]="pcLinks(d)" [testers]="traf()?.testers ?? []" (closed)="pcWin.set('')" (console)="pcWin.set(''); console(d)" (capture)="pcCapture(d, $event)" (screen)="pcWin.set(''); screenDev.set(d)" /> }
    <div class="tb">
      <b class="lname">{{ emu() ? tr('NetBench') : tr('NetBench · Simulated') }}</b>
      @if (emu()) { <button type="button" class="lhelp" (click)="ui.open('labWorkflow'); $event.stopPropagation()" [title]="tr('NetBench workflow: the nine steps from an empty host to a traffic report')" [attr.aria-label]="tr('Emulated Lab workflow')"><app-icon name="help" [size]="16" /></button> }
      @if (emu()) { <span class="topo" (click)="openTopos(); $event.stopPropagation()" [title]="tr('Topologies: save, open, new')"><span class="muted tl">{{ tr('Topology') }}</span> <b>{{ st()?.topology || tr('Untitled') }}</b> ▾</span>
        @if (topos(); as tl) {
          <div class="topos" (click)="$event.stopPropagation()">
            <div class="row2"><b>{{ tr('Topologies') }}</b><span class="sp"></span>
              <button type="button" class="sm" (click)="saveTopo()" [disabled]="!devs().length">{{ st()?.topology ? tr('Save As…') : tr('Save…') }}</button>
              <button type="button" class="sm" (click)="newTopo()">{{ tr('New Topology…') }}</button><button type="button" class="sm" (click)="importTopo()" [title]="tr('Add a topology from a .twlab file')">{{ tr('Import…') }}</button></div>
            @if (remap(); as rm) {
              <div class="remap"><b>{{ tr('Open {0} on your hosts', rm.name) }}</b>
                <p class="muted small">{{ tr('This topology ran on hosts that are not yours (or not checked). Choose where each one’s switches go; on another host they start from their images.') }}</p>
                @for (r of rm.rows; track r.from) {
                  <div class="rmr"><span class="mono">{{ hostLabel(r.from) }}</span><span>→</span>
                    <select [ngModel]="r.to" (ngModelChange)="r.to = $event" [name]="'rm' + $index">@for (h of hostChoices(); track h.session) { <option [value]="h.session">{{ h.label }}</option> }</select></div>
                }
                <div class="row2"><span class="sp"></span><button type="button" class="sm" (click)="remap.set(null)">{{ tr('Cancel') }}</button><button type="button" class="sm primary" (click)="openRemapped()" [disabled]="!hostChoices().length">{{ tr('Open') }}</button></div>
              </div>
            }
            @for (t of tl; track t.name) {
              <div class="ti" [class.cur]="t.open"><div class="tn"><b>{{ t.name }}</b><small class="muted">{{ tr('{0} switches', t.switches) }}@if (t.hosts?.length) { · {{ hostLabel(t.hosts![0]) }} } · {{ when(t.saved) }}</small>@if (t.running) { <small class="trun">● {{ tr('{0} running on {1}', t.running, (t.runOn ?? []).join(', ')) }}@if (!t.open) { · {{ tr('in the background') }} }</small> }</div>
                <button type="button" class="sm x" (click)="dupTopo(t.name)" [title]="tr('Duplicate')">⧉</button><button type="button" class="sm x" (click)="renTopo(t.name)" [title]="tr('Rename')">✎</button><button type="button" class="sm x" (click)="exportTopo(t.name)" [title]="tr('Export (.twlab)')">⇪</button>
                @if (t.open) { <span class="muted small">{{ tr('open') }}</span> }
                @else { <button type="button" class="sm" (click)="openTopo(t.name, false)">{{ tr('Open') }}</button><button type="button" class="sm primary" (click)="openTopo(t.name, true)" [disabled]="!t.switches">▶ {{ tr('Open and Start All') }}</button>
                  <button type="button" class="sm x" (click)="delTopo(t.name)" [title]="tr('Delete')">✕</button> }
              </div>
            } @empty { <p class="muted small">{{ tr('No saved topologies yet: Save… keeps this lab under a name.') }}</p> }
          </div>
        }
        @if (!st()?.host) { <span class="chip" [title]="tr('KVM host')"><i class="d"></i>{{ tr('No host yet') }}</span> } }
      @else { <span class="chip" [title]="tr('The device pack the simulated switches come from')">{{ st()?.pack ? st()!.pack!.name + ' ' + st()!.pack!.version : tr('No device pack') }}</span>
        <button type="button" (click)="loadPack()">{{ st()?.pack ? tr('Load Another Pack…') : tr('Load Device Pack (.vm)…') }}</button> }
      @if (emu()) {
        <nav class="ptabs">
          <a [class.on]="!isAppl() && page() !== 'hosts' && page() !== 'traffic' && page() !== 'overview'" (click)="page.set('')" [title]="tr('The topology: switches, computers and their cables')"><i><app-icon name="topology" [size]="ptIcon" [duo]="true" /></i><span>{{ tr('Canvas') }}</span></a>
          <a [class.on]="page() === 'overview'" (click)="page.set('overview')" [title]="tr('Every device in one table')"><i><app-icon name="overview" [size]="ptIcon" [duo]="true" />@if (devs().length) { <small>{{ devs().length }}</small> }</i><span>{{ tr('Overview') }}</span></a>
          <a [class.on]="page() === 'traffic'" (click)="openTraffic()" [title]="tr('Test ports, streams, live charts and RFC 2544 tests')"><i><app-icon name="traffic" [size]="ptIcon" [duo]="true" />@if (traf()?.running) { <small class="run">▶</small> } @else if (traf()?.streams?.length) { <small>{{ traf()!.streams.length }}</small> }</i><span>{{ tr('Traffic') }}</span></a>
          <a [class.on]="isAppl()" (click)="page.set('images')" [title]="tr('The images the switches and computers boot, and the templates made from them')"><i><app-icon name="appliance" [size]="ptIcon" [duo]="true" />@if ((st()?.images ?? []).length) { <small>{{ st()!.images!.length }}</small> }</i><span>{{ tr('Appliances') }}</span></a>
          <a [class.on]="page() === 'hosts'" (click)="page.set('hosts')" [title]="tr('The KVM hosts the switches run on')"><i><app-icon name="hosts" [size]="ptIcon" [duo]="true" />@if ((st()?.hosts ?? []).length) { <small>{{ st()!.hosts!.length }}</small> }</i><span>{{ tr('Hosts') }}</span></a>
        </nav>
      }
      @if (devs().length) {
        <span class="health" [title]="tr('{0} running', counts().on) + ' · ' + tr('{0} booting', counts().boot) + ' · ' + tr('{0} with a problem', counts().warn + counts().bad) + ' · ' + tr('{0} stopped', counts().off)">
          <span class="hcnt on"><b>{{ counts().on }}</b>{{ tr('up') }}</span>
          @if (counts().boot) { <span class="hcnt boot"><b>{{ counts().boot }}</b>{{ tr('booting') }}</span> }
          @if (counts().warn + counts().bad) { <span class="hcnt bad"><b>{{ counts().warn + counts().bad }}</b>{{ tr('problem') }}</span> }
          @if (counts().off) { <span class="hcnt off"><b>{{ counts().off }}</b>{{ tr('off') }}</span> }
        </span>
      }
      @if (jobs().length) { <a class="jobs" (click)="dock.set('events'); $event.stopPropagation()" [title]="jobsTip()"><i class="spin"></i><span>{{ jobs()[0] }}</span>@if (jobs().length > 1) { <b>+{{ jobs().length - 1 }}</b> }</a> }
      <span class="sp"></span>
      @if (emu() && hstats().length) { @let tg = tgtStat();
        <span class="hsw">
          <button type="button" class="hchip" (click)="hsOpen.set(!hsOpen()); mgOpen.set(false); $event.stopPropagation()" [title]="tr('New devices go to {0}. Click for every host: CPU, memory, disk and network', tgtName())">
            <span class="star">★</span><b>{{ tgtName() }}</b>
            @if (tg) { <span class="mm">@for (k of HSK; track k) { <i [title]="hsTip(tg, k)"><b [class]="lvl(met(tg, k))" [style.height.%]="bar(met(tg, k))"></b></i> }</span> }
            <span class="muted">· {{ hstats().length === 1 ? tr('1 host') : tr('{0} hosts', hstats().length) }}</span>
            @if (hot(); as n) { <i class="hot" [title]="tr('{0} above 90 % (CPU, memory, disk or network)', n)"></i> }
            <span class="muted">▾</span>
          </button>
          @if (hsOpen()) {
            <div class="hsp" (click)="$event.stopPropagation()" role="dialog" [attr.aria-label]="tr('Hosts')">
              <div class="hsph"><b>{{ tr('Hosts') }}</b><span class="muted">{{ hstats().length }} · {{ tr('{0} switches', hsTotal()) }}</span><span class="sp"></span>
                <input class="hsq" [ngModel]="hsQ()" (ngModelChange)="hsQ.set($event)" [placeholder]="tr('Filter…')" spellcheck="false" />
                <button type="button" class="sm" (click)="hsOpen.set(false); wizard()">＋ {{ tr('Add Host') }}</button></div>
              <div class="hstw"><table class="hst">
                <tr><th></th>@for (c of HSCOLS; track c.k) { <th [class.s]="hsSort().k === c.k" (click)="sortHs(c.k)">{{ tr(c.t) }}@if (hsSort().k === c.k) { {{ hsSort().desc ? '▾' : '▴' }} }</th> }<th></th></tr>
                @for (h of hsRows(); track h.host) {
                  <tr [class.tg]="h.host === tgt()" (click)="setTarget(h.host)" [title]="tr('Click: new devices go to {0}', h.name)">
                    <td><i class="hd" [style.background]="hcol(h.host)"></i></td>
                    <td class="hn">@if (h.host === tgt()) { <span class="star">★</span> }<b>{{ h.name }}</b><span class="muted ha">{{ h.addr }}</span></td>
                    <td class="muted num">{{ h.switches }}</td>
                    @if (h.err) { <td colspan="4" class="muted">✗ {{ tr('not reachable') }} <span class="xs">{{ h.err }}</span></td> }
                    @else { @for (k of HSK; track k) { <td [title]="hsTip(h, k)"><span class="hm"><span class="num">{{ pctTxt(met(h, k)) }}</span><span class="hb"><i [class]="lvl(met(h, k))" [style.width.%]="bar(met(h, k))"></i></span>@if (k === 'net') { <span class="muted xs">{{ netTxt(h) }}</span> }</span></td> } }
                    <td class="hx" (click)="$event.stopPropagation()"><a (click)="openHost(h.host)" [title]="tr('Open it in Hosts')">↗</a><a [class.dis]="h.switches > 0" (click)="h.switches > 0 ? null : removeHost(h.host)" [title]="h.switches > 0 ? tr('{0} switches of this topology run there: move or delete them first', h.switches) : tr('Remove Host…')">−</a></td>
                  </tr>
                }
              </table></div>
              <div class="hspf"><span>{{ tr('Click a row: new devices go there') }}</span><span class="sp"></span><span class="lg"><i class="lv-g"></i>&lt;70 %<i class="lv-y"></i>70-90<i class="lv-r"></i>&gt;90</span><span>{{ tr('every 6 s') }}</span></div>
            </div>
          }
        </span>
      }
      @if (emu() && devs().length) {
        <span class="mgw">
          <button type="button" class="mgb" (click)="mgOpen.set(!mgOpen()); $event.stopPropagation()" [title]="tr('The hosts of this topology: their use, and how the switches’ first port (management) is connected')">@if (multi()) { @for (r of mgRows(); track r.host) { <i class="hd" [style.background]="r.c"></i> } }<span class="mgt">{{ mgSummary() }}</span> ▾</button>
          @if (mgOpen()) {
            <div class="mgp" (click)="$event.stopPropagation()">
              <div class="mgh"><b>{{ tr('Hosts') }}</b><span class="muted small">{{ tr('The computers your switches run on') }}</span><span class="sp"></span>
                <span class="help" [title]="tr('Management is how each switch’s first port is connected, so you can reach it. A change applies when the switches start; running ones are stopped and started again.')">?</span></div>
              @for (r of mgRows(); track r.host) {
                <div class="hc" [style.border-left-color]="r.c">
                  <div class="hc1"><b>{{ r.name }}</b>
                    @if (r.kvm === 'KVM') { <span class="tag ok" [title]="tr('Hardware acceleration: switches run at full speed')">✓ {{ tr('Fast (KVM)') }}</span> }
                    @else { <span class="tag warn" [title]="tr('No hardware acceleration here: switches run 5 to 10 times slower')">{{ tr('Slow (no KVM)') }}</span> }
                    <span class="sp"></span><span class="muted">{{ tr('{0} of {1} running', r.running, r.switches) }}</span></div>
                  @if (r.cpus) {
                    <div class="hc2">
                      <div [title]="tr('vCPUs given to its switches, of the host’s CPUs; load {0}', r.load)"><div class="lb"><span>CPU</span><span>{{ tr('{0} of {1}', r.vcpus, r.cpus) }}</span></div><div class="meter"><i [style.width.%]="pct(r.vcpus, r.cpus)" [style.background]="r.c"></i></div></div>
                      <div [title]="tr('{0} free', gb(r.memFree))"><div class="lb"><span>{{ tr('Memory') }}</span><span>{{ tr('{0} of {1}', gb(r.memTotal - r.memFree), gb(r.memTotal)) }}</span></div><div class="meter"><i [style.width.%]="pct(r.memTotal - r.memFree, r.memTotal)" [style.background]="r.c"></i></div></div>
                    </div>
                  }
                  <div class="hc3"><span class="muted">{{ tr('Management') }}</span>
                    <select [attr.data-h]="r.host" [ngModel]="r.mgmt" (ngModelChange)="mgHost.set(r.host); setMgmt($event)" [disabled]="lab.busy()" [title]="tr('How you reach the switches on this host')">
                      <option value="lan">{{ tr('Host network, bridged') }}</option>
                      <option value="cloud">{{ tr('Host network, routed') }}</option>
                      <option value="nat">{{ tr('NAT behind the host') }}</option>
                      <option value="bridge">{{ tr('Lab bridge') }}</option>
                      <option value="forward">{{ tr('Port forwarding') }}</option>
                    </select>
                    @if (r.mgmt === 'cloud' || r.mgmt === 'lan') { <button type="button" class="sm" (click)="mgHost.set(r.host); openCloud(r.mgmt)" [title]="tr('Addresses of the switches on the host’s network')">{{ r.addr }}…</button> }
                  </div>
                </div>
              }
              <div class="dnsr"><span class="muted">{{ tr('Name servers') }}</span><input class="mono" [ngModel]="dnsDraft() ?? (st()?.dnsSet ? (st()?.dns ?? []).join(' ') : '')" (ngModelChange)="dnsDraft.set($event)" placeholder="8.8.8.8 1.1.1.1" [title]="tr('The lab’s DNS servers (up to three): its computers that have none get them when they start, and day 0 fills {dns} with them. Empty: 8.8.8.8 and 1.1.1.1')" (keydown.enter)="saveDNS()" />
                <button type="button" class="sm" (click)="saveDNS()" [disabled]="dnsDraft() === null || lab.busy()">{{ tr('Set') }}</button></div>
          @if (cloudF(); as f) {
            <div class="cloudf" (click)="$event.stopPropagation()">
              @if (f.mode === 'cloud') {
                <b>{{ tr('The host’s network, routed (cloud)') }}</b>
                <p class="muted small">{{ tr('Like GNS3’s cloud: the switches get fixed addresses on the host’s network {0} and can reach and be reached from it (SSH, HTTP/HTTPS, FTP, TFTP, SCP…). The host answers for their addresses and forwards for them, so only the host’s own MAC address is seen there: nothing has to be allowed on a VMware or Hyper-V virtual switch, and Wi-Fi works.', f.net) }}</p>
              } @else {
                <b>{{ tr('The host’s network (bridged)') }}</b>
                <p class="muted small">{{ tr('The switches join the host’s network {0} as devices of their own, like GNS3’s cloud node: reached straight from it. A host that is itself a VM needs Promiscuous mode, MAC address changes and Forged transmits allowed on its port group.', f.net) }}</p>
                <div class="seg"><label><input type="radio" name="cfm" [value]="false" [(ngModel)]="f.fixed" /> {{ tr('From a DHCP server on the network') }}</label><label><input type="radio" name="cfm" [value]="true" [(ngModel)]="f.fixed" /> {{ tr('Fixed addresses (no DHCP there)') }}</label></div>
              }
              @if (f.mode === 'cloud' || f.fixed) {
                <label>{{ tr('First switch’s address') }}</label><input class="mono" [(ngModel)]="f.addr" name="cfa" placeholder="10.0.0.146" />
                <label>{{ tr('Gateway') }}</label><input class="mono" [(ngModel)]="f.gw" name="cfg" />
                <p class="muted small">{{ tr('The next switches take the addresses after it ({0} switches: up to {1}). Pick free addresses: no DHCP server may hand them out.', devs().length, lastAddr(f.addr)) }}</p>
              }
              <div class="row2"><span class="sp"></span><button type="button" (click)="cloudF.set(null); revertMgmt()">{{ tr('Cancel') }}</button><button type="button" class="primary" (click)="applyCloud()" [disabled]="(f.mode === 'cloud' || f.fixed) && !f.addr.trim()">{{ tr('Use') }}</button></div>
            </div>
          }
              @if (multi()) {
                <div class="hcab"><div class="hc1"><b>{{ tr('Cables between hosts') }}</b><span class="muted">· {{ tunnels() }}</span><span class="sp"></span>
                  <a (click)="checkTunnels()" [class.dis]="checkingT()">{{ checkingT() ? tr('Checking…') : tr('Check now') }}</a></div>
                  @if (!hostLinks().length) { <div class="muted small">{{ tr('The hosts must reach each other on UDP 20000-29999. Not checked yet.') }}</div> }
                  @else if (hostLinks().every(x => x.ok)) { <div class="small okt">✓ {{ tr('The hosts reach each other') }}</div> }
                  @else { @for (r of hostLinks(); track $index) { @if (!r.ok) { <div class="small badt">✗ {{ r.from }} → {{ r.to }}: {{ tr('blocked') }} <span class="muted">({{ tr('open UDP 20000-29999 on both hosts') }})</span></div> } } }
                </div>
              }
              <div class="hact"><a (click)="wizard(); mgOpen.set(false)">+ {{ tr('Add a Host…') }}</a><span class="sp"></span><a (click)="page.set('onhosts'); mgOpen.set(false)">{{ tr('Images on the Hosts…') }}</a><a (click)="page.set('hosts'); mgOpen.set(false)">{{ tr('All Hosts…') }}</a></div>
            </div>
          }
        </span>
      }
      @if (!emu()) { <button type="button" (click)="dialog('list')">{{ tr('Switch List and Outputs') }}</button> }
      <button type="button" class="primary" (click)="startStopped()" [disabled]="!stoppedIds().length || lab.busy()" [title]="stoppedIds().length ? tr('Starts the {0} stopped switches; the others stay as they are', stoppedIds().length) : tr('Nothing is stopped')">▶ {{ tr('Start All') }}</button>
      <button type="button" (click)="stopAll()" [disabled]="!running() || lab.busy()">■ {{ tr('Stop All') }}</button>
    </div>

    <div class="main">
      @if (page() === 'traffic') {
        <app-traffic-page [traf]="traf()" [view]="trafView()" (viewChange)="trafView.set($event)" [kpis]="trafKpis()" [cards]="tpCards()" [selected]="tEd()?.id ?? ''"
          [throughput]="trafThroughput()" [loss]="trafLoss()" [latency]="trafLat()" [fmtPps]="fmtPps" [fmtPct]="fmtPct" [fmtMs]="fmtMs"
          (newTest)="ttests()?.newTest()" (newTester)="newTester(); trafView.set('streams')" (newStream)="newStream()" (start)="trafStart([])" (stop)="trafStop()" (report)="trafReport($event)" (engines)="engOpen.set(true)"
          (editTester)="editTester($event)" (removeTester)="tpRemove($event)" (library)="libOpen.set(true)" (radius)="radOpen.set(true)" (quick)="quickOpen.set($event)">
          @if (trafView() === 'tests') { <app-traffic-tests [testers]="traf()?.testers ?? []" [devs]="devs()" /> } @else if (trafView() === 'stats') { <ng-container [ngTemplateOutlet]="trafStats" /> } @else { <ng-container [ngTemplateOutlet]="trafBody" /> }
        </app-traffic-page>
        @if (radOpen()) { <app-radius-dialog (closed)="radOpen.set(false)" /> }
        @if (cliOpen(); as c) {
          <div class="cliov" (click)="cliOpen.set(null)"><div class="clidl" role="dialog" [attr.aria-label]="tr('Clients')" (click)="$event.stopPropagation()">
            <div class="clih"><b>{{ tr('Clients of {0}', c.name) }}</b><span class="muted small">{{ tr('{0} clients · {1} in · {2} with an address · {3} refused', c.st.n, c.st.auth, c.st.bound, c.st.failed) }}@if (c.st.bound6) { · {{ tr('{0} with IPv6', c.st.bound6) }} }</span><span class="sp"></span><a (click)="cliOpen.set(null)" [title]="tr('Close')">✕</a></div>
            <div class="clit"><div class="clir h"><span>#</span><span>MAC</span><span>{{ tr('Address') }}</span><span>IPv6</span><span>802.1X</span></div>
              @for (r of c.st.list ?? []; track $index) { <div class="clir"><span class="muted">{{ $index + 1 }}</span><span class="mono">{{ r[0] }}</span><span class="mono">{{ r[1] || '-' }}</span><span class="mono">{{ r[4] || '-' }}</span><span [class.up]="r[2] === 'authenticated'" [class.dn]="r[2] === 'failed'" [title]="r[3] || ''">{{ r[2] ? tr(r[2]) : '-' }}@if (r[3]) { · {{ tr(r[3]) }} }</span></div> }
              @if ((c.st.n ?? 0) > (c.st.list?.length ?? 0)) { <p class="muted small">{{ tr('The first {0} are listed.', c.st.list?.length ?? 0) }}</p> }</div>
          </div></div>
        }
        @if (quickOpen(); as q) { <app-traffic-quick [traf]="traf()" [start]="q" (closed)="quickOpen.set(null)" (done)="traf.set($event); quickOpen.set(null)" (library)="quickOpen.set(null); libOpen.set(true)" (editor)="quickOpen.set(null); newStream()" /> }
        @if (engOpen()) { <app-traffic-engines (closed)="engOpen.set(false)" /> }
        @if (libOpen()) { <app-traffic-library [testers]="traf()?.testers ?? []" (closed)="libOpen.set(false)" (applied)="traf.set($event); libOpen.set(false)" /> }
      }
      @if (isAppl()) { <app-lab-appliances [start]="applStart()" [image]="imgPick()" (hostsPage)="hostPick.set($event); page.set('hosts')" /> }
      @if (page() === 'overview') { <app-lab-overview [devs]="devs()" [links]="links()" [hostNames]="ovHosts()" (act)="ovAct($event.what, $event.dev)" /> }
      @if (palOpen()) { <app-cmd-palette [cmds]="palCmds()" (closed)="palOpen.set(false)" /> }
      @if (screenDev(); as sd) { <app-vm-screen kind="vm" [id]="sd.id" [name]="sd.hostname" (closed)="screenDev.set(null)" /> }
      @if (page() === 'new') { <app-lab-new [emu]="emu()" [preset]="preset()" (closed)="page.set(''); ghost.set(null)" (changed)="ghost.set($event)" (hostsPage)="page.set('hosts')" (made)="ui.refreshTree()" /> }
      <div class="pal">
        <input class="srch" [(ngModel)]="q" name="pq" [placeholder]="tr('Search devices')" spellcheck="false" />
        @if (emu() && hstats().length > 1) { <label class="addto" [title]="tr('The host a device you drag onto the canvas is made on')"><span>{{ tr('Add to') }} <span class="star">★</span></span><select [ngModel]="tgt()" (ngModelChange)="setTarget($event)">@for (h of hstats(); track h.host) { <option [value]="h.host" [disabled]="!!h.err">{{ h.name }}{{ h.err ? ' - ' + tr('not reachable') : ' · ' + pctTxt(busy(h)) }}</option> }</select></label> }
        @for (g of groups(); track g.name) {
          <div class="grp"><span>{{ g.name }}</span><span>{{ g.ver }}</span></div>
          @for (p of g.items; track p.key) {
            <div class="dev" draggable="true" (dragstart)="dragPal($event, p)" (dblclick)="addAt(p, null)" [title]="tr('Drag onto the canvas, or double-click to add one')">
              <app-dev-icon class="pico" [role]="palRole(p)" [look]="defLook()" [size]="46" state="idle" /><div><span>{{ p.name }}</span>@if (p.sub) { <small>{{ p.sub }}</small> }</div></div>
          }
        } @empty {
          @if (emu()) { <p class="muted small">{{ tr('No images yet: Images → Add Image.') }}</p> }
          @else { <p class="muted small">{{ tr('Load a device pack first.') }}</p><button type="button" class="primary" (click)="loadPack()">{{ tr('Load Device Pack (.vm)…') }}</button> }
        }
        @if (emu()) {
          <div class="grp"><span>{{ tr('Built in') }}</span><span>{{ tr('always here') }}</span></div>
          @for (k of builtins; track k.k) {
            <div class="dev" draggable="true" (dragstart)="hubDrag = k.k; $event.dataTransfer?.setData('text/plain', k.k)" (dblclick)="addBuiltin(k.k, null)" [title]="tr(k.tip)">
              <ng-container *ngTemplateOutlet="bicon; context: { k: k.k, c: k.c, w: 46, h: 46 }" />
              <div><span>{{ tr(k.name) }}</span><small>{{ tr(k.sub) }}</small></div></div>
          }
        }
        <div class="hint">{{ tr('Drag a device onto the canvas to add it.') }}</div>
      </div>

      <div class="cv" #cv [class.grid]="showGrid()" [style.background-size]="showGrid() ? (GRID * zoom()) + 'px ' + (GRID * zoom()) + 'px' : null" (click)="canvasClick($event)" (pointerdown)="bandDown($event, cv)" (scroll)="onScroll(cv)" (wheel)="wheelZoom($event)" (dragover)="$event.preventDefault()" (drop)="dropPal($event, cv)" (pointermove)="move($event, cv)" (pointerup)="up()" (pointerleave)="up()"
           (contextmenu)="$event.preventDefault()">
        @if (linkMode()) { <div class="bar2">⟷ {{ linkText() }}@if (linkA()?.port) { <a (click)="changeLinkPort(); $event.stopPropagation()">{{ tr('Change Port') }}</a> } <span class="k2">Esc</span> <a (click)="cancelLink(); $event.stopPropagation()">{{ tr('Cancel') }}</a></div> }
        @if (!devs().length && !ghosts().length) {
          <div class="empty"><b>{{ emu() ? tr('No switches yet') : tr('No simulated switches yet') }}</b><span>{{ tr('Drag a device from the left, or') }} <a (click)="wizard()">{{ tr('make a lab') }}</a>.</span>
            @if (emu()) { <span class="muted small">{{ tr('How devices are drawn:') }}</span><div class="lookcards">@for (st of looks; track st.k) { <a [class.on]="defLook() === st.k" (click)="setDefLook(st.k)"><app-dev-icon role="router" [look]="st.k" [size]="54" state="idle" /><span>{{ tr(st.name) }}</span></a> }</div> }</div>
        }
        <div class="inner" [style.width.px]="area().w * zoom()" [style.height.px]="area().h * zoom()">
          <div class="scale" [style.transform]="'scale(' + zoom() + ')'" [style.width.px]="area().w" [style.height.px]="area().h">
            @if (band(); as b) { <div class="band" [style.left.px]="Math.min(b.x0, b.x1)" [style.top.px]="Math.min(b.y0, b.y1)" [style.width.px]="Math.abs(b.x1 - b.x0)" [style.height.px]="Math.abs(b.y1 - b.y0)"></div> }
            @for (z of (hostMode() === 'areas' ? zones() : []); track z.host) {
              <div class="zone" [style.left.px]="z.x" [style.top.px]="z.y" [style.width.px]="z.w" [style.height.px]="z.h" [style.border-color]="z.c" [style.background]="z.c + '0f'">
                <div class="zh"><i [style.background]="z.c"></i><b>{{ z.name }}</b><span class="muted">{{ z.text }}</span></div></div>
            }
            @for (n of notesOf('area'); track n.id) { <ng-container [ngTemplateOutlet]="noteT" [ngTemplateOutletContext]="{ $implicit: n }" /> }
            <svg class="links" [attr.width]="area().w" [attr.height]="area().h">
              @for (c of clouds(); track c.host) { @for (u of c.links; track u.dev + u.port) {
                <g class="lk cll"><title>{{ tr('{0} {1} is on the host’s network ({2})', u.name, u.port, c.name) }}</title><path class="ln up" [attr.d]="'M' + u.x + ' ' + u.y + ' L' + c.x + ' ' + c.y" />
                  @if (showPorts()) { <rect class="pb" [attr.x]="u.lx - 18" [attr.y]="u.ly - 9" width="36" height="18" rx="5" /><text class="pt" [attr.x]="u.lx" [attr.y]="u.ly + 4">{{ u.port.split('/').pop() }}</text> }</g>
              } }
              @for (h of hubs(); track h.h.id) { @for (g of h.legs; track g.key) {
                <g class="lk hbl" [style.--hc]="h.c"><title>{{ g.where }}</title><path class="ln" [attr.d]="'M' + g.dx + ' ' + g.dy + ' L' + h.x + ' ' + h.y" />@if (showPorts()) { <rect class="pb" [attr.x]="g.lx - 18" [attr.y]="g.ly - 9" width="36" height="18" rx="5" /><text class="pt" [attr.x]="g.lx" [attr.y]="g.ly + 4">{{ g.port }}</text> }</g>
              } }
              @for (t of tps(); track t.t.id) { <g class="lk tpl"><path class="ln" [attr.d]="'M' + t.dx + ' ' + t.dy + ' L' + t.x + ' ' + t.y" />@if (showPorts()) { <rect class="pb" [attr.x]="t.lx - 18" [attr.y]="t.ly - 9" width="36" height="18" rx="5" /><text class="pt" [attr.x]="t.lx" [attr.y]="t.ly + 4">{{ t.port }}</text> }</g> }
              @for (k of lines(); track k.key) {
                <g class="lk" [class.cap]="k.caps.length > 0" [class.dimk]="linkDim(k.link)" [class.tun]="k.tun" [class.down]="k.down" [class.warn]="k.warn" [class.selk]="selLink() === k.key" (click)="pickLink(k.link, $event)" (contextmenu)="linkMenu(k.link, $event)">
                  <title>{{ k.tip }}</title>
                  @for (m of k.paths; track $index) { <path class="hit" [attr.d]="m.d" /><path class="ln" [attr.d]="m.d" [class.up]="m.up" [class.dn]="m.down" [class.thick]="m.thick" />@if (m.cap) { <path class="capm" [attr.d]="m.d" [class.thick]="m.thick" /> } }
                  @for (c of k.caps; track $index) { <g class="capd" [attr.transform]="'translate(' + c.x + ' ' + c.y + ')'"><circle class="cpr" r="7" /><circle class="cpc" r="6" /><circle class="cpi" r="2.2" /></g> }
                  @for (r of k.rings; track $index) { <circle class="ring" [attr.cx]="r.x" [attr.cy]="r.y" r="11" /> }
                  @for (lb of k.labels; track $index) { @if (lb.lag || showPorts()) { <rect class="pb" [class.lb]="lb.lag" [attr.x]="lb.x - lb.w / 2" [attr.y]="lb.y - 9" [attr.width]="lb.w" height="18" rx="5" /><text class="pt" [attr.x]="lb.x" [attr.y]="lb.y + 4">{{ lb.t }}</text> } }
                </g>
              }
              @for (g of ghostLines(); track $index) { <line class="gl" [attr.x1]="g.x1" [attr.y1]="g.y1" [attr.x2]="g.x2" [attr.y2]="g.y2" /> }
              @if (rubber(); as r) { <line class="rb" [attr.x1]="r.x1" [attr.y1]="r.y1" [attr.x2]="r.x2" [attr.y2]="r.y2" /> }
            </svg>
            @for (g of ghosts(); track g.name) { <div class="node ghost" [style.left.px]="g.x - 75" [style.top.px]="g.y - BH / 2"><div class="nbox"><app-dev-icon role="access" [look]="defLook()" [size]="100" state="idle" /></div><div class="nn">{{ g.name }}</div><div class="nm">{{ tr('new') }}</div></div> }
            @for (m of moves(); track m.id) {
              <svg class="mvl" [attr.width]="area().w" [attr.height]="area().h"><line [attr.x1]="m.x1" [attr.y1]="m.y1" [attr.x2]="m.x2" [attr.y2]="m.y2" /></svg>
              <div class="node ghost mv" [style.left.px]="m.x2 - 75" [style.top.px]="m.y2 - BH / 2" [title]="tr('Moving to {0}: {1}', m.to, m.step) + (m.rest ? ' · ' + m.pct + ' % · ' + m.rest : '')">
                <div class="nbox"><app-dev-icon [role]="m.role" [look]="m.look" [size]="100" state="boot" /></div>
                <div class="nn">{{ m.name }} <span class="muted">→ {{ m.to }}</span></div><div class="nm"><i class="spin"></i> {{ m.step }}</div>@if (m.pct >= 0) { <div class="mvp"><i [style.width.%]="m.pct"></i></div><div class="mvr">{{ m.pct }} % · {{ m.rest }}</div> }</div>
            }
            @for (t of tps(); track t.t.id) {
              <div class="node tpn" [class.msel]="msX().tp.has(t.t.id)" [style.left.px]="t.x - 56" [style.top.px]="t.y - 18" (pointerdown)="tpGrab($event, t.t)" (click)="$event.stopPropagation(); editTester(t.t)" (contextmenu)="tpMenuOpen(t.t, $event)" [title]="t.t.name + ' · ' + t.where + ' · ' + tpAddr(t.t) + ' · ' + t.t.mac">
                <div class="tpb">⇄ {{ t.t.name }}</div><div class="nm">{{ tpAddr(t.t) || t.where }}</div></div>
            }
            @for (h of hubs(); track h.h.id) {
              <div class="node hubn" [class.sel]="selHub() === h.h.id || msX().hub.has(h.h.id)" [style.--hc]="h.c" [style.left.px]="h.x - 75" [style.top.px]="h.y - 24" (pointerdown)="hubGrab($event, h.h)" (click)="pickHub(h.h.id, $event)" [title]="h.h.name + ' · ' + tr(h.h.kind === 'switch' ? 'L2 switch' : 'Hub') + ' · ' + tr('{0} of {1} ports in use', h.h.legs.length, h.h.ports)">
                <div class="hb"><ng-container *ngTemplateOutlet="bicon; context: { k: h.h.kind, c: h.c, w: h.h.kind === 'switch' ? 78 : 72, h: h.h.kind === 'switch' ? 50 : 44 }" /></div>
                <div class="nn">{{ h.h.name }}</div>
                <div class="nm">@if (h.h.kind === 'switch') { {{ tr('L2 switch') }} · {{ tr('{0} ports', h.h.ports) }}@if (h.h.cfg?.mgmtIp) { · {{ h.h.cfg!.mgmtIp!.split('/')[0] }} } } @else { {{ tr('Hub') }} · {{ tr('{0}/{1} ports', h.h.legs.length, h.h.ports) }} }</div></div>
            }
            @for (c of clouds(); track c.host) {
              <div class="node cloud" [class.sel]="selCloud() === c.host || msX().cloud.has(c.host)" (contextmenu)="cloudMenu(c.host, $event)" [class.pick]="linkMode() && !!linkA()?.port" [style.left.px]="c.x - 75" [style.top.px]="c.y - 44" (pointerdown)="cloudGrab($event, c.host)" (click)="cloudClick(c.host, $event)"
                   [title]="tr('The network of {0} ({1}): a switch port cabled here is on it, like a cloud node. Add Link from a switch port to here; right-click a switch to take a port off.', c.name, c.lan)">
                <div class="cbox"><ng-container *ngTemplateOutlet="bicon; context: { k: 'cloud', c: 'var(--cloudc)', w: 84, h: 62 }" /></div>
                <div class="nn">{{ tr('Cloud') }} · {{ c.name }}</div><div class="nm">{{ tr('{0}/{1} ports', c.links.length, c.ports) }} · {{ c.lan || tr('host network') }}</div>
              </div>
            }
            @for (d of devs(); track d.id) {
              <div class="node" [class.dimn]="dimOf(d)" [class.sel]="sel() === d.id || ms().has(d.id)" [class.pick]="linkA()?.id === d.id" [style.left.px]="pos(d).x - 75" [style.top.px]="pos(d).y - BH / 2"
                   (pointerdown)="grab($event, d, cv)" (click)="clickNode(d, $event)" (dblclick)="open(d)" (contextmenu)="nodeMenu(d, $event)" (mouseenter)="hov.set(d.id)" (mouseleave)="hov.set('')">
                <div class="nbox" [class.dim]="stateOf(d) === 'off'"><app-dev-icon [role]="roleOfDev(d)" [look]="lookOf(d)" [state]="iconState(d)" [size]="100" /><i class="st" [class]="'st ' + stateOf(d)" [title]="tr(d.stateText || (d.running ? 'running' : 'stopped'))"></i>@if (warnOf(d)) { <i class="wn" [title]="warnOf(d)">!</i> }@if (emu() && mgmtCap(d)) { <i class="mcap" (click)="$event.stopPropagation(); dock.set('cap'); capSel.set(mgmtCap(d)!.key); capStarted.set(mgmtCap(d)!.started); loadCaps()" [title]="tr('Capturing its management port: click for the packets')"><i class="recd"></i>mgmt</i> }</div>
                <div class="nlbl" [style.transform]="'translate(' + (lblAt()[d.id]?.x ?? 0) + 'px,' + (lblAt()[d.id]?.y ?? 0) + 'px)'" (pointerdown)="lblGrab($event, d.id)" (dblclick)="lblReset(d.id, $event)" [title]="tr('Drag the name to move it; double-click puts it back')">
                <div class="nn">{{ d.hostname }}@if (d.restart) { <span class="rsn" [title]="tr('Restart needed: {0}', d.restart)">↻</span> }</div>
                @if (d.server; as sv) { <div class="nm">{{ tr('Server') }}@if (showAddr()) { · {{ dataAddr(d) || subOf(d) }} }</div><div class="svc">@for (x of svcOf(sv); track x.n) { <span [class.off]="!x.on">{{ x.n }}</span> }</div> } @else if (d.computer) { <div class="nm">PC · {{ (d.model || '').split(' ')[0] }}@if (showAddr() && !dataAddr(d)) { · {{ subOf(d) }} }</div> } @else { <div class="nm" [title]="d.persona?.slots?.[0]?.model ? tr('Persona: it runs as a {0}', d.persona!.slots![0].model) : tr('The image as it is (no persona)')">{{ d.persona?.slots?.[0]?.model ? modelOf(d) + ' · ' + osOf(d) : modelOf(d) }} {{ d.version }}@if (showAddr()) { · {{ subOf(d) }} }</div> }@if (d.computer && dataAddr(d)) { <div class="nm da" [title]="tr('Its data-port address')">{{ dataAddr(d) }}</div> }</div>
                @if (hostMode() === 'tags') { <div class="htg"><i [style.background]="hcol(hostOfDev(d))"></i>{{ hname(hostOfDev(d)) }}</div> }
                @if (d.uplinks?.length) { <span class="badge up" [title]="tr('On the host’s network: {0}', d.uplinks!.join(', '))">⇡ {{ d.uplinks!.join(',') }}</span> }
                @if (d.personaError) { <span class="badge r" [title]="d.personaError">{{ tr('no persona') }}</span> }
                @else if (d.error) { <span class="badge r" [title]="d.error">{{ tr('problem') }}</span> }
              </div>
            }
            @if (!menu() && hovDev(); as h) { @let tp = tipPos(h);
              <div class="ntip" [style.left.px]="tp.x" [style.top.px]="tp.y">
                <div class="th"><b>{{ h.hostname }}</b><span class="tst" [class]="'tst ' + stateOf(h)">● {{ tr(h.stateText || (h.running ? 'running' : 'stopped')) }}</span> </div>
                <table>
                  @if (emu()) { <tr><td>{{ tr('Type') }}</td><td><b>{{ osOf(h) }}</b></td></tr>
                    <tr><td>{{ tr('Model') }}</td><td>{{ modelOf(h) }}@if (!h.persona?.slots?.[0]?.model) { <span class="muted"> ({{ tr('no persona') }})</span> }</td></tr>
                    <tr><td>{{ tr('Firmware') }}</td><td class="mono">{{ h.version || '-' }}</td></tr> }
                  @if (emu()) { <tr><td>{{ tr('Host') }}</td><td>{{ hname(hostOfDev(h)) }}@if (addrOfHost(hostOfDev(h)); as ha) { <span class="muted"> ({{ ha }})</span> }</td></tr>
                    <tr><td>{{ tr('Console') }}</td><td class="mono">telnet {{ hname(hostOfDev(h)) }}:{{ h.console }}</td></tr> }
                  <tr><td>{{ tr('Management') }}</td><td class="mono">{{ emu() ? (h.ssh || '-') : addrOf(h) + ':' + h.port }}</td></tr>
                  @if (emu() && h.running) { <tr><td>CPU</td><td>{{ (h.cpu ?? 0).toFixed(0) }} % {{ tr('of {0} vCPU', h.cpus ?? 1) }}</td></tr>
                    <tr><td>{{ tr('Memory') }}</td><td>{{ h.memUsed ? gb(h.memUsed) + ' / ' : '' }}{{ gb(h.ram) }}</td></tr> }
                  <tr><td>{{ tr('Serial') }} · MAC</td><td class="mono" [title]="h.hwSerial ? tr('As the switch reports it') : tr('Given by Termwright; the switch has not reported its own yet')">{{ h.hwSerial || h.serial || '-' }} · {{ h.mac || '-' }}</td></tr>
                  <tr><td>{{ tr('Cables') }}</td><td>{{ cablesOf(h.id) }}</td></tr>
                </table>
              </div>
            }
            @for (n of notesOf('note'); track n.id) { <ng-container [ngTemplateOutlet]="noteT" [ngTemplateOutletContext]="{ $implicit: n }" /> }
          </div>
        </div>
        @if (portPick(); as pp) {
          <div class="ports" [style.left.px]="pp.x" [style.top.px]="pp.y" (click)="$event.stopPropagation()">
            <div class="ph"><b>{{ nameOf(pp.id) }}</b> · {{ tr('pick a port') }}</div>
            <div class="face">@for (p of pp.all; track p.name) { <button type="button" class="pt" [class.used]="!!p.peer" [disabled]="!!p.peer" [title]="p.peer ? p.name + ' → ' + p.peer : tr('free')" (click)="portChosen(p.name)">{{ p.short }}</button> }</div>
            <div class="lg"><span><i></i>{{ tr('free') }}</span><span><i class="u"></i>{{ tr('cabled (hover: to where)') }}</span><span class="sp"></span><button type="button" class="sm" (click)="portChosen(pp.ports[0])" [disabled]="!pp.ports.length">{{ tr('Next Free Port') }}</button></div>
          </div>
        }
        @if (menu(); as m) {
          <div class="menu" [style.left.px]="m.x" [style.top.px]="m.y" (click)="$event.stopPropagation()">
            @if (m.dev; as d) {
              <a (click)="mdo('start', d)" [class.off]="d.running">▶ {{ tr('Start') }}</a>
              <a (click)="mdo('stop', d)" [class.off]="!d.running" [title]="emu() && st()?.fast ? tr('Its running state is saved: it starts again in seconds') : ''">■ {{ emu() && st()?.fast ? tr('Stop and Save State') : tr('Stop') }}</a>
              @if (emu() && st()?.fast) { <a (click)="mdo('shutdown', d)" [class.off]="!d.running && !d.saved" [title]="tr('No saved state: it boots next time')">⏻ {{ tr('Shut Down') }}</a> }
              @if (emu()) { <a (click)="mdo('restart', d)" [class.off]="!d.running">⟳ {{ tr('Reload') }}</a> }
              <hr />
              @if (emu()) { <a (click)="mdo('console', d)" [class.off]="!d.running">{{ tr('Console') }} <kbd>telnet :{{ d.console }}</kbd></a> }
              @if (emu()) { <a (click)="mdo('screen', d)" [class.off]="!d.running" [title]="tr('What its display shows, and its keyboard')">{{ tr('Screen…') }}</a> }
              <a (click)="mdo('ssh', d)" [class.off]="!d.running">{{ emu() ? 'SSH' : tr('Open Session') }} <kbd>{{ emu() ? d.ssh : '127.0.0.1:' + d.port }}</kbd></a>
              <hr />
              @if (emu()) { <a (click)="menu.set(null); void dup(dupIds(d))" [title]="tr('A copy next to it: the next name, serial number and MAC; not cabled, stopped')">⧉ {{ dupIds(d).length > 1 ? tr('Duplicate {0}', dupIds(d).length) : tr('Duplicate') }} <kbd>Ctrl+D</kbd></a>
                <a (click)="menu.set(null); dupAsk(dupIds(d))">⧉ {{ tr('Duplicate Several…') }}</a>
                <a (click)="menu.set(null); copyDevs(dupIds(d))">{{ tr('Copy') }} <kbd>Ctrl+C</kbd></a><hr /> }
              @if (emu()) { <a (click)="mdo('lags', d)" [class.off]="!d.running">{{ tr('Read Its LAGs') }}</a> }
              <a (click)="mdo('link', d)">{{ tr('Add Link from Here') }}</a>
              @if (emu()) { <a (click)="uplink(d)" [title]="tr('Like a cloud node on a data port: the port joins the host’s network (applies when the switch starts)')">{{ tr('Port on the Host’s Network…') }}</a>
                @for (u of d.uplinks ?? []; track u) { <a (click)="setUplink(d, u, false)">{{ tr('Take {0} off the Host’s Network', u) }}</a> } }
              @if (emu() && d.persona?.slots?.length) { <a (click)="menu.set(null); void lab.checkPersona(dupIds(d))" [class.off]="!d.running" [title]="tr('Asks the switch on its console which model it is (one or the selected switches); a persona error that was wrong goes away')">✓ {{ dupIds(d).length > 1 ? tr('Check {0} Personas Again', dupIds(d).length) : tr('Check Persona Again') }}</a> }
              @if (emu()) { <a (click)="mdo('reset', d)">{{ tr('Back to Day 0') }}</a> }
              @if (emu()) { <a (click)="menu.set(null); newTester(d)">⇄ {{ tr('Add Test Port…') }}</a> }
              @if (emu()) { @if (mgmtCap(d); as c) { <a (click)="menu.set(null); stopCap(c.key)">◼ {{ tr('Stop the Management Capture') }}</a><a (click)="menu.set(null); dock.set('cap'); capSel.set(c.key); capStarted.set(c.started); loadCaps()">{{ tr('Show the Management Packets') }}</a> }
                @else { <a (click)="menu.set(null); startCapMgmt(d)" [class.off]="!d.running" [title]="tr('Its management port, both ways (SSH, SNMP, DHCP, the cloud connection…); the switch keeps running')">● {{ tr('Capture the Management Port') }}</a> } }
              @if (emu()) { <a (click)="menu.set(null); qemuCmd(d)" [title]="tr('The command QEMU runs it with (read from its host), copied to the clipboard')">{{ tr('QEMU Command Line…') }}</a> }
              @if (emu() && d.running) { <a (click)="menu.set(null); linkCheck(d)" [title]="tr('Watches its network cards in QEMU for 30 s: whether the emulation takes links down or drops frames, or the switch itself does')">{{ tr('Check Its Links (30 s)') }}</a> }
              @if (emu()) { <hr /><a (click)="drawAs.set(d); menu.set(null); $event.stopPropagation()" [title]="tr('For every {0} in this topology, new ones too', kindOf(d))"><app-dev-icon class="dai" [role]="roleOfDev(d)" [look]="lookOf(d)" [size]="22" state="idle" />{{ tr('Draw As…') }} <small class="muted">{{ tr('all {0}', kindOf(d)) }}</small></a> }
              <hr />
              <a class="r" (click)="mdo('remove', d)">{{ tr('Delete') }}</a>
            }
            @if (m.cloud; as h) {
              @for (c of clouds(); track c.host) { @if (c.host === h) {
                <span class="mh2">{{ tr('Cloud') }} · {{ c.name }}</span>
                <a (click)="menu.set(null); toggleLink()">⟷ {{ tr('Add Link to It') }}</a>
                @for (u of c.links; track u.dev + u.port) { <a (click)="menu.set(null); takeOff(u.dev, u.port)">{{ tr('Take {0} {1} off', u.name, u.port) }}</a> }
                <hr /><a class="r" (click)="menu.set(null); removeCloud(h)">{{ tr('Remove Cloud') }}</a>
              } }
            }
            @if (m.tp; as t) {
              <span class="mh2">{{ t.name }} · {{ tpWhere(t) }}</span>
              <a (click)="menu.set(null); dock.set('traffic'); loadTraf(); newStream()">＋ {{ tr('Stream from Here') }}</a>
              <hr /><a class="r" (click)="menu.set(null); tpRemove(t)">{{ tr('Remove Test Port') }}</a>
            }
            @if (m.link; as k) {
              @if (emu()) { <a (click)="ldo('pull', k)">{{ k.down ? tr('Plug In') : tr('Pull') }}</a>
                @if (capOf(k); as c) { <a (click)="menu.set(null); stopCap(c.key)">◼ {{ tr('Stop the Capture') }}</a><a (click)="menu.set(null); dock.set('cap'); capSel.set(c.key); loadCaps()">{{ tr('Show the Packets') }}</a> }
                @else { <a (click)="menu.set(null); startCap(k)" [title]="tr('Both ways, at {0} {1}; the switch keeps running', nameOf(k.a), k.aPort)">● {{ tr('Capture Packets') }}</a> } }
              @if (emu() && pairOf(k); as pr) {
                <hr />
                <a (click)="lag(pr, 'lacp', 'both')">{{ tr('LAG the {0} cables to {1}: LACP on both', pr.n, nameOf(pr.b)) }}</a>
                <a (click)="lag(pr, 'static', 'both')">{{ tr('… static on both') }}</a>
                <a (click)="lag(pr, 'lacp', 'a')">{{ tr('… LAG on {0} only', nameOf(pr.a)) }}</a>
                <a (click)="lag(pr, 'lacp', 'b')">{{ tr('… LAG on {0} only', nameOf(pr.b)) }}</a>
                @if (k.lagA || k.lagB) { <a (click)="lag(pr, '', 'both')">{{ tr('Remove the LAG') }}</a> }
                @if (k.lagA?.source === 'user' || k.lagB?.source === 'user') { <a (click)="applyLag(k, false)" [title]="tr('Types the LAG on the switches’ consoles - you see the commands first')">{{ tr('Set the LAG on the Switches…') }}</a> }
                @if (k.lagA?.source === 'switch' || k.lagB?.source === 'switch') { <a (click)="applyLag(k, true)">{{ tr('Remove the LAG from the Switches…') }}</a> }
                <hr />
              }
              <a class="r" (click)="ldo('remove', k)">{{ tr('Remove the Cable') }}</a>
            }
          </div>
        }
      </div>
      @if (page() !== 'new') {
        <svg class="ics" aria-hidden="true"><defs>
          <symbol id="tw-pc" viewBox="0 0 24 24"><rect x="3.5" y="4" width="17" height="12" rx="1.5"/><path d="M9 20h6M12 16v4M7 8l2.5 2L7 12M11.5 12.5h4"/></symbol>
          <symbol id="tw-add" viewBox="0 0 24 24"><rect x="3" y="7" width="13" height="10" rx="2"/><path d="M19.5 9v6M16.5 12h6"/></symbol>
          <symbol id="tw-link" viewBox="0 0 24 24"><circle cx="5" cy="12" r="2.2"/><circle cx="19" cy="12" r="2.2"/><path d="M7.2 12h9.6"/></symbol>
          <symbol id="tw-cloud" viewBox="0 0 24 24"><path d="M7.5 18.5h9.8a3.7 3.7 0 0 0 .4-7.4 5.6 5.6 0 0 0-10.9 1.2 3.1 3.1 0 0 0 .7 6.2z"/></symbol>
          <symbol id="tw-restart" viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4"/></symbol>
          <symbol id="tw-con" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m7 10 3 2-3 2M12 15h5"/></symbol>
          <symbol id="tw-chk" viewBox="0 0 24 24"><path d="m4 12 5 5L20 6"/></symbol>
          <symbol id="tw-note" viewBox="0 0 24 24"><path d="M5 4h14v11l-5 5H5z"/><path d="M14 20v-5h5M8.5 9h7M8.5 12.5h4"/></symbol>
          <symbol id="tw-area" viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="2" stroke-dasharray="3 2.2"/><path d="M6.5 8.5h5"/></symbol>
          <symbol id="tw-grid" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16"/></symbol>
          <symbol id="tw-port" viewBox="0 0 24 24"><rect x="5" y="7" width="14" height="11" rx="1.5"/><path d="M9 7V4.5h6V7M9 12h.01M12 12h.01M15 12h.01"/></symbol>
          <symbol id="tw-addr" viewBox="0 0 24 24"><path d="M4 7h16M4 12h10M4 17h7"/><circle cx="18" cy="16" r="2.5"/></symbol>
          <symbol id="tw-warn" viewBox="0 0 24 24"><path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17h.01"/></symbol>
          <symbol id="tw-look" viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M6 10h1M9 10h1M12 10h1M15 10h1M6 14h12"/></symbol>
          <symbol id="tw-more" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></symbol>
        </defs></svg>
        <div [class]="'ctb tm-' + tbMode()" (click)="$event.stopPropagation()" role="toolbar" [attr.aria-label]="tr('Canvas')">
          <button type="button" class="cb" (click)="wizard()" [title]="devs().length ? tr('Add switches to this lab') : tr('Make a lab')"><svg><use href="#tw-add"/></svg><span class="ll">{{ devs().length ? tr('Add Switches') : tr('New Lab') }}</span><span class="sl">{{ devs().length ? tr('Switches') : tr('New Lab') }}</span></button>
          @if (emu() && devs().length) { <button type="button" class="cb" (click)="addComputer()" [title]="tr('Add a Linux computer (Alpine first): Termwright logs in, names it, installs iperf3 and sets its port addresses')"><svg><use href="#tw-pc"/></svg><span class="ll">{{ tr('Add Computer') }}</span><span class="sl">{{ tr('Computer') }}</span></button> }
          <button type="button" class="cb" [class.on]="linkMode()" (click)="toggleLink(); $event.stopPropagation()" [disabled]="devs().length < 2 && !clouds().length" [title]="tr('Draw a cable between two switches')"><svg><use href="#tw-link"/></svg><span class="ll">{{ tr('Add Link') }}</span><span class="sl">{{ tr('Link') }}</span></button>
          @if (emu()) { <button type="button" class="cb" (click)="addCloud(); $event.stopPropagation()" [disabled]="!devs().length" [title]="tr('A cloud: the host’s own network, to cable switch ports to (Add Link from a port to the cloud)')"><svg><use href="#tw-cloud"/></svg><span class="ll">{{ tr('Add Cloud') }}</span><span class="sl">{{ tr('Cloud') }}</span></button> }
          <i class="dsep"></i>
          @if (emu()) { <button type="button" class="cb" (click)="sel() && lab.restart([sel()])" [disabled]="!selDev()?.running || lab.busy()" [title]="selDev() ? tr('Restart {0}', selDev()!.hostname) : tr('Select a running switch to restart it')"><svg><use href="#tw-restart"/></svg><span class="ll">{{ tr('Restart') }}</span><span class="sl">{{ tr('Restart') }}</span></button> }
          <button type="button" class="cb" (click)="consoleAll()" [disabled]="!running()" [title]="tr('Open the console of every running switch')"><svg><use href="#tw-con"/></svg><span class="ll">{{ emu() ? tr('Console All') : tr('Open All') }}</span><span class="sl">{{ emu() ? tr('Consoles') : tr('Open All') }}</span></button>
          @if (emu() && links().length) { <button type="button" class="cb" (click)="lab.checkCabling()" [disabled]="lab.busy() || !running()" [title]="tr('Asks the running switches for their LLDP neighbours and marks each cable: as drawn, or not')"><svg><use href="#tw-chk"/></svg><span class="ll">{{ tr('Check Cabling') }}</span><span class="sl">{{ tr('Cabling') }}</span></button> }
          <span class="sp"></span>
          @if (devs().length) {
            <span class="zg"><button type="button" class="sm" (click)="zoomBy(-0.1)" [attr.aria-label]="tr('Zoom out')" [title]="tr('Zoom out')">−</button>
              <select class="sm zsel" [ngModel]="zsel()" (ngModelChange)="zoomPick($event, cv)" name="zsel" [title]="tr('Zoom')">
                <option value="" hidden>{{ (zoom() * 100).toFixed(0) }} %</option>
                <option value="fit">{{ tr('Fit - the whole topology') }}</option><option value="fill">{{ tr('Fill - as wide as the canvas') }}</option>
                @for (z of [50, 75, 100, 125, 150, 200]; track z) { <option [value]="z">{{ z }} %</option> }
              </select><button type="button" class="sm" (click)="zoomBy(0.1)" [attr.aria-label]="tr('Zoom in')" [title]="tr('Zoom in')">+</button></span>
            <i class="dsep"></i>
            @if (emu()) { <button type="button" class="cb" (click)="addNote('note')" [title]="tr('A note on the canvas (double-click it to write)')"><svg><use href="#tw-note"/></svg><span class="ll">{{ tr('Note') }}</span><span class="sl">{{ tr('Note') }}</span></button>
              <button type="button" class="cb" (click)="addNote('area')" [title]="tr('An area behind devices, with a name: a site, a rack, a test bed')"><svg><use href="#tw-area"/></svg><span class="ll">{{ tr('Area') }}</span><span class="sl">{{ tr('Area') }}</span></button><i class="dsep"></i> }
            <button type="button" class="cb" [class.on]="showGrid()" (click)="flip(showGrid, 'tw.lab.grid')" [title]="tr('Grid lines; switches you move snap to them')"><svg><use href="#tw-grid"/></svg><span class="ll">{{ tr('Grid') }}</span><span class="sl">{{ tr('Grid') }}</span></button>
            <button type="button" class="cb" [class.on]="showPorts()" (click)="flip(showPorts, 'tw.lab.ports')" [title]="tr('Port names on the cables')"><svg><use href="#tw-port"/></svg><span class="ll">{{ tr('Ports') }}</span><span class="sl">{{ tr('Ports') }}</span></button>
            <button type="button" class="cb" [class.on]="showAddr()" (click)="flip(showAddr, 'tw.lab.addr')" [title]="tr('Addresses under the switches')"><svg><use href="#tw-addr"/></svg><span class="ll">{{ tr('Addresses') }}</span><span class="sl">{{ tr('Addresses') }}</span></button>
            <button type="button" class="cb" [class.on]="onlyProblems()" (click)="onlyProblems.set(!onlyProblems())" [title]="tr('Dim everything that is fine')"><svg><use href="#tw-warn"/></svg><span class="ll">{{ tr('Only Problems') }}</span><span class="sl">{{ tr('Problems') }}</span></button>
            <i class="dsep"></i>
          }
          @if (emu()) { <label class="cb" [title]="tr('How devices are drawn (Draw As on a switch changes its kind only)')"><svg><use href="#tw-look"/></svg><span class="ll">{{ lookName() }} ▾</span><span class="sl">{{ tr('Style') }}</span>
            <select class="lkhid" [ngModel]="defLook()" (ngModelChange)="setDefLook($event)" name="looksel" [attr.aria-label]="tr('Style')">@for (st of looks; track st.k) { <option [value]="st.k">{{ tr(st.name) }}</option> }</select></label> }
          <button type="button" class="cb" [class.on]="moreOpen()" (click)="moreAt($event)" [title]="tr('More: the toolbar, the mini-map, hosts')"><svg><use href="#tw-more"/></svg><span class="sl">{{ tr('More') }}</span></button>
        </div>
        @if (moreOpen(); as mp) {
          <div class="menu more" [style.left.px]="mp.x" [style.top.px]="mp.y" (click)="$event.stopPropagation()">
            <span class="mh2">{{ tr('This toolbar') }}</span>
            @for (m of tbModes; track m.k) { <a [class.cur]="tbMode() === m.k" (click)="setTbMode(m.k)">{{ tbMode() === m.k ? '✓ ' : '' }}{{ tr(m.name) }}</a> }
            <hr /><span class="mh2">{{ tr('Canvas') }}</span>
            <a (click)="flip(miniOn, 'tw.lab.mini')">{{ miniOn() ? '✓ ' : '' }}{{ tr('Mini-map') }}</a>
            <hr /><span class="mh2">{{ tr(ms().size > 1 ? 'Arrange the selected switches' : 'Arrange') }}</span>
            @for (a of arrangeStyles; track a.k) { <a [title]="tr(a.tip)" (click)="moreOpen.set(null); arrangeAs(a.k)">{{ arrangeLast() === a.k ? '✓ ' : '' }}{{ tr(a.name) }}</a> }
            @if (arrangeUndo()) { <a (click)="moreOpen.set(null); undoArrange()">{{ tr('Undo Arrange') }}</a> }
            @if (multi()) { <hr /><a (click)="moreOpen.set(null); arrangeByHost()">{{ tr('Arrange by Host') }}</a>
              <hr /><span class="mh2">{{ tr('Hosts') }}</span>
              @for (h of hostViews; track h.k) { <a [class.cur]="hostView() === h.k" (click)="setHostView(h.k)">{{ hostView() === h.k ? '✓ ' : '' }}{{ tr(h.name) }}</a> } }
          </div>
        }
      }
      @if (page() !== 'new' && devs().length) {
        @if (hostMode() === 'tags') {
          <div class="hleg" (click)="$event.stopPropagation()"><a class="hlh" (click)="flip(legOpen, 'tw.lab.leg')" [title]="tr('Show or hide the host list')">{{ legOpen() ? '▾' : '▸' }} {{ tr('Hosts · click one to focus') }}</a>
            @if (legOpen()) { @for (r of mgRows(); track r.host) { <a [class.on]="focusHost() === r.host" [class.off]="!!focusHost() && focusHost() !== r.host" (click)="focusHost.set(focusHost() === r.host ? '' : r.host)"><i [style.background]="r.c"></i><b>{{ r.name }}</b><span class="muted">{{ r.kvm }} · {{ r.switches }}</span></a> } }
          </div>
        }
        @if (miniOn(); as _) { @if (mini(); as mm) {
          <div class="mini" (click)="miniGo($event, cv)" [title]="tr('Click to go there')">
            <svg [attr.width]="mm.w" [attr.height]="mm.h">
              @for (z of mm.zones; track z.host) { <rect [attr.x]="z.x" [attr.y]="z.y" [attr.width]="z.w" [attr.height]="z.h" rx="3" fill="none" [attr.stroke]="z.c" stroke-width="1" opacity=".7" /> }
              @for (p of mm.dots; track p.id) { <rect [attr.x]="p.x - 3" [attr.y]="p.y - 2" width="6" height="4" rx="1" [attr.fill]="p.c" /> }
              <rect class="vp" [attr.x]="mm.vx" [attr.y]="mm.vy" [attr.width]="mm.vw" [attr.height]="mm.vh" rx="2" />
            </svg>
          </div>
        } }
      }

      <div class="side">
        @if (msCount() > 1) {
          <h3 class="selh">{{ msText() }}<a class="clr" (click)="clearMs()" [title]="tr('Clear the selection (Esc, or a click on the empty canvas)')">✕</a></h3>
          <div class="card"><p class="muted small" style="margin: 0">{{ tr('Drag one to move them all · Delete removes them (you are asked first) · Shift or ⌘/Ctrl-click adds or removes one · ⌘/Ctrl+A selects all.') }}</p>
            <div class="btns" style="margin-top: 8px"><button type="button" class="sm danger-ghost" (click)="removeMany([...ms()])" [disabled]="lab.busy()">{{ tr('Remove…') }}</button></div></div>
        } @else if (selDev(); as d) {
          <h3 class="selh"><span class="nm" [title]="d.hostname">{{ d.hostname }}</span><span class="tst" [class]="'tst ' + stateOf(d)"><i class="sd">●</i>{{ tr(d.stateText || (d.running ? 'running' : 'stopped')) }}</span>@if (d.restart) { <span class="rsb" [title]="tr('Restart needed: {0}', d.restart)">↻ {{ tr('restart needed') }}</span> }<a class="clr" (click)="sel.set('')" [title]="tr('Nothing selected: the whole topology (Esc, or a click on the empty canvas)')">✕</a></h3>
          <div class="card dp">
            <div class="sub">{{ d.persona?.slots?.[0]?.model || d.model }}@if (d.version) { · {{ d.version }} }@if (d.persona?.slots?.length && d.personaOk && !d.personaError) { · <span class="ok">✓ {{ tr('in the switch') }}</span> }</div>
            <div class="btns act">@if (emu()) { <button type="button" class="sm" (click)="lab.restart([d.id])" [disabled]="!d.running || lab.busy()">{{ tr('Restart') }}</button> }@else { <button type="button" class="primary sm" (click)="ssh(d)" [disabled]="!d.running">{{ tr('Open Session') }}</button> }
              <button type="button" class="sm" (click)="configure(d)">{{ tr('Configure…') }}</button>@if (emu() && d.computer) { <button type="button" class="sm" (click)="pcWin.set(d.id)">{{ tr('Open Desktop') }}</button> }</div>
            @if (d.restart) { <div class="rsbox"><span>↻ <b>{{ tr('Restart needed') }}</b> {{ tr('It runs with its old settings until it restarts: {0}', d.restart) }}</span></div> }
            @if (d.error || d.personaError) { <div class="kv alert">@if (d.error) { <span>{{ tr('Problem') }}</span><span class="r"><span class="clamp" [title]="d.error + '\n\n' + tr('All of it is in the Events log.')">{{ brief(d.error) }}</span><a class="evl" (click)="dock.set('events'); evView.q.set(d.hostname)">{{ tr('Details in Events') }} ›</a>@if (d.running && d.error.startsWith('Day-0')) { <a class="evl" (click)="lab.day0Again(d.id)" [title]="tr('Its disk and configuration stay')">{{ tr('Type Day 0 Again') }}</a> }</span> }
              @if (d.personaError) { <span>{{ tr('Persona') }}</span><span class="r"><span class="clamp" [title]="d.personaError + '\n\n' + tr('All of it is in the Events log.')">{{ brief(d.personaError) }}</span><a class="evl" (click)="dock.set('events'); evView.q.set(d.hostname)">{{ tr('Details in Events') }} ›</a></span> }</div> }
            @if (emu() && d.board; as bk) { @let bd = boardOf(bk);
              <div class="kv mcu">
                <span>{{ tr('Board') }}</span><span>{{ bd?.name ?? bk }}@if (bd?.cpu) { <small class="muted"> · {{ bd!.cpu }}</small> }</span>
                <span>{{ tr('Firmware') }}</span><span><select [ngModel]="d.image" (ngModelChange)="flashFw(d, $event)" [disabled]="lab.busy()" [title]="tr('Another firmware of this board: its flash is made again from it and it starts again')">@for (im of firmwareFor(bk); track im.id) { <option [value]="im.id">{{ im.name }} · {{ im.flashMb }} MB</option> }</select></span>
                <span>{{ tr('Console') }}</span><span class="mono">telnet :{{ d.console }} · <a (click)="mdo('console', d)" [class.off]="!d.running">{{ tr('Open') }}</a></span>
                <span>{{ tr('Debugger') }}</span><span><label class="ck"><input type="checkbox" [checked]="!!d.gdb" (change)="setGdb(d, $any($event.target).checked)" [disabled]="lab.busy()" /> GDB</label>@if (d.gdb) { <span class="mono"> :{{ d.gdb }}</span> · <a (click)="copyGdb(d)" [title]="tr('The SSH tunnel to its host and the line for GDB')">{{ tr('Copy') }}</a> }</span>
              </div>
              <p class="muted xs mcun">{{ tr('No Wi-Fi or Bluetooth in the emulator: the firmware talks on its console (UART). GDB and a new firmware apply from its next start.') }}</p>
            }
            @if (emu() && d.server) { <app-lab-server [dev]="d" /> }
            <details class="sec" [open]="isOpen('details')" (toggle)="setOpen('details', $any($event.target).open)"><summary>{{ tr('Details') }}</summary><div class="kv">
              <span>{{ tr('Serial') }}</span><span class="mono" [title]="d.hwSerial ? tr('As the switch reports it') : tr('Given by Termwright; the switch has not reported its own yet')">{{ d.hwSerial || d.serial || '-' }}</span>

              @if (d.version) { <span>{{ tr('Firmware') }}</span><span class="mono">{{ d.version }}</span> }
              @if (!d.board) { <span>MAC</span><span class="mono">{{ d.mac || '-' }}</span>

              <span>{{ tr('Management') }}</span><span class="mono">{{ emu() ? d.ssh : d.mgmtIp }}</span> }

              @if (emu()) { <span>{{ tr('Console') }}</span><span class="mono">telnet :{{ d.console }}</span>
 }
              @if (!d.personaOk && !d.personaError && d.persona) { <span>{{ tr('Persona') }}</span><span>{{ d.personaInfo ? tr(brief(d.personaInfo)) : tr('not written yet') }}</span> }
              @if (d.personaInfo && !d.personaError) { <span></span><span class="mono xs clamp" [title]="d.personaInfo">{{ d.personaInfo }}</span> }</div></details>
            @if (emu()) { <details class="sec" [open]="isOpen('res')" (toggle)="setOpen('res', $any($event.target).open)"><summary>{{ tr('Resources') }}</summary><div class="kv">
              <span>vCPU · RAM</span><span>{{ d.cpus }} vCPU · {{ gb(d.ram) }}@if (d.diskGb) { · {{ d.diskGb }} GB }@if (!d.restart) { <small class="rnote">↻ {{ tr('changed in Configure…, used from the next start') }}</small> }</span></div>
              <div class="cpuv">
                <div class="cph"><b>CPU</b><span class="mono">@if (d.running) { {{ mc(nowM(d)) }} {{ tr('now') }} } @else { {{ tr('not running') }} }</span></div>
                <div class="cbar" [title]="tr('Used now, against its vCPUs ({0}): the tick is the request, the end mark the limit', mc(capM(d)))"><i class="use" [class.hot]="!!limM(d) && nowM(d) >= limM(d) * 0.95" [style.width.%]="cpuPos(d, nowM(d))"></i>
                  @if (reqM(d)) { <b class="req" [style.left.%]="cpuPos(d, reqM(d))"></b> }@if (limM(d)) { <b class="lim" [style.left.%]="cpuPos(d, limM(d))"></b> }</div>
                <div class="csc"><span>0</span><span>{{ mc(capM(d)) }} = {{ d.cpus }} vCPU</span></div>
                <div class="kv">
                  <span>{{ tr('Request') }}</span><span class="cin"><input [ngModel]="reqM(d) ? mc(reqM(d)) : ''" (change)="setReq(d, $any($event.target).value)" [placeholder]="tr('none')" spellcheck="false" [attr.aria-label]="tr('CPU request')" /><small>{{ tr('its share when the host is busy - nothing is reserved') }}</small></span>
                  <span>{{ tr('Limit') }}</span><span class="cin"><input [ngModel]="limM(d) ? mc(limM(d)) : ''" (change)="setLim(d, $any($event.target).value)" [placeholder]="tr('none')" spellcheck="false" [attr.aria-label]="tr('CPU limit')" /><small>{{ limM(d) ? tr('the most it may use; above it, it is slowed down') : tr('none: it may use all its vCPUs when the host is free') }}</small></span>
                  @if (d.cpuStats; as s) {
                    <span>{{ tr('Last {0} min', s.mins) }}</span><span class="mono">avg {{ mc(s.avg) }} · p95 {{ mc(s.p95) }} · peak {{ mc(s.peak) }}</span>
                    @if (reqM(d)) { <span>{{ tr('Over request') }}</span><span>{{ tr('{0} % of the time · {1} times', s.over, s.overN) }}</span> }
                    @if (limM(d)) { <span>{{ tr('Throttled') }}</span><span [class.w]="s.thr > 0">{{ s.thr ? tr('{0} times · {1} s held back', s.thr, s.thrS) : tr('never') }}</span> }
                  }
                </div>
                @if (cpuAdvice(d); as a) { <div class="cadv"><span>⚠ {{ a.text }}</span><button type="button" class="sm" (click)="a.apply()">{{ a.button }}</button></div> }
                <div class="rnote ok">✓ {{ tr('Request and limit apply at once - no restart.') }}</div>
              </div></details> }
            @if (emu() && d.computer) { <details class="sec dpc" [open]="isOpen('net')" (toggle)="setOpen('net', $any($event.target).open)"><summary>{{ tr('Network') }}</summary><div class="kv">
              @for (p of netPorts(d); track p) { <span>{{ tr('Port {0}', p) }}</span><span class="mono">{{ portSum(d, p) }}@if (d.running && d.net?.addrs?.[p]) { <span class="ok" [title]="tr('Read on its console: {0}', d.net!.addrs![p])"> ✓</span> }</span> }
            @if (d.dataGw || d.net?.gw) { <span>{{ tr('Gateway') }}</span><span class="mono">{{ d.dataGw || d.net?.gw }}</span> }</div></details> }
            @if (emu()) { @let hu = useOf(d); <details class="sec runs" [open]="isOpen('runs')" (toggle)="setOpen('runs', $any($event.target).open)"><summary>{{ tr('Runs on') }}</summary><div class="kv">
              <span>{{ tr('Host') }}</span><b>{{ hu?.name || hname(hostOfDev(d)) }}</b>
            <span>{{ tr('Session') }}</span><span class="clamp" [title]="hostOfDev(d)">{{ hostOfDev(d).split('/').join(' / ') }}</span>
            <span>{{ tr('Address') }}</span><span class="mono">{{ addrOfHost(hostOfDev(d)) || '-' }}</span>
            @if (hu) { <span>{{ tr('Management') }}</span><span>{{ hu.mgmt }}@if (hu.mgmtNet) { · <span class="mono">{{ hu.mgmtNet }}</span> }</span>
              <span>{{ tr('Host load') }}</span><span>{{ tr('{0} cores · {1} vCPU given · RAM {2} / {3}', hu.cpus, hu.vcpus, gb(hu.memTotal - hu.memFree), gb(hu.memTotal)) }}</span> }</div>
              @if (otherHosts(d).length) { <a class="lnk" (click)="moveOpen.set(!moveOpen())">{{ tr('Move to another host…') }}</a>
              @if (moveOpen()) { <div class="mvr"><select [(ngModel)]="moveSel">@for (o of otherHosts(d); track o.session) { <option [value]="o.session">{{ o.name || hname(o.session) }}@if (addrOfHost(o.session)) { · {{ addrOfHost(o.session) }} }</option> }</select><button type="button" class="sm" (click)="moveTo(d, moveSel || otherHosts(d)[0].session)" [disabled]="!!d.movingTo">{{ tr('Move…') }}</button></div>
              <p class="muted xs">{{ d.running ? tr('Live keeps it running while it moves; you choose how next.') : tr('Its disk goes along: its configuration stays.') }}</p> } }</details> }
            @if (cableRows(d); as cr) { <details class="sec" [open]="isOpen('cab')" (toggle)="setOpen('cab', $any($event.target).open)"><summary>{{ tr('Cables') }} ({{ cr.length }})</summary><div class="kv">
              @for (c of cr; track c.port) { <span class="mono">{{ c.port }}</span><span>{{ c.peer }}@if (c.lag) { · {{ tr('LAG') }} }</span> } @empty { <span class="muted">{{ tr('none') }}</span><span></span> }</div></details> }
            @if (emu()) { <details class="sec" [open]="isOpen('ck')" (toggle)="setOpen('ck', $any($event.target).open)"><summary>{{ tr('Checkpoints') }} ({{ d.checkpoints?.length ?? 0 }})</summary>
              <div class="cks">@for (c of (d.checkpoints ?? []).slice().reverse(); track c.tag) { <div class="ck"><span class="mono">{{ hm(c.at) }}</span><button type="button" class="sm" (click)="lab.restoreCheckpoint(d.id, c.tag)" [disabled]="!d.running || lab.busy()" [title]="tr('Bring it back to this moment: its configuration, tables and sessions')">{{ tr('Restore') }}</button><a (click)="lab.removeCheckpoint(d.id, c.tag)" [title]="tr('Delete')">✕</a><span class="cn" [title]="c.note || ''">{{ c.note || c.tag }}</span></div> }
                @empty { <p class="muted small">{{ tr('None: one is taken before Claude or the API types on it, and Revert in Changes restores it.') }}</p> }
                <button type="button" class="sm" (click)="lab.checkpoint(d.id)" [disabled]="!d.running || lab.busy()" [title]="tr('Keep its whole running state now (it pauses for a moment); the oldest beyond three goes')">＋ {{ tr('Checkpoint Now') }}</button></div></details> }
          </div>
        } @else if (selHubV(); as h) {
          <h3 class="selh"><span class="nm" [title]="h.name">{{ h.name }}</span><span class="tst" [class]="'tst ' + (hubDet()?.running ? 'run' : 'off')"><i class="sd">●</i>{{ hubDet()?.running ? tr('running') : tr(hubDet() ? 'not running' : 'reading…') }}</span><a class="clr" (click)="selHub.set('')" [title]="tr('Close')">✕</a></h3>
          <div class="card dp hubpanel">
            <div class="sub">{{ h.kind === 'switch' ? tr('L2 switch · learns MAC addresses · VLANs') : tr('Hub · every frame to every port') }}</div>
            <div class="kv">
              <span>{{ tr('Name') }}</span><span><input class="hn2" [ngModel]="h.name" (change)="renameHub(h, $any($event.target).value)" [attr.aria-label]="tr('Name')" /></span>
              <span>{{ tr('Ports') }}</span><span>@if (h.kind === 'switch') { <span class="step"><i (click)="hubPorts(h, h.ports - 1)" [class.dis]="h.ports <= 8">−</i><b>{{ h.ports }}</b><i (click)="hubPorts(h, h.ports + 1)" [class.dis]="h.ports >= 24">＋</i></span> <span class="muted small">8-24</span> } @else { {{ h.ports }} <span class="muted small">· {{ tr('no management') }}</span> }</span>
              @if (h.kind === 'switch') {
                <span>{{ tr('Management') }}</span><span>@if (mgmtEd()) { <span class="mge"><input class="mono" [(ngModel)]="mgmtIp" placeholder="10.20.0.5/24" [attr.aria-label]="tr('Management address')" /><input type="number" min="1" max="4094" [(ngModel)]="mgmtVlan" [title]="tr('Its VLAN')" /><button type="button" class="sm primary" (click)="saveMgmt(h)">{{ tr('Save') }}</button><a (click)="mgmtEd.set(false)">✕</a></span> }
                  @else { <span class="mono">{{ h.cfg?.mgmtIp || tr('none') }}</span>@if (h.cfg?.mgmtIp) { <span class="muted"> · VLAN {{ h.cfg?.mgmtVlan || 1 }}</span> } <a class="lnk" (click)="editMgmt(h)">{{ tr('Change') }}</a> }</span>
                <span>{{ tr('Console') }}</span><span class="mono">telnet :{{ h.conPort || '-' }}</span>
                <span>{{ tr('MAC table') }}</span><span>{{ tr('{0} addresses', hubDet()?.macs?.length ?? 0) }}@if (hubDet()?.macs?.length) { <a class="lnk" (click)="hubMacs.set(!hubMacs())">{{ hubMacs() ? tr('Hide') : tr('Show') }}</a> }</span>
              }
            </div>
            <div class="btns act">@if (h.kind === 'switch') { <button type="button" class="sm primary" (click)="hubOpen(h.console)" [disabled]="!h.console">{{ tr('Console') }}</button><button type="button" class="sm" (click)="hubOpen(h.ssh)" [disabled]="!h.ssh || (!!hubDet() && !hubDet()!.sshOk)" [title]="hubDet() && !hubDet()!.sshOk ? tr('SSH needs paramiko in the host’s Python (python3-paramiko); the console always works') : tr('SSH through its host (any password)')">SSH</button> }<span class="sp"></span><button type="button" class="sm danger" (click)="removeHub(h)">{{ tr('Remove') }}</button></div>
          </div>
          <div class="card hubports"><b>{{ tr('Ports') }}</b>
            <table class="hpt"><tr><th>{{ tr('Port') }}</th><th>{{ tr('To') }}</th>@if (h.kind === 'switch') { <th>VLAN</th> }<th>{{ tr('Link') }}</th><th></th></tr>
              @for (r of hubRows(h); track r.at) {
                @if (r.gap) { <tr class="gap" (click)="hubAll.set(true)" [title]="tr('Show every port')"><td>…</td><td></td>@if (h.kind === 'switch') { <td></td> }<td></td><td></td></tr> }
                @else {
                  <tr><td>{{ r.at }}</td><td [class.muted]="!r.to">{{ r.to || '-' }}</td>@if (h.kind === 'switch') { <td><a class="vl" (click)="editPort(h, r.at)" [title]="tr('Change its VLANs')">{{ r.vlan }}</a></td> }
                    <td [class.up]="r.up" [class.muted]="!r.leg">{{ r.leg ? (r.up ? tr('up') : tr('down')) : '-' }}</td><td>@if (r.leg) { <a class="x" (click)="hubOff(h, r.leg.vm, r.leg.port)" [title]="tr('Take it off')">✕</a> }</td></tr>
                  @if (portEd()?.at === r.at; as pe) {
                    <tr class="ped"><td [attr.colspan]="5"><div class="pedr"><select [ngModel]="portEd()!.mode" (ngModelChange)="portMode($event)" [attr.aria-label]="tr('Mode')"><option value="access">access</option><option value="trunk">trunk</option></select>
                      @if (portEd()!.mode === 'access') { <label>VLAN <input type="number" min="1" max="4094" [(ngModel)]="portEd()!.vlan" /></label> }
                      @else { <label>{{ tr('tagged') }} <input [(ngModel)]="portEd()!.vlans" placeholder="10,20" /></label><label>{{ tr('native') }} <input type="number" min="0" max="4094" [(ngModel)]="portEd()!.vlan" [placeholder]="tr('none')" /></label> }
                      <button type="button" class="sm primary" (click)="savePort(h)">{{ tr('Save') }}</button><a (click)="portEd.set(null)">✕</a></div></td></tr>
                  }
                }
              }
              @if (h.kind === 'switch') { <tr><td>mgmt</td><td>{{ tr('in-band management') }}</td><td>{{ h.cfg?.mgmtIp ? 'VLAN ' + (h.cfg?.mgmtVlan || 1) : '-' }}</td><td [class.up]="!!h.cfg?.mgmtIp" [class.muted]="!h.cfg?.mgmtIp">{{ h.cfg?.mgmtIp ? tr('up') : '-' }}</td><td></td></tr> }
            </table>
            @if (h.legs.length < h.ports) {
              <div class="ha"><select [(ngModel)]="hubPort.vm" (ngModelChange)="hubFree($event)" [attr.aria-label]="tr('Switch')"><option value="">{{ tr('switch') }}</option>@for (d of devs(); track d.id) { <option [value]="d.id">{{ d.hostname }}</option> }</select>
                <select [(ngModel)]="hubPort.port" [disabled]="!hubPort.vm" [attr.aria-label]="tr('Port')"><option value="">{{ tr('port') }}</option>@for (p of hubFreePorts(); track p) { <option [value]="p">{{ p }}</option> }</select>
                <button type="button" class="sm" (click)="hubOn(h)" [disabled]="!hubPort.port">＋ {{ tr('Add') }}</button></div>
            }
            @if (h.kind === 'switch') { <p class="muted xs">{{ tr('VLANs are set here or on its console (or SSH):') }}<br /><code>configure port 1-2 trunk vlans 10,20</code></p> }
            @else { <p class="muted xs">{{ tr('Its ports work at once, also on running switches.') }}</p> }
          </div>
          @if (hubMacs() && hubDet()?.macs?.length) {
            <div class="card"><b>{{ tr('MAC table') }}</b><table class="hpt"><tr><th>VLAN</th><th>MAC</th><th>{{ tr('Port') }}</th><th>{{ tr('Age') }}</th></tr>
              @for (m of hubDet()!.macs; track m.mac + m.vlan) { <tr><td>{{ m.vlan }}</td><td class="mono">{{ m.mac }}</td><td>{{ m.port }}</td><td>{{ m.age }} s</td></tr> }</table></div>
          }
        } @else if (selCloudV(); as c) {
          <h3 class="selh"><span class="nm">{{ tr('Cloud') }} · {{ c.name }}</span><a class="clr" (click)="selCloud.set('')" [title]="tr('Close')">✕</a></h3>
          <div class="card dp hubpanel">
            <div class="sub">{{ tr('The network of {0}', c.name) }}@if (c.lan) { · {{ c.lan }} }</div>
            <div class="kv"><span>{{ tr('Ports') }}</span><span><span class="step"><i (click)="cloudPorts(c, c.ports - 1)" [class.dis]="c.ports <= 1">−</i><b>{{ c.ports }}</b><i (click)="cloudPorts(c, c.ports + 1)" [class.dis]="c.ports >= 8">＋</i></span> <span class="muted small">1-8</span></span>
              <span>{{ tr('In use') }}</span><span>{{ c.links.length }}/{{ c.ports }}</span></div>
            <div class="btns act"><span class="sp"></span><button type="button" class="sm danger" (click)="removeCloud(c.host)">{{ tr('Remove') }}</button></div>
          </div>
          <div class="card hubports"><b>{{ tr('Ports') }}</b>
            <table class="hpt"><tr><th>{{ tr('Port') }}</th><th>{{ tr('To') }}</th><th></th></tr>
              @for (u of c.links; track u.dev + u.port; let i = $index) { <tr><td>{{ i + 1 }}</td><td>{{ u.name }} {{ u.port }}</td><td><a class="x" (click)="takeOff(u.dev, u.port)" [title]="tr('Take it off')">✕</a></td></tr> }
              @for (f of cloudFree(c); track f) { <tr><td>{{ f }}</td><td class="muted">-</td><td></td></tr> }
            </table>
            <p class="muted xs">{{ tr('Add Link from a switch port to the cloud: the port goes on the host’s network. One cloud per host, with up to 8 ports.') }}</p>
          </div>
        }
        @if (emu() && hstats().length) {
          <h3 class="hsh">{{ tr('Hosts') }} <span class="muted">{{ hstats().length }}</span><span class="sp"></span><a (click)="hsOpen.set(true); $event.stopPropagation()">{{ tr('All') }} ▸</a></h3>
          <div class="hsb">
            <div class="hsr hhd"><span></span><span>{{ tr('busiest first') }}</span><span>sw</span>@for (k of HSK; track k) { <span>{{ k === 'mem' ? 'RAM' : k === 'cpu' ? 'CPU' : k === 'disk' ? tr('Disk') : tr('Net') }}</span> }</div>
            @for (h of hsSide(); track h.host) {
              <div class="hsr" [class.tg]="h.host === tgt()" (click)="setTarget(h.host)" [title]="tr('Click: new devices go to {0}', h.name)">
                <i class="hd" [style.background]="hcol(h.host)"></i><span class="hn">@if (h.host === tgt()) { <span class="star">★</span> }{{ h.name }}</span><span class="muted num">{{ h.switches }}</span>
                @if (h.err) { <span class="muted xs hse">✗ {{ tr('not reachable') }}</span> }
                @else { @for (k of HSK; track k) { <span class="vb" [title]="hsTip(h, k)"><b [class]="lvl(met(h, k))" [style.height.%]="bar(met(h, k))"></b></span> } }
              </div>
            }
            @if (hstats().length > hsSide().length) { <a class="muted xs hsm" (click)="hsOpen.set(true); $event.stopPropagation()">{{ tr('+ {0} more', hstats().length - hsSide().length) }} · {{ tr('All') }} ▸</a> }
          </div>
        }
        <h3>{{ tr('Topology summary') }}</h3>
        <div class="card tbl"><table>
          @for (d of devs(); track d.id) { <tr [class.on]="sel() === d.id" (click)="select(d)"><td><i class="d" [class]="'d ' + stateOf(d)"></i>{{ d.hostname }}</td><td class="mono">{{ emu() ? ':' + d.console : ':' + d.port }}</td><td class="mono">{{ addrOf(d) }}</td></tr> }
          @empty { <tr><td class="muted">{{ tr('No switches yet') }}</td></tr> }
        </table></div>
      </div>
    </div>

    <ng-template #bicon let-k="k" let-c="c" let-w="w" let-h="h">
      @switch (k) {
        @case ('pc') { <svg class="bico" viewBox="0 0 46 46" [attr.width]="w" [attr.height]="h" [style.--hc]="c"><rect x="7" y="9" width="32" height="21" rx="2.5"/><path class="l" d="M18 36h10M23 30v6"/><path class="l thin" d="M11 14h12"/></svg> }
        @case ('switch') { <svg class="bico" viewBox="0 0 46 46" [attr.width]="w" [attr.height]="h" [style.--hc]="c"><rect x="4" y="13" width="38" height="20" rx="3.5"/>@for (i of [0,1,2,3]; track i) { <rect class="f" [attr.x]="8 + i * 6" y="17.5" width="4" height="4" rx=".8"/> }<circle class="f" cx="10" cy="27.5" r="1.4"/><path class="l" d="M32 17.5l4 3-4 3M36 24.5l-4 3 4 3"/></svg> }
        @case ('hub') { <svg class="bico" viewBox="0 0 46 46" [attr.width]="w" [attr.height]="h" [style.--hc]="c"><rect x="6" y="16" width="34" height="15" rx="7.5"/>@for (i of [0,1,2,3]; track i) { <circle class="f" [attr.cx]="14 + i * 6" cy="23.5" r="2"/> }<path class="l" d="M17 11l2 3M23 9v4M29 11l-2 3"/></svg> }
        @case ('server') { <svg class="bico" viewBox="0 0 46 46" [attr.width]="w" [attr.height]="h" [style.--hc]="c"><rect x="13" y="5" width="20" height="36" rx="3"/>@for (i of [0,1,2]; track i) { <path class="l thin" [attr.d]="'M17 ' + (11 + i * 6) + 'h12'"/> }<circle class="f" cx="18" cy="34" r="1.6"/><circle class="f" cx="23" cy="34" r="1.6"/></svg> }
        @case ('cloud') { <svg class="bico" viewBox="0 0 46 46" [attr.width]="w" [attr.height]="h" [style.--hc]="c"><path d="M14 33h20a7 7 0 0 0 1-13.9A10 10 0 0 0 16 17a8 8 0 0 0-2 16z"/>@for (i of [0,1,2]; track i) { <circle class="f" [attr.cx]="18 + i * 5" cy="27" r="1.6"/> }</svg> }
      }
    </ng-template>
    @switch (page()) {
      @case ('configure') { <app-lab-configure [devId]="cfgId()" [emu]="emu()" (closed)="page.set('')" (images)="imgPick.set($event); page.set('images')" /> }
      @case ('hosts') { <app-lab-hosts [select]="hostPick()" [removeNow]="hostRm()" (closed)="page.set(''); hostPick.set(''); hostRm.set(false)" /> }
    }
    <div class="dock">
      <div class="grip" (pointerdown)="gripDown($event)" [title]="tr('Drag to make the pane taller or shorter')"></div>
      <div class="dtabs" (click)="dockPeek.set(true)">
        <a [class.on]="dock() === 'events'" (click)="dock.set('events')">{{ tr('Events') }}@if (problems()) { <span class="cnt">{{ problems() }}</span> }</a>
        @if (emu()) { <a [class.on]="dock() === 'inv'" (click)="dock.set('inv')">{{ tr('Inventory') }}</a> }
        @if (emu()) { <a [class.on]="dock() === 'changes'" (click)="dock.set('changes'); loadChanges()" [title]="tr('What Claude and the API changed in the lab, each with Revert')">{{ tr('Changes') }}@if (changes().length) { <span class="cnt n">{{ changes().length }}</span> }</a> }
        @if (emu()) { <a [class.on]="dock() === 'cpu'" (click)="dock.set('cpu')" [title]="tr('CPU requests, limits and use of every device, and how often a limit held one back')">CPU@if (cpuHeld()) { <span class="cnt run">{{ cpuHeld() }}</span> }</a> }
        @if (emu()) { <a [class.on]="dock() === 'cap'" (click)="dock.set('cap'); loadCaps()">{{ tr('Captures') }}@if (capsRunning()) { <span class="cnt rec">{{ capsRunning() }}</span> }</a> }
        @if (emu() && page() !== 'traffic') { <a [class.on]="dock() === 'traffic'" (click)="dock.set('traffic'); loadTraf()" [title]="tr('Test ports on switch ports and streams of frames between them, with pass or fail')">{{ tr('Traffic') }}@if (traf()?.running) { <span class="cnt run">▶</span> } @else if (traf()?.streams?.length) { <span class="cnt n">{{ traf()!.streams.length }}</span> }</a> }
        @if (emu()) { <a [class.on]="dock() === 'log'" (click)="dock.set('log'); loadLog()" [title]="tr('The emulator’s own log: everything the lab does, at the level you choose')">{{ tr('Log') }}</a> }
        @if (emu() && selDev(); as d) { <a [class.on]="dock() === 'console'" (click)="dock.set('console'); loadTail()">{{ tr('{0} console', d.hostname) }}</a><a [class.on]="dock() === 'clog'" (click)="dock.set('clog'); loadClog()" [title]="tr('Everything its console showed since it started, with its Events')">{{ tr('Console Log') }}</a> }
        <span class="sp"></span><span class="muted small hint2">{{ dock() === 'changes' ? tr('What Claude and the API changed, each with Revert') : dock() === 'cpu' ? tr('CPU requests, limits and use of every device') : dock() === 'traffic' ? tr('Test ports send and count frames on switch ports') : dock() === 'cap' ? tr('Both ways on the port, as the switch sends and gets it') : dock() === 'log' ? tr('The emulator’s own log') : dock() === 'clog' ? tr('Its console since it started, with its Events') : dock() === 'inv' ? tr('Every switch under its host: console, management, what it uses now') : dock() === 'events' ? tr('Everything Termwright does to a switch shows here') : (dockTab() ? tr('Live console - day-0 and checks wait while it is connected') : tr('The end of its console; click it to type')) }}</span>
        @if (dock() === 'events' && emu()) { <select class="evr" [ngModel]="evShowSel()" (ngModelChange)="setEvShow($event)" [title]="tr('Which Events to show (kept in Settings)')"><option value="today">{{ tr('Today') }}</option><option value="">{{ tr('Yesterday and today') }}</option><option value="days">{{ evDays() > 0 ? tr('Last {0} days', evDays()) : tr('Last N days…') }}</option><option value="all">{{ tr('All kept') }}</option></select> }
        @if (dock() === 'console' && dockTab(); as t) { <button type="button" class="sm" (click)="undock()" [title]="tr('Close the connection to its console')">{{ tr('Disconnect') }}</button> }
        @if (dock() === 'inv' && inventory().length > 1) { <button type="button" class="sm" (click)="flipAll()">{{ invClosed().size === inventory().length ? tr('Expand All') : tr('Collapse All') }}</button> }
        @else { <button type="button" class="sm" (click)="copyDock()" [title]="tr('Copy to the clipboard')">{{ tr('Copy') }}</button> }
        @if (dock() === 'events' && emu()) { <button type="button" class="sm" (click)="clearEvents()">{{ tr('Clear') }}</button> }
        @if (dock() === 'traffic') { <span class="seg2 tv"><a [class.on]="trafView() === 'streams'" (click)="trafView.set('streams')">{{ tr('Streams') }}</a><a [class.on]="trafView() === 'tests'" (click)="trafView.set('tests')">{{ tr('Tests') }}</a><a [class.on]="trafView() === 'stats'" (click)="trafView.set('stats')">{{ tr('Statistics') }}</a></span>@if (trafView() === 'tests') { <button type="button" class="sm" (click)="ttests()?.newTest()">＋ {{ tr('Test') }}</button><button type="button" class="sm" (click)="newTester(); trafView.set('streams')">＋ {{ tr('Test Port') }}</button> } }
        @if (dock() === 'traffic' && trafView() !== 'tests') { <button type="button" class="sm" (click)="newStream()" [disabled]="(traf()?.testers?.length ?? 0) < 1">＋ {{ tr('Stream') }}</button><button type="button" class="sm" (click)="newTester()">＋ {{ tr('Test Port') }}</button>
          @if (traf()?.running) { <button type="button" class="sm" (click)="trafStop()">■ {{ tr('Stop') }}</button> } @else { <button type="button" class="sm primary" (click)="trafStart([])" [disabled]="!traf()?.streams?.length">▶ {{ tr('Start All') }}</button> }
          <app-report-menu [small]="true" [up]="true" [disabled]="!traf()?.results?.length" (pick)="trafReport($event)" /> }
        @if (dock() === 'cap' && capCur(); as c) { <button type="button" class="sm" [class.act]="pktNewest()" (click)="setNewest(!pktNewest())" [title]="tr('The newest packets at the top (else at the bottom, followed while it captures)')">{{ pktNewest() ? '↑ ' + tr('Newest First') : '↓ ' + tr('Newest Last') }}</button>@if (pktChk().size) { <button type="button" class="sm" (click)="copyPkts()" [title]="tr('The ticked rows as text')">{{ tr('Copy Selected ({0})', pktChk().size) }}</button><button type="button" class="sm" (click)="savePkts(c)">{{ tr('Save Selected as .pcap…') }}</button> }@if (pktNo()) { <button type="button" class="sm" (click)="pktWin.set(pktNo())" [title]="tr('The packet in a window of its own (or double-click it)')">{{ tr('Open Packet') }} ↗</button> }@if (c.running) { <button type="button" class="sm capstop" (click)="stopCap(c.key)">◼ {{ tr('Stop') }}</button> }<button type="button" class="sm" (click)="wireshark(c.file)" [title]="tr('Opens in Wireshark on this computer, live while it captures')">{{ tr('Wireshark') }}</button><button type="button" class="sm" (click)="saveCap(c)">{{ tr('Save .pcap…') }}</button>@if (capChk().size) { <button type="button" class="sm danger" (click)="delCaps(checkedCaps())" [title]="tr('Deletes the ticked captures’ pcap files on the hosts')">{{ tr('Delete ({0})', capChk().size) }}</button> } @else if (!c.running) { <button type="button" class="sm danger" (click)="delCaps([c])" [title]="tr('Deletes its pcap file on the host')">{{ tr('Delete') }}</button> } }
        @if (dock() === 'log') { <select class="sm" [ngModel]="elog()?.level || 'info'" (ngModelChange)="setLogLevel($event)" [title]="tr('How much the log keeps: info by default; debug adds each command run on a host, verbose also what it printed')"><option value="error">{{ tr('Errors') }}</option><option value="warn">{{ tr('Warnings') }}</option><option value="info">{{ tr('Info') }}</option><option value="debug">{{ tr('Debug') }}</option><option value="verbose">{{ tr('Verbose') }}</option></select><button type="button" class="sm" (click)="loadLog()">↻ {{ tr('Refresh') }}</button><button type="button" class="sm" (click)="saveLog()">{{ tr('Save…') }}</button> }
        @if (dock() === 'clog' && selDev(); as d) { <button type="button" class="sm" (click)="loadClog()" [disabled]="clogBusy()">↻ {{ tr('Refresh') }}</button><button type="button" class="sm" (click)="saveConsoleLog(d)">{{ tr('Save…') }}</button> }
        <button type="button" class="sm" (click)="dockH.set(dockH() > 260 ? 190 : 420)" [title]="tr('Taller or shorter')">{{ dockH() > 260 ? '▾' : '▴' }}</button>
      </div>
      @if (dock() === 'changes') {
        <div class="inv chg">
          <p class="chn">{{ tr('Claude (the Termwright connector) and the API change the lab without asking, so automated tests never wait for a person. Each change is kept here with the lab as it was before: Revert brings the lab back to that point. Commands typed on a switch are undone by restoring the checkpoint it got before them. Real sessions are still asked, and sessions marked production are asked for every command.') }}
            <label class="ckt"><input type="checkbox" [ngModel]="st()?.autoCheckpoints !== false" (ngModelChange)="lab.setCheckpoints($event)" /> {{ tr('Checkpoint a switch before Claude or the API types on it (at most every 2 minutes; not while traffic runs)') }}</label></p>
          <app-tv-bar [tv]="chView" />
          <table>
            <tr><th tvh [tv]="chView" key="at" filter="none">{{ tr('Time') }}</th><th tvh [tv]="chView" key="who">{{ tr('By') }}</th><th tvh [tv]="chView" key="tool">{{ tr('Tool') }}</th><th tvh [tv]="chView" key="what" filter="text">{{ tr('What changed') }}</th><th tvh [tv]="chView" key="result" filter="text">{{ tr('Result') }}</th><th tvh [tv]="chView" key="state">{{ tr('Revert') }}</th></tr>
            @for (c of chView.rows(); track c.id) {
              <tr [class.rv]="!!c.reverted"><td class="mono">{{ hhmmss(c.at) }}</td><td>{{ c.who }}</td><td class="mono">{{ c.tool.replace('lab_', '') }}</td><td class="wht">{{ c.what }}@if (c.note) { <span class="muted small"> · {{ tr(c.note) }}</span> }</td>
                <td [class.r]="c.result !== 'ok' && !c.result.startsWith('Set') && c.result.toLowerCase().includes('fail')" class="small">{{ c.result }}</td>
                <td>@if (c.reverted) { <span class="muted small">↶ {{ tr('reverted {0}', hhmmss(c.reverted)) }}</span> } @else if (c.revertible) { <button type="button" class="sm" (click)="revert(c)">↶ {{ tr('Revert to before') }}</button> } @else { <span class="muted small">{{ tr('cannot be undone') }}</span> }</td></tr>
            } @empty { <tr><td colspan="6" class="muted">{{ tr('No changes yet: what Claude or the API changes in the lab shows here.') }}</td></tr> }
          </table>
        </div>
      } @else if (dock() === 'cpu') {
        <div class="inv cpur">
          <div class="cpus2">@for (h of cpuHosts(); track h.id) { <span class="pill"><b>{{ h.host }}</b> · {{ tr('requests {0} of {1}', mc(h.req), mc(h.cap)) }} · {{ tr('limits {0}', mc(h.lim)) }} · {{ tr('in use {0}', mc(h.use)) }}@if (h.cap && h.req > h.cap) { <span class="w"> · {{ tr('more asked for than the host has') }}</span> }</span> }</div>
          <app-tv-bar [tv]="cpuView" />
          <table>
            <tr><th tvh [tv]="cpuView" key="dev" filter="text">{{ tr('Device') }}</th><th tvh [tv]="cpuView" key="host">{{ tr('Host') }}</th><th tvh [tv]="cpuView" key="vcpu" filter="none">vCPU</th><th tvh [tv]="cpuView" key="req" filter="none">{{ tr('Request') }}</th><th tvh [tv]="cpuView" key="lim" filter="none">{{ tr('Limit') }}</th><th tvh [tv]="cpuView" key="now" filter="none">{{ tr('Now') }}</th><th tvh [tv]="cpuView" key="avg" filter="none">{{ tr('Average') }}</th><th tvh [tv]="cpuView" key="p95" filter="none">p95</th><th tvh [tv]="cpuView" key="peak" filter="none">{{ tr('Peak') }}</th><th tvh [tv]="cpuView" key="over" filter="none">{{ tr('Over request') }}</th><th tvh [tv]="cpuView" key="thr" filter="none">{{ tr('Throttled') }}</th><th tvh [tv]="cpuView" key="adv">{{ tr('Advice') }}</th></tr>
            @for (r of cpuView.rows(); track r.d.id) {
              <tr (click)="sel.set(r.d.id)" [class.on]="sel() === r.d.id"><td><b>{{ r.d.hostname }}</b></td><td>{{ r.host }}</td><td>{{ r.d.cpus }}</td><td class="mono">{{ reqM(r.d) ? mc(reqM(r.d)) : '-' }}</td><td class="mono">{{ limM(r.d) ? mc(limM(r.d)) : tr('none') }}</td>
                <td class="mono">{{ r.d.running ? mc(nowM(r.d)) : '-' }}</td><td class="mono">{{ r.d.cpuStats ? mc(r.d.cpuStats.avg) : '-' }}</td><td class="mono">{{ r.d.cpuStats ? mc(r.d.cpuStats.p95) : '-' }}</td><td class="mono">{{ r.d.cpuStats ? mc(r.d.cpuStats.peak) : '-' }}</td>
                <td>{{ r.d.cpuStats && reqM(r.d) ? r.d.cpuStats.over + ' % · ' + r.d.cpuStats.overN + '×' : '-' }}</td><td [class.w]="!!r.d.cpuStats?.thr">{{ r.d.cpuStats?.thr ? tr('{0} times · {1} s', r.d.cpuStats.thr, r.d.cpuStats.thrS) : '-' }}</td>
                <td>@if (cpuAdvice(r.d); as a) { <span class="w">{{ a.short }}</span> <a class="lnk" (click)="a.apply(); $event.stopPropagation()">{{ a.button }}</a> } @else { <span class="muted">{{ tr('fine') }}</span> }</td></tr>
            } @empty { <tr><td colspan="12" class="muted">{{ devs().length ? tr('No device matches') : tr('No devices yet') }}</td></tr> }
          </table>
        </div>
      } @else if (dock() === 'inv') {
        <div class="inv"><app-tv-bar [tv]="invView" /><table>
          <tr><th tvh [tv]="invView" key="switch" filter="text">{{ tr('Switch') }}</th><th tvh [tv]="invView" key="state">{{ tr('State') }}</th><th tvh [tv]="invView" key="console" filter="text">{{ tr('Console') }}</th><th tvh [tv]="invView" key="mgmt" filter="text">{{ tr('Management') }}</th><th tvh [tv]="invView" key="cpu" filter="none">CPU</th><th tvh [tv]="invView" key="mem" filter="none">{{ tr('Memory') }}</th></tr>
          @for (g of inventory(); track g.host) {
            <tbody>
            <tr class="h" (click)="flipHost(g.id)" [title]="invClosed().has(g.id) ? tr('Show its switches') : tr('Hide its switches')">
              <td colspan="4"><span class="chev">{{ invClosed().has(g.id) ? '▸' : '▾' }}</span><i class="hd" [style.background]="hcol(g.id)"></i><b>{{ g.host }}</b>
                @if (g.kvm) { <span class="pill">{{ g.kvm }}</span> }@if (g.addr) { <span class="muted">{{ g.addr }}</span> }<span class="muted"> · {{ g.mgmt }}</span>
                <span class="pill">{{ tr('{0} switches · {1} running', g.devs.length, g.running) }}</span></td>
              <td><span class="mtr"><i [style.width.%]="g.cpuPct"></i></span>{{ g.cpuText }}</td><td><span class="mtr"><i [style.width.%]="g.memPct"></i></span>{{ g.memText }}</td></tr>
            @if (!invClosed().has(g.id)) {
              @for (d of invDevs(g.id); track d.id) {
                <tr class="d" [class.on]="sel() === d.id" (click)="select(d)"><td><span class="guide" [style.border-color]="hcol(g.id)"></span>{{ d.hostname }}</td><td [class]="stateOf(d)">● {{ tr(d.stateText || (d.running ? 'running' : 'stopped')) }}</td>
                  <td class="mono" [title]="g.host + ':' + d.console">:{{ d.console }}</td><td class="mono">{{ d.ssh || '-' }}</td>
                  <td>@if (d.running) { <span class="mtr" [title]="(d.cpu ?? 0) > 100 ? tr('More than one vCPU’s worth: QEMU’s own threads count too') : ''"><i [style.width.%]="pct(d.cpu ?? 0, 100)" [class.hot]="(d.cpu ?? 0) > 100"></i></span>{{ (d.cpu ?? 0).toFixed(0) }} % }</td>
                  <td>@if (d.running) { <span class="mtr"><i [style.width.%]="pct(d.memUsed ?? 0, d.ram ?? 0)"></i></span>{{ d.memUsed ? gb(d.memUsed) + ' / ' : '' }}{{ gb(d.ram) }} }</td></tr>
              } @empty { <tr class="d"><td colspan="6" class="muted"><span class="guide" [style.border-color]="hcol(g.id)"></span>{{ g.devs.length ? tr('No switch here matches') : tr('No switches on this host') }}</td></tr> }
            }
            </tbody>
          }
        </table></div>
      } @else if (dock() === 'events') {
        <div class="ev">
          <app-tv-bar [tv]="evView" />
          <div class="evh"><span tvh [tv]="evView" key="time" filter="text">{{ tr('Time') }}</span><span tvh [tv]="evView" key="host">{{ tr('Host') }}</span><span tvh [tv]="evView" key="switch">{{ tr('Switch') }}</span><span tvh [tv]="evView" key="level">{{ tr('Level') }}</span><span tvh [tv]="evView" key="trigger">{{ tr('Trigger') }}</span><span tvh [tv]="evView" key="message" filter="text">{{ tr('Message') }}</span></div>
          @for (e of evView.rows(); track $index) { <div [class]="'lv-' + e.level"><span class="t">{{ time(e.at) }}</span><span class="eh" [title]="e.host || tr('this computer')">@if (e.host) { <i [style.background]="hcol(e.host)"></i>{{ hname(e.host) }} } @else { <span class="muted">{{ tr('this computer') }}</span> }</span><b (click)="selectId(e.vm)">{{ e.name }}</b><span class="lv">{{ lvName(e.level) }}</span><span class="by" [title]="byTitle(e.by)">{{ (e.by || 'system').toUpperCase() }}</span><span class="tx">{{ e.text }}</span></div> }
          @empty { <div><span class="t"></span><span></span><b></b><span></span><span></span><span class="muted">{{ emu() ? tr('Nothing yet - start a switch.') : tr('Simulated switches start at once; their state is on the canvas.') }}</span></div> }
        </div>
      } @else if (dock() === 'traffic' && trafView() === 'tests') {
        <app-traffic-tests [testers]="traf()?.testers ?? []" [devs]="devs()" />
      } @else if (dock() === 'traffic' && trafView() === 'stats') {
        <div class="dstats" style="height: 100%; overflow: auto; padding: 8px 10px"><ng-container [ngTemplateOutlet]="trafStats" /></div>
      } @else if (dock() === 'traffic') {
        <ng-container [ngTemplateOutlet]="trafBody" />
      } @else if (dock() === 'cap') {
        @if (pktWin() && capCur(); as c) { <app-packet-window [cap]="c.file" [start]="pktWin()" [title]="c.switch + ' ' + c.port" (closed)="pktWin.set(0)" /> }
        <div class="capw">
          <div class="capl">
            @if (stoppedCaps().length) { <label class="caph"><input type="checkbox" [checked]="capChk().size === stoppedCaps().length" [indeterminate]="capChk().size > 0 && capChk().size < stoppedCaps().length" (change)="chkAllCaps($any($event.target).checked)" />{{ tr('Select all') }}<span class="muted">{{ capChk().size ? tr('{0} of {1}', capChk().size, stoppedCaps().length) : stoppedCaps().length }}</span></label> }
            @for (c of caps(); track c.key + c.started) { <a class="ci" [class.on]="capCur()?.started === c.started" (click)="capSel.set(c.key); capStarted.set(c.started); loadPackets()">
              <b><input type="checkbox" class="cck" [checked]="capChk().has(c.file)" [disabled]="c.running" [title]="c.running ? tr('Stop it first to delete it') : tr('Tick to delete')" (click)="$event.stopPropagation()" (change)="chkCap(c.file, $any($event.target).checked)" />@if (c.running) { <i class="recd"></i> }{{ c.switch }} {{ c.port }}</b><span class="muted small">{{ c.peer ? '↔ ' + c.peer + ' · ' : '' }}{{ hname(c.host) }} · {{ gb2(c.size) }} · {{ time(c.started) }}</span></a> }
            @empty { <p class="muted small" style="padding: 8px 12px">{{ tr('No capture yet: right-click a cable → Capture Packets.') }}</p> }
          </div>
          <div class="capt">
            @if (capSum().length) { <div class="capsum">@for (x of capSum(); track x.k) { <span [class]="'cs ' + x.p.toLowerCase()" (click)="pktView.q.set(x.p)" [title]="tr('Show only these')"><b>{{ x.p }}</b> {{ x.src }} <i>{{ x.n }}</i></span> }</div> }
            <app-tv-bar class="pbar" [tv]="pktView" />
            <div class="ptab" #ptab (scroll)="pktScrolled(ptab)"><table><tr><th><input type="checkbox" [checked]="packetsShown().length > 0 && pktChk().size === packetsShown().length" (change)="chkAll($any($event.target).checked)" [attr.aria-label]="tr('Select all')" /></th><th>#</th><th>{{ tr('Time') }}</th><th>{{ tr('Source') }}</th><th>{{ tr('Destination') }}</th><th>{{ tr('Protocol') }}</th><th>{{ tr('Length') }}</th><th>{{ tr('Info') }}</th></tr>
              @for (p of packetsShown(); track p.no) { <tr [class]="'pp ' + p.proto.toLowerCase()" [class.sel]="pktNo() === p.no" (click)="pktClick(p.no, $event)" (dblclick)="pktWin.set(p.no)"><td (click)="$event.stopPropagation()"><input type="checkbox" [checked]="pktChk().has(p.no)" (change)="chk(p.no)" [attr.aria-label]="tr('Select packet {0}', p.no)" /></td><td>{{ p.no }}</td><td>{{ p.time.toFixed(3) }}</td><td class="mono">{{ p.src }}</td><td class="mono">{{ p.dst }}</td><td><b>{{ p.proto }}</b></td><td>{{ p.len }}</td><td>{{ p.info }}</td></tr> }
              @empty { <tr><td colspan="8" class="muted">{{ capCur() ? tr('No packets yet.') : tr('Choose a capture on the left.') }}</td></tr> }
            </table></div>
            @if (pktNo()) { <div class="pdet pdw"><a class="pdx" (click)="pktNo.set(0)" [title]="tr('Close the packet (Esc)')" [attr.aria-label]="tr('Close the packet')">✕</a><app-packet-view [pkt]="pkt()" /></div> }
          </div>
        </div>
      } @else if (dock() === 'log') {
        <div class="ev elg">
          <app-tv-bar [tv]="logView" />
          <div class="evh"><span tvh [tv]="logView" key="time" filter="text">{{ tr('Time') }}</span><span tvh [tv]="logView" key="level">{{ tr('Level') }}</span><span tvh [tv]="logView" key="host">{{ tr('Host') }}</span><span tvh [tv]="logView" key="switch">{{ tr('Switch') }}</span><span tvh [tv]="logView" key="message" filter="text">{{ tr('Message') }}</span></div>
          @for (e of logView.rows(); track $index) { <div [class]="'lv-' + e.lvl"><span class="t mono">{{ e.time }}</span><span class="lv">{{ e.level }}</span><span class="eh">{{ e.host }}</span><b>{{ e.sw }}</b><span class="tx">{{ e.text }}</span></div> }
          @empty { <div><span></span><span></span><span></span><span></span><span class="muted">{{ tr('Nothing in the log yet.') }}</span></div> }
          @if (elog()?.path) { <p class="muted small" style="margin: 6px 0 0">{{ elog()!.path }}</p> }
        </div>
      } @else if (dock() === 'clog') {
        <div class="tailw"><pre class="tail">{{ clogBusy() && !clog() ? tr('Reading the log…') : clog() || tr('No console output yet.') }}</pre></div>
      } @else if (dockTab(); as t) {
        <div class="dterm"><app-terminal-view [tab]="t" [visible]="visible() && dock() === 'console'" /></div>
      } @else {
        <div class="tailw" (click)="typeHere()" [title]="tr('Click to connect and type')"><pre class="tail">{{ tail() || tr('No console output yet.') }}</pre>
          @if (conTab(); as ct) { <div class="typ"><span class="muted small">{{ tr('Its console is open in a tab') }}</span> <button type="button" class="sm" (click)="tabs.activeId.set(ct.id); $event.stopPropagation()">{{ tr('Go to the Tab') }}</button></div> }
          @else if (selDev()?.running) { <button type="button" class="primary sm typ" (click)="typeHere(); $event.stopPropagation()">⌨ {{ tr('Type here') }}</button> }</div>
      }
    </div>
    <div class="sbar">
      @if (emu()) {
        @if (busyLine(); as b) { <a class="si job" (click)="dock.set('events')" [title]="tr('See the Events')"><i class="spin"></i>{{ b }}</a> }
        <span class="sp"></span>
        @if ((st()?.downloadQueue ?? []).length) { <a class="si" (click)="page.set('images')">↓ {{ tr('{0} images downloading or waiting', st()!.downloadQueue!.length) }}</a> }
        <span class="si">{{ tr('{0} images', (st()?.images ?? []).length) }}</span>
        @if (totals(); as t) { <span class="si">vCPU {{ t.v }} / {{ t.c }} · RAM {{ gb(t.r) }} / {{ gb(t.m) }}</span> }
        <label class="si fs" [title]="tr('On: Stop saves each running switch’s state into its disk, and Start resumes it in seconds (no boot, no day 0). A change to its persona, management, memory or image makes it boot again.') + (st()?.usage?.saved ? ' ' + tr('Saved states now: about {0} on the hosts’ disks.', gb(st()!.usage!.saved)) : '')"><input type="checkbox" [checked]="!!st()?.fast" (change)="lab.setFast($any($event.target).checked)" [disabled]="lab.busy()" />{{ tr('Fast start') }}@if (st()?.usage?.saved) { <span class="muted">· {{ gb(st()!.usage!.saved) }}</span> }</label>
      } @else {
        <span class="si top">{{ st()?.pack ? st()!.pack!.name + ' ' + st()!.pack!.version : tr('No device pack') }}</span>
        <span class="sp"></span><span class="si">{{ tr('{0} running', counts().on) }} · {{ tr('{0} stopped', counts().off) }}</span>
      }
    </div>
    @if (dupDlg(); as dd) {
      <div class="dabg" (click)="dupDlg.set(null)">
        <div class="dupdlg" (click)="$event.stopPropagation()" role="dialog" [attr.aria-label]="tr('Duplicate')" (keydown.enter)="dupGo()">
          <h3>{{ dd.ids.length === 1 ? tr('Duplicate {0}', nameOf(dd.ids[0])) : tr('Duplicate {0} switches', dd.ids.length) }}</h3>
          <label class="f"><span>{{ tr('How many') }}</span><input type="number" min="1" max="500" [(ngModel)]="dd.count" autofocus /></label>
          <div class="f"><span>{{ tr('Names') }}</span><code class="muted">{{ dupNames(dd) }}</code></div>
          @let dv = dupVer(dd.ids);
          <div class="dopts">
            <label class="dop" [class.on]="dd.mode === 'image'"><input type="radio" name="dupm" value="image" [(ngModel)]="dd.mode" /><span><b>{{ tr('A fresh switch from its image') }}</b><small>{{ dv.image }} · {{ tr('no configuration') }}</small></span></label>
            @if (dv.differs) { <label class="dop" [class.on]="dd.mode === ''"><input type="radio" name="dupm" value="" [(ngModel)]="dd.mode" /><span><b>{{ tr('A fresh switch with the software it runs now') }}</b><small>{{ dv.runs }} · {{ tr('no configuration') }} · {{ dv.hasImage ? tr('from the image of that version') : tr('its disk is copied and its configuration set back to factory default (one more restart)') }}</small></span></label> }
            <label class="dop" [class.on]="dd.mode === 'config'"><input type="radio" name="dupm" value="config" [(ngModel)]="dd.mode" /><span><b>{{ tr('Its software and configuration') }}</b><small>{{ dv.runs }} · {{ tr('with its configuration - its disk is copied (a running switch pauses a moment); what it saved is what the copies get') }}</small></span></label>
          </div>
          @if (dd.mode === 'config') { <div class="dwarn">⚠ {{ tr('The copies get its whole configuration: addresses on VLANs and loopbacks, router-ids, VRRP and MLAG peers, LAGs. Change them on each copy before you cable it into the same network, or they clash with the original.') }}@if (dd.cables) { <b> {{ tr('With "Cable each copy like the original" they are on the same network as soon as they start.') }}</b> }</div> }
          <label class="ck"><input type="checkbox" [(ngModel)]="dd.cables" /> {{ tr('Cable each copy like the original') }} <span class="muted">{{ tr('(to the same neighbours, next free ports)') }}</span></label>
          <label class="ck"><input type="checkbox" [(ngModel)]="dd.start" /> {{ tr('Start them') }}</label>
          @if (dd.ids.length > 1) { <div class="muted small">{{ tr('The cables between the chosen switches are copied too.') }}</div> }
          <div class="btns"><button type="button" (click)="dupDlg.set(null)">{{ tr('Cancel') }}</button><button type="button" class="primary" (click)="dupGo()" [disabled]="lab.busy() || !(dd.count >= 1 && dd.count <= 500)">{{ tr('Duplicate') }}</button></div>
        </div>
      </div>
    }
    @if (drawDev(); as d) {
      <div class="dabg" (click)="drawAs.set(null)">
        <div class="dadlg" (click)="$event.stopPropagation()" role="dialog" [attr.aria-label]="tr('Draw As')">
          <div class="dah"><div><b>{{ tr('Draw As') }}</b><div class="muted small">{{ tr('For every {0} in this topology, new ones too', kindOf(d)) }}</div></div><span class="sp"></span>
            <div class="seg2"><a [class.on]="drawBg() === 'dark'" (click)="drawBg.set('dark')">{{ tr('Dark') }}</a><a [class.on]="drawBg() === 'light'" (click)="drawBg.set('light')">{{ tr('Light') }}</a></div>
            <button type="button" class="sm" (click)="drawAs.set(null)" [attr.aria-label]="tr('Close')">✕</button></div>
          <div class="daprev" [class.light]="drawBg() === 'light'">
            <div class="dacap">{{ tr('What it is') }}</div>
            <div class="dagrid">@for (r of roles; track r.k) { <a [class.on]="roleOfDev(d) === r.k" (click)="setRole(d, r.k)"><app-dev-icon [role]="r.k" [look]="lookOf(d)" [size]="86" state="run" /><span>{{ tr(r.name) }}</span></a> }</div>
            <div class="dacap">{{ tr('Style') }}</div>
            <div class="dagrid">@for (st of looks; track st.k) { <a [class.on]="lookOf(d) === st.k" (click)="setLook(d, st.k)"><app-dev-icon [role]="roleOfDev(d)" [look]="st.k" [size]="86" state="run" /><span>{{ tr(st.name) }}</span></a> }</div>
          </div>
          <div class="daf"><span class="muted small">{{ tr('The style for all devices is in the menu at the bottom of the canvas.') }}</span><span class="sp"></span><button type="button" class="primary" (click)="drawAs.set(null)">{{ tr('Done') }}</button></div>
        </div>
      </div>
    }
  </div>
  <ng-template #noteT let-n>
    <div class="nt" [class.area]="n.kind === 'area'" [class.sel]="selNote() === n.id" [style.left.px]="noteAt(n).x" [style.top.px]="noteAt(n).y" [style.width.px]="noteAt(n).w" [style.height.px]="noteAt(n).h" [style.--nc]="noteColor(n)"
      (click)="$event.stopPropagation(); selNote.set(n.id)" (pointerdown)="$event.stopPropagation()">
      <div class="nh" (pointerdown)="noteGrab($event, n, 'move')" (dblclick)="editNote.set(n.id)">
        @if (n.kind === 'area') { @if (editNote() === n.id) { <input class="ni" [ngModel]="n.text" (ngModelChange)="noteDraft = $event" (keydown.enter)="saveNoteText(n)" (blur)="saveNoteText(n)" (pointerdown)="$event.stopPropagation()" [placeholder]="tr('Area name')" /> } @else { <b>{{ n.text || tr('Area') }}</b> } }
        <span class="sp"></span>
        @if (selNote() === n.id) { <span class="ncs">@for (c of [0,1,2,3,4,5,6,7]; track c) { <i [style.background]="'var(--s' + (c + 1) + ')'" [class.on]="(n.color ?? 0) === c" (pointerdown)="$event.stopPropagation()" (click)="setNoteColor(n, c)"></i> }</span><a (pointerdown)="$event.stopPropagation()" (click)="delNote(n)" [title]="tr('Delete')">✕</a> }
      </div>
      @if (n.kind === 'note') { @if (editNote() === n.id) { <textarea class="nx" [ngModel]="n.text" (ngModelChange)="noteDraft = $event" (blur)="saveNoteText(n)" (pointerdown)="$event.stopPropagation()" (keydown.escape)="editNote.set('')"></textarea> } @else { <div class="nb" (dblclick)="editNote.set(n.id); noteDraft = n.text">{{ n.text || tr('Double-click to write') }}</div> } }
      <i class="rz" (pointerdown)="noteGrab($event, n, 'size')"></i>
    </div>
  </ng-template>
  <ng-template #trafStats>
    <app-traffic-stats [traf]="traf()" [devs]="devs()" [hostUse]="hostUse()" [mainHost]="st()?.host ?? ''" [hname]="hnameFn" [hcol]="hcolFn" />
  </ng-template>
  <ng-template #trafBody>
        <div class="trw" [class.ed]="!!sEd() || !!tEd()">
          <div class="trt">
            @if (traf()?.note) { <p class="trn">⚠ {{ traf()!.note }}</p> }
            <app-tv-bar [tv]="stView" /><table><tr><th tvh [tv]="stView" key="stream" filter="text">{{ tr('Stream') }}</th><th tvh [tv]="stView" key="path" filter="text">{{ tr('From → To') }}</th><th tvh [tv]="stView" key="frame" filter="text">{{ tr('Frame') }}</th><th tvh [tv]="stView" key="rate" filter="none">{{ tr('Rate') }}</th><th tvh [tv]="stView" key="sent" filter="none">{{ tr('Sent') }}</th><th tvh [tv]="stView" key="recv" filter="none">{{ tr('Received') }}</th><th tvh [tv]="stView" key="loss" filter="none">{{ tr('Loss') }}</th><th tvh [tv]="stView" key="lat" filter="none">{{ tr('Latency') }}</th><th tvh [tv]="stView" key="order" filter="none">{{ tr('Order') }}</th><th>{{ tr('Now') }}</th><th tvh [tv]="stView" key="result">{{ tr('Result') }}</th><th></th></tr>
              @for (x of stView.rows(); track x.id) { @let r = resOf(x.id);
                <tr [class.on]="sEd()?.id === x.id" (click)="editStream(x)"><td><b>{{ x.name }}</b></td><td class="mono"><span class="nw">{{ tpName(x.from) }} → </span><span class="nw">{{ x.to ? tpName(x.to) : (x.dstIp || tr('all')) }}</span></td>
                  <td class="mono">@if (x.kind === 'session') { {{ x.session?.http ? 'HTTP' : 'TCP' }} {{ tr('sessions') }} · {{ tr('port {0}', x.session?.dport ?? 80) }} · {{ x.session?.count ?? 1000 }}@if (x.session?.expect) { · <span class="muted">{{ x.session?.expect === 'refused' ? tr('should be refused') : tr('should get no answer') }}</span> } } @else if (x.kind === 'pcap') { PCAP · <span [title]="x.pcap || ''">{{ fileName(x.pcap || '') }}</span> · {{ x.pcapFrames }} {{ tr('frames') }} } @else { {{ x.kind === 'custom' ? tr('CUSTOM') : x.kind.toUpperCase() }}@if (x.dstIp?.includes(':')) { v6 }@if (x.vlan) { · VLAN {{ x.vlan }} }@if (x.dscp) { · DSCP {{ x.dscp }} } · {{ x.sizeMode === 'imix' ? 'IMIX' : x.sizeMode ? x.size + '-' + x.sizeMax + ' B' : x.size + ' B' }}@if (x.mods?.length) { <span class="muted" [title]="modText(x)"> · ±{{ x.mods!.length }}</span> } }@if (x.bad) { · <span class="bad" [title]="tr('A fault in every frame: {0}', badName(x.bad))">{{ tr('fault') }}</span> }@if (x.fuzz) { · <span [title]="tr('Random bytes {0}-{1}', x.fuzz.from, x.fuzz.to || '')">{{ tr('fuzz') }}</span> }@if (x.udfs?.length) { · UDF }@if (x.expect === 'drop') { · <span [title]="tr('Passes when none arrives')">⊘</span> }</td><td class="mono">@if (x.kind === 'session') { {{ x.session?.rate ?? 100 }}/s · {{ x.session?.concurrent ?? 100 }} {{ tr('at once') }} · ≤ {{ x.seconds || 60 }} s } @else if (x.kind === 'pcap') { {{ x.pcapTiming ? tr('as captured') : x.pps + ' pps' }} · {{ x.count ? x.count + ' ' + tr('frames') : x.seconds && !x.pcapTiming ? x.seconds + ' s' : '×' + (x.loops || 1) }} } @else { {{ x.pps }} pps · {{ x.count ? x.count + ' ' + tr('frames') : (x.seconds || 10) + ' s' }} }</td>
                  <td class="mono" [title]="r?.sessions ? tr('Sessions tried') : ''">{{ r?.tx ?? '-' }}</td><td class="mono" [title]="r?.sessions ? tr('{0} connected · {1} refused · {2} timed out · {3} reset · {4} finished · {5} a second · at most {6} open at once', r!.sessions!.ok, r!.sessions!.refused, r!.sessions!.timeout, r!.sessions!.reset ?? 0, r!.sessions!.done, r!.sessions!.cps ?? 0, r!.sessions!.peak ?? 0) : ''">{{ r ? r.rx : '-' }}@if (r?.sessions?.refused) { <span class="muted"> ✕{{ r!.sessions!.refused }}</span> }@if (r?.other) { <span class="muted" [title]="tr('Arrived at a test port it was not for (flooded)')"> +{{ r!.other }}</span> }</td>
                  <td class="mono" [class.bad]="(r?.loss ?? 0) > x.maxLoss && !x.session?.expect">{{ r?.expected && !x.session?.expect ? r!.loss.toFixed(1) + ' %' : '-' }}</td><td class="mono" [title]="r && r.latAvg >= 0 ? tr('min {0} · avg {1} · p95 {2} · p99 {3} · max {4} ms · jitter {5} ms', (r.latMin ?? 0).toFixed(3), r.latAvg.toFixed(3), (r.p95 ?? r.latAvg).toFixed(3), (r.p99 ?? r.latMax).toFixed(3), r.latMax.toFixed(3), (r.jitter ?? 0).toFixed(3)) : ''">{{ r && r.latAvg >= 0 ? r.latAvg.toFixed(2) + ' ms' : '-' }}@if (r?.jitter) { <span class="muted"> ±{{ r!.jitter!.toFixed(2) }}</span> }</td>
                  <td class="mono" [class.bad]="!!r?.ooo || !!r?.dup" [title]="tr('Out of order · duplicates')">{{ r?.tx && x.kind !== 'session' ? (r!.ooo ?? 0) + ' · ' + (r!.dup ?? 0) : '-' }}</td>
                  <td class="spk">@if (spark(x.id); as sp) { <svg width="90" height="22" viewBox="0 0 90 22"><polyline [attr.points]="sp.tx" class="stx" /><polyline [attr.points]="sp.rx" class="srx" /></svg><span class="mono small">{{ r?.running ? (r!.rxRate | number: '1.0-0') + '/s' : '' }}</span> }</td>
                  <td>@if (r?.running) { <span class="pill ru">{{ tr('running') }}</span> } @else if (r?.result === 'pass') { <span class="pill ok">PASS</span> } @else if (r?.result === 'fail') { <span class="pill er" [title]="r!.why || ''">FAIL</span> <span class="muted small">{{ r!.why }}</span> }</td>
                  <td class="ra"><a (click)="$event.stopPropagation(); trafStart([x.id])" [title]="tr('Run only this one')">▶</a><a (click)="$event.stopPropagation(); delStream(x)" [title]="tr('Delete')">✕</a></td></tr>
              } @empty { <tr><td colspan="12" class="muted">{{ (traf()?.testers?.length ?? 0) ? tr('No stream yet: ＋ Stream.') : tr('No test port yet: ＋ Test Port, or right-click a switch → Add Test Port.') }}</td></tr> }
            </table>
            @if (sEd()?.id && resOf(sEd()!.id)?.tx) { <app-stream-detail [stream]="sEd()!" [res]="resOf(sEd()!.id)!" /> }
          </div>
          @if (sEd(); as e) {
            <div class="tre"><div class="treh"><b>{{ e.id ? e.name : tr('New stream') }}</b><span class="sp"></span>@if (e.id) { <button type="button" class="sm" (click)="saveStream(e, true)">▶ {{ tr('Save and Run') }}</button> }<button type="button" class="sm primary" (click)="saveStream(e)">{{ tr('Save') }}</button><a (click)="sEd.set(null)" [title]="tr('Close')">✕</a></div>
              <label><span>{{ tr('Name') }}</span><input [(ngModel)]="e.name" [placeholder]="tr('stream-1')" /></label>
              <label><span>{{ tr('From') }}</span><select [(ngModel)]="e.from">@for (t of traf()?.testers ?? []; track t.id) { <option [value]="t.id">{{ t.name }} · {{ tpWhere(t) }}</option> }</select></label>
              <label><span>{{ tr('To') }}</span><select [(ngModel)]="e.to"><option value="">{{ tr('every other test port, or an address') }}</option>@for (t of traf()?.testers ?? []; track t.id) { @if (t.id !== e.from) { <option [value]="t.id">{{ t.name }} · {{ tpWhere(t) }}</option> } }</select></label>
              @if (!e.to) { <label><span>{{ tr('To address') }}</span><input [(ngModel)]="e.dstIp" placeholder="10.10.0.254 · 239.1.1.1 · fd00::2" [title]="tr('An address, a multicast group (received by the test ports that joined it) or an IPv6 address')" /></label> }
              @else { <label><span>IPv6</span><input type="checkbox" class="cbx" [ngModel]="!!e.dstIp?.includes(':')" (ngModelChange)="e.dstIp = $event ? v6Of(e.to!) : ''" [title]="tr('Over IPv6, to the test port’s IPv6 address')" /></label> }
              <label><span>{{ tr('Type') }}</span><div class="seg">@for (k of kinds; track k) { <i [class.on]="e.kind === k" (click)="setKind(e, k)">{{ k === 'tcp' ? 'TCP SYN' : k === 'session' ? tr('TCP Session') : k === 'raw' ? 'Raw L2' : k === 'custom' ? tr('Custom') : k.toUpperCase() }}</i> }</div></label>
              @if (e.kind === 'pcap') {
                <label><span>{{ tr('Capture') }}</span><div class="two pc"><span class="mono pcn" [title]="e.pcap || ''">{{ e.pcap ? fileName(e.pcap) : tr('none chosen') }}</span><button type="button" class="sm" (click)="choosePcap(e)">{{ tr('Choose…') }}</button></div></label>
                @if (e.pcapFrames) { <p class="rhint">{{ tr('{0} frames over {1} s', e.pcapFrames, (e.pcapSecs ?? 0).toFixed(2)) }}</p> }
                <label><span>{{ tr('Timing') }}</span><div class="seg"><i [class.on]="!e.pcapTiming" (click)="e.pcapTiming = false">{{ tr('At the rate') }}</i><i [class.on]="!!e.pcapTiming" (click)="e.pcapTiming = true">{{ tr('As captured') }}</i></div></label>
                @if (!e.pcapTiming) {
                <label><span>{{ tr('Rate') }}</span><div class="two ru">@if (e.rateUnit) { <input type="number" min="0" step="any" [(ngModel)]="e.rate" /> } @else { <input type="number" min="1" max="100000" [(ngModel)]="e.pps" /> }<select class="unit" [ngModel]="e.rateUnit || ''" (ngModelChange)="setRateUnit(e, $event)"><option value="">pps</option><option value="mbps">Mbit/s</option><option value="pct">{{ tr('% of line') }}</option></select></div></label>
                @if (e.rateUnit) { <p class="rhint" [class.bad]="ppsOf(e) > 100000">{{ tr('≈ {0} pps at {1} B on a {2} Mbit/s line', (ppsOf(e) | number: '1.0-0') ?? '', (meanSize(e) | number: '1.0-0') ?? '', lineOf(e)) }}@if (ppsOf(e) > 100000) { · {{ tr('a test port sends at most 100,000') }} }</p> }
                @if (e.to) { <label><span>{{ tr('Round trip') }}</span><input type="checkbox" class="cbx" [(ngModel)]="e.rtt" [title]="tr('The test port it goes to sends each frame back: the latency is the round trip, measured on one clock - so also between test ports on two hosts')" /></label> }
                }
                <label><span>{{ tr('Loops') }}</span><input type="number" min="1" [(ngModel)]="e.loops" placeholder="1" [title]="tr('Times through the capture (For: seconds or frames instead)')" /></label>
                @if (e.to) { <label><span>{{ tr('MACs') }}</span><span class="cbl"><input type="checkbox" class="cbx" [(ngModel)]="e.rewriteMacs" /> {{ tr('from this test port to the one it goes to') }}</span></label> }
                <p class="muted small">{{ tr('The receiving test ports know its frames by their contents: counted on switched paths, not routed ones.') }}</p>
              } @else if (e.kind === 'session') {
                @let ss = sessOf(e);
                <label><span>{{ tr('Server port') }}</span><div class="two lg"><input type="number" min="1" max="65535" [(ngModel)]="ss.dport" placeholder="80" [title]="tr('The TCP port it connects to: on the test port it goes to (Termwright answers there), or on the address above')" /><label class="cbl"><input type="checkbox" class="cbx" [(ngModel)]="ss.http" /> {{ tr('HTTP GET') }}</label></div></label>
                <label><span>{{ tr('Sessions') }}</span><div class="sx"><input type="number" min="1" [(ngModel)]="ss.count" placeholder="1000" [title]="tr('How many connections in all')" /><i>{{ tr('in all') }}</i><input type="number" min="1" [(ngModel)]="ss.concurrent" placeholder="100" [title]="tr('Open at the same time, at most')" /><i>{{ tr('at once') }}</i></div></label>
                <label><span>{{ tr('Opened') }}</span><div class="sx"><input type="number" min="1" [(ngModel)]="ss.rate" placeholder="100" [title]="tr('New connections a second')" /><i>{{ tr('a second') }}</i></div></label>
                <label><span>{{ tr('Data') }}</span><div class="sx"><input type="number" min="0" [(ngModel)]="ss.req" placeholder="1000" [title]="tr('Bytes the client sends on each connection')" /><i>{{ tr('B sent') }}</i><input type="number" min="0" [(ngModel)]="ss.resp" placeholder="10000" [title]="tr('Bytes the server sends back (Termwright as the server; a real server sends what it sends)')" /><i>{{ tr('B back') }}</i></div></label>
                <label><span>{{ tr('Keep open') }}</span><div class="sx"><input type="number" min="0" [(ngModel)]="ss.hold" placeholder="0" [title]="tr('Seconds each stays open after its data (0: closed at once)')" /><i>{{ tr('s after the data') }}</i></div></label>
                <label><span>{{ tr('Its sessions') }}</span><select [(ngModel)]="ss.expect"><option value="">{{ tr('should connect') }}</option><option value="refused">{{ tr('should be refused (reset)') }}</option><option value="dropped">{{ tr('should get no answer (dropped)') }}</option></select></label>
                <p class="rhint">{{ tr('Real TCP: handshake, data both ways with retransmission, FIN to close - for ACLs, firewalls, NAT and session limits. Its results: connected, refused, timed out, setup time and connections a second.') }}</p>
              } @else {
                @if (e.kind === 'custom') {
                  <label><span>{{ tr('Frame') }}</span><textarea [(ngModel)]="e.hex" rows="4" style="width: 100%; font-family: var(--mono, monospace); font-size: 11.5px;" [placeholder]="tr('The frame in hex from the destination MAC on: Wireshark → Copy → …as a Hex Stream, or a hex dump')"></textarea></label>
                  <label><span>{{ tr('Lengths') }}</span><span class="cbl"><input type="checkbox" class="cbx" style="flex: none" [ngModel]="!e.noFix" (ngModelChange)="e.noFix = !$event" /> {{ tr('IP and UDP lengths and checksums worked out for each frame') }}</span></label>
                  <label><span>{{ tr('Counted') }}</span><span class="cbl"><input type="checkbox" class="cbx" style="flex: none" [ngModel]="!e.noSig" (ngModelChange)="e.noSig = !$event" /> {{ tr('the counting signature at its end') }}</span></label>
                  @if (e.to) { <label><span>{{ tr('MACs') }}</span><span class="cbl"><input type="checkbox" class="cbx" [(ngModel)]="e.rewriteMacs" /> {{ tr('from this test port to the one it goes to') }}</span></label> }
                  <label><span>{{ tr('Pad to') }}</span><input type="number" min="60" max="9000" [(ngModel)]="e.size" [title]="tr('Frame bytes with the FCS: zeros before the signature up to this size')" /></label>
                } @else {
                <label><span>VLAN</span><input type="number" min="0" max="4094" [(ngModel)]="e.vlan" [placeholder]="tr('untagged')" /></label>
                @if (e.kind !== 'arp') { <div class="mods hdrs"><span>{{ tr('Headers') }}</span><div>
                  <div class="hstack">@for (h of hdrStack(e); track $index) { <span class="hseg"><i class="hch" [class.sel]="!!h.k && hSel() === h.k" [class.fx]="!h.k" [class.tun]="h.tun" (click)="h.k && hSel.set(hSel() === h.k ? '' : h.k)" [title]="h.k ? tr('Click to change it') : tr('Set by the stream')">{{ h.label }}@if (h.k) { <b (click)="delHdr(e, h.k); $event.stopPropagation()" [title]="tr('Remove')">✕</b> }</i>@if (!$last) { <em>›</em> }</span> }
                    <span class="hadd"><a class="lnk small" (click)="hMenu.set(!hMenu()); $event.stopPropagation()">＋ {{ tr('Header') }} ▾</a>
                      @if (hMenu()) { <div class="hmenu" (click)="$event.stopPropagation()">@for (o of hdrKinds; track o.k) { <button type="button" [disabled]="!hdrOk(e, o.k)" (click)="addHdr(e, o.k); hMenu.set(false)"><b>{{ tr(o.name) }}</b><span>{{ tr(o.what) }}</span></button> }</div> }</span></div>
                  @if (hSel() === 'outer' && e.encap?.outer; as o) { <div class="hed"><label><span>TPID</span><select [(ngModel)]="o.tpid"><option [ngValue]="34984">0x88A8 (802.1ad)</option><option [ngValue]="33024">0x8100 (802.1Q)</option><option [ngValue]="37120">0x9100</option></select></label><label><span>{{ tr('Outer VLAN') }}</span><input type="number" min="1" max="4094" [(ngModel)]="o.vlan" /></label><label><span>{{ tr('Priority') }}</span><input type="number" min="0" max="7" [(ngModel)]="o.prio" placeholder="0" /></label></div> }
                  @for (m of e.encap?.mpls ?? []; track $index; let i = $index) { @if (hSel() === 'mpls' + i) { <div class="hed"><label><span>{{ tr('Label') }}</span><input type="number" min="16" max="1048575" [(ngModel)]="m.label" /></label><label><span>TC</span><input type="number" min="0" max="7" [(ngModel)]="m.tc" placeholder="0" /></label><label><span>TTL</span><input type="number" min="1" max="255" [(ngModel)]="m.ttl" placeholder="64" /></label><p class="rhint">{{ tr('The last label is the bottom of the stack (S bit set by Termwright)') }}</p></div> } }
                  @if (hSel() === 'gre' && e.encap?.gre; as g) { <div class="hed"><label><span>{{ tr('Tunnel from') }}</span><input [(ngModel)]="g.src" [placeholder]="tr('this test port\\'s address')" /></label><label><span>{{ tr('Tunnel to') }}</span><input [(ngModel)]="g.dst" placeholder="10.1.0.1" [title]="tr('The far end of the tunnel: the switch\\'s tunnel address')" /></label><label><span>{{ tr('Key') }}</span><input type="number" min="0" [(ngModel)]="g.key" [placeholder]="tr('none')" /></label></div> }
                  @if (hSel() === 'vxlan' && e.encap?.vxlan; as x) { <div class="hed"><label><span>VNI</span><input type="number" min="1" max="16777215" [(ngModel)]="x.vni" /></label><label><span>{{ tr('VTEP from') }}</span><input [(ngModel)]="x.src" [placeholder]="tr('this test port\\'s address')" /></label><label><span>{{ tr('VTEP to') }}</span><input [(ngModel)]="x.dst" placeholder="10.1.0.1" [title]="tr('The switch\\'s VTEP address: it takes the inner frame out of the tunnel')" /></label><label><span>{{ tr('UDP port') }}</span><input type="number" min="1" max="65535" [(ngModel)]="x.port" placeholder="4789" /></label><p class="rhint">{{ tr('Inside: the stream\\'s own Ethernet frame (its MACs, VLAN and IP); outside: the test port to the VTEP') }}</p></div> }
                  @for (x of e.encap?.v6ext ?? []; track $index; let i = $index) { @if (hSel() === 'v6' + i) { <div class="hed"><label><span>{{ tr('Type') }}</span><select [(ngModel)]="x.type"><option value="hbh">{{ tr('Hop-by-hop options (router alert)') }}</option><option value="dst">{{ tr('Destination options') }}</option><option value="rt">{{ tr('Routing (segment list)') }}</option><option value="frag">{{ tr('Fragment') }}</option></select></label>
                    @if (x.type === 'rt') { <label><span>{{ tr('Segments') }}</span><input [(ngModel)]="x.segs" placeholder="fd00::1, fd00::2" /></label> }
                    @if (x.type === 'frag') { <label><span>{{ tr('Offset') }}</span><div class="two"><input type="number" min="0" [(ngModel)]="x.offset" placeholder="0" /><label class="cbl"><input type="checkbox" class="cbx" [(ngModel)]="x.more" /> {{ tr('more fragments') }}</label></div></label> }</div> } }
                </div></div> }
                <label><span>{{ tr('Frame size') }}</span><div class="two"><select [(ngModel)]="e.sizeMode"><option value="">{{ tr('fixed') }}</option><option value="inc">{{ tr('stepping') }}</option><option value="random">{{ tr('random') }}</option><option value="imix">IMIX</option></select>@if (e.sizeMode !== 'imix') { <input type="number" min="60" max="9000" [(ngModel)]="e.size" /> }@if (e.sizeMode === 'inc' || e.sizeMode === 'random') { <input type="number" min="60" max="9000" [(ngModel)]="e.sizeMax" [placeholder]="tr('to')" /> }</div></label>
                <label><span>{{ tr('QoS') }}</span><div class="two"><input type="number" min="0" max="63" [(ngModel)]="e.dscp" placeholder="DSCP" [title]="tr('IP DSCP 0-63 (EF = 46)')" />@if (e.vlan) { <input type="number" min="0" max="7" [(ngModel)]="e.prio" placeholder="PCP" [title]="tr('802.1p priority 0-7')" /> }</div></label>
                }
                <label><span>{{ tr('Rate') }}</span><div class="two ru">@if (e.rateUnit) { <input type="number" min="0" step="any" [(ngModel)]="e.rate" /> } @else { <input type="number" min="1" max="100000" [(ngModel)]="e.pps" /> }<select class="unit" [ngModel]="e.rateUnit || ''" (ngModelChange)="setRateUnit(e, $event)"><option value="">pps</option><option value="mbps">Mbit/s</option><option value="pct">{{ tr('% of line') }}</option></select></div></label>
                @if (e.rateUnit) { <p class="rhint" [class.bad]="ppsOf(e) > 100000">{{ tr('≈ {0} pps at {1} B on a {2} Mbit/s line', (ppsOf(e) | number: '1.0-0') ?? '', (meanSize(e) | number: '1.0-0') ?? '', lineOf(e)) }}@if (ppsOf(e) > 100000) { · {{ tr('a test port sends at most 100,000') }} }</p> }
                @if (e.to) { <label><span>{{ tr('Round trip') }}</span><input type="checkbox" class="cbx" [(ngModel)]="e.rtt" [title]="tr('The test port it goes to sends each frame back: the latency is the round trip, measured on one clock - so also between test ports on two hosts')" /></label> }
                <label><span>{{ tr('Burst') }}</span><input type="number" min="0" [(ngModel)]="e.burst" [placeholder]="tr('frames back to back')" [title]="tr('Frames sent back to back; the rate stays the average')" /></label>
                @if (e.kind !== 'custom') { <div class="mods"><span>{{ tr('Changing fields') }}</span><div>
                  @for (m of e.mods ?? []; track $index; let i = $index) { <div class="mod"><select [(ngModel)]="m.field">@for (f of modFields; track f.k) { <option [value]="f.k">{{ tr(f.name) }}</option> }</select><select [(ngModel)]="m.mode"><option value="inc">{{ tr('stepping') }}</option><option value="random">{{ tr('random') }}</option></select><input type="number" min="1" [(ngModel)]="m.count" [title]="tr('How many values')" /><a (click)="e.mods!.splice(i, 1)">✕</a></div> }
                  <a class="lnk small" (click)="e.mods = [...(e.mods ?? []), { field: 'srcIp', mode: 'inc', count: 10, step: 1 }]">＋ {{ tr('A field that changes per frame') }}</a></div></div> }
                <div class="tsec">{{ tr('Faults, fuzzing and user-defined fields') }}</div>
                <label><span>{{ tr('Fault') }}</span><select [(ngModel)]="e.bad"><option value="">{{ tr('none: well-formed frames') }}</option>@for (b of badFrames; track b.k) { @if (!b.tcp || e.kind === 'tcp' || e.kind === 'custom') { <option [value]="b.k">{{ tr(b.name) }}</option> } }</select></label>
                <label><span>{{ tr('Fuzz') }}</span><div class="two"><input type="number" min="0" [ngModel]="e.fuzz?.from ?? null" (ngModelChange)="setFuzz(e, 'from', $event)" [placeholder]="tr('from byte')" [title]="tr('Random bytes from this offset (0 is the first byte of the destination MAC; the IP header starts at 14)')" /><input type="number" min="0" [ngModel]="e.fuzz?.to ?? null" (ngModelChange)="setFuzz(e, 'to', $event)" [placeholder]="tr('to byte')" [title]="tr('Up to this offset (empty: up to the counting signature)')" /><input type="number" min="1" [ngModel]="e.fuzz?.seed ?? null" (ngModelChange)="setFuzz(e, 'seed', $event)" [placeholder]="tr('seed')" [title]="tr('The same seed sends the same bytes again')" /></div></label>
                <div class="mods"><span>{{ tr('User-defined fields') }}</span><div>
                  @for (u of e.udfs ?? []; track $index; let i = $index) { <div class="mod"><input type="number" min="0" [(ngModel)]="u.offset" [title]="tr('Offset: 0 is the first byte of the destination MAC')" style="width: 64px" /><select [(ngModel)]="u.width" style="width: 64px"><option [ngValue]="1">1 B</option><option [ngValue]="2">2 B</option><option [ngValue]="3">3 B</option><option [ngValue]="4">4 B</option></select><select [(ngModel)]="u.mode"><option value="inc">{{ tr('up') }}</option><option value="dec">{{ tr('down') }}</option><option value="random">{{ tr('random') }}</option></select><input type="number" [(ngModel)]="u.start" [placeholder]="tr('start')" style="width: 72px" /><input type="number" min="1" [(ngModel)]="u.count" [placeholder]="tr('values')" style="width: 72px" /><a class="x" (click)="e.udfs = (e.udfs ?? []).filter((_, k) => k !== i)" [title]="tr('Remove')">✕</a></div> }
                  <a class="lnk small" (click)="e.udfs = [...(e.udfs ?? []), { offset: 18, width: 2, mode: 'inc', start: 0, count: 256, step: 1 }]" [title]="tr('Bytes at an offset that change from frame to frame, as hardware testers have them')">＋ {{ tr('A user-defined field') }}</a></div></div>
              }
              @if (e.kind === 'session') { <label><span>{{ tr('For') }}</span><div class="sx"><i>{{ tr('at most') }}</i><input type="number" min="0" [(ngModel)]="e.seconds" /><i>s</i></div></label> } @else { <label><span>{{ tr('For') }}</span><div class="two"><input type="number" min="0" [(ngModel)]="e.seconds" [placeholder]="tr('seconds')" /><input type="number" min="0" [(ngModel)]="e.count" [placeholder]="tr('or frames')" /></div></label> }
              @if (e.kind !== 'session') { <label><span>{{ tr('Its frames') }}</span><select [(ngModel)]="e.expect"><option value="">{{ tr('should arrive') }}</option><option value="drop">{{ tr('should be dropped (pass when none arrives)') }}</option><option value="any">{{ tr('either: only counted') }}</option></select></label> }
              @if (!e.expect && e.kind !== 'session') { <label><span>{{ tr('Pass when') }}</span><div class="two"><input type="number" min="0" max="100" step="0.1" [(ngModel)]="e.maxLoss" [title]="tr('Loss at most, %')" /><input type="number" min="0" step="0.1" [(ngModel)]="e.maxLatency" [placeholder]="tr('latency ms')" [title]="tr('Average latency at most, ms (0: not checked)')" /><input type="number" min="0" step="0.1" [(ngModel)]="e.maxJitter" [placeholder]="tr('jitter ms')" [title]="tr('Jitter at most, ms (0: not checked)')" /></div></label> }
              @if (e.kind === 'session' && !sessOf(e).expect) { <label><span>{{ tr('Pass when') }}</span><div class="sx"><i>{{ tr('failed ≤') }}</i><input type="number" min="0" max="100" step="0.1" [(ngModel)]="e.maxLoss" [title]="tr('Sessions that failed at most, %')" /><i>%</i><i>{{ tr('setup ≤') }}</i><input type="number" min="0" step="0.1" [(ngModel)]="e.maxLatency" placeholder="-" [title]="tr('Setup time (SYN to SYN-ACK) at most, ms (empty: not checked)')" /><i>ms</i></div></label> }
            </div>
          } @else if (tEd(); as t) {
            <div class="tre"><div class="treh"><b>{{ t.id ? t.name : tr('New test port') }}</b><span class="sp"></span>
                @if (t.id) { <button type="button" class="sm primary" (click)="saveTester(t)">{{ tr('Save') }}</button> } @else { <button type="button" class="sm primary" (click)="addTester(t)" [disabled]="t.on === 'nic' ? !t.nic : !t.port">{{ tr('Add') }}</button> }<a (click)="tEd.set(null)" [title]="tr('Close')">✕</a></div>
              @if (t.id) {
                <label><span>{{ tr('Name') }}</span><input [(ngModel)]="t.name" /></label>
                <label><span>{{ tr('On') }}</span><span class="mono">{{ t.where }}</span></label>
                @if (t.ext) { <label><span>{{ tr('Cabled to') }}</span><input [(ngModel)]="t.cabled" [placeholder]="tr('core-1 port 1/1')" [title]="tr('The real device and port it is cabled to: shown on the cards and in the report\\'s topology')" /></label> }
              } @else {
                <label><span>{{ tr('Where') }}</span><div class="seg"><i [class.on]="t.on !== 'nic'" (click)="tpOn('switch')">{{ tr('Switch port') }}</i><i [class.on]="t.on === 'nic'" (click)="tpOn('nic')" [title]="tr('A spare network card of a KVM host, cabled to a real switch: the generator sends and counts there')">{{ tr('Host network card') }}</i></div></label>
                @if (t.on === 'nic') {
                  <label><span>{{ tr('Host') }}</span><select [ngModel]="t.host" (ngModelChange)="tpHost($event)">@for (h of nicHosts(); track h) { <option [value]="h">{{ hname(h) }}</option> }</select></label>
                  <label><span>{{ tr('Card') }}</span><select [(ngModel)]="t.nic">@for (n of t.nics ?? []; track n.name) { <option [value]="n.name" [disabled]="!!n.used">{{ n.name }} · {{ n.speed ? (n.speed >= 1000 ? n.speed / 1000 + ' Gbit/s' : n.speed + ' Mbit/s') : '-' }} · {{ n.up ? tr('link up') : tr('no link') }}@if (n.used) { · {{ tr(n.used) }} }</option> } @empty { <option value="">{{ tr('no network card found') }}</option> }</select></label>
                  <label><span>{{ tr('Cabled to') }}</span><input [(ngModel)]="t.cabled" [placeholder]="tr('core-1 port 1/1')" [title]="tr('The real device and port it is cabled to: shown on the cards and in the report\\'s topology')" /></label>
                  <p class="rhint">{{ tr('The card is used whole: a spare one with no address, not in a bridge. The generator needs root on the host, or passwordless sudo. Rates are the host\\'s: the fast engine sends a few hundred thousand frames a second there.') }}</p>
                } @else {
                  <label><span>{{ tr('Switch') }}</span><select [ngModel]="t.vm" (ngModelChange)="tpSwitch($event)">@for (d of devs(); track d.id) { <option [value]="d.id">{{ d.hostname }}</option> }</select></label>
                  <label><span>{{ tr('Port') }}</span><select [(ngModel)]="t.port">@for (p of t.free; track p) { <option [value]="p">{{ p }}</option> } @empty { <option value="">{{ tr('no free port') }}</option> }</select></label>
                }
              }
              <label><span>{{ tr('Address') }}</span><input [(ngModel)]="t.ip" [placeholder]="tr('10.10.0.1/24, or dhcp')" [title]="tr('It answers ARP and ping there; streams use it as their source. dhcp: it takes one from a DHCP server')" /></label>
              <label><span>{{ tr('Gateway') }}</span><input [(ngModel)]="t.gw" [placeholder]="tr('for streams to another network')" /></label>
              <label><span>VLAN</span><input type="number" min="0" max="4094" [(ngModel)]="t.vlan" [placeholder]="tr('untagged')" [title]="tr('Its frames carry this VLAN tag (0: untagged)')" /></label>
              <label><span>IPv6</span><input [(ngModel)]="t.ip6" [placeholder]="tr('fd00::1/64, or slaac')" [title]="tr('It answers neighbour solicitations and ping there; IPv6 streams use it. slaac: it takes one from router advertisements')" /></label>
              <label><span>{{ tr('Line rate') }}</span><input type="number" min="0" [(ngModel)]="t.speed" placeholder="1000" [title]="tr('Mbit/s: streams with a rate in % of line rate use it')" /></label>
              <label><span>LAG</span><div class="two lg"><input [(ngModel)]="t.lag" [placeholder]="tr('none')" [title]="tr('Test ports with the same LAG name speak LACP and form one link aggregation with the switch; a stream to one of them is received on any')" /><label class="cbl"><input type="checkbox" class="cbx" [(ngModel)]="t.lacpFast" [title]="tr('LACP every second (else every 30 s)')" /> {{ tr('fast') }}</label></div></label>
              @if (t.id && (t.lacpUp || t.neighbor)) { <p class="rhint" [class.ok]="t.lacpUp?.startsWith('up')">@if (t.lacpUp) { LACP: {{ t.lacpUp }} }@if (t.lacpUp && t.neighbor) { · }@if (t.neighbor) { LLDP: {{ t.neighbor }} }</p> }
              <label><span>LLDP</span><input type="checkbox" class="cbx" [(ngModel)]="t.lldp" [title]="tr('Announce it by LLDP, so the switch sees Termwright and its name on the port')" /></label>
              <label><span>{{ tr('Multicast') }}</span><input [(ngModel)]="t.groups" placeholder="239.1.1.1, ff0e::1" [title]="tr('Groups it joins (IGMP / MLD reports), to receive multicast streams')" /></label>
              <div class="tsec">{{ tr('Clients behind it') }}</div>
              <label><span>{{ tr('Clients') }}</span><div class="two ru"><input type="number" min="0" max="4000" [(ngModel)]="t.cn" [placeholder]="tr('none')" [title]="tr('Hosts behind this test port, each with its own MAC (up to 4,000)')" /><span class="sfx"><input type="number" min="1" max="1000" [(ngModel)]="t.cRate" placeholder="50" [title]="tr('How many start a second')" /><i>/s</i></span></div></label>
              @if (t.cn) {
                <label><span>802.1X</span><select [(ngModel)]="t.xMethod" [title]="tr('Each logs in by 802.1X first, and sends nothing else before it is in')"><option value="">{{ tr('off') }}</option><option value="md5">EAP-MD5</option><option value="peap">PEAP-MSCHAPv2</option></select></label>
                @if (t.xMethod) {
                  <label><span>{{ tr('User') }}</span><input [(ngModel)]="t.xUser" placeholder="user{n}" [title]="tr('{n}: the client\\'s number (1, 2 …), {mac}: its MAC')" /></label>
                  <label><span>{{ tr('Password') }}</span><input type="password" autocomplete="off" [(ngModel)]="t.xPass" placeholder="password" /></label>
                }
                <label><span>DHCP</span><input type="checkbox" class="cbx" [(ngModel)]="t.cDhcp" [title]="tr('Each takes an address by DHCP (after 802.1X)')" /></label>
                <label><span>DHCPv6</span><input type="checkbox" class="cbx" [(ngModel)]="t.c6" [title]="tr('Each takes an IPv6 address by DHCPv6 (solicit, advertise, request, reply) after 802.1X')" /></label>
                <label><span>{{ tr('Groups') }}</span><input [(ngModel)]="t.cGroups" placeholder="239.1.1.1" [title]="tr('Multicast groups each client joins (IGMP / MLD), again on every query')" /></label>
                @if (t.id && t.clientState; as cs) { <p class="rhint" [class.ok]="cs.failed === 0 && (t.xMethod ? cs.auth : cs.bound) === cs.n">{{ t.xMethod ? tr('{0} of {1} in', cs.auth, cs.n) + ' · ' : '' }}{{ tr('{0} with an address', cs.bound) }}@if (cs.failed) { · {{ tr('{0} refused', cs.failed) }} } · <a (click)="cliOpen.set({ name: t.name ?? '', st: cs })">{{ tr('Clients…') }}</a></p> }
              }
              <div class="tsec">{{ tr('Spanning tree') }}</div>
              <label><span>STP</span><div class="two"><select [(ngModel)]="t.stpMode" [title]="tr('It sends BPDUs every 2 s as a bridge')"><option value="">{{ tr('off') }}</option><option value="stp">STP</option><option value="rstp">RSTP</option></select><select [(ngModel)]="t.stpPrio" [disabled]="!t.stpMode" [title]="tr('Bridge priority: lower than the switch\\'s makes this test port the root')">@for (p of stpPrios; track p) { <option [ngValue]="p">{{ p }}</option> }</select></div></label>
              @if (t.id && t.stpMode) { <p class="rhint" [class.ok]="t.stpState?.rootIsUs">@if (t.stpState?.root) { {{ tr('Switch: root {0}', t.stpState!.root!) }}{{ t.stpState?.rootIsUs ? ' (' + tr('this test port') + ')' : '' }}@if (t.stpState?.role) { · {{ tr('its port: {0}', tr(t.stpState!.role!)) }} } · {{ tr('cost {0}', t.stpState?.cost ?? 0) }} } @else { {{ tr('No BPDU from the switch yet') }} } · <a (click)="topoChange(t)" [title]="tr('Its next BPDUs carry a topology change')">{{ tr('Topology change') }}</a></p> }
              <div class="tsec">{{ tr('Gateway redundancy (VRRP)') }}</div>
              <label><span>VRRP</span><div class="two"><select [(ngModel)]="t.vVer" [title]="tr('It speaks VRRP with the switch as a second router for the same virtual address')"><option [ngValue]="0">{{ tr('off') }}</option><option [ngValue]="2">VRRPv2</option><option [ngValue]="3">VRRPv3</option></select><input type="number" min="1" max="255" [(ngModel)]="t.vId" [disabled]="!t.vVer" placeholder="VRID 1" [title]="tr('The virtual router ID, the same as on the switch')" /></div></label>
              @if (t.vVer) {
                <label><span>{{ tr('Virtual IP') }}</span><input [(ngModel)]="t.vIp" placeholder="10.10.0.254" [title]="tr('The address the two routers share: the master answers for it')" /></label>
                <label><span>{{ tr('Priority') }}</span><div class="two"><input type="number" min="1" max="254" [(ngModel)]="t.vPrio" placeholder="100" [title]="tr('1-254: the higher one is master (the switch\\'s default is 100)')" /><input type="number" min="10" [(ngModel)]="t.vInt" placeholder="1000 ms" [title]="tr('Advertisement interval, ms')" /></div></label>
                <label><span>{{ tr('Preempt') }}</span><input type="checkbox" class="cbx" [(ngModel)]="t.vPre" [title]="tr('Take over as master when its priority is higher')" /></label>
                @if (t.id && t.vrrpState; as v) { <p class="rhint" [class.ok]="!!v.master">@if (v.us) { {{ tr('Master: this test port') }} } @else if (v.master) { {{ tr('Master: {0} (priority {1})', v.master, v.prio ?? '') }} } @else { {{ tr('No master heard yet') }} }@if (v.changes) { · {{ v.changes === 1 ? tr('1 change') : tr('{0} changes', v.changes) }} }@if (v.takeover) { · {{ tr('the switch took over in {0} ms', v.takeover) }} } · <a (click)="vrrpAct(t, 'take')">{{ tr('Take Over') }}</a> · <a (click)="vrrpAct(t, 'silent')">{{ v.state === 'silent' ? tr('Speak Again') : tr('Go Silent') }}</a></p> }
              }
              <div class="tsec">{{ tr('Failure detection (BFD)') }}</div>
              <label><span>BFD</span><div class="two"><select [(ngModel)]="t.bOn" [title]="tr('A single-hop BFD session with the switch (UDP 3784)')"><option [ngValue]="false">{{ tr('off') }}</option><option [ngValue]="true">{{ tr('single hop') }}</option></select><input [(ngModel)]="t.bPeer" [disabled]="!t.bOn" [placeholder]="tr('the switch\\'s address')" [title]="tr('The switch\\'s address on this link: the session is with it')" /></div></label>
              @if (t.bOn) {
                <label><span>{{ tr('Interval') }}</span><div class="two"><input type="number" min="10" [(ngModel)]="t.bTx" placeholder="300 ms" [title]="tr('Desired transmit and required receive interval, ms')" /><input type="number" min="1" max="255" [(ngModel)]="t.bMult" placeholder="× 3" [title]="tr('Detect multiplier: missed packets before the session goes down')" /></div></label>
                @if (t.id && t.bfdState; as b) { <p class="rhint" [class.ok]="b.state === 'up'" [class.bad]="b.state === 'down'">{{ tr('Session: {0}', b.state) }}@if (b.detect) { · {{ tr('detect time {0} ms', b.detect) }} }@if (b.flaps) { · {{ b.flaps === 1 ? tr('1 flap') : tr('{0} flaps', b.flaps) }} }@if (b.measured) { · {{ tr('the switch noticed in {0} ms', b.measured) }} } · @if (b.quiet) { {{ tr('silent…') }} } @else { <a (click)="bfdAct(t)">{{ tr('Go Silent for 5 s') }}</a> }</p> }
              }
              <p class="muted small">{{ tr('A sender and counter on a KVM host (no VM): about 100,000 frames a second with the built-in engine, several hundred thousand with the fast one (Engines…) - for forwarding, VLANs, LAGs, ACLs and failover; TRex servers for line rate.') }}</p>
            </div>
          }
        </div>
  </ng-template>`,
  styles: [`
    .lhelp { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; margin-left: -4px; border: 0; border-radius: 50%; background: transparent; color: var(--muted); cursor: pointer; }
    .lhelp:hover { background: var(--hover); color: var(--accent); }
    :host { display: block; height: 100%; --cloudc: #a9b7c8; }
    :host-context(.light) { --cloudc: #7d8da3; }
    .ws { height: 100%; display: grid; background: var(--bg); color: var(--text); font-size: 13px; }
    .tb { position: relative; display: flex; flex-wrap: nowrap; min-width: 0; align-items: center; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--line); background: var(--surface); white-space: nowrap;
      button { height: 30px; white-space: nowrap; } button.on { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); } }
      .lname { margin-right: 4px; font-size: 14px; } .sep { width: 1px; height: 22px; background: var(--line); margin: 0 4px; flex: none; } .sp { flex: 1; }
    .tb { container-type: inline-size; } .tb > button { flex: none; } .tb > .topo { flex: none; max-width: 240px; } .tb > .topo b { overflow: hidden; text-overflow: ellipsis; } .mgb .hd { flex: none; } .lname { flex: none; }
    @container (max-width: 1250px) { .tb .tl { display: none; } }
    @container (max-width: 1050px) { .lname, .mgl { display: none; } .health .htx { display: none; } }
    .htx > span + span { margin-left: 4px; }
    @container (max-width: 820px) { .ptabs a { padding: 0 7px; min-width: 0; } .ptabs small { display: none; } .ptabs a span { display: none; } }
    .vbar { position: absolute; top: 10px; right: 312px; z-index: 6; display: flex; align-items: center; gap: 4px; padding: 4px; border-radius: 10px; background: var(--surface); border: 1px solid var(--border, var(--line)); box-shadow: 0 6px 18px rgba(0,0,0,.25); max-width: calc(100% - 560px); overflow-x: auto;
      button { white-space: nowrap; flex: none; } button.on { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); } select { height: 26px; font-size: 12px; flex: none; } > span { white-space: nowrap; } }
    .hleg { position: absolute; top: calc(var(--ctbh) + 12px); left: 242px; z-index: 6; display: flex; flex-direction: column; gap: 4px; max-height: 50%; overflow: auto;
      a { display: flex; align-items: center; gap: 7px; padding: 5px 9px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface); cursor: pointer; font-size: 12px; white-space: nowrap; }
      a.on { border-color: var(--accent); } a.off { opacity: .5; } a.hlh { border: 0; background: none; padding: 2px 4px; color: var(--muted); font-size: 11.5px; } i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; } }
    .mini { position: absolute; right: 312px; bottom: 14px; z-index: 6; padding: 6px; border-radius: 10px; background: var(--surface); border: 1px solid var(--border, var(--line)); box-shadow: 0 6px 18px rgba(0,0,0,.25); cursor: pointer; line-height: 0;
      svg { background: var(--bg); border-radius: 6px; } .vp { fill: color-mix(in srgb, var(--accent) 12%, transparent); stroke: var(--accent); stroke-width: 1.2; } }
    .hsw { position: relative; } .hchip { display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 9px; border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border, var(--line))); background: color-mix(in srgb, var(--accent) 8%, transparent); border-radius: 7px; }
    .star { color: #e3b341; } .mm { display: inline-flex; gap: 2px; align-items: flex-end; height: 16px; } .mm i, .vb { position: relative; display: inline-block; background: color-mix(in srgb, var(--text) 12%, transparent); border-radius: 2px; overflow: hidden; } .mm i { width: 4px; height: 16px; }
    .mm b, .vb b { position: absolute; left: 0; right: 0; bottom: 0; display: block; } .lv-g { background: #3fb950; } .lv-y { background: #d29922; } .lv-r { background: #f85149; } .lv-u { background: transparent; }
    .hot { width: 7px; height: 7px; border-radius: 50%; background: #f85149; display: inline-block; }
    .hsp { position: absolute; right: 0; top: 36px; z-index: 40; width: max-content; min-width: min(560px, calc(100vw - 40px)); max-width: calc(100vw - 40px); background: var(--surface); border: 1px solid var(--border, var(--line)); border-radius: 10px; box-shadow: 0 18px 40px rgba(0,0,0,.4); }
    .hsph { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-bottom: 1px solid var(--border, var(--line)); } .hsq { width: 170px; }
    .hstw { max-height: min(460px, 60vh); overflow: auto; } .hst { border-collapse: collapse; width: 100%; font-size: 12px; } .hst th { position: sticky; top: 0; background: var(--surface); font-size: 10.5px; color: var(--muted); font-weight: 600; text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border, var(--line)); cursor: pointer; white-space: nowrap; } .hst th.s { color: var(--text); }
    .hst td { padding: 0 8px; height: 27px; border-bottom: 1px solid color-mix(in srgb, var(--text) 6%, transparent); white-space: nowrap; } .hst tr:not(:first-child) { cursor: pointer; } .hst tr:not(:first-child):hover td { background: color-mix(in srgb, var(--text) 4%, transparent); } .hst tr.tg td { background: color-mix(in srgb, var(--accent) 10%, transparent); }
    .hm { display: inline-flex; align-items: center; gap: 6px; } .num { font-variant-numeric: tabular-nums; } .hm .num { min-width: 32px; text-align: right; } .hb { width: 46px; height: 5px; border-radius: 3px; background: color-mix(in srgb, var(--text) 12%, transparent); overflow: hidden; display: inline-block; } .hb i { display: block; height: 100%; }
    .hn .ha { margin-left: 6px; } .hd { width: 8px; height: 8px; border-radius: 50%; display: inline-block; } .hx a { padding: 0 5px; color: var(--muted); } .hx a:hover { color: var(--text); } .hx a.dis { opacity: .35; cursor: not-allowed; }
    .hspf { display: flex; align-items: center; gap: 12px; padding: 7px 12px; font-size: 11.5px; color: var(--muted); } .hspf .lg i { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin: 0 3px 0 8px; }
    .addto { display: flex; align-items: center; gap: 6px; margin: 6px 0 4px; font-size: 12px; } .addto select { flex: 1; min-width: 0; }
    .hsh { display: flex; align-items: center; gap: 6px; } .hsh a { font-weight: 500; text-transform: none; letter-spacing: 0; color: var(--accent); cursor: pointer; }
    .hsb { margin-bottom: 12px; } .hsr { display: grid; grid-template-columns: 10px minmax(0, 1fr) 30px repeat(4, 24px); gap: 5px; align-items: center; height: 24px; padding: 0 4px; border-radius: 5px; font-size: 11.5px; cursor: pointer; }
    .hsr.hhd { height: 16px; font-size: 10px; color: var(--muted); cursor: default; } .hsr.hhd span:nth-child(n+3) { text-align: center; } .hsr.tg { background: color-mix(in srgb, var(--accent) 10%, transparent); } .hsr:not(.hhd):hover { background: color-mix(in srgb, var(--text) 5%, transparent); }
    .hsr .hn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .hsr .num { text-align: right; } .vb { width: 20px; height: 14px; margin: 0 auto; } .hse { grid-column: span 4; } .hsm { display: block; padding: 3px 4px; cursor: pointer; }
    .evr { height: 24px; font-size: 12px; margin-right: 6px; }
    .dupdlg { width: min(540px, calc(100vw - 40px)); background: var(--surface); border: 1px solid var(--border, var(--line)); border-radius: 12px; box-shadow: 0 20px 50px rgba(0,0,0,.45); padding: 14px 16px; }
    .dupdlg h3 { margin: 0 0 10px; font-size: 14px; } .dupdlg .f { display: flex; align-items: center; gap: 10px; margin: 8px 0; } .dupdlg .f > span { width: 90px; flex: none; color: var(--muted); }
    .dupdlg .f input { width: 90px; } .dupdlg .f code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .dupdlg .ck { display: flex; gap: 8px; align-items: center; margin: 7px 0; flex-wrap: wrap; }
    .dopts { display: flex; flex-direction: column; gap: 6px; margin: 8px 0; } .dop { display: flex; gap: 9px; align-items: flex-start; border: 1px solid var(--border, var(--line)); border-radius: 8px; padding: 7px 10px; cursor: pointer; } .dop.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 8%, transparent); }
    .dop input { margin-top: 3px; } .dop span { display: flex; flex-direction: column; gap: 2px; } .dop small { color: var(--muted); font-size: 11.5px; line-height: 1.4; }
    .dwarn { border: 1px solid color-mix(in srgb, #d29922 50%, transparent); background: color-mix(in srgb, #d29922 10%, transparent); border-radius: 8px; padding: 7px 10px; font-size: 12px; line-height: 1.45; margin: 6px 0; }
    .dupdlg .btns { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
    .dabg { position: fixed; inset: 0; z-index: 60; background: rgba(0,0,0,.45); display: flex; align-items: center; justify-content: center; }
    .dadlg { width: min(860px, calc(100vw - 40px)); max-height: calc(100vh - 60px); overflow: auto; background: var(--surface); border: 1px solid var(--border, var(--line)); border-radius: 14px; box-shadow: 0 20px 50px rgba(0,0,0,.45); display: flex; flex-direction: column; }
    .dah { display: flex; align-items: center; gap: 12px; padding: 14px 18px; border-bottom: 1px solid var(--line); b { font-size: 15px; } }
    .seg2 { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; a { padding: 5px 12px; cursor: pointer; font-size: 12px; } a.on { background: var(--accent-soft); color: var(--accent); } }
    .daprev { padding: 14px 18px 18px; background: #0f1114; --surface: #17181c; --line: #3a3d46; color: #e9eaed; transition: background .15s;
      &.light { background: #f4f6f9; --surface: #ffffff; --line: #c9d0da; color: #1d2330; } }
    .dacap { font-size: 11px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; opacity: .65; margin: 6px 0 8px; }
    .selh { display: flex; align-items: center; .clr { margin-left: auto; cursor: pointer; color: var(--muted); padding: 0 4px; border-radius: 5px; } .clr:hover { color: var(--text); background: var(--surface-2); } }
    .dagrid { a.on span { color: inherit; } }
    .dagrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 10px; margin-bottom: 8px;
      a { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 10px 6px 8px; border: 1.5px solid transparent; border-radius: 12px; cursor: pointer; font-size: 12px; text-align: center; }
      a:hover { border-color: var(--line); } a.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); color: inherit; } }
    .daf { display: flex; align-items: center; gap: 10px; padding: 12px 18px; border-top: 1px solid var(--line); }
    .dai { margin-right: 6px; vertical-align: middle; }
    .zg { display: inline-flex; align-items: center; gap: 0; button { border-radius: 0; } button:first-child { border-radius: 7px 0 0 7px; } button:last-child { border-radius: 0 7px 7px 0; } .zsel { border-radius: 0; width: 86px; min-width: 0; flex: none; height: 26px; margin: 0 -1px; text-align: center; } }
    .node.dimn { opacity: .28; } .lk.dimk { opacity: .18; }
    .htg { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; color: var(--muted); i { width: 6px; height: 6px; border-radius: 50%; display: inline-block; } }
    .ptabs { display: flex; align-self: stretch; margin: -8px 0 -8px 4px; flex: none;
      a { display: flex; align-items: center; gap: 6px; padding: 0 11px; border-bottom: 2px solid transparent; color: var(--muted); cursor: pointer; white-space: nowrap; }
      a:hover { color: var(--text); } a.on { color: var(--text); border-color: var(--accent); }
      i { position: relative; display: inline-flex; font-style: normal; }
      small { font-size: 11px; color: var(--muted); } }
    /* icon above its name, each page its own colour on a tinted tile; the count on the tile's corner */
    .ptabs a { flex-direction: column; justify-content: center; gap: 3px; padding: 0 11px; min-width: 64px; font-size: 11.5px; letter-spacing: .01em;
      i { width: 30px; height: 24px; border-radius: 7px; justify-content: center; align-items: center; color: var(--icd, var(--ic)); background: color-mix(in srgb, var(--ic) 13%, transparent); transition: background .15s; }
      &:hover i, &.on i { background: color-mix(in srgb, var(--ic) 24%, transparent); }
      small { position: absolute; top: -3px; left: calc(100% - 9px); min-width: 15px; height: 15px; padding: 0 4px; border-radius: 8px; background: var(--surface-2); border: 1px solid var(--line); font-size: 9.5px; line-height: 13px; text-align: center; font-weight: 600; color: var(--text); } }
    .ptabs a:nth-child(1) { --ic: #4f8bff; } .ptabs a:nth-child(2) { --ic: #22b8cf; } .ptabs a:nth-child(3) { --ic: #2fb67c; } .ptabs a:nth-child(4) { --ic: #9b6cff; } .ptabs a:nth-child(5) { --ic: #f0a63a; }
    :host-context(.light) .ptabs a { --icd: color-mix(in srgb, var(--ic) 80%, #000); }
    .health { flex: 0 1 auto; display: inline-flex; align-items: center; gap: 12px; height: 30px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface-2); font-size: 12px; min-width: 0; overflow: hidden; }
    .jobs { display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 11px; border-radius: 8px; border: 1px solid var(--accent); background: var(--accent-soft); color: var(--text); font-size: 12px; cursor: pointer; min-width: 110px; max-width: 360px; flex: 0 1 auto;
      span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } b { color: var(--accent); font-weight: 600; } }
    .mgp { width: 440px !important; max-width: calc(100vw - 24px); gap: 10px !important; box-sizing: border-box; overflow-x: hidden; grid-template-columns: minmax(0, 1fr) !important; > * { min-width: 0; } }
    .mgh { display: flex; align-items: baseline; gap: 8px; b { font-size: 14px; } .help { width: 18px; height: 18px; border-radius: 50%; border: 1px solid var(--line); display: inline-flex; align-items: center; justify-content: center; font-size: 11px; color: var(--muted); cursor: help; } }
    .hc { min-width: 0; box-sizing: border-box; border: 1px solid var(--line); border-left: 4px solid; border-radius: 10px; padding: 10px 12px; display: grid; gap: 9px; background: var(--surface-2); }
    .hc1 { display: flex; align-items: center; gap: 8px; font-size: 12.5px; b { font-size: 13px; } a { color: var(--accent); cursor: pointer; } a.dis { opacity: .6; pointer-events: none; } }
    .tag { font-size: 11px; padding: 1px 7px; border-radius: 9px; border: 1px solid var(--line); } .tag.ok { color: var(--success, #1fa45a); border-color: color-mix(in srgb, var(--success, #1fa45a) 45%, transparent); } .tag.warn { color: var(--warning, #e39b17); border-color: color-mix(in srgb, var(--warning, #e39b17) 45%, transparent); }
    .hc2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px; .lb { display: flex; justify-content: space-between; font-size: 11.5px; margin-bottom: 4px; span:first-child { color: var(--muted); } } .meter { margin: 0; } }
    .hc3 { display: flex; align-items: center; gap: 8px; font-size: 12px; min-width: 0; select { flex: 1; min-width: 0; width: auto; height: 28px; } button { flex: none; max-width: 130px; overflow: hidden; text-overflow: ellipsis; } }
    .hcab { display: grid; gap: 5px; padding: 2px 2px 0; }
    .hact { display: flex; align-items: center; gap: 10px; padding-top: 8px; border-top: 1px solid var(--line); font-size: 12.5px; a { color: var(--accent); cursor: pointer; } }
    .mgw { position: relative; min-width: 90px; flex: 0 1 auto; } .htx { overflow: hidden; text-overflow: ellipsis; }
    .si.fs { cursor: pointer; input { margin: 0; } } .mgb { max-width: 300px; width: 100%; display: inline-flex; align-items: center; gap: 6px; } .mgt { overflow: hidden; text-overflow: ellipsis; }
    .mgp { position: absolute; top: calc(100% + 6px); right: 0; z-index: 30; width: 540px; padding: 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); box-shadow: 0 10px 30px rgba(0,0,0,.35); white-space: normal; display: grid; gap: 8px;
      p { margin: 0; } .cloudf { position: static; width: auto; box-shadow: none; margin-top: 4px; } }
    .mgr { display: grid; grid-template-columns: 140px minmax(0, 1fr) auto; gap: 8px; align-items: center; select { width: 100%; } }
    .hu { grid-column: 1 / -1; display: grid; grid-template-columns: 1.1fr 1fr 1fr 1fr; gap: 10px; align-items: center; font-size: 11.5px; margin: -2px 0 6px; padding-bottom: 8px; border-bottom: 1px dashed var(--line);
      > span { display: flex; flex-direction: column; gap: 3px; } .meter { display: block; margin: 0; } }
    .mgt2 { display: grid; gap: 4px; font-size: 12px; } .mgp .row2 { display: flex; gap: 8px; align-items: center; }
    .mgn { display: flex; align-items: center; gap: 4px; overflow: hidden; small { margin-left: 4px; } }
    .ctb { position: absolute; top: var(--mp, 0px); left: calc(230px + var(--mp, 0px)); right: calc(300px + var(--mp, 0px)); height: var(--ctbh); z-index: 7; display: flex; align-items: center; gap: 2px; padding: 0 8px; background: var(--surface); border-bottom: 1px solid var(--line); overflow-x: auto;
      .cb { position: relative; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 9px; border: 1px solid transparent; background: none; border-radius: 8px; white-space: nowrap; font-size: 12.5px; color: var(--text); cursor: pointer; flex: none; }
      .cb:hover:not(:disabled) { background: var(--surface-2); } .cb.on { color: var(--accent); } .cb:disabled { opacity: .45; cursor: default; }
      svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; flex: none; }
      .sl { display: none; } .sp { flex: 1; } .zg { display: inline-flex; align-items: center; gap: 2px; flex: none; } .zsel { height: 26px; font-size: 12px; } .lkhid { position: absolute; inset: 0; width: 100%; height: 100%; max-width: 100%; opacity: 0; cursor: pointer; } }
    .ctb.tm-icons { .ll { display: none; } .cb { width: 34px; padding: 0; justify-content: center; } }
    .ctb.tm-labels { .ll { display: none; } .sl { display: block; font-size: 11px; } .cb { flex-direction: column; justify-content: center; gap: 2px; height: 46px; width: 58px; padding: 0; } }
    .ics { position: absolute; width: 0; height: 0; } .menu.more { min-width: 190px; } .menu .cur { color: var(--accent); }
    .main > .cv { margin-top: var(--ctbh); }
    .tdw { position: absolute; left: 230px; right: 300px; bottom: 14px; display: flex; justify-content: center; pointer-events: none; z-index: 6; container-type: inline-size; }
    .tdock { pointer-events: auto; display: flex; align-items: center; gap: 2px; padding: 5px; border-radius: 12px; background: var(--surface); border: 1px solid var(--border, var(--line)); box-shadow: 0 10px 28px rgba(0,0,0,.35); max-width: calc(100% - 24px); overflow-x: auto;
      button { height: 32px; display: inline-flex; align-items: center; gap: 6px; padding: 0 10px; border: 0; background: none; border-radius: 8px; white-space: nowrap; font-size: 12.5px; }
      button:hover:not(:disabled) { background: var(--surface-2); } button.on { background: var(--accent-soft); color: var(--accent); } button.z { padding: 0 8px; } .pct { min-width: 54px; justify-content: center; color: var(--muted); } .looksel { margin-left: 4px; } }
    .dsep { width: 1px; height: 20px; background: var(--line); margin: 0 3px; flex: none; }
    @container (max-width: 620px) { .tdock button span { display: none; } }
    .sbar { display: flex; align-items: center; min-width: 0; overflow: hidden; border-top: 1px solid var(--line); background: var(--surface); font-size: 11.5px; .sp { flex: 1; } }
    .si { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px; border-right: 1px solid var(--line); white-space: nowrap; color: var(--text); text-decoration: none; flex: none; .hd { margin: 0; } }
    a.si { cursor: pointer; } a.si:hover { background: var(--surface-2); } .si.top { background: var(--accent); color: #fff; border: 0; } .si.job { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .spin { width: 9px; height: 9px; border-radius: 50%; border: 2px solid var(--accent); border-right-color: transparent; animation: twspin .8s linear infinite; flex: none; }
    @keyframes twspin { to { transform: rotate(360deg); } } @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
    .chip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border-radius: 8px; background: var(--surface-2); border: 1px solid var(--line); white-space: nowrap; }
    .chip.mg select { height: 24px; font-size: 12px; }
    .g, .on { color: var(--success, #1fa45a); } .w, .boot { color: var(--warning, #e39b17); } .r, .bad { color: var(--danger); }
    i.d { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--muted); margin-right: 6px; flex: none; }
    i.d.ok, i.d.on { background: var(--success, #1fa45a); } i.d.boot { background: var(--warning, #e39b17); } i.d.bad, i.d.off { background: var(--danger); }
    .main { display: grid; grid-template-columns: 230px minmax(0, 1fr) 300px; min-height: 0; position: relative; }
    :host { --s1: #3987e5; --s2: #d95926; --s3: #199e70; --s4: #c98500; --s5: #d55181; --s6: #008300; --s7: #9085e9; --s8: #e66767; }
    :host-context(.light) { --s1: #2a78d6; --s2: #eb6834; --s3: #1baf7a; --s4: #eda100; --s5: #e87ba4; --s6: #008300; --s7: #6250d6; --s8: #e34948; }
    app-traffic-page .trw td:nth-child(-n+3), app-traffic-page .trw th:nth-child(-n+3) { white-space: normal; } app-traffic-page .trw td:nth-child(2), app-traffic-page .trw td:nth-child(3) { min-width: 130px; } .nw { white-space: nowrap; }
    .ptabs small.run { color: var(--success, #1fa45a); }
    .pal { border-right: 1px solid var(--line); background: var(--surface); padding: 10px; overflow-x: hidden; overflow-y: auto; scrollbar-gutter: stable; min-width: 0; }
    .srch { width: 100%; height: 30px; margin-bottom: 6px; position: sticky; top: 0; z-index: 4; box-shadow: 0 -10px 0 10px var(--surface), 0 6px 0 0 var(--surface); background: linear-gradient(var(--input-bg, transparent), var(--input-bg, transparent)), var(--surface); }
    .grp { font-size: 11px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; margin: 12px 2px 6px; display: flex; justify-content: space-between; }
    .dev { display: flex; align-items: center; gap: 9px; padding: 6px 7px; border-radius: 8px; border: 1px solid transparent; cursor: grab; user-select: none;
      &:hover { background: var(--surface-2); border-color: var(--line); } small { display: block; color: var(--muted); font-size: 11px; } }
    .ico { width: 34px; height: 22px; border-radius: 5px; background: linear-gradient(#3b4658, #2a3242); position: relative; flex: none; display: inline-block; }
    .ico::after { content: ""; position: absolute; left: 5px; right: 5px; top: 8px; height: 5px; background: repeating-linear-gradient(90deg, #8fd18f 0 3px, transparent 3px 5px); }
    .ico.v::after { background: repeating-linear-gradient(90deg, #8fb8ff 0 3px, transparent 3px 5px); }
    .ico.l { background: linear-gradient(#e2731f, #b9531a); } .ico.l::after { background: none; content: ">_"; color: #fff; font: 700 10px monospace; top: 4px; left: 8px; }
    .ico.s { background: linear-gradient(#6c5fd6, #4c41b0); }
    .hint { margin-top: 12px; padding: 9px; border: 1px dashed var(--line); border-radius: 8px; color: var(--muted); font-size: 12px; }
    .cv { position: relative; overflow: auto; background-color: var(--bg); background-image: radial-gradient(var(--line) 1.2px, transparent 1.2px); background-size: 18px 18px; }
    .cv.grid{background-image:linear-gradient(90deg,var(--line) 1px,transparent 1px),linear-gradient(var(--line) 1px,transparent 1px)}
    .inner { position: relative; } .scale { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
    .empty { position: absolute; inset: 0; z-index: 3; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; color: var(--muted); pointer-events: none;
      b { font-size: 15px; color: var(--text); } a { pointer-events: auto; color: var(--accent); cursor: pointer; } }
    svg.links { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; } svg.links g.lk { pointer-events: visiblePainted; }
    .lk { cursor: pointer; } .lk .hit { stroke: transparent; stroke-width: 12; } .lk .ln { stroke: var(--muted); stroke-width: 2.2; stroke-dasharray: 2 5; } .lk .ln.up { stroke: var(--success, #1fa45a); stroke-dasharray: none; }
    .lk.down .ln { stroke: var(--danger); stroke-dasharray: 6 5; } .lk.selk .ln { stroke-width: 3.5; }
    .topo { display: inline-flex; gap: 6px; align-items: center; padding: 4px 10px; border: 1px solid var(--accent); border-radius: 8px; cursor: pointer; background: var(--accent-soft); white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
    .trun { display: block; color: var(--success, #1fa45a); font-size: 11.5px; }
    .topos { position: absolute; top: 46px; left: 12px; z-index: 30; width: 600px; max-width: calc(100vw - 40px); white-space: normal; max-height: 60vh; overflow: auto; padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); box-shadow: 0 10px 30px rgba(0,0,0,.35);
      .row2 { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; } .sp { flex: 1; }
      .ti { display: flex; gap: 6px; align-items: center; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; margin-bottom: 6px; &.cur { border-color: var(--accent); }
        .tn { flex: 1; min-width: 0; display: flex; flex-direction: column; small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } } .x { padding: 2px 6px; } } }
    .chip.fs { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; margin-right: 6px; }
    .chip.fs input { margin: 0; }
    .zone { position: absolute; border: 1.5px dashed; border-radius: 14px; pointer-events: none; }
    .zone .zh { display: flex; gap: 7px; align-items: center; padding: 6px 10px; font-size: 11.5px; white-space: nowrap; }
    .zone .zh i, .hd { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; }
    .zone .zh i { margin: 0; }
    .lk.tun .ln:not(.dn) { stroke: #a46cf0; stroke-dasharray: 7 5; }
    .hsel { margin-right: 4px; }
    .pico { flex: none; margin: -4px 0; }
    .okt { color: var(--success, #1fa45a); } .badt { color: var(--warning, #e39b17); } .addh { width: 100%; margin-top: 6px; }
    .remap { border: 1px solid var(--accent); border-radius: 10px; padding: 10px; margin: 6px 0 8px; background: var(--accent-soft); display: grid; gap: 6px; }
    .remap p { margin: 0; } .rmr { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 2fr); gap: 8px; align-items: center; } .rmr select { min-width: 0; width: 100%; } .remap .row2 { margin: 2px 0 0; }
    .badge.up { border-color: var(--accent); color: var(--accent); }
    .menu .roles.looks { grid-template-columns: repeat(5, 40px); border-top: 1px dashed var(--line); padding-top: 6px; }
    .looksel { margin-left: 6px; font-size: 12px; max-width: 170px; }
    .lookcards { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin-top: 4px; pointer-events: auto;
      a { display: flex; flex-direction: column; align-items: center; gap: 2px; width: 92px; padding: 6px; border: 1px solid var(--line); border-radius: 10px; font-size: 11px; cursor: pointer; text-align: center; }
      a.on { border-color: var(--accent); background: var(--accent-soft); } }
    .menu .roles { display: grid; grid-template-columns: repeat(4, 40px); gap: 2px; padding: 2px 8px 6px; }
    .menu .roles a { padding: 2px; border-radius: 6px; text-align: center; } .menu .roles a.on { background: var(--accent-soft); outline: 1px solid var(--accent); }
    .menu .mh2 { display: block; padding: 4px 12px 2px; font-size: 11px; color: var(--muted); }
    .ntip { position: absolute; z-index: 9; min-width: 250px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); box-shadow: 0 10px 30px rgba(0,0,0,.35); pointer-events: none; font-size: 12px;
      .th { display: flex; align-items: center; gap: 16px; margin-bottom: 6px; white-space: nowrap; b { flex: 1; overflow: hidden; text-overflow: ellipsis; } }
      .tst { position: static; font-size: 11.5px; margin: 0; } .tst.on { color: var(--success, #1fa45a); } table { border-collapse: collapse; } td { padding: 2px 10px 2px 0; white-space: nowrap; } td:first-child { color: var(--muted); } }
    .cpuv { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--line); .cph { display: flex; justify-content: space-between; align-items: baseline; font-size: 12px; margin-bottom: 5px; }
      .cbar { position: relative; height: 8px; border-radius: 5px; background: var(--surface-2); overflow: visible; i.use { display: block; height: 100%; border-radius: 5px; background: var(--accent); transition: width .6s; } i.use.hot { background: var(--warning, #e39b17); }
        b { position: absolute; top: -3px; bottom: -3px; width: 2px; border-radius: 1px; } b.req { background: var(--text); opacity: .65; } b.lim { background: var(--danger); } }
      .csc { display: flex; justify-content: space-between; font-size: 10.5px; color: var(--muted); margin: 3px 0 6px; }
      .cin { display: flex; flex-direction: column; gap: 2px; input { width: 92px; box-sizing: border-box; font: 12px var(--mono, monospace); padding: 3px 7px; } small { color: var(--muted); font-size: 11px; line-height: 1.35; } }
      .cadv { display: flex; gap: 8px; align-items: center; justify-content: space-between; margin-top: 8px; padding: 7px 9px; border-radius: 8px; background: color-mix(in srgb, var(--warning, #e39b17) 14%, transparent); font-size: 11.5px; button { flex: none; } } }
    .rnote { display: block; color: var(--muted); font-size: 11px; margin-top: 3px; } .rnote.ok { color: var(--success, #1fa45a); margin-top: 8px; }
    .chg .chn { margin: 6px 0 2px; color: var(--muted); font-size: 11.5px; max-width: 980px; } .chg td.wht { white-space: normal; min-width: 280px; } .chg tr.rv td { opacity: .6; }
    .cpur .cpus2 { display: flex; gap: 6px; flex-wrap: wrap; padding: 6px 0 2px; .pill { font-size: 11.5px; } } .cpur .lnk { margin-left: 10px; cursor: pointer; color: var(--accent); }
    .inv { overflow: auto; padding: 0 14px 10px; table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 5px 10px; border-bottom: 1px solid var(--line); font-size: 12px; white-space: nowrap; }
      th { color: var(--muted); font-weight: 500; position: sticky; top: 0; background: var(--surface); z-index: 1; }
      tr.h { cursor: pointer; } tr.h td { background: var(--surface-2); font-size: 12.5px; padding-top: 7px; padding-bottom: 7px; border-top: 6px solid var(--surface); } tr.h:hover td { background: color-mix(in srgb, var(--accent) 8%, var(--surface-2)); }
      tr.h .hd { margin: 0 6px 0 2px; } tr.h b { margin-right: 6px; } .chev { display: inline-block; width: 14px; color: var(--muted); }
      .pill { display: inline-block; margin: 0 6px 0 2px; padding: 0 7px; border-radius: 9px; border: 1px solid var(--line); font-size: 11px; color: var(--muted); }
      tr.d { cursor: pointer; } tr.d td:first-child { padding-left: 28px; position: relative; } .guide { position: absolute; left: 16px; top: 0; bottom: 0; border-left: 2px solid; opacity: .6; }
      tr.on td { background: var(--accent-soft); }
      .mtr { display: inline-block; width: 60px; height: 5px; border-radius: 3px; background: var(--line); vertical-align: middle; margin-right: 6px; i { display: block; height: 100%; border-radius: 3px; background: var(--accent); } } }
    .lk .ln { fill: none; } .lk .hit { fill: none; } .lk .ln.dn { stroke: var(--danger); stroke-dasharray: 6 5; }
    .lk .ln.thick { stroke-width: 7; stroke-linecap: round; } .lk.selk .ln.thick { stroke-width: 9; }
    .lk.warn .ln.thick { stroke: var(--warning, #e39b17); }
    .lk .ring { fill: var(--bg); stroke: var(--text); stroke-width: 2; } .lk.warn .ring { stroke: var(--warning, #e39b17); }
    .pb.lb { stroke: var(--accent); } .lk.warn .pb.lb { stroke: var(--warning, #e39b17); }
    .pb { fill: var(--surface); stroke: var(--line); } .pt { font: 600 10px var(--mono, monospace); fill: var(--muted); text-anchor: middle; }
    .lk.down .pb { stroke: var(--danger); } .lk.down .pt { fill: var(--danger); }
    .mvl { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; line { stroke: var(--accent); stroke-width: 2; stroke-dasharray: 6 6; animation: mvdash 1s linear infinite; } }
    @keyframes mvdash { to { stroke-dashoffset: -12; } } @media (prefers-reduced-motion: reduce) { .mvl line { animation: none; } }
    .trw { display: grid; grid-template-columns: minmax(0, 1fr); height: 100%; min-height: 0; } .trw.ed { grid-template-columns: minmax(0, 1fr) 340px; }
    .trt { overflow: auto; table { width: 100%; border-collapse: collapse; font-size: 12px; } th { position: sticky; top: 0; background: var(--surface-2); text-align: left; font-weight: 500; padding: 5px 10px; color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: .03em; } td { padding: 5px 10px; border-bottom: 1px solid var(--line); white-space: nowrap; } tr { cursor: pointer; } tr.on td { background: var(--accent-soft); } td.bad { color: var(--danger); } td.ra a { margin-left: 10px; color: var(--muted); } td.ra a:hover { color: var(--text); } }
    .trn { margin: 6px 10px; color: var(--warning, #e39b17); font-size: 12px; }
    .pill { font: 600 10.5px var(--mono, monospace); padding: 1px 7px; border-radius: 9px; } .pill.ok { color: var(--success, #1fa45a); background: color-mix(in srgb, var(--success, #1fa45a) 14%, transparent); } .pill.er { color: var(--danger); background: color-mix(in srgb, var(--danger) 14%, transparent); } .pill.ru { color: var(--accent); background: var(--accent-soft); }
    .mods { display: grid; grid-template-columns: 86px minmax(0, 1fr); gap: 8px; > span { color: var(--muted); padding-top: 4px; } .mod { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) 54px 14px; gap: 4px; align-items: center; margin-bottom: 4px; a { cursor: pointer; color: var(--muted); } } }
    .trt td b { display: inline-block; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: bottom; }
    .cks { display: grid; gap: 4px; padding: 4px 0; .ck { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 2px 8px; align-items: center; font-size: 12px; padding: 4px 0; border-bottom: 1px solid var(--line); } .cn { grid-column: 1 / -1; color: var(--muted); font-size: 11px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; } a { cursor: pointer; color: var(--muted); } > button { justify-self: start; margin-top: 4px; } }
    .ckt { display: flex; align-items: center; gap: 6px; margin: 4px 0 8px; font-size: 12px; color: var(--muted); }
    .node.hubn { width: 150px; cursor: grab; text-align: center; .hb { height: 54px; display: flex; align-items: flex-end; justify-content: center; } .nn { font-weight: 600; font-size: 12.5px; margin-top: 2px; } .nm { font-size: 10.5px; color: var(--muted); white-space: normal; overflow: visible; }
      &.sel .hb .bico { filter: drop-shadow(0 0 6px var(--hc)); } &.sel .nn { color: var(--hc); } }
    .hbl .ln { stroke: var(--hc); stroke-width: 2; fill: none; stroke-dasharray: none; }
    .bico { flex: none; > rect, > path:not(.l) { fill: color-mix(in srgb, var(--hc) 16%, var(--surface)); stroke: var(--hc); stroke-width: 1.6; } .f { fill: var(--hc); stroke: none; } .l { fill: none; stroke: var(--hc); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; } .thin { stroke-width: 1.1; opacity: .7; } }
    .nt { position: absolute; display: flex; flex-direction: column; border-radius: 10px; border: 1.5px solid color-mix(in srgb, var(--nc) 70%, transparent); background: color-mix(in srgb, var(--nc) 16%, var(--surface)); box-shadow: 0 6px 16px rgba(0,0,0,.25); font-size: 12.5px; cursor: default;
      &.area { border-style: dashed; background: color-mix(in srgb, var(--nc) 7%, transparent); box-shadow: none; border-radius: 14px; }
      &.sel { outline: 2px solid color-mix(in srgb, var(--nc) 55%, transparent); outline-offset: 2px; }
      .nh { display: flex; align-items: center; gap: 6px; padding: 5px 8px; cursor: grab; min-height: 22px; b { color: var(--nc); font-size: 12.5px; } a { cursor: pointer; color: var(--muted); } }
      .ncs { display: flex; gap: 3px; i { width: 11px; height: 11px; border-radius: 50%; cursor: pointer; opacity: .75; } i.on { outline: 2px solid var(--text); outline-offset: 1px; opacity: 1; } }
      .nb { flex: 1; padding: 0 10px 8px; white-space: pre-wrap; overflow: auto; color: var(--text); line-height: 1.4; } .nb:empty { color: var(--muted); }
      .nx { flex: 1; margin: 0 8px 8px; resize: none; font: inherit; } .ni { height: 22px; font-size: 12px; width: 60%; }
      .rz { position: absolute; right: 2px; bottom: 2px; width: 12px; height: 12px; cursor: nwse-resize; border-right: 2px solid var(--nc); border-bottom: 2px solid var(--nc); border-radius: 0 0 4px 0; opacity: .6; } }
    .dnsr { display: flex; align-items: center; gap: 8px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); > span { flex: none; } input { flex: 1; min-width: 0; } }
    .tre .seg { flex-wrap: wrap; i { flex: 1; text-align: center; padding: 3px 4px; } }
    .two.pc { grid-template-columns: minmax(0, 1fr) auto; align-items: center; } .pcn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; } .cbl { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--muted); }
    .rsn { color: var(--warning, #e39b17); font-size: 12px; margin-left: 3px; } .rsb { flex: none; font: 600 10px var(--mono, monospace); color: var(--warning, #e39b17); border: 1px solid color-mix(in srgb, var(--warning, #e39b17) 45%, transparent); border-radius: 9px; padding: 1px 6px; margin-left: 6px; white-space: nowrap; }
    .rsbox { display: flex; align-items: center; gap: 8px; margin: 6px 0; padding: 7px 9px; border-radius: 8px; font-size: 11.5px; background: color-mix(in srgb, var(--warning, #e39b17) 12%, transparent); border: 1px solid color-mix(in srgb, var(--warning, #e39b17) 40%, transparent); span { flex: 1; } b { color: var(--warning, #e39b17); } }
    .rhint.ok { color: var(--success, #1fa45a); } .sx { display: flex; align-items: center; gap: 6px; min-width: 0; input { flex: 0 0 70px !important; width: 70px !important; min-width: 0 !important; max-width: 70px !important; } i { font-style: normal; color: var(--muted); font-size: 12px; white-space: nowrap; } } .two.lg { grid-template-columns: minmax(0, 1fr) auto; align-items: center; .cbl { display: flex !important; align-items: center; gap: 5px; } .cbl input { width: auto !important; height: auto !important; } }
    .rhint { margin: -3px 0 0 94px; color: var(--muted); font-size: 11px; &.bad { color: var(--warning, #e39b17); } }
    .rhint a { color: var(--accent); cursor: pointer; } .rhint.ok a { color: var(--accent); }
    .sfx { display: flex; align-items: center; gap: 4px; input { flex: 1; min-width: 0; } i { font-style: normal; color: var(--muted); } }
    .tsec { margin-top: 6px; padding-top: 8px; border-top: 1px solid var(--line); font-size: 10.5px; font-weight: 600; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
    .cbx { height: auto !important; justify-self: start; } td.spk { white-space: nowrap; svg { vertical-align: middle; margin-right: 4px; } polyline { fill: none; stroke-width: 1.5; } .stx { stroke: var(--s1); } .srx { stroke: var(--s2); } }
    .tre { border-left: 1px solid var(--line); padding: 8px 12px; overflow: auto; display: grid; gap: 7px; align-content: start; background: var(--surface-2); font-size: 12px;
      .treh { display: flex; align-items: center; gap: 6px; position: sticky; top: -8px; z-index: 1; background: var(--surface-2); padding: 4px 0; margin-top: -4px; b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } a { cursor: pointer; color: var(--muted); padding: 0 2px; } } label { display: grid; grid-template-columns: 86px minmax(0, 1fr); align-items: center; gap: 8px; > span { color: var(--muted); } } input, select { height: 26px; min-width: 0; } .two { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 6px; }
      .seg { display: flex; border: 1px solid var(--line); border-radius: 7px; overflow: hidden; i { font-style: normal; padding: 3px 7px; cursor: pointer; color: var(--muted); font-size: 11px; } i.on { background: var(--accent-soft); color: var(--text); } } .trb { display: flex; gap: 8px; } p { margin: 0; } }
    .node.tpn.msel .tpb { box-shadow: 0 0 0 2px var(--accent); }
    .node.tpn { cursor: grab; width: 112px; text-align: center; .tpb { height: 30px; border-radius: 9px; border: 1.5px solid #e08a2e; background: color-mix(in srgb, #e08a2e 12%, var(--surface)); color: #e9a55a; display: flex; align-items: center; justify-content: center; font: 600 11.5px var(--font, Inter, sans-serif); white-space: nowrap; } }
    .tpl .ln { stroke: #e08a2e; stroke-dasharray: 5 4; stroke-width: 2; fill: none; }
    .capsum { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 8px; border-bottom: 1px solid var(--line); .cs { font-size: 11.5px; border: 1px solid var(--line); border-radius: 8px; padding: 1px 7px; cursor: pointer; font-family: var(--mono, monospace); i { font-style: normal; color: var(--muted); margin-left: 4px; } } .cs.lldp, .cs.lacp, .cs.stp { border-color: var(--accent); } }
    .capw { display: grid; grid-template-columns: 260px minmax(0, 1fr); height: 100%; min-height: 0; .capl { border-right: 1px solid var(--line); overflow: auto; } .ci { display: grid; padding: 6px 12px; cursor: pointer; border-bottom: 1px solid var(--line); b { font-size: 12.5px; display: flex; align-items: center; gap: 6px; } } .ci.on { background: var(--accent-soft); } .cx { margin-left: auto; color: var(--muted); font-weight: 400; padding: 0 2px; } .cx:hover { color: var(--danger); } .capt { display: flex; flex-direction: column; min-height: 0; overflow: hidden; } .ptab { flex: 1; min-height: 72px; overflow: auto; } .dtabs button.sm { white-space: nowrap; } .seg2.tv { display: inline-flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; margin-right: 6px; a { padding: 2px 9px; font-size: 12px; cursor: pointer; } a.on { background: var(--accent); color: #fff; } } .pdet { height: 48%; flex: none; border-top: 1px solid var(--line); } .capt { tr.sel td { background: var(--accent-soft); } table { width: 100%; border-collapse: collapse; font-size: 12px; } th { position: sticky; top: 0; background: var(--surface-2); text-align: left; font-weight: 500; padding: 4px 8px; } td { padding: 2px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; } tr.pp.icmp td, tr.pp.icmpv6 td { color: #9cc3ff; } tr.pp.lldp td, tr.pp.stp td, tr.pp.lacp td { color: var(--muted); } tr.pp.arp td { color: #e5c07b; } } }
    .mcap { position: absolute; left: 4px; bottom: 4px; display: inline-flex; align-items: center; gap: 4px; font-style: normal; font-size: 10px; font-weight: 600; padding: 1px 6px 1px 4px; border-radius: 8px; background: color-mix(in srgb, #3b8cf6 18%, var(--surface)); color: #3b8cf6; border: 1px solid color-mix(in srgb, #3b8cf6 55%, transparent); cursor: pointer; z-index: 2; .recd { width: 7px; height: 7px; background: #3b8cf6; } }
    .recd { width: 8px; height: 8px; border-radius: 50%; background: var(--danger, #e5484d); animation: icblink 1.2s ease-in-out infinite; } .cnt.rec { background: var(--danger, #e5484d); } button.capstop{background:var(--danger);border-color:var(--danger);color:#fff}
.capm{fill:none;stroke:#7fb2ff;stroke-width:2.5;stroke-dasharray:8 6;animation:ca .8s linear infinite;pointer-events:none}.capm.thick{stroke-width:3.5}@keyframes ca{to{stroke-dashoffset:-28}}
    .capd{pointer-events:none}.cpc{fill:#2f6fed;stroke:#fff;stroke-width:1.5}.cpi{fill:#fff}.cpr{fill:none;stroke:#7fb2ff;stroke-width:2;animation:cp 1.4s ease-out infinite}@keyframes cp{from{r:7px;opacity:.9}to{r:17px;opacity:0}} @keyframes icblink { 50% { opacity: .3; } }
    .nlbl { cursor: move; display: inline-block; padding: 1px 6px; border-radius: 6px; background: color-mix(in srgb, var(--bg, #0d0e11) 82%, transparent); position: relative; z-index: 1; }
    .node.cloud.sel .cbox svg path { stroke-width: 3.5; filter: drop-shadow(0 0 6px var(--accent)); } .node.cloud.sel .nn { color: var(--accent); }
    .node.cloud { cursor: grab; .cbox { height: 56px; display: flex; align-items: flex-end; justify-content: center; } } .node.cloud.pick .cbox svg path { stroke-width: 3; } .cll .ln { stroke-dasharray: 3 4; }
    .node.ghost.mv { opacity: .9; pointer-events: auto; .mvp { width: 150px; height: 4px; margin: 4px auto 2px; border-radius: 2px; background: var(--line); overflow: hidden; i { display: block; height: 100%; background: var(--accent); transition: width .5s; } } .mvr { font-size: 10.5px; color: var(--muted); white-space: nowrap; } .nbox { border: 1.5px dashed var(--accent); background: var(--accent-soft); } .nm { display: flex; align-items: center; justify-content: center; gap: 5px; color: var(--accent); } }
    .gl { stroke: var(--accent); stroke-width: 1.6; stroke-dasharray: 5 5; opacity: .7; } .node.ghost { opacity: .55; pointer-events: none; .nbox { border-style: dashed; border-color: var(--accent); } }
    .rb { stroke: var(--accent); stroke-width: 2.5; stroke-dasharray: 8 5; }
    .band { position: absolute; z-index: 6; border: 1px dashed var(--accent); background: var(--accent-soft); border-radius: 3px; pointer-events: none; }
    .node { position: absolute; width: 150px; text-align: center; cursor: pointer; user-select: none; }
    .nbox { margin: 0 auto; width: ${BW}px; height: ${BH}px; border-radius: 12px; border: 1.5px solid transparent; display: flex; align-items: flex-end; justify-content: center; position: relative;
      app-dev-icon { margin-bottom: -6px; } }
    .node:hover .nbox { border-color: var(--line); }
    .node.sel .nbox { border-color: var(--accent); border-style: dashed; background: var(--accent-soft); } .node.pick .nbox { border-color: var(--accent); border-style: dashed; }
    i.st { position: absolute; top: -5px; right: -5px; width: 13px; height: 13px; border-radius: 50%; border: 2px solid var(--surface); background: var(--muted); }
    i.st.on { background: var(--success, #1fa45a); } i.st.boot { background: var(--warning, #e39b17); } i.st.bad, i.st.off { background: var(--danger); }
    .chip.mg { position: relative; }
    .cloudf { position: absolute; top: calc(100% + 6px); right: 0; z-index: 30; width: 380px; padding: 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); box-shadow: 0 10px 30px rgba(0,0,0,.35); display: grid; grid-template-columns: auto 1fr; gap: 8px 10px; align-items: center; text-align: left; white-space: normal;
      b, p, .row2, .seg { grid-column: 1 / -1; margin: 0; } .seg { display: flex; flex-direction: column; gap: 4px; label { display: flex; gap: 6px; align-items: center; } input { width: auto; } } input { width: 100%; } .row2 { display: flex; gap: 8px; } .sp { flex: 1; } }
    i.wn { position: absolute; top: -6px; left: -6px; width: 15px; height: 15px; border-radius: 50%; border: 2px solid var(--surface); background: var(--warning, #e39b17); color: #1d2330; font: 800 10px/11px var(--sans, sans-serif); font-style: normal; text-align: center; cursor: help; }
    .nn { font-weight: 600; margin-top: 5px; } .nm { font-size: 11px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .badge { display: inline-block; margin-top: 3px; font-size: 10.5px; padding: 1px 7px; border-radius: 9px; background: var(--surface-2); border: 1px solid var(--line); }
    .badge.r { color: var(--danger); border-color: var(--danger); }
    .bar2 { position: sticky; top: 10px; margin: 10px auto 0; width: max-content; z-index: 6; display: flex; align-items: center; gap: 10px; padding: 7px 12px; border-radius: 10px; background: var(--accent); color: #fff; font-weight: 500;
      .k2 { background: rgba(255,255,255,.2); border-radius: 6px; padding: 1px 7px; font-size: 12px; } a { color: #fff; text-decoration: underline; cursor: pointer; } }
    .face { display: grid; grid-template-columns: repeat(auto-fill, minmax(30px, 1fr)); gap: 3px; padding: 8px; border-radius: 9px; background: linear-gradient(#323b4b, #262d3a); max-height: 200px; overflow: auto; }
    .pt { height: 22px; min-width: 0; padding: 0; border: 0; border-radius: 3px; background: #55607a; color: #e8ecf5; font: 600 9.5px var(--mono, monospace); cursor: pointer; &:hover:not(:disabled) { background: #fff; color: #1d2330; } &.used { background: #1fa45a; cursor: not-allowed; opacity: 1; } }
    .lg { display: flex; align-items: center; gap: 12px; margin-top: 8px; font-size: 11.5px; color: var(--muted); i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; background: #55607a; margin-right: 4px; vertical-align: -1px; } i.u { background: #1fa45a; } }
    .ports { position: absolute; z-index: 7; width: 420px; background: var(--surface); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.16); padding: 10px;
      .ph { margin-bottom: 8px; } .pl { display: flex; flex-wrap: wrap; gap: 4px; max-height: 180px; overflow: auto; button { min-width: 44px; font-family: var(--mono, monospace); } } }
    .menu { position: absolute; z-index: 8; width: 260px; background: var(--surface); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.16); padding: 5px;
      a { display: flex; justify-content: space-between; padding: 6px 10px; border-radius: 6px; cursor: pointer; &:hover { background: var(--accent-soft); } &.off { opacity: .45; pointer-events: none; } }
      hr { border: 0; border-top: 1px solid var(--line); margin: 4px 0; } kbd { color: var(--muted); font: 11px var(--mono, monospace); max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } }
    .zoom { position: sticky; float: right; right: 12px; bottom: 12px; top: calc(100% - 44px); display: flex; gap: 4px; margin: -44px 12px 0 0; z-index: 5; }
    .side { border-left: 1px solid var(--line); background: var(--surface); padding: 12px; overflow: auto;
      h3 { margin: 4px 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); } }
    .card { border: 1px solid var(--line); border-radius: 10px; padding: 10px; margin-bottom: 12px; background: var(--surface); }
    .clamp { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; } .evl { display: block; margin-top: 2px; font-size: 11.5px; color: var(--accent); cursor: pointer; }
    .seg2.cpus a { padding: 2px 9px; }
    .mvr { display: flex; gap: 6px; margin-bottom: 4px; select { flex: 1; min-width: 0; } }
    .node .nm.da { color: var(--accent); font-family: var(--mono, monospace); }
    .selh .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .selh .tst { flex: none; margin: 0 2px 0 8px; font-size: 10px; font-weight: 500; letter-spacing: .05em; .sd { font-style: normal; font-size: 7px; margin-right: 4px; vertical-align: 1px; } }
    .dp { padding: 12px; .sub { color: var(--muted); font-size: 12px; margin: -2px 0 10px; } .btns.act { margin: 0 0 12px; } .rsbox, .kv.alert { margin-bottom: 12px; } .kv.alert { margin-bottom: 8px; padding: 6px 8px; border-radius: 8px; background: color-mix(in srgb, var(--danger) 10%, transparent); }
      details.sec { border-top: 1px solid var(--line); padding: 8px 0 2px; > summary { cursor: pointer; list-style: none; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); padding-bottom: 6px; &::-webkit-details-marker { display: none; } &::before { content: '▸ '; } }
        &[open] > summary::before { content: '▾ '; } .kv { padding-bottom: 8px; } }
      .lnk { display: inline-block; color: var(--accent); cursor: pointer; margin-bottom: 6px; } }
    .kv { display: grid; grid-template-columns: 88px minmax(0, 1fr); gap: 4px 8px; font-size: 12px; > span:nth-child(odd) { color: var(--muted); } span { overflow-wrap: anywhere; } }
    .xs { font-size: 11px; color: var(--muted); } .btns { display: flex; gap: 6px; margin-top: 10px; flex-wrap: wrap; }
    .tbl { padding: 4px 8px; } table { width: 100%; border-collapse: collapse; font-size: 12px; } td { padding: 4px 2px; border-bottom: 1px solid var(--line); cursor: pointer; } tr:last-child td { border: 0; } tr.on td { color: var(--accent); }
    .mr { display: flex; justify-content: space-between; font-size: 12px; } .meter { height: 6px; border-radius: 4px; background: var(--surface-2); overflow: hidden; margin: 4px 0 8px; i { display: block; height: 100%; background: var(--accent); } }
    .dock { border-top: 1px solid var(--line); background: var(--surface); display: grid; grid-template-rows: 5px 34px minmax(0, 1fr); min-height: 0; }
    .grip { cursor: ns-resize; background: transparent; &:hover { background: var(--accent-soft); } }
    .dtabs button { margin-left: 4px; } .hint2 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    /* every tab of the bottom panel: its search bar and its column headers stay while the rows scroll */
    .dock app-tv-bar { position: sticky; top: var(--tvtop, -6px); z-index: 3; display: block; background: var(--surface); padding-top: 6px; margin-top: -6px; }
    .dock .inv, .dock .trt { --tvtop: 0px; --tvbh: 33px; } .dock .inv app-tv-bar, .dock .trt app-tv-bar { padding-top: 0; margin-top: 0; }
    .dock .ev .evh { top: calc(var(--tvtop, -6px) + var(--tvbh, 38px)); }
    .dock app-tv-bar ~ table th, .dock app-tv-bar + table th, .dock app-tv-bar ~ * table th { top: calc(var(--tvtop, -6px) + var(--tvbh, 38px)) !important; z-index: 2; }
    .ev div { user-select: text; } .tail { user-select: text; }
    .dtabs { display: flex; align-items: center; gap: 2px; padding: 0 10px; border-bottom: 1px solid var(--line);
      a { padding: 6px 12px; color: var(--muted); font-weight: 500; cursor: pointer; } a.on { color: var(--text); box-shadow: inset 0 -2px var(--accent); }
      .cnt { margin-left: 6px; background: var(--danger); color: #fff; border-radius: 9px; padding: 0 6px; font-size: 11px; } .cnt.run { background: var(--accent); } .cnt.n { background: var(--surface-2); color: var(--muted); border: 1px solid var(--line); } }
    .ev { padding: 6px 14px; overflow: auto; div { display: grid; grid-template-columns: 74px 130px 130px 66px 84px 1fr; gap: 10px; padding: 2px 0; font-size: 12px; } .eh { display: flex; align-items: center; gap: 6px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--muted); i { width: 7px; height: 7px; border-radius: 50%; flex: none; } } .t { color: var(--muted); } b { cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      &.elg div { grid-template-columns: 92px 66px 130px 130px 1fr; } &.elg .tx { white-space: pre-wrap; font-family: var(--mono, monospace); font-size: 11.5px; }
      .evh { position: sticky; top: -6px; z-index: 1; background: var(--surface); color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: .04em; border-bottom: 1px solid var(--line); margin-bottom: 2px; }
      .by { font: 600 11px/18px var(--mono, monospace); letter-spacing: .03em; color: var(--text); opacity: .75; }
      .lv { font-weight: 600; font-size: 10.5px; line-height: 16px; letter-spacing: .04em; text-align: center; border-radius: 9px; padding: 1px 0; align-self: center; color: var(--muted); background: color-mix(in srgb, var(--muted) 14%, transparent); }
      .lv-ok .lv { color: var(--success, #1fa45a); background: color-mix(in srgb, var(--success, #1fa45a) 14%, transparent); } .lv-error .lv { color: var(--danger); background: color-mix(in srgb, var(--danger) 14%, transparent); } .lv-warn .lv { color: var(--warning, #e39b17); background: color-mix(in srgb, var(--warning, #e39b17) 14%, transparent); }
      .lv-error .tx { color: var(--danger); } }
    .tail { margin: 0; padding: 8px 14px; overflow: auto; font: 11.5px/1.45 var(--mono, monospace); white-space: pre-wrap; }
    .tailw { position: relative; min-height: 0; overflow: hidden; display: flex; cursor: text; .tail { flex: 1; } .typ { position: absolute; right: 14px; bottom: 10px; } }
    .dterm { position: relative; min-height: 0; overflow: hidden; padding: 4px 6px; display: flex; > * { flex: 1; min-width: 0; } }
  `],
})
export class LabWorkspace implements OnDestroy {
  readonly tab = input.required<TabView>();
  readonly visible = input(true);
  protected lab = inject(LabService);
  private backend = inject(Backend);
  protected tabs = inject(Tabs);
  protected ui = inject(Ui);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected tr = tr;
  protected BH = BH;
  protected q = '';
  protected emu = computed(() => this.tab().labKind === 'emu');
  protected st = computed(() => (this.emu() ? this.lab.emu() : this.lab.sim()));
  protected devs = computed(() => this.st()?.devices ?? []);
  protected links = computed(() => this.st()?.links ?? []);
  protected sel = signal('');
  /** The device panel's folding sections: Details open at first, the rest closed (a computer's Network too). */
  protected secs = signal<Record<string, boolean>>({});
  protected moveOpen = signal(false);
  /** The switch's sections in the side pane: one open at a time (Details at first), so a long topology keeps its room. */
  private static readonly SECS = ['details', 'res', 'net', 'runs', 'cab', 'ck'];
  /** The stopped switches only (not failed, booting or running ones): what Start All starts. */
  protected stoppedIds = computed(() => this.devs().filter(d => this.stateOf(d) === 'off').map(d => d.id));
  async startStopped() { const ids = this.stoppedIds(); if (ids.length) await this.lab.start(ids); }
  async stopAll() {
    const n = this.devs().filter(d => this.stateOf(d) !== 'off').length;
    const fast = this.emu() && !!this.st()?.fast;
    if (!(await this.ui.confirm(tr('Stop All'), tr('Stop all {0} switches that run or start now?', n) + (fast ? ' ' + tr('Fast start keeps their state, so Start resumes them in seconds.') : ''), tr('Stop All'), true))) return;
    await this.lab.stop([]);
  }
  /** The Appliances page (its views were the Images, Templates and On the Hosts pages). */
  protected isAppl = computed(() => ['images', 'templates', 'onhosts'].includes(this.page()));
  protected applStart = computed(() => (this.page() === 'templates' ? 'templates' : this.page() === 'onhosts' ? 'onhosts' : 'images') as 'images' | 'templates' | 'onhosts');
  protected isOpen(k: string) { const v = this.secs()[k]; return v === undefined ? k === 'details' : v; }
  protected setOpen(k: string, o: boolean) {
    if (this.isOpen(k) === o) return;
    this.secs.update(m => o ? Object.fromEntries(LabWorkspace.SECS.map(x => [x, x === k])) : { ...m, [k]: false });
  }
  /** A device's cables for its panel: its port, what is on the other end, and whether it is in a LAG. */
  protected cableRows(d: LabDevice) {
    return this.links().filter(k => k.a === d.id || k.b === d.id).map(k => k.a === d.id
      ? { port: k.aPort, peer: this.nameOf(k.b) + ' ' + k.bPort, lag: !!k.lagA } : { port: k.bPort, peer: this.nameOf(k.a) + ' ' + k.aPort, lag: !!k.lagB });
  }
  /** The devices of a multi-selection (two or more); sel is one device. */
  protected ms = signal<Set<string>>(new Set());
  protected band = signal<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  private bandStart: { x: number; y: number; add: boolean } | null = null;
  private bandMoved = false;
  private groupMoved = false;
  protected Math = Math;
  protected clearMs() { this.ms.set(new Set()); this.msX.set({ tp: new Set(), cloud: new Set(), hub: new Set() }); }
  /** Test ports, clouds and hubs in a rectangle selection (with the devices in ms). */
  protected msX = signal<{ tp: Set<string>; cloud: Set<string>; hub: Set<string> }>({ tp: new Set(), cloud: new Set(), hub: new Set() });
  protected msCount = computed(() => this.ms().size + this.msX().tp.size + this.msX().cloud.size + this.msX().hub.size);
  protected msText = computed(() => {
    const x = this.msX(), parts = [[this.ms().size, '{0} devices', '1 device'], [x.tp.size, '{0} test ports', '1 test port'], [x.hub.size, '{0} hubs or L2 switches', '1 hub or L2 switch'], [x.cloud.size, '{0} clouds', '1 cloud']] as [number, string, string][];
    return tr('{0} selected', parts.filter(p => p[0]).map(p => p[0] === 1 ? tr(p[2]) : tr(p[1], p[0])).join(', '));
  });
  protected selDev = computed(() => this.devs().find(d => d.id === this.sel()) ?? null);
  protected selLink = signal('');
  protected menu = signal<{ x: number; y: number; dev?: LabDevice; link?: LabLink; cloud?: string; tp?: EmuTester } | null>(null);
  protected selCloud = signal('');
  protected imgPick = signal(''); // Images opens on this image (from a switch's Configure)
  protected dock = signal<'events' | 'console' | 'inv' | 'clog' | 'log' | 'cap' | 'traffic' | 'cpu' | 'changes'>('events');
  protected caps = signal<EmuCapture[]>([]);
  protected capSel = signal('');
  protected capStarted = signal('');
  /** The packets of a capture with the shared search bar (ICMP, 10.0.0.1, LLDP …). */
  protected pktView = new TableView<EmuPacket>(() => this.packets(), [
    { key: 'no', label: '#', get: p => p.no, kind: 'num' },
    { key: 'src', label: 'Source', get: p => p.src },
    { key: 'dst', label: 'Destination', get: p => p.dst },
    { key: 'proto', label: 'Protocol', get: p => p.proto },
    { key: 'info', label: 'Info', get: p => p.info },
  ]);
  protected packets = signal<EmuPacket[]>([]);
  protected capsRunning = computed(() => this.caps().filter(c => c.running).length);
  protected capCur = computed(() => { const l = this.caps(); return l.find(c => c.key === this.capSel() && (!this.capStarted() || c.started === this.capStarted())) ?? null; });
  /** What the capture holds, per protocol and sender (control protocols first): one look shows which end sends LLDP, LACP, STP… */
  protected capSum = computed(() => {
    const m = new Map<string, { k: string; p: string; src: string; n: number }>();
    for (const p of this.packets()) { const k = p.proto + '|' + p.src; const x = m.get(k) ?? { k, p: p.proto, src: p.src, n: 0 }; x.n++; m.set(k, x); }
    const ctl = ['LLDP', 'LACP', 'STP', 'EDP', 'LLC', 'OSPF', 'VRRP', 'ARP'];
    return [...m.values()].sort((a, b) => ((ctl.indexOf(a.p) + 1 || 99) - (ctl.indexOf(b.p) + 1 || 99)) || b.n - a.n).slice(0, 14);
  });
  protected packetsShown = computed(() => this.pktView.rows());
  /** Newest first (kept on this computer), else oldest first and the table follows the newest while the user is at its end. */
  protected pktNewest = signal(((): boolean => { try { return localStorage.getItem('tw.cap.newest') === '1'; } catch { return false; } })());
  private pktFollow = true;
  private ptabEl = viewChild<ElementRef<HTMLElement>>('ptab');
  setNewest(on: boolean) { this.pktNewest.set(on); try { localStorage.setItem('tw.cap.newest', on ? '1' : '0'); } catch { /* not kept */ } this.pktView.sort.set([{ key: 'no', dir: on ? -1 : 1 }]); this.pktFollow = true; this.pktToNewest(); }
  /** At the newest end (bottom, or top when newest first): it keeps following; scrolled away: it stays. */
  pktScrolled(el: HTMLElement) { this.pktFollow = this.pktNewest() ? el.scrollTop < 30 : el.scrollHeight - el.scrollTop - el.clientHeight < 30; }
  private pktToNewest() { setTimeout(() => { const el = this.ptabEl()?.nativeElement; if (el && this.pktFollow) el.scrollTop = this.pktNewest() ? 0 : el.scrollHeight; }); }
  private pktFollowFx = effect(() => { this.packetsShown(); untracked(() => this.pktToNewest()); });
  /** The running capture on a cable (at either end). */
  capOf(k: LabLink) { const p = this.caps().find(c => c.running && (c.vm === k.a && c.port === k.aPort || c.vm === k.b && c.port === k.bPort)); return p ?? null; }
  private capTick = 0;
  /** The packet shown below the list, the ticked ones, and the one in a window. */
  protected pktNo = signal(0);
  private pktOrder = this.pktNewest() && this.pktView.sort.set([{ key: 'no', dir: -1 }]); // the order kept from last time
  protected pkt = signal<EmuPacketDetail | null>(null);
  protected pktChk = signal(new Set<number>());
  protected pktWin = signal(0);
  private pktOf = '';
  private pktReset(file: string) { if (file === this.pktOf) return; this.pktOf = file; this.pktNo.set(0); this.pkt.set(null); this.pktChk.set(new Set()); this.pktWin.set(0); }
  async pktClick(no: number, ev: MouseEvent) {
    if (ev.metaKey || ev.ctrlKey) { this.chk(no); return; }
    if (ev.shiftKey && this.pktNo()) { const a = Math.min(no, this.pktNo()), b = Math.max(no, this.pktNo()); this.pktChk.set(new Set(this.packetsShown().filter(p => p.no >= a && p.no <= b).map(p => p.no))); return; }
    this.pktNo.set(no); const c = this.capCur(); if (!c) return;
    try { const d = await this.backend.emuCapturePacket(c.file, no); if (this.pktNo() === no) this.pkt.set(d); } catch (e) { this.ui.error(e); }
  }
  chk(no: number) { this.pktChk.update(s => { const n = new Set(s); if (n.has(no)) n.delete(no); else n.add(no); return n; }); }
  chkAll(on: boolean) { this.pktChk.set(on ? new Set(this.packetsShown().map(p => p.no)) : new Set()); }
  async copyPkts() { const s = this.pktChk(); try { await navigator.clipboard.writeText(this.packets().filter(p => s.has(p.no)).map(p => [p.no, p.time.toFixed(3), p.src, p.dst, p.proto, p.len, p.info].join('\t')).join('\n')); this.ui.toast(tr('Copied'), 'success'); } catch (e) { this.ui.error(e); } }
  async savePkts(c: EmuCapture) {
    try { const f = await this.backend.chooseSaveFile(tr('Save the Packets'), (c.file.split('/').pop() || 'capture.pcap').replace(/\.pcap$/, '') + '-selected.pcap', [{ displayName: 'pcap', pattern: '*.pcap' }]); if (!f) return;
      await this.backend.emuCaptureSavePackets(c.file, [...this.pktChk()].sort((a, b) => a - b), f); this.ui.toast(tr('Saved'), 'success'); } catch (e) { this.ui.error(e); }
  }
  async loadCaps() { try { this.caps.set((await this.backend.emuCaptures()) ?? []); if (!this.capSel() && this.caps().length) this.capSel.set(this.caps()[0].key); await this.loadPackets(); } catch { /* none */ } }
  async loadPackets() { const c = this.capCur(); this.pktReset(c?.file ?? ''); if (!c) { this.packets.set([]); return; } try { this.packets.set((await this.backend.emuCapturePackets(c.file, 2000)) ?? []); } catch (e) { this.packets.set([]); void e; } }
  async startCap(k: LabLink) { try { this.caps.set((await this.backend.emuCaptureStart(k.a, k.aPort)) ?? []); const c = this.caps().find(x => x.running && x.vm === k.a && x.port === k.aPort); if (c) { this.capSel.set(c.key); this.capStarted.set(c.started); } this.dock.set('cap'); await this.loadPackets(); } catch (e) { this.ui.error(e); } }
  mgmtCap(d: LabDevice) { return this.caps().find(c => c.running && c.vm === d.id && c.port === 'mgmt') ?? null; }
  async startCapMgmt(d: LabDevice) { try { this.caps.set((await this.backend.emuCaptureStart(d.id, 'mgmt')) ?? []); const c = this.mgmtCap(d); if (c) { this.capSel.set(c.key); this.capStarted.set(c.started); } this.dock.set('cap'); await this.loadPackets(); } catch (e) { this.ui.error(e); } }
  // ---- traffic generator
  protected traf = signal<EmuTrafficView | null>(null);
  protected sEd = signal<EmuStream | null>(null);
  /** The test port editor: a new one (vm, port), or one that exists (id, its name and where it is). */
  protected tEd = signal<{ id?: string; name?: string; where?: string; on?: 'switch' | 'nic'; host?: string; nic?: string; nics?: EmuHostNIC[]; cabled?: string; ext?: boolean; vm: string; port: string; ip: string; gw: string; vlan?: number | null; ip6?: string; groups?: string; lldp?: boolean; speed?: number | null; lag?: string; lacpFast?: boolean; lacpUp?: string; neighbor?: string; free: string[];
    cn?: number | null; cRate?: number | null; cDhcp?: boolean; c6?: boolean; cGroups?: string; xMethod?: '' | 'md5' | 'peap'; xUser?: string; xPass?: string; clientState?: EmuClientState | null;
    stpMode?: '' | 'stp' | 'rstp'; stpPrio?: number; stpState?: EmuSTPState | null;
    vVer?: 0 | 2 | 3; vId?: number | null; vPrio?: number | null; vIp?: string; vInt?: number | null; vPre?: boolean; vrrpState?: EmuVRRPState | null;
    bOn?: boolean; bPeer?: string; bTx?: number | null; bMult?: number | null; bfdState?: EmuBFDState | null } | null>(null);
  protected readonly stpPrios = Array.from({ length: 16 }, (_, i) => i * 4096);
  protected radOpen = signal(false);
  protected cliOpen = signal<{ name: string; st: EmuClientState } | null>(null);
  protected tpAt = signal<Record<string, { x: number; y: number }>>({});
  protected readonly kinds: EmuStream['kind'][] = ['udp', 'icmp', 'tcp', 'session', 'arp', 'raw', 'custom', 'pcap'];
  protected readonly badFrames = BAD_FRAMES;
  protected badName(k: string) { return tr(BAD_FRAMES.find(b => b.k === k)?.name ?? k); }
  protected setFuzz(e: EmuStream, k: 'from' | 'to' | 'seed', v: number | null) {
    const z = { from: e.fuzz?.from ?? 14, to: e.fuzz?.to ?? 0, seed: e.fuzz?.seed ?? 1, [k]: v === null || v === undefined || (v as unknown) === '' ? (k === 'from' ? null : 0) : +v };
    e.fuzz = z.from === null ? null : { from: z.from, to: z.to, seed: z.seed };
  }
  protected libOpen = signal(false);
  protected engOpen = signal(false);
  protected quickOpen = signal<QuickKey | null>(null);
  protected screenDev = signal<LabDevice | null>(null);
  protected palOpen = signal(false);
  // ---- hubs and L2 switches ----
  protected readonly builtins = [
    { k: 'pc' as const, name: 'PC', sub: 'Linux computer · ping, iperf3', tip: 'A Linux computer (Alpine first): Termwright logs in, names it and installs iperf3. Drag it onto the canvas, or double-click', c: 'var(--s1)' },
    { k: 'switch' as const, name: 'L2 Switch', sub: '8-24 ports · mgmt · console', tip: 'An L2 switch: 8-24 ports, VLANs (access and trunk), a management address and a command line on its console. Drag it onto the canvas, or double-click', c: 'var(--s7)' },
    { k: 'hub' as const, name: 'Hub', sub: '8 ports · every frame to every port', tip: 'A hub: 8 ports, no management; what comes in on a port goes out of every other one. Drag it onto the canvas, or double-click', c: 'var(--s3)' },
    { k: 'server' as const, name: 'Server', sub: 'HTTP · FTP · TFTP · DHCP', tip: 'A Linux server (Alpine): HTTP, FTP and TFTP from one shared folder, DHCP on its port 1, SSH/SFTP for files from this computer. The first one becomes the Server image. Drag it onto the canvas, or double-click', c: '#8b6cf0' },
    { k: 'cloud' as const, name: 'Cloud', sub: 'the host’s network · 1-8 ports', tip: 'The host’s network: switch ports cabled to it are on it. One cloud per host, 1-8 ports. Drag it onto the canvas, or double-click', c: 'var(--cloudc)' }];
  protected hubDrag: 'hub' | 'switch' | 'pc' | 'server' | 'cloud' | null = null;
  /** A built-in node from the palette: a PC, an L2 switch, a hub or the host's cloud. */
  async addBuiltin(k: 'hub' | 'switch' | 'pc' | 'server' | 'cloud', at: { x: number; y: number } | null) {
    if (k === 'hub' || k === 'switch') { await this.addHub(k, at); return; }
    if (k === 'cloud') {
      this.addCloud();
      const d = this.selDev(), h = (d && this.hostOfDev(d)) || this.st()?.host || '';
      if (at) { this.cloudAt.set({ ...this.cloudAt(), [h]: at }); try { localStorage.setItem('tw.cloudAt', JSON.stringify(this.cloudAt())); } catch { /* per viewer only */ } }
      this.sel.set(''); this.selHub.set(''); this.selCloud.set(h); return;
    }
    const before = new Set(this.devs().map(d => d.id));
    try {
      if (k === 'server') await this.backend.emuAddServer('', false); else await this.backend.emuAddComputer('', false);
      await this.lab.refresh();
      const nd = this.devs().find(d => !before.has(d.id));
      if (nd && at) this.lab.place(nd.id, at.x, at.y);
      if (nd) this.select(nd);
    } catch (e) { this.ui.error(e); }
  }
  protected selHubV = computed(() => this.st()?.hubs?.find(h => h.id === this.selHub()) ?? null);
  protected selCloudV = computed(() => this.clouds().find(c => c.host === this.selCloud()) ?? null);
  protected hubDet = signal<LabHubDetail | null>(null);
  protected hubMacs = signal(false);
  protected hubAll = signal(false);
  protected mgmtEd = signal(false);
  protected mgmtIp = ''; protected mgmtVlan = 1;
  protected portEd = signal<{ at: number; mode: 'access' | 'trunk'; vlan: number | null; vlans: string } | null>(null);
  private hubTimer?: ReturnType<typeof setInterval>;
  // the Lab menu: Overview, Traffic Generator, Appliances, KVM Hosts
  private gotoFx = effect(() => {
    const g = this.lab.goto();
    if (!g || g.kind !== (this.emu() ? 'emu' : 'sim')) return;
    untracked(() => {
      this.lab.goto.set(null);
      if (g.page === 'traffic') this.openTraffic();
      else this.page.set(g.page === 'appliances' ? 'images' : g.page);
    });
  });
  private hubWatch = effect(() => {
    const id = this.selHub(); clearInterval(this.hubTimer); this.hubDet.set(null); this.hubAll.set(false); this.portEd.set(null); this.mgmtEd.set(false); this.hubMacs.set(false);
    if (!id || !this.emu()) return;
    const load = async () => { try { const d = await this.backend.emuHubDetail(id); if (this.selHub() === id) this.hubDet.set(d); } catch { /* next time */ } };
    void load(); this.hubTimer = setInterval(() => void load(), 4000);
  });
  pickHub(id: string, ev: MouseEvent) { ev.stopPropagation(); this.sel.set(''); this.selCloud.set(''); this.selLink.set(''); this.ms.set(new Set()); this.selHub.set(id); this.hubPort = { vm: '', port: '' }; }
  /** The ports of a hub as its panel lists them: the used and configured ones, long runs of free ones as … */
  hubRows(h: LabHub) {
    const rows: { at: number; to: string; vlan: string; up: boolean; leg: LabHub['legs'][number] | null; gap?: boolean }[] = [];
    const cfg = this.hubDet()?.cfg ?? h.cfg;
    const vlanOf = (at: number) => { const c = cfg?.ports?.[String(at)]; if (!c || c.mode === 'access') return 'access ' + (c?.vlan || 1); return 'trunk ' + ((c.vlans ?? []).join(',') || '-') + (c.vlan ? ' · native ' + c.vlan : ''); };
    const all = Array.from({ length: h.ports }, (_, i) => i + 1).map(at => { const leg = h.legs.find(g => g.at === at) ?? null; const d = leg ? this.devs().find(x => x.id === leg.vm) : null; return { at, to: leg ? leg.name + ' ' + (leg.portName || leg.port) : '', vlan: h.kind === 'switch' ? vlanOf(at) : '', up: !!d?.running, leg, plain: !leg && (!cfg?.ports?.[String(at)]) }; });
    for (let i = 0; i < all.length; i++) {
      const r = all[i];
      if (!this.hubAll() && r.plain && i > 0 && all[i - 1].plain) { // a run of free, plain ports: one row, then …
        let j = i; while (j < all.length && all[j].plain) j++;
        if (j - i >= 2) { rows.push({ ...all[i], gap: true }); i = j - 1; continue; }
      }
      rows.push(r);
    }
    return rows;
  }
  hubOpen(path?: string) { if (path) void this.tabs.openSession(path); }
  async hubPorts(h: LabHub, n: number) { if (n < 8 || n > 24) return; try { this.lab.emu.set(await this.backend.emuHubSetPorts(h.id, n)); } catch (e) { this.ui.error(e); } }
  editMgmt(h: LabHub) { this.mgmtIp = h.cfg?.mgmtIp ?? ''; this.mgmtVlan = h.cfg?.mgmtVlan || 1; this.mgmtEd.set(true); }
  async saveMgmt(h: LabHub) { try { this.lab.emu.set(await this.backend.emuHubSetMgmt(h.id, this.mgmtIp.trim(), +this.mgmtVlan || 1)); this.mgmtEd.set(false); } catch (e) { this.ui.error(e); } }
  editPort(h: LabHub, at: number) { const c = (this.hubDet()?.cfg ?? h.cfg)?.ports?.[String(at)]; this.portEd.set({ at, mode: c?.mode ?? 'access', vlan: c ? (c.vlan ?? null) : 1, vlans: (c?.vlans ?? []).join(',') }); }
  portMode(m: 'access' | 'trunk') { const e = this.portEd(); if (e) this.portEd.set({ ...e, mode: m, vlan: m === 'trunk' ? null : (e.vlan || 1) }); }
  async savePort(h: LabHub) {
    const e = this.portEd(); if (!e) return;
    const vlans = e.vlans.split(/[\s,]+/).filter(Boolean).flatMap(x => { const m = /^(\d+)-(\d+)$/.exec(x); return m ? Array.from({ length: Math.max(0, +m[2] - +m[1] + 1) }, (_, i) => +m[1] + i) : [+x]; }).filter(x => x > 0);
    try { this.lab.emu.set(await this.backend.emuHubPortSet(h.id, e.at, e.mode, +(e.vlan ?? 0) || 0, vlans)); this.portEd.set(null); } catch (err) { this.ui.error(err); }
  }
  async cloudPorts(c: { host: string }, n: number) { if (n < 1 || n > 8) return; try { this.lab.emu.set(await this.backend.emuSetCloudPorts(c.host, n)); } catch (e) { this.ui.error(e); } }
  cloudFree(c: { links: unknown[]; ports: number }) { return Array.from({ length: Math.max(0, c.ports - c.links.length) }, (_, i) => c.links.length + i + 1); }
  protected selHub = signal('');
  protected hubPort = { vm: '', port: '' };
  protected hubFreePorts = signal<string[]>([]);
  protected hubLive = signal<Record<string, { x: number; y: number }>>({});
  protected hubs = computed(() => (this.st()?.hubs ?? []).map((h, i) => {
    this.moved();
    const at = this.hubLive()[h.id] ?? (h.x || h.y ? { x: h.x, y: h.y } : { x: 200 + 180 * i, y: 120 });
    const legs = h.legs.map(g => { const d = this.devs().find(x => x.id === g.vm); if (!d) return null; const p = this.pos(d); return { key: g.vm + ':' + g.port, dx: p.x, dy: p.y, lx: p.x + (at.x - p.x) * 0.3, ly: p.y + (at.y - p.y) * 0.3, port: g.portName || String(g.port), where: g.name + ' ' + (g.portName || g.port) + ' · ' + h.name }; }).filter(x => !!x);
    return { h, x: at.x, y: at.y, c: h.kind === 'switch' ? 'var(--s7)' : 'var(--s3)', legs };
  }));
  async addHub(kind: 'hub' | 'switch', at: { x: number; y: number } | null) {
    const cv = document.querySelector('app-lab-workspace .cv') as HTMLElement | null, z = this.zoom();
    const p = at ?? { x: Math.round(cv ? (cv.scrollLeft + cv.clientWidth / 2) / z : 400), y: Math.round(cv ? (cv.scrollTop + cv.clientHeight / 2) / z : 300) };
    try { const v = await this.backend.emuHubAdd(kind, '', p.x, p.y); this.lab.emu.set(v); const h = (v.hubs ?? [])[(v.hubs ?? []).length - 1]; if (h) { this.selHub.set(h.id); this.hubPort = { vm: '', port: '' }; } } catch (e) { this.ui.error(e); }
  }
  async hubFree(vm: string) { this.hubPort.port = ''; this.hubFreePorts.set(vm ? (await this.backend.emuFreePorts(vm).catch(() => null)) ?? [] : []); }
  async hubOn(h: LabHub) { try { this.lab.emu.set(await this.backend.emuHubConnect(h.id, this.hubPort.vm, this.hubPort.port)); await this.hubFree(this.hubPort.vm); } catch (e) { this.ui.error(e); } }
  async hubOff(h: LabHub, vm: string, port: number) { try { this.lab.emu.set(await this.backend.emuHubDisconnect(h.id, vm, port)); } catch (e) { this.ui.error(e); } }
  async renameHub(h: LabHub, name: string) { try { this.lab.emu.set(await this.backend.emuHubSet(h.id, name, h.x, h.y)); } catch (e) { this.ui.error(e); } }
  async removeHub(h: LabHub) {
    if (h.legs.length && !(await this.ui.confirm(tr('Remove {0}?', h.name), tr('Its {0} ports come off it.', h.legs.length)))) return;
    try { this.lab.emu.set(await this.backend.emuHubRemove(h.id)); this.selHub.set(''); } catch (e) { this.ui.error(e); }
  }
  hubGrab(ev: PointerEvent, h: LabHub) {
    if (this.linkMode() || ev.button !== 0) return;
    ev.stopPropagation();
    const c = this.hubs().find(x => x.h.id === h.id); if (!c) return;
    const x0 = ev.clientX, y0 = ev.clientY, z = this.zoom();
    let at = { x: c.x, y: c.y };
    const mv = (e: PointerEvent) => { at = { x: Math.round(c.x + (e.clientX - x0) / z), y: Math.round(c.y + (e.clientY - y0) / z) }; this.hubLive.set({ ...this.hubLive(), [h.id]: at }); };
    const up = async () => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
      if (at.x !== c.x || at.y !== c.y) { try { this.lab.emu.set(await this.backend.emuHubSet(h.id, '', at.x, at.y)); } catch (e) { this.ui.error(e); } }
      const live = { ...this.hubLive() }; delete live[h.id]; this.hubLive.set(live);
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  protected ovHosts = computed(() => ({ '': this.hname(this.st()?.host ?? '') || '-' }));
  // ---- notes and areas on the canvas ----
  protected selNote = signal('');
  protected editNote = signal('');
  protected noteDraft = '';
  private noteLive = signal<Record<string, { x: number; y: number; w: number; h: number }>>({});
  protected notesOf(kind: 'note' | 'area') { return (this.st()?.notes ?? []).filter(n => n.kind === kind); }
  protected noteAt(n: LabNote) { return this.noteLive()[n.id] ?? n; }
  protected noteColor(n: LabNote) { return 'var(--s' + ((n.color ?? (n.kind === 'note' ? 3 : 0)) + 1) + ')'; }
  private async saveNote(n: LabNote) { try { const v = await this.backend.emuNoteSave(n); this.lab.emu.set(v); } catch (e) { this.ui.error(e); } }
  async addNote(kind: 'note' | 'area') {
    this.page.set('');
    const cv = document.querySelector('app-lab-workspace .cv') as HTMLElement | null, z = this.zoom();
    const cx = cv ? (cv.scrollLeft + cv.clientWidth / 2) / z : 400, cy = cv ? (cv.scrollTop + cv.clientHeight / 2) / z : 300;
    const w = kind === 'area' ? 420 : 220, h = kind === 'area' ? 280 : 120;
    try {
      const v = await this.backend.emuNoteSave({ id: '', kind, text: kind === 'area' ? tr('Area') : '', x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h, color: kind === 'note' ? 3 : 0 });
      this.lab.emu.set(v);
      const made = (v.notes ?? [])[(v.notes ?? []).length - 1];
      if (made) { this.selNote.set(made.id); this.editNote.set(made.id); this.noteDraft = made.text; }
    } catch (e) { this.ui.error(e); }
  }
  noteGrab(ev: PointerEvent, n: LabNote, mode: 'move' | 'size') {
    if (ev.button !== 0 || this.editNote() === n.id && mode === 'move' && (ev.target as HTMLElement).closest('input')) return;
    ev.stopPropagation(); ev.preventDefault();
    if (this.editNote() && this.editNote() !== n.id || mode === 'size') this.endNoteEdit();
    this.selNote.set(n.id);
    const x0 = ev.clientX, y0 = ev.clientY, z = this.zoom(), g = this.showGrid() ? this.GRID : 1;
    const snap = (v: number) => Math.round(v / g) * g;
    let at = { x: n.x, y: n.y, w: n.w, h: n.h };
    const mv = (e: PointerEvent) => {
      const dx = (e.clientX - x0) / z, dy = (e.clientY - y0) / z;
      at = mode === 'move' ? { ...at, x: snap(n.x + dx), y: snap(n.y + dy) } : { ...at, w: Math.max(80, snap(n.w + dx)), h: Math.max(40, snap(n.h + dy)) };
      this.noteLive.set({ ...this.noteLive(), [n.id]: at });
    };
    const up = async () => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
      if (at.x !== n.x || at.y !== n.y || at.w !== n.w || at.h !== n.h) await this.saveNote({ ...n, ...at });
      const live = { ...this.noteLive() }; delete live[n.id]; this.noteLive.set(live);
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  /** Ends writing a note or an area's name, keeping what was written. */
  private endNoteEdit() { const n = (this.st()?.notes ?? []).find(x => x.id === this.editNote()); if (n) void this.saveNoteText(n); else this.editNote.set(''); }
  async saveNoteText(n: LabNote) { if (this.editNote() !== n.id) return; this.editNote.set(''); if (this.noteDraft !== n.text) await this.saveNote({ ...n, text: this.noteDraft }); }
  async setNoteColor(n: LabNote, c: number) { await this.saveNote({ ...n, color: c }); }
  async delNote(n: LabNote) { try { this.lab.emu.set(await this.backend.emuNoteRemove(n.id)); this.selNote.set(''); } catch (e) { this.ui.error(e); } }
  protected ovAct(what: OverviewAct, d: LabDevice) {
    switch (what) {
      case 'select': this.page.set(''); this.select(d); break;
      case 'console': this.console(d); break;
      case 'screen': this.screenDev.set(d); break;
      case 'restart': void this.lab.restart([d.id]); break;
      case 'start': void this.lab.start([d.id]); break;
      case 'stop': void this.lab.stop([d.id]); break;
    }
  }
  /** The command palette's commands: pages, the lab's actions, and each device and what can be done to it. */
  protected palCmds = computed<PaletteCmd[]>(() => {
    const go = (p: '' | 'overview' | 'traffic' | 'hosts' | 'images' | 'templates') => () => (p === 'traffic' ? this.openTraffic() : this.page.set(p));
    const cmds: PaletteCmd[] = [
      { id: 'p-canvas', label: tr('Canvas'), group: 'Pages', run: go('') }, { id: 'p-ov', label: tr('Overview'), group: 'Pages', run: go('overview') },
      { id: 'p-traf', label: tr('Traffic'), group: 'Pages', run: go('traffic') }, { id: 'p-hosts', label: tr('Hosts'), group: 'Pages', run: go('hosts') },
      { id: 'p-app', label: tr('Appliances'), group: 'Pages', run: go('images') }, { id: 'p-img', label: tr('Images'), group: 'Pages', run: go('images') }, { id: 'p-tpl', label: tr('Templates'), group: 'Pages', run: go('templates') },
      { id: 'a-start', label: tr('Start All'), group: 'Lab', run: () => void this.startStopped() },
      { id: 'a-note', label: tr('Add a Note'), group: 'Lab', run: () => void this.addNote('note') }, { id: 'a-area', label: tr('Add an Area'), group: 'Lab', run: () => void this.addNote('area') },
      { id: 'a-stream', label: tr('New Stream'), group: 'Traffic', run: () => { this.openTraffic(); setTimeout(() => this.newStream(), 300); } },
      { id: 'a-lib', label: tr('Test library'), group: 'Traffic', run: () => { this.openTraffic(); this.libOpen.set(true); } },
      { id: 'a-chg', label: tr('Changes'), hint: tr('what Claude and the API changed, with Revert'), group: 'Lab', run: () => { this.page.set(''); this.dock.set('changes'); void this.loadChanges(); } },
      { id: 'a-ev', label: tr('Events'), group: 'Lab', run: () => { this.page.set(''); this.dock.set('events'); } },
    ];
    for (const d of this.devs()) {
      cmds.push({ id: 'd-' + d.id, label: d.hostname, hint: [d.model, (d.mgmtIp || '').split('/')[0], tr(d.running ? 'running' : 'stopped')].filter(Boolean).join(' · '), group: 'Devices', run: () => { this.page.set(''); this.select(d); } });
      if (d.running) {
        cmds.push({ id: 'c-' + d.id, label: tr('Console') + ' · ' + d.hostname, group: 'Device actions', run: () => this.console(d) },
          { id: 's-' + d.id, label: tr('Screen…') + ' · ' + d.hostname, group: 'Device actions', run: () => this.screenDev.set(d) },
          { id: 'k-' + d.id, label: tr('Checkpoint Now') + ' · ' + d.hostname, group: 'Device actions', run: () => void this.lab.checkpoint(d.id) },
          { id: 'r-' + d.id, label: tr('Restart') + ' · ' + d.hostname, group: 'Device actions', run: () => void this.lab.restart([d.id]) });
      } else cmds.push({ id: 'g-' + d.id, label: tr('Start') + ' · ' + d.hostname, group: 'Device actions', run: () => void this.lab.start([d.id]) });
    }
    return cmds;
  });
  protected hm(at: string) { const d = new Date(at); if (isNaN(+d)) return at; return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  /** A session stream's settings (made when the type is chosen). */
  protected sessOf(e: EmuStream) { return e.session ??= { dport: 80, count: 1000, concurrent: 100, rate: 100, req: 1000, resp: 10000, hold: 0, expect: '' }; }
  protected setKind(e: EmuStream, k: EmuStream['kind']) { if (k === 'pcap' && e.kind !== 'pcap' && e.seconds === 30 && !e.id) e.seconds = 0; e.kind = k; }
  protected fileName(p: string) { return p.split(/[\\/]/).pop() ?? p; }
  async choosePcap(e: EmuStream) { try { const p = await this.backend.chooseOpenFile(tr('The capture to replay'), [{ displayName: 'pcap', pattern: '*.pcap;*.cap;*.dmp' }]); if (p) { e.pcap = p; e.pcapId = ''; e.pcapFrames = 0; this.sEd.set({ ...e }); } } catch (err) { this.ui.error(err); } }
  private trafTimer: ReturnType<typeof setInterval> | null = null;
  private trafTick = 0;
  private chTick = 0;
  async loadTraf() {
    try { this.traf.set(await this.backend.emuTraffic()); } catch { /* no lab */ }
    const run = !!this.traf()?.running;
    if (run && !this.trafTimer) this.trafTimer = setInterval(() => void this.loadTraf(), 1000);
    if (!run && this.trafTimer) { clearInterval(this.trafTimer); this.trafTimer = null; }
  }
  resOf(id: string): EmuStreamResult | undefined { return this.traf()?.results?.find(r => r.id === id); }
  tpName(id: string) { return this.traf()?.testers.find(t => t.id === id)?.name ?? '?'; }
  tpWhere(t: EmuTester) {
    const cab = t.cabled ? ' → ' + t.cabled : '';
    if (t.nic) return t.nic + ' · ' + this.hname(t.host ?? '') + cab;
    if (t.trex) return 'TRex · ' + tr('port {0}', t.trex.split('/')[1] ?? '') + cab;
    const d = this.devs().find(x => x.id === t.vm); return (d?.hostname ?? '?') + ' · ' + tr('port {0}', t.portName || t.port);
  }
  /** The hosts whose network cards can be test ports. */
  protected nicHosts = computed(() => { const v = this.st(); return [...new Set([v?.host ?? '', ...(v?.hosts ?? []).map(h => h.session)].filter(h => !!h && h !== LOCAL_HOST))]; });
  /** A new test port goes on a switch port or a host's network card. */
  async tpOn(on: 'switch' | 'nic') {
    const t = this.tEd(); if (!t) return;
    this.tEd.set({ ...t, on });
    if (on === 'nic' && !t.nics) await this.tpHost(t.host || this.nicHosts()[0] || '');
  }
  async tpHost(host: string) {
    let nics: EmuHostNIC[] = [];
    try { nics = host ? (await this.backend.emuHostNICs(host)) ?? [] : []; } catch (e) { this.ui.error(e); }
    const t = this.tEd(); if (t) this.tEd.set({ ...t, host, nics, nic: nics.find(n => !n.used)?.name ?? '', ip: t.ip || `10.10.0.${(this.traf()?.testers.length ?? 0) + 1}/24` });
  }
  /** The test ports on the canvas: under their switch unless moved. */
  protected tps = computed(() => {
    const out: { t: EmuTester; x: number; y: number; dx: number; dy: number; lx: number; ly: number; port: string; where: string }[] = [];
    const per: Record<string, number> = {};
    this.moved();
    for (const t of this.traf()?.testers ?? []) {
      const d = this.devs().find(x => x.id === t.vm); if (!d) continue;
      const p = this.pos(d), k = per[t.vm] = (per[t.vm] ?? -1) + 1;
      const at = this.tpAt()[t.id] ?? (t.x || t.y ? { x: t.x!, y: t.y! } : { x: p.x - 70 + 140 * (k % 2), y: p.y + 150 + 60 * Math.floor(k / 2) });
      const port = t.portName || String(t.port);
      out.push({ t, x: at.x, y: at.y, dx: p.x, dy: p.y, lx: p.x + (at.x - p.x) * 0.35, ly: p.y + (at.y - p.y) * 0.35, port, where: d.hostname + ' ' + port });
    }
    return out;
  });
  tpGrab(ev: PointerEvent, t: EmuTester) {
    if (this.linkMode() || ev.button !== 0) return;
    ev.stopPropagation();
    const c = this.tps().find(x => x.t.id === t.id); if (!c) return;
    const x0 = ev.clientX, y0 = ev.clientY, z = this.zoom();
    let at = { x: c.x, y: c.y };
    const mv = (e: PointerEvent) => { at = { x: Math.round(c.x + (e.clientX - x0) / z), y: Math.round(c.y + (e.clientY - y0) / z) }; this.tpAt.set({ ...this.tpAt(), [t.id]: at }); };
    const up = async () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); if (at.x !== c.x || at.y !== c.y) { try { this.traf.set(await this.backend.emuTesterSet({ ...t, x: at.x, y: at.y })); } catch (e) { this.ui.error(e); } } };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  tpMenuOpen(t: EmuTester, ev: MouseEvent) { ev.preventDefault(); ev.stopPropagation(); this.menu.set({ ...this.menuAt(ev), tp: t }); }
  cloudMenu(h: string, ev: MouseEvent) { ev.preventDefault(); ev.stopPropagation(); this.selCloud.set(h); this.menu.set({ ...this.menuAt(ev), cloud: h }); }
  async takeOff(id: string, port: string) { const d = this.devs().find(x => x.id === id); if (d) await this.setUplink(d, port, false); }
  /** Remove a cloud: the ports on it come off the host's network (at their next restart). */
  async removeCloud(h: string) {
    const c = this.clouds().find(x => x.host === h); if (!c) return;
    if (c.links.length && !(await this.ui.confirm(tr('Remove the Cloud?'), tr('{0} come off the host’s network when their switches restart.', c.links.map(u => u.name + ' ' + u.port).join(', ')), tr('Remove')))) return;
    for (const u of c.links) { const d = this.devs().find(x => x.id === u.dev); if (d) { try { await this.backend.emuSetUplink(d.id, u.port, false); } catch (e) { this.ui.error(e); return; } } }
    const on = new Set(this.cloudOn()); on.delete(h); this.cloudOn.set(on); this.selCloud.set('');
    try { localStorage.setItem('tw.clouds', JSON.stringify([...on])); } catch { /* per viewer only */ }
    await this.lab.refresh();
  }
  async tpRemove(t: EmuTester) {
    if (!(await this.ui.confirm(tr('Remove {0}?', t.name), tr('Its streams go too.'), tr('Remove')))) return;
    try { this.traf.set(await this.backend.emuTesterRemove(t.id)); } catch (e) { this.ui.error(e); }
  }
  async qemuCmd(d: LabDevice) {
    try { const c = await this.backend.emuQemuCommand(d.id); try { await navigator.clipboard.writeText(c); } catch { /* shown anyway */ } await this.ui.confirm(tr('QEMU Command Line: {0} (copied)', d.hostname), c, tr('OK')); } catch (e) { this.ui.error(e); }
  }
  async linkCheck(d: LabDevice) {
    this.ui.toast(tr('Watching the network cards of {0} in QEMU for 30 s…', d.hostname));
    try { const r = await this.backend.emuLinkCheck(d.id, 30); await this.ui.confirm(tr('Link Check: {0}', d.hostname), r, tr('OK')); } catch (e) { this.ui.error(e); }
  }
  async newTester(d?: LabDevice) {
    this.dock.set('traffic'); this.sEd.set(null); void this.loadTraf();
    const dev = d ?? this.selDev() ?? this.devs()[0];
    if (!dev && !this.nicHosts().length) { this.ui.toast(tr('Add a switch first')); return; }
    this.tEd.set({ vm: dev?.id ?? '', port: '', ip: '', gw: '', ip6: '', groups: '', lldp: true, free: [], on: dev ? 'switch' : 'nic' });
    if (dev) await this.tpSwitch(dev.id); else await this.tpOn('nic');
  }
  async tpSwitch(id: string) {
    let free: string[] = [];
    try { free = (await this.backend.emuFreePorts(id)) ?? []; } catch { /* none */ }
    const n = (this.traf()?.testers.length ?? 0) + 1;
    const t = this.tEd(); if (t) this.tEd.set({ ...t, vm: id, free, port: free[0] ?? '', ip: t.ip || `10.10.0.${n}/24` });
  }
  /** A test port's addresses as shown: fixed, or what it got by DHCP and SLAAC. */
  tpAddr(t: EmuTester) {
    const v4 = t.dhcp ? 'DHCP ' + (t.lease ? t.lease.split(' ')[0] : tr('(waiting)')) : t.ip ?? '';
    const v6 = t.slaac ? 'SLAAC ' + (t.lease6 || tr('(waiting)')) : t.ip6 ?? '';
    return [v4, v6].filter(Boolean).join(' · ');
  }
  /** Opens a test port's settings (a click on it on the canvas, or its card on the Traffic page). */
  editTester(x: EmuTester) {
    this.sEd.set(null);
    if (this.page() !== 'traffic') this.dock.set('traffic');
    void this.loadTraf();
    this.tEd.set({ id: x.id, name: x.name, where: this.tpWhere(x), ext: !!(x.nic || x.trex), cabled: x.cabled ?? '', vm: x.vm, port: String(x.port), ip: x.dhcp ? 'dhcp' : x.ip ?? '', gw: x.gw ?? '', vlan: x.vlan || null, ip6: x.slaac ? 'slaac' : x.ip6 ?? '', groups: (x.groups ?? []).join(', '), lldp: x.lldp !== false, speed: x.speed || null, lag: x.lag ?? '', lacpFast: !!x.lacpFast, lacpUp: x.lacpUp, neighbor: x.neighbor, free: [],
      cn: x.clients?.n || null, cRate: x.clients?.rate || null, cDhcp: !!x.clients?.dhcp, c6: !!x.clients?.dhcp6, cGroups: (x.clients?.groups ?? []).join(', '), xMethod: x.clients?.dot1x ? x.clients.dot1x.method || 'md5' : '', xUser: x.clients?.dot1x?.user ?? '', xPass: x.clients?.dot1x?.password ?? '', clientState: x.clientState,
      stpMode: x.stp?.mode ?? '', stpPrio: x.stp?.prio ?? 32768, stpState: x.stpState,
      vVer: x.vrrp?.ver ?? 0, vId: x.vrrp?.vrid ?? null, vPrio: x.vrrp?.prio ?? null, vIp: x.vrrp?.vip ?? '', vInt: x.vrrp?.interval ?? null, vPre: x.vrrp?.preempt !== false, vrrpState: x.vrrpState,
      bOn: !!x.bfd, bPeer: x.bfd?.peer ?? x.gw ?? '', bTx: x.bfd?.tx ?? null, bMult: x.bfd?.mult ?? null, bfdState: x.bfdState });
  }
  /** The clients and spanning tree a test port's editor says. */
  private tpProto(t: NonNullable<ReturnType<typeof this.tEd>>, cur?: EmuTester): Pick<EmuTester, 'clients' | 'stp' | 'vrrp' | 'bfd'> {
    const n = Math.min(4000, Math.max(0, +(t.cn ?? 0) || 0));
    const clients = n ? { n, rate: +(t.cRate ?? 0) || 0, dhcp: !!t.cDhcp, dhcp6: !!t.c6, groups: (t.cGroups ?? '').split(/[\s,]+/).filter(Boolean), dot1x: t.xMethod ? { user: (t.xUser ?? '').trim(), password: t.xPass ?? '', method: t.xMethod } : null, mac: cur?.clients?.mac } : null;
    const stp = t.stpMode ? { mode: t.stpMode, prio: t.stpPrio ?? 32768, tc: cur?.stp?.tc ?? 0 } : null;
    const vrrp = t.vVer ? { ver: t.vVer, vrid: +(t.vId ?? 1) || 1, prio: +(t.vPrio ?? 100) || 100, vip: (t.vIp ?? '').trim(), interval: +(t.vInt ?? 0) || 0, preempt: t.vPre !== false, silent: cur?.vrrp?.silent } : null;
    const bfd = t.bOn ? { peer: (t.bPeer ?? '').trim(), tx: +(t.bTx ?? 0) || 0, rx: +(t.bTx ?? 0) || 0, mult: +(t.bMult ?? 0) || 0, silent: cur?.bfd?.silent } : null;
    return { clients, stp, vrrp, bfd };
  }
  protected hSel = signal('');
  protected hMenu = signal(false);
  protected readonly hdrKinds = [
    { k: 'outer', name: 'Outer VLAN tag (QinQ)', what: '802.1ad S-tag around the stream\'s VLAN' },
    { k: 'mpls', name: 'MPLS label', what: 'A label on the stack (up to 3)' },
    { k: 'gre', name: 'GRE tunnel', what: 'The IP packet inside GRE, to a tunnel end' },
    { k: 'vxlan', name: 'VXLAN tunnel', what: 'The whole frame inside VXLAN, to a VTEP' },
    { k: 'v6', name: 'IPv6 extension header', what: 'Hop-by-hop, destination, routing or fragment' },
  ] as const;
  /** The headers of a stream's frames as they go on the wire: those the stream sets (fixed) and those added here. */
  protected hdrStack(e: EmuStream): { k: string; label: string; tun?: boolean }[] {
    const x = e.encap ?? {}, v6 = !!e.dstIp?.includes(':'), ip = v6 ? 'IPv6' : 'IPv4';
    const l4 = ({ udp: 'UDP', tcp: 'TCP', icmp: v6 ? 'ICMPv6' : 'ICMP', raw: '', arp: '', pcap: '', custom: '', session: 'TCP' } as Record<string, string>)[e.kind] ?? '';
    const out: { k: string; label: string; tun?: boolean }[] = [{ k: '', label: 'Ethernet' }];
    if (x.outer) out.push({ k: 'outer', label: (x.outer.tpid === 0x8100 ? '802.1Q ' : '802.1ad ') + x.outer.vlan });
    if (e.vlan && !x.vxlan) out.push({ k: '', label: '802.1Q ' + e.vlan });
    if (x.vxlan) out.push({ k: '', label: 'IPv4 → ' + (x.vxlan.dst || '?') }, { k: '', label: 'UDP ' + (x.vxlan.port || 4789) }, { k: 'vxlan', label: 'VXLAN ' + x.vxlan.vni, tun: true }, { k: '', label: 'Ethernet' }, ...(e.vlan ? [{ k: '', label: '802.1Q ' + e.vlan }] : []));
    if (x.gre) out.push({ k: '', label: 'IPv4 → ' + (x.gre.dst || '?') }, { k: 'gre', label: 'GRE' + (x.gre.key ? ' key ' + x.gre.key : ''), tun: true });
    (x.mpls ?? []).forEach((m, i) => out.push({ k: 'mpls' + i, label: 'MPLS ' + m.label }));
    if (e.kind !== 'raw') out.push({ k: '', label: ip });
    (x.v6ext ?? []).forEach((h, i) => out.push({ k: 'v6' + i, label: { hbh: 'Hop-by-hop', dst: 'Dest. options', rt: 'Routing', frag: 'Fragment' }[h.type] }));
    if (l4) out.push({ k: '', label: l4 });
    return out;
  }
  protected hdrOk(e: EmuStream, k: string) {
    const x = e.encap ?? {};
    switch (k) {
      case 'outer': return !x.outer;
      case 'mpls': return (x.mpls?.length ?? 0) < 3 && !x.gre && !x.vxlan && e.kind !== 'raw';
      case 'gre': case 'vxlan': return !x.gre && !x.vxlan && !x.mpls?.length && e.kind !== 'raw';
      case 'v6': return !!e.dstIp?.includes(':') && (x.v6ext?.length ?? 0) < 4;
    }
    return false;
  }
  protected addHdr(e: EmuStream, k: string) {
    const x: EmuEncap = { ...(e.encap ?? {}) };
    switch (k) {
      case 'outer': x.outer = { tpid: 0x88a8, vlan: 100 }; break;
      case 'mpls': x.mpls = [...(x.mpls ?? []), { label: 1000 + (x.mpls?.length ?? 0) }]; k = 'mpls' + (x.mpls.length - 1); break;
      case 'gre': x.gre = { src: '', dst: '' }; break;
      case 'vxlan': x.vxlan = { vni: 10010, src: '', dst: '' }; break;
      case 'v6': x.v6ext = [...(x.v6ext ?? []), { type: 'hbh' }]; k = 'v6' + (x.v6ext.length - 1); break;
    }
    e.encap = x; this.hSel.set(k);
  }
  protected delHdr(e: EmuStream, k: string) {
    const x: EmuEncap = { ...(e.encap ?? {}) };
    if (k === 'outer') x.outer = null; else if (k === 'gre') x.gre = null; else if (k === 'vxlan') x.vxlan = null;
    else if (k.startsWith('mpls')) x.mpls = (x.mpls ?? []).filter((_, i) => i !== +k.slice(4));
    else if (k.startsWith('v6')) x.v6ext = (x.v6ext ?? []).filter((_, i) => i !== +k.slice(2));
    e.encap = x; if (this.hSel() === k) this.hSel.set('');
  }
  /** VRRP from the test port: take over as master (priority 254) or stop advertising, so the switch takes over. */
  async vrrpAct(t: NonNullable<ReturnType<typeof this.tEd>>, act: 'take' | 'silent') {
    const cur = this.traf()?.testers.find(x => x.id === t.id); if (!cur?.vrrp) { this.ui.toast(tr('Save the VRRP setting first')); return; }
    const vrrp = act === 'take' ? { ...cur.vrrp, prio: 254, preempt: true, silent: false } : { ...cur.vrrp, silent: !cur.vrrp.silent };
    try { this.traf.set(await this.backend.emuTesterSet({ ...cur, vrrp })); } catch (e) { this.ui.error(e); }
  }
  /** BFD: the test port stops answering for 5 s, so the switch should take the session down within its detect time. */
  async bfdAct(t: NonNullable<ReturnType<typeof this.tEd>>) {
    const cur = this.traf()?.testers.find(x => x.id === t.id); if (!cur?.bfd) { this.ui.toast(tr('Save the BFD setting first')); return; }
    try { this.traf.set(await this.backend.emuTesterSet({ ...cur, bfd: { ...cur.bfd, silent: (cur.bfd.silent ?? 0) + 1 } })); this.ui.toast(tr('BFD silent for 5 s'), 'info'); } catch (e) { this.ui.error(e); }
  }
  async topoChange(t: NonNullable<ReturnType<typeof this.tEd>>) {
    const cur = this.traf()?.testers.find(x => x.id === t.id); if (!cur?.stp) { this.ui.toast(tr('Save the spanning tree setting first')); return; }
    try { this.traf.set(await this.backend.emuTesterSet({ ...cur, stp: { ...cur.stp, tc: (cur.stp.tc ?? 0) + 1 } })); this.ui.toast(tr('Topology change sent'), 'success'); } catch (e) { this.ui.error(e); }
  }
  async saveTester(t: NonNullable<ReturnType<typeof this.tEd>>) {
    const cur = this.traf()?.testers.find(x => x.id === t.id); if (!cur) return;
    try {
      const v = await this.backend.emuTesterSet({ ...cur, name: (t.name ?? '').trim() || cur.name, ip: t.ip.trim(), gw: t.gw.trim(), vlan: +(t.vlan ?? 0) || 0, ip6: (t.ip6 ?? '').trim(), groups: (t.groups ?? '').split(/[\s,]+/).filter(Boolean), lldp: t.lldp !== false, speed: +(t.speed ?? 0) || 0, lag: (t.lag ?? '').trim(), lacpFast: !!t.lacpFast, dhcp: false, slaac: false, cabled: (t.cabled ?? cur.cabled ?? '').trim(), ...this.tpProto(t, cur) });
      this.traf.set(v); this.tEd.set(null); this.ui.toast(tr('{0} saved', cur.name), 'success'); if (v.note) this.ui.toast(v.note);
    } catch (e) { this.ui.error(e); }
  }
  async addTester(t: { on?: string; host?: string; nic?: string; cabled?: string; vm: string; port: string; ip: string; gw: string; vlan?: number | null; ip6?: string; groups?: string; lldp?: boolean }) {
    try {
      let v = t.on === 'nic' ? await this.backend.emuTesterAddNIC(t.host ?? '', t.nic ?? '', (t.cabled ?? '').trim(), t.ip.trim(), t.gw.trim(), +(t.vlan ?? 0) || 0)
        : await this.backend.emuTesterAdd(t.vm, t.port, t.ip.trim(), t.gw.trim(), +(t.vlan ?? 0) || 0);
      const groups = (t.groups ?? '').split(/[\s,]+/).filter(Boolean), nt = v.testers[v.testers.length - 1];
      if (nt && ((t.ip6 ?? '').trim() || groups.length || t.lldp === false)) v = await this.backend.emuTesterSet({ ...nt, ip6: (t.ip6 ?? '').trim(), groups, lldp: t.lldp !== false });
      this.traf.set(v); this.tEd.set(null); if (v.note) this.ui.toast(v.note);
    } catch (e) { this.ui.error(e); }
  }
  protected trafView = signal<TrafficView>('streams');
  protected tpCards = computed(() => (this.traf()?.testers ?? []).map(t => ({ t, where: this.tpWhere(t) })));
  // the lab's change history (what Claude and the API changed, each with Revert)
  protected changes = signal<EmuChange[]>([]);
  async loadChanges() { try { this.changes.set((await this.backend.emuChanges()) ?? []); } catch { /* no lab */ } }
  protected chView = new TableView<EmuChange>(() => this.changes(), [
    { key: 'at', label: 'Time', get: c => c.at },
    { key: 'who', label: 'By', get: c => c.who },
    { key: 'tool', label: 'Tool', get: c => c.tool.replace('lab_', '') },
    { key: 'what', label: 'What changed', get: c => c.what },
    { key: 'result', label: 'Result', get: c => c.result },
    { key: 'state', label: 'Revert', get: c => (c.reverted ? tr('reverted') : c.revertible ? tr('can be reverted') : tr('cannot be undone')) },
  ]);
  hhmmss(at: string) { const d = new Date(at); return isNaN(+d) ? at : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
  async revert(c: EmuChange) {
    let plan: string[] = [];
    try { plan = (await this.backend.emuRevertPlan(c.id)) ?? []; } catch (e) { this.ui.error(e); return; }
    if (!(await this.ui.confirm(tr('Revert to before: {0}', c.what), tr('The lab goes back to how it was before this change (and the ones after it):') + '\n\n• ' + plan.join('\n• '), tr('Revert'), true))) return;
    try { const done = (await this.backend.emuRevert(c.id)) ?? []; this.ui.toast(tr('Reverted: {0}', done.join('; ')), 'success'); } catch (e) { this.ui.error(e); }
    await this.loadChanges(); await this.lab.refresh(); void this.loadTraf();
  }
  /** The Traffic page (next to Canvas); its streams are not shown in the bottom pane at the same time. */
  openTraffic() { if (this.dock() === 'traffic') this.dock.set('events'); this.page.set('traffic'); void this.loadTraf(); }
  // the Traffic page's charts: the validated categorical palette (--s1 … --s8), a colour per stream in the streams' order
  private static readonly SER = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)'];
  protected trafThroughput = computed<ChartSeries[]>(() => {
    const tx = new Map<number, number>(), rx = new Map<number, number>();
    for (const pts of Object.values(this.traf()?.history ?? {})) for (const p of pts) { tx.set(p[0], (tx.get(p[0]) ?? 0) + p[1]); rx.set(p[0], (rx.get(p[0]) ?? 0) + p[2]); }
    const pts = (m: Map<number, number>) => [...m.entries()].sort((a, b) => a[0] - b[0]);
    return [{ name: tr('Sent'), color: 'var(--s1)', pts: pts(tx) }, { name: tr('Received'), color: 'var(--s2)', pts: pts(rx) }];
  });
  private trafPer(k: 3 | 4): ChartSeries[] {
    const h = this.traf()?.history ?? {};
    return (this.traf()?.streams ?? []).slice(0, 8).map((s, i) => ({ name: s.name, color: LabWorkspace.SER[i], pts: (h[s.id] ?? []).filter(p => (p[k] ?? -1) >= 0).map(p => [p[0], p[k] as number] as [number, number]) })).filter(s => s.pts.length > 1);
  }
  protected trafLoss = computed(() => this.trafPer(3));
  protected trafLat = computed(() => this.trafPer(4));
  readonly fmtPps = (v: number) => (v >= 10000 ? Math.round(v / 1000) + 'k' : v >= 1000 ? (v / 1000).toFixed(1) + 'k' : v < 10 && v % 1 ? v.toFixed(1) : String(Math.round(v))); // 0.5 steps on a small axis: not 0, 1, 1, 2
  readonly fmtPct = (v: number) => (v < 10 ? v.toFixed(1) : String(Math.round(v)));
  readonly fmtMs = (v: number) => (v < 1 ? v.toFixed(2) : v.toFixed(1));
  /** The tiles above the Traffic page: ports, streams, rates now, loss, latency, results. */
  protected trafKpis = computed(() => {
    const t = this.traf(), all = t?.results ?? [], run = all.filter(r => r.running);
    const sess = new Set((t?.streams ?? []).filter(s => s.kind === 'session').map(s => s.id)), rs = all.filter(r => !sess.has(r.id)); // (sessions, not frames)
    const exp = rs.reduce((a, r) => a + (r.expected || 0), 0), lost = rs.reduce((a, r) => a + ((r.expected || 0) * (r.loss || 0)) / 100, 0);
    const lat = rs.filter(r => r.latAvg >= 0 && r.tx > 0), pass = all.filter(r => r.result === 'pass').length, fail = all.filter(r => r.result === 'fail').length;
    const sw = new Set((t?.testers ?? []).filter(x => x.vm).map(x => x.vm)).size, ext = (t?.testers ?? []).filter(x => !x.vm).length;
    return [
      { label: tr('Test ports'), value: String(t?.testers?.length ?? 0), sub: ext ? tr('on {0} switches · {1} on real ports', sw, ext) : tr('on {0} switches', sw), warn: false, good: false },
      { label: tr('Streams'), value: String(t?.streams?.length ?? 0), sub: run.length ? tr('{0} running', run.length) : tr('none running'), warn: false, good: false },
      { label: tr('Sent now'), value: this.fmtPps(run.reduce((a, r) => a + (r.txRate || 0), 0)) + ' pps', sub: tr('frames per second'), warn: false, good: false },
      { label: tr('Received now'), value: this.fmtPps(run.reduce((a, r) => a + (r.rxRate || 0), 0)) + ' pps', sub: tr('frames per second'), warn: false, good: false },
      { label: tr('Loss'), value: exp ? ((100 * lost) / exp).toFixed(2) + ' %' : '-', sub: exp ? tr('{0} of {1} frames', Math.round(lost), exp) : tr('no frames yet'), warn: lost >= 1, good: !!exp && lost < 1 },
      { label: tr('Latency'), value: lat.length ? (lat.reduce((a, r) => a + r.latAvg, 0) / lat.length).toFixed(3) + ' ms' : '-', sub: lat.length ? tr('max {0} ms', Math.max(...lat.map(r => r.latMax)).toFixed(3)) : tr('not measured yet'), warn: false, good: false },
      { label: tr('Result'), value: pass + fail ? tr('{0} pass · {1} fail', pass, fail) : '-', sub: fail ? tr('see the failed streams below') : pass ? tr('all within their limits') : tr('when streams finish'), warn: fail > 0, good: pass > 0 && !fail },
    ];
  });
  protected ttests = viewChild(TrafficTests);
  protected readonly modFields = [{ k: 'srcIp', name: 'source address' }, { k: 'dstIp', name: 'destination address' }, { k: 'srcMac', name: 'source MAC' }, { k: 'dstMac', name: 'destination MAC' }, { k: 'vlan', name: 'VLAN' }, { k: 'sport', name: 'source port' }, { k: 'dport', name: 'destination port' }];
  modText(x: EmuStream) { return (x.mods ?? []).map(m => `${m.field} ${m.mode} ×${m.count}`).join(', '); }
  v6Of(id: string) { return ((this.traf()?.testers ?? []).find(t => t.id === id)?.ip6 ?? '').split('/')[0] || 'fd00::'; }
  /** A stream's rates over the run, as two lines (sent, received) for the table. */
  spark(id: string) {
    const h = this.traf()?.history?.[id]; if (!h || h.length < 2) return null;
    const pts = h.slice(-60), mx = Math.max(1, ...pts.map(p => Math.max(p[1], p[2]))), n = pts.length - 1;
    const line = (k: 1 | 2) => pts.map((p, i) => `${(i * 88 / n + 1).toFixed(1)},${(21 - p[k] * 19 / mx).toFixed(1)}`).join(' ');
    return { tx: line(1), rx: line(2) };
  }
  newStream() {
    const ts = this.traf()?.testers ?? []; if (!ts.length) return;
    this.tEd.set(null);
    this.sEd.set({ id: '', name: '', from: ts[0].id, to: ts[1]?.id ?? '', kind: 'udp', size: 512, pps: 1000, seconds: 30, maxLoss: 1, maxLatency: 0 });
  }
  /** Rates in Mbit/s or % of line: what they come to in frames per second, the mean frame size, the line rate. */
  protected meanSize(e: EmuStream) { return e.sizeMode === 'imix' ? 4342 / 12 : e.sizeMode === 'inc' || e.sizeMode === 'random' ? (+e.size + Math.max(+e.size, +(e.sizeMax || 0))) / 2 : +e.size || 128; }
  protected lineOf(e: EmuStream) { return this.traf()?.testers.find(t => t.id === e.from)?.speed || 1000; }
  protected ppsOf(e: EmuStream) {
    const bits = (this.meanSize(e) + 20) * 8, r = +(e.rate || 0);
    return e.rateUnit === 'mbps' ? (r * 1e6) / bits : e.rateUnit === 'pct' ? ((r / 100) * this.lineOf(e) * 1e6) / bits : +e.pps;
  }
  protected setRateUnit(e: EmuStream, u: '' | 'mbps' | 'pct') {
    const pps = this.ppsOf(e), bits = (this.meanSize(e) + 20) * 8, round = (v: number) => Math.round(v * 100) / 100;
    e.rateUnit = u;
    if (u === 'mbps') e.rate = round((pps * bits) / 1e6);
    else if (u === 'pct') e.rate = round(((pps * bits) / (this.lineOf(e) * 1e6)) * 100);
    else { e.pps = Math.min(100000, Math.max(1, Math.round(pps))); e.rate = 0; }
  }
  editStream(x: EmuStream) { this.tEd.set(null); this.hSel.set(''); this.sEd.set({ ...x, to: x.to ?? '', sizeMode: x.sizeMode ?? '', rateUnit: x.rateUnit ?? '', mods: (x.mods ?? []).map(m => ({ ...m })), udfs: (x.udfs ?? []).map(u => ({ ...u })), fuzz: x.fuzz ? { ...x.fuzz } : null, encap: x.encap ? JSON.parse(JSON.stringify(x.encap)) as EmuEncap : null, bad: x.bad ?? '', expect: x.expect ?? '' }); }
  async saveStream(e: EmuStream, run = false) {
    try { const v = await this.backend.emuStreamSave({ ...e, vlan: +(e.vlan || 0), size: +e.size, pps: +e.pps, loops: +(e.loops || 0), rate: e.rateUnit ? +(e.rate || 0) : 0, udfs: (e.udfs ?? []).map(u => ({ ...u, offset: +u.offset || 0, width: +u.width || 1, start: +(u.start || 0), step: +(u.step || 1), count: +(u.count || 256) })), fuzz: e.fuzz ? { from: +e.fuzz.from || 0, to: +(e.fuzz.to || 0), seed: +(e.fuzz.seed || 1) } : null, expect: e.expect || '', bad: e.bad || '', rateUnit: e.rateUnit || '', rtt: !!e.rtt && !!e.to, seconds: +(e.seconds || 0), count: +(e.count || 0), maxLoss: +(e.maxLoss || 0), maxLatency: +(e.maxLatency || 0), maxJitter: +(e.maxJitter || 0), dscp: +(e.dscp || 0), prio: +(e.prio || 0), burst: +(e.burst || 0), sizeMax: +(e.sizeMax || 0), sizeMode: e.sizeMode || '', mods: (e.mods ?? []).map(m => ({ ...m, count: +m.count || 1, step: +(m.step || 1) })) }); this.traf.set(v); this.sEd.set(null); if (run) await this.trafStart([e.id]); } catch (err) { this.ui.error(err); }
  }
  async delStream(x: EmuStream) { try { this.traf.set(await this.backend.emuStreamRemove(x.id)); if (this.sEd()?.id === x.id) this.sEd.set(null); } catch (e) { this.ui.error(e); } }
  async trafStart(ids: string[]) { try { this.traf.set(await this.backend.emuTrafficStart(ids)); await this.loadTraf(); } catch (e) { this.ui.error(e); } }
  async trafStop() { try { this.traf.set(await this.backend.emuTrafficStop()); await this.loadTraf(); } catch (e) { this.ui.error(e); } }
  async trafReport(kind: ReportKind = 'html') {
    const ext = { html: ['HTML', 'html'], pdf: ['PDF', 'pdf'], xlsx: ['Excel', 'xlsx'], csv: ['CSV', 'csv'] }[kind];
    const d = new Date(), stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
    try {
      const p = await this.backend.chooseSaveFile(tr('Save the Traffic Report'), `traffic-report-${stamp}.${ext[1]}`, [{ displayName: ext[0], pattern: '*.' + ext[1] }]); if (!p) return;
      if (kind === 'pdf') this.ui.toast(tr('Printing the report to PDF…'), 'info');
      await this.backend.emuTrafficReport(/\.[a-z]+$/i.test(p) ? p : p + '.' + ext[1]); this.ui.toast(tr('Saved'), 'success');
    } catch (e) { this.ui.error(e); }
  }
  protected stoppedCaps = computed(() => this.caps().filter(c => !c.running));
  /** The ticked captures (stopped ones only; a capture that is gone is untick'd). */
  protected capChk = signal(new Set<string>());
  protected checkedCaps = computed(() => this.stoppedCaps().filter(c => this.capChk().has(c.file)));
  chkCap(f: string, on: boolean) { const s = new Set(this.capChk()); if (on) s.add(f); else s.delete(f); this.capChk.set(s); }
  chkAllCaps(on: boolean) { this.capChk.set(new Set(on ? this.stoppedCaps().map(c => c.file) : [])); }
  async delCaps(cs: EmuCapture[]) {
    if (!cs.length) return;
    const what = cs.length === 1 ? cs[0].switch + ' ' + cs[0].port + ' · ' + this.time(cs[0].started) : tr('{0} captures', cs.length);
    if (!(await this.ui.confirm(tr('Delete {0}?', what), tr('The pcap files are deleted on the hosts; this cannot be undone.'), tr('Delete'), true))) return;
    try { this.caps.set((await this.backend.emuCaptureDelete(cs.map(c => c.file))) ?? []); this.capChk.set(new Set([...this.capChk()].filter(f => this.caps().some(c => c.file === f && !c.running)))); if (!this.capCur()) { this.capSel.set(this.caps()[0]?.key ?? ''); this.capStarted.set(this.caps()[0]?.started ?? ''); } await this.loadPackets(); } catch (e) { this.ui.error(e); }
  }
  async stopCap(key: string) { try { this.caps.set((await this.backend.emuCaptureStop(key)) ?? []); await this.loadPackets(); } catch (e) { this.ui.error(e); } }
  async wireshark(key: string) { try { await this.backend.emuCaptureWireshark(key); this.ui.toast(tr('Opening Wireshark…')); } catch (e) { this.ui.error(e); } }
  async saveCap(c: EmuCapture) { try { const p = await this.backend.chooseSaveFile(tr('Save the Capture'), c.file.split('/').pop() || 'capture.pcap', [{ displayName: 'pcap', pattern: '*.pcap' }]); if (!p) return; await this.backend.emuCaptureSave(c.file, p); this.ui.toast(tr('Saved'), 'success'); } catch (e) { this.ui.error(e); } }
  gb2(n: number) { return !n || n < 0 ? '0 KB' : n >= 2 ** 20 ? (n / 2 ** 20).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  protected elog = signal<{ level: string; path: string; tail: string } | null>(null);
  async loadLog() { try { this.elog.set(await this.backend.emuLog(1500)); } catch (e) { this.ui.error(e); } }
  async setLogLevel(l: string) { try { this.elog.set(await this.backend.emuSetLogLevel(l)); } catch (e) { this.ui.error(e); } }
  async saveLog() { try { const p = await this.backend.chooseSaveFile(tr('Save the Emulator Log'), 'emulator-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.log', [{ displayName: 'Log', pattern: '*.log;*.txt' }]); if (!p) return; const l = await this.backend.emuLog(5000); await this.backend.saveTextFile(p, l.tail); this.ui.toast(tr('Saved'), 'success'); } catch (e) { this.ui.error(e); } }
  protected clog = signal('');
  protected clogBusy = signal(false);
  /** The selected switch's console log since it started, with its Events (to read, copy or save). */
  async loadClog() { const d = this.selDev(); if (!d) return; this.clogBusy.set(true); try { this.clog.set(await this.backend.emuConsoleLog(d.id)); } catch (e) { this.clog.set(String(e)); } finally { this.clogBusy.set(false); } }
  protected hov = signal('');
  protected topos = signal<EmuTopoInfo[] | null>(null);
  async openTopos() { if (this.topos()) { this.topos.set(null); return; } try { this.topos.set((await this.backend.emuTopologies()) ?? []); } catch (e) { this.ui.error(e); } }
  private async reTopos() { try { this.topos.set((await this.backend.emuTopologies()) ?? []); } catch { /* ignore */ } }
  async saveTopo() { const n = await this.ui.input(tr('Save Topology'), tr('Name'), this.st()?.topology || ''); if (n && await this.lab.saveTopology(n)) await this.reTopos(); }
  async newTopo() {
    const n = await this.ui.input(tr('New Topology'), tr('Name')); if (!n) return;
    if (this.running()) this.ui.toast(tr('Its running switches go on running in the background; the topology list shows them'));
    if (await this.lab.newTopology(n)) { this.topos.set(null); void this.ui.refreshTree(); }
  }
  async openTopo(name: string, start: boolean) {
    const t = this.topos()?.find(x => x.name === name), mine = new Set((this.st()?.hosts ?? []).filter(h => !(h.info.problems ?? []).length).map(h => h.session));
    const away = (t?.hosts ?? []).filter(h => !mine.has(h));
    if (away.length) { // its hosts are not all here: choose where their switches go
      const best = this.hostChoices()[0]?.session ?? '';
      this.remap.set({ name, start, rows: (t?.hosts ?? []).map(h => ({ from: h, to: mine.has(h) ? h : best })) });
      return;
    }
    if (this.running()) this.ui.toast(tr('Its running switches go on running in the background; the topology list shows them'));
    if (await this.lab.openTopology(name, start)) { this.topos.set(null); void this.ui.refreshTree(); }
  }
  protected remap = signal<{ name: string; start: boolean; rows: { from: string; to: string }[] } | null>(null);
  /** Your checked hosts, most free memory first, with what they have. */
  protected hostChoices = computed(() => (this.st()?.hosts ?? []).filter(h => !(h.info.problems ?? []).length).sort((a, b) => (b.info.memFree || 0) - (a.info.memFree || 0))
    .map(h => ({ session: h.session, label: (h.name || this.hname(h.session)) + ' · ' + (h.info.cpus ?? '?') + ' vCPU · ' + this.gb(h.info.memFree) + ' ' + tr('free') + ' · ' + this.gb(h.info.diskFree) + ' ' + tr('disk') })));
  async openRemapped() {
    const rm = this.remap(); if (!rm) return;
    const map: Record<string, string> = {};
    for (const r of rm.rows) if (r.to && r.to !== r.from) map[r.from] = r.to;
    if (this.running()) this.ui.toast(tr('Its running switches go on running in the background; the topology list shows them'));
    if (await this.lab.openTopology(rm.name, rm.start, map)) { this.remap.set(null); this.topos.set(null); void this.ui.refreshTree(); }
  }
  async dupTopo(name: string) {
    const n = await this.ui.input(tr('Duplicate {0}', name), tr('Name of the copy (a lab of its own: its switches boot from their images)'), name + ' copy'); if (!n) return;
    try { this.topos.set(await this.backend.emuDuplicateTopology(name, n)); } catch (e) { this.ui.error(e); }
  }
  async renTopo(name: string) {
    const n = await this.ui.input(tr('Rename {0}', name), tr('Name'), name); if (!n || n === name) return;
    try { this.topos.set(await this.backend.emuRenameTopology(name, n)); await this.lab.refresh(); } catch (e) { this.ui.error(e); }
  }
  async exportTopo(name: string) {
    try { const p = await this.backend.chooseSaveFile(tr('Export Topology'), name + '.twlab', [{ displayName: 'Termwright lab topology', pattern: '*.twlab' }]); if (!p) return; await this.backend.emuExportTopology(name, p); this.ui.toast(tr('Exported to {0}', p)); } catch (e) { this.ui.error(e); }
  }
  async importTopo() {
    try { const p = await this.backend.chooseOpenFile(tr('Import Topology'), [{ displayName: 'Termwright lab topology', pattern: '*.twlab;*.json' }]); if (!p) return; this.topos.set(await this.backend.emuImportTopology(p)); } catch (e) { this.ui.error(e); }
  }
  async delTopo(name: string) { if (await this.ui.confirm(tr('Delete {0}', name), tr('Forget this saved topology? Its switches that still run in the background are switched off first; its sessions stay in the Session Manager.'), tr('Delete'), true)) { try { await this.backend.emuDeleteTopology(name); } catch (e) { this.ui.error(e); } await this.reTopos(); } }
  hostLabel(p: string) { return p.split('/').pop() ?? p; }
  when(iso: string) { const d = new Date(iso); return isNaN(+d) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); }
  protected hovDev = computed(() => this.devs().find(d => d.id === this.hov()) ?? null);
  cablesOf(id: string) {
    const ls = this.links().filter(k => k.a === id || k.b === id), lag = ls.filter(k => (k.a === id ? k.lagA : k.lagB)).length;
    return ls.length + (lag ? ' (' + tr('{0} in a LAG', lag) + ')' : '');
  }
  /** The switches under their host, with what the host and each switch use now. */
  /** Hosts whose switches the Inventory hides (all shown at first). */
  protected invClosed = signal(new Set<string>());
  flipHost(id: string) { const n = new Set(this.invClosed()); n.has(id) ? n.delete(id) : n.add(id); this.invClosed.set(n); }
  flipAll() { this.invClosed.set(this.invClosed().size === this.inventory().length ? new Set() : new Set(this.inventory().map(g => g.id))); }
  protected inventory = computed(() => {
    const v = this.st(), u = v?.usage, devs = this.devs();
    if (this.multi()) return this.hostUse().map(h => {
      const ds = devs.filter(d => this.hostOfDev(d) === h.host), used = h.memTotal - h.memFree;
      return { id: h.host, cap: h.cpus, host: h.name, kvm: this.mgRows().find(r => r.host === h.host)?.kvm ?? '', addr: (h.addr || '').split('/')[0], mgmt: this.mgName(h), devs: ds, running: ds.filter(d => d.running).length,
        cpuPct: this.pct(h.cores, h.cpus), cpuText: h.cores.toFixed(1) + ' / ' + (h.cpus || '?') + ' ' + tr('cores'), memPct: this.pct(used, h.memTotal), memText: this.gb(used) + ' / ' + this.gb(h.memTotal) };
    });
    const used = (u?.hostMemTotal ?? 0) - (u?.hostMemFree ?? 0);
    return [{ id: v?.host ?? '', cap: u?.hostCpus ?? 0, host: this.hostName(), kvm: v?.kvm ? 'KVM' : tr('no KVM'), addr: v?.hostInfo?.lanAddr?.split('/')[0] ?? '', mgmt: this.mgName({ mgmt: v?.mgmt ?? '', mgmtNet: v?.mgmtNet ?? '', lanFixed: v?.lanFixed }), devs, running: devs.filter(d => d.running).length,
      cpuPct: this.pct(u?.cores ?? 0, u?.hostCpus ?? 0), cpuText: (u?.cores ?? 0).toFixed(1) + ' / ' + (u?.hostCpus ?? '?') + ' ' + tr('cores'),
      memPct: this.pct(used, u?.hostMemTotal ?? 0), memText: this.gb(used) + ' / ' + this.gb(u?.hostMemTotal) }];
  });
  /** How a host's switches are managed, in a few words. */
  mgName(h: { mgmt: string; mgmtNet: string; lanFixed?: boolean }) {
    const a = (h.mgmtNet ?? '').split('/')[0];
    const mg: Record<string, string> = { lan: h.lanFixed ? tr('bridged, fixed {0}+', a) : tr('bridged, DHCP'), cloud: tr('routed, {0}+', a), nat: tr('NAT network'), bridge: tr('lab bridge'), forward: tr('port forwarding') };
    return mg[h.mgmt] ?? '';
  }
  protected hostUse = computed(() => this.st()?.hostUse ?? []);
  protected multi = computed(() => this.hostUse().length > 1);
  hostOfDev(d: LabDevice) { return d.host || this.st()?.host || ''; }
  hname(h: string) { return h.split('/').pop() ?? h; }
  protected hnameFn = (h: string) => this.hname(h);
  protected hcolFn = (h: string) => this.hcol(h);
  addrOfHost(h: string) { const u = this.hostUse().find(x => x.host === h); return (u?.addr || (h === this.st()?.host ? this.st()?.hostInfo?.lanAddr ?? '' : '')).split('/')[0]; }
  hcol(h: string) { const u = this.hostUse(); let i = u.findIndex(x => x.host === h); if (i < 0) { const j = this.hstats().filter(x => !u.some(y => y.host === x.host)).findIndex(x => x.host === h); i = j < 0 ? 0 : u.length + j; } return ['#3b8cf6', '#a46cf0', '#1fb5a5', '#e3842a', '#d65db1', '#8fb339', '#e5534b', '#57ab5a', '#c69026', '#6cb6ff'][i % 10]; }
  /** Hosts the switch could move to: the checked hosts without problems. */
  protected moveSel = '';
  useOf(d: LabDevice) { return this.hostUse().find(u => u.host === this.hostOfDev(d)); }
  otherHosts(d: LabDevice) { return (this.st()?.hosts ?? []).filter(h => h.session !== this.hostOfDev(d) && !(h.info.problems ?? []).length); }
  /** Moves a switch to another host: live (running, no downtime), with its disk (saved state and configuration), or from its image. */
  async moveTo(d: LabDevice, host: string) {
    this.menu.set(null);
    const to = this.hname(host);
    // KVM as each host has it now (a second each): turned on since the last check counts at once
    const now: Record<string, boolean> = {};
    await Promise.all([this.hostOfDev(d), host].map(async h => { try { now[h] = await this.backend.emuHostKVM(h); } catch { /* unreachable: from the last check */ } }));
    const kvmOf = (h: string) => now[h] ?? ((this.st()?.hosts ?? []).find(x => x.session === h)?.info?.kvm === 'yes' || (h === this.st()?.host && !!this.st()?.kvm));
    const live = d.running && kvmOf(this.hostOfDev(d)) === kvmOf(host); // a running switch cannot change between KVM and no KVM
    const items = d.running
      ? [...(live ? [tr('Live: it keeps running, its memory and disk go across; a ping or two may be lost')] : [tr('Live is not offered: one host has KVM and the other does not, so a running switch cannot go across as it is')]),
        tr('Save, Copy and Resume: it is saved, its disk is copied and it resumes there (a minute or so off)'), tr('From Its Image: it boots there from day 0, its configuration stays behind')]
      : [tr('Copy Its Disk: its configuration (and saved state) go along'), tr('From Its Image: it boots there from day 0, its configuration stays behind')];
    const opts = d.running
      ? [...(live ? [{ label: tr('Live (No Downtime)'), value: 'live', primary: true }] : []), { label: tr('Save, Copy and Resume'), value: 'copy', primary: !live }, { label: tr('From Its Image'), value: 'image' }]
      : [{ label: tr('Copy Its Disk'), value: 'copy', primary: true }, { label: tr('From Its Image'), value: 'image' }];
    if (kvmOf(this.hostOfDev(d)) && !kvmOf(host)) items.unshift(tr('⚠ {0} has no KVM: switches there run in software emulation, 5 to 10 times slower, and some images do not boot well that way', to));
    const how = await this.ui.choose(tr('Move {0} to {1}', d.hostname, to), tr('Its cables to switches on other hosts become UDP tunnels. The first move to a host copies the image there first, which can take some minutes: the canvas shows it moving and the Events say each step.'), items, opts);
    if (!how) return;
    this.dock.set('events');
    if (how === 'image') await this.lab.moveVM(d.id, host);
    else await this.lab.migrate(d.id, host, how === 'live');
  }
  protected tunnels = computed(() => this.lines().filter(k => k.tun).length);
  protected hostLinks = signal<{ from: string; to: string; ok: boolean; text: string }[]>([]);
  protected checkingT = signal(false);
  async checkTunnels() { this.checkingT.set(true); try { this.hostLinks.set(await this.backend.emuCheckTunnels()); } catch (e) { this.ui.error(e); } finally { this.checkingT.set(false); } }
  /** Each host as an area round its switches (only when the lab is on more than one host). */
  protected zones = computed(() => {
    if (!this.multi()) return [];
    this.moved();
    const out: { host: string; name: string; text: string; c: string; x: number; y: number; w: number; h: number }[] = [];
    for (const u of this.hostUse()) {
      const ps = this.devs().filter(d => this.hostOfDev(d) === u.host).map(d => this.pos(d));
      if (!ps.length) continue;
      const x0 = Math.min(...ps.map(p => p.x)) - 105, y0 = Math.min(...ps.map(p => p.y)) - 66, x1 = Math.max(...ps.map(p => p.x)) + 105, y1 = Math.max(...ps.map(p => p.y)) + 62;
      const text = [this.addrOfHost(u.host), this.mgName(u), u.vcpus + ' / ' + (u.cpus || '?') + ' vCPU', this.gb(u.ram) + ' / ' + this.gb(u.memTotal)].filter(Boolean).join(' · ');
      out.push({ host: u.host, name: u.name, text, c: this.hcol(u.host), x: Math.max(4, x0), y: Math.max(4, y0), w: x1 - Math.max(4, x0), h: y1 - Math.max(4, y0) });
    }
    return out;
  });
  protected mgOpen = signal(false);
  // the view of the topology: how hosts show, what labels show, the map
  private lsGet(k: string, d: string) { try { return localStorage.getItem(k) ?? d; } catch { return d; } }
  private lsPut(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* not kept */ } }
  protected hostView = signal<'auto' | 'areas' | 'tags' | 'off'>(this.lsGet('tw.lab.hostView', 'auto') as 'auto');
  protected showPorts = signal(this.lsGet('tw.lab.ports', '1') === '1');
  /** Grid: lines on the canvas, and switches dropped snap to them. */
  protected showGrid = signal(this.lsGet('tw.lab.grid', '0') === '1');
  protected showAddr = signal(this.lsGet('tw.lab.addr', '1') === '1');
  protected legOpen = signal(this.lsGet('tw.lab.leg', '1') === '1');
  protected miniOn = signal(this.lsGet('tw.lab.mini', '0') === '1');
  /** The canvas toolbar: icons and text, icons only, or icons with short labels under them. */
  protected tbMode = signal<'text' | 'icons' | 'labels'>((['text', 'icons', 'labels'].includes(this.lsGet('tw.lab.tb', '')) ? this.lsGet('tw.lab.tb', '') : 'labels') as 'text' | 'icons' | 'labels');
  protected readonly tbModes = [{ k: 'text' as const, name: 'Buttons with text' }, { k: 'icons' as const, name: 'Buttons as icons only' }, { k: 'labels' as const, name: 'Buttons with labels below' }];
  protected readonly hostViews = [{ k: 'auto' as const, name: 'Auto' }, { k: 'areas' as const, name: 'Areas' }, { k: 'tags' as const, name: 'Tags' }, { k: 'off' as const, name: 'Off' }];
  protected moreOpen = signal<{ x: number; y: number } | null>(null);
  moreAt(ev: MouseEvent) {
    if (this.moreOpen()) { this.moreOpen.set(null); return; }
    const t = ev.currentTarget as HTMLElement, b = t.getBoundingClientRect(), r = (t.closest('.main') ?? t).getBoundingClientRect();
    this.moreOpen.set({ x: b.right - r.left - 260, y: b.bottom - r.top + 4 });
  }
  setTbMode(m: 'text' | 'icons' | 'labels') { this.tbMode.set(m); this.lsPut('tw.lab.tb', m); }
  protected lookName = computed(() => tr(this.looks.find(l => l.k === this.defLook())?.name ?? ''));
  protected onlyProblems = signal(false);
  protected focusHost = signal('');
  protected scrollAt = signal({ x: 0, y: 0, w: 900, h: 600 });
  /** Areas round each host's switches for a few hosts, colour tags when there are more. */
  protected hostMode = computed(() => !this.multi() ? 'off' : this.hostView() === 'auto' ? (this.hostUse().length <= 3 ? 'areas' : 'tags') : this.hostView());
  setHostView(v: 'auto' | 'areas' | 'tags' | 'off') { this.hostView.set(v); this.lsPut('tw.lab.hostView', v); if (v !== 'tags') this.focusHost.set(''); }
  flip(sig: { (): boolean; set(v: boolean): void }, key: string) { sig.set(!sig()); this.lsPut(key, sig() ? '1' : '0'); }
  problem(d: LabDevice) { const s = this.stateOf(d); return s === 'bad' || s === 'boot' || !!this.warnOf(d) || !!d.personaError; }
  dimOf(d: LabDevice) { return (!!this.focusHost() && this.hostOfDev(d) !== this.focusHost()) || (this.onlyProblems() && !this.problem(d)); }
  linkDim(k: LabLink) {
    const a = this.devs().find(x => x.id === k.a), b = this.devs().find(x => x.id === k.b);
    if (this.focusHost() && !(a && this.hostOfDev(a) === this.focusHost()) && !(b && this.hostOfDev(b) === this.focusHost())) return true;
    return this.onlyProblems() && !(k.up === false || (a && this.problem(a)) || (b && this.problem(b)));
  }
  protected zsel = signal('');
  /** Where each switch's name label was dragged to (relative to its place), kept per viewer. */
  protected lblAt = signal<Record<string, { x: number; y: number }>>((() => { try { return JSON.parse(localStorage.getItem('tw.lblAt') || '{}'); } catch { return {}; } })());
  lblGrab(ev: PointerEvent, id: string) {
    if (this.linkMode() || ev.button !== 0) return;
    ev.stopPropagation(); ev.preventDefault();
    const o = this.lblAt()[id] ?? { x: 0, y: 0 }, x0 = ev.clientX, y0 = ev.clientY, z = this.zoom();
    const mv = (e: PointerEvent) => this.lblAt.set({ ...this.lblAt(), [id]: { x: Math.round(o.x + (e.clientX - x0) / z), y: Math.round(o.y + (e.clientY - y0) / z) } });
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); try { localStorage.setItem('tw.lblAt', JSON.stringify(this.lblAt())); } catch { /* per viewer only */ } };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  lblReset(id: string, ev: MouseEvent) { ev.stopPropagation(); const m = { ...this.lblAt() }; delete m[id]; this.lblAt.set(m); try { localStorage.setItem('tw.lblAt', JSON.stringify(m)); } catch { /* per viewer only */ } }
  /** Clouds: per host, its own network; a switch port cabled to it is on that network (an uplink). Shown when a port is on it, or added. */
  protected cloudOn = signal<Set<string>>(new Set(JSON.parse((() => { try { return localStorage.getItem('tw.clouds') || '[]'; } catch { return '[]'; } })())));
  protected cloudAt = signal<Record<string, { x: number; y: number }>>((() => { try { return JSON.parse(localStorage.getItem('tw.cloudAt') || '{}'); } catch { return {}; } })());
  protected clouds = computed(() => {
    this.moved();
    const v = this.st(), main = v?.host ?? '', by = new Map<string, LabDevice[]>();
    for (const d of this.devs()) { const h = this.hostOfDev(d) || main; by.set(h, [...(by.get(h) ?? []), d]); }
    const hosts = new Set<string>([...this.cloudOn()].filter(h => by.has(h)));
    for (const d of this.devs()) if (d.uplinks?.length) hosts.add(this.hostOfDev(d) || main);
    return [...hosts].map(h => {
      const ds = by.get(h) ?? [], ps = ds.map(d => this.pos(d));
      const at = this.cloudAt()[h] ?? { x: ps.length ? Math.max(...ps.map(p => p.x)) + 240 : 300, y: ps.length ? Math.max(60, Math.min(...ps.map(p => p.y)) - 130) : 120 }; // above and beside its host's switches
      const info = h === main ? v?.hostInfo : (v?.hosts ?? []).find(x => x.session === h)?.info;
      const links = ds.flatMap(d => (d.uplinks ?? []).map(port => { const p = this.pos(d); return { dev: d.id, name: d.hostname, port, x: p.x, y: p.y, lx: Math.round(p.x + (at.x - p.x) * 0.25), ly: Math.round(p.y + (at.y - p.y) * 0.25) }; }));
      return { host: h, name: this.hname(h), lan: info?.lanIf ?? '', x: at.x, y: at.y, links, ports: Math.max(v?.cloudPorts?.[h] ?? 1, links.length) };
    });
  });
  addCloud() {
    const d = this.selDev(), h = (d && this.hostOfDev(d)) || this.st()?.host || '';
    const on = new Set(this.cloudOn()); on.add(h); this.cloudOn.set(on);
    try { localStorage.setItem('tw.clouds', JSON.stringify([...on])); } catch { /* per viewer only */ }
    this.ui.toast(tr('Cloud added: Add Link from a switch port to it'));
  }
  cloudGrab(ev: PointerEvent, h: string) {
    if (this.linkMode()) return;
    ev.stopPropagation();
    const c = this.clouds().find(x => x.host === h); if (!c) return;
    const x0 = ev.clientX, y0 = ev.clientY, z = this.zoom();
    const mv = (e: PointerEvent) => this.cloudAt.set({ ...this.cloudAt(), [h]: { x: Math.round(c.x + (e.clientX - x0) / z), y: Math.round(c.y + (e.clientY - y0) / z) } });
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); try { localStorage.setItem('tw.cloudAt', JSON.stringify(this.cloudAt())); } catch { /* per viewer only */ } };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  /** Add Link: a switch port, then the cloud - the port goes on the host's network. */
  async cloudClick(h: string, ev: MouseEvent) {
    ev.stopPropagation();
    if (!this.linkMode()) { this.selCloud.set(this.selCloud() === h ? '' : h); this.sel.set(''); this.selLink.set(''); this.selHub.set(''); return; }
    const a = this.linkA(), d = a && this.devs().find(x => x.id === a.id);
    if (!d || !a?.port) { this.ui.toast(tr('First click a switch and pick its port, then the cloud')); return; }
    if ((this.hostOfDev(d) || this.st()?.host) !== h) { this.ui.error(tr('{0} runs on another host: cable it to that host’s cloud', d.hostname)); return; }
    this.cancelLink();
    await this.setUplink(d, a.port, true);
  }
  /** EXOS or VOSS (the device type), for the canvas. */
  osOf(d: LabDevice) { const o = `${d.os} ${(d as LabDevice & { deviceType?: string }).deviceType ?? ''}`; return /exos|switch engine/i.test(o) ? 'EXOS' : /voss|fabric engine|vsp/i.test(o) ? 'VOSS' : (d.os || '').split(' ')[0]; }
  /** The model it runs as: its persona's, else the plain VM (EXOS-VM, VOSS-VM). */
  modelOf(d: LabDevice) { if (d.board) return (this.boardOf(d.board)?.name ?? d.os) + ' · ' + d.model; return d.persona?.slots?.[0]?.model || (this.osOf(d) ? this.osOf(d) + '-VM' : d.model); }
  async saveConsoleLog(d: LabDevice) {
    try {
      const path = await this.backend.chooseSaveFile(tr('Save Console Log'), d.hostname + '-console-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.log', [{ displayName: 'Log', pattern: '*.log;*.txt' }]);
      if (!path) return;
      const text = await this.backend.emuConsoleLog(d.id);
      await this.backend.saveTextFile(path, text);
      this.ui.toast(tr('Saved the console log of {0}', d.hostname), 'success');
    } catch (e) { this.ui.error(e); }
  }
  /** Switches moving to another host: drawn where they go, with the step, until the move is done. */
  private moveSpot = new Map<string, { to: string; x: number; y: number }>();
  protected moves = computed(() => {
    this.moved();
    const out: { id: string; name: string; to: string; step: string; pct: number; rest: string; role: DevRole; look: IconStyle; x1: number; y1: number; x2: number; y2: number }[] = [];
    for (const d of this.devs()) {
      if (!d.movingTo) continue;
      const p = this.pos(d);
      let at = this.moveSpot.get(d.id);
      if (!at || at.to !== d.movingTo) {
        const there = this.devs().filter(x => x.id !== d.id && this.hostOfDev(x) === d.movingTo).map(x => this.pos(x));
        at = there.length ? { to: d.movingTo, x: Math.max(...there.map(q => q.x)) + 180, y: there.reduce((a, q) => a + q.y, 0) / there.length } : { to: d.movingTo, x: p.x + 240, y: p.y };
        this.moveSpot.set(d.id, at);
      }
      const st = (d.stateText || '').replace(/^moving · /, ''), pg = /^(.*?) · (\d+) % · (.*)$/.exec(st);
      out.push({ id: d.id, name: d.hostname, to: this.hname(d.movingTo), step: pg ? pg[1] : st, pct: pg ? +pg[2] : -1, rest: pg ? pg[3] : '', role: this.roleOfDev(d), look: this.lookOf(d), x1: p.x, y1: p.y, x2: at.x, y2: at.y });
    }
    return out;
  });
  /** A move that ended: the switch takes the place its new copy had (on success). */
  private moveEnd = effect(() => {
    const ds = this.devs();
    for (const [id, at] of [...this.moveSpot]) {
      const d = ds.find(x => x.id === id);
      if (d?.movingTo) continue;
      this.moveSpot.delete(id);
      if (d && this.hostOfDev(d) === at.to) { this.moved.update(m => new Map(m).set(id, { x: at.x, y: at.y })); this.lab.place(id, at.x - 75, at.y - BH / 2); }
    }
  });
  /** Draw As: the device whose kind is being drawn differently, and the preview's background. */
  protected drawAs = signal<LabDevice | null>(null);
  protected drawBg = signal<'dark' | 'light'>(document.documentElement.classList.contains('light') ? 'light' : 'dark');
  protected drawDev = computed(() => { const a = this.drawAs(); return a ? this.devs().find(x => x.id === a.id) ?? null : null; });
  /** Ctrl or ⌘ with the wheel (or a trackpad pinch) zooms the canvas. */
  wheelZoom(ev: WheelEvent) { if (!ev.ctrlKey && !ev.metaKey) return; ev.preventDefault(); this.zoomBy(ev.deltaY < 0 ? 0.1 : -0.1); }
  zoomPick(v: string, cv: HTMLElement) {
    if (v === 'fit') this.fit(cv); else if (v === 'fill') this.fill(cv); else if (+v) this.zoom.set(+v / 100);
    this.zsel.set('x'); setTimeout(() => this.zsel.set(''));
  }
  fill(cv: HTMLElement) { const a = this.area(); this.zoom.set(Math.max(0.4, Math.min(2, +(cv.clientWidth / a.w).toFixed(2)))); }
  /** The hover card goes to the left of a switch when the right side would leave the visible canvas. */
  /** The Events level column: OK, INFO, WARN, FAIL. */
  protected lvName(l: string) { return ({ ok: 'OK', warn: 'WARN', error: 'FAIL' } as Record<string, string>)[l] ?? 'INFO'; }
  protected byTitle(b?: string) { return this.tr(b === 'user' ? 'You did it in Termwright' : b === 'ai' ? 'An AI agent did it through the Termwright connector' : 'Termwright did it on its own (watching the switches, retrying, checking)'); }
  /** Where the hover card goes: beside the switch (right, then left), else below or above it - wherever it fits in
   *  the part of the canvas in view, never over the switch itself. */
  protected tipPos(d: LabDevice): { x: number; y: number } {
    const p = this.pos(d), z = this.zoom(), cv = document.querySelector('.cv') as HTMLElement | null, el = document.querySelector('.ntip') as HTMLElement | null;
    const L = cv ? cv.scrollLeft / z : 0, T = cv ? cv.scrollTop / z : 0, R = cv ? (cv.scrollLeft + cv.clientWidth) / z : this.area().w, B = cv ? (cv.scrollTop + cv.clientHeight) / z : this.area().h;
    const w = el?.offsetWidth || 290, h = el?.offsetHeight || 290, g = 12, m = 6;
    const box = { l: p.x - 75, r: p.x + 75, t: p.y - BH / 2, b: p.y + BH / 2 + 34 };
    const cy = (y: number) => Math.max(T + m, Math.min(y, B - h - m)), cx = (x: number) => Math.max(L + m, Math.min(x, R - w - m));
    const opts = [{ x: box.r + g, y: cy(box.t - 10) }, { x: box.l - g - w, y: cy(box.t - 10) }, { x: cx(p.x - w / 2), y: box.b + g }, { x: cx(p.x - w / 2), y: box.t - g - h }];
    const room = (o: { x: number; y: number }) => Math.max(0, Math.min(o.x + w, R) - Math.max(o.x, L)) * Math.max(0, Math.min(o.y + h, B) - Math.max(o.y, T));
    return opts.find(o => room(o) >= w * h - 1) ?? opts.reduce((a, o) => (room(o) > room(a) ? o : a));
  }
  onScroll(cv: HTMLElement) { this.scrollAt.set({ x: cv.scrollLeft, y: cv.scrollTop, w: cv.clientWidth, h: cv.clientHeight }); }
  /** The small map: every switch as a dot in its host's colour, the hosts' areas, and the part in view. */
  protected mini = computed(() => {
    const a = this.area(), z = this.zoom(), v = this.scrollAt(), W = 180, s = W / a.w, H = Math.max(60, Math.min(130, a.h * s));
    const k = Math.min(s, H / a.h);
    this.moved();
    return { w: W, h: H,
      dots: this.devs().map(d => { const p = this.pos(d); return { id: d.id, x: p.x * k, y: p.y * k, c: this.multi() ? this.hcol(this.hostOfDev(d)) : this.problem(d) ? '#f07a3a' : '#8f94a0' }; }),
      zones: this.hostMode() === 'areas' ? this.zones().map(q => ({ host: q.host, x: q.x * k, y: q.y * k, w: q.w * k, h: q.h * k, c: q.c })) : [],
      vx: v.x / z * k, vy: v.y / z * k, vw: Math.min(W, v.w / z * k), vh: Math.min(H, v.h / z * k) };
  });
  miniGo(ev: MouseEvent, cv: HTMLElement) {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect(), a = this.area(), k = Math.min(180 / a.w, (this.mini().h) / a.h);
    cv.scrollTo({ left: ((ev.clientX - r.left - 6) / k) * this.zoom() - cv.clientWidth / 2, top: ((ev.clientY - r.top - 6) / k) * this.zoom() - cv.clientHeight / 2, behavior: 'smooth' });
  }
  protected readonly arrangeStyles = [
    { k: 'auto', name: 'Auto (best fit)', tip: 'Tries the styles and keeps the one with the fewest crossings and the shortest cables' },
    { k: 'layered', name: 'Layered', tip: 'Rows by distance from the core' },
    { k: 'spine-leaf', name: 'Spine-leaf', tip: 'Spines on top, leaves below' },
    { k: 'tree', name: 'Tree', tip: 'A root with its branches below' },
    { k: 'ring', name: 'Ring', tip: 'In a circle, in cable order' },
    { k: 'star', name: 'Star', tip: 'The best connected switch in the middle' },
    { k: 'mesh', name: 'Full mesh', tip: 'In a circle, so every cable is a chord' },
    { k: 'grid', name: 'Grid', tip: 'Rows and columns' },
    { k: 'organic', name: 'Organic', tip: 'Connected switches close together' },
  ];
  /** The style used last for this lab (remembered in the app; the positions themselves are saved in the lab). */
  protected arrangeLast = signal(((): string => { try { return localStorage.getItem('tw.lab.arrange.' + (this.tab().labKind ?? '')) ?? ''; } catch { return ''; } })());
  /** Positions before the last Arrange, for one Undo. */
  protected arrangeUndo = signal<Map<string, { x: number; y: number }> | null>(null);
  /** Arranges the switches in a style without clutter: all of them, or only the selected ones (the rest stay put). */
  async arrangeAs(style: string) {
    const all = this.devs(); if (all.length < 2) return;
    const pick = this.ms().size > 1 ? all.filter(d => this.ms().has(d.id)) : all, ids = new Set(pick.map(d => d.id));
    try {
      const res = await this.backend.layoutGraph({
        style,
        nodes: all.map(d => { const p = this.pos(d); return { id: d.id, w: 150, h: BH + 40, x: p.x, y: p.y, pinned: !ids.has(d.id) }; }),
        edges: this.links().filter(l => all.some(d => d.id === l.a) && all.some(d => d.id === l.b)).map(l => ({ a: l.a, b: l.b })),
      });
      const before = new Map<string, { x: number; y: number }>(all.map(d => [d.id, { ...this.pos(d) }] as const));
      const m = new Map(this.moved());
      for (const r of res.nodes ?? []) {
        if (!ids.has(r.id)) continue;
        const p = { x: Math.max(90, r.x), y: Math.max(70, r.y) };
        m.set(r.id, p); this.lab.place(r.id, p.x - 75, p.y - BH / 2);
      }
      this.moved.set(m);
      this.arrangeUndo.set(before);
      this.arrangeLast.set(style);
      try { localStorage.setItem('tw.lab.arrange.' + (this.tab().labKind ?? ''), style); } catch { /* ignore */ }
    } catch (e) { this.ui.toast(errText(e), 'error'); }
  }
  undoArrange() {
    const b = this.arrangeUndo(); if (!b) return;
    const m = new Map(this.moved());
    for (const [id, p] of b) { m.set(id, p); this.lab.place(id, p.x - 75, p.y - BH / 2); }
    this.moved.set(m); this.arrangeUndo.set(null);
  }
  /** Each host's switches together, hosts side by side (three to a row). */
  async arrangeByHost() {
    if (!(await this.ui.confirm(tr('Arrange by Host'), tr('Each host’s switches are put together, the hosts side by side. Cables stay as they are.'), tr('Arrange')))) return;
    const hosts = this.hostUse().map(u => u.host); let bx = 0, by = 0, rowH = 0, col = 0;
    const m = new Map(this.moved());
    for (const h of hosts) {
      const ds = this.devs().filter(d => this.hostOfDev(d) === h); if (!ds.length) continue;
      const cols = Math.max(1, Math.ceil(Math.sqrt(ds.length))), rows = Math.ceil(ds.length / cols);
      ds.forEach((d, i) => { const p = { x: 140 + bx + (i % cols) * 180, y: 130 + by + Math.floor(i / cols) * 160 }; m.set(d.id, p); this.lab.place(d.id, p.x - 75, p.y - BH / 2); });
      bx += cols * 180 + 120; rowH = Math.max(rowH, rows * 160); col++;
      if (col === 3) { col = 0; bx = 0; by += rowH + 110; rowH = 0; }
    }
    this.moved.set(m);
  }
  /** Each host's management, for the header menu and the status bar. */
  protected mgRows = computed(() => {
    const v = this.st(), main = v?.host ?? '';
    const short: Record<string, string> = { cloud: tr('routed'), lan: tr('bridged'), nat: 'NAT', bridge: tr('lab bridge'), forward: tr('port forwarding') };
    const rows = this.hostUse().length ? this.hostUse() : [{ host: main, name: this.hostName(), mgmt: v?.mgmt ?? '', mgmtNet: v?.mgmtNet ?? '', lanFixed: !!v?.lanFixed } as EmuHostUse];
    return rows.map(u => {
      const info = u.host === main ? v?.hostInfo : (v?.hosts ?? []).find(x => x.session === u.host)?.info;
      const kvm = (info ? info.kvm === 'yes' : !!v?.kvm) ? 'KVM' : tr('no KVM');
      const us = this.st()?.usage, one = !this.hostUse().length;
      return { host: u.host, name: u.name || this.hname(u.host), c: this.hcol(u.host), mgmt: u.mgmt, kvm,
        switches: one ? this.devs().length : u.switches, running: one ? this.running() : u.running, vcpus: one ? us?.vcpus ?? 0 : u.vcpus, cpus: one ? us?.hostCpus ?? 0 : u.cpus,
        ram: one ? us?.ram ?? 0 : u.ram, memTotal: one ? us?.hostMemTotal ?? 0 : u.memTotal, memFree: one ? us?.hostMemFree ?? 0 : u.memFree, load: one ? us?.load ?? 0 : u.load, short: short[u.mgmt] ?? u.mgmt, long: this.mgName(u),
        addr: u.mgmt === 'lan' && !u.lanFixed ? 'DHCP' : (u.mgmtNet || '').split('/')[0] || tr('Addresses') };
    });
  });
  protected mgSummary = computed(() => { const r = this.mgRows(); if (!r.length) return ''; if (r.length === 1) return r[0].name + ' · ' + r[0].short; const t = this.totals(); return tr('{0} hosts', r.length) + (t?.c ? ' · ' + tr('{0} % vCPU', Math.round(100 * t.v / t.c)) : ''); });
  /** What is going on now, for the status bar: the first busy switch (and how many more). */
  protected busyLine = computed(() => {
    const b = this.devs().filter(d => /moving|starting|booting|saving|copying|resuming|stopping/i.test(d.stateText || d.state || ''));
    return b.length ? b[0].hostname + ': ' + tr(b[0].stateText || b[0].state || '') + (b.length > 1 ? ' · ' + tr('{0} more', b.length - 1) : '') : '';
  });
  /** What is under way now, for the header: moves first, then copies, boots and the rest. */
  protected jobs = computed(() => {
    const out: string[] = [], busy = (d: LabDevice) => (d.stateText || d.state || '');
    for (const d of this.devs()) if (/^moving/i.test(busy(d))) out.push('⇄ ' + d.hostname + ': ' + busy(d).replace(/^moving · /i, ''));
    for (const d of this.devs()) if (/copying|uploading|saving|resuming/i.test(busy(d)) && !/^moving/i.test(busy(d))) out.push(d.hostname + ': ' + tr(busy(d)));
    const q = (this.st()?.downloadQueue ?? []).length; if (q) out.push(tr('{0} images downloading or waiting', q));
    return out;
  });
  jobsTip() { return this.jobs().join('\n') + '\n\n' + tr('Click for the Events'); }
  protected totals = computed(() => {
    const u = this.hostUse(); if (!u.length) return null;
    return { v: u.reduce((a, x) => a + (x.vcpus || 0), 0), c: u.reduce((a, x) => a + (x.cpus || 0), 0), r: u.reduce((a, x) => a + (x.ram || 0), 0), m: u.reduce((a, x) => a + (x.memTotal || 0), 0) };
  });
  /** The host whose management the chip shows ('' = the lab's own). */
  protected mgHost = signal('');
  protected mg = computed(() => {
    const v = this.st(), main = v?.host ?? '', h = this.mgHost() && this.hostUse().some(u => u.host === this.mgHost()) ? this.mgHost() : main;
    const u = this.hostUse().find(x => x.host === h), info = h === main ? v?.hostInfo : (v?.hosts ?? []).find(x => x.session === h)?.info;
    return { host: h, main: h === main, mgmt: u?.mgmt ?? v?.mgmt ?? '', mgmtNet: u?.mgmtNet ?? v?.mgmtNet ?? '', cloudGw: u?.cloudGw ?? v?.cloudGw ?? '', lanFixed: u ? !!u.lanFixed : !!v?.lanFixed, lanAddr: info?.lanAddr ?? '', gateway: info?.gateway ?? '' };
  });
  protected tail = signal('');
  protected zoom = signal(1);
  protected linkMode = signal(false);
  protected linkA = signal<{ id: string; port: string } | null>(null);
  protected readonly GRID = 40;
  protected portPick = signal<{ id: string; ports: string[]; all: { name: string; short: string; peer: string }[]; x: number; y: number; side: 'a' | 'b' } | null>(null);
  protected ptIcon = 16;
  protected page = signal<'' | 'configure' | 'images' | 'templates' | 'hosts' | 'new' | 'onhosts' | 'traffic' | 'overview'>('');
  protected hostPick = signal('');
  protected cfgId = signal('');
  protected dockH = signal(this.savedDockH());
  private savedDockH() { try { return Math.min(700, Math.max(90, +(localStorage.getItem('tw.lab.dockH') ?? '') || 190)); } catch { return 190; } }
  /** The Appliances page has nothing in the bottom pane: it keeps only its tabs (dragging or a tab opens it again). */
  protected dockPeek = signal(false);
  protected dockLow = computed(() => this.isAppl() && !this.dockPeek());
  private readonly dockPeekReset = effect(() => { this.page(); untracked(() => this.dockPeek.set(false)); });
  gripDown(ev: PointerEvent) {
    this.dockPeek.set(true);
    ev.preventDefault();
    const y0 = ev.clientY, h0 = this.dockH();
    const mv = (e: PointerEvent) => this.dockH.set(Math.min(Math.round(window.innerHeight * 0.75), Math.max(90, h0 + (y0 - e.clientY))));
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); try { localStorage.setItem('tw.lab.dockH', String(this.dockH())); } catch { /* not kept */ } };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  }
  async copyDock() {
    const text = this.dock() === 'inv' ? ['host,switch,state,console,management,cpu %,memory MB,ram MB', ...this.inventory().flatMap(g => g.devs.map(d => [g.host, d.hostname, d.state || (d.running ? 'running' : 'stopped'), g.host + ':' + d.console, d.ssh ?? '', (d.cpu ?? 0).toFixed(0), d.memUsed ?? '', d.ram ?? ''].join(',')))].join('\n') : this.dock() === 'clog' ? this.clog() : this.dock() === 'log' ? (this.elog()?.tail ?? '') : this.dock() === 'cap' ? this.packetsShown().map(p => [p.no, p.time.toFixed(3), p.src, p.dst, p.proto, p.len, p.info].join('\t')).join('\n') : this.dock() === 'events' ? [...(this.st()?.events ?? [])].map(e => this.time(e.at) + '  ' + (e.host ? this.hname(e.host) : '-') + '  ' + e.name + '  ' + this.lvName(e.level) + '  ' + (e.by || 'system').toUpperCase() + '  ' + e.text).join('\n') : this.tail();
    try { await navigator.clipboard.writeText(text); this.ui.toast(tr('Copied'), 'success'); } catch { this.ui.error(tr('Could not copy')); }
  }
  async clearEvents() { try { this.lab.emu.set(await this.backend.emuClearEvents()); } catch { /* ignore */ } }
  protected preset = signal('');
  protected ghost = signal<{ names: string[]; cable: string } | null>(null);
  protected ghosts = computed(() => {
    const g = this.ghost(); if (!g) return [];
    let maxY = 0; for (const d of this.devs()) maxY = Math.max(maxY, this.pos(d).y);
    const y0 = this.devs().length ? maxY + 150 : 100;
    const spine = g.cable === 'leaf-spine' && !this.devs().length;
    return g.names.map((name, i) => {
      if (spine && i < 2) return { name, x: 300 + i * 260, y: y0 };
      const k = spine ? i - 2 : i, per = 6;
      return { name, x: 120 + (k % per) * 170, y: y0 + (spine ? 150 : 0) + Math.floor(k / per) * 150 };
    });
  });
  protected ghostLines = computed(() => {
    const g = this.ghost(), gs = this.ghosts(); if (!g || !gs.length) return [];
    const out: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const j = (a: { x: number; y: number }, b: { x: number; y: number }) => out.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    const old = this.devs();
    if (g.cable === 'leaf-spine') {
      const cores = old.length >= 2 ? [this.pos(old[0]), this.pos(old[1])] : gs.slice(0, 2);
      if (!old.length && gs.length > 1) j(gs[0], gs[1]);
      for (const l of old.length >= 2 ? gs : gs.slice(2)) for (const c of cores) j(c, l);
    } else if (g.cable === 'chain' || g.cable === 'ring') {
      const seq = [...(old.length ? [this.pos(old[old.length - 1])] : []), ...gs];
      for (let k = 0; k + 1 < seq.length; k++) j(seq[k], seq[k + 1]);
      if (g.cable === 'ring' && seq.length > 2) j(seq[seq.length - 1], seq[0]);
    }
    return out;
  });
  protected mouse = signal<{ x: number; y: number } | null>(null);
  private moved = signal(new Map<string, { x: number; y: number }>());
  private dragging: { id: string; dx: number; dy: number; moved: boolean; q0: { x: number; y: number }; grp: { id: string; x: number; y: number }[]; ext: { tp: { t: EmuTester; x: number; y: number }[]; cloud: { h: string; x: number; y: number }[]; hub: { h: LabHub; x: number; y: number }[] } | null } | null = null;
  private palDrag: Pal | null = null;
  private timer: ReturnType<typeof setInterval>;

  private wfAsked = false;
  constructor() {
    // the workflow picture shows once each time an emulated lab opens, unless turned off (Help → Emulated Lab Workflow… shows it any time)
    effect(() => { if (this.visible() && this.emu() && !this.wfAsked) { this.wfAsked = true; if (!labWorkflowHidden()) setTimeout(() => this.ui.open('labWorkflow'), 0); } });
    effect(() => { if (this.visible()) { this.lab.kind.set(this.emu() ? 'emu' : 'sim'); this.lab.watch('ws-' + this.tab().id, true); void this.lab.refresh(); } else this.lab.watch('ws-' + this.tab().id, false); });
    effect(() => { const k = this.tgtKey(); untracked(() => this.tgtPick.set(this.lsGet(k, ''))); });
    effect(() => { const t = this.tgt(); untracked(() => this.lab.target.set(this.emu() ? t : '')); });
    effect(() => { if (this.visible() && this.emu()) untracked(() => void this.loadHs()); });
    effect(() => { const q = this.evView.q(); untracked(() => this.findEvents(q)); });
    effect(() => { const ev = this.st()?.events; const last = ev?.[ev.length - 1]?.at; const open = this.dock() === 'events'; untracked(() => { if (open && last !== this.evLast) { this.evLast = last; this.findEvents(this.evView.q()); } }); }); // new events: the whole log again
    this.timer = setInterval(() => { if (this.visible() && this.emu() && ++this.hsTick % 2 === 0) void this.loadHs(); if (this.visible() && this.emu() && this.dock() === 'console') void this.loadTail(); if (this.visible() && this.emu() && this.dock() === 'log') void this.loadLog(); if (this.visible() && this.emu() && (this.dock() === 'changes' || ++this.chTick % 10 === 1)) void this.loadChanges(); if (this.visible() && this.emu() && this.dock() === 'cap' && this.capCur()?.running) void this.loadCaps(); if (this.visible() && this.emu() && this.dock() !== 'cap' && ++this.capTick % 5 === 1) void this.backend.emuCaptures().then(c => this.caps.set(c ?? []), () => undefined); if (this.visible() && this.emu() && !this.trafTimer && (this.dock() === 'traffic' || this.page() === 'traffic' || !this.traf() || ++this.trafTick % 5 === 0)) void this.loadTraf(); }, 3000);
  }
  @HostListener('document:keydown', ['$event']) onDelKey(e: KeyboardEvent) {
    if (this.visible() && (e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey) && !(e.target as HTMLElement)?.closest?.('.xterm')) { e.preventDefault(); this.palOpen.set(!this.palOpen()); return; }
    if (!this.visible() || (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable], .xterm')) return;
    if ((e.key === 'a' || e.key === 'A') && (e.metaKey || e.ctrlKey) && this.devs().length > 1) { e.preventDefault(); this.sel.set(''); this.ms.set(new Set(this.devs().map(d => d.id))); return; }
    if (this.emu() && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && ['d', 'c', 'v'].includes(e.key.toLowerCase()) && !window.getSelection()?.toString()) {
      const k = e.key.toLowerCase(), sel = this.selDevIds();
      if (k === 'd' && sel.length) { e.preventDefault(); void this.dup(sel); return; }
      if (k === 'c' && sel.length) { e.preventDefault(); this.copyDevs(sel); return; }
      if (k === 'v' && this.copied.length) { const ids = this.copied.filter(id => this.devs().some(x => x.id === id)); if (ids.length) { e.preventDefault(); void this.dup(ids); } return; }
    }
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    const ids = this.msCount() > 1 ? [...this.ms()] : this.sel() ? [this.sel()] : [];
    if (ids.length || this.msCount() > 1) { e.preventDefault(); void this.removeMany(ids); return; }
    const sn = (this.st()?.notes ?? []).find(n => n.id === this.selNote());
    if (sn) { e.preventDefault(); void this.delNote(sn); return; }
    if (!this.selCloud()) return;
    e.preventDefault(); void this.removeCloud(this.selCloud());
  }
  @HostListener('document:click') onDocClick() { if (this.hMenu()) this.hMenu.set(false); }
  @HostListener('document:keydown.escape') onEsc() { if (!this.visible()) return; if (this.dock() === 'cap' && this.pktNo()) { this.pktNo.set(0); return; } if (this.drawAs()) { this.drawAs.set(null); return; } if (this.cloudF()) { this.cloudF.set(null); this.revertMgmt(); return; } if (this.page()) { this.page.set(''); this.ghost.set(null); } else if (this.linkMode() || this.menu()) { this.cancelLink(); this.menu.set(null); } else { this.sel.set(''); this.selLink.set(''); this.clearMs(); } }
  /** A click on the empty canvas: nothing selected (the side panel shows the whole topology). */
  canvasClick(ev: MouseEvent) { this.endNoteEdit(); this.selNote.set(''); this.selHub.set('');
    const t = ev.target as HTMLElement;
    if (this.linkMode() || t.closest('.node, .lk, .ctb, .mini, .hleg, .menu, .bar2, .zone .zh')) return;
    if (this.bandMoved) { this.bandMoved = false; return; }
    this.sel.set(''); this.selLink.set(''); this.selCloud.set(''); this.clearMs();
  }
  ngOnDestroy() { clearInterval(this.timer); if (this.trafTimer) clearInterval(this.trafTimer); this.lab.watch('ws-' + this.tab().id, false); for (const id of Object.values(this.docked())) void this.tabs.close(id); }

  protected hostName = computed(() => (this.st()?.host ?? '').split('/').pop() ?? '');
  protected running = computed(() => this.devs().filter(d => d.running).length);
  protected counts = computed(() => {
    const c = { on: 0, boot: 0, bad: 0, off: 0, warn: 0 };
    for (const d of this.devs()) { c[this.stateOf(d)]++; if (this.warnOf(d)) c.warn++; }
    return c;
  });
  /** The inventory's search, filters and sort: every switch with the host it is on. */
  protected invView = new TableView<{ hid: string; host: string; d: LabDevice }>(() => this.inventory().flatMap(g => g.devs.map(d => ({ hid: g.id, host: g.host, d }))), [
    { key: 'switch', label: 'Switch', get: r => r.d.hostname },
    { key: 'state', label: 'State', get: r => tr(r.d.stateText || (r.d.running ? 'running' : 'stopped')) },
    { key: 'console', label: 'Console', get: r => ':' + r.d.console },
    { key: 'mgmt', label: 'Management', get: r => r.d.ssh || '' },
    { key: 'cpu', label: 'CPU', get: r => (r.d.running ? r.d.cpu ?? 0 : null), kind: 'num' },
    { key: 'mem', label: 'Memory', get: r => (r.d.running ? r.d.memUsed ?? 0 : null), kind: 'num' },
  ]);
  protected invDevs(hid: string): LabDevice[] { return this.invView.rows().filter(r => r.hid === hid).map(r => r.d); }
  /** The traffic streams' search, filters and sort. */
  protected stView = new TableView<EmuStream>(() => this.traf()?.streams ?? [], [
    { key: 'stream', label: 'Stream', get: x => x.name },
    { key: 'path', label: 'From → To', get: x => this.tpName(x.from) + ' → ' + (x.to ? this.tpName(x.to) : x.dstIp || tr('all')) },
    { key: 'frame', label: 'Frame', get: x => x.kind.toUpperCase() + ' ' + (x.sizeMode === 'imix' ? 'IMIX' : x.size) },
    { key: 'rate', label: 'Rate', get: x => x.pps, kind: 'num' },
    { key: 'sent', label: 'Sent', get: x => this.resOf(x.id)?.tx ?? null, kind: 'num' },
    { key: 'recv', label: 'Received', get: x => this.resOf(x.id)?.rx ?? null, kind: 'num' },
    { key: 'loss', label: 'Loss', get: x => { const r = this.resOf(x.id); return r?.expected ? r.loss : null; }, kind: 'num' },
    { key: 'lat', label: 'Latency', get: x => { const r = this.resOf(x.id); return r && r.latAvg >= 0 ? r.latAvg : null; }, kind: 'num' },
    { key: 'order', label: 'Order', get: x => { const r = this.resOf(x.id); return r?.tx ? (r.ooo ?? 0) + (r.dup ?? 0) : null; }, kind: 'num' },
    { key: 'result', label: 'Result', get: x => { const r = this.resOf(x.id); return r?.running ? tr('running') : r?.result === 'pass' ? 'PASS' : r?.result === 'fail' ? 'FAIL' : ''; } },
  ]);
  /** A search goes through the whole kept Events log (the view itself carries only the newest 200). */
  private evFound = signal<LabEvent[] | null>(null);
  private evFindT?: ReturnType<typeof setTimeout>;
  private evFindQ = '';
  private evLast: string | undefined;
  protected evShowSel = computed(() => { const v = this.ui.settings()?.labEventsShow ?? ''; return v.startsWith('days:') ? 'days' : v; });
  protected evDays = computed(() => { const v = this.ui.settings()?.labEventsShow ?? ''; return v.startsWith('days:') ? +v.slice(5) || 0 : 0; });
  async setEvShow(v: string) {
    const st = this.ui.settings(); if (!st) return;
    if (v === 'days') { const n = await this.ui.input(tr('Events of the Last Days'), tr('How many days (today counts as one)'), String(this.evDays() || 7)); const k = Math.round(Number(n)); if (!n || !(k >= 1)) { this.ui.settings.set({ ...st }); return; } v = 'days:' + k; }
    await this.ui.saveSettings({ ...st, labEventsShow: v });
    this.findEvents(this.evView.q());
  }
  protected events: Signal<LabEvent[]> = computed<LabEvent[]>(() => [...(this.evFound() ?? this.st()?.events ?? [])].reverse());
  /** The Events tab shows the whole kept log (2,500 lines), searched on the backend; the view itself carries only the newest 200. */
  private findEvents(q: string) {
    clearTimeout(this.evFindT);
    if (!this.emu()) { this.evFound.set(null); return; }
    this.evFindT = setTimeout(async () => { this.evFindQ = q; try { const r = await this.backend.emuEventsFind(q); if (this.evFindQ === q) this.evFound.set(r ?? []); } catch { this.evFound.set(null); } }, q ? 300 : 0);
  }
  /** The emulator's log, line by line (time, level, host, switch, message; continued lines joined). */
  protected logRows = computed(() => {
    const out: { time: string; at: string; level: string; lvl: string; host: string; sw: string; text: string }[] = [];
    for (const l of (this.elog()?.tail ?? '').split('\n')) {
      const m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d+) (\S+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(l);
      if (m) { const lv = m[3].toLowerCase(); out.push({ time: m[2], at: m[1] + ' ' + m[2], level: m[3], lvl: lv === 'warn' ? 'warn' : lv === 'error' ? 'error' : 'info', host: m[4] === '-' ? '' : this.hname(m[4]) || m[4], sw: m[5] === '-' ? '' : m[5], text: m[6] }); }
      else if (out.length && l.trim()) out[out.length - 1].text += '\n' + l.trim();
    }
    return out.reverse();
  });
  protected logView = new TableView<{ time: string; at: string; level: string; lvl: string; host: string; sw: string; text: string }>(() => this.logRows(), [
    { key: 'time', label: 'Time', get: e => e.at },
    { key: 'level', label: 'Level', get: e => e.level },
    { key: 'host', label: 'Host', get: e => e.host },
    { key: 'switch', label: 'Switch', get: e => e.sw },
    { key: 'message', label: 'Message', get: e => e.text },
  ]);
  protected evView = new TableView<any>(() => this.events(), [
    { key: 'time', label: 'Time', get: e => Date.parse(e.at) || 0, kind: 'num' },
    { key: 'host', label: 'Host', get: e => (e.host ? this.hname(e.host) : tr('this computer')) },
    { key: 'switch', label: 'Switch', get: e => e.name },
    { key: 'level', label: 'Level', get: e => this.lvName(e.level) },
    { key: 'trigger', label: 'Trigger', get: e => (e.by || 'system').toUpperCase() },
    { key: 'message', label: 'Message', get: e => e.text },
  ]);
  protected problems = computed(() => (this.st()?.events ?? []).filter(e => e.level === 'error').length);
  protected readonly roles = ROLES;
  protected readonly looks = ICON_STYLES;
  protected defLook = computed(() => { const v = this.st()?.iconStyle; return (!v || v === 'blue' ? 'rack' : v) as IconStyle; }); // Rack front by default (Classic 3-D was taken out)
  lookOf(d: LabDevice): IconStyle { return (d.iconStyle || this.defLook()) as IconStyle; }
  kindOf(d: LabDevice) { return d.persona?.slots?.[0]?.model || d.model || tr('this image'); }
  async setLook(d: LabDevice, k: IconStyle) { this.menu.set(null); try { await this.backend.emuSetIconStyle(d.id, k === this.defLook() ? '' : k); await this.lab.refresh(); } catch (e) { this.ui.error(e); } }
  async setDefLook(k: string) { try { await this.backend.emuSetIconStyle('', k); await this.lab.refresh(); } catch (e) { this.ui.error(e); } }
  async uplink(d: LabDevice) {
    this.menu.set(null);
    let free: string[] = [];
    try { free = (await this.backend.emuFreePorts(d.id)) ?? []; } catch { /* none */ }
    const p = await this.ui.input(tr('Port on the Host’s Network'), tr('Data port of {0} to put on the host’s network (free: {1})', d.hostname, free.slice(0, 12).join(', ') + (free.length > 12 ? '…' : '')), free[free.length - 1] ?? '');
    if (p) await this.setUplink(d, p.trim(), true);
  }
  async setUplink(d: LabDevice, port: string, on: boolean) {
    this.menu.set(null);
    try { await this.backend.emuSetUplink(d.id, port, on); await this.lab.refresh(); this.ui.toast(on ? tr('{0} {1} goes on the host’s network when it starts (or restarts)', d.hostname, port) : tr('{0} {1} comes off the host’s network when it restarts', d.hostname, port)); } catch (e) { this.ui.error(e); }
  }
  palRole(p: Pal): DevRole { return p.board ? 'mcu' : p.pc ? 'pc' : p.cls === 'l' ? 'server' : roleOf((p.tpl?.model || '') + ' ' + p.name, p.os); }
  async setRole(d: LabDevice, r: DevRole) { this.menu.set(null); try { await this.backend.emuSetRole(d.id, r === this.defRole(d) ? '' : r); await this.lab.refresh(); } catch (e) { this.ui.error(e); } }
  /** What the switch is drawn as: the role chosen in Configure…, else one from its model. */
  /** The microcontrollers Termwright emulates (Espressif's QEMU), and their firmwares. */
  protected boards = signal<EmuBoard[]>([]);
  private boardsAsked = effect(() => { if (this.emu() && !untracked(() => this.boards().length)) void this.backend.emuBoards().then(b => this.boards.set(b ?? []), () => undefined); });
  boardOf(k: string) { return this.boards().find(b => b.key === k); }
  firmwareFor(board: string) { return (this.st()?.images ?? []).filter(i => i.board === board); }
  async flashFw(d: LabDevice, imageId: string) {
    if (!imageId || imageId === d.image) return;
    const im = (this.st()?.images ?? []).find(i => i.id === imageId);
    if (!(await this.ui.confirm(tr('Flash {0}?', im?.name ?? imageId), tr('{0} gets this firmware: its flash is made again from it (what the old firmware saved goes) and it starts again.', d.hostname), tr('Flash')))) { await this.lab.refresh(); return; }
    try { await this.backend.emuFlashFirmware(d.id, imageId); await this.lab.refresh(); this.ui.toast(tr('Flashed {0}', im?.name ?? ''), 'success'); } catch (e) { this.ui.error(e); await this.lab.refresh(); }
  }
  async setGdb(d: LabDevice, on: boolean) { try { await this.backend.emuSetGdb(d.id, on); await this.lab.refresh(); } catch (e) { this.ui.error(e); } }
  /** GDB's server listens on the host itself: an SSH tunnel to it, then target remote. */
  copyGdb(d: LabDevice) {
    const h = this.hostOfDev(d), port = d.gdb ?? 0, addr = this.addrOfHost(h) || this.hname(h);
    if (h === LOCAL_HOST) { void this.backend.clipboardSet(`target remote localhost:${port}`).then(() => this.ui.toast(tr('Copied: the GDB line'), 'success')); return; } // on this computer: no tunnel
    void this.backend.clipboardSet(`ssh -N -L ${port}:127.0.0.1:${port} ${addr}\n# then, in GDB:\ntarget remote localhost:${port}`).then(() => this.ui.toast(tr('Copied: the SSH tunnel and the GDB line'), 'success'));
  }
  svcOf(s: EmuServer) { return [{ n: 'HTTP', on: s.http }, { n: 'FTP', on: s.ftp }, { n: 'TFTP', on: s.tftp }, { n: 'DHCP', on: s.dhcp }]; }
  roleOfDev(d: LabDevice): DevRole { return (d.role as DevRole) || this.defRole(d); }
  defRole(d: LabDevice): DevRole { return d.board ? 'mcu' : d.server ? 'server' : d.computer ? 'pc' : roleOf(d.persona?.slots?.[0]?.model || d.model, d.os, d.image ?? ''); }
  /** The address shown under a computer's name: its first data-port address. */
  dataAddr(d: LabDevice) {
    for (const p of Object.keys({ ...(d.addrs ?? {}), ...(d.running ? d.net?.addrs ?? {} : {}) }).map(Number).sort((a, b) => a - b)) {
      const a = (d.running && d.addrsSeen?.[p]) || d.addrs?.[p];
      if (a && a !== 'dhcp') return a.split(',')[0].trim();
    }
    return '';
  }
  protected pcWin = signal('');
  protected pcDev = computed(() => this.devs().find(x => x.id === this.pcWin()));
  /** The ports of a computer with an address set, or port 1. */
  netPorts(d: LabDevice) { const p = [...new Set([...Object.keys(d.addrs ?? {}), ...Object.keys(d.addrs6 ?? {})].map(Number))].sort((a, b) => a - b); return p.length ? p : [1]; }
  portSum(d: LabDevice, p: number) {
    const a = d.addrs?.[p], a6 = d.addrs6?.[p], seen = d.running ? d.net?.addrs?.[p] : '';
    const v4 = a === 'dhcp' ? 'DHCP' + (seen ? ' · ' + seen.split(',')[0] : '') : a || '';
    return [v4, a6 === 'auto' ? 'IPv6 auto' : a6 || ''].filter(Boolean).join(' · ') || tr('no address');
  }
  /** What a computer's ports are cabled to (port → "leaf-1 5"). */
  pcLinks(d: LabDevice) {
    const m: Record<number, string> = {};
    for (const k of this.st()?.links ?? []) { if (k.a === d.id) m[+k.aPort] = this.nameOf(k.b) + ' ' + k.bPort; else if (k.b === d.id) m[+k.bPort] = this.nameOf(k.a) + ' ' + k.aPort; }
    return m;
  }
  pcCapture(d: LabDevice, p: number) { this.pcWin.set(''); void this.startCap({ a: d.id, aPort: String(p), b: '', bPort: '' }); this.dock.set('cap'); }
  // CPU as kubectl counts it: millicores (1000m = one host core). The request is its share when the host is busy
  // (a cgroup weight: nothing is reserved), the limit the most it may use (cgroup cpu.max); both apply at once.
  reqM(d: LabDevice) { return d.cpuReq ?? 0; }
  limM(d: LabDevice) { return d.cpuLim ?? (d.cpuMax ? Math.round(d.cpuMax * 1000) : 0); }
  nowM(d: LabDevice) { return d.running ? Math.round((d.cores ?? 0) * 1000) : 0; }
  capM(d: LabDevice) { return Math.max(1, d.cpus || 1) * 1000; }
  cpuPos(d: LabDevice, m: number) { return Math.min(100, (100 * m) / this.capM(d)); }
  mc(m: number) { return Math.round(m) + 'm'; }
  /** "250m", "250", "0.5", "1.5 cores" → millicores; "" or "none" → 0; null when it cannot be read. */
  parseM(t: string): number | null {
    const s = (t ?? '').trim().toLowerCase();
    if (!s || s === 'none' || s === '-') return 0;
    const m = /^(\d+(?:\.\d+)?)\s*(m|cores?|c)?$/.exec(s);
    if (!m) return null;
    const n = parseFloat(m[1]);
    return m[2] === 'm' || (!m[2] && n >= 10) ? Math.round(n) : Math.round(n * 1000);
  }
  async setReq(d: LabDevice, t: string) { const m = this.parseM(t); if (m === null) { this.ui.error(tr('Write millicores (250m) or cores (0.5); empty for none')); return; } await this.setCPUReq(d, m, this.limM(d)); }
  async setLim(d: LabDevice, t: string) { const m = this.parseM(t); if (m === null) { this.ui.error(tr('Write millicores (500m) or cores (1.5); empty for no limit')); return; } await this.setCPUReq(d, this.reqM(d), m); }
  async setCPUReq(d: LabDevice, req: number, lim: number) {
    if (lim && req > lim) { this.ui.error(tr('The request ({0}) cannot be more than the limit ({1})', this.mc(req), this.mc(lim))); return; }
    try { await this.backend.emuSetCPUReq(d.id, req, lim); await this.lab.refresh(); } catch (e) { this.ui.error(e); }
  }
  /** What to change when a device is held back by its limit, or uses more than it asks for. */
  cpuAdvice(d: LabDevice): { text: string; short: string; button: string; apply: () => void } | null {
    const s = d.cpuStats, lim = this.limM(d), req = this.reqM(d);
    if (!s) return null;
    const up = (m: number) => Math.min(this.capM(d), Math.ceil(m / 100) * 100);
    if (lim && (s.thr >= 10 || s.thrS >= 1)) {
      const to = up(Math.max(lim * 1.5, s.p95 * 1.25));
      if (to > lim) return { text: tr('Held back by its limit {0} times in {1} min: raise the limit to {2}.', s.thr, s.mins, this.mc(to)), short: tr('held back {0} times', s.thr), button: tr('Limit {0}', this.mc(to)), apply: () => void this.setCPUReq(d, req, to) };
    }
    if (req && s.avg > req * 1.5) {
      const to = up(s.p95);
      return { text: tr('Uses {0} on average but asks for {1}: raise the request to {2} so it keeps that share when the host is busy.', this.mc(s.avg), this.mc(req), this.mc(to)), short: tr('asks for too little'), button: tr('Request {0}', this.mc(to)), apply: () => void this.setCPUReq(d, to, lim) };
    }
    return null;
  }
  /** How many devices a limit held back (the CPU tab's badge). */
  protected cpuHeld = computed(() => this.devs().filter(d => !!this.cpuAdvice(d) && !!d.cpuStats?.thr).length);
  protected cpuHosts = computed(() => this.inventory().map(g => ({ id: g.id, host: g.host, cap: (g.cap ?? 0) * 1000, req: g.devs.reduce((a, d) => a + this.reqM(d), 0), lim: g.devs.reduce((a, d) => a + (this.limM(d) || this.capM(d)), 0), use: g.devs.reduce((a, d) => a + this.nowM(d), 0) })));
  protected cpuView = new TableView<{ host: string; d: LabDevice }>(() => this.inventory().flatMap(g => g.devs.map(d => ({ host: g.host, d }))), [
    { key: 'dev', label: 'Device', get: r => r.d.hostname },
    { key: 'host', label: 'Host', get: r => r.host },
    { key: 'vcpu', label: 'vCPU', get: r => r.d.cpus, kind: 'num' },
    { key: 'req', label: 'Request', get: r => this.reqM(r.d) || null, kind: 'num' },
    { key: 'lim', label: 'Limit', get: r => this.limM(r.d) || null, kind: 'num' },
    { key: 'now', label: 'Now', get: r => (r.d.running ? this.nowM(r.d) : null), kind: 'num' },
    { key: 'avg', label: 'Average', get: r => r.d.cpuStats?.avg ?? null, kind: 'num' },
    { key: 'p95', label: 'p95', get: r => r.d.cpuStats?.p95 ?? null, kind: 'num' },
    { key: 'peak', label: 'Peak', get: r => r.d.cpuStats?.peak ?? null, kind: 'num' },
    { key: 'over', label: 'Over request', get: r => (this.reqM(r.d) ? r.d.cpuStats?.over ?? null : null), kind: 'num' },
    { key: 'thr', label: 'Throttled', get: r => r.d.cpuStats?.thr ?? null, kind: 'num' },
    { key: 'adv', label: 'Advice', get: r => this.cpuAdvice(r.d)?.short ?? tr('fine') },
  ]);
  async setCPU(d: LabDevice, max: number, w: number) { try { await this.backend.emuSetCPU(d.id, max, w); await this.lab.refresh(); } catch (e) { this.ui.error(e); } }
  async addComputer() { try { await this.backend.emuAddComputer('', false); await this.lab.refresh(); } catch (e) { this.ui.error(e); } }
  iconState(d: LabDevice): 'run' | 'boot' | 'off' | 'idle' { const s = this.stateOf(d); return s === 'on' ? 'run' : s === 'boot' ? 'boot' : 'off'; }
  stateOf(d: LabDevice): 'on' | 'boot' | 'bad' | 'off' {
    if (!this.emu()) return d.running ? 'on' : 'off';
    // green: up (a problem shows as a "!" beside it), orange: on its way, red: down or failed
    if (d.state === 'failed') return 'bad';
    if (d.state === 'running') return 'on';
    if (d.state === 'stopped' || !d.state) return 'off';
    return 'boot';
  }
  /** The problem of a switch that is up ("" = none): it stays green, with a "!". */
  /** A message cut to its first part: what happened, not the switch's output after it (the whole text is in the tooltip and the Events log). */
  brief(t: string) {
    let s = t.replace(/\s*\([^()]*\)/g, '').replace(/:\s*"[^"]*"\s+(does|did|is|was|has)\b/, ': it $1').replace(/\s+-\s+(it printed|see|back to|read|the switch printed|the console showed).*$/i, '');
    const cut = s.search(/\s+-\s+|;\s/); if (cut > 30) s = s.slice(0, cut);
    s = s.trim(); return s ? s[0].toUpperCase() + s.slice(1) : t;
  }
  warnOf(d: LabDevice) { return this.emu() && d.running && d.state !== 'failed' ? (d.personaError || d.error || '') : ''; }
  subOf(d: LabDevice) {
    if (!this.emu()) return d.running ? d.mgmtIp.split('/')[0] : tr('stopped');
    if (d.board) return d.state === 'running' ? tr('console {0}', d.console ?? '') : tr(d.stateText || 'stopped'); // no network: its UART
    return d.state === 'running' ? this.addrOf(d) : tr(d.stateText || 'stopped');
  }
  addrOf(d: LabDevice) { return this.emu() ? (d.mgmtIp ? d.mgmtIp.split('/')[0] : d.running ? 'DHCP…' : '-') : d.mgmtIp.split('/')[0]; }
  icoOf(d: LabDevice) { const o = (d.os || '').toLowerCase(); return !this.emu() ? 's' : /voss|fabric/.test(o) ? 'v' : /linux|ubuntu|vm/.test(o) && !/exos/.test(o) ? 'l' : ''; }
  nameOf(id: string) { return this.devs().find(d => d.id === id)?.hostname ?? id; }
  gb(mb?: number) { return !mb ? '-' : mb >= 1024 ? (mb / 1024).toFixed(mb % 1024 ? 1 : 0) + ' GB' : mb + ' MB'; }
  pct(a: number, b: number) { return b ? Math.min(100, (a / b) * 100) : 0; }
  time(at: string) { const t = new Date(at); return isNaN(+t) ? '' : t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); }

  // palette
  protected groups = computed(() => {
    const items: Pal[] = [];
    if (this.emu()) {
      for (const dt of this.st()?.deviceTypes ?? []) {
        if (!dt.images?.length) continue;
        const im = (this.st()?.images ?? []).find(i => i.id === dt.images[0]);
        if (im?.board) { const bd = this.boards().find(x => x.key === im.board); items.push({ key: dt.key, board: im.board, name: bd?.name ?? im.board, sub: (im.name || '') + ' · ' + (im.flashMb || '?') + ' MB', group: tr('Microcontrollers'), ver: '', os: im.deviceType, cls: 'm', dt }); continue; }
        items.push({ key: dt.key, pc: !!im?.portAddr?.length, name: dt.model || im?.name || dt.kind, sub: dt.modules?.length ? (dt.modName || 'VIM') + ' ' + dt.modules.map(m => m.replace(/^\d+-VIM-/, '')).join(' / ') : (dt.model ? '' : im?.fileName ?? ''),
          group: dt.osName || dt.kind || tr('Other images'), ver: im?.version ?? '', os: dt.kind, cls: /voss|fabric/i.test(dt.kind + dt.osName + (im?.fileName ?? '') + (im?.deviceType ?? '')) ? 'v' : /linux|ubuntu|debian|centos|alpine|cloudimg/i.test(dt.kind + (im?.fileName ?? '') + (im?.deviceType ?? '')) ? 'l' : '', dt });
      }
      // a board without a firmware yet: MicroPython, downloaded when it is first put on the canvas
      for (const b of this.boards()) if (b.sample && !items.some(x => x.board === b.key)) items.push({ key: 'mp:' + b.key, board: b.key, sample: true, name: b.name, sub: tr('MicroPython · downloaded on first use'), group: tr('Microcontrollers'), ver: '', os: b.name, cls: 'm' });
      // templates (an image with resources and a persona model) are device types too
      for (const t of this.st()?.templates ?? []) {
        const im = (this.st()?.images ?? []).find(i => i.id === t.image);
        if (!im) continue;
        const dt = { key: 'tpl:' + t.id, model: t.model, kind: im.name, osName: '', images: [im.id], cpus: t.cpus, ram: t.ram } as unknown as EmuDeviceType;
        items.push({ key: dt.key, name: t.name, sub: [t.model, t.module, (t.cpus || im.cpus) + ' vCPU', this.gb(t.ram || im.ram)].filter(Boolean).join(' · '), group: tr('Templates'), ver: im.version ?? '', os: im.deviceType ?? im.name, cls: '', dt, tpl: t });
      }
    } else {
      for (const m of this.st()?.models ?? []) items.push({ key: m.sku, name: m.sku, sub: m.os.map(o => this.lab.osShort(o)).join(' / '), group: m.family, ver: '', os: m.os[0], cls: 's', m });
    }
    const q = this.q.trim().toLowerCase();
    const out: { name: string; ver: string; items: Pal[] }[] = [];
    for (const p of items.filter(p => !q || (p.name + ' ' + p.sub + ' ' + p.group).toLowerCase().includes(q))) {
      let g = out.find(x => x.name === p.group);
      if (!g) out.push(g = { name: p.group, ver: p.ver, items: [] });
      g.items.push(p);
    }
    return out;
  });
  dragPal(ev: DragEvent, p: Pal) { this.palDrag = p; ev.dataTransfer?.setData('text/plain', p.key); }
  dropPal(ev: DragEvent, cv: HTMLElement) {
    ev.preventDefault();
    if (this.hubDrag) { const k = this.hubDrag; this.hubDrag = null; void this.addBuiltin(k, this.toCanvas(ev, cv)); return; }
    const p = this.palDrag; this.palDrag = null;
    if (p) void this.addAt(p, this.toCanvas(ev, cv));
  }
  async addAt(p: Pal, at: { x: number; y: number } | null) {
    if (p.sample) { // its firmware first: MicroPython from micropython.org
      this.ui.toast(tr('Downloading MicroPython for the {0}…', p.name), 'info');
      try { this.lab.emu.set(await this.backend.emuSampleFirmware(p.board!)); } catch (e) { this.ui.error(e); return; }
      const got = this.groups().flatMap(g => g.items).find(x => x.board === p.board && !x.sample);
      if (!got) return;
      p = got;
    }
    const before = new Set(this.devs().map(d => d.id));
    let ok = false;
    if (this.emu()) {
      const e = this.lab.emu();
      // a microcontroller goes to this computer when it is a host here; switches never do
      const local = p.board ? (e?.hosts ?? []).find(h => h.session === LOCAL_HOST && !(h.info.problems ?? []).length)?.session ?? '' : '';
      if (!this.devs().length) {
        // a new lab: straight away on the only host (or the lab's), else the New Lab panel with this device
        const good = (e?.hosts ?? []).filter(h => !(h.info.problems ?? []).length && (p.board || h.session !== LOCAL_HOST));
        const host = local || (good.find(h => h.session === this.tgt())?.session ?? good.find(h => h.session === e?.host)?.session ?? (good.length === 1 ? good[0].session : ''));
        if (!host) { this.preset.set(p.key); this.page.set('new'); return; }
        const s0 = await this.backend.emuSuggest(p.dt?.model || p.dt?.kind || '').catch(() => null);
        const n0 = (p.dt?.model || p.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-{n}';
        {
          const made = await this.lab.addEmu({ host, groups: [{ image: p.dt!.images[0], model: p.dt!.model, module: p.tpl?.module ?? '', template: p.tpl?.id, diskGb: p.tpl?.diskGb, count: 1, names: n0, serialStart: s0?.serial ?? '', macStart: s0?.mac ?? '', cpus: p.dt!.cpus, ram: p.dt!.ram }], cabling: 'none', mgmt: '', mgmtNet: '', start: false });
          if (!made) return;
        }
        const fresh0 = this.devs().find(d => !before.has(d.id));
        if (fresh0) { const q = at ?? { x: 300, y: 200 }; this.moved.update(m => new Map(m).set(fresh0.id, q)); this.lab.place(fresh0.id, q.x, q.y); this.sel.set(fresh0.id); }
        await this.ui.refreshTree();
        return;
      }
      if (!e?.host) { this.preset.set(p.key); this.page.set('new'); return; }
      const s = await this.backend.emuSuggest(p.dt?.model || p.dt?.kind || '').catch(() => null);
      const names = (p.dt?.model || p.name).toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-{n}';
      ok = await this.lab.addEmu({ host: local || this.tgt() || e.host, groups: [{ image: p.dt!.images[0], model: p.dt!.model, module: p.tpl?.module ?? '', template: p.tpl?.id, diskGb: p.tpl?.diskGb, count: 1, names, serialStart: s?.serial ?? '', macStart: s?.mac ?? '', cpus: p.dt!.cpus, ram: p.dt!.ram }], cabling: 'none', mgmt: '', mgmtNet: '', start: false });
    } else {
      if (!this.lab.sim()?.pack) { this.dialog('list'); return; }
      ok = await this.lab.add({ groups: [{ os: p.os, model: p.name, count: 1, names: '' }], mgmtNet: '', cabling: 'none', password: '', start: false });
    }
    if (!ok) return;
    const fresh = this.devs().find(d => !before.has(d.id));
    if (fresh) {
      const q = at ?? { x: 120 + (this.devs().length % 6) * 170, y: 100 + Math.floor(this.devs().length / 6) * 150 };
      this.moved.update(m => new Map(m).set(fresh.id, q)); this.lab.place(fresh.id, q.x, q.y); this.sel.set(fresh.id);
    }
    await this.ui.refreshTree();
  }

  // canvas
  pos(d: LabDevice) {
    const m = this.moved().get(d.id); if (m) return m;
    if (d.x || d.y) return { x: d.x + 75, y: d.y + BH / 2 };
    const i = this.devs().indexOf(d); return { x: 120 + (i % 6) * 170, y: 100 + Math.floor(i / 6) * 150 };
  }
  protected area = computed(() => {
    this.moved();
    let w = 900, h = 600;
    for (const d of this.devs()) { const p = this.pos(d); w = Math.max(w, p.x + 200); h = Math.max(h, p.y + 160); }
    for (const c of this.clouds()) { w = Math.max(w, c.x + 160); h = Math.max(h, c.y + 120); }
    for (const m of this.moves()) { w = Math.max(w, m.x2 + 200); h = Math.max(h, m.y2 + 160); } // where moving switches go
    return { w, h };
  });
  /**
   * The cables, drawn so that several between the same two switches are all
   * seen: side by side, fanning out from each switch. Cables in a LAG are one
   * thicker track with a ring at each switch that has the LAG; on a switch
   * without it they fan out to their own ports (one ring: a LAG on one side).
   */
  protected lines = computed(() => {
    this.moved();
    type Lk = LabLink & { key: string };
    const pairs = new Map<string, { p: LabDevice; q: LabDevice; ls: { k: Lk; pp: string; qp: string; lp: LabLag | null; lq: LabLag | null }[] }>();
    for (const k0 of this.links()) {
      const a = this.devs().find(d => d.id === k0.a), b = this.devs().find(d => d.id === k0.b);
      if (!a || !b) continue;
      const k = { ...k0, key: k0.a + '/' + k0.aPort };
      const flip = a.id > b.id, id = flip ? b.id + '|' + a.id : a.id + '|' + b.id;
      if (!pairs.has(id)) pairs.set(id, { p: flip ? b : a, q: flip ? a : b, ls: [] });
      pairs.get(id)!.ls.push(flip ? { k, pp: k.bPort, qp: k.aPort, lp: k.lagB ?? null, lq: k.lagA ?? null } : { k, pp: k.aPort, qp: k.bPort, lp: k.lagA ?? null, lq: k.lagB ?? null });
    }
    const out: { key: string; link: Lk; tip: string; tun: boolean; down: boolean; warn: boolean; paths: { d: string; up: boolean; down: boolean; thick: boolean; cap?: boolean }[]; caps: { x: number; y: number }[]; rings: { x: number; y: number }[]; labels: { x: number; y: number; t: string; w: number; lag: boolean }[] }[] = [];
    const P = (v: { x: number; y: number }) => v.x.toFixed(1) + ' ' + v.y.toFixed(1);
    const lw = (t: string) => t.length * 6.2 + 10;
    for (const { p, q, ls } of pairs.values()) {
      const pa = this.pos(p), pb = this.pos(q), tun = this.multi() && this.hostOfDev(p) !== this.hostOfDev(q);
      // the layout (fan, labels, rings) keeps to the boxes; the cables go on to where the drawings are
      const A0 = this.edge(pa, pb), B0 = this.edge(pb, pa), A1 = this.edge(pa, pb, p), B1 = this.edge(pb, pa, q);
      const out1 = (c: { x: number; y: number }, x: { x: number; y: number }, y: { x: number; y: number }) => Math.hypot(x.x - c.x, x.y - c.y) >= Math.hypot(y.x - c.x, y.y - c.y);
      const A = out1(pa, A1, A0) ? A1 : A0, B = out1(pb, B1, B0) ? B1 : B0;
      const dA = Math.hypot(A.x - A1.x, A.y - A1.y), dB = Math.hypot(B.x - B1.x, B.y - B1.y);
      const L = Math.hypot(B.x - A.x, B.y - A.y) || 1, u = { x: (B.x - A.x) / L, y: (B.y - A.y) / L }, n = { x: -u.y, y: u.x };
      const reach = (d: string) => {
        const m = /^M(-?[\d.]+) (-?[\d.]+)/.exec(d), z = /(-?[\d.]+) (-?[\d.]+)$/.exec(d);
        if (m && dA) { const x = +m[1], y = +m[2]; if (Math.abs((x - A.x) * u.x + (y - A.y) * u.y) < .6) d = 'M' + P({ x: x - u.x * dA, y: y - u.y * dA }) + ' L' + d.slice(1); }
        if (z && dB) { const x = +z[1], y = +z[2]; if (Math.abs((x - B.x) * u.x + (y - B.y) * u.y) < .6) d += ' L' + P({ x: x + u.x * dB, y: y + u.y * dB }); }
        return d;
      };
      const at = (o: { x: number; y: number }, along: number, side: number) => ({ x: o.x + u.x * along + n.x * side, y: o.y + u.y * along + n.y * side });
      // tracks: a LAG (by its names at both ends) is one, every other cable its own
      const tracks: (typeof ls)[] = [];
      const byLag = new Map<string, typeof ls>();
      for (const l of ls) {
        if (!l.lp && !l.lq) { tracks.push([l]); continue; }
        const g = (l.lp?.name ?? '') + '|' + (l.lq?.name ?? '');
        if (!byLag.has(g)) { byLag.set(g, []); tracks.push(byLag.get(g)!); }
        byLag.get(g)!.push(l);
      }
      const fan = Math.min(56, L * 0.22), gap = 22;
      // a curve from s to e that leaves s and reaches e along the cable's direction, offset by side
      const curve = (s: { x: number; y: number }, e: { x: number; y: number }, s1: { x: number; y: number }, e1: { x: number; y: number }) =>
        'M' + P(s) + ' C' + P(at(s, fan * 0.55, 0)) + ' ' + P(at(s1, -fan * 0.45, 0)) + ' ' + P(s1) + ' L' + P(e1) + ' C' + P(at(e1, fan * 0.45, 0)) + ' ' + P(at(e, -fan * 0.55, 0)) + ' ' + P(e);
      tracks.forEach((tk, i) => {
        const o = (i - (tracks.length - 1) / 2) * gap;
        const first = tk[0], up = tk.every(l => !!l.k.up), down = tk.every(l => !!l.k.down);
        const item = { key: first.k.key, link: first.k, tip: '', tun, down, warn: false, paths: [] as { d: string; up: boolean; down: boolean; thick: boolean; cap?: boolean }[], caps: [] as { x: number; y: number }[], rings: [] as { x: number; y: number }[], labels: [] as { x: number; y: number; t: string; w: number; lag: boolean }[] };
        const S = at(A, fan, o), E = at(B, -fan, o);
        if (tk.length === 1 && !first.lp && !first.lq) { // a single cable
          const l = first;
          item.paths.push({ d: o === 0 ? 'M' + P(A) + ' L' + P(B) : curve(A, B, S, E), up: !!l.k.up, down: !!l.k.down, thick: false, cap: !!this.capOf(l.k) });
          const lp = at(A, Math.min(L * 0.2, fan + 14), o), lq = at(B, -Math.min(L * 0.2, fan + 14), o);
          item.labels.push({ ...lp, t: l.pp, w: lw(l.pp), lag: false }, { ...lq, t: l.qp, w: lw(l.qp), lag: false });
          item.tip = p.hostname + ' ' + l.pp + ' ⇄ ' + q.hostname + ' ' + l.qp + (l.k.lldp ? ' · LLDP ' + l.k.lldp : '');
          item.warn = !!l.k.lldp && !l.k.lldp.startsWith('ok');
        } else { // a LAG: a thick track, a ring where it is set; single cables fan out where it is not
          const lp = first.lp, lq = first.lq;
          item.warn = !lp || !lq || (lp.mode !== lq.mode);
          const s0 = lp ? S : at(A, L * 0.42, o), e0 = lq ? E : at(B, -L * 0.42, o);
          item.paths.push({ d: 'M' + P(s0) + ' L' + P(e0), up, down, thick: true, cap: tk.some(l => !!this.capOf(l.k)) });
          const side = (end: 'p' | 'q') => {
            const o0 = end === 'p' ? A : B, ring = end === 'p' ? S : E, lag = end === 'p' ? lp : lq, dir = end === 'p' ? 1 : -1;
            if (lag) {
              item.rings.push(ring);
              // drawn towards the switch at the q end: reach() runs the cable on to where the drawing is
              tk.forEach((l, j) => { const st = at(o0, 0, (j - (tk.length - 1) / 2) * 5); item.paths.push({ d: end === 'p' ? 'M' + P(st) + ' L' + P(ring) : 'M' + P(ring) + ' L' + P(st), up: !!l.k.up, down: !!l.k.down, thick: false, cap: !!this.capOf(l.k) }); });
              const ports = tk.map(l => end === 'p' ? l.pp : l.qp).join(',');
              const t = (lag.mode === 'static' ? 'static ' : 'LACP ') + ports;
              item.labels.push({ ...at(ring, dir * 8, (o >= 0 ? 1 : -1) * 22), t, w: lw(t), lag: true });
            } else { // single cables from the end of the track to their ports
              const from = end === 'p' ? s0 : e0;
              tk.forEach((l, j) => {
                const so = o + (j - (tk.length - 1) / 2) * gap * 0.8, mid = at(o0, dir * fan, so);
                item.paths.push({ d: end === 'p' ? 'M' + P(o0) + ' C' + P(at(o0, fan * 0.5, 0)) + ' ' + P(at(mid, -fan * 0.4, 0)) + ' ' + P(mid) + ' L' + P(from)
                  : 'M' + P(from) + ' L' + P(mid) + ' C' + P(at(mid, fan * 0.4, 0)) + ' ' + P(at(o0, -fan * 0.5, 0)) + ' ' + P(o0), up: !!l.k.up, down: !!l.k.down, thick: false, cap: !!this.capOf(l.k) });
                const t = end === 'p' ? l.pp : l.qp;
                item.labels.push({ ...at(o0, dir * Math.min(L * 0.2, fan + 14), so), t, w: lw(t), lag: false });
              });
            }
          };
          side('p'); side('q');
          const mid = at(A, L / 2, o), t = 'LAG ×' + tk.length;
          item.labels.push({ ...at(mid, 0, (o >= 0 ? 1 : -1) * 14), t, w: lw(t), lag: true });
          item.tip = (lp ? p.hostname + ' ' + lp.name + ' (' + lp.mode + ')' : p.hostname + ' no LAG') + ' ⇄ ' + (lq ? q.hostname + ' ' + lq.name + ' (' + lq.mode + ')' : q.hostname + ' no LAG') + ' · ' + tk.map(l => l.pp + '-' + l.qp).join(', ')
            + (!lp || !lq ? ' - ' + tr('the LAG is set on one side only') : lp.mode !== lq.mode ? ' - ' + tr('static on one side, LACP on the other') : '');
        }
        // a running capture: a pulsing dot just off the captured switch, on its side of the cable
        tk.forEach((l, j) => { const c = this.capOf(l.k); if (!c) return; const sd = tk.length > 1 && (c.vm === p.id ? first.lp : first.lq) ? (j - (tk.length - 1) / 2) * 5 : o; item.caps.push(c.vm === p.id ? at(A, 16, sd) : at(B, -16, sd)); });
        item.paths.forEach(x => x.d = reach(x.d));
        if (tun) item.tip = tr('UDP tunnel {0} ⇄ {1}', this.hname(this.hostOfDev(p)), this.hname(this.hostOfDev(q))) + ' · ' + item.tip;
        out.push(item);
      });
    }
    return out;
  });
  /** Where a cable from p towards q meets the device drawn at p: its outline (measured per look and role), else its box. */
  private edge(p: { x: number; y: number }, q: { x: number; y: number }, d?: LabDevice) {
    const dx = q.x - p.x, dy = q.y - p.y, L = Math.hypot(dx, dy) || 1;
    const look = d ? this.lookOf(d) : null;
    // the icon (size 100, so 100/130 px a unit) sits at the bottom of its box, 6 px lower: the node's centre in drawing units
    const prof = look ? iconReach(look, this.roleOfDev(d!), look === 'iso' ? 65 : 60, 48.6) : null;
    if (prof) {
      const deg = ((Math.atan2(dy, dx) * 180 / Math.PI) + 360) % 360, i = Math.floor(deg / 5), f = deg / 5 - i;
      const r = (prof[i % 72] * (1 - f) + prof[(i + 1) % 72] * f) * 100 / 130 - 1;
      const s = Math.min(Math.max(r, 0) / L, 1);
      return { x: p.x + dx * s, y: p.y + dy * s };
    }
    const s = Math.min(Math.abs((BW / 2 + 4) / (dx || 1e-6)), Math.abs((BH / 2 + 4) / (dy || 1e-6)));
    return { x: p.x + dx * Math.min(s, 1), y: p.y + dy * Math.min(s, 1) };
  }
  protected rubber = computed(() => {
    const a = this.linkA(), m = this.mouse(); if (!a || !m || this.portPick()) return null;
    const d = this.devs().find(x => x.id === a.id); if (!d) return null;
    const p = this.pos(d); return { x1: p.x, y1: p.y, x2: m.x, y2: m.y };
  });
  private toCanvas(ev: MouseEvent, cv: HTMLElement) {
    const r = cv.getBoundingClientRect();
    return { x: (ev.clientX - r.left + cv.scrollLeft) / this.zoom(), y: (ev.clientY - r.top + cv.scrollTop) / this.zoom() };
  }
  grab(ev: PointerEvent, d: LabDevice, cv: HTMLElement) {
    if (ev.button !== 0 || this.linkMode()) return;
    const p = this.toCanvas(ev, cv), q = this.pos(d);
    const inGrp = this.ms().has(d.id) && this.msCount() > 1;
    const grp = inGrp ? this.devs().filter(x => this.ms().has(x.id) && x.id !== d.id).map(x => ({ id: x.id, ...this.pos(x) })) : [];
    const x = this.msX(), ext = inGrp ? { tp: this.tps().filter(t => x.tp.has(t.t.id)).map(t => ({ t: t.t, x: t.x, y: t.y })), cloud: this.clouds().filter(c => x.cloud.has(c.host)).map(c => ({ h: c.host, x: c.x, y: c.y })), hub: this.hubs().filter(h => x.hub.has(h.h.id)).map(h => ({ h: h.h, x: h.x, y: h.y })) } : null;
    this.dragging = { id: d.id, dx: p.x - q.x, dy: p.y - q.y, moved: false, q0: { x: q.x, y: q.y }, grp, ext };
    try { (ev.currentTarget as HTMLElement)?.setPointerCapture?.(ev.pointerId); } catch { /* not capturable */ } // the drag goes on over the toolbar and the panels, up to the edges
  }
  move(ev: PointerEvent, cv: HTMLElement) {
    const p = this.toCanvas(ev, cv);
    if (this.linkMode()) this.mouse.set(p);
    if (this.bandStart) { this.bandTo(p); return; }
    const g = this.dragging; if (!g) return;
    g.moved = true;
    const nx = Math.max(80, p.x - g.dx), ny = Math.max(40, p.y - g.dy);
    this.moved.update(m => { const n = new Map(m).set(g.id, { x: nx, y: ny }); for (const o of g.grp) n.set(o.id, { x: Math.max(80, o.x + nx - g.q0.x), y: Math.max(40, o.y + ny - g.q0.y) }); return n; });
    if (g.ext) { const dx = nx - g.q0.x, dy = ny - g.q0.y;
      if (g.ext.tp.length) this.tpAt.set({ ...this.tpAt(), ...Object.fromEntries(g.ext.tp.map(t => [t.t.id, { x: Math.round(t.x + dx), y: Math.round(t.y + dy) }])) });
      if (g.ext.cloud.length) this.cloudAt.set({ ...this.cloudAt(), ...Object.fromEntries(g.ext.cloud.map(c => [c.h, { x: Math.round(c.x + dx), y: Math.round(c.y + dy) }])) });
      if (g.ext.hub.length) this.hubLive.set({ ...this.hubLive(), ...Object.fromEntries(g.ext.hub.map(h => [h.h.id, { x: Math.round(h.x + dx), y: Math.round(h.y + dy) }])) }); }
  }
  up() {
    if (this.bandStart) { this.bandEnd(); return; }
    const g = this.dragging; this.dragging = null;
    if (g?.moved && g.grp.length) { this.groupMoved = true; setTimeout(() => this.groupMoved = false); for (const o of g.grp) { const q = this.moved().get(o.id)!; this.lab.place(o.id, q.x - 75, q.y - BH / 2); } }
    if (g?.moved && g.ext) void this.saveExt(g.ext);
    if (g?.moved && this.showGrid()) { const q = this.moved().get(g.id)!, G = this.GRID; this.moved.update(m => new Map(m).set(g.id, { x: Math.max(80, Math.round(q.x / G) * G), y: Math.max(40, Math.round(q.y / G) * G) })); }
    if (g?.moved) { const p = this.moved().get(g.id)!; this.lab.place(g.id, p.x - 75, p.y - BH / 2); this.dropOnHost(g.id, p); }
  }
  /** Test ports, clouds and hubs moved with a group: kept where they are now. */
  private async saveExt(ext: { tp: { t: EmuTester }[]; cloud: { h: string }[]; hub: { h: LabHub }[] }) {
    this.groupMoved = true; setTimeout(() => this.groupMoved = false);
    try { localStorage.setItem('tw.cloudAt', JSON.stringify(this.cloudAt())); } catch { /* per viewer only */ }
    for (const t of ext.tp) { const at = this.tpAt()[t.t.id]; if (at) { try { this.traf.set(await this.backend.emuTesterSet({ ...t.t, x: at.x, y: at.y })); } catch { /* it stays drawn there */ } } }
    for (const h of ext.hub) { const at = this.hubLive()[h.h.id]; if (at) { try { this.lab.emu.set(await this.backend.emuHubSet(h.h.id, '', at.x, at.y)); } catch { /* next time */ } const live = { ...this.hubLive() }; delete live[h.h.id]; this.hubLive.set(live); } }
  }
  /** A switch dropped in another host's area moves there (when it is stopped). */
  private dropOnHost(id: string, p: { x: number; y: number }) {
    const d = this.devs().find(x => x.id === id); if (!d || !this.multi()) return;
    const z = this.zones().find(z => z.host !== this.hostOfDev(d) && p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h);
    if (!z) return;
    void this.moveTo(d, z.host);
  }
  zoomBy(d: number) { this.zoom.set(Math.min(2, Math.max(0.4, +(this.zoom() + d).toFixed(1)))); }
  fit(cv: HTMLElement) { const a = this.area(); this.zoom.set(Math.max(0.4, Math.min(1.5, +Math.min(cv.clientWidth / a.w, cv.clientHeight / a.h).toFixed(2)))); }
  select(d: LabDevice) { this.sel.set(d.id); this.selHub.set(''); this.selCloud.set(''); this.tail.set(''); this.clog.set(''); if (this.dock() === 'console') void this.loadTail(); if (this.dock() === 'clog') void this.loadClog(); }
  selectId(id: string) { const d = this.devs().find(x => x.id === id); if (d) this.select(d); }
  clickNode(d: LabDevice, ev: MouseEvent) {
    ev.stopPropagation(); this.menu.set(null);
    if (this.linkMode()) { void this.linkClick(d, ev); return; }
    if (this.groupMoved && this.ms().has(d.id)) return;
    if (ev.shiftKey || ev.metaKey || ev.ctrlKey) { // add or remove one device of the selection
      const s = new Set(this.ms()); if (this.sel()) { s.add(this.sel()); this.sel.set(''); }
      s.has(d.id) ? s.delete(d.id) : s.add(d.id);
      this.ms.set(s.size > 1 ? s : new Set()); if (s.size === 1) this.select(this.devs().find(x => x.id === [...s][0])!);
      return;
    }
    if (this.msCount()) this.clearMs();
    this.select(d);
  }
  /** A rectangle dragged on the empty canvas selects the devices it touches. */
  bandDown(ev: PointerEvent, cv: HTMLElement) {
    const t = ev.target as HTMLElement;
    if (ev.button !== 0 || this.linkMode() || this.dragging || t.closest('.node, .lk, .ctb, .mini, .hleg, .menu, .bar2, .zone .zh, .side, .tpn')) return;
    const p = this.toCanvas(ev, cv);
    this.bandStart = { ...p, add: ev.shiftKey || ev.metaKey || ev.ctrlKey }; this.bandMoved = false;
  }
  private bandTo(p: { x: number; y: number }) {
    const b = this.bandStart!; if (!this.bandMoved && Math.hypot(p.x - b.x, p.y - b.y) < 4) return;
    this.bandMoved = true; this.band.set({ x0: b.x, y0: b.y, x1: p.x, y1: p.y });
  }
  private bandEnd() {
    const b = this.band(), st = this.bandStart; this.bandStart = null; this.band.set(null);
    if (!b || !st) return;
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    const hit = this.devs().filter(d => { const q = this.pos(d); return q.x + 75 >= x0 && q.x - 75 <= x1 && q.y + BH / 2 >= y0 && q.y - BH / 2 <= y1; }).map(d => d.id);
    const s = new Set(st.add ? [...this.ms(), ...(this.sel() ? [this.sel()] : []), ...hit] : hit);
    const inR = (x: number, y: number, w: number, h: number) => x + w >= x0 && x - w <= x1 && y + h >= y0 && y - h <= y1;
    const prev = st.add ? this.msX() : { tp: new Set<string>(), cloud: new Set<string>(), hub: new Set<string>() };
    const ext = { tp: new Set([...prev.tp, ...this.tps().filter(t => inR(t.x, t.y, 56, 18)).map(t => t.t.id)]), cloud: new Set([...prev.cloud, ...this.clouds().filter(c => inR(c.x, c.y, 60, 30)).map(c => c.host)]), hub: new Set([...prev.hub, ...this.hubs().filter(h => inR(h.x, h.y, 60, 24)).map(h => h.h.id)]) };
    this.selLink.set(''); this.selCloud.set(''); this.selHub.set('');
    this.msX.set(ext);
    const n = s.size + ext.tp.size + ext.cloud.size + ext.hub.size;
    if (n > 1) { this.ms.set(s); this.sel.set(''); } else { this.ms.set(new Set()); this.msX.set({ tp: new Set(), cloud: new Set(), hub: new Set() }); if (s.size === 1) this.select(this.devs().find(x => x.id === [...s][0])!); else if (ext.tp.size) { const t = this.tps().find(x => ext.tp.has(x.t.id)); if (t) this.editTester(t.t); } else if (ext.cloud.size) this.selCloud.set([...ext.cloud][0]); else if (ext.hub.size) this.selHub.set([...ext.hub][0]); else this.sel.set(''); }
  }
  async removeMany(ids: string[]) {
    const x = this.msX(), extra = this.msCount() > 1 ? x.tp.size + x.hub.size : 0;
    if (extra) { // test ports and hubs of a rectangle selection go too (clouds stay: their cables come off with the devices)
      const what = [...this.tps().filter(t => x.tp.has(t.t.id)).map(t => t.t.name), ...this.hubs().filter(h => x.hub.has(h.h.id)).map(h => h.h.name), ...this.devs().filter(d => ids.includes(d.id)).map(d => d.hostname)];
      if (!(await this.ui.confirm(tr('Remove {0}?', tr('{0} items', what.length)), what.join(', '), tr('Remove'), true))) return;
      for (const id of x.tp) { try { this.traf.set(await this.backend.emuTesterRemove(id)); } catch (e) { this.ui.error(e); } }
      for (const id of x.hub) { try { this.lab.emu.set(await this.backend.emuHubRemove(id)); } catch (e) { this.ui.error(e); } }
      if (ids.length && await this.lab.remove(ids, true)) { /* removed */ }
      this.clearMs(); this.sel.set(''); return;
    }
    const ds = this.devs().filter(d => ids.includes(d.id)); if (!ds.length) return;
    const names = ds.map(d => d.hostname).join(', ');
    const msg = (this.emu() ? tr('Remove {0} emulated switches? They stop, their disks on the host and their sessions are deleted.', ds.length) : tr('Remove {0} simulated switches and their sessions? Their configuration is lost.', ds.length)) + '\n\n' + names;
    if (await this.ui.confirm(ds.length === 1 ? tr('Remove {0}?', ds[0].hostname) : tr('Remove {0} switches?', ds.length), msg, tr('Remove'), true) && await this.lab.remove(ds.map(d => d.id), true)) { this.ms.set(new Set()); if (ids.includes(this.sel())) this.sel.set(''); }
  }
  // ---- Hosts: how busy each is, and where new devices go (★) ----
  protected hstats = signal<EmuHostStat[]>([]);
  private hsBusy = false; private hsTick = 0;
  protected hsOpen = signal(false);
  protected hsQ = signal('');
  protected hsSort = signal<{ k: string; desc: boolean }>({ k: 'busy', desc: true });
  protected hostRm = signal(false);
  protected readonly HSK = ['cpu', 'mem', 'disk', 'net'] as const;
  protected readonly HSCOLS = [{ k: 'name', t: 'Host' }, { k: 'switches', t: 'Switches' }, { k: 'cpu', t: 'CPU' }, { k: 'mem', t: 'RAM' }, { k: 'disk', t: 'Disk' }, { k: 'net', t: 'Network' }];
  private tgtPick = signal('');
  private tgtKey() { return 'tw.lab.target.' + (this.st()?.topology ?? ''); }
  /** The host new devices go to: the one chosen for this topology, else the lab's own (it has switches), else the one with most room. */
  protected tgt = computed(() => {
    const p = this.tgtPick(), hs = this.hstats();
    if (p && hs.some(h => h.host === p && !h.err)) return p;
    const e = this.st();
    if (e?.host && this.devs().length && hs.some(h => h.host === e.host)) return e.host;
    return this.bestHost() || e?.host || '';
  });
  protected tgtStat = computed(() => this.hstats().find(h => h.host === this.tgt()) ?? null);
  protected tgtName() { return this.tgtStat()?.name || this.hname(this.tgt()); }
  setTarget(h: string) { this.tgtPick.set(h); try { localStorage.setItem(this.tgtKey(), h); } catch { /* not kept */ } }
  met(h: EmuHostStat, k: string) { return (h as unknown as Record<string, number>)[k] ?? -1; }
  busy(h: EmuHostStat) { return Math.max(h.cpu, h.mem, h.net); }
  private bestHost() { const ok = this.hstats().filter(h => !h.err && h.cpu >= 0); return ok.length ? ok.reduce((a, b) => (this.busy(b) < this.busy(a) ? b : a)).host : ''; }
  protected hot = computed(() => this.hstats().filter(h => !h.err && Math.max(h.cpu, h.mem, h.disk, h.net) > 90).length);
  protected hsTotal = computed(() => this.hstats().reduce((a, h) => a + h.switches, 0));
  lvl(v: number) { return v < 0 ? 'lv-u' : v < 70 ? 'lv-g' : v < 90 ? 'lv-y' : 'lv-r'; }
  bar(v: number) { return v < 0 ? 0 : Math.min(100, Math.max(v, 3)); }
  pctTxt(v: number) { return v < 0 ? '-' : Math.round(v) + '%'; }
  private bits(b: number) { return b >= 1e9 ? (b / 1e9).toFixed(1) + ' Gb/s' : b >= 1e6 ? Math.round(b / 1e6) + ' Mb/s' : b >= 1e3 ? Math.round(b / 1e3) + ' kb/s' : Math.round(b) + ' b/s'; }
  netTxt(h: EmuHostStat) { const sp = h.speed ? (h.speed >= 1000 ? h.speed / 1000 + 'G' : h.speed + 'M') : ''; return this.bits(Math.max(h.rx, h.tx)) + (sp ? ' ' + tr('of {0}', sp) : ''); }
  hsTip(h: EmuHostStat, k: string) {
    const gbv = (mb: number) => (mb / 1024).toFixed(mb >= 10240 ? 0 : 1) + ' GB';
    switch (k) {
      case 'cpu': return tr('CPU {0} of {1} cores', this.pctTxt(h.cpu), h.cores || '?');
      case 'mem': return tr('Memory {0} - {1} of {2} used', this.pctTxt(h.mem), gbv(h.memUsed), gbv(h.memTotal));
      case 'disk': return tr('Disk of the lab folder {0} - {1} of {2} used', this.pctTxt(h.disk), gbv(h.diskUsed), gbv(h.diskTotal));
      default: return tr('{0}: in {1}, out {2}', h.if || tr('network'), this.bits(h.rx), this.bits(h.tx)) + (h.speed ? ' · ' + tr('{0} Mb/s port', h.speed) : ' · ' + tr('speed not known'));
    }
  }
  sortHs(k: string) { const c = this.hsSort(); this.hsSort.set({ k, desc: c.k === k ? !c.desc : k !== 'name' }); }
  protected hsRows = computed(() => {
    const q = this.hsQ().trim().toLowerCase(), { k, desc } = this.hsSort();
    const v = (h: EmuHostStat): number | string => k === 'name' ? h.name.toLowerCase() : k === 'busy' ? (h.err ? -2 : Math.max(h.cpu, h.mem, h.disk, h.net)) : h.err ? -2 : this.met(h, k);
    return this.hstats().filter(h => !q || (h.name + ' ' + h.addr + ' ' + h.host).toLowerCase().includes(q))
      .sort((a, b) => { const x = v(a), y = v(b); const c = x < y ? -1 : x > y ? 1 : 0; return desc ? -c : c; });
  });
  /** The side panel: the six busiest, the ★ host always among them. */
  protected hsSide = computed(() => {
    const all = [...this.hstats()].sort((a, b) => (b.err ? -2 : Math.max(b.cpu, b.mem, b.disk, b.net)) - (a.err ? -2 : Math.max(a.cpu, a.mem, a.disk, a.net)));
    const top = all.slice(0, 6), t = all.find(h => h.host === this.tgt());
    if (t && !top.includes(t)) top[top.length - 1] = t;
    return top;
  });
  async loadHs() { if (this.hsBusy) return; this.hsBusy = true; try { this.hstats.set((await this.backend.emuHostStats()) ?? []); } catch { /* an older backend */ } finally { this.hsBusy = false; } }
  openHost(h: string) { this.hsOpen.set(false); this.hostPick.set(h); this.hostRm.set(false); this.page.set('hosts'); }
  removeHost(h: string) { this.hsOpen.set(false); this.hostPick.set(h); this.hostRm.set(true); this.page.set('hosts'); }
  // ---- Duplicate (right-click, Ctrl+D, Ctrl+C / Ctrl+V) ----
  protected dupDlg = signal<{ ids: string[]; count: number; cables: boolean; start: boolean; mode: string } | null>(null);
  /** The software of the switches to copy: their image's version, what they run now, and whether an image of that version is there. */
  dupVer(ids: string[]) {
    const ds = this.devs().filter(d => ids.includes(d.id)), ims = this.st()?.images ?? [];
    const imOf = (d: LabDevice) => ims.find(i => i.id === d.image);
    const same = (a = '', b = '') => !a || !b || a.startsWith(b) || b.startsWith(a);
    const one = ds.length === 1 ? ds[0] : null;
    const name = (d: LabDevice | null, v: string) => (one ? (imOf(one)?.deviceType || one.os || '') + ' ' : '') + (v || '?');
    const differs = ds.some(d => d.version && !same(d.version, imOf(d)?.version));
    const hasImage = ds.every(d => !d.version || same(d.version, imOf(d)?.version) || ims.some(i => i.deviceType === imOf(d)?.deviceType && i.version && same(d.version, i.version)));
    return { image: one ? name(one, imOf(one)?.version ?? '') : tr('their images'), runs: one ? name(one, one.version || imOf(one)?.version || '') : tr('the software each runs'), differs, hasImage };
  }
  private copied: string[] = [];
  /** What Duplicate copies: the selection when the switch is in it, else the switch. */
  dupIds(d: LabDevice) { return this.msCount() > 1 && this.ms().has(d.id) ? [...this.ms()].filter(id => this.devs().some(x => x.id === id)) : [d.id]; }
  dupAsk(ids: string[]) {
    let mode = this.ui.settings()?.labDupMode ?? '';
    if (mode === '' && !this.dupVer(ids).differs) mode = 'image'; // the same software: the image is it
    this.dupDlg.set({ ids, count: 2, cables: false, start: false, mode: mode === '' && !this.dupVer(ids).differs ? 'image' : mode });
  }
  /** The names the copies get, as the backend gives them: the highest number in use + 1. */
  dupNames(dd: { ids: string[]; count: number }) {
    const used = new Set(this.devs().map(d => d.hostname)), out: string[] = [];
    for (let r = 0; r < Math.min(dd.count || 0, 500); r++) for (const id of dd.ids) { const n = nextDevName(this.nameOf(id), used); used.add(n); out.push(n); }
    return out.length > 3 ? out[0] + ' … ' + out[out.length - 1] + ' (' + out.length + ')' : out.join(', ');
  }
  async dupGo() {
    const dd = this.dupDlg(); if (!dd || !(dd.count >= 1 && dd.count <= 500)) return;
    this.dupDlg.set(null);
    const st = this.ui.settings(), keep = dd.mode === 'image' && !this.dupVer(dd.ids).differs ? (st?.labDupMode ?? '') : dd.mode; // kept for next time
    if (st && (st.labDupMode ?? '') !== keep) void this.ui.saveSettings({ ...st, labDupMode: keep });
    await this.dup(dd.ids, dd.count, dd.cables, dd.start, dd.mode);
  }
  /** Plain Duplicate (and Ctrl+D, Ctrl+V): a fresh switch with the software the original runs now. */
  async dup(ids: string[], count = 1, cables = false, start = false, mode = '') {
    if (!this.emu() || !ids.length) return;
    const before = new Set(this.devs().map(d => d.id));
    if (!(await this.lab.duplicate(ids, count, cables, start, mode))) return;
    const fresh = this.devs().filter(d => !before.has(d.id));
    if (!fresh.length) return;
    this.clearMs(); if (fresh.length === 1) this.sel.set(fresh[0].id); else { this.sel.set(''); this.ms.set(new Set(fresh.map(d => d.id))); }
    const what = fresh.length === 1 ? tr('Added {0} (like {1})', fresh[0].hostname, this.nameOf(ids[0])) : tr('Added {0} switches', fresh.length);
    this.ui.toast(what + (start ? '' : ' · ' + tr('not started')), 'success', 6000, start ? undefined : [{ label: '▶ ' + tr('Start'), run: () => void this.lab.start(fresh.map(d => d.id)) }]);
    await this.ui.refreshTree();
  }
  copyDevs(ids: string[]) { this.copied = ids; this.ui.toast(ids.length === 1 ? tr('{0} copied - Ctrl+V adds a copy', this.nameOf(ids[0])) : tr('{0} switches copied - Ctrl+V adds copies', ids.length), 'info'); }
  /** The selected switches (for Ctrl+D and Ctrl+C). */
  private selDevIds() { return this.msCount() > 1 ? [...this.ms()].filter(id => this.devs().some(x => x.id === id)) : this.sel() && this.devs().some(x => x.id === this.sel()) ? [this.sel()] : []; }
  open(d: LabDevice) { if (this.linkMode()) return; if (this.emu() && d.computer) this.pcWin.set(d.id); else if (this.emu()) this.console(d); else this.ssh(d); }
  nodeMenu(d: LabDevice, ev: MouseEvent) { ev.preventDefault(); ev.stopPropagation(); this.select(d); this.menu.set({ ...this.menuAt(ev), dev: d }); }
  linkMenu(k: LabLink, ev: MouseEvent) { ev.preventDefault(); ev.stopPropagation(); this.selLink.set(k.a + '/' + k.aPort); this.menu.set({ ...this.menuAt(ev), link: k }); }
  pickLink(k: LabLink, ev: MouseEvent) { ev.stopPropagation(); this.selLink.set(k.a + '/' + k.aPort); }
  private menuAt(ev: MouseEvent) {
    const cv = (ev.target as HTMLElement).closest('.cv') as HTMLElement, r = cv.getBoundingClientRect();
    return { x: Math.min(ev.clientX - r.left + cv.scrollLeft, cv.scrollLeft + cv.clientWidth - 230), y: Math.min(ev.clientY - r.top + cv.scrollTop, cv.scrollTop + cv.clientHeight - 330) };
  }
  mdo(what: string, d: LabDevice) {
    this.menu.set(null);
    switch (what) {
      case 'start': void this.lab.start([d.id]); break;
      case 'stop': void this.lab.stop([d.id]); break;
      case 'shutdown': void this.lab.shutDown([d.id]); break;
      case 'restart': void this.lab.restart([d.id]); break;
      case 'console': this.console(d); break;
      case 'screen': this.screenDev.set(d); break;
      case 'ssh': this.ssh(d); break;
      case 'configure': this.configure(d); break;
      case 'lags': void this.lab.readLags([d.id]); break;
      case 'link': this.startLinkFrom(d); break;
      case 'reset': void this.reset(d); break;
      case 'remove': void this.remove(d); break;
    }
  }
  /** The cables between the two switches of a cable, and their ports at each end. */
  pairOf(k: LabLink) {
    const ls = this.links().filter(x => (x.a === k.a && x.b === k.b) || (x.a === k.b && x.b === k.a));
    const aPorts = ls.map(x => x.a === k.a ? x.aPort : x.bPort), bPorts = ls.map(x => x.a === k.a ? x.bPort : x.aPort);
    const lagA = ls.map(x => x.a === k.a ? x.lagA : x.lagB).find(g => !!g)?.name ?? '', lagB = ls.map(x => x.a === k.a ? x.lagB : x.lagA).find(g => !!g)?.name ?? '';
    return ls.length > 1 ? { a: k.a, b: k.b, aPorts, bPorts, lagA, lagB, n: ls.length } : null;
  }
  /** A LAG of the cables between two switches on one end or both ('' mode: removed). */
  async lag(pr: { a: string; b: string; aPorts: string[]; bPorts: string[]; lagA: string; lagB: string }, mode: string, where: 'a' | 'b' | 'both') {
    this.menu.set(null);
    const ends = where === 'both' ? (['a', 'b'] as const) : [where];
    for (const e of ['a', 'b'] as const) {
      const vm = e === 'a' ? pr.a : pr.b, ports = e === 'a' ? pr.aPorts : pr.bPorts, name = e === 'a' ? pr.lagA : pr.lagB;
      if (mode && (ends as readonly string[]).includes(e)) await this.lab.setLag(vm, name, mode, ports);
      else if (name) await this.lab.setLag(vm, name, '', []); // not on this end (or removed)
    }
  }
  /** Types the LAG(s) of a cable's ends on the switches (or removes them there), after showing the commands. */
  async applyLag(k: LabLink, remove: boolean) {
    this.menu.set(null);
    const ends: [string, LabLag][] = [];
    for (const [vm, g] of [[k.a, k.lagA], [k.b, k.lagB]] as [string, LabLag | null | undefined][]) if (g && (remove ? g.source === 'switch' : g.source === 'user')) ends.push([vm, g]);
    const items: string[] = [], todo: [string, string][] = [];
    for (const [vm, g] of ends) {
      try { const c = await this.backend.emuLagCommands(vm, g.name, remove); items.push(this.nameOf(vm) + ': ' + c.join(' · ')); todo.push([vm, g.name]); }
      catch (e) { items.push(this.nameOf(vm) + ': ' + tr('cannot - {0}', String((e as Error)?.message ?? e))); }
    }
    if (!todo.length) { await this.ui.choose(remove ? tr('Remove the LAG from the Switches') : tr('Set the LAG on the Switches'), tr('Nothing can be typed:'), items, [{ label: tr('Close'), value: '' }]); return; }
    const go = await this.ui.choose(remove ? tr('Remove the LAG from the Switches') : tr('Set the LAG on the Switches'),
      tr('These commands are typed on each switch’s console (close its console tab first); then its LAGs are read back.'), items,
      [{ label: tr('Cancel'), value: '' }, { label: remove ? tr('Remove') : tr('Set the LAG'), value: 'go', primary: true }], remove);
    if (go !== 'go') return;
    for (const [vm, name] of todo) await this.lab.applyLag(vm, name, remove);
  }
  ldo(what: string, k: LabLink) { this.menu.set(null); void (what === 'pull' ? this.lab.setLink(k.a, k.aPort, !!k.down) : this.lab.disconnect(k.a, k.aPort)); }

  // links: first switch → its port → second switch → its port
  toggleLink() { if (this.linkMode()) this.cancelLink(); else { this.linkMode.set(true); this.linkA.set(null); this.prefetchFree(); } }
  cancelLink() { this.linkMode.set(false); this.linkA.set(null); this.portPick.set(null); this.mouse.set(null); }
  startLinkFrom(d: LabDevice) { this.linkMode.set(true); this.linkA.set(null); this.prefetchFree(); void this.askPorts(d, 'a', null); }
  protected linkText() {
    const a = this.linkA();
    if (!a) return tr('Add Link · 1 of 2: click the first switch');
    if (!a.port) return tr('Add Link · pick a port on {0}', this.nameOf(a.id));
    return tr('Add Link · 2 of 2: click the switch at the other end of {0} {1} (Alt-click to pick its port)', this.nameOf(a.id), a.port);
  }
  /** Add Link: each click takes the switch's next free port at once; Alt-click (or Change Port) picks the port. */
  private async linkClick(d: LabDevice, ev: MouseEvent) {
    const a = this.linkA();
    const side = !a || !a.port ? 'a' : 'b';
    if (side === 'b' && a!.id === d.id) return;
    if (ev.altKey) { await this.askPorts(d, side, ev); return; }
    const free = await this.freeNow(d.id);
    if (!free.length) { this.ui.toast(tr('{0} has no free port', d.hostname), 'error'); return; }
    if (side === 'a') { this.linkA.set({ id: d.id, port: free[0] }); return; }
    this.portPick.set({ id: d.id, ports: free, all: [], side: 'b', x: 0, y: 0 });
    await this.portChosen(free[0]);
  }
  /** Free ports by switch, read when Add Link starts (so a click answers at once) and after each cable. */
  private freeCache = new Map<string, string[]>();
  private async freeNow(id: string): Promise<string[]> {
    const c = this.freeCache.get(id); if (c) return c;
    const f = (await this.lab.freePorts(id)) ?? []; this.freeCache.set(id, f); return f;
  }
  private prefetchFree() { this.freeCache.clear(); for (const d of this.devs()) void this.freeNow(d.id); }
  /** Change the port Add Link took on the first switch. */
  changeLinkPort() { const a = this.linkA(); const d = a && this.devs().find(x => x.id === a.id); if (d) void this.askPorts(d, 'a', null); }
  private async askPorts(d: LabDevice, side: 'a' | 'b', ev: MouseEvent | null) {
    if (side === 'a') this.linkA.set({ id: d.id, port: '' });
    const ports = await this.lab.freePorts(d.id);
    const p = this.pos(d);
    const peerOf = new Map<string, string>();
    for (const k of this.links()) { if (k.a === d.id) peerOf.set(k.aPort, this.nameOf(k.b) + ' ' + k.bPort); if (k.b === d.id) peerOf.set(k.bPort, this.nameOf(k.a) + ' ' + k.aPort); }
    const names = [...new Set([...ports, ...peerOf.keys()])].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
    const all = names.map(n => ({ name: n, short: n.split(/[:/]/).pop() ?? n, peer: peerOf.get(n) ?? '' }));
    this.portPick.set({ id: d.id, ports, all, side, x: Math.max(8, p.x * this.zoom() - 210), y: (p.y + BH / 2 + 46) * this.zoom() });
    void ev;
  }
  async portChosen(port: string) {
    const pp = this.portPick(); if (!pp) return;
    this.portPick.set(null);
    if (pp.side === 'a') { this.linkA.set({ id: pp.id, port }); return; }
    const a = this.linkA()!;
    this.linkA.set(null);
    this.freeCache.delete(a.id); this.freeCache.delete(pp.id);
    if (!await this.lab.connect({ a: a.id, aPort: a.port, b: pp.id, bPort: port })) this.linkA.set(a);
    else {
      if (this.emu() && (this.devs().find(d => d.id === a.id)?.running || this.devs().find(d => d.id === pp.id)?.running)) this.ui.toast(tr('The cable works when both switches start next (Reload)'), 'info');
    }
  }

  // actions
  async console(d: LabDevice) {
    const p = this.lab.consoleOf(d.id); if (!p) return;
    const dk = this.docked()[d.id];
    if (dk) { this.docked.update(m => { const n = { ...m }; delete n[d.id]; return n; }); await this.tabs.close(dk); } // a console takes one connection
    void this.tabs.openSession(p);
  }
  ssh(d: LabDevice) { const p = this.lab.sessionOf(d.id); if (p) void this.tabs.openSession(p); }
  consoleAll() { for (const d of this.devs().filter(x => x.running)) (this.emu() ? this.console(d) : this.ssh(d)); }
  configure(d: LabDevice) { this.cfgId.set(d.id); this.page.set('configure'); }
  dialog(tab: string, focus = '') { this.lab.kind.set(this.emu() ? 'emu' : 'sim'); this.lab.dialogTab.set({ tab, focus }); this.ui.open('lab'); }
  loadPack() { this.lab.kind.set('sim'); this.lab.dialogTab.set({ tab: 'list', focus: '', action: 'pack' }); this.ui.open('lab'); }
  wizard() { this.preset.set(''); this.page.set('new'); }
  async reset(d: LabDevice) { if (await this.ui.confirm(tr('Back to Day 0'), tr('Throw away the disk of {0} and boot it as new? Its configuration is lost; the day-0 commands are typed again.', d.hostname), tr('Back to Day 0'), true)) await this.lab.reset([d.id]); }
  async remove(d: LabDevice) {
    const msg = this.emu() ? tr('Remove {0} emulated switches? They stop, their disks on the host and their sessions are deleted.', 1) : tr('Remove {0} simulated switches and their sessions? Their configuration is lost.', 1);
    if (await this.ui.confirm(tr('Remove switches'), msg, tr('Remove'), true) && await this.lab.remove([d.id], true)) { if (this.sel() === d.id) this.sel.set(''); }
  }
  /** Live consoles in the pane, by switch. */
  private docked = signal<Record<string, string>>({});
  protected dockTab = computed(() => { const id = this.docked()[this.sel()]; return id ? this.tabs.get(id) : null; });
  /** The switch's console open in a tab of its own: the console takes one connection, so the pane cannot have it too. */
  protected conTab = computed(() => { const d = this.selDev(); const p = d ? this.lab.consoleOf(d.id) : ''; return p ? this.tabs.tabs().find(t => !t.docked && t.session?.path === p && t.state !== 'disconnected' && t.state !== 'error') ?? null : null; });
  async typeHere() {
    const d = this.selDev(); if (!d || !d.running || this.dockTab()) return;
    if (this.conTab()) { this.ui.toast(tr('Its console is open in a tab - close that tab to type here (a console takes one connection).'), 'error'); return; }
    const p = this.lab.consoleOf(d.id); if (!p) return;
    const id = await this.tabs.openDocked(p);
    if (id) this.docked.update(m => ({ ...m, [d.id]: id }));
    setTimeout(() => document.querySelector<HTMLElement>('app-lab-workspace .dterm textarea')?.focus(), 400);
  }
  async undock() {
    const id = this.docked()[this.sel()]; if (!id) return;
    this.docked.update(m => { const n = { ...m }; delete n[this.sel()]; return n; });
    await this.tabs.close(id);
    void this.loadTail();
  }
  async loadTail() { const id = this.sel(); if (id && this.emu()) { const t = await this.lab.consoleTail(id); if (this.sel() === id) this.tail.set(t); } }
  protected cloudF = signal<{ mode: string; fixed: boolean; addr: string; gw: string; net: string } | null>(null);
  openCloud(mode: string) {
    const v = this.mg();
    const net = v.lanAddr;
    const had = v.mgmt === 'cloud' || (v.mgmt === 'lan' && v.lanFixed); // fixed addresses already
    this.cloudF.set({ mode, fixed: mode === 'cloud' || had, addr: had ? v.mgmtNet.split('/')[0] : '', gw: had ? v.cloudGw : v.gateway, net: net ? net.replace(/\.\d+\//, '.0/') : tr('of the host') });
  }
  lastAddr(a: string) {
    const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a.trim()); const n = Math.max(this.devs().length, 1);
    if (!m) return '…';
    const x = ((+m[1] << 24) >>> 0) + (+m[2] << 16) + (+m[3] << 8) + +m[4] + n - 1;
    return [x >>> 24 & 255, x >>> 16 & 255, x >>> 8 & 255, x & 255].join('.');
  }
  async applyCloud() {
    const f = this.cloudF(); if (!f) return;
    this.cloudF.set(null);
    await this.setMgmt(f.mode, f.mode === 'cloud' || f.fixed ? (f.addr.trim() + ' ' + f.gw.trim()).trim() : '');
  }
  /** Shows the lab's management in the menu again (a change not made). */
  protected revertMgmt() { const h = this.mg().host; const el = [...this.host.nativeElement.querySelectorAll<HTMLSelectElement>('select[data-h]')].find(x => x.dataset['h'] === h); if (el) el.value = this.mg().mgmt; }
  protected dnsDraft = signal<string | null>(null);
  async saveDNS() { const d = this.dnsDraft(); if (d === null) return; if (await this.lab.setDNS(d.split(/[\s,;]+/).filter(Boolean))) this.dnsDraft.set(null); }
  async setMgmt(m: string, net: string | null = null) {
    const g = this.mg(), was = g.mgmt, set = (m: string, n: string) => g.main ? this.lab.setMgmt(m, n) : this.lab.setHostMgmt(g.host, m, n);
    if ((m === 'cloud' || m === 'lan') && net === null) { this.revertMgmt(); this.openCloud(m); return; } // their addresses first
    if (m === was && m !== 'cloud' && m !== 'lan') return;
    net = net ?? '';
    const text: Record<string, string> = {
      lan: net ? tr('The switches join the host’s network with fixed addresses from {0} on.', net.split(' ')[0]) : tr('The switches join the host’s network and get addresses from its DHCP server.'),
      nat: tr('The switches get addresses from the host’s NAT network (DHCP, like GNS3’s NAT node) and are reached through the host.'),
      bridge: tr('The switches get fixed addresses on a bridge of their own on the host, reached through the host.'),
      forward: tr('Each switch’s SSH is forwarded to a port on the host (no root needed).'),
      cloud: tr('The switches get the addresses from {0} on the host’s network, typed on their consoles at each start, and are reached directly.', net.split(' ')[0]),
    };
    const up = this.devs().filter(d => d.running && this.hostOfDev(d) === g.host).map(d => d.id);
    if (!up.length) {
      if (await this.ui.confirm(tr('Change management'), text[m] + ' ' + tr('Their sessions are updated; it applies when the switches start.'), tr('Change'))) await set(m, net);
      else this.revertMgmt();
      return;
    }
    // running switches are stopped for it and started again
    if (!(await this.ui.confirm(tr('Change management'), text[m] + ' ' + tr('{0} switches are running: they are stopped, and started again with it (their configuration stays). Their sessions are updated.', up.length), tr('Stop, Change and Start')))) {
      this.revertMgmt();
      return;
    }
    if (!(await this.lab.stop(up))) { this.revertMgmt(); return; }
    if (!(await set(m, net))) this.revertMgmt(); // they start again as they were
    await this.lab.start(up);
  }
}
