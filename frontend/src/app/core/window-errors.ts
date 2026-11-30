import { ErrorHandler, Injectable, Injector, inject } from '@angular/core';
import { Ui } from './ui.service';
import { Backend } from './backend';

/**
 * Errors in the window (a part of a page that failed to draw, a failed promise): besides the console, which
 * an installed Termwright does not show, the first few distinct ones come up as a notice with Copy, so they
 * can be reported - a page that stops updating then says why.
 */
@Injectable()
export class WindowErrors implements ErrorHandler {
  private injector = inject(Injector);
  private seen = new Set<string>();
  private shown = 0;

  handleError(e: unknown): void {
    console.error(e);
    // a page that failed to draw throws an Error; a backend call that failed rejects with its text and is the page's to show
    if (!(e instanceof Error)) return;
    const err = e as { message?: string; stack?: string; rejection?: { message?: string } } | null;
    const msg = String(err?.rejection?.message ?? err?.message ?? e).split('\n')[0].slice(0, 300);
    // backend calls that fail are shown by the page that made them; errors met while the window closes are not news
    if (!msg || this.seen.has(msg) || this.shown >= 3 || /Backend not available|ResizeObserver loop/.test(msg)) return;
    this.seen.add(msg);
    this.shown++;
    const detail = msg + '\n' + String(err?.stack ?? '').split('\n').slice(0, 8).join('\n');
    setTimeout(() => {
      try {
        const ui = this.injector.get(Ui), be = this.injector.get(Backend);
        ui.toast('A part of the window failed to update: ' + msg, 'error', 20000,
          [{ label: 'Copy Details', run: () => void be.clipboardSet(detail).then(() => ui.toast('Copied', 'success')).catch(() => {}) }]);
      } catch { /* the window is not ready: the console has it */ }
    });
  }
}
