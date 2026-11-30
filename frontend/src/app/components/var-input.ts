import { ChangeDetectorRef, Component, ElementRef, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { Backend } from '../core/backend';
import { MenuItem, Ui } from '../core/ui.service';
import { tr } from '../core/i18n';
import { FormsModule } from '@angular/forms';
import { VarHover } from '../core/var-hover.service';

/** A one-line box whose {{variables}} are coloured: green when they have a value, red when not. */
@Component({
  selector: 'app-var-input',
  imports: [FormsModule],
  template: `
    <div class="vi" (mouseleave)="leave()">
      <div class="hl" #hl aria-hidden="true">@for (p of parts(); track $index) { @if (p.pv) { <span [class]="p.ok ? 'pv ok' : 'pv no'">{{ p.t }}</span> } @else if (p.v) { <span [class]="p.ok ? 'ok' : 'no'">{{ p.t }}</span> } @else { <span>{{ p.t }}</span> } }&nbsp;</div>
      <input #box [value]="text()" (mousemove)="hover($event)" (input)="changed($any($event.target).value)" (scroll)="sync()" (keyup)="sync()" (click)="sync()" (keydown.enter)="enter.emit()" (contextmenu)="menu($event)"
        [placeholder]="placeholder()" spellcheck="false" autocomplete="off" translate="no" [attr.aria-label]="label() || placeholder()" [title]="pop() ? '' : tip()" />
      @if (pop(); as p) {
        <div class="vpop" [style.left.px]="p.x" (mouseenter)="stay()" (mouseleave)="leave()" (mousedown)="$event.stopPropagation()">
          @if (p.path) {
            <input class="vval" [(ngModel)]="p.edit" (keydown.enter)="savePath(p)" (keydown.escape)="pop.set(null)" placeholder="Enter value (empty: sent as it is)" />
            <div class="vrow"><span class="vsc s-path">:</span><span class="vsn">Path variable · also under Params</span><span class="sp"></span>
              @if (p.edit !== p.orig) { <a (click)="savePath(p)">Save</a> } @else { <span class="vk">:{{ p.name }}</span> }</div>
          } @else if (p.dyn) { <div class="vdyn">A dynamic variable: a new value each time the request is sent.</div> }
          @else {
            <input class="vval" [type]="p.secret ? 'password' : 'text'" [(ngModel)]="p.edit" (keydown.enter)="saveVar(p)" (keydown.escape)="pop.set(null)" [placeholder]="p.secret ? 'secret value saved - type to replace it' : p.has ? '' : 'no value yet - type one'" spellcheck="false" autocomplete="off" />
            <div class="vrow"><span class="vsc" [class]="'vsc s-' + p.src">{{ p.src[0].toUpperCase() }}</span><span class="vsn">{{ p.has ? p.srcName : 'not set - will go to ' + vh.target() }}</span><span class="sp"></span>
              @if (p.edit !== p.orig) { <a (click)="saveVar(p)">Save</a> } @else { <span class="vk">{{ '{{' + p.name + '}}' }}</span> }</div>
          }
        </div>
      }
    </div>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .vi { position: relative; height: 100%; }
    .hl, input { font: 12.5px var(--mono); padding: 0 9px; box-sizing: border-box; height: 100%; letter-spacing: 0; }
    .hl { position: absolute; inset: 0; white-space: pre; overflow: hidden; pointer-events: none; display: flex; align-items: center; border: 1px solid transparent; color: var(--text); }
    input { position: relative; width: 100%; color: transparent; caret-color: var(--text); background: transparent; }
    .vi { background: var(--input-bg); border-radius: 5px; }
    input::placeholder { color: var(--faint); }
    input::selection { background: color-mix(in srgb, var(--accent) 35%, transparent); color: transparent; }
    .ok { color: var(--ok); background: color-mix(in srgb, var(--ok) 13%, transparent); border-radius: 3px; }
    .vpop { position: absolute; top: calc(100% + 4px); z-index: 30; width: 340px; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 10px 28px rgba(0,0,0,.35); padding: 8px; font-size: 12px; }
    .vval { width: 100%; box-sizing: border-box; height: auto; padding: 6px 8px; color: var(--text); caret-color: var(--text); background: var(--input-bg); border: 1px solid var(--line); border-radius: 5px; font: 12px var(--mono); }
    .vrow { display: flex; align-items: center; gap: 6px; margin-top: 7px; color: var(--muted); } .vrow .sp { flex: 1; } .vrow a { color: var(--accent); cursor: pointer; font-weight: 600; }
    .vsc { width: 16px; height: 16px; border-radius: 4px; display: inline-flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 700; color: #fff; background: #6e7681; }
    .s-environment { background: #2f81f7; } .s-collection { background: #bf8700; } .s-globals { background: #8957e5; } .s-session { background: #1a7f37; } .s-local { background: #cf222e; } .s-path { background: #6e7681; }
    .pv.ok { color: var(--accent); background: color-mix(in srgb, var(--accent) 13%, transparent); }
    .vk { font: 11px var(--mono); } .vdyn { color: var(--muted); }
    .no { color: var(--danger); background: color-mix(in srgb, var(--danger) 14%, transparent); border-radius: 3px; }
  `],
})
export class VarInput {
  readonly value = input('');
  /** What is in the box: follows `value`, and is set at once when you type, so the coloured text under the box is drawn in the same moment (no wait for the page to catch up). */
  protected readonly text = linkedSignal(() => this.value());
  private readonly cdr = inject(ChangeDetectorRef);
  readonly placeholder = input('');
  readonly label = input('');
  /** Names that have a value. */
  readonly known = input<Set<string>>(new Set());
  readonly valueChange = output<string>();
  readonly enter = output<void>();
  /** The URL's :name path variables with their values (only the URL box sets it): shown coloured, with a box to set the value. */
  readonly pathVars = input<{ key: string; value: string }[] | null>(null);
  readonly pathVar = output<{ key: string; value: string }>();
  private readonly ui = inject(Ui);
  private readonly backend = inject(Backend);
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');
  private readonly hl = viewChild<ElementRef<HTMLElement>>('hl');
  parts() {
    const s = this.text() ?? '', out: { t: string; v: boolean; ok: boolean; pv?: boolean }[] = [], re = /\{\{\s*([^{}]+?)\s*\}\}/g;
    const pvs = this.pathVars(), pv = new Map((pvs ?? []).map(p => [p.key, p.value]));
    // where the path is: after scheme://host, before ? or #
    const sch = s.indexOf('://'), pathAt = sch >= 0 ? (s.indexOf('/', sch + 3) < 0 ? s.length : s.indexOf('/', sch + 3)) : 0;
    const qa = s.search(/[?#]/), pathEnd = qa < 0 ? s.length : qa;
    const plain = (t: string, at: number) => {
      if (!pvs) { out.push({ t, v: false, ok: false }); return; }
      const r = /\/(:[^/?#{}\s]+)/g; let j = 0, m: RegExpExecArray | null;
      while ((m = r.exec(t))) {
        const st = at + m.index + 1;
        if (st < pathAt || st >= pathEnd) continue;
        const k = m[1].slice(1);
        if (m.index + 1 > j) out.push({ t: t.slice(j, m.index + 1), v: false, ok: false });
        out.push({ t: m[1], v: true, pv: true, ok: !!pv.get(k) });
        j = m.index + 1 + m[1].length;
      }
      if (j < t.length) out.push({ t: t.slice(j), v: false, ok: false });
    };
    let i = 0, m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      if (m.index > i) plain(s.slice(i, m.index), i);
      out.push({ t: m[0], v: true, ok: m[1].startsWith('$') || this.known().has(m[1]) });
      i = m.index + m[0].length;
    }
    if (i < s.length) plain(s.slice(i), i);
    return out;
  }
  /** Right-click: Set as Variable (the selection becomes {{name}} with that value), Cut, Copy, Paste, Encode/Decode URI Component. */
  menu(e: MouseEvent) {
    const b = this.box()?.nativeElement; if (!b) return;
    e.preventDefault();
    const a = b.selectionStart ?? 0, z = b.selectionEnd ?? 0, sel = b.value.slice(a, z);
    const put = (t: string) => { b.focus(); b.setSelectionRange(a, z); b.setRangeText(t, a, z, 'select'); this.changed(b.value); };
    const uri = (enc: boolean) => { try { put(enc ? encodeURIComponent(sel) : decodeURIComponent(sel)); } catch { this.ui.toast(tr('Not URI-encoded text'), 'error'); } };
    this.ui.showMenu(e, [
      { label: 'Set as Variable…', disabled: !sel.trim() || !this.vh.setter, action: () => void this.setAsVar(sel, put) },
      { separator: true },
      { label: 'Cut', disabled: !sel, action: () => { void this.backend.clipboardSet(sel); put(''); } },
      { label: 'Copy', icon: 'copy', disabled: !sel, action: () => void this.backend.clipboardSet(sel) },
      { label: 'Paste', action: () => void this.backend.clipboardGet().then(x => { if (x) put(x); }).catch(() => {}) },
      { separator: true },
      { label: 'EncodeURIComponent', disabled: !sel, action: () => uri(true) },
      { label: 'DecodeURIComponent', disabled: !sel, action: () => uri(false) },
      { separator: true },
      { label: 'Select All', action: () => { b.focus(); b.select(); } },
    ] as MenuItem[]);
  }
  private async setAsVar(sel: string, put: (t: string) => void) {
    const name = (await this.ui.input(tr('Set as Variable'), tr('A name for "{0}": it becomes {{name}} here (kept where that variable already is, else in {1})', sel.length > 60 ? sel.slice(0, 60) + '…' : sel, this.vh.target()), ''))?.trim().replace(/^\{\{|\}\}$/g, '');
    if (!name || !this.vh.setter) return;
    await this.vh.setter(name, sel);
    put('{{' + name + '}}');
  }
  savePath(p: { name: string; edit: string }) { this.pathVar.emit({ key: p.name, value: p.edit }); this.pop.set(null); }
  protected vh = inject(VarHover);
  protected pop = signal<{ name: string; x: number; edit: string; orig: string; has: boolean; secret: boolean; src: string; srcName: string; dyn: boolean; path?: boolean } | null>(null);
  private popT?: ReturnType<typeof setTimeout>;
  /** The pointer over a {{variable}}: its box with the value to see and change (as Postman's). */
  hover(ev: MouseEvent) {
    const h = this.hl()?.nativeElement, vi = h?.parentElement; if (!h || !vi) return;
    const spans = Array.from(h.querySelectorAll('span.ok, span.no')) as HTMLElement[];
    const at = spans.find(sp => { const r = sp.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top - 2 && ev.clientY <= r.bottom + 2; });
    if (!at) return;
    if (at.classList.contains('pv')) {
      const k = (at.textContent ?? '').slice(1), cur = this.pathVars()?.find(x => x.key === k)?.value ?? '';
      if (this.pop()?.name === k && this.pop()?.path) { this.stay(); return; }
      this.stay();
      this.pop.set({ name: k, x: Math.max(0, Math.min(at.getBoundingClientRect().left - vi.getBoundingClientRect().left, vi.clientWidth - 340)), edit: cur, orig: cur, has: !!cur, secret: false, src: 'path', srcName: 'Path variable', dyn: false, path: true });
      return;
    }
    const name = (at.textContent ?? '').replace(/^\{\{\s*|\s*\}\}$/g, '');
    if (this.pop()?.name === name && !this.pop()?.path) { this.stay(); return; }
    const v = this.vh.vars().find(x => x.name === name), x = Math.max(0, Math.min(at.getBoundingClientRect().left - vi.getBoundingClientRect().left, vi.clientWidth - 340));
    const src = v?.source || (name.startsWith('$') ? 'dynamic' : 'none');
    const srcName = ({ environment: 'Environment', collection: 'Collection', globals: 'Globals', session: 'API session', local: 'Set by a script in this tab' } as Record<string, string>)[src] ?? src;
    this.stay();
    this.pop.set({ name, x, edit: v?.secret ? '' : v?.value ?? '', orig: v?.secret ? '' : v?.value ?? '', has: !!v && (v.value !== '' || !!v.secret), secret: !!v?.secret, src, srcName, dyn: name.startsWith('$') });
  }
  stay() { clearTimeout(this.popT); }
  leave() { clearTimeout(this.popT); this.popT = setTimeout(() => { if (!this.saving) this.pop.set(null); }, 350); }
  private saving = false;
  async saveVar(p: { name: string; edit: string }) {
    if (!this.vh.setter) return;
    this.saving = true;
    try { await this.vh.setter(p.name, p.edit); this.pop.set(null); } finally { this.saving = false; }
  }
  tip() { const bad = this.parts().filter(p => p.v && !p.ok).map(p => p.t); return bad.length ? 'No value for ' + bad.join(', ') : ''; }
  changed(v: string) { this.text.set(v); this.cdr.detectChanges(); this.sync(); this.valueChange.emit(v); queueMicrotask(() => this.sync()); }
  sync() { const b = this.box()?.nativeElement, h = this.hl()?.nativeElement; if (b && h) h.scrollLeft = b.scrollLeft; }
}
