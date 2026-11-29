import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Backend, errText } from '../core/backend';
import { Ui } from '../core/ui.service';
import { tr } from '../core/i18n';
import { Icon } from '../components/icon';

interface Diff { key: string; label: string; group: string; current: string; default: string; keep: boolean; }

/** Welcome → Reset to default settings: every preference that is not the default, ticked; what stays ticked goes back to its default. */
@Component({
  selector: 'app-settings-reset',
  imports: [FormsModule, Icon],
  template: `
  <div class="modal-backdrop" (click)="ui.close()">
    <div class="modal srd" (click)="$event.stopPropagation()">
      <div class="modal-head"><span class="mh-ic"><app-icon name="history" [size]="17" /></span>
        <span class="mh-t">{{ tr('Reset to default settings') }}<span class="mh-s">{{ loaded() ? tr('{0} settings are not the default', rows().length) : '' }}</span></span></div>
      <div class="modal-body">
        @if (!loaded()) { <p class="muted">{{ tr('Reading your settings…') }}</p> }
        @else if (!rows().length) { <p>{{ tr('Every setting is already the default.') }}</p> }
        @else {
          <p class="muted small lead">{{ tr('These settings differ from the defaults. Everything ticked goes back to its default; untick what you want to keep.') }}</p>
          <div class="bar"><a (click)="all(true)">{{ tr('Select all') }}</a><a (click)="all(false)">{{ tr('Select none') }}</a></div>
          <div class="scroll"><table class="rt">
            <thead><tr><th class="c"></th><th>{{ tr('Setting') }}</th><th>{{ tr('Now') }}</th><th>{{ tr('Default') }}</th></tr></thead>
            @for (g of groups(); track g.name) {
              <tbody>
                <tr class="gh"><td colspan="4"><label><input type="checkbox" [checked]="g.rows.every(r => !r.keep)" (change)="group(g.name, $any($event.target).checked)" /> {{ tr(g.name) }}</label></td></tr>
                @for (r of g.rows; track r.key) {
                  <tr [class.off]="r.keep">
                    <td class="c"><input type="checkbox" [ngModel]="!r.keep" (ngModelChange)="r.keep = !$event; bump()" [name]="'k' + r.key" /></td>
                    <td>{{ tr(r.label) }}</td><td class="now">{{ show(r.current) }}</td><td class="def">{{ show(r.default) }}</td>
                  </tr>
                }
              </tbody>
            }
          </table></div>
          <p class="muted small note">{{ tr('Sessions, accounts, passwords, folders, buttons, snippets, device types, paths, teams and sync settings are never changed here.') }}</p>
        }
        @if (err()) { <div class="err small">{{ err() }}</div> }
      </div>
      <div class="modal-foot"><span class="muted small">@if (rows().length) { {{ tr('{0} of {1} will be reset', todo().length, rows().length) }} }</span><span class="spacer"></span>
        <button type="button" (click)="ui.close()">{{ rows().length ? tr('Cancel') : tr('Close') }}</button>
        @if (rows().length) { <button type="button" class="primary" (click)="reset()" [disabled]="!todo().length || busy()">{{ tr('Reset {0} Settings', todo().length) }}</button> }</div>
    </div>
  </div>`,
  styles: [`
    .srd { width: min(760px, 96vw); }
    .lead { margin: 0 0 8px; }
    .bar { display: flex; gap: 14px; margin-bottom: 8px; font-size: 12.5px; a { cursor: pointer; color: var(--accent); } }
    .spacer { flex: 1; }
    .scroll { max-height: 50vh; overflow: auto; border: 1px solid var(--line); border-radius: 10px; }
    .rt { width: 100%; border-collapse: collapse; }
    .rt th { position: sticky; top: 0; z-index: 1; background: var(--surface-2); text-align: left; font-size: 12px; font-weight: 600; padding: 7px 10px; }
    .rt td { padding: 5px 10px; border-top: 1px solid var(--line); vertical-align: middle; }
    .rt .c { width: 30px; }
    .rt .gh td { background: var(--surface-2); font-size: 11.5px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
    .rt .gh label { display: inline-flex; gap: 8px; align-items: center; cursor: pointer; }
    .rt .now { color: var(--warn); font-weight: 600; }
    .rt .def { color: var(--ok); }
    .rt tr.off td { color: var(--muted); } .rt tr.off .now, .rt tr.off .def { color: var(--muted); font-weight: 400; }
    .note { margin: 10px 0 0; }
    .err { color: var(--danger); margin-top: 6px; }
  `],
})
export class SettingsReset implements OnInit {
  protected ui = inject(Ui);
  private backend = inject(Backend);
  protected tr = tr;
  protected rows = signal<Diff[]>([]);
  protected loaded = signal(false);
  protected busy = signal(false);
  protected err = signal('');
  private tick = signal(0); // rows change in place
  protected todo = computed(() => { this.tick(); return this.rows().filter(r => !r.keep); });
  protected groups = computed(() => {
    this.tick();
    const out: { name: string; rows: Diff[] }[] = [];
    for (const r of this.rows()) { let g = out.find(x => x.name === r.group); if (!g) out.push(g = { name: r.group, rows: [] }); g.rows.push(r); }
    return out;
  });
  async ngOnInit() {
    try {
      const d = await this.backend.settingsDiff();
      this.rows.set((d ?? []).map(x => ({ key: x.key, label: x.label, group: x.group, current: x.current, default: x.default, keep: false })));
    } catch (e) { this.err.set(errText(e)); }
    this.loaded.set(true);
  }
  protected bump() { this.tick.update(n => n + 1); }
  protected all(on: boolean) { this.rows().forEach(r => r.keep = !on); this.bump(); }
  protected group(name: string, on: boolean) { this.rows().filter(r => r.group === name).forEach(r => r.keep = !on); this.bump(); }
  protected show(v: string) { return v === 'default' ? tr('default') : v === 'On' ? tr('On') : v === 'Off' ? tr('Off') : v; }
  async reset() {
    this.busy.set(true); this.err.set('');
    try {
      const n = this.todo().length;
      this.ui.settings.set(await this.backend.settingsReset(this.todo().map(r => r.key)));
      await this.ui.refreshTree();
      this.ui.toast(n === 1 ? tr('1 setting is back to its default') : tr('{0} settings are back to their defaults', n), 'info');
      this.ui.close();
    } catch (e) { this.err.set(errText(e)); }
    this.busy.set(false);
  }
}
