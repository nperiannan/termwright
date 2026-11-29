import { Injectable, signal } from '@angular/core';
import type { HVar } from './models';

/** The API Client's variables for the {{variable}} hover box of every variable field (VarInput): what each
 *  holds and where it comes from, and how to change one. Set by the API Client. */
@Injectable({ providedIn: 'root' })
export class VarHover {
  readonly vars = signal<HVar[]>([]);
  /** Where a new value goes when the variable has none yet ("environment DL2R1" or "globals"). */
  readonly target = signal('globals');
  setter: ((name: string, value: string) => Promise<void>) | null = null;
}
