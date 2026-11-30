import { menuBar, menuDanger, menuIcon } from '../core/menu';
import { ChangeDetectorRef, Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Autofocus } from '../core/autofocus';
import { Backend } from '../core/backend';
import { AppInfo } from '../core/models';
import { Ui } from '../core/ui.service';
import { Icon } from '../components/icon';
import { ENV_COLORS, envFg, envList } from '../core/env';

/** Confirm / input dialogs, context menu and toasts. */
/** A row of a drop-down's list: a choice (idx = its option's index) or a group's heading (idx -1). */
interface SelRow { label: string; idx: number; disabled: boolean; on: boolean; }

@Component({
  selector: 'app-overlays',
  imports: [FormsModule, Autofocus, Icon],
  template: `
    @if (ui.confirmReq(); as c) {
      <div class="modal-backdrop">
        <form class="modal small" (ngSubmit)="closeConfirm(true)">
          <div class="modal-head"><span class="mh-ic" [class.dz]="c.danger"><app-icon [name]="c.danger ? 'alert' : 'check'" [size]="17" /></span><span class="mh-t">{{ c.title }}</span></div>
          <div class="modal-body"><p class="pre">{{ c.message }}</p></div>
          <div class="modal-foot"><span class="spacer"></span>
            <button type="button" (click)="closeConfirm(false)">Cancel</button>
            <button type="submit" class="primary" [class.danger]="c.danger" appAutofocus>{{ c.ok }}</button>
          </div>
        </form>
      </div>
    }
    @if (ui.choiceReq(); as c) {
      <div class="modal-backdrop">
        <div class="modal choice" role="dialog" aria-modal="true">
          <div class="modal-head"><span class="mh-ic" [class.dz]="c.danger"><app-icon [name]="c.danger ? 'alert' : 'connect'" [size]="17" /></span><span class="mh-t">{{ c.title }}</span></div>
          <div class="modal-body"><p class="pre">{{ c.message }}</p>
            @if (c.items.length) { <ul class="cl">@for (i of c.items; track i) { <li>{{ i }}</li> }</ul> }</div>
          <div class="modal-foot choice-foot">
            @for (o of c.options; track o.value) {
              <button type="button" [class.primary]="o.primary" [class.danger]="o.danger" (click)="closeChoice(o.value)">{{ o.label }}</button>
            }
            <button type="button" class="ghost" (click)="closeChoice(null)">Cancel</button>
          </div>
        </div>
      </div>
    }
    @if (ui.envPickReq(); as e) {
      <div class="modal-backdrop">
        <div class="modal small envpick" role="dialog" aria-modal="true">
          <div class="modal-head"><span class="mh-ic"><app-icon name="layers" [size]="17" /></span><span class="mh-t">{{ e.title }}<span class="mh-s">{{ e.target }}</span></span></div>
          <div class="modal-body">
            <div class="ep-list" role="listbox">
              @for (v of envs(); track v.id) {
                <button type="button" class="ep" role="option" [class.on]="e.current === v.id" [attr.aria-selected]="e.current === v.id" (click)="closeEnv(v.id)">
                  <span class="ep-tag" [style.background]="v.color" [style.color]="fg(v.color)">{{ v.short }}</span><span class="ep-n">{{ v.label }}</span>
                  @if (v.protect) { <span class="ep-p">asks before pastes</span> }
                  @if (e.current === v.id) { <app-icon name="check" [size]="14" /> }
                </button>
              }
              <button type="button" class="ep" [class.on]="!e.current" (click)="closeEnv('')">
                <span class="ep-tag none">-</span><span class="ep-n">None{{ e.inherited ? ' - follow the parent folder (' + envLabel(e.inherited) + ')' : '' }}</span>
                @if (!e.current) { <app-icon name="check" [size]="14" /> }
              </button>
            </div>
            @if (!newEnv()) {
              <button type="button" class="link ep-new" (click)="newEnv.set(true)"><app-icon name="plus" [size]="13" /> New environment…</button>
            } @else {
              <div class="ep-form">
                <div class="row"><input [(ngModel)]="neLabel" name="nel" placeholder="Name, e.g. Pre-production" appAutofocus />
                  <input class="mono ep-short" [ngModel]="neShort" (ngModelChange)="neShort = $event.toUpperCase().slice(0, 6)" name="nes" placeholder="TAG" maxlength="6" /></div>
                <div class="ep-sw">@for (c of colors; track c.c) { <button type="button" class="dotc" [class.on]="neColor === c.c" [style.background]="c.c" [title]="c.n" (click)="neColor = c.c"></button> }</div>
                <label class="inline-check"><input type="checkbox" [(ngModel)]="neProtect" name="nep" /> Like production (asks before pastes, tag on the tab)</label>
                <div class="row"><span class="spacer"></span><button type="button" (click)="newEnv.set(false)">Back</button>
                  <button type="button" class="primary" [disabled]="!neLabel.trim()" (click)="createEnv()">Create and Use</button></div>
              </div>
            }
            <div class="hint">{{ envHint(e.folder) }} Rename or recolour environments in Settings → Environments.</div>
          </div>
          <div class="modal-foot"><span class="spacer"></span><button type="button" (click)="closeEnv(null)">Cancel</button></div>
        </div>
      </div>
    }
    @if (ui.inputReq(); as r) {
      <div class="modal-backdrop">
        <form class="modal small" (ngSubmit)="closeInput(true)">
          <div class="modal-head"><span class="mh-ic"><app-icon [name]="inputIcon(r.title, r.secret)" [size]="17" /></span><span class="mh-t">{{ r.title }}</span></div>
          <div class="modal-body"><label class="field">{{ r.label }}
            <input name="v" [(ngModel)]="r.value" [type]="r.secret ? 'password' : 'text'" [attr.autocomplete]="r.secret ? 'off' : null" appAutofocus /></label></div>
          <div class="modal-foot"><span class="spacer"></span>
            <button type="button" (click)="closeInput(false)">Cancel</button>
            <button type="submit" class="primary">{{ okFor(r.title) }}</button>
          </div>
        </form>
      </div>
    }
    @if (ui.menu(); as m) {
      <div class="menu-catcher" (click)="ui.menu.set(null)" (contextmenu)="ui.menu.set(null); $event.preventDefault()"></div>
      <div class="ctx-menu" [class.noicons]="!anyIcon(m.items)" [style.left.px]="m.x" [style.top.px]="m.y">
        @for (it of m.items; track $index) {
          @if (it.separator) { <div class="sep"></div> }
          @else { <div class="item" [class.disabled]="it.disabled" [class.danger]="danger(it)" [class.live]="it.live" (click)="run(it)"><span class="mi">@if (icon(it); as ic) { <app-icon [name]="ic" [size]="15" /> }</span><span class="ml">{{ it.label }}</span>@if (it.hint) {<span class="hint-key">{{ it.hint }}</span>}</div> }
        }
      </div>
    }
    @if (selMenu(); as sm) {
      <div class="sel-catcher" (mousedown)="closeSel()" (contextmenu)="closeSel(); $event.preventDefault()"></div>
      <div class="sel-menu" role="listbox" [style.left.px]="sm.x" [style.top.px]="sm.y" [style.min-width.px]="sm.w" (mousedown)="$event.preventDefault()">
        @for (r of sm.rows; track $index) {
          @if (r.idx < 0) { <div class="grp">{{ r.label }}</div> }
          @else { <div class="opt" role="option" [class.on]="r.idx === sm.hi" [class.dis]="r.disabled" [attr.aria-selected]="r.on" (mouseenter)="!r.disabled && hiSel(r.idx)" (click)="pickSel(r.idx)"><span class="lb">{{ r.label }}</span><span class="ck">@if (r.on) { <app-icon name="check" [size]="12" /> }</span></div> }
        }
      </div>
    }
    <div class="toasts">
      @for (t of ui.toasts(); track t.id) {
        <div class="toast" [class]="t.level">
          @if (t.actions?.length) { <button type="button" class="tx" title="Close" (click)="ui.dismissToast(t.id)">✕</button> }
          {{ t.message }}
          @if (t.actions?.length) {
            <div class="tacts">@for (a of t.actions; track a.label) { <button type="button" (click)="ui.dismissToast(t.id); a.run()">{{ a.label }}</button> }</div>
          }
        </div>
      }
    </div>
  `,
  styles: [`.field { display: flex; flex-direction: column; gap: 6px; white-space: pre-wrap; overflow-wrap: anywhere; } .pre { white-space: pre-wrap; margin: 0; }
    .modal.choice { width: min(520px, calc(100vw - 32px)); max-width: none; }
    .choice-foot { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
    .choice-foot .spacer { display: none; }
    .choice-foot button { width: 100%; height: auto; min-height: 34px; padding: 8px 14px; white-space: normal; line-height: 1.3; text-align: center; margin: 0; }
    .choice-foot button.danger { background: var(--danger); border-color: var(--danger); color: #fff; }
    .choice-foot button.ghost { background: transparent; border-color: transparent; color: var(--muted); }
    .choice-foot button.ghost:hover { color: var(--text); background: var(--hover); }
    .envpick .ep-list { display: flex; flex-direction: column; gap: 4px; }
    .envpick .ep { height: auto; display: flex; align-items: center; gap: 10px; width: 100%; padding: 7px 10px; text-align: left; border-radius: 8px;
      border: 1px solid transparent; background: transparent; color: var(--text); cursor: pointer;
      &:hover { background: var(--hover); } &.on { border-color: var(--accent); background: var(--accent-soft); }
      app-icon { margin-left: auto; color: var(--accent); } }
    .envpick .ep-tag { min-width: 50px; text-align: center; font-size: 10px; font-weight: 700; letter-spacing: .03em; padding: 2px 6px; border-radius: 4px;
      &.none { background: var(--surface-2); color: var(--muted); } }
    .envpick .ep-n { font-weight: 500; } .envpick .ep-p { font-size: 11px; color: var(--muted); }
    .envpick .ep-new { margin: 10px 0 4px; display: inline-flex; align-items: center; gap: 5px; height: auto; border: 0; background: none; color: var(--accent); padding: 0; cursor: pointer; }
    .envpick .ep-form { display: flex; flex-direction: column; gap: 10px; margin: 12px 0 4px; padding: 12px; border: 1px solid var(--line); border-radius: 10px;
      .row { display: flex; gap: 8px; align-items: center; } .row input { flex: 1; min-width: 0; } .row .ep-short { flex: 0 0 90px; } }
    .envpick .ep-sw { display: flex; gap: 6px; flex-wrap: wrap; }
    .envpick .dotc { width: 22px; height: 22px; padding: 0; border-radius: 50%; border: 2px solid transparent; box-shadow: 0 0 0 1px var(--line); cursor: pointer; &.on { border-color: var(--text); } }
    .envpick .hint { margin-top: 12px; }
    .cl { margin: 10px 0 0; padding: 6px 8px 6px 24px; max-height: 220px; overflow: auto; font-family: var(--mono); font-size: calc(12px * var(--ui-scale, 1)); background: var(--input-bg); border-radius: 6px; user-select: text; }
    .cl li { padding: 1px 0; }
    .mh-ic.dz { background: rgba(229, 72, 77, .14) !important; color: var(--danger) !important; }
    :host-context(.modern) .field { font-size: calc(12px * var(--ui-scale, 1)); font-weight: 500; color: var(--muted); input { font-size: calc(13px * var(--ui-scale, 1)); color: var(--text); min-height: 32px; } }`],
})
export class Overlays {
  protected ui = inject(Ui);
  constructor() {
    // a menu that would run past the bottom or right edge of the window moves up / left (its real size, once drawn)
    effect(() => { if (this.ui.menu()) requestAnimationFrame(() => this.fitMenu()); });
    // a right-click menu is drawn the moment it opens, by this part of the page alone: it does not wait for
    // (or fail with) the rest of the window
    const cdr = this.cdr;
    this.ui.drawMenuNow = () => { cdr.detectChanges(); this.fitMenu(); };
    // every drop-down opens Termwright's own list instead of the system's (same look in every theme and on every OS)
    document.addEventListener('mousedown', e => this.selDown(e), true);
    document.addEventListener('keydown', e => this.selKey(e), true);
    document.addEventListener('scroll', e => { if (this.selMenu() && !(e.target instanceof Element && e.target.closest('.sel-menu'))) this.closeSel(); }, true);
    window.addEventListener('resize', () => this.closeSel());
    window.addEventListener('blur', () => this.closeSel());
  }
  private readonly cdr = inject(ChangeDetectorRef);

  // ---- drop-downs: Termwright's list ----
  protected readonly selMenu = signal<{ x: number; y: number; w: number; rows: SelRow[]; hi: number } | null>(null);
  private selEl: HTMLSelectElement | null = null;
  private selTarget(t: EventTarget | null): HTMLSelectElement | null {
    const el = t instanceof HTMLSelectElement ? t : t instanceof Element ? t.closest('select') : null;
    return el && !el.multiple && el.size <= 1 && !el.disabled && !el.classList.contains('native') ? el : null;
  }
  private selDown(e: MouseEvent) {
    if (e.button !== 0) return;
    const el = this.selTarget(e.target);
    if (!el) return;
    e.preventDefault();
    if (this.selEl === el && this.selMenu()) { this.closeSel(); return; }
    el.focus();
    this.openSel(el);
  }
  private openSel(el: HTMLSelectElement) {
    const rows: SelRow[] = [];
    const add = (o: HTMLOptionElement, off = false) => { if (!o.hidden) rows.push({ label: o.label || o.text, idx: o.index, disabled: off || o.disabled, on: o.selected }); };
    for (const c of Array.from(el.children)) {
      if (c instanceof HTMLOptGroupElement) { rows.push({ label: c.label, idx: -1, disabled: true, on: false }); for (const o of Array.from(c.children)) if (o instanceof HTMLOptionElement) add(o, c.disabled); }
      else if (c instanceof HTMLOptionElement) add(c);
    }
    if (!rows.some(r => r.idx >= 0)) return;
    this.closeSel();
    const r = el.getBoundingClientRect();
    this.selEl = el; el.classList.add('sel-open');
    this.selMenu.set({ x: r.left, y: r.bottom + 4, w: r.width, rows, hi: el.selectedIndex });
    this.cdr.detectChanges();
    const m = document.querySelector<HTMLElement>('app-overlays .sel-menu');
    if (!m) return;
    // as wide as the box and under it (above it when there is no room below); the choices start where the text in
    // the box starts (the list's own border and padding: 1 + 5 px)
    const cs = getComputedStyle(el);
    m.style.setProperty('--tx', Math.max(4, Math.round(parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth) - 6)) + 'px');
    const h = m.offsetHeight, w = m.offsetWidth, pad = 8;
    m.style.left = Math.round(Math.max(pad, Math.min(r.left, innerWidth - w - pad))) + 'px';
    if (r.bottom + 4 + h > innerHeight - pad) m.style.top = (r.top - h - 4 >= pad ? r.top - h - 4 : Math.max(pad, innerHeight - h - pad)) + 'px';
    m.querySelector('.opt.on')?.scrollIntoView({ block: 'nearest' });
  }
  protected closeSel() {
    if (!this.selMenu()) return;
    this.selEl?.classList.remove('sel-open'); this.selEl = null;
    this.selMenu.set(null);
  }
  protected hiSel(idx: number) { const m = this.selMenu(); if (m && m.hi !== idx) this.selMenu.set({ ...m, hi: idx }); }
  protected pickSel(idx: number) {
    const el = this.selEl;
    const o = el?.options[idx];
    if (!el || !o || o.disabled || (o.parentElement instanceof HTMLOptGroupElement && o.parentElement.disabled)) return;
    this.closeSel();
    if (el.selectedIndex !== idx) {
      el.selectedIndex = idx;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    el.focus();
  }
  private moveSel(d: number) {
    const m = this.selMenu();
    if (!m) return;
    const ok = m.rows.filter(r => r.idx >= 0 && !r.disabled).map(r => r.idx);
    if (!ok.length) return;
    let p = ok.indexOf(m.hi);
    p = p < 0 ? (d > 0 ? 0 : ok.length - 1) : Math.max(0, Math.min(ok.length - 1, p + d));
    this.selMenu.set({ ...m, hi: ok[p] });
    this.cdr.detectChanges();
    document.querySelector('app-overlays .sel-menu .opt.on')?.scrollIntoView({ block: 'nearest' });
  }
  private selKey(e: KeyboardEvent) {
    const m = this.selMenu();
    if (!m) {
      // a focused drop-down opens the list with Space, Enter or the arrow keys
      const el = this.selTarget(e.target);
      if (el && document.activeElement === el && !e.altKey && !e.metaKey && !e.ctrlKey && [' ', 'Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); this.openSel(el); }
      return;
    }
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    switch (e.key) {
      case 'Escape': stop(); this.closeSel(); this.selEl?.focus(); return;
      case 'Tab': this.closeSel(); return;
      case 'ArrowDown': stop(); this.moveSel(1); return;
      case 'ArrowUp': stop(); this.moveSel(-1); return;
      case 'Home': case 'PageUp': stop(); this.moveSel(-1e6); return;
      case 'End': case 'PageDown': stop(); this.moveSel(1e6); return;
      case 'Enter': case ' ': stop(); this.pickSel(m.hi); return;
    }
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // a letter jumps to the next choice that starts with it
      stop();
      const ok = m.rows.filter(r => r.idx >= 0 && !r.disabled), k = e.key.toLowerCase();
      const from = ok.findIndex(r => r.idx === m.hi);
      const hit = [...ok.slice(from + 1), ...ok.slice(0, from + 1)].find(r => r.label.trim().toLowerCase().startsWith(k));
      if (hit) { this.selMenu.set({ ...m, hi: hit.idx }); this.cdr.detectChanges(); document.querySelector('app-overlays .sel-menu .opt.on')?.scrollIntoView({ block: 'nearest' }); }
    }
  }
  /** The button names what it does: Create, Rename, Save… */
  okFor(title: string) {
    const t = title.toLowerCase();
    return /^(new|create)\b/.test(t) ? 'Create' : /^rename\b/.test(t) ? 'Rename' : /^add\b/.test(t) ? 'Add' : /^allow\b/.test(t) ? 'Allow' : /bookmark|save/.test(t) ? 'Save' : 'OK';
  }
  inputIcon(title: string, secret?: boolean) {
    const t = title.toLowerCase();
    return secret ? 'key' : /folder/.test(t) ? 'folder' : /bookmark/.test(t) ? 'star' : /rename|edit/.test(t) ? 'edit' : /new|add/.test(t) ? 'plus' : 'edit';
  }
  private fitMenu() {
    const el = document.querySelector<HTMLElement>('app-overlays .ctx-menu');
    if (!el) return;
    const r = el.getBoundingClientRect(), pad = 8;
    if (r.bottom > innerHeight - pad) el.style.top = Math.max(pad, innerHeight - r.height - pad) + 'px';
    if (r.right > innerWidth - pad) el.style.left = Math.max(pad, innerWidth - r.width - pad) + 'px';
  }

  closeConfirm(v: boolean) {
    const c = this.ui.confirmReq();
    this.ui.confirmReq.set(null);
    c?.resolve(v);
  }

  readonly envs = envList;
  readonly colors = ENV_COLORS;
  readonly fg = envFg;
  readonly newEnv = signal(false);
  neLabel = ''; neShort = ''; neColor: string = ENV_COLORS[4].c; neProtect = false;
  envHint(folder: boolean) {
    return folder ? 'Every subfolder and session in the folder follows it, unless it has an environment of its own.'
      : "Only this session; a folder's environment applies to all the sessions in it.";
  }
  envLabel(id: string) { return envList().find(e => e.id === id)?.label ?? id; }
  closeEnv(v: string | null) {
    const r = this.ui.envPickReq();
    this.ui.envPickReq.set(null);
    this.newEnv.set(false);
    r?.resolve(v);
  }
  /** Adds the environment to Settings → Environments and picks it. */
  async createEnv() {
    const label = this.neLabel.trim();
    if (!label) return;
    const list = [...envList()];
    let id = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'env';
    const base = id; let n = 2;
    while (list.some(e => e.id === id)) id = base + '-' + n++;
    list.push({ id, label, short: (this.neShort || label).toUpperCase().slice(0, 6), color: this.neColor, protect: this.neProtect || undefined });
    await this.ui.patchSettings({ environments: list });
    this.neLabel = ''; this.neShort = ''; this.neProtect = false;
    this.closeEnv(id);
  }

  closeChoice(v: string | null) {
    const c = this.ui.choiceReq();
    this.ui.choiceReq.set(null);
    c?.resolve(v);
  }

  closeInput(ok: boolean) {
    const r = this.ui.inputReq();
    this.ui.inputReq.set(null);
    r?.resolve(ok ? r.value.trim() || null : null);
  }

  protected icon(it: { label?: string; icon?: string }) { return it.icon ?? menuIcon(it.label); }
  protected anyIcon(items: { label?: string; icon?: string }[]) { return items.some(i => !!this.icon(i)); }
  protected danger(it: { label?: string }) { return menuDanger(it.label); }

  run(it: { action?: () => void; disabled?: boolean }) {
    if (it.disabled) return;
    this.ui.menu.set(null);
    it.action?.();
  }
}

/** About and keyboard shortcuts (from the menus: core/shortcuts.json). */
@Component({
  selector: 'app-about',
  template: `
  <div class="modal-backdrop" (click)="ui.close()">
    <div class="modal" [class.about-w]="ui.dialog() === 'about'" (click)="$event.stopPropagation()">
      @if (ui.dialog() === 'about') {
        <div class="modal-head cl-only">About Termwright</div>
        <div class="modal-body about">
          <div class="about-head"><img [src]="ui.lightUi() ? 'icon.svg' : 'icon-dark.svg'" alt="" width="64" height="64" />
            <div><h2>Termwright <small>{{ info()?.version }}</small></h2>
              @if (downloads() > 0) {
                <div class="dl" title="All files of all releases on GitHub, as GitHub counts them (the releases page and the in-app updater)">
                  ⬇ Downloaded {{ downloads().toLocaleString() }} time{{ downloads() === 1 ? '' : 's' }} from GitHub</div>
              }
            </div></div>
          <p>A free, open-source, AI-powered platform for network and system engineers: terminal, session manager, file
            transfer, test automation, SNMP, syslog and REST API tools, lab emulator and team sharing - one app for Windows, Linux and macOS.</p>
          
            <div class="tiles">
              @for (f of tiles; track f[0]) { <div class="tile"><b>{{ f[0] }}</b><span>{{ f[1] }}</span></div> }
            </div>
            <div class="btns">
              <button type="button" (click)="backend.openURL(repo + '/blob/main/docs/USER_GUIDE.md')"><app-icon name="file" [size]="14" />User Guide</button>
              <button type="button" (click)="backend.openURL(repo + '/issues')"><app-icon name="alert" [size]="14" />Report an Issue</button>
              <button type="button" (click)="backend.openURL(repo + '/releases')"><app-icon name="download" [size]="14" />Releases</button>
              <button type="button" class="star" title="Open the project on GitHub to give it a star" (click)="backend.openURL(repo)"><app-icon name="star" [size]="14" />Star on GitHub</button>
              <button type="button" title="Share on LinkedIn" (click)="backend.openURL(shareURL)"><span class="li">in</span>Share</button>
              <button type="button" (click)="copyRepo()"><app-icon name="copy" [size]="14" />{{ copied() ? 'Copied' : 'Copy Link' }}</button>
            </div>
          
          <ul class="features cl-only">
            <li><b>Connect</b> - SSH2, Telnet, Serial (RTS/CTS, XON/XOFF), local shell and raw TCP; jump hosts, SOCKS/HTTP proxies, port forwarding, X11 and agent forwarding</li>
            <li><b>Organise</b> - device types (login profiles), session manager with folders and folder defaults, workspaces, Quick Open, tabs and tiled layouts; imports sessions from other terminal programs, PuTTY, MobaXterm and OpenSSH config</li>
            <li><b>Automate</b> - logon actions (expect/send), triggers, Python, VBScript and JavaScript scripting (with the common <code>crt</code> object), recorder, command window and command library, output alerts, compare outputs, button bar, key map</li>
            <li><b>Transfer</b> - SFTP browser with bookmarks, sync, resume and server-to-server copy, through jump stations and as root or another user; SCP, ZMODEM, YMODEM, XMODEM</li>
            <li><b>Secure</b> - OS keychain passwords, password managers (1Password, Bitwarden, HashiCorp Vault), Kerberos, SSH certificates and FIDO2 keys, master password, encrypted vault export, key login setup, known-hosts checking</li>
            <li><b>Capture</b> - session logging with timestamps, keyword highlighting, themes and color schemes</li>
          </ul>
          <div class="share cl-only">
            <span>Open source on GitHub - share it with your team:</span>
            <a class="mono" (click)="backend.openURL(repo)">{{ repo }}</a>
            <button type="button" (click)="copyRepo()">{{ copied() ? 'Copied' : 'Copy Link' }}</button>
          </div>
          <p class="links cl-only">
            <a (click)="backend.openURL(repo + '/blob/main/docs/USER_GUIDE.md')">User Guide</a> ·
            <a (click)="backend.openURL(repo + '/issues')">Report an issue</a> ·
            <a (click)="backend.openURL(repo + '/releases')">Releases</a>
          </p>
          <p class="hint">{{ info()?.os }}/{{ info()?.arch }} · data folder: <span class="mono">{{ info()?.dataDir }}</span><br />
            Licensed under the Apache License 2.0 · built with Go, Wails, Angular and xterm.js.</p>
        </div>
      } @else {
        <div class="modal-head"><span class="mh-ic"><app-icon name="keyboard" [size]="17" /></span>
          <span class="mh-t">Keyboard Shortcuts<span class="mh-s">Every menu command{{ isMacOS ? ' - shown for macOS' : '' }}</span></span></div>
        <div class="modal-body">
          
            <input type="search" class="kq" [value]="kq()" (input)="kq.set($any($event.target).value)" placeholder="Find a command or a key" />
            <div class="kgroups">
              @for (g of keyGroups(); track g.title) {
                <div class="kg"><div class="kt">{{ g.title }}</div>
                  <div class="kc">@for (k of g.items; track k[1]) { <div class="kr"><span>{{ k[1] }}</span><span class="caps">@for (c of caps(k[0]); track $index) { <kbd>{{ c }}</kbd> }</span></div> }</div></div>
              } @empty { <div class="hint">Nothing matches.</div> }
            </div>
          
          <table class="list keys cl-only">
            @for (k of keys; track k[0]) { <tr><td class="mono">{{ k[0] }}</td><td>{{ k[1] }}</td></tr> }
          </table>
        </div>
      }
      <div class="modal-foot">@if (ui.dialog() !== 'about') { <span class="hint">Add your own keys in Settings → Key Map</span> } @else {
        <span class="credit"><span class="av" aria-hidden="true" translate="no">NP</span><span class="who"><small>Created by</small><b translate="no">Natarajan Periannan</b></span>
          <a class="gh" role="link" tabindex="0" [title]="repo" (click)="backend.openURL(repo)" (keydown.enter)="backend.openURL(repo)"><svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg><span class="mono" translate="no">{{ repo.replace('https://github.com/', '') }}</span></a></span> }<span class="spacer"></span><button class="primary" (click)="ui.close()">Close</button></div>
    </div>
  </div>`,
  imports: [Icon],
  styles: [`
    :host-context(.modern) {
      .about-head { margin-top: 4px; }
      .modal.about-w { width: 760px; }
      /* who made it, beside Close: brighter than a hint, the name in full */
      /* the author, clearly: a badge, the name in the text colour at 15px, and the repository as a button */
      .credit { display: inline-flex; align-items: center; gap: 12px; min-width: 0;
        .av { flex: none; width: 36px; height: 36px; border-radius: 9px; display: grid; place-items: center; font-weight: 700; font-size: calc(13px * var(--ui-scale, 1)); letter-spacing: .02em; color: #fff; background: linear-gradient(135deg, #3d6fb6, #7c6cf2); }
        .who { display: flex; flex-direction: column; line-height: 1.25; min-width: 0;
          small { color: var(--muted); font-size: calc(10.5px * var(--ui-scale, 1)); font-weight: 600; text-transform: uppercase; letter-spacing: .07em; }
          b { color: var(--text); font-size: calc(15px * var(--ui-scale, 1)); font-weight: 600; white-space: nowrap; } }
        .gh { display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; margin-left: 4px; border-radius: 7px; white-space: nowrap; cursor: pointer; color: var(--text); font-weight: 600;
          border: 1px solid color-mix(in srgb, var(--accent) 55%, transparent); background: color-mix(in srgb, var(--primary) 14%, transparent);
          .mono { font-size: calc(12px * var(--ui-scale, 1)); }
          &:hover { background: color-mix(in srgb, var(--primary) 24%, transparent); border-color: var(--accent); }
          &:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; } } }
      .tiles { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; margin: 4px 0 14px; }
      .tile { border: 1px solid var(--line); border-radius: var(--r-lg); padding: 9px 11px; background: var(--surface-2); display: flex; flex-direction: column; gap: 2px;
        b { font-size: calc(12.5px * var(--ui-scale, 1)); } span { color: var(--muted); font-size: calc(11.5px * var(--ui-scale, 1)); line-height: 1.4; } }
      /* raised buttons, like the start page's; help on the left, star, share and copy on the right */
      .btns { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px;
        button { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 10px; border-radius: 9px; border: 1px solid rgba(255, 255, 255, .08);
          background: linear-gradient(180deg, #2a2c32, #1d1e23); transition: transform .12s, box-shadow .12s;
          box-shadow: 0 1px 0 rgba(255, 255, 255, .10) inset, 0 -2px 0 rgba(0, 0, 0, .35) inset, 0 2px 0 #0a0b0d, 0 6px 12px -6px rgba(0, 0, 0, .8);
          app-icon { color: var(--muted); }
          &:hover { transform: translateY(-1px); box-shadow: 0 1px 0 rgba(255, 255, 255, .12) inset, 0 -2px 0 rgba(0, 0, 0, .35) inset, 0 3px 0 #0a0b0d, 0 10px 16px -6px rgba(0, 0, 0, .85); }
          &:active { transform: translateY(1px); box-shadow: 0 1px 0 rgba(255, 255, 255, .06) inset, 0 1px 0 #0a0b0d; } }
        button.star { margin-left: auto; app-icon { color: #f5b942; } }
        .li { display: inline-grid; place-items: center; width: 15px; height: 15px; border-radius: 3px; background: #0a66c2; color: #fff; font: 700 10px/1 system-ui, sans-serif; } }
      .hint a { color: var(--accent); cursor: pointer; }
      .kq { width: 100%; height: 34px; padding-left: 32px; margin-bottom: 12px; border-radius: var(--r-lg); background: var(--input-bg) no-repeat 11px 50% / 15px 15px
        url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238d9099' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='m20 20-4-4'/%3E%3C/svg%3E"); }
      .kgroups { columns: 2; column-gap: 14px; max-height: 58vh; overflow: auto; }
      .kg { break-inside: avoid; margin-bottom: 12px; }
      .kt { font-size: calc(11px * var(--ui-scale, 1)); font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--faint); margin-bottom: 6px; }
      .kc { border: 1px solid var(--line); border-radius: var(--r-lg); padding: 2px 10px; background: var(--surface); }
      .kr { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 30px; border-top: 1px solid var(--line); font-size: calc(12.5px * var(--ui-scale, 1)); }
      .kr:first-child { border-top: 0; }
      .caps { display: inline-flex; gap: 3px; flex: none; }
      kbd { min-width: 22px; height: 22px; padding: 0 5px; border-radius: 5px; border: 1px solid var(--border); border-bottom-width: 2px; background: var(--surface-2);
        display: inline-grid; place-items: center; font: calc(11.5px * var(--ui-scale, 1)) var(--ui-font); color: var(--muted); }
    }
    :host-context(.modern.light) .btns button { border-color: rgba(22, 24, 28, .10); background: linear-gradient(180deg, #fff, #f1f2f4);
        box-shadow: 0 1px 0 #fff inset, 0 -2px 0 rgba(22, 24, 28, .05) inset, 0 2px 0 #d5d8dd, 0 6px 10px -6px rgba(22, 24, 28, .3);
        &:hover { box-shadow: 0 1px 0 #fff inset, 0 3px 0 #d5d8dd, 0 10px 14px -6px rgba(22, 24, 28, .35); } &:active { box-shadow: 0 1px 0 #fff inset, 0 1px 0 #d5d8dd; } }
  `],
})
export class About {
  protected ui = inject(Ui);
  protected backend = inject(Backend);
  readonly repo = 'https://github.com/nperiannan/termwright';
  readonly shareURL = 'https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent(this.repo);
  readonly info = signal<AppInfo | null>(null);
  readonly copied = signal(false);
  async copyRepo() {
    try { await navigator.clipboard.writeText(this.repo); this.copied.set(true); setTimeout(() => this.copied.set(false), 2000); }
    catch { this.ui.toast(this.repo, 'info', 8000); }
  }
  readonly mod = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl+Shift+';
  readonly tiles: [string, string][] = [
    ['AI Agent', 'autonomous configuration and troubleshooting in your sessions and labs; MCP connector'],
    ['Emulate', 'virtual labs of EXOS, VOSS, Linux, servers and microcontrollers'],
    ['Collaborate', 'team server: shared inventory, who is on a device, reservations, usage'],
    ['Connect', 'SSH2, Telnet, Serial, RDP, VNC, local shell; jump hosts and proxies'],
    ['Test', 'record and run tests on devices, APIs and web pages (Playwright); reports, trends, CI; export suites that run without Termwright'],
    ['Monitor', 'SNMP browser v1/v2c/v3 with MIBs, dashboards, alarms, traps and a simulator'],
    ['Syslog', 'syslog server with severity cards, filters, alerts and saved files'],
    ['Traffic', 'traffic generator: streams, RFC 2544, convergence; TRex, Spirent TestCenter and IxNetwork'],
    ['APIs', 'REST client like Postman: collections, environments, tests, OpenAPI import'],
    ['Discover', 'network scans, device types, topology maps, Wake-on-LAN'], ['Organise', 'folders, device types, workspaces, import from other programs'],
    ['Automate', 'logon actions, triggers, scripts, command library, alerts'], ['Transfer', 'SFTP with bookmarks and sync, SCP, ZMODEM, YMODEM, XMODEM'],
    ['Secure', 'OS keychain, password managers, Kerberos, FIDO2, master password'], ['Capture', 'logs, recordings, highlighting, device facts, screenshots'],
  ];
  readonly kq = signal('');
  /** The shortcuts by menu, filtered by the search box (command or key). */
  keyGroups() {
    const q = this.kq().trim().toLowerCase();
    const groups = menuBar(this.isMacOS).map(m => ({ title: m.title, items: m.items.filter(i => i.label && i.keys).map(i => [i.keys!, i.label!.replace(/\.\.\.$/, '')] as [string, string]) }));
    groups.push({ title: 'Also', items: [[this.mod + 'C / Ctrl+Insert', 'Copy'], [this.mod + 'V / Shift+Insert', 'Paste'], ['Enter', 'Reconnect (disconnected tab)']] });
    return groups.map(g => ({ ...g, items: g.items.filter(k => !q || k[1].toLowerCase().includes(q) || k[0].toLowerCase().includes(q)) })).filter(g => g.items.length);
  }
  /** "⌘⇧P" → ⌘ ⇧ P; "Ctrl+Shift+P" → Ctrl Shift P. */
  caps(k: string) {
    if (k.includes(' / ')) return [k];
    if (/[A-Za-z]{2,}\+/.test(k)) return k.split('+').filter(Boolean);
    return Array.from(k);
  }
  readonly isMacOS = navigator.platform.toLowerCase().includes('mac');
  /** Every menu item with a shortcut, by menu, then a few that are not in the menus. */
  readonly keys: [string, string][] = [
    ...menuBar(this.isMacOS).flatMap(m => m.items.filter(i => i.label && i.keys).map(i => [i.keys!, m.title + ' → ' + i.label!.replace(/\.\.\.$/, '')] as [string, string])),
    [this.mod + 'C / Ctrl+Insert', 'Copy (also)'], [this.mod + 'V / Shift+Insert', 'Paste (also)'], ['Enter (disconnected tab)', 'Reconnect'],
  ];
  /** Download count of all releases (GitHub API; -1 / 0 = not shown). */
  readonly downloads = signal(0);
  constructor() {
    this.backend.getAppInfo().then(i => this.info.set(i)).catch(() => {});
    this.backend.downloadCount().then(n => this.downloads.set(n)).catch(() => {});
  }
}
