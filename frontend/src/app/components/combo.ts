import { Component, ElementRef, HostListener, computed, effect, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Icon } from './icon';
import { tr } from '../core/i18n';

export interface ComboOption { value: string; label?: string; hint?: string; group?: string; /** Classes on the option's label (e.g. an HTTP method's colour). */ cls?: string; }

/**
 * A text box with a drop-down list: pick one of the options, or type your own.
 * The list filters as you type; ↑/↓ choose, Enter takes, Esc closes.
 */
@Component({
  selector: 'app-combo',
  imports: [FormsModule, Icon],
  host: { class: 'combo' },
  template: `
    <input #box [name]="name()" [class]="inputClass()" [ngModel]="value()" (ngModelChange)="typed($event)" (keydown)="key($event)"
      [placeholder]="placeholder()" spellcheck="false" autocomplete="off" role="combobox" [attr.aria-expanded]="open()" aria-autocomplete="list" [attr.aria-label]="label() || placeholder()" />
    <button type="button" class="chev" tabindex="-1" [attr.aria-label]="showList" (mousedown)="$event.preventDefault()" (click)="toggle()"><app-icon name="chevron-down" [size]="13" /></button>
    @if (open()) {
      <div #list class="list" role="listbox" [style.left.px]="pos().x" [style.top.px]="pos().y" [style.min-width.px]="pos().w" [style.--tx.px]="pos().tx" (mousedown)="$event.preventDefault()">
        @for (o of shown(); track o.value; let i = $index) {
          @if (o.group && o.group !== shown()[i - 1]?.group) { <div class="grp">{{ o.group }}</div> }
          <div class="opt" role="option" [class.on]="i === hi()" [attr.aria-selected]="o.value === value()" (mouseenter)="hi.set(i)" (click)="pick(o.value)">
            <span class="lb" [class]="'lb ' + (o.cls ?? '')">{{ o.label || o.value }}</span>@if (o.hint) { <small>{{ o.hint }}</small> }
            <span class="ck">@if (o.value === value()) { <app-icon name="check" [size]="12" /> }</span>
          </div>
        } @empty { <div class="none">{{ loading() ? loadingText() : emptyText() }}</div> }
        @if (loading() && shown().length) { <div class="none">{{ loadingText() }}</div> }
      </div>
    }`,
  styles: [`
    :host { position: relative; display: flex; align-items: center; min-width: 0; }
    input { flex: 1; min-width: 0; padding-right: 28px !important; background-color: var(--sel-bg); border-color: transparent; border-radius: 7px; }
    input:hover { background-color: var(--sel-bg-hover); } input:focus { border-color: color-mix(in srgb, var(--accent) 60%, transparent); background-color: var(--surface); }
    .chev { position: absolute; right: 3px; top: 50%; transform: translateY(-50%); width: 24px; height: 24px; padding: 0; border: 0; background: none; color: var(--muted); display: inline-flex; align-items: center; justify-content: center; border-radius: 5px; }
    .chev:hover { color: var(--text); background: var(--hover); }
    .list { position: fixed; z-index: 1000; width: max-content; max-width: min(560px, calc(100vw - 16px)); max-height: calc(100vh - 16px); overflow: auto; background: var(--surface); border: 1px solid var(--line); border-radius: 9px; box-shadow: var(--shadow); padding: 5px; }
    .opt { display: flex; align-items: center; gap: 8px; min-height: 30px; padding: 0 8px 0 var(--tx, 8px); border-radius: 6px; cursor: pointer; font-size: calc(12.5px * var(--ui-scale, 1)); }
    .opt.on { background: var(--hover); }
    .ck { width: 12px; flex: none; display: inline-flex; color: var(--accent); margin-left: auto; }
    .lb { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    small { margin-left: auto; padding-left: 12px; color: var(--muted); font-family: var(--mono); font-size: calc(11px * var(--ui-scale, 1)); white-space: nowrap; }
    .grp { padding: 8px 8px 3px var(--tx, 8px); font-size: calc(10.5px * var(--ui-scale, 1)); font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--faint); }
    .none { padding: 7px 10px; color: var(--muted); font-size: calc(12px * var(--ui-scale, 1)); }
  `],
})
export class Combo {
  readonly value = input<string>('');
  readonly options = input<ComboOption[]>([]);
  readonly placeholder = input('');
  readonly label = input('');
  readonly name = input('combo');
  readonly inputClass = input('');
  readonly loading = input(false);
  readonly loadingText = input('Loading…');
  readonly emptyText = input('Nothing to choose - type a name');
  readonly valueChange = output<string>();
  protected readonly showList = tr('Show the list');
  /** The list opened: load the options now if they are not there yet. */
  readonly opened = output<void>();

  private box = viewChild.required<ElementRef<HTMLInputElement>>('box');
  readonly open = signal(false);
  readonly hi = signal(-1);
  readonly filter = signal('');
  readonly pos = signal({ x: 0, y: 0, w: 200, tx: 8 });
  /** Typed text filters the list; a value picked from it shows the whole list again. */
  readonly shown = computed(() => {
    const f = this.filter().trim().toLowerCase();
    const l = this.options();
    return f ? l.filter(o => (o.value + ' ' + (o.label ?? '')).toLowerCase().includes(f)) : l;
  });

  private list = viewChild<ElementRef<HTMLElement>>('list');

  constructor(private host: ElementRef<HTMLElement>) {
    // on the page itself: a dialog that moves or clips (transform, overflow) would carry it off or cut it
    effect(() => { const l = this.list()?.nativeElement; if (l && l.parentElement !== document.body) document.body.appendChild(l); });
  }

  /** The list sits on the window, so it follows the box while open (scrolling, the page changing). */
  private follow = () => {
    if (!this.open()) return;
    const r = this.host.nativeElement.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight || !r.width) { this.open.set(false); return; }
    // as wide as the box and under it; every choice shown (no scroll bar unless the window is too
    // small), below the box or, without room there, above it
    const l = this.list()?.nativeElement, w = r.width, lw = Math.max(w, l?.offsetWidth ?? w), lh = l?.offsetHeight ?? 0, pad = 8;
    const x = Math.round(Math.max(pad, Math.min(r.left, innerWidth - lw - pad)));
    // the choices start where the text in the box starts (the list's own border and padding: 1 + 5 px)
    const bs = getComputedStyle(this.box().nativeElement), tx = Math.max(4, Math.round(parseFloat(bs.paddingLeft) + parseFloat(bs.borderLeftWidth) - 6));
    const y = r.bottom + 4 + lh <= innerHeight - pad ? r.bottom + 4 : r.top - 4 - lh >= pad ? r.top - 4 - lh : Math.max(pad, innerHeight - lh - pad);
    const p = { x, y: Math.round(y), w, tx }, o = this.pos();
    if (p.x !== o.x || p.y !== o.y || p.w !== o.w || p.tx !== o.tx) this.pos.set(p);
    requestAnimationFrame(this.follow);
  };
  typed(v: string) { this.filter.set(v); this.valueChange.emit(v); if (!this.open()) this.show(); this.hi.set(-1); }
  toggle() { if (this.open()) this.open.set(false); else { this.filter.set(''); this.show(); } this.box().nativeElement.focus(); }
  private show() {
    this.open.set(true);
    this.follow();
    this.hi.set(Math.max(0, this.shown().findIndex(o => o.value === this.value())));
    this.opened.emit();
  }
  pick(v: string) { this.valueChange.emit(v); this.filter.set(''); this.open.set(false); }
  key(e: KeyboardEvent) {
    const n = this.shown().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!this.open()) { this.filter.set(''); this.show(); } else this.hi.set(n ? (this.hi() + 1) % n : -1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (this.open()) this.hi.set(n ? (this.hi() - 1 + n) % n : -1); }
    else if (e.key === 'Enter' && this.open()) { e.preventDefault(); const o = this.shown()[this.hi()]; if (o) this.pick(o.value); else this.open.set(false); }
    else if (e.key === 'Escape' && this.open()) { e.preventDefault(); e.stopPropagation(); this.open.set(false); }
    else if (e.key === 'Tab') this.open.set(false);
  }
  @HostListener('document:mousedown', ['$event']) out(e: MouseEvent) {
    const t = e.target as Node;
    if (this.open() && !this.host.nativeElement.contains(t) && !this.list()?.nativeElement.contains(t)) this.open.set(false);
  }
  @HostListener('window:resize') resized() { this.open.set(false); }
}
