import { Injectable } from '@angular/core';

/** What the visible API Client tab is working on, for the AI panel: opened from that tab, the AI gets the
 *  request, its collection and its last answer as context. Set by the API Client. */
@Injectable({ providedIn: 'root' })
export class ApiContext {
  get: (() => { label: string; text: string } | null) | null = null;
  /** Per API Client tab: the names of its requests with changes that are not saved (asked before the tab closes). */
  readonly unsaved = new Map<string, () => string[]>();
}
