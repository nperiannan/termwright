import { Injectable } from '@angular/core';

/** What the visible API Client tab is working on, for the AI panel: opened from that tab, the AI gets the
 *  request, its collection and its last answer as context. Set by the API Client. */
@Injectable({ providedIn: 'root' })
export class ApiContext {
  get: (() => { label: string; text: string } | null) | null = null;
}
