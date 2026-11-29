import { Component, ElementRef, computed, inject, input, output, viewChild } from '@angular/core';
import { MenuItem, Ui } from '../core/ui.service';
import { Backend } from '../core/backend';
import { tr } from '../core/i18n';

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Colours JSON or XML as it is typed (the text is not reformatted); {{variables}} stand out too. */
export function codeHtml(text: string, lang: string): string {
  const e = esc(text);
  const vars = (h: string) => h.replace(/\{\{[^{}\n]+\}\}/g, m => `<span class="v">${m}</span>`);
  if (lang === 'json') return vars(e.replace(/("(?:\\.|[^"\\\n])*"?)(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/g,
    (_m, str: string, colon: string, lit: string, num: string) => str ? (colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`) : lit ? `<span class="b">${lit}</span>` : `<span class="n">${num}</span>`));
  if (lang === 'xml' || lang === 'html') return vars(e.replace(/(&lt;\/?)([\w:.-]+)((?:\s+[\w:.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)(\s*\/?&gt;)?/g,
    (_m, open: string, tag: string, attrs: string, close: string) => `${open}<span class="k">${tag}</span>${attrs.replace(/([\w:.-]+)(\s*=\s*)("[^"]*"|'[^']*')/g, '<span class="n">$1</span>$2<span class="s">$3</span>')}${close ?? ''}`)
    .replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="c">$1</span>'));
  return vars(e);
}

/** A text area for code with line numbers (Tab inserts two spaces); with lang json or xml the text is coloured. */
@Component({
  selector: 'app-code-area',
  template: `
    <div class="ca" [style.min-height.px]="minHeight()">
      <pre class="gut" #gut aria-hidden="true">{{ numbers() }}</pre>
      <div class="ed">
      @if (colored()) { <pre class="hl" #hl aria-hidden="true" [innerHTML]="html()"></pre> }
      <textarea #ta [class.clear]="colored()" [value]="value()" (input)="changed($any($event.target).value)" (scroll)="sync()" (keydown)="key($event)" (contextmenu)="menu($event)" [placeholder]="placeholder()"
        spellcheck="false" autocomplete="off" translate="no" [attr.aria-label]="label() || placeholder()" [readOnly]="readonly()"></textarea>
      </div>
    </div>`,
  styles: [`
    :host { display: block; min-height: 0; }
    .ca { display: grid; grid-template-columns: auto 1fr; height: 100%; border: 1px solid var(--border); border-radius: var(--r, 6px); background: var(--input-bg); overflow: hidden; box-sizing: border-box; }
    .gut { margin: 0; padding: 6px 8px 6px 10px; font: 12px/18px var(--mono); color: var(--faint); text-align: right; user-select: none; overflow: hidden; background: var(--surface-2); border-right: 1px solid var(--line); min-width: 22px; }
    .ed { position: relative; min-width: 0; min-height: 0; overflow: hidden; }
    .ed > * { position: absolute; inset: 0; }
    .hl { margin: 0; padding: 6px 10px; font: 12px/18px var(--mono); white-space: pre; overflow: hidden; pointer-events: none; tab-size: 2; color: var(--text); }
    textarea.clear { color: transparent; caret-color: var(--text); background: transparent; }
    textarea.clear::selection { background: color-mix(in srgb, var(--accent, #58a6ff) 35%, transparent); color: transparent; }
    .hl ::ng-deep .k { color: #60a5fa; } .hl ::ng-deep .s { color: #34d399; } .hl ::ng-deep .n { color: #f59e0b; } .hl ::ng-deep .b { color: #c084fc; } .hl ::ng-deep .c { color: var(--faint); } .hl ::ng-deep .v { color: #22c55e; font-weight: 600; }
    :host-context(.light) .hl ::ng-deep .k { color: #1d4ed8; } :host-context(.light) .hl ::ng-deep .s { color: #047857; } :host-context(.light) .hl ::ng-deep .n { color: #b45309; } :host-context(.light) .hl ::ng-deep .b { color: #7e22ce; } :host-context(.light) .hl ::ng-deep .v { color: #15803d; }
    textarea { border: 0; width: 100%; border-radius: 0; margin: 0; padding: 6px 10px; font: 12px/18px var(--mono); resize: none; background: transparent; outline: none; white-space: pre; overflow: auto; min-height: 0; height: 100%; box-sizing: border-box; tab-size: 2; }
  `],
})
export class CodeArea {
  readonly value = input('');
  readonly placeholder = input('');
  readonly label = input('');
  readonly minHeight = input(120);
  readonly readonly = input(false);
  /** json, xml or html: colour the text (anything else: plain). */
  readonly lang = input('');
  readonly colored = computed(() => ['json', 'xml', 'html'].includes(this.lang()) && (this.value() ?? '').length < 200000);
  readonly html = computed(() => codeHtml(this.value() ?? '', this.lang()) + '\n');
  readonly valueChange = output<string>();
  /** More right-click items for the selected text (shown first), e.g. Set as Variable and Ask AI. */
  readonly menuExtra = input<((selected: string) => MenuItem[]) | null>(null);
  private readonly ui = inject(Ui);
  private readonly backend = inject(Backend);
  private readonly ta = viewChild<ElementRef<HTMLTextAreaElement>>('ta');
  private readonly gut = viewChild<ElementRef<HTMLElement>>('gut');
  private readonly hl = viewChild<ElementRef<HTMLElement>>('hl');
  readonly numbers = computed(() => { const n = Math.max(1, (this.value() ?? '').split('\n').length); return Array.from({ length: n }, (_, i) => i + 1).join('\n'); });
  changed(v: string) { this.valueChange.emit(v); queueMicrotask(() => this.sync()); }
  sync() {
    const t = this.ta()?.nativeElement, g = this.gut()?.nativeElement, h = this.hl()?.nativeElement;
    if (t && g) g.scrollTop = t.scrollTop;
    if (t && h) { h.scrollTop = t.scrollTop; h.scrollLeft = t.scrollLeft; }
  }
  /** Right-click: the caller's items, then Cut, Copy, Paste, Encode/Decode URI Component and Select All. */
  menu(e: MouseEvent) {
    const t = this.ta()?.nativeElement; if (!t) return;
    e.preventDefault();
    const a = t.selectionStart, b = t.selectionEnd, sel = t.value.slice(a, b), ro = this.readonly();
    const put = (txt: string) => { t.focus(); t.setSelectionRange(a, b); t.setRangeText(txt, a, b, 'select'); this.changed(t.value); };
    const extra = this.menuExtra()?.(sel) ?? [];
    const uri = (enc: boolean) => { try { put(enc ? encodeURIComponent(sel) : decodeURIComponent(sel)); } catch { this.ui.toast(tr('Not URI-encoded text'), 'error'); } };
    this.ui.showMenu(e, [...extra, ...(extra.length ? [{ separator: true }] : []),
      { label: 'Cut', disabled: ro || !sel, action: () => { void this.backend.clipboardSet(sel); put(''); } },
      { label: 'Copy', icon: 'copy', disabled: !sel, action: () => void this.backend.clipboardSet(sel) },
      { label: 'Paste', disabled: ro, action: () => void this.backend.clipboardGet().then(x => { if (x) put(x); }).catch(() => {}) },
      { separator: true },
      { label: 'EncodeURIComponent', disabled: ro || !sel, action: () => uri(true) },
      { label: 'DecodeURIComponent', disabled: ro || !sel, action: () => uri(false) },
      { separator: true },
      { label: 'Select All', action: () => { t.focus(); t.select(); } },
    ] as MenuItem[]);
  }
  key(e: KeyboardEvent) {
    if (e.key !== 'Tab' || this.readonly()) return;
    e.preventDefault();
    const t = e.target as HTMLTextAreaElement, a = t.selectionStart, b = t.selectionEnd;
    t.setRangeText('  ', a, b, 'end');
    this.changed(t.value);
  }
}
