import {
  AfterViewInit, Component, ElementRef, OnDestroy, computed, effect, inject, input, signal, viewChild,
} from '@angular/core';
import { IDecoration, IMarker, Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Backend } from '../core/backend';
import { Tabs, TabView } from '../core/tabs.service';
import { Ui } from '../core/ui.service';
import { tr } from '../core/i18n';
import { terminalTheme } from '../core/themes';
import { comboOf } from '../core/models';
import { FIX_LABELS, FixAction, fixFor } from '../core/fixes';
import { accountChoice, defaultLogin } from '../core/accounts';
import { DeviceIcon, deviceKindOf } from './device-icon';
import { Icon } from './icon';
import { History, commandOfLine } from '../core/history.service';
import { SuggestItem, termSuggestions, whenText } from '../core/term-suggest';
import { Recorder, ExpectKind } from '../core/recorder.service';
import { FormsModule } from '@angular/forms';

/** Black or white, whichever is more readable on the given background. */
/** The keyword colour as text on the terminal: the same hue, light enough
 *  on a dark terminal and dark enough on a light one. */
/** The default terminal text size (Settings → Terminal): Menlo 12 on macOS, 14 px elsewhere. */
const BASE_FONT = 14;

function textTone(hex: string, lightTerm: boolean): string {
  const n = parseInt(hex.slice(1), 16);
  let [r, g, b] = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const sat = d ? Math.max(0.6, d / (1 - Math.abs(mx + mn - 1))) : 0;
  const l = lightTerm ? 0.38 : 0.64;
  const c = (1 - Math.abs(2 * l - 1)) * Math.min(sat, 0.85), x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const to = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return '#' + to(r) + to(g) + to(b);
}

function contrastText(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000000' : '#ffffff';
}

/** Bytes of a hex message: "48 65 6C", "0x48,0x65", "48:65" or "4865"; an error text when it is not hex. */
export function parseHex(s: string): number[] | string {
  const t = s.trim();
  if (!t) return [];
  const parts = /[\s,;:]/.test(t) ? t.split(/[\s,;:]+/).filter(Boolean) : (t.replace(/^0x/i, '').match(/.{1,2}/g) ?? []);
  const out: number[] = [];
  for (let p of parts) {
    p = p.replace(/^0x/i, '');
    if (!/^[0-9a-f]{1,2}$/i.test(p)) return `"${p}" is not a hex byte - use pairs of 0-9 / A-F, e.g. 48 65 0D 0A`;
    out.push(parseInt(p, 16));
  }
  if (!/[\s,;:]/.test(t) && t.replace(/^0x/i, '').length % 2) return 'An odd number of hex digits - each byte has two (e.g. 0D, not D)';
  return out;
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** One xterm.js terminal bound to a backend tab. */
/** The scrollback lines of a tab: the larger of the session's and Settings → Terminal's. Every session carries its
 * own value (10000 for new ones, 500 from older imports), so raising the global one did nothing before. */
export function scrollbackOf(session?: number, global?: number): number {
  return Math.max(session || 0, global || 0) || 10000;
}

@Component({
  selector: 'app-terminal-view',
  imports: [FormsModule, DeviceIcon, Icon],
  host: { class: 'modern' },
  template: `<div class="term-host" #host (contextmenu)="onContextMenu($event)"></div>
    @if (tab().autoScroll === false && !barShown()) {
      <div class="paused" title="New output does not move the view">Auto scroll is off <button type="button" (click)="setAutoScroll(true)">Turn On</button></div>
    }
    @if (barShown()) {
      <div class="sendbar" [class.compact]="!serial()">
        @if (serial()) {
          <span class="port" [class.on]="tab().state === 'connected'" [title]="tab().info || 'Serial port and speed'"><span class="dot"></span>{{ portLabel() }}</span>
          <select class="mode" [ngModel]="sendMode()" (ngModelChange)="setSendMode($event)" title="Send the message as text, or as hex bytes (48 65 6C 6C 6F, 0x0D 0x0A or 48656C6C6F)">
            <option value="text">Text</option><option value="hex">Hex</option>
          </select>
          <input class="msg" #msg [class.bad]="hexError()" [ngModel]="sendText()" (ngModelChange)="sendText.set($event); hexError.set('')" (keydown)="sendKey($event)"
            [title]="hexError()"
            [placeholder]="tab().state !== 'connected' ? 'Not connected' : sendMode() === 'hex' ? 'Hex bytes, e.g. 48 65 6C 6C 6F 0D 0A - Enter sends' : 'Message to send - Enter sends, ↑/↓ earlier messages'" />
          <select [ngModel]="eol()" (ngModelChange)="setEol($event)" [disabled]="sendMode() === 'hex'" [title]="sendMode() === 'hex' ? 'Hex messages are sent exactly as typed (add 0D 0A yourself)' : 'Added after each message'">
            @for (e of eols; track e.l) { <option [ngValue]="e.v">{{ e.l }}</option> }
          </select>
          <button type="button" class="primary" (click)="sendLine()" [disabled]="tab().state !== 'connected'">Send</button>
          <span class="sep"></span>
          <select class="mode" [ngModel]="tab().hexView ? 'hex' : 'text'" (ngModelChange)="setHexView($event === 'hex')" title="Show what the device sends as text or as hex bytes">
            <option value="text">View: Text</option><option value="hex">View: Hex</option>
          </select>
        } @else {
          <span class="spacer"></span>
        }
        <button type="button" class="tg" [class.on]="!!tab().timestamps" [attr.aria-pressed]="!!tab().timestamps" (click)="setTimestamps(!tab().timestamps)"
          [title]="tab().timestamps ? 'Timestamps on: local time at the start of each line (display only) - click to hide them' : 'Show Timestamps: local time at the start of each line (display only)'"><app-icon name="clock" [size]="15" /></button>
        <button type="button" class="tg" [class.on]="tab().autoScroll === false" [attr.aria-pressed]="tab().autoScroll === false" (click)="setAutoScroll(tab().autoScroll === false)"
          [title]="tab().autoScroll === false ? 'Scroll lock on: new output does not move the view - click to turn auto scrolling on' : 'Turn Auto Scrolling Off: keep the view where it is while output arrives'"><app-icon [name]="tab().autoScroll === false ? 'lock' : 'unlock'" [size]="15" /></button>
        <button type="button" class="tg" (click)="clearAll()" title="Clear the screen and the scrollback (asks first)"><app-icon name="clear" [size]="15" /></button>
        @if (serial()) { <button type="button" (click)="tabs.saveScrollback(tab().id)" title="Save the output to a text file">Save…</button> }
      </div>
    }
    @if (card() === 'connecting') {
      <div class="ccard-wrap">
        <div class="ccard" role="status">
          <div class="chd">
            <app-device-icon [kind]="cardIcon()" [size]="34" />
            <div><div class="ct">Connecting to {{ tab().title }}</div><div class="cs">{{ cardTarget() }}</div></div>
          </div>
          <ol class="steps">
            @for (st of steps(); track st.id; let i = $index) {
              <li [class.done]="i < stepIndex()" [class.now]="i === stepIndex()">
                <span class="mk">@if (i < stepIndex()) { <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> }</span>
                <span class="sl">{{ i < stepIndex() ? st.done : i === stepIndex() ? st.now : st.todo }}</span>
                @if (i < stepIndex() && stepMs()[st.id] != null) { <span class="ms">{{ stepMs()[st.id] }} ms</span> }
              </li>
            }
          </ol>
          <div class="cfoot"><button type="button" (click)="tabs.close(tab().id)">Cancel</button></div>
        </div>
      </div>
    } @else if (card() === 'error' && fix(); as f) {
      <div class="ccard-wrap">
        <div class="ccard err" role="alert">
          <div class="chd">
            <div class="eic"><svg viewBox="0 0 24 24"><path d="M12 3l10 18H2zM12 10v5M12 18h.01" /></svg></div>
            <div><div class="ct">Could not connect to {{ tab().title }}</div><div class="cs">{{ errTarget() }}</div></div>
          </div>
          <p class="esum">{{ errSummary(f.hint) }}</p>
          @if (errBullets(f.hint); as bl) { @if (bl.length) { <ul class="ebul">@for (b of bl; track b) { <li>{{ b }}</li> }</ul> } }
          <details class="edet"><summary>Details</summary><code>{{ tab().message }}</code></details>
          <div class="eacts">
            <button type="button" class="eclose" title="Close this tab" (click)="tabs.close(tab().id)">Close Tab</button>
            @for (a of cardActions(f.actions); track a) { <button type="button" (click)="runFix(a)">{{ labels[a] }}</button> }
            <button type="button" class="primary" (click)="runFix('reconnect')">Try Again</button>
          </div>
        </div>
      </div>
    } @else if (fix(); as f) {
      <div class="fixbar" role="alert">
        <button type="button" class="fx" title="Dismiss" (click)="dismissed.set(tab().message)">✕</button>
        <div class="fmsg">{{ tab().message }}</div>
        @if (f.hint) { <div class="fhint">{{ f.hint }}</div> }
        <div class="facts">@for (a of f.actions; track a) { <button type="button" [class.primary]="$first" (click)="runFix(a)">{{ labels[a] }}</button> }</div>
      </div>
    }
    @if (sug(); as g) {
      <div class="tsug" [style.left.px]="g.x" [style.top.px]="g.y" [class.up]="g.up" (mousedown)="$event.preventDefault()" role="listbox" aria-label="Command suggestions">
        <div class="tsh">
          @if (g.known) { <span class="tchip">{{ g.source }}</span><span>{{ g.typed ? tr('history and Command Library') : tr('most used') }}@if (g.typed && g.total) { · {{ tr('{0} of {1}', g.items.length, g.total) }} }</span> }
          @else {
            <span>{{ tr('History of') }}</span>
            <select [ngModel]="g.source" (ngModelChange)="sugSource($event)" (keydown)="$event.stopPropagation()">
              @for (d of sugTypes(); track d) { <option [value]="d">{{ d }}</option> }
              <option value="*">{{ tr('All device types') }}</option><option value="@">{{ tr('This session only') }}</option>
            </select>
            <span class="tmut">· {{ tr('not known for this tab') }}</span><span class="tsp"></span>
            @if (g.source !== '*' && g.source !== '@' && tab().session.path) { <label class="tmut"><input type="checkbox" (change)="sugSetType(g.source)" /> {{ tr('set as this session\'s device type') }}</label> }
          }
        </div>
        @for (it of g.items; track it.cmd; let i = $index) {
          <div class="tit" [class.sel]="i === g.sel" role="option" (mouseenter)="sugSel(i)" (click)="sugTake(i, false)">
            <span class="tc"><b>{{ it.cmd.slice(0, g.typed.length) }}</b>{{ it.cmd.slice(g.typed.length) }}</span>
            <span class="tw">@if (it.library) { <span class="tlib">{{ tr('library') }}</span> } @else { {{ it.count }}×@if (g.typed && it.time) { · {{ when(it.time) }} } }</span>
          </div>
        } @empty { <div class="tmut tempty">{{ g.typed ? tr('No commands start with "{0}"', g.typed) : tr('No commands remembered yet') }}</div> }
        <div class="tsf"><kbd>↑</kbd><kbd>↓</kbd> {{ tr('choose') }} · <kbd>Tab</kbd> {{ tr('fill in (not run)') }} · <kbd>Enter</kbd> {{ tr('fill in and run') }} · <kbd>Esc</kbd> {{ tr('close') }} · <kbd>⇧Del</kbd> {{ tr('forget this one') }}</div>
      </div>
    }`,
  styles: [`
    .ccard-wrap { position: absolute; inset: 0; z-index: 6; display: flex; align-items: center; justify-content: center; background: var(--term-bg, var(--bg)); }
    .ccard { width: min(440px, calc(100% - 32px)); padding: 20px 22px 16px; border-radius: var(--r-lg, 12px); background: var(--surface, var(--panel)); border: 1px solid var(--line, var(--border));
      box-shadow: var(--shadow); display: flex; flex-direction: column; gap: 4px; color: var(--text);
      .chd { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; }
      .ct { font-weight: 600; font-size: calc(15px * var(--ui-scale, 1)); }
      .cs { color: var(--muted); font-family: var(--mono); font-size: calc(11.5px * var(--ui-scale, 1)); word-break: break-all; }
      .cfoot { display: flex; justify-content: flex-end; margin-top: 12px; } }
    @keyframes twspin { to { transform: rotate(360deg); } }
    .steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 9px;
      li { display: flex; align-items: center; gap: 10px; color: var(--faint, var(--muted)); }
      li.done { color: var(--text); } li.now { color: var(--text); }
      .sl { flex: 1; min-width: 0; }
      .ms { color: var(--faint, var(--muted)); font-family: var(--mono); font-size: calc(11px * var(--ui-scale, 1)); }
      .mk { width: 16px; height: 16px; flex: none; border-radius: 50%; border: 1.5px solid var(--line, var(--border)); display: inline-flex; align-items: center; justify-content: center;
        svg { width: 11px; height: 11px; fill: none; stroke: #fff; stroke-width: 2.8; stroke-linecap: round; stroke-linejoin: round; } }
      li.done .mk { background: var(--ok); border-color: var(--ok); }
      li.now .mk { border-color: var(--accent); border-top-color: transparent; animation: twspin .9s linear infinite; } }
    .ccard.err {
      .eic { width: 34px; height: 34px; flex: none; border-radius: 9px; display: flex; align-items: center; justify-content: center; background: rgba(229, 72, 77, .14); color: var(--danger);
        svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; } }
      .esum { margin: 0; line-height: 1.5; }
      .ebul { margin: 6px 0 0; padding-left: 18px; color: var(--muted); line-height: 1.5; font-size: calc(12.5px * var(--ui-scale, 1)); }
      .edet { margin-top: 8px; color: var(--faint, var(--muted)); font-size: calc(12px * var(--ui-scale, 1));
        summary { cursor: pointer; } code { display: block; margin-top: 6px; padding: 6px 8px; border-radius: var(--r-sm, 6px); background: var(--surface-2, var(--bg)); font-family: var(--mono); word-break: break-word; color: var(--muted); } }
      .eacts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 14px; .eclose { margin-right: auto; } } }
    :host { display: flex; flex-direction: column; position: absolute; inset: 0; padding: 4px 0 0 6px; background: var(--term-bg); }
    .tsug { position: absolute; z-index: 8; width: min(560px, calc(100% - 24px)); background: var(--panel); border: 1px solid var(--border); border-radius: 8px; box-shadow: var(--shadow, 0 10px 28px #000b);
      font-size: calc(12px * var(--ui-scale, 1)); color: var(--text); overflow: hidden; }
    .tsug .tsh { display: flex; gap: 8px; align-items: center; padding: 5px 10px; border-bottom: 1px solid var(--border); color: var(--muted); }
    .tsug .tsh select { font: inherit; padding: 1px 4px; background: var(--input-bg, var(--bg)); color: var(--text); border: 1px solid var(--border); border-radius: 5px; }
    .tsug .tchip { border: 1px solid var(--border); color: var(--text); border-radius: 8px; padding: 0 6px; font-size: .92em; }
    .tsug .tsp { flex: 1; } .tsug .tmut { color: var(--muted); } .tsug label { display: flex; gap: 4px; align-items: center; }
    .tsug .tit { display: flex; gap: 10px; padding: 3px 10px; cursor: default; font-family: var(--mono, ui-monospace, Menlo, monospace); }
    .tsug .tit.sel { background: var(--hover); box-shadow: inset 2px 0 0 var(--accent); }
    .tsug .tc { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .tsug .tc b { font-weight: 700; }
    .tsug .tw { color: var(--muted); font-family: system-ui, sans-serif; font-size: .92em; white-space: nowrap; }
    .tsug .tlib { border: 1px solid var(--border); border-radius: 7px; padding: 0 5px; }
    .tsug .tempty { padding: 6px 10px; }
    .tsug .tsf { padding: 4px 10px; border-top: 1px solid var(--border); color: var(--muted); font-size: .92em; }
    .tsug kbd { font: inherit; font-size: .92em; border: 1px solid var(--border); border-bottom-width: 2px; border-radius: 4px; padding: 0 4px; color: var(--text); }
    .term-host { width: 100%; flex: 1; min-height: 0; }
    .paused { position: absolute; right: 18px; bottom: 44px; z-index: 4; display: flex; gap: 8px; align-items: center; padding: 4px 6px 4px 10px; border-radius: 6px;
      background: var(--panel); color: var(--text); border: 1px solid var(--border); box-shadow: var(--shadow); font-size: calc(12px * var(--ui-scale, 1));
      button { height: 22px; font-size: calc(11.5px * var(--ui-scale, 1)); padding: 0 8px; } }
    .sendbar { flex: none; display: flex; flex-wrap: wrap; row-gap: 4px; gap: 8px; align-items: center; margin: 4px 0 0 -6px; padding: 5px 8px; background: var(--panel); border-top: 1px solid var(--border); font-size: calc(12px * var(--ui-scale, 1)); color: var(--muted);
      .msg { flex: 1 1 160px; min-width: 160px; font-family: var(--mono); &.bad { border-color: var(--danger); } }
      select.mode { width: auto; }
      select { flex: none; width: 104px; }
      label { display: flex; gap: 4px; align-items: center; white-space: nowrap; cursor: pointer; }
      .sep { width: 1px; align-self: stretch; background: var(--border); }
      button { height: 24px; } .x { border: 0; background: none; color: var(--muted); padding: 0 4px; }
      .spacer { flex: 1; }
      .port { display: flex; align-items: center; gap: 6px; flex: 0 1 auto; min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        font-family: var(--mono); font-size: calc(11.5px * var(--ui-scale, 1)); color: var(--text); padding: 2px 8px; border: 1px solid var(--border); border-radius: 12px;
        .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); flex: none; } &.on .dot { background: var(--ok, #22c55e); } } }
    :host(.modern) { padding: 12px 0 0 16px;
      .sendbar { margin: 8px 0 0 -16px; min-height: 34px; padding: 4px 12px; background: var(--surface); border-top-color: var(--line);
        button { border-radius: var(--r-sm); background: var(--surface-2); border-color: var(--line); } } }
    .sendbar.compact { padding: 2px 8px; button { height: 20px; font-size: calc(11.5px * var(--ui-scale, 1)); padding: 0 8px; } }
    /* icon toggles, as VS Code's panel actions: no text, a tooltip; on = highlighted */
    .sendbar button.tg, :host(.modern) .sendbar button.tg { width: 26px; height: 24px; padding: 0; border: 1px solid transparent; border-radius: 5px; background: none; color: var(--muted); display: inline-flex; align-items: center; justify-content: center;
      &:hover { color: var(--text); background: var(--hover); } &.on, &.on:hover { color: var(--accent); background: none; border-color: transparent; } }
    .sendbar.compact button.tg { height: 20px; width: 24px; }
    .sendbar button.x, :host(.modern) .sendbar button.x { width: 26px; padding: 0; border-color: transparent; background: none; &:hover { color: var(--text); background: var(--hover); } }
    .fixbar { position: absolute; top: 10px; right: 14px; z-index: 5; max-width: min(520px, 80%); padding: 10px 12px; border-radius: 8px;
      background: var(--panel); color: var(--text); border: 1px solid var(--border); border-left: 4px solid var(--danger); box-shadow: var(--shadow); font-size: calc(12.5px * var(--ui-scale, 1)); }
    .fmsg { font-weight: 600; margin-right: 18px; word-break: break-word; }
    .fhint { color: var(--muted); margin-top: 4px; }
    .facts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; button { height: 24px; font-size: calc(12px * var(--ui-scale, 1)); } }
    .fx { position: absolute; top: 6px; right: 6px; border: 0; background: none; height: auto; padding: 0 2px; color: var(--muted); cursor: pointer; }
  `],
})
export class TerminalView implements AfterViewInit, OnDestroy {
  readonly tab = input.required<TabView>();
  readonly visible = input<boolean>(false);
  private host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  private backend = inject(Backend);
  protected tabs = inject(Tabs);
  private ui = inject(Ui);
  private term?: Terminal;
  private fit?: FitAddon;
  private ro?: ResizeObserver;
  private unsub: (() => void)[] = [];
  private fitTimer?: ReturnType<typeof setTimeout>;
  /** Cursor position answers: stop sending them when the device prints one back as text. */
  private noCpr = false;
  private cprSent?: { text: string; at: number; typed: boolean };
  private cprSeen = '';
  private history = inject(History);
  readonly rec = inject(Recorder);

  // ---- send bar (serial tabs; any tab from the right-click menu) ----
  readonly serial = computed(() => this.tab().session.protocol === 'Serial');
  /** The bar under the terminal: always on serial tabs (it sends); elsewhere unless Global Options → Terminal hides it. */
  readonly barShown = computed(() => this.serial() || !this.ui.settings()?.hideTerminalBar);
  /** "/dev/cu.usbserial-A10K · 115200 8N1": what the connection reports, else the session's settings. */
  readonly portLabel = computed(() => {
    const t = this.tab();
    const m = /^Serial (\S+) (\d+) (\d[NOEMS][\d.]+)(.*)$/.exec(t.info || '');
    if (m) return `${m[1]} · ${m[2]} ${m[3]}${m[4]}`;
    const s = t.session;
    return `${s.comPort || 'no port'} · ${s.serialAutoBaud ? 'speed detected on connect' : (s.baudRate || 9600)}`;
  });
  readonly eols = [{ v: '\r', l: 'CR' }, { v: '\n', l: 'LF' }, { v: '\r\n', l: 'CR+LF' }, { v: '', l: 'No line ending' }];
  readonly sendText = signal('');
  readonly eol = signal<string>((() => { try { const v = JSON.parse(localStorage.getItem('termwright.sendEol') ?? '"\\r"'); return typeof v === 'string' ? v : '\r'; } catch { return '\r'; } })());
  private sent: string[] = [];
  private sentIdx = -1;

  setEol(v: string) {
    this.eol.set(v);
    try { localStorage.setItem('termwright.sendEol', JSON.stringify(v)); } catch { /* storage unavailable */ }
  }

  readonly sendMode = signal<'text' | 'hex'>((() => { try { return localStorage.getItem('termwright.sendMode') === 'hex' ? 'hex' : 'text'; } catch { return 'text'; } })());
  readonly hexError = signal('');

  /** Text or hex view of what the device sends; the next output starts on a new line. */
  setHexView(on: boolean) {
    this.tabs.patch(this.tab().id, { hexView: on });
    const t = this.term;
    if (t && t.buffer.active.cursorX > 0) t.write('\r\n');
  }

  setSendMode(v: 'text' | 'hex') {
    this.sendMode.set(v);
    this.hexError.set('');
    try { localStorage.setItem('termwright.sendMode', v); } catch { /* storage unavailable */ }
  }

  sendLine() {
    const t = this.tab();
    if (t.state !== 'connected' || t.locked) return;
    const text = this.sendText();
    if (this.sendMode() === 'hex') {
      const bytes = parseHex(text);
      if (typeof bytes === 'string') { this.hexError.set(bytes); return; }
      if (!bytes.length) return;
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      void this.backend.sendBinary(t.id, btoa(bin));
      this.sent = [text, ...this.sent.filter(x => x !== text)].slice(0, 100);
      this.sentIdx = -1;
      this.sendText.set('');
      return;
    }
    void this.backend.sendInput(t.id, text + this.eol());
    if (text.trim()) {
      this.sent = [text, ...this.sent.filter(x => x !== text)].slice(0, 100);
      this.history.add(text, { session: t.session.path, title: t.title, deviceType: t.session.deviceType });
      if (this.term && t.kind === 'terminal') this.rec.command(t.id, t.session.path, text, this.term, t.session.deviceType ?? '');
    }
    this.sentIdx = -1;
    this.sendText.set('');
  }

  sendKey(ev: KeyboardEvent) {
    if (ev.key === 'Enter') { ev.preventDefault(); this.sendLine(); return; }
    if ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && this.sent.length) {
      ev.preventDefault();
      this.sentIdx = ev.key === 'ArrowUp' ? Math.min(this.sentIdx + 1, this.sent.length - 1) : Math.max(this.sentIdx - 1, -1);
      this.sendText.set(this.sentIdx < 0 ? '' : this.sent[this.sentIdx]);
    }
  }

  setTimestamps(on: boolean) { this.tabs.patch(this.tab().id, { timestamps: on }); }

  setAutoScroll(on: boolean) {
    this.tabs.patch(this.tab().id, { autoScroll: on });
    if (on) this.term?.scrollToBottom();
  }

  /** Clears the screen and the scrollback (the line with the cursor stays). */
  async clearAll() {
    if (!(await this.ui.confirm('Clear the terminal?', 'The screen and the scrollback of ' + this.tab().title + ' are cleared. Logs and recordings keep what they have.', 'Clear', true))) { this.term?.focus(); return; }
    this.term?.clear(); this.clearHighlights(); this.term?.focus();
  }

  /** Remembers the command on the cursor line (prompt removed) for history search. */
  /** The device printed the cursor position answer as text ("^[[75;247R"): it reads the answer as typed
   *  input. Stop answering in this tab and remember it for the session. */
  private cprEcho(id: string, text: string) {
    const c = this.cprSent;
    if (!c) return;
    if (Date.now() - c.at > 5000) { this.cprSent = undefined; this.cprSeen = ''; return; }
    this.cprSeen = (this.cprSeen + text).slice(-512);
    // printed back as text, or - before anything was typed - rejected as a command ("% Invalid input detected")
    const rejected = !c.typed && /invalid input|invalid command|unrecognized command|unknown command|syntax error/i.test(this.cprSeen);
    if (!this.cprSeen.includes(c.text) && !rejected) return;
    this.cprSent = undefined;
    this.cprSeen = '';
    this.noCpr = true;
    const t = this.tabs.get(id);
    if (t?.session?.path) {
      t.session.noCursorReport = true;
      void this.backend.setNoCursorReport(t.session.path, true).catch(() => {});
    }
    this.ui.toast(tr('The device read the terminal\'s cursor position answer as typed text. Termwright no longer answers it for this session (Session Options → Terminal).'), 'info', 9000);
  }

  // ---- command suggestions at the cursor (Ctrl+Space): the device type's history and Command Library ----

  readonly sug = signal<{ items: SuggestItem[]; total: number; sel: number; typed: string; source: string; known: boolean; x: number; y: number; up: boolean } | null>(null);
  readonly tr = tr;
  when(iso: string) { return tr(whenText(iso)); }
  readonly sugTypes = computed(() => (this.ui.settings()?.deviceTypes ?? []).map(d => d.name));
  private sugTimer?: ReturnType<typeof setTimeout>;

  /** The text typed on the cursor's line, without the prompt ('' when nothing or it cannot be told). */
  private typedNow(): string {
    const term = this.term;
    if (!term) return '';
    const b = term.buffer.active;
    let row = b.baseY + b.cursorY;
    let text = (b.getLine(row)?.translateToString(true) ?? '').slice(0, b.cursorX);
    while (row > 0 && b.getLine(row)?.isWrapped) { row--; text = (b.getLine(row)?.translateToString(true) ?? '') + text; }
    return text.trim() ? (commandOfLine(text + ' ') ?? '') : '';
  }

  private sugSourceFor(): { source: string; known: boolean } {
    const s = this.tab().session;
    if (s.deviceType) return { source: s.deviceType, known: true };
    let v = '';
    try { v = localStorage.getItem('tw.sugsrc.' + (s.path || this.tab().title)) ?? ''; } catch { /* none */ }
    return { source: v || '*', known: false };
  }

  async sugOpen(keepSel = false) {
    await this.history.load();
    const term = this.term, el = this.host()?.nativeElement;
    if (!term || !el) return;
    const typed = this.typedNow();
    const { source, known } = this.sugSourceFor();
    const st = this.ui.settings();
    const r = termSuggestions(this.history.entries(), st?.snippets ?? [], this.sugTypes(), source, this.tab().session.path ?? '', typed,
      { library: !st?.suggestNoLibrary, untyped: !!st?.suggestUntyped });
    // at the cursor: below it, or above when there is no room
    const core = (term as unknown as { _core?: { _renderService?: { dimensions?: { css?: { cell?: { width: number; height: number } } } } } })._core;
    const cell = core?._renderService?.dimensions?.css?.cell ?? { width: el.clientWidth / term.cols, height: el.clientHeight / term.rows };
    const b = term.buffer.active;
    const cx = 6 + b.cursorX * cell.width, cy = 4 + b.cursorY * cell.height;
    const hostH = (this.host()?.nativeElement.parentElement?.clientHeight ?? el.clientHeight);
    const up = cy + cell.height + 260 > hostH && cy > hostH / 2;
    const x = Math.max(8, Math.min(cx - typed.length * cell.width, el.clientWidth - 570));
    const y = up ? cy - 6 : cy + cell.height + 4;
    const old = this.sug();
    this.sug.set({ ...r, sel: keepSel && old ? Math.min(old.sel, Math.max(0, r.items.length - 1)) : 0, typed, source, known, x, y, up });
  }

  sugSel(i: number) { const g = this.sug(); if (g) this.sug.set({ ...g, sel: i }); }
  sugClose() { this.sug.set(null); clearTimeout(this.sugTimer); }

  sugSource(v: string) {
    const s = this.tab().session;
    try { localStorage.setItem('tw.sugsrc.' + (s.path || this.tab().title), v); } catch { /* not kept */ }
    this.sugOpen();
    this.term?.focus();
  }

  async sugSetType(dt: string) {
    const s = this.tab().session;
    if (!s.path) return;
    try {
      const saved = await this.backend.saveSession({ ...s, deviceType: dt }, s.path);
      this.tabs.patch(this.tab().id, { session: { ...s, deviceType: saved?.deviceType ?? dt } } as Partial<TabView>);
      this.ui.toast(tr('{0} is now a {1} session', s.name || this.tab().title, dt), 'success');
      this.sugOpen();
    } catch (e) { this.ui.toast(String(e), 'error'); }
    this.term?.focus();
  }

  /** Puts the chosen command on the line (the rest of it, or the whole after erasing what is typed); run: Enter too. */
  sugTake(i: number, run: boolean) {
    const g = this.sug(), t = this.tab();
    const it = g?.items[i];
    this.sugClose();
    this.term?.focus();
    if (!g || !it || t.state !== 'connected') return;
    let out: string;
    if (it.cmd.toLowerCase().startsWith(g.typed.toLowerCase()) && it.cmd.slice(0, g.typed.length) === g.typed) out = it.cmd.slice(g.typed.length);
    else out = (t.session.backspace === 'bs' ? '\b' : '\x7f').repeat(g.typed.length) + it.cmd;
    void this.backend.sendInput(t.id, out + (run ? '\r' : ''));
    if (run) this.history.add(it.cmd, { session: t.session.path, title: t.title, deviceType: t.session.deviceType });
  }

  /** Keys while the list is open: undefined lets xterm have the key (typing goes on; the list follows). */
  private sugKey(ev: KeyboardEvent): boolean | undefined {
    const g = this.sug()!;
    const n = g.items.length;
    switch (ev.key) {
      case 'ArrowDown': ev.preventDefault(); if (n) this.sugSel((g.sel + 1) % n); return false;
      case 'ArrowUp': ev.preventDefault(); if (n) this.sugSel((g.sel - 1 + n) % n); return false;
      case 'Tab': ev.preventDefault(); this.sugTake(g.sel, false); return false;
      case 'Enter': ev.preventDefault(); if (n) { this.sugTake(g.sel, true); return false; } this.sugClose(); return true;
      case 'Escape': ev.preventDefault(); this.sugClose(); return false;
      case 'Delete':
        if (ev.shiftKey && n) {
          ev.preventDefault();
          const it = g.items[g.sel];
          if (!it.library) void this.history.remove(it.cmd, g.source === '*' || g.source === '@' ? '' : g.source).then(() => this.sugOpen(true));
          return false;
        }
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) { this.sugClose(); return undefined; }
    // typing: the list follows what is on the line once the device echoed it
    clearTimeout(this.sugTimer);
    this.sugTimer = setTimeout(() => { if (this.sug()) this.sugOpen(true); }, 120);
    return undefined;
  }

  private remember(term: Terminal, t: TabView) {
    const b = term.buffer.active;
    let row = b.baseY + b.cursorY;
    let text = b.getLine(row)?.translateToString(true) ?? '';
    while (row > 0 && b.getLine(row)?.isWrapped) { row--; text = (b.getLine(row)?.translateToString(true) ?? '') + text; }
    const cmd = commandOfLine(text);
    if (cmd) this.history.add(cmd, { session: t.session.path, title: t.title, deviceType: t.session.deviceType });
    if (cmd) this.tabs.afterCommand(t.id, cmd);
    if (cmd && t.kind === 'terminal') this.rec.command(t.id, t.session.path, cmd, term, t.session.deviceType ?? '');
  }
  readonly labels = FIX_LABELS;
  /** Modern layout, before the first successful connect: a card instead of an empty terminal. */
  readonly card = computed(() => {
    const t = this.tab();
    if (t.wasConnected) return '';
    return t.state === 'connecting' ? 'connecting' : t.state === 'error' ? 'error' : '';
  });
  readonly steps = computed(() => {
    const s = this.tab().session;
    const host = s.hostname || 'the device';
    if (s.protocol === 'Serial') { const p = s.comPort || 'the serial port'; return [{ id: 'tcp', todo: 'Open ' + p, now: 'Opening ' + p + '…', done: 'Opened ' + p }]; }
    if (s.protocol === 'Local Shell') return [{ id: 'tcp', todo: 'Start the shell', now: 'Starting the shell…', done: 'Shell started' }];
    const out: { id: string; todo: string; now: string; done: string }[] = [];
    if (s.jumpSession) {
      const j = s.jumpSession.split('/').pop();
      out.push({ id: 'route', todo: 'Reach ' + j, now: 'Reaching ' + j + '…', done: 'Reached ' + j });
    } else out.push({ id: 'tcp', todo: 'Connect to ' + host, now: 'Connecting to ' + host + '…', done: 'Connected to ' + host });
    if (s.protocol === 'SSH2') {
      const who = s.username ? ' as ' + s.username : '';
      out.push({ id: 'hostkey', todo: 'Check the host key', now: 'Checking the host key…', done: 'Host key matches the saved one' },
        { id: 'auth', todo: 'Log in' + who, now: 'Logging in' + who + '…', done: 'Logged in' + who },
        { id: 'shell', todo: 'Start the shell', now: 'Starting the shell…', done: 'Shell started' });
    }
    return out;
  });
  readonly stepIndex = computed(() => Math.max(0, this.steps().findIndex(x => x.id === this.tab().step)));
  /** Milliseconds each finished step took. */
  readonly stepMs = signal<Record<string, number>>({});
  private stepAt = 0;
  private stepNow = '';
  private readonly trackSteps = effect(() => {
    const t = this.tab();
    const ids = this.steps().map(x => x.id);
    const cur = t.state === 'connecting' ? (t.step || ids[0]) : '';
    if (cur === this.stepNow) return;
    const now = performance.now();
    if (this.stepNow && this.stepAt) {
      const done = this.stepNow, ms = Math.round(now - this.stepAt);
      queueMicrotask(() => this.stepMs.update(m => ({ ...m, [done]: ms })));
    } else if (cur) queueMicrotask(() => this.stepMs.set({}));
    this.stepNow = cur;
    this.stepAt = cur ? now : 0;
  });
  /** Icon of the device type or protocol for the cards (public/device-*.svg). */
  cardIcon() {
    const s = this.tab().session;
    return deviceKindOf(s.deviceType) || (s.protocol === 'Serial' || s.protocol === 'Console' ? 'iot' : 'server');
  }
  cardTarget() {
    const s = this.tab().session;
    if (s.protocol === 'Serial') return `${s.comPort} · ${s.baudRate || 9600} baud`;
    if (s.protocol === 'Local Shell') return 'Local shell';
    return `${s.username ? s.username + '@' : ''}${s.hostname}${s.port ? ':' + s.port : ''}` + (s.jumpSession ? ' · through ' + s.jumpSession.split('/').pop() : '');
  }
  errTarget() {
    const s = this.tab().session;
    if (s.protocol === 'Serial') return `${s.comPort} · Serial`;
    return `${s.hostname}${s.port ? ':' + s.port : ''} · ${s.protocol}`;
  }
  /** One plain sentence for the error card. */
  errSummary(hint: string) {
    const m = this.tab().message, s = this.tab().session;
    const where = `${s.hostname}`, port = s.port || 22;
    if (/i\/o timeout|timed out|timeout/i.test(m)) return `No answer from ${where} on port ${port}.`;
    if (/connection refused/i.test(m)) return `${where} refused the connection on port ${port} - nothing is listening there, or a firewall rejects it.`;
    if (/no route to host|network is unreachable|host is down/i.test(m)) return `${where} cannot be reached from this computer (no route to it).`;
    const first = hint.split(/(?<=\.)\s+/)[0];
    return first || m;
  }
  /** What to check, one point each. */
  errBullets(hint: string) {
    const m = this.tab().message, s = this.tab().session;
    if (/i\/o timeout|timed out|timeout|connection refused|no route to host|network is unreachable|host is down/i.test(m) && !/jump host/i.test(m)) {
      const proto = s.protocol === 'SSH2' ? 'SSH' : s.protocol;
      return [
        'Check the address and the port of the session.',
        'The device may be off, or its address changed (DHCP)' + (s.mac ? ` - it was last seen with MAC ${s.mac}.` : '.'),
        `A firewall may block ${proto} from this computer, or a VPN may be needed.`,
        ...(!s.mac && s.path && !s.jumpSession ? ['No MAC address is saved for this session, so it cannot be found by MAC. Save it in Session Options (MAC address), or run Discover Devices → Remember MAC Addresses while the device is reachable.'] : []),
      ];
    }
    const sum = this.errSummary(hint);
    return hint.split(/(?<=\.)\s+/).map(x => x.trim()).filter(x => x && x !== sum);
  }
  /** Terminal right-click → Save Selection as Device Fact: the highlighted
   *  value, its line, the command that printed it and that command's output. */
  teachFact() { this.tabs.teachFact(this.tab().id); }

  /** The error card's buttons after Try Again (Edit Session, Find by MAC, …). */
  cardActions(a: FixAction[]) { return a.filter(x => x !== 'reconnect'); }
  /** The error message the user closed the fix bar for. */
  readonly dismissed = signal('');
  readonly fix = computed(() => {
    const t = this.tab();
    if (t.state !== 'error' || !t.message || this.dismissed() === t.message) return null;
    return fixFor(t.message, t.session, this.accountName(t.session));
  });

  async runFix(a: FixAction) {
    const t = this.tab();
    const s = t.session;
    switch (a) {
      case 'reconnect': await this.tabs.reconnect(t.id); break;
      case 'edit': if (s.path) await this.ui.editSession(s.path, t.id); break;
      case 'edit-jump': if (s.jumpSession) await this.ui.editSession(s.jumpSession); break;
      case 'device-types': this.ui.openOptions('devices'); break;
      case 'account-password': {
        const name = this.accountName(s);
        if (!name) break;
        const pw = await this.ui.input('Account Password', `New password of the account "${name}" - every session that uses it logs in with it`, '', true);
        if (pw === null) break;
        await this.backend.setCredentialPassword(name, pw).catch(e => this.ui.error(e));
        this.ui.toast(`Password of the account ${name} updated`, 'success');
        await this.tabs.reconnect(t.id);
        break;
      }
      case 'forget-password':
        await this.backend.forgetPassword(s.path).catch(e => this.ui.error(e));
        this.ui.toast('Saved password removed - you will be asked for it', 'info');
        await this.tabs.reconnect(t.id);
        break;
      case 'copy': await this.backend.clipboardSet(t.message); break;
      case 'wake': void this.tabs.wake(s, t.id, 'reconnect'); break;
      case 'find-mac': this.ui.movedInput.set({ find: s.path, tab: t.id }); this.ui.open('moved'); break;
    }
  }
  /** The account a session logs in with ('' = its own login or the device type's). */
  private accountName(s: TabView['session']): string {
    const c = accountChoice(s);
    if (c === '-') return '';
    if (c) return c;
    const d = defaultLogin(this.ui.settings(), s);
    return d.kind === 'account' ? d.name ?? '' : '';
  }


  constructor() {
    // Apply settings changes (font, scheme, cursor) live.
    // Only when the settings, the light/dark look or the session's own font, scheme or keywords change - not on
    // every change of the tab (its size, folder, title…): each run sets the theme and fits again, and on macOS
    // that fit could land one column off, change the tab's size and run this again - a resize loop (flicker).
    effect(() => {
      const s = this.ui.settings();
      const t = this.term;
      if (!s || !t) return;
      const sess = this.tab().session;
      const key = [sess.fontFamily, sess.fontSize, sess.colorScheme, sess.keywordSet, this.ui.lightUi()].join('\u0001');
      if (s === this.styledWith && key === this.styleKey) return;
      this.styledWith = s; this.styleKey = key;
      t.options.fontFamily = sess.fontFamily || s.fontFamily || 'monospace';
      t.options.fontSize = sess.fontSize > 0 ? sess.fontSize + (s.fontSize - BASE_FONT) : s.fontSize;
      t.options.lineHeight = s.lineHeight && s.lineHeight >= 1 ? s.lineHeight : 1;
      t.options.cursorStyle = s.cursorStyle;
      const sb = scrollbackOf(sess.scrollback, s.scrollback);
      if (t.options.scrollback !== sb) t.options.scrollback = sb;
      t.options.cursorBlink = s.cursorBlink;
      const theme = terminalTheme(this.tab().session.colorScheme, s, this.ui.lightUi());
      // modern layout with the automatic scheme: the cursor takes the accent colour
      if (!sess.colorScheme && (s.terminalScheme || 'Auto') === 'Auto') {
        theme.cursor = s.accentColor || (this.ui.lightUi() ? '#2c5aa0' : '#5f8bcc');
        theme.cursorAccent = String(theme.background);
      }
      t.options.theme = theme;
      this.compileKeywords();
      this.host().nativeElement.parentElement?.style.setProperty('--term-bg', String(t.options.theme.background));
      this.scheduleFit(true);
    });
    effect(() => {
      if (this.visible()) this.scheduleFit(true);
    });
    effect(() => {
      if (this.visible() && this.tabs.activeId() === this.tab().id) { setTimeout(() => this.term?.focus(), 0); this.pubCaret(); }
    });
  }

  private caretRaf = 0;
  /** The cursor and the selection, for the status bar: the active tab's only, at most once a frame. */
  private pubCaret() {
    if (this.caretRaf || this.tabs.activeId() !== this.tab().id) return;
    this.caretRaf = requestAnimationFrame(() => {
      this.caretRaf = 0;
      const t = this.term;
      if (!t || this.tabs.activeId() !== this.tab().id) return;
      const b = t.buffer.active, p = t.hasSelection() ? t.getSelectionPosition() : undefined;
      const rows = p ? p.end.y - p.start.y + 1 : 0;
      this.tabs.caret.set({ id: this.tab().id, row: b.cursorY + 1, col: b.cursorX + 1, selRows: rows, selCols: p && rows === 1 ? Math.abs(p.end.x - p.start.x) : 0,
        selChars: p ? t.getSelection().replace(/\r?\n/g, '').length : 0 });
    });
  }

  ngAfterViewInit() {
    const s = this.ui.settings();
    const tab = this.tab();
    const theme = terminalTheme(tab.session.colorScheme, s, this.ui.lightUi());
    const term = new Terminal({
      fontFamily: tab.session.fontFamily || s?.fontFamily || 'monospace',
      fontSize: tab.session.fontSize || s?.fontSize || BASE_FONT,
      lineHeight: s?.lineHeight && s.lineHeight >= 1 ? s.lineHeight : 1,
      cursorStyle: s?.cursorStyle ?? 'block',
      cursorBlink: s?.cursorBlink ?? true,
      scrollback: scrollbackOf(tab.session.scrollback, s?.scrollback),
      theme,
      allowProposedApi: true,
      macOptionIsMeta: true,
      rightClickSelectsWord: false,
      convertEol: false,
      // OSC 8 hyperlinks printed by devices and tools
      linkHandler: { activate: (_e, uri) => this.backend.openURL(uri), allowNonHttpProtocols: false },
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(new WebLinksAddon((_e, uri) => this.backend.openURL(uri)));
    const uni = new Unicode11Addon();
    term.loadAddon(uni);
    this.serialize = new SerializeAddon();
    term.loadAddon(this.serialize);
    term.unicode.activeVersion = '11';
    term.open(this.host().nativeElement);
    // a terminal opened while the bundled font was still loading measured another font: measure again once it is there
    document.fonts?.ready.then(() => { if (!term.element) return; const f = term.options.fontFamily ?? ''; term.options.fontFamily = f + ' '; term.options.fontFamily = f; }).catch(() => {});
    (this.host().nativeElement.parentElement as HTMLElement).style.setProperty('--term-bg', String(theme.background));
    this.term = term;
    this.fit = fit;
    this.tabs.handles.set(tab.id, { term, fit, search, serialize: this.serialize, keywords: () => this.keywords });

    const id = tab.id;
    // Working directory reported by the shell: OSC 7 (file://host/path),
    // iTerm2's OSC 1337 CurrentDir=, VS Code's OSC 633 P;Cwd=.
    const setCwd = (dir: string) => {
      dir = dir.trim();
      if (dir.startsWith('/') && this.tabs.get(id)?.cwd !== dir) this.tabs.patch(id, { cwd: dir });
      return true;
    };
    const setHost = (h: string) => { h = h.trim(); if (h && this.tabs.get(id)?.shellHost !== h) this.tabs.patch(id, { shellHost: h }); };
    // A scroll region from the top to above the last row (DECSTBM "1;N") on the normal screen: switch command lines
    // (Fabric Engine) set one, and lines that scroll out of such a region never reach the scrollback - a long
    // "show running-config" left only a screenful. Like other terminals for this case, the region is the whole
    // screen then, so every line stays in the scrollback. Full-screen programs use the alternate screen: untouched.
    term.parser.registerCsiHandler({ final: 'r' }, params => {
      const top = (typeof params[0] === 'number' ? params[0] : 0) || 1;
      const bottom = (typeof params[1] === 'number' ? params[1] : 0) || term.rows;
      if (term.buffer.active.type !== 'normal' || top !== 1 || bottom >= term.rows) return false;
      const ih = (term as unknown as { _core?: { _inputHandler?: { setScrollRegion?: (p: { params: number[]; length: number }) => boolean } } })._core?._inputHandler;
      if (!ih?.setScrollRegion) return false;
      ih.setScrollRegion({ params: [1, term.rows], length: 2 }); // the whole screen; the cursor goes home, as for any region
      return true;
    });
    term.parser.registerOscHandler(7, d => {
      const m = /^file:\/\/([^/]*)(\/.*)$/.exec(d.trim());
      if (m) { setHost(m[1]); try { setCwd(decodeURIComponent(m[2])); } catch { setCwd(m[2]); } }
      return true;
    });
    term.parser.registerOscHandler(1337, d => {
      if (d.startsWith('CurrentDir=')) return setCwd(d.slice(11));
      if (d.startsWith('RemoteHost=')) {
        const user = d.slice(11).split('@')[0].trim();
        setHost(d.slice(11).split('@')[1] ?? '');
        if (user && this.tabs.get(id)?.shellUser !== user) this.tabs.patch(id, { shellUser: user });
        return true;
      }
      return false;
    });
    term.parser.registerOscHandler(633, d => d.startsWith('P;Cwd=') ? setCwd(d.slice(6)) : false);
    const dec = new TextDecoder();
    const dec2 = new TextDecoder();
    const quietDec = new TextDecoder();
    let atLineStart = true;
    let hexCol = 0;
    this.unsub.push(this.backend.on('term:data:' + id, (b64: string) => {
      let bytes = b64ToBytes(b64);
      if (this.cprSent) this.cprEcho(id, dec2.decode(bytes, { stream: true }));
      const q = this.tabs.quiet.get(id);
      if (q) {
        q.held += quietDec.decode(bytes, { stream: true });
        const i = q.held.indexOf('\x1b]7;');
        if (i >= 0) { this.tabs.quiet.delete(id); term.write('\r\x1b[2K' + q.held.slice(i)); }
        return;
      }
      const tv = this.tabs.get(id);
      // Auto scroll off: the view stays where it is while output arrives.
      const write = (d: string | Uint8Array) => {
        if (tv?.autoScroll !== false || term.buffer.active.type !== 'normal') { term.write(d); return; }
        const y = term.buffer.active.viewportY;
        term.write(d, () => { if (term.buffer.active.viewportY !== y) term.scrollToLine(y); });
      };
      // Hex view: every byte as two hex digits, a new line after a line feed or 16 bytes.
      if (tv?.hexView) {
        let out = '';
        for (const b of bytes) {
          out += b.toString(16).toUpperCase().padStart(2, '0') + ' ';
          if (++hexCol >= 16 || b === 0x0a) { out += '\r\n'; hexCol = 0; }
        }
        bytes = new TextEncoder().encode(out);
      } else if (hexCol) { hexCol = 0; write('\r\n'); }
      if (!tv?.timestamps || term.buffer.active.type !== 'normal') {
        // keep track of line starts, so the first line after timestamps are switched on gets one
        for (let i = bytes.length - 1; i >= 0; i--) { if (bytes[i] === 0x0d) continue; atLineStart = bytes[i] === 0x0a; break; }
        write(bytes);
        return;
      }
      // Per-line timestamps (display only): the local time before the first character of every
      // line. Carriage returns after a line feed ("\n\r", as some devices send) are skipped, so
      // the stamp is not overwritten when the cursor goes back to the start of the line.
      const stamp = () => {
        const d = new Date();
        return '\x1b[90m[' + d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0') + ']\x1b[0m ';
      };
      const text = dec.decode(bytes, { stream: true });
      let out = '';
      for (const ch of text) {
        if (ch === '\n') { atLineStart = true; out += ch; continue; }
        if (ch === '\r') { out += ch; continue; }
        if (atLineStart) { out += stamp(); atLineStart = false; }
        out += ch;
      }
      write(out);
    }));
    term.onData(d => {
      const t = this.tabs.get(id);
      if (t?.locked) return;
      if (t && (t.state === 'disconnected' || t.state === 'error')) {
        if (d === '\r') void this.tabs.reconnect(id);
        return;
      }
      if (d === '\r' && t?.state === 'connected' && term.buffer.active.type === 'normal') this.remember(term, t);
      // the terminal's answer to "where is the cursor?" (ESC[6n): some devices read it as typed text
      if (/^\x1b\[\d+;\d+R$/.test(d)) {
        if (t?.session?.noCursorReport || this.noCpr) return;
        this.cprSent = { text: '^[' + d.slice(1), at: Date.now(), typed: false };
      } else if (this.cprSent) this.cprSent.typed = true;
      void this.backend.sendInput(id, d);
      // local echo: show what is typed, for devices that do not echo it (not escape sequences)
      if (t?.session?.localEcho && t.state === 'connected' && !d.startsWith('\x1b'))
        term.write(d.replace(/\r/g, '\r\n').replace(/\x7f|\b/g, '\b \b'));
    });
    term.onBinary(d => void this.backend.sendBinary(id, btoa(d)));
    // Route paste through the tab service (multi-line confirmation, line delay).
    this.host().nativeElement.addEventListener('paste', (ev: ClipboardEvent) => {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      void this.tabs.paste(id, ev.clipboardData?.getData('text/plain') ?? '');
    }, true);
    term.onResize(({ cols, rows }) => {
      this.tabs.patch(id, { cols, rows });
      void this.backend.resizeTab(id, cols, rows);
    });
    term.onSelectionChange(() => {
      if (this.ui.settings()?.copyOnSelect && term.hasSelection()) void this.backend.clipboardSet(term.getSelection());
      this.pubCaret();
    });
    term.onCursorMove(() => this.pubCaret());
    term.attachCustomKeyEventHandler(ev => {
      if (ev.type !== 'keydown') return true;
      if (this.sug()) { const r = this.sugKey(ev); if (r !== undefined) return r; }
      const sk = this.ui.settings()?.suggestKey || 'Ctrl+Space';
      if (sk !== 'off' && comboOf(ev) === sk) { ev.preventDefault(); void this.sugOpen(); return false; }
      const km = this.ui.settings()?.keyMap;
      if (km?.length) {
        const combo = comboOf(ev);
        const b = combo ? km.find(k => k.keys === combo) : undefined;
        if (b) {
          ev.preventDefault();
          if (b.send) void this.tabs.send(b.send);
          if (b.action) this.ui.actionHandler(b.action);
          if (b.script) void this.tabs.runScriptPath(b.script, id);
          return false;
        }
      }
      if (ev.ctrlKey && !ev.shiftKey && ev.key === 'Insert') { void this.tabs.copy(); return false; }
      if (ev.shiftKey && !ev.ctrlKey && ev.key === 'Insert') { void this.tabs.paste(id); return false; }
      const t = this.tabs.get(id);
      if (t?.session.backspace === 'bs' && ev.key === 'Backspace' && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !t.locked) {
        if (t.state === 'connected') void this.backend.sendInput(id, '\b');
        return false;
      }
      return true;
    });

    // keyword highlighting of the rows in view, at most once per frame
    term.onWriteParsed(() => this.scheduleHighlight());
    // the suggestion list goes when the terminal loses the keyboard (not to the list's own device type choice)
    term.textarea?.addEventListener('blur', () => setTimeout(() => { if (!(document.activeElement as HTMLElement | null)?.closest?.('.tsug')) this.sugClose(); }, 0));
    term.onRender(() => this.scheduleHighlight());
    this.compileKeywords();

    this.ro = new ResizeObserver(() => this.scheduleFit());
    this.ro.observe(this.host().nativeElement);
    this.doFit(true);
    this.tabs.patch(id, { cols: term.cols, rows: term.rows });
    this.tabs.start(id);
    if (this.visible()) term.focus();
  }

  private keywords: { re: RegExp; color: string; fg: string }[] = [];
  /** Highlighted rows: one marker per row, its text when highlighted, its decorations. */
  private hl: { marker: IMarker; text: string; decos: IDecoration[] }[] = [];
  private hlFrame = 0;

  /** Builds the regexes for the session's keyword set (or the default set). */
  private compileKeywords() {
    const s = this.ui.settings();
    const want = this.tab().session.keywordSet || s?.defaultKeywordSet || '';
    const set = want === 'None' ? undefined : (s?.keywordSets ?? []).find(k => k.name === want);
    this.keywords = [];
    const textStyle = s?.highlightStyle !== 'background';
    const bg = String(this.term?.options.theme?.background ?? '#1b1c1f');
    const lightTerm = /^#[0-9a-f]{6}$/i.test(bg) && contrastText(bg) === '#000000';
    for (const k of set?.keywords ?? []) {
      if (!k.text) continue;
      try {
        const src = k.regex ? k.text : k.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const color = /^#[0-9a-f]{6}$/i.test(k.color) ? k.color : '#6b5310';
        this.keywords.push(textStyle
          ? { re: new RegExp(src, k.caseSensitive ? 'g' : 'gi'), color: '', fg: textTone(color, lightTerm) }
          : { re: new RegExp(src, k.caseSensitive ? 'g' : 'gi'), color, fg: contrastText(color) });
      } catch { /* invalid regex: skip */ }
    }
    this.clearHighlights();
    this.scheduleHighlight();
  }

  private scheduleHighlight() {
    if (!this.hlFrame) this.hlFrame = requestAnimationFrame(() => { this.hlFrame = 0; this.highlight(); });
  }

  private clearHighlights() {
    for (const e of this.hl) { e.decos.forEach(d => d.dispose()); e.marker.dispose(); }
    this.hl = [];
  }

  /** Highlights keywords in the completed rows in view (and a few around
   *  them). Only those rows carry decorations: every decoration is redrawn on
   *  each frame, so highlighting the whole scrollback made typing slower the
   *  longer a session ran. Rows whose text did not change keep theirs. */
  private highlight() {
    const term = this.term;
    if (!term) return;
    const buf = term.buffer.active;
    if (!this.keywords.length || buf.type === 'alternate') { this.clearHighlights(); return; } // full-screen apps (vi, less)
    const cursorAbs = buf.baseY + buf.cursorY;
    const from = Math.max(0, buf.viewportY - 10), to = Math.min(cursorAbs, buf.viewportY + term.rows + 10); // the cursor row is still being typed
    const kept = new Map<number, (typeof this.hl)[number]>();
    for (const e of this.hl) {
      const y = e.marker.line;
      if (e.marker.isDisposed || y < from || y >= to || kept.has(y)) { e.decos.forEach(d => d.dispose()); e.marker.dispose(); continue; }
      kept.set(y, e);
    }
    for (let y = from; y < to; y++) {
      const text = buf.getLine(y)?.translateToString(true) ?? '';
      const old = kept.get(y);
      if (old && old.text === text) continue;
      if (old) { old.decos.forEach(d => d.dispose()); old.marker.dispose(); kept.delete(y); }
      if (!text) continue;
      const hits: { x: number; w: number; color: string; fg: string }[] = [];
      for (const k of this.keywords) {
        k.re.lastIndex = 0;
        let m: RegExpExecArray | null;
        let guard = 0;
        while ((m = k.re.exec(text)) && guard++ < 50) {
          if (!m[0].length) { k.re.lastIndex++; continue; }
          hits.push({ x: m.index, w: m[0].length, color: k.color, fg: k.fg });
        }
      }
      if (!hits.length) continue;
      const marker = term.registerMarker(y - cursorAbs);
      if (!marker) continue;
      const decos: IDecoration[] = [];
      for (const h of hits) {
        const d = term.registerDecoration(h.color
          ? { marker, x: h.x, width: h.w, backgroundColor: h.color, foregroundColor: h.fg, layer: 'top' }
          : { marker, x: h.x, width: h.w, foregroundColor: h.fg });
        if (d) decos.push(d);
      }
      kept.set(y, { marker, text, decos });
    }
    this.hl = [...kept.values()];
  }

  private scheduleFit(force = false) {
    clearTimeout(this.fitTimer);
    this.fitForce ||= force;
    // a box that is still changing (a panel sliding away, the window being dragged) is fitted once it rests: the
    // device gets one new size instead of several, each of which makes its shell or full-screen program redraw
    this.fitTimer = setTimeout(() => { const f = this.fitForce; this.fitForce = false; this.doFit(f); }, this.fitForce ? 30 : 90);
  }
  private fitForce = false;
  private styledWith?: object;
  private styleKey = '';
  /** The terminal box when it was last fitted, and the sizes of the last fits (to see a flip-flop). */
  private lastBox = { w: 0, h: 0 };
  private fits: { size: string; cols: number; rows: number; at: number }[] = [];

  /** The box when the terminal last got smaller: it grows back only when the box gained a whole cell since. */
  private shrunk = { w: 0, h: 0 };
  /** A size it settled on after flipping between two: kept while the fits keep proposing those two. */
  private pinned?: { a: string; b: string; cols: number; rows: number; until: number };

  /** Fits the terminal to its box. force: the font or the look changed (the box may be the same).
   * A box on the edge of a column (the Files panel's split view on macOS: 201 / 202 columns) made the terminal
   * and the layout push each other back and forth, and the shell redrew on every resize. So: only a real change of
   * the box fits again; after shrinking it grows back only when the box gained a whole cell (hysteresis); and a
   * size that goes A → B → A within 10 s settles on the smaller of the two. */
  private doFit(force = false) {
    const el = this.host()?.nativeElement, t = this.term;
    if (!this.fit || !t || !el || el.offsetWidth === 0 || el.offsetHeight === 0) return;
    const w = el.clientWidth, h = el.clientHeight;
    if (!force && w === this.lastBox.w && h === this.lastBox.h) return; // the same box: nothing to do
    this.lastBox = { w, h };
    let p: { cols: number; rows: number } | undefined;
    try { p = this.fit.proposeDimensions(); } catch { return; /* not yet rendered */ }
    if (!p || !p.cols || !p.rows) return;
    let { cols, rows } = p;
    if (!force) {
      const cw = w / Math.max(1, t.cols), ch = h / Math.max(1, t.rows);
      if (cols > t.cols && this.shrunk.w && w < this.shrunk.w + cw) cols = t.cols;
      if (rows > t.rows && this.shrunk.h && h < this.shrunk.h + ch) rows = t.rows;
    }
    const now = Date.now(), size = cols + 'x' + rows;
    if (this.pinned && now < this.pinned.until && (size === this.pinned.a || size === this.pinned.b)) { cols = this.pinned.cols; rows = this.pinned.rows; }
    else {
      this.pinned = undefined;
      this.fits = [...this.fits.filter(f => now - f.at < 10000), { size, cols, rows, at: now }].slice(-6);
      const [x, y, z] = this.fits.slice(-3);
      // A → B → A by one cell: the terminal and the layout push each other. A bigger change back and forth is the
      // person (the Session Manager hidden and shown again, its auto-hide): followed, or the terminal stayed at the
      // smaller size with an empty strip beside it until the next change of the window.
      if (z && x.size === z.size && y.size !== x.size && Math.abs(x.cols - y.cols) <= 1 && Math.abs(x.rows - y.rows) <= 1) {
        this.pinned = { a: x.size, b: y.size, cols: Math.min(x.cols, y.cols), rows: Math.min(x.rows, y.rows), until: now + 10000 };
        cols = this.pinned.cols; rows = this.pinned.rows;
      }
    }
    if (cols === t.cols && rows === t.rows) return;
    if (cols < t.cols) this.shrunk.w = w;
    if (rows < t.rows) this.shrunk.h = h;
    t.resize(cols, rows);
  }

  onContextMenu(ev: MouseEvent) {
    const id = this.tab().id;
    // while recording a test, a right-click on selected output offers Expect this (Paste stays in the menu)
    const recSel = this.rec.recording() && !!this.term?.getSelection().trim();
    if (this.ui.settings()?.rightClickPaste && !ev.shiftKey && !recSel) {
      ev.preventDefault();
      void this.tabs.paste(id);
      return;
    }
    const t = this.term;
    const sel = t?.getSelection().trim() ?? '';
    const row = t?.getSelectionPosition()?.start.y;
    const ex = (kind: ExpectKind) => this.rec.expectSelection(id, sel, kind, row);
    const field = this.rec.recording() && sel ? this.rec.fieldOf(id, sel, row) : null;
    const expect = this.rec.recording() && sel && this.tab().kind === 'terminal' ? [
      { label: tr('Expect this: contains "{0}"', sel.length > 30 ? sel.slice(0, 30) + '…' : sel), action: () => ex('contains') },
      ...(field ? [{ label: tr('Expect this: field = "{0}"', sel.length > 24 ? sel.slice(0, 24) + '…' : sel), action: () => ex('field') }] : []),
      { label: 'Expect this: matches a pattern', action: () => ex('matches') },
      { label: 'Expect this: does not contain', action: () => ex('notContains') },
      { label: 'Save as Test Variable...', action: () => ex('save') },
      { separator: true },
    ] : [];
    this.ui.showMenu(ev, [
      ...expect,
      { label: 'Copy', action: () => void this.tabs.copy(), disabled: !t?.hasSelection() },
      { label: 'Paste', action: () => void this.tabs.paste(id) },
      { label: 'Select All', action: () => t?.selectAll() },
      { label: 'Copy as HTML (with colors)', action: () => void this.copyHtml(), disabled: !t?.hasSelection() },
      ...(this.tab().session.path && this.tab().kind === 'terminal' ? [{ label: 'Save Selection as Device Fact...', action: () => this.teachFact(), disabled: !t?.hasSelection() }] : []),
      { separator: true },
      { label: 'Explain with AI...', action: () => this.ai('explain', t?.getSelection() ?? '') },
      { label: 'Ask AI for a Command...', action: () => this.ai('suggest', '') },
      { separator: true },
      { label: 'Copy Scrollback', action: () => void this.tabs.copyScrollback(id) },
      { label: 'Copy Scrollback as HTML Report', action: () => void this.tabs.copyScrollback(id, 'html') },
      { label: 'Save Scrollback As HTML...', action: () => void this.tabs.saveScrollback(id, 'html') },
      { separator: true },
      { label: (this.tabs.get(id)?.timestamps ? '✓ ' : '') + 'Timestamps', action: () => this.setTimestamps(!this.tabs.get(id)?.timestamps) },
      { label: (this.tabs.get(id)?.autoScroll !== false ? '✓ ' : '') + 'Auto Scroll', action: () => this.setAutoScroll(this.tabs.get(id)?.autoScroll === false) },
      { separator: true },
      { label: 'Clear Screen', action: () => this.clearAll() },
      { label: 'Clear Scrollback', action: () => t?.clear() },
      { label: 'Reset Terminal', action: () => t?.reset() },
    ]);
  }

  /** The AI assistant for this tab: explain the selection or suggest a command for its device type. */
  ai(kind: 'explain' | 'suggest', text: string) {
    const s = this.tab().session;
    this.ui.aiReq.set({ kind, text, tabId: this.tab().id, deviceType: s.deviceType ?? '', protocol: s.protocol });
  }

  private serialize?: SerializeAddon;

  /** Copies the selection with colors as HTML (falls back to saving an .html file). */
  async copyHtml() {
    const html = this.serialize?.serializeAsHTML({ onlySelection: true, includeGlobalBackground: true });
    if (!html) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([this.term?.getSelection() ?? ''], { type: 'text/plain' }),
      })]);
      this.ui.toast('Copied with colors');
    } catch {
      const p = await this.backend.chooseSaveFile('Save Selection as HTML', (this.tab().title || 'output') + '.html').catch(() => '');
      if (p) { await this.backend.saveTextFile(p, html); this.ui.toast('Saved ' + p, 'success'); }
    }
  }

  ngOnDestroy() {
    cancelAnimationFrame(this.hlFrame); cancelAnimationFrame(this.caretRaf);
    clearTimeout(this.fitTimer);
    this.unsub.forEach(u => u());
    this.ro?.disconnect();
    this.tabs.handles.delete(this.tab().id);
    this.term?.dispose();
  }
}
