import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, HostListener, OnDestroy, OnInit, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { VarHover } from '../core/var-hover.service';
import { ApiContext } from '../core/api-context.service';
import { AIChat } from '../core/ai-chat.service';
import type { MenuItem } from '../core/ui.service';
import { FormsModule } from '@angular/forms';
import { Backend, errText } from '../core/backend';
import { APIMonitorState, HGrpcMethod, HGrpcSpec, HWsEvent, HWsMessage, HMockInfo, HCollection, HEnv, HHistoryItem, HHostCookies, HKV, HRequest, HResponse, HLoadStats, HSpec, HSpecView, HSpecTag, HRunResult, HRunStep, HSendRequest, HSettings, HVar, Session, SessionNode } from '../core/models';
import { TabView } from '../core/tabs.service';
import { Ui } from '../core/ui.service';
import { tr } from '../core/i18n';
import { SessionSelect } from './session-select';
import { Combo, ComboOption } from './combo';
import { HTTP_HEADERS, headerValues } from '../core/http-headers';
import { CodeArea } from './code-area';
import { VarInput } from './var-input';
import { Recorder } from '../core/recorder.service';
import { ApiAuth, AUTH_TYPES } from './api-auth';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const MODES = [{ v: '', l: 'None' }, { v: 'json', l: 'JSON' }, { v: 'text', l: 'Text' }, { v: 'xml', l: 'XML' }, { v: 'urlencoded', l: 'Form URL-encoded' }, { v: 'form', l: 'Multipart form' }, { v: 'graphql', l: 'GraphQL' }];
const LANGS = [{ v: 'curl', l: 'cURL' }, { v: 'python', l: 'Python (requests)' }, { v: 'javascript', l: 'JavaScript (fetch)' }, { v: 'powershell', l: 'PowerShell' }];
const AUTH_NAMES: Record<string, string> = { '': 'none', apikey: 'API key', bearer: 'bearer token', login: 'login', basic: 'basic', oauth2: 'OAuth 2.0' };
const RAW_LANGS = [{ v: 'json', l: 'JSON' }, { v: 'text', l: 'Text' }, { v: 'javascript', l: 'JavaScript' }, { v: 'html', l: 'HTML' }, { v: 'xml', l: 'XML' }];
const PRE_SNIPPETS: { l: string; code: string }[] = [
  { l: 'Set a variable', code: `pm.variables.set("id", "10");` },
  { l: 'Set an environment variable', code: `pm.environment.set("name", "value");` },
  { l: 'Set a collection variable', code: `pm.collectionVariables.set("name", "value");` },
  { l: 'Count up a collection variable', code: `const n = parseInt(pm.collectionVariables.get("counter") || "0") + 1;\npm.collectionVariables.set("counter", n);` },
  { l: 'Get a token with another request', code: `pm.sendRequest({\n  url: pm.variables.replaceIn("{{baseUrl}}/auth/token"),\n  method: "POST",\n  header: [{ key: "Content-Type", value: "application/json" }],\n  body: { mode: "raw", raw: JSON.stringify({ username: pm.variables.get("user"), password: pm.variables.get("password") }) },\n}, (err, res) => {\n  if (!err) pm.variables.set("token", res.json().token);\n});` },
  { l: 'Skip this request', code: `if (!pm.variables.get("id")) pm.execution.skipRequest();` },
  { l: 'Log to the console', code: `console.log(pm.info.requestName, pm.variables.get("id"));` },
];
const SNIPPETS: { l: string; code: string }[] = [
  { l: 'Status is 200', code: `pm.test("Status is 200", () => pm.response.to.have.status(200));` },
  { l: 'Answer under 500 ms', code: `pm.test("Answer under 500 ms", () => pm.expect(pm.response.responseTime).to.be.below(500));` },
  { l: 'Body has a value', code: `pm.test("Body has a value", () => {\n  const j = pm.response.json();\n  pm.expect(j).to.have.property("name");\n});` },
  { l: 'Keep a value for the next requests', code: `pm.variables.set("id", pm.response.json().id);` },
  { l: 'Header is present', code: `pm.test("JSON answer", () => pm.response.to.have.header("Content-Type"));` },
  { l: 'Keep a value in the environment', code: `pm.environment.set("objectId", pm.response.json().id);` },
  { l: 'Run another request next (collection run)', code: `postman.setNextRequest("Request name");` },
  { l: 'Repeat this request up to N times', code: `const n = parseInt(pm.collectionVariables.get("counter") || "1");\nif (n < 40) {\n  pm.collectionVariables.set("counter", n + 1);\n  postman.setNextRequest(pm.info.requestName);\n} else {\n  pm.collectionVariables.set("counter", 1);\n  postman.setNextRequest(null);\n}` },
  { l: 'Stop the run', code: `postman.setNextRequest(null);` },
];

interface Draft { req: HRequest; coll: string; id: string; dirty: boolean; key: number; res?: HResponse | null; }
interface ConsoleEntry { at: string; method: string; url: string; status: number; ms: number; error?: string; logs: string[]; reqHeaders: HKV[]; reqBody?: string; resHeaders: HKV[]; open?: boolean; }
let draftKey = 0;
function mkDraft(req: HRequest, coll = '', id = '', dirty = false): Draft { return { req, coll, id, dirty, key: ++draftKey }; }
interface Row { kind: 'folder' | 'req'; depth: number; folder?: string; name?: string; open?: boolean; req?: HRequest; coll: string; }

/** The API client: requests with an API session's base URL, login and variables; collections, history, tests, runner, import, code. */
@Component({
  selector: 'app-api-client',
  imports: [FormsModule, NgTemplateOutlet, SessionSelect, Combo, CodeArea, VarInput, ApiAuth],
  template: `
  <div class="ac" [class.withvars]="varsOpen()" [style.--sw.px]="sideW()" [style.--vw.px]="varsW()">
    <div class="side">
      <div class="grip" (mousedown)="gripDown($event)" (dblclick)="setSideW(270)" title="Drag to change the width (double-click: back to the usual)" role="separator" aria-orientation="vertical"></div>
      <div class="card nav">
        <input class="q" [(ngModel)]="filter" placeholder="Filter collections, environments, history" spellcheck="false" aria-label="Filter" />
        <div class="navl">
        <div class="sec" (click)="toggleSec('c')"><span class="tw" [class.open]="secOpen('c')"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg></span><b>Collections</b><span class="n">{{ colls().length }}</span><span class="sp"></span><a class="lk" (click)="importOpen.set(true); $event.stopPropagation()" title="Postman collection, OpenAPI / Swagger document or cURL">Import</a><a class="lk" (click)="newCollection(); $event.stopPropagation()">+ New</a></div>
        @if (secOpen('c')) {
          @for (c of collsShown(); track c.id) {
            <div class="cn" (click)="toggle('c:' + c.id)" (contextmenu)="collMenu($event, c)">
              <span class="tw" [class.open]="isOpen('c:' + c.id)"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg></span>
              @if (renaming() === 'c:' + c.id) { <input class="ren" [(ngModel)]="renameText" (keydown.enter)="renameColl(c)" (blur)="renameColl(c)" (click)="$event.stopPropagation()" /> }
              @else { <span class="nm" translate="no">{{ c.name }}</span> }
              <span class="ct">{{ c.requests.length }}</span>
              <a class="more" (click)="collMenu($event, c); $event.stopPropagation()" title="More">⋯</a>
            </div>
            @if (isOpen('c:' + c.id)) {
              @for (r of rows(c); track $index) {
                @if (r.kind === 'folder') {
                  <div class="fn" [style.padding-left.px]="18 + r.depth * 12" (click)="toggle('f:' + c.id + ':' + r.folder)" translate="no"><span class="tw" [class.open]="r.open"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg></span><span class="nm">{{ r.name }}</span><a class="more" (click)="folderMenu($event, c, r.folder!); $event.stopPropagation()" title="More">⋯</a></div>
                } @else {
                  <div class="rn" [class.on]="draft().coll === c.id && draft().id === r.req!.id" [style.padding-left.px]="18 + r.depth * 12" (click)="openReq(c, r.req!)" (contextmenu)="reqMenu($event, c, r.req!)">
                    <span class="m" [class]="'m ' + r.req!.method">{{ r.req!.method === 'DELETE' ? 'DEL' : r.req!.method }}</span>
                    @if (renaming() === 'r:' + c.id + ':' + r.req!.id) { <input class="ren" [(ngModel)]="renameText" (keydown.enter)="renameReq(c, r.req!)" (blur)="renameReq(c, r.req!)" (click)="$event.stopPropagation()" /> }
                    @else { <span class="nm" translate="no">{{ r.req!.name || r.req!.url }}</span> }
                    <a class="more" (click)="reqMenu($event, c, r.req!); $event.stopPropagation()" title="More">⋯</a>
                  </div>
                }
              }
            }
          } @empty { <div class="mut pad">No collections yet. Import a Postman collection or an OpenAPI document, or send a request and Save it.</div> }
        }
        <div class="sec" (click)="toggleSec('e')"><span class="tw" [class.open]="secOpen('e')"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg></span><b>Environments</b><span class="n">{{ envList().length }}</span><span class="sp"></span><a class="lk" (click)="importEnvFile(); $event.stopPropagation()" title="A Postman environment (JSON)">Import</a><a class="lk" (click)="newEnvView(); $event.stopPropagation()">+ New</a></div>
        @if (secOpen('e')) {
          @for (e of envsShown(); track e.id) {
            <div class="rn ei2" [class.on]="viewOn() && view()?.kind === 'env' && view()?.id === e.id" (click)="openEnvView(e)" (contextmenu)="envItemMenu($event, e)" translate="no">
              <svg class="eic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v2H3zm0 6h18v2H3zm0 6h12v2H3z" /></svg>
              <span class="nm">{{ e.id === 'globals' ? 'Globals' : e.name }}</span>
              @if (e.id !== 'globals' && e.id === envId()) { <span class="act">active</span> }
              <a class="more" (click)="envItemMenu($event, e); $event.stopPropagation()" title="More">⋯</a></div>
          } @empty { <div class="mut pad">No environments yet.</div> }
        }
        @if (specs().length) {
        <div class="sec" (click)="toggleSec('s')"><span class="tw" [class.open]="secOpen('s')"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg></span><b>APIs / Specs</b><span class="n">{{ specs().length }}</span><span class="sp"></span><a class="lk" (click)="importOpen.set(true); $event.stopPropagation()" title="An OpenAPI 3 or Swagger 2 document">Import</a></div>
        @if (secOpen('s')) {
          @for (sp of specsShown(); track sp.id) {
            <div class="rn" [class.on]="viewOn() && view()?.kind === 'spec' && view()?.id === sp.id" (click)="openSpecView(sp.id)" (contextmenu)="specMenu($event, sp)" translate="no" [title]="sp.kind + (sp.version ? ' · version ' + sp.version : '') + ' · ' + sp.operations + ' operations'">
              <span class="m SPEC">API</span><span class="nm">{{ sp.name }}</span><span class="ct">{{ sp.operations }}</span>
              <a class="more" (click)="specMenu($event, sp); $event.stopPropagation()" title="More">⋯</a></div>
          }
        }
        }
        @if (mocks().length) {
        <div class="sec" (click)="toggleSec('k')"><span class="tw" [class.open]="secOpen('k')"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg></span><b>Mock Servers</b><span class="n">{{ mocks().length }}</span><span class="sp"></span></div>
        @if (secOpen('k')) {
            @for (m of mocks(); track m.collection) {
              <div class="rn" [title]="'Answers with the saved examples of ' + m.name"><span class="m MOCK">MOCK</span><span class="nm">{{ m.name }}<span class="mut"> :{{ m.port }} · {{ m.hits }} answered</span></span><a class="more" (click)="mockMenu($event, m); $event.stopPropagation()">⋯</a></div>
            }
        }
        }
        @if (monitors().length) {
        <div class="sec" (click)="toggleSec('n')"><span class="tw" [class.open]="secOpen('n')"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg></span><b>Monitors</b><span class="n">{{ monitors().length }}</span><span class="sp"></span><a class="lk" (click)="loadExtras(); $event.stopPropagation()">Refresh</a></div>
        @if (secOpen('n')) {
            @for (m of monitors(); track m.id) {
              <div class="rn" (contextmenu)="monMenu($event, m)" [title]="m.error || (m.lastRun ? 'Last run ' + m.lastRun.slice(11, 16) + ': ' + m.passed + ' passed, ' + m.failed + ' failed' : 'Not run yet')">
                <span class="mdot" [class.ok]="m.lastRun && !m.failed && !m.error" [class.bad]="m.failed || m.error" [class.off]="!m.enabled"></span>
                <span class="nm">{{ m.name }} <span class="mut">every {{ m.every }} min</span></span>
                <span class="hist">@for (h of (m.history ?? []).slice(-12); track $index) { <i [class.bad]="!h"></i> }</span>
                <a class="more" (click)="monMenu($event, m); $event.stopPropagation()">⋯</a></div>
            }
        }
        }
        <div class="sec" (click)="toggleSec('h')"><span class="tw" [class.open]="secOpen('h')"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg></span><b>History</b><span class="n">{{ history().length }}</span><span class="sp"></span>@if (secOpen('h') && history().length) { <a class="lk" (click)="clearHistory(); $event.stopPropagation()">Clear</a> }</div>
        @if (secOpen('h')) {
          @for (h of histShown(); track $index) {
            <div class="rn" (click)="openHist(h)" (contextmenu)="histMenu($event, h)" [title]="h.url + ' (right-click: Save to a Collection…)'"><span [class]="'m ' + h.request.method">{{ h.request.method === 'DELETE' ? 'DEL' : h.request.method }}</span>
              <span class="nm" translate="no">{{ shortUrl(h.url || h.request.url) }}</span><span class="st" [class.bad]="!h.status || h.status >= 400">{{ h.status || '✕' }}</span></div>
          } @empty { <div class="mut pad">Requests you send appear here.</div> }
        }
        </div>
      </div>
    </div>

    <div class="main">
      <div class="rtabs" role="tablist">
        @for (t of openTabs(); track t.key; let i = $index) {
          @let d = i === active() ? draft() : t;
          <div class="rt" role="tab" [class.on]="i === active() && !viewOn()" [attr.aria-selected]="i === active() && !viewOn()" (click)="switchTab(i); viewOn.set(false)" (auxclick)="$event.button === 1 && closeTab(i, $event)" [title]="d.req.url">
            <span [class]="'m ' + d.req.method">{{ d.req.method === 'DELETE' ? 'DEL' : d.req.method }}</span>
            <span class="nm" translate="no">{{ tabTitle(d.req) || 'Untitled Request' }}</span>
            @if (isPending(d.key)) { <span class="spin" title="Waiting for the answer"></span> }
            @if (d.dirty) { <span class="dot" title="Not saved"></span> }
            <a class="cx" (click)="closeTab(i, $event)" title="Close" aria-label="Close"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></a>
          </div>
        }
        @if (view(); as vw) {
          <div class="rt vt" role="tab" [class.on]="viewOn()" [attr.aria-selected]="viewOn()" (click)="viewOn.set(true)" (auxclick)="$event.button === 1 && closeView($event)" [title]="vw.kind === 'env' ? 'Environment' : 'API specification'">
            @if (vw.kind === 'env') { <svg class="eic" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v2H3zm0 6h18v2H3zm0 6h12v2H3z" /></svg> } @else { <span class="m SPEC">API</span> }
            <span class="nm" translate="no">{{ vw.name }}</span>
            @if (vw.kind === 'env' && envDirty()) { <span class="dot" title="Not saved"></span> }
            @if (vw.kind === 'spec' && specDirty()) { <span class="dot" title="Not saved"></span> }
            <a class="cx" (click)="closeView($event)" title="Close" aria-label="Close"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></a>
          </div>
        }
        <a class="nt" (click)="newTab(); viewOn.set(false)" title="New request">+</a>
        <span class="sp"></span>
      </div>
      <div class="rtl" aria-hidden="true"></div>
      @if (viewOn() && view(); as vw) {
      <div class="card vpanel">
        @if (vw.kind === 'env') {
          @if (envEdit(); as e) {
            <div class="vh">
              <svg class="eic big" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v2H3zm0 6h18v2H3zm0 6h12v2H3z" /></svg>
              <input class="vname" [(ngModel)]="e.name" [disabled]="e.id === 'globals'" placeholder="Environment name" aria-label="Environment name" />
              <span class="mut">{{ e.id === 'globals' ? 'used by every request' : e.id === envId() ? 'the active environment' : 'environment' }} · {{ e.vars.length }} variables</span>
              <span class="sp"></span>
              @if (e.id && e.id !== 'globals') { @if (e.id === envId()) { <button type="button" (click)="useEnv('')">Stop Using</button> } @else { <button type="button" (click)="useEnv(e.id)">Use This Environment</button> } }
              @if (e.id) { <button type="button" (click)="exportEnv(e.id)">Export…</button> }
              <button type="button" class="pri" (click)="saveEnv()" [disabled]="!envDirty()">Save</button>
              @if (e.id) { <button type="button" class="ib" (click)="envItemMenu($event, e)" title="More">⋯</button> }
            </div>
            <div class="vbody">
              <ng-container *ngTemplateOutlet="envTable; context: { $implicit: e }" />
              <div class="mut sm">Secret values are kept in the computer's credential store and never shown again. Values win in this order: local › environment › session › collection › globals.</div>
            </div>
          } @else { <div class="mut pad">Loading…</div> }
        } @else {
          @if (specView(); as sv) {
            <div class="vh">
              <span class="m SPEC big">API</span><b class="vtitle" translate="no">{{ sv.spec.name }}</b>
              <span class="mut">{{ sv.spec.kind }}@if (sv.spec.version) { · version {{ sv.spec.version }} } · {{ sv.ops.length }} operations @if (sv.spec.collection) { · collection <a class="lk" (click)="revealColl(sv.spec.collection)">{{ collName(sv.spec.collection) }}</a> }</span>
              <span class="sp"></span>
              <button type="button" (click)="syncSpec(sv.spec.id)" [title]="sv.spec.collection ? 'Add the operations the collection does not have yet (the requests already there keep their changes)' : 'Make a collection from this document'">{{ sv.spec.collection ? 'Update Collection' : 'Make a Collection' }}</button>
              <button type="button" class="rb ai" (click)="openFlow(sv.spec)" title="The AI writes a test collection from this document: create, retrieve, list, update and delete for each group, with the ids passed from step to step, and negative checks"><svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 9l1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5zM19 15l-1.25 2.75L15 19l2.75 1.25L19 23l1.25-2.75L23 19l-2.75-1.25L19 15z" /></svg><span>Generate Tests</span></button>
              <button type="button" (click)="exportSpec(sv.spec.id)">Export…</button>
              @if (specTab() === 'def') { <button type="button" class="pri" (click)="saveSpec()" [disabled]="!specDirty()">Save</button> }
              <button type="button" class="ib" (click)="specMenu($event, sv.spec)" title="More">⋯</button>
            </div>
            <div class="tabs"><a [class.on]="specTab() === 'ops'" (click)="specTab.set('ops')">Operations <i>{{ sv.ops.length }}</i></a><a [class.on]="specTab() === 'def'" (click)="specTab.set('def')">Definition</a></div>
            @if (sv.err) { <div class="err">{{ sv.err }}</div> }
            <div class="vbody">
              @if (specTab() === 'ops') {
                <table class="kv ops"><thead><tr><th>Method</th><th>Path</th><th>Name</th><th>Folder</th></tr></thead><tbody>
                  @for (o of sv.ops; track $index) { <tr><td><span [class]="'m ' + o.method">{{ o.method === 'DELETE' ? 'DEL' : o.method }}</span></td><td class="mono" translate="no">{{ o.path }}</td><td>{{ o.name }}</td><td class="mut">{{ o.folder }}</td></tr> }
                </tbody></table>
              } @else {
                <app-code-area class="ce spec" [value]="specText()" [lang]="sv.spec.format === 'json' ? 'json' : ''" (valueChange)="specText.set($event)" [minHeight]="300" label="Definition" />
              }
            </div>
          } @else { <div class="mut pad">Loading…</div> }
        }
      </div>
      } @else {
      <div class="crumb">
        @if (draft().coll) { <span class="cc" translate="no">{{ collName(draft().coll) }}{{ draft().req.folder ? ' / ' + draft().req.folder : '' }} /</span> }
        <input class="rn0" [ngModel]="draft().req.name" (ngModelChange)="setReq({ name: $event })" [attr.size]="nameSize()" placeholder="Untitled Request" spellcheck="false" translate="no" aria-label="Request name" />
        <span class="sp"></span>
        <span class="ctxl">
          <span class="sesw" title="API session: its base URL, login and variables are used. With none, the URL is sent as it is."><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7V3M15 7V3M7 7h10v5a5 5 0 0 1-10 0zM12 17v4"/></svg><app-session-select class="sess txt" [class.none]="!path()" [value]="path()" (changed)="choose($event)" [filter]="apiFilter" [allowNone]="true" noneLabel="No session (send the URL as it is)"
          placeholder="No session" title="Choose an API session" hint="Its base URL, login and variables are used. With none, the URL is sent as it is." emptyText="No API session yet: API → New API Session." /></span>
          @if (path()) { <span class="dsep">·</span><button type="button" class="hl vals" (click)="valuesMenu($event)" title="Which values of the session's variables"><span class="ht">{{ env() === 'production' ? 'Production' : sessEnvName() }} values</span><span class="cv">▾</span></button> }
          <span class="dsep">·</span>
        <button type="button" class="envb hl" (click)="envMenu($event)" [class.on]="!!envId()" title="Environment: its variables win over the session's">
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h7" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/></svg>
          <span class="ht" translate="no">{{ envName() || 'No Environment' }}</span><span class="cv">▾</span></button>
          <span class="dsep">·</span>
        <button type="button" class="ib hl" [class.on]="varsOpen()" (click)="varsOpen.set(!varsOpen()); varsOpen() && refreshVars()" title="Variables in use: see and change their values, and where they come from" aria-label="Variables"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></button>
        </span>
        <button type="button" (click)="save()" [title]="(draft().dirty ? 'Not saved - ' : '') + (draft().coll ? 'Save to the collection' : 'Save to a collection')" aria-label="Save" class="qi sv" [class.clean]="!draft().dirty"><!-- Icons8 Flat Color "download" (MIT) --><svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><g fill="#1565C0"><path d="M24 37.1L13 24h22zM20 4h8v4h-8zm0 6h8v4h-8z"/><path d="M20 16h8v11h-8zM6 40h36v4H6z"/></g></svg>@if (draft().dirty) { <i class="nsd"></i> }</button>
        <button type="button" class="qi" (click)="moreMenu($event)" title="Save As, Duplicate, Revert to Saved, Send and Download" aria-label="More"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></button>
      </div>
      <div class="bar">
        <app-combo class="meth" [class]="'meth m-' + draft().req.method" [value]="draft().req.method" (valueChange)="setMethod($event)" [options]="methodOpts" placeholder="GET" emptyText="Type a new method" name="method" label="Method" />
        <app-var-input class="url" [value]="draft().req.url" (valueChange)="kind() === 'grpc' ? setReq({ url: $event }) : setUrl($event)" (enter)="primary()" [known]="known()" [placeholder]="urlHint()" label="URL" [pathVars]="kind() === 'grpc' ? null : (draft().req.pathVars ?? [])" (pathVar)="setPathVar($event.key, $event.value)" />
        @if (kind() === 'http') {
          <div class="split-btn send">@if (busy()) { <button type="button" class="pri stop" (click)="cancelSend()" title="Stop waiting and cancel the request">Cancel</button> } @else { <button type="button" class="pri" (click)="send()" [disabled]="!draft().req.url.trim()">Send</button> }</div>
        } @else {
          <button type="button" class="pri go" [class.stop]="!!ws()" (click)="primary()" [disabled]="(busy() && !ws()) || !draft().req.url.trim()">{{ primaryLabel() }}</button>
        }
      </div>
      @if (kind() === 'grpc') {
        <div class="gbar">
          <button type="button" class="gpick" (click)="grpcMenu($event)" [title]="grpcMethods().length ? 'Choose the method' : 'Load the methods first'">
            @if (grpc().method; as m) { <b translate="no">{{ m }}</b>@if (grpcCur(); as c) { <span class="gtag">{{ grpcKindText(c) }}</span> } }
            @else { <span class="mut">{{ grpcMethods().length ? 'Choose a method' : 'No methods loaded' }}</span> }
            <span class="cv">▾</span></button>
          <button type="button" class="gload" (click)="loadGrpc()" [disabled]="grpcBusy()">{{ grpcBusy() ? 'Loading…' : 'Load Methods' }}</button>
          <span class="mut gnote">{{ grpcSource() }}</span>
          <span class="sp"></span>
          @if (grpcCur()) { <a class="lk" (click)="useGrpcExample()">Use Example Message</a> }
        </div>
        @if (grpcErr()) { <div class="gerr">{{ grpcErr() }}</div> }
      }
      <div class="chips">
        @if (sess(); as s) {
          <span class="chip s" translate="no">Session: {{ s.name }} · {{ s.apiBaseUrl }}</span>
          @if (s.apiAuth) { <span class="chip ok">🔒 Session auth: {{ authName(s.apiAuth) }}{{ token()?.held ? ' · token held, renewed by itself' : '' }}</span> }
          @if (s.apiInsecure) { <span class="chip warn">TLS: any certificate</span> } @else if (s.apiCaFile) { <span class="chip">TLS: own CA trusted</span> }
          @if (prod()) { <span class="chip bad">Production: changes (POST, PUT, PATCH, DELETE) ask first</span> }
          <button type="button" class="setb" (click)="editSession()" title="Base URL, authentication, variables and TLS of this API session">⚙ Session Settings</button>
        }
        @if (unresolved().length) { <span class="chip bad" translate="no">No value: {{ unresolved().join(', ') }}</span> }
      </div>
      <div class="split" #split [style.grid-template-rows]="reqH() ? 'minmax(90px, ' + reqH() + 'px) minmax(90px, 1fr)' : null">
        <div class="card req">
          <div class="tabs">
            @for (t of reqTabsNow(); track t.k) { <a [class.on]="reqTab() === t.k" (click)="reqTab.set(t.k); t.k === 'code' && loadCode()">{{ t.l }}@if (count(t.k); as n) { <i>{{ n }}</i> }@if (dot(t.k)) { <b class="gd"></b> }</a> }
            <span class="sp"></span>@if (kind() === 'http') { <a class="lk" (click)="openCookies()">Cookies</a> }
          </div>
          <div class="body">
            @switch (reqTab()) {
              @case ('docs') {
                <div class="docs"><div class="sh"><b>Documentation</b><span class="mut">what this request does, its parameters, examples (kept with the request; exported to Postman)</span></div>
                  <app-code-area class="ce" [value]="draft().req.description ?? ''" (valueChange)="setReq({ description: $event })" placeholder="Describe the request…" [minHeight]="140" />
                  <div class="sh"><b>Examples</b><span class="mut">saved answers - documentation, and what the collection's mock server answers (Response ⋯ → Save as Example)</span></div>
                  @for (e of draft().req.examples ?? []; track $index) {
                    <div class="exr"><span class="st" [class.bad]="e.status >= 400">{{ e.status }}</span><b>{{ e.name }}</b><span class="mut ell">{{ (e.body ?? '').slice(0, 90) }}</span><span class="sp"></span><a class="lk" (click)="delExample($index)">Remove</a></div>
                  } @empty { <div class="mut">No examples yet.</div> }
                  <div class="sh"><b>Response schema</b><span class="mut">a JSON Schema the answer's body must fit - checked after every send and in runs (Tests tab)</span></div>
                  <app-code-area class="ce" [value]="draft().req.schema ?? ''" (valueChange)="setReq({ schema: $event })" placeholder='{"type": "object", "required": ["id"], "properties": {"id": {"type": "integer"}}}' [minHeight]="90" /></div>
              }
              @case ('params') {
                <div class="sh"><b>Query Params</b><span class="sp"></span><a class="lk" (click)="toggleBulk('params')">{{ bulk() === 'params' ? 'Key-Value Edit' : 'Bulk Edit' }}</a></div>
                @if (bulk() === 'params') { <textarea class="code" [(ngModel)]="bulkText" (ngModelChange)="bulkApply('params')" placeholder="key:value, one per line; // at the start turns it off" spellcheck="false"></textarea> }
                @else {
                  <table class="kv"><thead><tr><th></th><th>Key</th><th>Value</th><th>Description</th><th></th></tr></thead><tbody>
                    @for (p of draft().req.params ?? []; track $index) {
                      <tr><td><input type="checkbox" [ngModel]="!p.off" (ngModelChange)="p.off = !$event; urlFromParams()" /></td>
                        <td><input [(ngModel)]="p.key" (ngModelChange)="urlFromParams()" spellcheck="false" placeholder="Key" /></td><td><app-var-input class="kvv" [value]="p.value" (valueChange)="p.value = $event; urlFromParams()" [known]="known()" placeholder="Value" /></td>
                        <td><input [(ngModel)]="p.desc" (ngModelChange)="touch()" placeholder="Description" /></td><td><a class="x del" title="Remove" aria-label="Remove" (click)="del(draft().req.params!, $index); urlFromParams()"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></a></td></tr>
                    }
                  </tbody></table>
                  <button type="button" class="add" (click)="add('params')">+ Add Parameter</button>
                }
                @if (draft().req.pathVars?.length) {
                  <div class="sh"><b>Path Variables</b><span class="mut">the :name parts of the URL</span></div>
                  <table class="kv"><thead><tr><th></th><th>Key</th><th>Value</th><th>Description</th><th></th></tr></thead><tbody>
                    @for (p of draft().req.pathVars!; track p.key) {
                      <tr><td></td><td class="ro" translate="no">{{ p.key }}</td><td><app-var-input class="kvv" [value]="p.value" (valueChange)="p.value = $event; touch()" [known]="known()" [placeholder]="'empty: sent as :' + p.key" /></td>
                        <td><input [(ngModel)]="p.desc" (ngModelChange)="touch()" placeholder="Description" /></td><td></td></tr>
                    }
                  </tbody></table>
                }
              }
              @case ('auth') {
                <app-api-auth [auth]="draft().req.auth ?? ''" [data]="draft().req.authData" [inherit]="inheritText()" [known]="known()" (changed)="setReq({ auth: $event.auth, authData: $event.authData })" />
              }
              @case ('headers') {
                <div class="sh"><b>Headers</b>
                  <a class="hid" (click)="showHidden.set(!showHidden())" [title]="showHidden() ? 'Hide the headers Termwright adds' : 'Show the headers Termwright adds'">
                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2" fill="currentColor"/>@if (!showHidden()) { <path d="M2.5 13.5l11-11" stroke="currentColor" stroke-width="1.3"/> }</svg>
                    {{ showHidden() ? 'Hide auto-generated headers' : autoHeaders().length + ' hidden' }}</a>
                  <span class="sp"></span><a class="lk" (click)="toggleBulk('headers')">{{ bulk() === 'headers' ? 'Key-Value Edit' : 'Bulk Edit' }}</a><a class="lk" (click)="presetMenu($event)">Presets ▾</a></div>
                @if (bulk() === 'headers') { <textarea class="code" [(ngModel)]="bulkText" (ngModelChange)="bulkApply('headers')" placeholder="Header-Name: value, one per line; // at the start turns it off" spellcheck="false"></textarea> }
                @else {
                  <table class="kv"><thead><tr><th></th><th>Key</th><th>Value</th><th>Description</th><th></th></tr></thead><tbody>
                    @if (showHidden()) { @for (h of autoHeaders(); track h.key) { <tr class="auto"><td></td><td>{{ h.key }}</td><td>{{ h.value }}</td><td>{{ h.desc }}</td><td></td></tr> } }
                    @for (p of draft().req.headers ?? []; track $index) {
                      <tr><td><input type="checkbox" [ngModel]="!p.off" (ngModelChange)="p.off = !$event; touch()" /></td>
                        <td><app-combo class="hc" [value]="p.key" (valueChange)="p.key = $event; touch()" [options]="keyOpts(p.key)" placeholder="Key" emptyText="All common headers are used - type any name" [name]="'hk' + $index" /></td>
                        <td><app-combo class="hc" [value]="p.value" (valueChange)="p.value = $event; touch()" [options]="valueOpts(p.key)" placeholder="Value" emptyText="Type the value" [name]="'hv' + $index" /></td>
                        <td><input [(ngModel)]="p.desc" (ngModelChange)="touch()" placeholder="Description" /></td><td><a class="x del" title="Remove" aria-label="Remove" (click)="del(draft().req.headers!, $index)"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></a></td></tr>
                    }
                  </tbody></table>
                  <button type="button" class="add" (click)="add('headers')">+ Add Header</button>
                }
              }
              @case ('body') {
                @if (kind() === 'ws') {
                  <div class="pane" (keydown)="wsKey($event)">
                    <div class="sh"><b>Message</b><span class="mut">{{ '{{variables}}' }} are filled in when it is sent</span><span class="sp"></span>
                      <label class="chk"><input type="checkbox" [(ngModel)]="wsBinary" /> Binary (base64)</label></div>
                    <app-code-area class="ce grow" [value]="draft().req.body?.raw ?? ''" (valueChange)="setBody({ mode: 'text', raw: $event })" placeholder='{ "op": "subscribe", "topic": "alarms" }' [minHeight]="120" />
                    <div class="acts"><button type="button" class="pri" (click)="wsSend()" [disabled]="!ws() || !draft().req.body?.raw?.trim()">Send Message</button>
                      <button type="button" (click)="wsPing()" [disabled]="!ws()">Ping</button>
                      <span class="mut">{{ ws() ? 'Ctrl+Enter sends' : 'Connect first, then send messages' }}</span></div>
                  </div>
                } @else if (kind() === 'grpc') {
                  <div class="pane">
                    <div class="sh"><b>Message</b><span class="mut" translate="no">{{ grpcCur() ? 'JSON · ' + grpcCur()!.input : 'JSON' }}</span>
                      @if (grpcCur()?.clientStream) { <span class="mut">· a JSON array of messages, or one message per line</span> }
                      <span class="sp"></span><a class="lk" (click)="beautify()">Beautify</a></div>
                    <app-code-area class="ce grow" [value]="draft().req.body?.raw ?? ''" (valueChange)="setBody({ mode: 'json', raw: $event })" placeholder="{ }" [minHeight]="120" />
                  </div>
                } @else {
                <div class="modes">
                  @for (m of bodyKinds; track m.v) { <label><input type="radio" name="bm" [checked]="bodyKind() === m.v" (change)="setKind(m.v)" /> {{ m.l }}</label> }
                  @if (bodyKind() === 'raw') { <a class="lk lang" (click)="langMenu($event)">{{ rawLabel() }} ▾</a> }
                  <span class="sp"></span>
                  @if (draft().req.body?.mode === 'json') { <a class="lk" (click)="beautify()">Beautify</a> }
                </div>
                @switch (bodyKind()) {
                  @case ('') { <div class="mut pad">This request does not have a body.</div> }
                  @case ('urlencoded') {
                    <table class="kv"><thead><tr><th></th><th>Key</th><th>Value</th><th>Description</th><th></th></tr></thead><tbody>@for (p of draft().req.body!.form ?? []; track $index) {
                      <tr><td><input type="checkbox" [ngModel]="!p.off" (ngModelChange)="p.off = !$event; touch()" /></td><td><input [(ngModel)]="p.key" (ngModelChange)="touch()" placeholder="Key" /></td><td><input [(ngModel)]="p.value" (ngModelChange)="touch()" placeholder="Value" /></td>
                        <td><input [(ngModel)]="p.desc" (ngModelChange)="touch()" placeholder="Description" /></td><td><a class="x del" title="Remove" aria-label="Remove" (click)="del(draft().req.body!.form!, $index)"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></a></td></tr>
                    }</tbody></table><button type="button" class="add" (click)="addForm()">+ Add Field</button>
                  }
                  @case ('form') {
                    <table class="kv"><thead><tr><th></th><th>Key</th><th></th><th>Value</th><th>Description</th><th></th></tr></thead><tbody>@for (p of draft().req.body!.form ?? []; track $index) {
                      <tr><td><input type="checkbox" [ngModel]="!p.off" (ngModelChange)="p.off = !$event; touch()" /></td><td><input [(ngModel)]="p.key" (ngModelChange)="touch()" placeholder="Key" /></td>
                        <td class="ty"><a class="tyb" (click)="p.type = p.type === 'file' ? '' : 'file'; touch()" title="Text or File">{{ p.type === 'file' ? 'File' : 'Text' }} ▾</a></td>
                        <td>@if (p.type === 'file') { <div class="fr"><input [(ngModel)]="p.value" (ngModelChange)="touch()" placeholder="/path/to/file" /><button type="button" (click)="pickFile(p)">Choose…</button></div> }
                          @else { <input [(ngModel)]="p.value" (ngModelChange)="touch()" placeholder="Value" /> }</td>
                        <td><input [(ngModel)]="p.desc" (ngModelChange)="touch()" placeholder="Description" /></td><td><a class="x del" title="Remove" aria-label="Remove" (click)="del(draft().req.body!.form!, $index)"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></a></td></tr>
                    }</tbody></table><button type="button" class="add" (click)="addForm()">+ Add Field</button>
                  }
                  @case ('binary') {
                    <div class="bin"><input [ngModel]="draft().req.body?.file" (ngModelChange)="setBody({ file: $event })" placeholder="/path/to/file (sent as it is)" spellcheck="false" />
                      <button type="button" (click)="pickBinary()">Choose File…</button></div>
                  }
                  @case ('graphql') {
                    <div class="gq"><div><div class="sub0">Query</div><app-code-area class="ce" [value]="draft().req.body!.raw ?? ''" (valueChange)="setBody({ raw: $event })" placeholder="query { … }" /></div>
                      <div><div class="sub0">GraphQL Variables</div><app-code-area class="ce" [value]="draft().req.body!.graphqlVars ?? ''" (valueChange)="setBody({ graphqlVars: $event })" placeholder="{ }" /></div></div>
                  }
                  @default { <app-code-area class="ce pad3" [value]="draft().req.body?.raw ?? ''" [lang]="draft().req.body?.mode ?? ''" [menuExtra]="textMenu" (valueChange)="setBody({ raw: $event })" [minHeight]="140" /> }
                }
                }
              }
              @case ('grpc') {
                <div class="sets">
                  <div class="st"><div><b>Schema</b><div class="mut">Where the methods and message types come from.</div></div>
                    <div class="seg"><a [class.on]="!grpcUsesProto()" (click)="setGrpc({ proto: undefined, importPaths: undefined })">Server reflection</a><a [class.on]="grpcUsesProto()" (click)="!grpcUsesProto() && setGrpc({ proto: '' })">.proto files</a></div></div>
                  @if (grpcUsesProto()) {
                    <div class="st"><div><b>.proto files</b><div class="mut">Separated by ";". Imports are looked up beside them and in the import paths; google/protobuf types are built in.</div>
                      <div class="fr"><input [ngModel]="grpc().proto ?? ''" (ngModelChange)="setGrpc({ proto: $event })" placeholder="/path/to/service.proto" spellcheck="false" translate="no" /><button type="button" (click)="addProto()">Browse…</button></div></div></div>
                    <div class="st"><div><b>Import paths</b><div class="mut">Folders where imported files are looked up (optional).</div>
                      <div class="fr"><input [ngModel]="grpc().importPaths ?? ''" (ngModelChange)="setGrpc({ importPaths: $event || undefined })" placeholder="/path/to/protos" spellcheck="false" translate="no" /><button type="button" (click)="addImportPath()">Browse…</button></div></div></div>
                  } @else {
                    <div class="st"><div><div class="mut">The server lists its services (gRPC server reflection must be on). Use .proto files when it is not.</div></div></div>
                  }
                  <div class="st"><div><b>TLS</b><div class="mut">Auto: TLS for grpcs:// and port 443, plain HTTP/2 otherwise. The certificate check follows the session (Settings for a request).</div></div>
                    <select class="fs" [ngModel]="grpc().tls ?? ''" (ngModelChange)="setGrpc({ tls: $event || undefined })"><option value="">Auto</option><option value="on">On</option><option value="off">Off</option></select></div>
                  @for (w of grpcWarn(); track $index) { <div class="mut gwarn">⚠ {{ w }}</div> }
                </div>
              }
              @case ('scripts') {
                <div class="scr">
                  <div class="sl">
                    <a [class.on]="scriptTab() === 'pre'" (click)="scriptTab.set('pre')">Before request @if (draft().req.preScript?.trim()) { <b class="gd"></b> }</a>
                    <a [class.on]="scriptTab() === 'post'" (click)="scriptTab.set('post')">After response @if (draft().req.tests?.trim()) { <b class="gd"></b> }</a>
                  </div>
                  <div class="se">
                    <div class="aiw"><span class="ai-ic">✦</span>
                      <input [(ngModel)]="aiAskText" (keydown.enter)="writeWithAI()" [disabled]="aiBusy()" [placeholder]="scriptTab() === 'pre' ? 'Describe the script, e.g. log in and keep the token in {{token}}' : 'Describe the tests, e.g. every port of 1:1-1:4 is UP and the answer is under 300 ms'" />
                      <button type="button" (click)="writeWithAI()" [disabled]="aiBusy() || !aiAskText.trim()">{{ aiBusy() ? 'Writing…' : 'Write with AI' }}</button></div>
                    @if (aiNote()) { <div class="mut pad0">{{ aiNote() }}</div> }
                    <div class="sh"><span class="mut">{{ scriptTab() === 'pre' ? 'Runs before the request is sent (pm.variables.set, pm.sendRequest, pm.execution.skipRequest).' : 'Runs on the answer (pm.test, pm.expect, pm.response, postman.setNextRequest).' }}</span>
                      <span class="sp"></span><a class="lk" (click)="snippetMenu($event)">Snippets ▾</a></div>
                    @if (scriptTab() === 'pre') { <app-code-area class="ce" [value]="draft().req.preScript ?? ''" (valueChange)="setReq({ preScript: $event })" placeholder="pm.variables.set('id', 10);" [minHeight]="160" /> }
                    @else { <app-code-area class="ce" [value]="draft().req.tests ?? ''" (valueChange)="setReq({ tests: $event })" placeholder="pm.test('ok', () => pm.response.to.have.status(200));" [minHeight]="160" /> }
                    @if (collScript()) { <div class="mut pad0">The collection's {{ scriptTab() === 'pre' ? 'pre-request script' : 'tests' }} run first (Edit Collection → Scripts).</div> }
                  </div>
                </div>
              }
              @case ('settings') {
                <div class="sets">
                  <div class="st"><div><b>HTTP version</b><div class="mut">The HTTP version to send the request with.</div></div>
                    <select class="fs" [ngModel]="st().httpVersion || ''" (ngModelChange)="setSt({ httpVersion: $event })"><option value="">Auto</option><option value="1.1">HTTP/1.x</option><option value="2">HTTP/2</option></select></div>
                  <div class="st"><div><b>SSL certificate verification</b><div class="mut">Check the server's certificate; when it fails the request is stopped. Default: the session's choice ({{ sess()?.apiInsecure ? 'off' : 'on' }}).</div></div>
                    <select class="fs" [ngModel]="st().verify || ''" (ngModelChange)="setSt({ verify: $event })"><option value="">Session's</option><option value="on">On</option><option value="off">Off</option></select></div>
                  @for (o of settingToggles; track o.k) {
                    <div class="st"><div><b>{{ o.l }}</b><div class="mut">{{ o.d }}</div></div>
                      <label class="sw"><input type="checkbox" [ngModel]="isOn(o)" (ngModelChange)="flip(o, $event)" /><span></span>{{ isOn(o) ? 'ON' : 'OFF' }}</label></div>
                  }
                  <div class="st"><div><b>Maximum number of redirects</b><div class="mut">Redirects followed before the request stops (default 10).</div></div>
                    <input type="number" min="0" class="num" [ngModel]="st().maxRedirects || ''" (ngModelChange)="setSt({ maxRedirects: +$event || undefined })" placeholder="10" /></div>
                  <div class="st"><div><b>Request timeout (ms)</b><div class="mut">How long to wait for the answer (default 30000).</div></div>
                    <input type="number" min="0" class="num" [ngModel]="st().timeoutMs || ''" (ngModelChange)="setSt({ timeoutMs: +$event || undefined })" placeholder="30000" /></div>
                </div>
              }
              @case ('code') {
                <div class="modes"><select class="fs" [ngModel]="lang()" (ngModelChange)="lang.set($event); loadCode()">@for (l of langsNow(); track l.v) { <option [value]="l.v">{{ l.l }}</option> }</select>
                  <a class="lk" (click)="copy(code())">Copy</a>
                  @if (lang() === 'curl') { <a class="lk" (click)="pasteCode()" title="Paste a cURL command from the clipboard and use it as this request">Paste cURL</a>@if (codeDirty()) { <a class="lk" (click)="applyCurl()" title="Use the edited command as this request">Apply to request</a> } }
                  <span class="mut">@if (codeDirty()) { Edited - Apply to request to use it. } @else if (lang() === 'curl') { Secrets are environment variables in the code, never written out. You can edit it or paste another cURL command. } @else { Secrets are environment variables in the code, never written out. }</span></div>
                @if (lang() === 'curl') { <textarea class="out curl" translate="no" spellcheck="false" [ngModel]="code()" (ngModelChange)="code.set($event); codeDirty.set(true)" (paste)="onCodePaste()"></textarea> }
                @else { <pre class="out" translate="no">{{ code() }}</pre> }
              }
            }
          </div>
        </div>
        @if (busy() || barBack()) { <div class="pbar" [class.back]="barBack()" aria-hidden="true"><i></i></div> }
        <div class="vgrip" (mousedown)="vgripDown($event, split)" (dblclick)="setReqH(0)" title="Drag to share the height between request and response (double-click: back to the usual)" role="separator" aria-orientation="horizontal"></div>
        <div class="card res">
          @if (kind() === 'ws') {
          <div class="tabs">
            <b class="rh">Messages</b><span class="cnt">{{ wsLog().length }}</span>
            <input class="wsf" [(ngModel)]="wsFilter" placeholder="Filter" spellcheck="false" aria-label="Filter messages" />
            <span class="sp"></span>
            @if (ws()) { <span class="state on"><i></i>Connected · {{ wsUptime() }}</span> } @else { <span class="state">Not connected</span> }
            <button type="button" class="clr" (click)="wsClear()" [disabled]="!wsLog().length">Clear</button>
          </div>
          <div class="body wsl" translate="no">
            @for (m of wsShown(); track $index) {
              <div class="wm" [class]="'wm ' + m.dir" [class.open]="wsOpen() === $index" (click)="wsOpen.set(wsOpen() === $index ? -1 : $index)">
                <span class="ar">{{ m.dir === 'sent' ? '↑' : m.dir === 'received' ? '↓' : m.dir === 'error' ? '!' : '•' }}</span>
                <span class="tx">{{ m.binary ? '[binary ' + size(m.size) + '] ' + m.text : m.text }}</span>
                <span class="tm">{{ wsTime(m.at) }}</span><span class="sz">{{ m.size ? size(m.size) : '' }}</span>
              </div>
              @if (wsOpen() === $index) { <div class="wd"><pre>{{ wsPretty(m) }}</pre><a class="lk" (click)="copy(m.text); $event.stopPropagation()">Copy</a></div> }
            } @empty { <div class="empty">{{ wsLog().length ? 'No message matches the filter.' : 'Connect to open the WebSocket. Messages sent and received appear here.' }}</div> }
          </div>
          } @else {
          <div class="tabs rbar">
            <b class="rh">Response</b>
            @for (t of resTabsNow(); track t.k) { <a [class.on]="resTab() === t.k" (click)="resTab.set(t.k)">{{ t.l }}@if (resCount(t.k); as n) { <i [class.bad]="t.k === 'tests' && failed() > 0">{{ n }}</i> }</a> }
            <span class="sp"></span>
            @if (res(); as r) {
              <span class="rmeta">
                @if (r.status) { <span class="stat" [class.ok]="r.status < 300" [class.wn]="r.status >= 300 && r.status < 400" [class.bad]="r.status >= 400" [title]="r.statusText">{{ r.statusText }}</span><span class="sep">•</span> }
                <span title="Time">{{ r.ms }} ms</span><span class="sep">•</span><span title="Size">{{ size(r.size) }}</span>
              </span>
              @if (resTab() === 'body') {
                <button type="button" class="mono-btn" [class.on]="mono()" (click)="toggleMono()" [attr.aria-pressed]="mono()"
                  [title]="mono() ? 'Monochrome on: plain black text (light theme) or white (dark theme). Click for colours.' : 'Monochrome: show the body in plain black (light theme) or white (dark theme) instead of colours'">
                  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 1.8a6.2 6.2 0 0 1 0 12.4z" fill="currentColor" /></svg>
                </button>
                <select class="fs pretty" [ngModel]="pretty() ? 'p' : 'r'" (ngModelChange)="pretty.set($event === 'p')"><option value="p">Pretty</option><option value="r">Raw</option></select>
              }
              <span class="rtools">
              <button type="button" class="rb" [class.on]="netOpen()" (click)="netOpen.set(!netOpen()); loadOpen.set(false)" title="Network: the addresses, TLS and certificate, and the time of each step"><svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 22h8v-7h-3v-4h-5V9h3V2H8v7h3v2H6v4H3v7h8v-7H8v-2h8v2h-3z" /></svg><span>Network</span></button>
              <button type="button" class="rb" [class.on]="loadOpen()" (click)="loadOpen.set(!loadOpen()); netOpen.set(false)" title="Load test: send this request many times and see the latency"><svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.38 8.57l-1.23 1.85a8 8 0 0 1-.22 7.58H5.07A8 8 0 0 1 15.58 6.85l1.85-1.23A10 10 0 0 0 3.35 19a2 2 0 0 0 1.72 1h13.85a2 2 0 0 0 1.74-1 10 10 0 0 0-.27-10.44zm-9.79 6.84a2 2 0 0 0 2.83 0l5.66-8.49-8.49 5.66a2 2 0 0 0 0 2.83z" /></svg><span>Load test</span></button>
              <button type="button" class="rb" (click)="saveResMenu($event)" title="Save the response"><svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" /></svg><span>Save Response</span><svg class="mc" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5z" /></svg></button>
              <button type="button" class="rb ai" (click)="genTests()" [disabled]="aiBusy()" title="The AI writes tests for this request from its last response and puts them in its Tests script"><svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 9l1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5zM19 15l-1.25 2.75L15 19l2.75 1.25L19 23l1.25-2.75L23 19l-2.75-1.25L19 15z" /></svg><span>{{ genBusy() ? 'Writing tests…' : 'Generate Tests' }}</span></button>
              <button type="button" class="rb icon" (click)="resMenu($event)" title="More" aria-label="More"><svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" /></svg></button>
              </span>
            }
          </div>
          <div class="body">
            @if (netOpen() && res(); as r) {
              <div class="npw"><div class="npop" role="dialog" aria-label="Network">
                <div class="nh"><b>Network</b><span class="sp"></span><button type="button" class="ib" (click)="netOpen.set(false)" aria-label="Close">✕</button></div>
                <table class="kv">
                  <tr><td>Remote address</td><td>{{ r.net?.remote || '—' }}</td></tr>
                  <tr><td>Local address</td><td>{{ r.net?.local || '—' }}@if (r.net?.reused) { <span class="mut"> (connection reused)</span> }</td></tr>
                  <tr><td>Protocol</td><td>{{ r.proto || '—' }}</td></tr>
                  @if (r.net?.tls) {
                    <tr><td>TLS</td><td>{{ r.net?.tls }} · {{ r.net?.cipher }}</td></tr>
                    <tr><td>Certificate</td><td>{{ r.net?.certSubject || '—' }} <span class="mut">issued by {{ r.net?.certIssuer || '—' }}</span></td></tr>
                    <tr><td>Valid until</td><td [class.bad]="certSoon(r)">{{ r.net?.certExpires?.slice(0, 10) }}</td></tr>
                  } @else { <tr><td>TLS</td><td class="mut">not used (HTTP)</td></tr> }
                  @for (p of phases(r); track p.l) { <tr><td>{{ p.l }}</td><td>{{ p.v.toFixed(1) }} ms</td></tr> }
                </table>
              </div></div>
            }
            @if (loadOpen()) {
              <div class="npw"><div class="npop load" role="dialog" aria-label="Load test">
                <div class="nh"><b>Load test</b><span class="mut">{{ draft().req.method }} {{ shortUrl(draft().req.url) }}</span><span class="sp"></span><button type="button" class="ib" (click)="loadOpen.set(false)" aria-label="Close">✕</button></div>
                <div class="lrow">
                  <label>Requests <input type="number" min="1" max="100000" [(ngModel)]="loadCount" [disabled]="loadRunning()" /></label>
                  <label>At once <input type="number" min="1" max="200" [(ngModel)]="loadPar" [disabled]="loadRunning()" /></label>
                  @if (loadRunning()) { <button type="button" (click)="stopLoad()">Stop</button> } @else { <button type="button" class="primary" (click)="runLoad()" [disabled]="!draft().req.url.trim()">Run</button> }
                </div>
                <div class="mut sm">Sent as it is now, without its scripts and not kept in the history. A Production session's changes are refused.</div>
                @if (loadStats(); as ls) {
                  <div class="lbar"><i [style.width.%]="ls.total ? ls.done * 100 / ls.total : 0"></i></div>
                  <div class="lst">
                    <span><b>{{ ls.done }}</b>/{{ ls.total }} done</span><span [class.bad]="ls.errors > 0"><b>{{ ls.errors }}</b> errors</span>
                    <span>avg <b>{{ ls.avg.toFixed(0) }}</b> ms</span><span>p50 <b>{{ ls.p50.toFixed(0) }}</b></span><span>p95 <b>{{ ls.p95.toFixed(0) }}</b></span><span>p99 <b>{{ ls.p99.toFixed(0) }}</b></span>
                    <span>min {{ ls.min.toFixed(0) }} · max {{ ls.max.toFixed(0) }}</span><span><b>{{ ls.rps.toFixed(1) }}</b> req/s</span>
                  </div>
                  <svg class="spark" viewBox="0 0 300 50" preserveAspectRatio="none" aria-label="Latency of the last requests"><polyline [attr.points]="sparkPts(ls.series)" /></svg>
                  <div class="mut sm">@for (c of keys(ls.codes); track c) { <code>{{ c }}</code> × {{ ls.codes[c] }}&nbsp; } @if (ls.firstErr) { · first error: {{ ls.firstErr }} } @if (ls.stopped) { · stopped }</div>
                }
              </div></div>
            }
            @if (res(); as r) {
              @if (r.error) { <div class="err">{{ r.error }}
                @if (certErr(r.error) && st().verify !== 'off') { <div class="errfix"><button type="button" class="rb" (click)="sendNoVerify()">Send Without Checking the Certificate</button>
                  <span>Lab devices often have a self-signed certificate (Postman does not check it unless asked). This turns the check off for this request - Settings → SSL certificate verification; Save keeps it.</span></div> }</div> }
              @if (r.skipped) { <div class="mut pad">The pre-request script skipped this request (pm.execution.skipRequest).</div> }
              @switch (resTab()) {
                @case ('body') {
                  @if (r.base64) { <div class="mut pad">Binary answer ({{ size(r.size) }}, {{ r.contentType }}). Use ⋯ → Save Response to File.</div> }
                  @else if (pretty() && isJson(r)) { <pre class="out json" [class.mono]="mono()" translate="no" [innerHTML]="jsonHtml()" (contextmenu)="resTextMenu($event)"></pre> }
                  @else { <pre class="out" [class.mono]="mono()" translate="no" (contextmenu)="resTextMenu($event)">{{ r.body }}</pre> }
                  @if (r.truncated) { <div class="mut pad">Only the first 5 MB are shown.</div> }
                }
                @case ('headers') { <table class="kv ro" translate="no"><tbody>@for (h of r.headers; track $index) { <tr><td>{{ h.key }}</td><td>{{ h.value }}</td></tr> }</tbody></table> }
                @case ('cookies') {
                  <table class="kv ro" translate="no"><thead><tr><th>Name</th><th>Value</th><th>Domain</th><th>Path</th><th>Expires</th></tr></thead><tbody>
                    @for (c of r.cookies ?? []; track $index) { <tr><td>{{ c.name }}</td><td>{{ c.value }}</td><td>{{ c.domain }}</td><td>{{ c.path }}</td><td>{{ c.expires }}</td></tr> }</tbody></table>
                  @if (!r.cookies?.length) { <div class="mut pad">No cookies set. Cookies are kept per session for the next requests (Cookies above the request).</div> }
                }
                @case ('tests') {
                  @for (t of r.tests ?? []; track $index) { <div class="tr" [class.bad]="!t.pass"><b>{{ t.pass ? '✓ PASS' : '✕ FAIL' }}</b> {{ t.name }}@if (t.error) { <span class="mut"> — {{ t.error }}</span> }</div> }
                  @empty { <div class="mut pad gt">No tests for this request. Write some in its Scripts tab (After response), or let the AI write them from this response.
                    <button type="button" class="rb ai" (click)="genTests()" [disabled]="aiBusy()"><svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 9l1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5zM19 15l-1.25 2.75L15 19l2.75 1.25L19 23l1.25-2.75L23 19l-2.75-1.25L19 15z" /></svg><span>{{ genBusy() ? 'Writing tests…' : 'Generate Tests' }}</span></button></div> }
                  @if (genNote()) { <div class="sub">{{ genNote() }} @if (!busy()) { <button type="button" class="rb" (click)="send()">Send to run them</button> } <a (click)="reqTab.set('scripts'); scriptTab.set('post')">Show the script</a></div> }
                  @if (r.tests?.length && testsNotRun(r); as nr) { <div class="sub mut">{{ nr }} more {{ nr === 1 ? 'test is' : 'tests are' }} in the script but did not run: inside an if / else, they run only in that case (for example only on a successful answer).</div> }
                  @if (r.vars && keys(r.vars).length) { <div class="sub">Variables set: @for (k of keys(r.vars); track k) { <code>{{ k }}</code> } </div> }
                  @if (r.envSet && keys(r.envSet).length) { <div class="sub">Kept in the environment: @for (k of keys(r.envSet); track k) { <code>{{ k }}</code> } </div> }
                  @if (r.collSet && keys(r.collSet).length) { <div class="sub">Kept in the collection: @for (k of keys(r.collSet); track k) { <code>{{ k }}</code> } </div> }
                  @if (r.logs?.length) { <div class="sub">Console</div><pre class="out small">{{ r.logs!.join('\\n') }}</pre> }
                }
                @case ('timeline') {
                  <div class="tl2">
                    @for (p of phases(r); track p.l) { <div class="ph"><span>{{ p.l }}</span><span class="bar2"><i [style.width.%]="p.w"></i></span><span class="mut">{{ p.v.toFixed(1) }} ms</span></div> }
                  </div>
                  <div class="sub" translate="no">{{ r.method }} {{ r.url }}{{ r.proto ? ' · ' + r.proto : '' }}</div>
                  <table class="kv ro" translate="no"><tbody>@for (h of r.reqHeaders; track $index) { <tr><td>{{ h.key }}</td><td>{{ h.value }}</td></tr> }</tbody></table>
                  @if (r.reqBody) { <pre class="out small" translate="no">{{ r.reqBody }}</pre> }
                }
              }
            } @else if (kind() === 'grpc') { <div class="empty">Type the server address (host:port), Load Methods, choose one and press Invoke.<br />Methods come from the server's reflection, or from .proto files in Service Definition.</div> }
            @else if (resTab() === 'tests' && (genBusy() || genNote() || draft().req.url.trim())) {
              <div class="mut pad gt">@if (genBusy()) { The AI is writing tests for {{ draft().req.method }} {{ shortUrl(draft().req.url) }}… } @else if (draft().req.tests?.trim()) { This request has tests (Scripts → After response); Send it to run them. } @else { No tests for this request yet. Let the AI write them (better after you Send it once, so it sees the answer), or write some in its Scripts tab. }
                @if (!genBusy()) { <button type="button" class="rb ai" (click)="genTests()" [disabled]="aiBusy()"><svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 9l1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5zM19 15l-1.25 2.75L15 19l2.75 1.25L19 23l1.25-2.75L23 19l-2.75-1.25L19 15z" /></svg><span>Generate Tests</span></button> }</div>
              @if (genNote()) { <div class="sub">{{ genNote() }} @if (!busy()) { <button type="button" class="rb" (click)="send()">Send to run them</button> } <a (click)="reqTab.set('scripts'); scriptTab.set('post')">Show the script</a></div> }
            }
            @else if (busy()) { <div class="empty sending">Sending {{ draft().req.method }} {{ shortUrl(draft().req.url) }}… {{ elapsed() }} s<br /><button type="button" class="rb" (click)="cancelSend()">Cancel</button></div> }
            @else { <div class="empty">Choose an API session or an environment, type a URL and press Send (or Enter).<br />Import a Postman collection or environment, an OpenAPI / Swagger document or cURL commands with Import.</div> }
          </div>
          }
        </div>
      </div>
      <div class="con" [class.open]="consoleOpen()">
        <div class="conh" (click)="consoleOpen.set(!consoleOpen())"><b>Console</b><span class="mut">{{ consoleLog().length }} requests</span><span class="sp"></span>
          @if (consoleOpen() && consoleLog().length) { <a class="lk" (click)="consoleLog.set([]); $event.stopPropagation()">Clear</a> }<span class="mut">{{ consoleOpen() ? '▾' : '▴' }}</span></div>
        @if (consoleOpen()) {
          <div class="conb">
            @for (c of consoleLog(); track $index) {
              <div class="cl" (click)="c.open = !c.open" [class.bad]="!c.status || c.status >= 400">
                <span class="mut">{{ c.at }}</span><span [class]="'m ' + c.method">{{ c.method }}</span><span class="u" translate="no">{{ c.url }}</span><span class="stt">{{ c.status || c.error || '✕' }}</span><span class="mut">{{ c.ms }} ms</span></div>
              @if (c.open) {
                <div class="cd" translate="no">
                  @for (l of c.logs; track $index) { <div class="lg">› {{ l }}</div> }
                  <div class="sub">Request headers</div>@for (h of c.reqHeaders; track $index) { <div><b>{{ h.key }}:</b> {{ h.value }}</div> }
                  @if (c.reqBody) { <div class="sub">Request body</div><pre>{{ c.reqBody }}</pre> }
                  <div class="sub">Response headers</div>@for (h of c.resHeaders; track $index) { <div><b>{{ h.key }}:</b> {{ h.value }}</div> }
                </div>
              }
            } @empty { <div class="mut pad">Every request sent from this tab is logged here with its console.log lines.</div> }
          </div>
        }
      </div>
      }
    </div>

    @if (varsOpen()) {
      <div class="card varp" [style.margin-top.px]="varAlign().top">
        <div class="vgrip2" (mousedown)="varsGripDown($event)" (dblclick)="setVarsW(340)" title="Drag to change the width (double-click: back to the usual)" role="separator" aria-orientation="vertical"></div>
        <div class="ch" [style.height.px]="varAlign().h1"><b>Variables in request</b><span class="sp"></span><a class="vx" (click)="varsOpen.set(false)" title="Close" aria-label="Close"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></a></div>
        <div class="vl">
          <div class="vused" [style.min-height.px]="varAlign().h2">
          @for (n of usedVars(); track n) {
            @let v = varOf(n);
            <div class="vr" [class.no]="!v">
              <span class="vn" translate="no">{{ n }}</span>
              @if (v) { <span class="vv" translate="no">{{ v.secret ? '••••••••' : v.value }}</span><span class="vs">{{ v.source }}</span> }
              @else { <input class="vv" placeholder="Enter value" (input)="typeLocal(n, $any($event.target).value)" (change)="setLocal(n, $any($event.target).value)" (keydown.enter)="setLocal(n, $any($event.target).value)" title="Used by this tab's requests until you close it" /> }
            </div>
          } @empty { <div class="mut pad vnone" [style.height.px]="varAlign().h2b">This request uses no {{ '{{variables}}' }}.</div> }
          </div>
          <div class="vh" [style.height.px]="varAlign().h3">All variables</div>
          @for (g of varGroups(); track g.src) {
            <div class="vg"><span class="badge" [class]="'badge s-' + g.src">{{ g.src[0].toUpperCase() }}</span> {{ srcName(g.src) }}</div>
            @for (v of g.vars; track v.name) { <div class="vr"><span class="vn" translate="no">{{ v.name }}</span><span class="vv" translate="no">{{ v.secret ? '••••••••' : v.value }}</span></div> }
          }
          <div class="mut pad">Values win in this order: local (set by scripts in this tab) › environment › session › collection › globals. <a class="lk" (click)="openEnvs()">Environments…</a></div>
        </div>
      </div>
    }

    @if (flow(); as f) {
      <div class="ov"><div class="dlg flowd" (keydown.escape)="!f.running && flow.set(null)">
        <h3>Generate Tests from {{ f.spec.name }}</h3>
        <div class="mut">The AI writes a test collection, one folder per group: create a resource, retrieve it, list it, update it and check the change, delete it and check it is gone, plus negative checks - the ids passed from step to step. Run it with the collection runner. Only the operations of each group and the schemas they use are sent to the AI.</div>
        <div class="ftags">
          <div class="fh"><b>Groups</b><span class="sp"></span>@if (!f.running && !f.done) { <a class="lk" (click)="flowAll(true)">All</a><a class="lk" (click)="flowAll(false)">None</a> }</div>
          @for (t of f.tags; track t.tag) {
            <label class="ftag"><input type="checkbox" [(ngModel)]="t.on" [disabled]="f.running || f.done" /><span translate="no">{{ t.tag || 'Operations without a tag' }}</span><span class="mut">{{ t.operations }} operations</span><span class="sp"></span>
              @switch (t.state) { @case ('run') { <span class="mut">writing…</span> } @case ('ok') { <span class="okc">✓ {{ t.n }} requests</span> } @case ('err') { <span class="bad" [title]="t.err">✕ {{ t.err }}</span> } }</label>
          }
        </div>
        <label>Also (optional)<input [(ngModel)]="f.extra" [disabled]="f.running || f.done" placeholder="e.g. use VLAN ids 3000-3010; the tenant header is X-Tenant: lab" /></label>
        <label>Collection name<input [(ngModel)]="f.name" [disabled]="f.running || f.done" /></label>
        @if (f.saved) { <div class="okc">Saved the collection {{ f.saved.name }} ({{ f.saved.requests.length }} requests).</div> }
        <div class="btns"><span class="sp"></span>
          @if (f.saved) { <button type="button" (click)="flowOpen(f.saved)">Show It</button><button type="button" class="pri" (click)="flowRun(f.saved)">Run It Now…</button> }
          @else {
            <button type="button" (click)="flow.set(null)" [disabled]="f.running">Cancel</button>
            <button type="button" class="pri" (click)="runFlow()" [disabled]="f.running || !flowCount()">{{ f.running ? 'Writing ' + f.at + '/' + flowCount() + '…' : 'Generate ' + flowCount() + ' Groups' }}</button>
          }
        </div>
      </div></div>
    }
    <ng-template #envTable let-e>
              <table class="kv envt"><thead><tr><th></th><th>Variable</th><th>Value</th><th title="Kept in the credential store">Secret</th><th>Description</th><th></th></tr></thead><tbody>
                @for (v of e.vars; track $index) {
                  <tr><td><input type="checkbox" [ngModel]="!v.off" (ngModelChange)="v.off = !$event" /></td>
                    <td><input [(ngModel)]="v.key" placeholder="name" spellcheck="false" /></td>
                    <td>@if (v.secret) { <div class="fr"><input [type]="reveal().has($index) ? 'text' : 'password'" [(ngModel)]="v.value" [placeholder]="v.hasValue ? '•••••••• saved' : 'secret value'" autocomplete="new-password" />
                        <a class="x ia" (click)="toggleReveal($index)" [title]="reveal().has($index) ? 'Hide' : 'Show what you typed'">@if (reveal().has($index)) { <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18M10.6 5.1A9.8 9.8 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7c1.9 0 3.6-.6 5-1.4M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg> } @else { <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg> }</a></div> }
                      @else { <input [(ngModel)]="v.value" placeholder="value" spellcheck="false" /> }</td>
                    <td><input type="checkbox" [(ngModel)]="v.secret" /></td>
                    <td><input [(ngModel)]="v.desc" placeholder="description" /></td><td class="vact"><a class="x ia" (click)="toggleVarEdit($index)" [class.on]="varEdit() === $index" [title]="varEdit() === $index ? 'Close the editor' : 'Edit the variable: its whole value and description'">@if (varEdit() === $index) { <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg> } @else { <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg> }</a><a class="x del" (click)="e.vars.splice($index, 1); varEdit.set(-1)" title="Remove the variable" aria-label="Remove"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></a></td></tr>
                  @if (varEdit() === $index) {
                    <tr class="vedit"><td></td><td colspan="5">
                      <label>Value @if (v.secret) { <span class="mut">{{ v.hasValue && !v.value ? '- a value is saved in the credential store (it is never shown). Type a new one to replace it; leave it empty to keep it.' : '- kept in the credential store' }}</span> }</label>
                      @if (v.secret) { <input [type]="reveal().has($index) ? 'text' : 'password'" [(ngModel)]="v.value" [placeholder]="v.hasValue ? 'type a new value to replace the saved one' : 'secret value'" autocomplete="new-password" /> }
                      @else { <textarea rows="3" [(ngModel)]="v.value" placeholder="value" spellcheck="false"></textarea> }
                      <label>Description</label><textarea rows="2" [(ngModel)]="v.desc" placeholder="what it is for"></textarea>
                      <div class="mut">Save keeps the changes.</div>
                    </td></tr>
                  }
                }
              </tbody></table>
              <button type="button" class="add" (click)="e.vars.push({ key: '', value: '' })">+ Add Variable</button>
    </ng-template>
    @if (cookiesOpen()) {
      <div class="ov" (click)="cookiesOpen.set(false)"><div class="dlg" (click)="$event.stopPropagation()">
        <h3>Cookies</h3>
        <div class="mut">Cookies kept for {{ path() ? 'the session ' + path() : 'requests sent without a session' }}; they are sent with the next requests to the same server and forgotten when Termwright quits.</div>
        <div class="cks">
          @for (h of cookieList(); track h.host) {
            <div class="ckh" translate="no"><b>{{ h.host }}</b><span class="sp"></span><a class="lk" (click)="delCookie(h.host, '')">Remove All</a></div>
            @for (c of h.cookies; track c.name) { <div class="ckr" translate="no"><span>{{ c.name }}</span><span class="mut ell">{{ c.value }}</span><a class="x" (click)="delCookie(h.host, c.name)">✕</a></div> }
          } @empty { <div class="mut pad">No cookies.</div> }
        </div>
        <div class="btns">@if (cookieList().length) { <button type="button" (click)="delCookie('', '')">Clear All Cookies</button> }<span class="sp"></span><button type="button" class="pri" (click)="cookiesOpen.set(false)">Close</button></div>
      </div></div>
    }
    @if (collEdit(); as c) {
      <div class="ov" (click)="collEdit.set(null)"><div class="dlg wide" (click)="$event.stopPropagation()">
        <h3 translate="no">{{ c.name }}</h3>
        <div class="tabs flat">@for (t of collTabs; track t.k) { <a [class.on]="collTab() === t.k" (click)="collTab.set(t.k)">{{ t.l }}</a> }</div>
        @switch (collTab()) {
          @case ('overview') {
            <label>Name<input [(ngModel)]="c.name" /></label>
            <label>API session it uses<select class="fs" [(ngModel)]="c.session"><option [ngValue]="undefined">None</option>@for (s of sessions(); track s.path) { <option [ngValue]="s.path">{{ s.path }}</option> }</select></label>
            <label>Description<textarea class="code" [(ngModel)]="c.description" placeholder="What this collection is for"></textarea></label>
            <div class="mut">{{ c.requests.length }} requests. <a class="lk" (click)="collEdit.set(null); openRun(c)">Run Collection…</a></div>
          }
          @case ('auth') {
            <app-api-auth [auth]="c.auth ?? ''" [data]="c.authData" [forCollection]="true" [known]="known()" (changed)="c.auth = $event.auth || undefined; c.authData = $event.authData" />
            <div class="mut">Requests whose Authorization is "Inherit auth from parent" use this.</div>
          }
          @case ('scripts') {
            <div class="mut">Run before (and after) every request of the collection, before the request's own scripts.</div>
            <div class="sub0">Before request</div><app-code-area class="ce" [value]="c.preScript ?? ''" (valueChange)="c.preScript = $event" [minHeight]="110" />
            <div class="sub0">After response</div><app-code-area class="ce" [value]="c.tests ?? ''" (valueChange)="c.tests = $event" [minHeight]="110" />
          }
          @case ('vars') {
            <div class="mut">Collection variables ({{ '{{name}}' }}) are saved in the collection's file: no secrets here (use an environment's secret variables).</div>
            <table class="kv"><thead><tr><th></th><th>Variable</th><th>Value</th><th>Description</th><th></th></tr></thead><tbody>
              @for (v of c.vars ?? []; track $index) {
                <tr><td><input type="checkbox" [ngModel]="!v.off" (ngModelChange)="v.off = !$event" /></td><td><input [(ngModel)]="v.key" spellcheck="false" /></td><td><input [(ngModel)]="v.value" spellcheck="false" /></td>
                  <td><input [(ngModel)]="v.desc" /></td><td class="vact"><a class="x del" (click)="c.vars!.splice($index, 1)" title="Remove the variable" aria-label="Remove"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></a></td></tr>
              }
            </tbody></table>
            <button type="button" class="add" (click)="c.vars = [...(c.vars ?? []), { key: '', value: '' }]">+ Add Variable</button>
          }
        }
        <div class="btns"><span class="sp"></span><button type="button" (click)="collEdit.set(null)">Cancel</button><button type="button" class="pri" (click)="saveCollEdit()">Save</button></div>
      </div></div>
    }
    @if (importOpen()) {
      <div class="ov" (click)="importOpen.set(false)"><div class="dlg" (click)="$event.stopPropagation()">
        <h3>Import</h3>
        <div class="mut">A Postman collection (v2.0 / v2.1: folders, authorization, scripts, variables, settings) or environment, an OpenAPI 3 or Swagger 2 document (YAML or JSON: one request per operation, by tag) or cURL commands.</div>
        <textarea class="code" [(ngModel)]="importText" placeholder="Paste here, or choose a file" spellcheck="false"></textarea>
        <div class="row"><input [(ngModel)]="importName" placeholder="Collection name (default: from the document)" />
          <label class="mut"><input type="checkbox" [(ngModel)]="importUseSession" [disabled]="!path()" /> Use the session {{ path() || '(none chosen)' }}</label></div>
        @if (importErr()) { <div class="err">{{ importErr() }}</div> }
        <div class="btns"><button type="button" (click)="importFile()">Choose File…</button><button type="button" (click)="importOpen.set(false); importEnvFile(); openEnvs()">Import Postman Environment…</button><span class="sp"></span>
          <button type="button" (click)="importOpen.set(false)">Cancel</button><button type="button" class="pri" (click)="doImport()" [disabled]="!importText.trim()">Import</button></div>
      </div></div>
    }
    @if (saveOpen()) {
      <div class="ov"><div class="dlg sm" (keydown.escape)="saveOpen.set(false)">
        <h3>Save Request</h3>
        <label>Name<input [(ngModel)]="saveName" [placeholder]="saveDefault" /></label>
        <label>Collection<select class="fs" [(ngModel)]="saveColl"><option value="">New collection…</option>@for (c of colls(); track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label>
        @if (!saveColl) { <label>New collection's name<input [(ngModel)]="saveNewColl" /></label> }
        <label>Folder (optional)<input [(ngModel)]="saveFolder" placeholder="Interfaces/Ports" /></label>
        <div class="btns"><span class="sp"></span><button type="button" (click)="saveOpen.set(false)">Cancel</button><button type="button" class="pri" (click)="saveAs()" [disabled]="!saveColl && !saveNewColl.trim()">Save</button></div>
      </div></div>
    }
    @if (runColl(); as c) {
      <div class="ov" (click)="!running() && runColl.set(null)"><div class="dlg wide" (click)="$event.stopPropagation()">
        <h3 translate="no">Run {{ c.name }}{{ runFolder ? ' / ' + runFolder : '' }}</h3>
        <div class="row">
          <label>Session<select class="fs" [(ngModel)]="runSession"><option value="">{{ c.session ? 'The collection\\'s (' + c.session + ')' : 'No session' }}</option>@for (s of sessions(); track s.path) { <option [value]="s.path">{{ s.path }}</option> }</select></label>
          <label>Environment<select class="fs" [(ngModel)]="runEnvId"><option value="">No Environment</option>@for (e of envList(); track e.id) { <option [value]="e.id">{{ e.name }}</option> }</select></label>
          <label>Values<select class="fs" [(ngModel)]="runEnv"><option value="">Session's</option><option value="production">Production</option></select></label>
          <label>Iterations<input type="number" min="1" [(ngModel)]="runIter" style="width: 60px" /></label>
          <label>Delay (ms)<input type="number" min="0" [(ngModel)]="runDelay" style="width: 70px" /></label>
          <label class="chk"><input type="checkbox" [(ngModel)]="runStop" /> Stop at the first failure</label>
        </div>
        <textarea class="code small" [(ngModel)]="runData" placeholder="Data (optional): CSV with a header line, or a JSON array of objects - one iteration per row, its columns are variables" spellcheck="false"></textarea>
        <div class="mut">Requests run in order; a script can choose the next one with postman.setNextRequest("name") (null ends the iteration) or skip one with pm.execution.skipRequest().</div>
        @if (runRes() || runSteps().length) {
          <div class="sum">@if (runRes(); as rr) { <b [class.bad]="rr.failed">{{ rr.passed }} passed · {{ rr.failed }} failed</b> · {{ rr.tests }} tests · {{ rr.ms }} ms{{ rr.stopped ? ' · stopped' : '' }} } @else { Running… {{ runSteps().length }} done }</div>
          <div class="steps"><table class="kv ro"><tbody>
            @for (s of runSteps(); track $index) {
              <tr [class.bad]="!s.pass"><td>{{ s.pass ? '✓' : '✕' }}</td><td>#{{ s.iteration }}</td><td><span [class]="'m ' + s.method">{{ s.method }}</span> {{ s.name }}</td><td>{{ s.status || '' }}</td><td>{{ s.ms }} ms</td>
                <td>{{ s.error }}@for (t of s.tests ?? []; track $index) { @if (!t.pass) { <div>✕ {{ t.name }}: {{ t.error }}</div> } }</td></tr>
            }
          </tbody></table></div>
        }
        @if (runErr()) { <div class="err">{{ runErr() }}</div> }
        <div class="btns"><span class="sp"></span><button type="button" (click)="runColl.set(null)" [disabled]="running()">Close</button>
          @if (running()) { <button type="button" class="rstop" (click)="stopRun()" title="Stops the run: the request on its way is cancelled, the rest are not sent">Stop</button> }
          @else { <button type="button" class="pri" (click)="doRun()">▶ Run</button> }</div>
      </div></div>
    }
  </div>
  `,
  styles: [`
    :host { display: block; height: 100%; }
    .ac.withvars { grid-template-columns: var(--sw, 270px) minmax(0, 1fr) var(--vw, 340px); }
    .ac { height: 100%; display: grid; grid-template-columns: var(--sw, 270px) minmax(0, 1fr); gap: 2px; padding: 10px 12px; box-sizing: border-box; background: var(--bg); color: var(--text); font-size: 13px; position: relative; }
    .side { display: flex; flex-direction: column; gap: 10px; min-height: 0; min-width: 0; position: relative; }
    .grip { position: absolute; top: 0; bottom: 0; right: -5px; width: 8px; cursor: col-resize; z-index: 4; border-radius: 4px; }
    .grip:hover, .grip:active { background: color-mix(in srgb, var(--accent) 35%, transparent); }
    .hist.shut { flex: none; } .ch.tog { cursor: pointer; user-select: none; gap: 6px; }
    .card { background: var(--panel); border: 1px solid var(--border); border-radius: var(--r-lg); display: flex; flex-direction: column; min-height: 0; }
    .colls { flex: 3; } .hist { flex: 2; }
    .nav { flex: 1; } .nav .q { margin: 8px 10px 6px; }
    .navl { flex: 1; min-height: 0; overflow: auto; padding-bottom: 8px; }
    .sec { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 6px; padding: 7px 10px; background: var(--panel); border-top: 1px solid var(--line); cursor: pointer; user-select: none; }
    .navl > .sec:first-child { border-top: 0; }
    .sec b { font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
    .sec .n { font-size: 11px; color: var(--faint); } .sec .lk { font-size: 12px; margin-left: 8px; }
    .sec:hover b { color: var(--text); }
    .ei2 { padding-left: 14px; }
    .eic { width: 14px; height: 14px; fill: var(--muted); flex: none; } .eic.big { width: 18px; height: 18px; }
    .act { font-size: 10px; color: var(--ok); border: 1px solid color-mix(in srgb, var(--ok) 50%, transparent); border-radius: 8px; padding: 0 6px; }
    .m.SPEC { color: #a371f7; } .m.SPEC.big { font-size: 12px; }
    .vpanel { flex: 1; min-height: 0; }
    .vh { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
    .vh .vname { font-weight: 600; font-size: 14px; min-width: 180px; max-width: 320px; }
    .vh .vtitle { font-size: 14px; }
    .vbody { flex: 1; min-height: 0; overflow: auto; padding: 8px 6px; display: flex; flex-direction: column; }
    .vbody .sm { padding: 8px 8px 0; }
    .vbody app-code-area.spec { flex: 1; min-height: 300px; }
    .ops td.mono { font-family: var(--mono); font-size: 12px; }
    .rt.vt .eic { fill: var(--accent); }
    .flowd { width: 620px; max-width: calc(100vw - 40px); }
    .ftags { border: 1px solid var(--line); border-radius: 8px; margin: 10px 0; max-height: 280px; overflow: auto; }
    .ftags .fh { display: flex; gap: 10px; padding: 6px 10px; border-bottom: 1px solid var(--line); background: var(--surface-2); }
    .ftag { display: flex !important; flex-direction: row !important; align-items: center; gap: 8px; padding: 5px 10px; border-bottom: 1px solid var(--line); margin: 0 !important; text-align: left; } .ftag input[type=checkbox] { width: auto; margin: 0; flex: none; }
    .ftag .bad { color: var(--danger); max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .okc { color: var(--ok); }
    .ch { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-bottom: 1px solid var(--border); }
    .sp { flex: 1; }
    .lk { color: var(--accent); cursor: pointer; font-size: 12px; white-space: nowrap; }
    .q { margin: 8px 10px 4px; }
    .tl { overflow: auto; flex: 1; padding-bottom: 6px; }
    .cn, .fn, .rn { display: flex; align-items: center; gap: 6px; padding: 4px 10px; cursor: pointer; white-space: nowrap; }
    .cn:hover, .fn:hover, .rn:hover { background: var(--hover); } .rn.on { background: var(--selected); }
    .cn .nm { font-weight: 500; } .nm { overflow: hidden; text-overflow: ellipsis; flex: 1; }
    .ct { color: var(--faint); font-size: 11px; } .more { opacity: 0; color: var(--muted); } .cn:hover .more, .fn:hover .more, .rn:hover .more { opacity: 1; } .more { padding: 0 4px; border-radius: 4px; } .more:hover { background: var(--hover); color: var(--text); }
    .tw { width: 14px; height: 14px; flex: none; display: inline-flex; color: var(--text); opacity: .8; transition: transform .12s; }
    .tw svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; } .tw.open { transform: rotate(90deg); }
    .kvv { height: 26px; }
    .fn { color: var(--muted); }
    .m { font: 600 10.5px var(--mono); min-width: 38px; color: var(--ok); }
    .m.POST { color: #e5a33b; } .m.PUT { color: #4f9cf7; } .m.PATCH { color: #a78bfa; } .m.DELETE { color: var(--danger); } .m.HEAD, .m.OPTIONS { color: var(--muted); }
    .st { font-size: 11px; color: var(--ok); } .st.bad, .bad { color: var(--danger); }
    .ren { flex: 1; padding: 1px 4px; }
    .mut { color: var(--muted); font-size: 12px; } .pad { padding: 10px 12px; } .pad2 { padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
    .ac > .main { display: flex; flex-direction: column; gap: 0; padding: 0; min-width: 0; min-height: 0; }
    .bar { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; }
    .bar .url { flex: 1; min-width: 200px; font-family: var(--mono); }
    .bar > select, .bar > input, .bar > button, .bar > app-session-select { height: 30px; box-sizing: border-box; }
    .sess { flex: none; max-width: 300px; } .env { max-width: 170px; }
    .sess ::ng-deep .pick { width: auto; max-width: 300px; height: 28px; padding: 0 10px; gap: 6px; } .sess ::ng-deep .pick .cv { margin-left: 4px; }
    .sess ::ng-deep .pop { left: auto; right: 0; }
    button.pri { font-weight: 600; min-width: 72px; }
    /* method and URL in one box */
    .bar .meth ::ng-deep input { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .bar .url { margin-left: -9px; } .bar .url ::ng-deep .vi, .bar .url ::ng-deep input { border-top-left-radius: 0; border-bottom-left-radius: 0; }
    /* every row shows its trash, quietly; it turns red under the pointer */
    a.x.del { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 6px; color: var(--muted); cursor: pointer; }
    a.x.del:hover { color: var(--danger); background: color-mix(in srgb, var(--danger) 12%, transparent); }
    .bar button.pri, .btns button.pri { background: var(--primary); color: var(--on-primary); border-color: var(--primary); }
    .btns button.rstop { min-width: 84px; font-weight: 600; background: color-mix(in srgb, var(--danger) 10%, transparent); color: var(--danger); border-color: color-mix(in srgb, var(--danger) 55%, transparent); } .btns button.rstop:hover { background: color-mix(in srgb, var(--danger) 18%, transparent); border-color: var(--danger); }
    .bar button.pri:hover:not(:disabled), .btns button.pri:hover:not(:disabled) { background: var(--primary-hover); border-color: var(--primary-hover); }
    .sess.none ::ng-deep .pick { border: 1px dashed var(--border); color: var(--muted); }
    .vseg { display: inline-flex; border: 1px solid var(--line); border-radius: var(--r-sm, 5px); overflow: hidden; height: 28px;
      button { height: 26px; border: 0; border-radius: 0; background: transparent; padding: 0 9px; font-size: 12px; color: var(--muted); }
      button.on { background: var(--hover); color: var(--text); font-weight: 600; } }
    .svb { display: inline-flex; align-items: center; gap: 6px; }
    /* the name row reads as text: session, values, environment and variables are words you click; Save and ⋯ quiet icons */
    .ctxl { flex: 0 1 auto; display: inline-flex; align-items: center; gap: 2px; color: var(--muted); min-width: 0; }
    .dsep { color: var(--faint); padding: 0 2px; flex: none; }
    .hl { height: 26px !important; display: inline-flex; align-items: center; gap: 5px; padding: 0 6px; border: 0 !important; background: transparent !important; color: var(--text); font-weight: 500; border-radius: 5px; max-width: 240px; white-space: nowrap; overflow: hidden; flex: 0 1 auto; min-width: 64px; }
    /* when the row is short the collection gives way first, then the name box, then the values, then the session; the environment keeps its name */
    .hl.vals { flex-shrink: 10; min-width: 52px; } .envb.hl { flex: none; max-width: 180px; }
    .hl .ht { min-width: 0; overflow: hidden; text-overflow: ellipsis; } .hl svg, .hl .cv { flex: none; }
    .hl:hover { background: var(--hover) !important; } .hl .cv { margin-left: 2px; }
    .envb.hl { color: var(--muted); } .envb.hl.on { color: var(--ok); } .ib.hl { margin-left: 0; width: 28px; min-width: 28px; flex: none; padding: 0; justify-content: center; color: var(--muted); } .ib.hl.on { color: var(--text); background: var(--hover) !important; }
    .sesw { display: inline-flex; align-items: center; gap: 2px; padding-left: 6px; color: var(--muted); flex: 0 1 auto; min-width: 96px; } .sesw > svg { flex: none; }
    .sess.txt { flex: 0 1 auto; min-width: 0; } .sess.txt ::ng-deep .pick { min-width: 0; overflow: hidden; } .sess.txt ::ng-deep .nm { min-width: 0; } .sess.txt ::ng-deep .fd { display: none; } .sess.txt ::ng-deep .cv { margin-left: 2px; flex: none; }
    .sess.txt ::ng-deep .pick { border: 0 !important; background: transparent !important; height: 26px; padding: 0 6px; color: var(--text); font-weight: 500; }
    .sess.txt ::ng-deep .pick:hover { background: var(--hover) !important; } .sess.txt.none ::ng-deep .pick { color: var(--muted); }
    .qi { flex: none; position: relative; width: 30px; height: 28px !important; padding: 0; display: inline-flex; align-items: center; justify-content: center; border: 0 !important; background: transparent !important; color: var(--muted); border-radius: 6px; }
    .qi:hover { background: var(--hover) !important; color: var(--text); }
    .qi .nsd { position: absolute; top: 3px; right: 4px; width: 7px; height: 7px; border-radius: 50%; background: #e0a23c; box-shadow: 0 0 0 2px var(--bg); }
    .qi.sv.clean svg { filter: grayscale(1); opacity: .55; } .qi.sv.clean:hover svg { opacity: .85; }
    .setb { height: 24px; padding: 0 9px; font-size: 12px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .chip { border: 1px solid var(--border); border-radius: 12px; padding: 2px 10px; font-size: 12px; color: var(--muted); }
    .chip.s { border-color: color-mix(in srgb, var(--accent) 55%, transparent); color: var(--accent); }
    .chip.ok { border-color: color-mix(in srgb, var(--ok) 55%, transparent); color: var(--ok); }
    .chip.warn { border-color: color-mix(in srgb, var(--warn) 55%, transparent); color: var(--warn); }
    .chip.bad { border-color: color-mix(in srgb, var(--danger) 55%, transparent); color: var(--danger); }
    .split { flex: 1; min-height: 0; display: grid; grid-template-rows: minmax(170px, 46%) 1fr; gap: 2px; position: relative; }
    .vgrip { position: absolute; left: 0; right: 0; height: 8px; margin-top: -5px; cursor: row-resize; z-index: 4; border-radius: 4px; grid-row: 2; align-self: start; }
    .vgrip:hover, .vgrip:active { background: color-mix(in srgb, var(--accent) 35%, transparent); }
    .tabs { display: flex; gap: 2px; align-items: center; border-bottom: 1px solid var(--border); padding: 0 8px; flex-wrap: nowrap; overflow-x: auto; white-space: nowrap; scrollbar-width: none; }
    .tabs > a { padding: 8px 9px; cursor: pointer; color: var(--muted); border-bottom: 2px solid transparent; }
    .tabs > a.on { color: var(--text); border-bottom-color: var(--accent); }
    .tabs i { font-style: normal; font-size: 11px; color: var(--faint); margin-left: 4px; } .tabs i.bad { color: var(--danger); }
    .tabs .mut, .tabs .pill, .tabs .pretty, .tabs button { margin-left: 8px; }
    .pill { border: 1px solid var(--ok); color: var(--ok); border-radius: 12px; padding: 1px 10px; font-size: 12px; }
    .pill.wn { border-color: var(--warn); color: var(--warn); } .pill.bad { border-color: var(--danger); color: var(--danger); }
    .body { flex: 1; overflow: auto; min-height: 0; }
    table.kv { width: 100%; border-collapse: collapse; }
    .vact { white-space: nowrap; width: 76px; text-align: right; } .vact a + a { margin-left: 6px; } .vact a { vertical-align: middle; }
    a.x.ia { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 6px; color: var(--muted); cursor: pointer; } a.x.ia:hover, a.x.ia.on { background: var(--hover); color: var(--text); } tr.vedit td { padding: 6px 4px 10px; } tr.vedit label { display: block; font-size: 11.5px; color: var(--muted); margin: 6px 0 3px; } tr.vedit textarea, tr.vedit input { width: 100%; box-sizing: border-box; font-family: var(--mono, monospace); font-size: 12px; }
    .kv th { text-align: left; font-weight: 500; color: var(--muted); padding: 5px 8px; border-bottom: 1px solid var(--line); }
    .kv td { padding: 3px 6px; border-bottom: 1px solid var(--line); vertical-align: top; }
    .kv td:first-child { width: 22px; } .kv input:not([type=checkbox]) { width: 100%; box-sizing: border-box; font-family: var(--mono); font-size: 12px; border-color: transparent; background: transparent; }
    .kv input:focus { border-color: var(--accent); background: var(--input-bg); }
    .kv.ro td { font-family: var(--mono); font-size: 12px; padding: 5px 10px; word-break: break-all; } .kv.ro td:first-child { width: auto; color: var(--muted); white-space: nowrap; }
    .kv tr.auto td { color: var(--muted); font-size: 12px; padding: 6px; }
    .x { cursor: pointer; color: var(--muted); }
    .hc ::ng-deep input { font-family: var(--mono); font-size: 12px; border-color: transparent; background: transparent; width: 100%; }
    .hc ::ng-deep input:focus { border-color: var(--accent); background: var(--input-bg); }
    .add { margin: 8px; } .add0 { margin: 0; }
    .modes { display: flex; gap: 12px; align-items: center; padding: 8px 12px; flex-wrap: wrap; } .modes label { display: inline-flex; gap: 4px; align-items: center; color: var(--muted); }
    textarea.code { width: calc(100% - 20px); margin: 0 10px 8px; min-height: 120px; font: 12px var(--mono); box-sizing: border-box; resize: vertical; }
    textarea.code.small { min-height: 60px; }
    .aiw { display: flex; gap: 8px; align-items: center; margin: 10px 10px 2px; padding: 6px 8px; border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent); border-radius: var(--r); background: var(--accent-soft); }
    .aiw input { flex: 1; } .ai-ic { color: var(--accent); } .pad0 { padding: 4px 12px; }
    .scr .sh { display: flex; align-items: center; gap: 8px; padding: 8px 12px 6px; }
    pre.out { margin: 0; padding: 10px 14px; font: 12px/1.5 var(--mono); white-space: pre-wrap; word-break: break-word; }
    pre.out.small { font-size: 11.5px; background: var(--surface-2); margin: 6px 12px; border-radius: var(--r); }
    .rmeta { display: inline-flex; align-items: center; gap: 6px; margin-left: 10px; font-size: 12px; color: var(--text); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .rmeta .sep { color: var(--faint); }
    .stat { font-weight: 600; color: var(--ok); } .stat.wn { color: var(--warn); } .stat.bad { color: var(--danger); }
    .rtools { display: inline-flex; align-items: center; gap: 4px; margin-left: 8px; }
    .card.res { container-type: inline-size; }
    @container (max-width: 940px) { .rtools .rb > span { display: none; } .rtools .rb { padding: 0 6px; } }
    .rb { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 8px; font: 500 12px var(--font, inherit); border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--muted); white-space: nowrap; cursor: pointer; }
    .rb:hover { background: var(--hover); color: var(--text); } .rb.on { background: var(--accent-soft); color: var(--accent); }
    .rb .mi { width: 16px; height: 16px; fill: currentColor; flex: none; } .rb .mc { width: 16px; height: 16px; fill: currentColor; margin: 0 -4px 0 -3px; }
    .rb.icon { padding: 0 5px; }
    .rb.ai { color: var(--muted); } .rb.ai svg { color: var(--accent); } .rb.ai:hover { background: var(--hover); color: var(--text); } .rb.ai:disabled { opacity: .6; cursor: default; }
    .gt .rb.ai { height: 30px; padding: 0 12px; }
    .gt { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; }
    .npw { position: relative; height: 0; z-index: 6; }
    .npop { position: absolute; right: 8px; top: 4px; width: 430px; max-width: calc(100% - 16px); background: var(--surface, #15181d); border: 1px solid var(--border); border-radius: 10px; box-shadow: 0 8px 28px #0006; padding: 8px 12px 10px; font-size: 12px; max-height: 320px; overflow: auto; }
    .rbar { flex-wrap: wrap; row-gap: 4px; } .sub a { margin-left: 8px; cursor: pointer; color: var(--accent); }
    .npop.load { width: 520px; }
    .npop .nh { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
    .npop .kv { width: 100%; border-collapse: collapse; } .npop .kv td { padding: 3px 6px; border-bottom: 1px solid var(--line); vertical-align: top; } .npop .kv td:first-child { color: var(--muted); width: 120px; }
    .npop .bad { color: var(--danger, #f87171); }
    .lrow { display: flex; gap: 10px; align-items: center; margin: 4px 0 6px; } .lrow input { width: 80px; margin-left: 4px; }
    /* The request's progress, in the gap between the request and the answer: a blue streak with an arrow head while it waits, swept back right to left when it is cancelled. */
    .pbar { position: absolute; left: 6px; right: 6px; height: 1px; margin-top: -1.5px; grid-row: 2; align-self: start; z-index: 5; pointer-events: none; clip-path: inset(-8px 0); filter: drop-shadow(0 0 1px color-mix(in srgb, var(--pb-c) 70%, transparent)); --pb-a: #2f5fa8; --pb-b: #4a82dc; --pb-c: #6f9ff0; --pb-d: #9cc0ff; }
    .pbar i { position: absolute; top: 0; bottom: 0; left: -35%; width: 35%; background: linear-gradient(90deg, transparent, var(--pb-a) 45%, var(--pb-b) 80%, var(--pb-c) 95%, var(--pb-d)); clip-path: polygon(0 35%, calc(100% - 6px) 0, 100% 50%, calc(100% - 6px) 100%, 0 65%); animation: pbar 1.25s cubic-bezier(.45, 0, .25, 1) infinite; }
    .pbar.back i { left: 100%; background: linear-gradient(270deg, transparent, var(--pb-a) 45%, var(--pb-b) 80%, var(--pb-c) 95%, var(--pb-d)); clip-path: polygon(100% 35%, 6px 0, 0 50%, 6px 100%, 100% 65%); animation: pbarBack .45s cubic-bezier(.5, 0, .75, 0) forwards; }
    :host-context(.light) .pbar { --pb-a: #2c5aa0; --pb-b: #346fd0; --pb-c: #4a86e8; --pb-d: #1f56b8; }
    @keyframes pbar { 0% { left: -35%; } 100% { left: 100%; } }
    @keyframes pbarBack { 0% { left: 100%; } 100% { left: -35%; } }
    .sending { text-align: center; } .sending .rb { margin-top: 8px; }
    .bar .split-btn .pri.stop { background: color-mix(in srgb, var(--danger) 10%, transparent); color: var(--danger); border: 1px solid color-mix(in srgb, var(--danger) 55%, transparent); min-width: 96px; }
    .bar .split-btn .pri.stop:hover { background: color-mix(in srgb, var(--danger) 18%, transparent) !important; border-color: var(--danger) !important; }
    textarea.out.curl { width: 100%; min-height: 220px; resize: vertical; background: transparent; color: inherit; border: 0; outline: 0; margin: 0; padding: 10px 14px; font: 12px/1.5 var(--mono); white-space: pre; box-sizing: border-box; }
    .lbar { height: 4px; background: var(--line); border-radius: 2px; margin: 8px 0; overflow: hidden; } .lbar i { display: block; height: 100%; background: var(--accent); transition: width .2s; }
    .lst { display: flex; flex-wrap: wrap; gap: 4px 14px; } .sm { font-size: 11px; margin-top: 4px; }
    .spark { width: 100%; height: 50px; margin-top: 6px; background: var(--surface-2); border-radius: 6px; } .spark polyline { fill: none; stroke: var(--accent, #58a6ff); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
    pre.json ::ng-deep .k { color: #60a5fa; } pre.json ::ng-deep .s { color: #34d399; } pre.json ::ng-deep .n { color: #f59e0b; } pre.json ::ng-deep .b { color: #c084fc; }
    .mono-btn { display: inline-flex; align-items: center; justify-content: center; padding: 3px 6px; color: var(--muted); }
    .mono-btn.on { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }
    :host-context(.light) pre.json ::ng-deep .k { color: #1d4ed8; } :host-context(.light) pre.json ::ng-deep .s { color: #047857; } :host-context(.light) pre.json ::ng-deep .n { color: #b45309; } :host-context(.light) pre.json ::ng-deep .b { color: #7e22ce; }
    :host-context(.light) .m.POST, :host-context(.light) .meth.m-POST ::ng-deep input { color: #b45309; } :host-context(.light) .m.PUT, :host-context(.light) .meth.m-PUT ::ng-deep input { color: #1d4ed8; } :host-context(.light) .m.PATCH, :host-context(.light) .meth.m-PATCH ::ng-deep input { color: #7e22ce; }
    pre.out.mono, pre.json.mono ::ng-deep span { color: #fff !important; }
    :host-context(.light) pre.out.mono, :host-context(.light) pre.json.mono ::ng-deep span { color: #000 !important; }
    .errfix { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 8px; color: var(--text); white-space: normal; span { color: var(--muted); font-size: 12px; }
      button { background: var(--surface, var(--bg)); color: var(--text); border: 1px solid var(--line); border-radius: 6px; padding: 4px 11px; font-weight: 600; cursor: pointer; } }
    .err { margin: 10px 12px; padding: 8px 10px; border-radius: var(--r); background: color-mix(in srgb, var(--danger) 14%, transparent); color: var(--danger); white-space: pre-wrap; }
    .empty { padding: 40px; color: var(--muted); text-align: center; line-height: 1.7; }
    .tr { padding: 6px 14px; border-bottom: 1px solid var(--line); } .tr b { color: var(--ok); margin-right: 6px; } .tr.bad b { color: var(--danger); }
    .sub { padding: 8px 14px 2px; color: var(--muted); font-size: 12px; } .sub code { margin-right: 6px; color: var(--text); }
    .tl2 { padding: 10px 14px; display: grid; gap: 4px; }
    .ph { display: grid; grid-template-columns: 110px 1fr 80px; gap: 10px; align-items: center; font-size: 12px; }
    .bar2 { height: 8px; background: var(--surface-2); border-radius: 4px; overflow: hidden; } .bar2 i { display: block; height: 100%; background: var(--accent); }
    .rad { display: flex; gap: 6px; align-items: center; } .hint { color: var(--muted); font-size: 12px; line-height: 1.5; }
    .ov { position: absolute; inset: 0; background: rgba(0, 0, 0, .45); display: flex; align-items: center; justify-content: center; z-index: 5; }
    .dlg { background: var(--panel); border: 1px solid var(--border); border-radius: var(--r-lg); box-shadow: var(--shadow); padding: 16px 18px; width: min(720px, 92%); display: flex; flex-direction: column; gap: 10px; max-height: 90%; }
    .dlg.sm { width: min(420px, 92%); } .dlg.wide { width: min(980px, 95%); }
    .dlg h3 { margin: 0; font-size: 15px; } .dlg textarea.code { width: 100%; margin: 0; min-height: 200px; } .dlg textarea.code.small { min-height: 60px; }
    .dlg label { display: flex; flex-direction: column; gap: 4px; color: var(--muted); font-size: 12px; } .dlg label.chk, .dlg .row label.mut { flex-direction: row; align-items: center; }
    .dlg .row { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; } .dlg .row > input { flex: 1; }
    .btns { display: flex; gap: 8px; }
    .mons .rn { display: flex; align-items: center; gap: 6px; } .mons .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .mons .m.MOCK { color: var(--accent); } .mdot { width: 8px; height: 8px; border-radius: 50%; background: var(--faint); flex: none; } .mdot.ok { background: var(--ok); } .mdot.bad { background: var(--danger); } .mdot.off { opacity: .4; }
    .mons .hist { display: flex; gap: 2px; } .mons .hist i { width: 4px; height: 12px; border-radius: 1px; background: var(--ok); } .mons .hist i.bad { background: var(--danger); }
    .exr { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border: 1px solid var(--border); border-radius: 6px; margin-bottom: 4px; min-width: 0; } .exr .ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; } .exr .st { font-weight: 600; color: var(--ok); } .exr .st.bad { color: var(--danger); }
    .rtabs { display: flex; align-items: stretch; gap: 2px; min-height: 32px; overflow-x: auto; padding-left: 6px; }
    /* the line under the request tabs ends in a rounded corner that turns down, with the radius of the cards */
    .rtl { position: relative; height: 0; flex: none; }
    .rtl::before { content: ''; position: absolute; left: 0; right: var(--r-lg, 9px); top: -1px; border-top: 1px solid var(--border); }
    .rtl::after { content: ''; position: absolute; right: 0; top: -1px; width: var(--r-lg, 9px); height: var(--r-lg, 9px); box-sizing: border-box; border-top: 1px solid var(--border); border-right: 1px solid var(--border); border-top-right-radius: var(--r-lg, 9px); }
    .rt { display: flex; align-items: center; gap: 6px; padding: 0 8px 0 10px; max-width: 220px; cursor: pointer; border-bottom: 2px solid transparent; color: var(--muted); font-size: 12.5px; white-space: nowrap; }
    .rt.on { color: var(--text); border-bottom-color: var(--accent); background: var(--panel); } .rt .nm { overflow: hidden; text-overflow: ellipsis; }
    .rt .m { min-width: 0; } .rt .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); flex: none; }
    .rt .spin { width: 10px; height: 10px; flex: none; box-sizing: border-box; border-radius: 50%; border: 1.5px solid color-mix(in srgb, var(--accent) 28%, transparent); border-top-color: var(--accent); animation: rtspin .8s linear infinite; }
    @keyframes rtspin { to { transform: rotate(360deg); } }
    .rt .cx { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; flex: none; border-radius: 5px; color: var(--muted); opacity: .75; cursor: pointer; } .rt.on .cx, .rt:hover .cx { opacity: 1; } .rt .cx:hover { background: var(--hover); color: var(--text); }
    .nt { align-self: center; padding: 2px 10px; cursor: pointer; color: var(--muted); font-size: 16px; }
    .envb { align-self: center; height: 28px; display: inline-flex; align-items: center; gap: 6px; max-width: 220px; white-space: nowrap; overflow: hidden; }
    .envb.on { border-color: color-mix(in srgb, var(--ok) 55%, transparent); color: var(--ok); } .cv { color: var(--muted); font-size: 10px; }
    .ib { align-self: center; height: 28px; padding: 0 9px; font: 600 12px var(--mono); margin-left: 6px; } .ib.on { color: var(--text); border-color: var(--line); background: var(--hover); } .ib { display: inline-flex; align-items: center; justify-content: center; color: var(--muted); }
    .crumb { display: flex; align-items: center; gap: 8px; padding: 4px 6px 6px 8px; min-width: 0; } .crumb > app-session-select, .crumb > select, .crumb button { height: 28px; box-sizing: border-box; } .cc { color: var(--muted); white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; flex: 0 100000 auto; }
    .rn0 { border-color: transparent; background: transparent; font-weight: 600; min-width: 110px; width: auto; flex: 0 1000 auto; } .rn0:hover, .rn0:focus { border-color: var(--border); background: var(--input-bg); }
    .split-btn { display: inline-flex; } .split-btn > button:first-child:not(:last-child) { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .split-btn > .dd { border-top-left-radius: 0; border-bottom-left-radius: 0; border-left: 1px solid color-mix(in srgb, #000 25%, transparent); padding: 0 7px; min-width: 0; }
    .bar .url { flex: 1; min-width: 120px; height: 34px; } .bar .send { height: 34px; } .bar .send button { height: 34px; } .bar .send button:first-child { min-width: 96px; font-size: 13px; }
    .meth { width: 112px; flex: none; height: 34px; } .meth ::ng-deep input { font: 700 12px var(--mono); height: 34px; }
    .meth.m-GET ::ng-deep input, .meth.m-HEAD ::ng-deep input { color: var(--ok); } .meth.m-POST ::ng-deep input { color: #e5a33b; } .meth.m-PUT ::ng-deep input { color: #4f9cf7; }
    .meth.m-WS ::ng-deep input { color: #a78bfa; } .meth.m-GRPC ::ng-deep input { color: #2dd4bf; } .m.WS { color: #a78bfa !important; } .m.GRPC { color: #2dd4bf !important; }
    .bar .go { height: 30px; min-width: 108px; } .bar .go.stop { background: transparent; color: var(--danger); border: 1px solid color-mix(in srgb, var(--danger) 55%, transparent); }
    .gbar { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .gpick { height: 28px; min-width: 320px; max-width: 560px; display: inline-flex; align-items: center; gap: 8px; text-align: left; }
    .gpick b { font: 600 12px var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .gpick .cv { margin-left: auto; }
    .gtag { font-size: 10.5px; color: var(--muted); border: 1px solid var(--line); border-radius: 9px; padding: 0 7px; white-space: nowrap; }
    .gload { height: 28px; white-space: nowrap; flex: none; } .gnote { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .gerr { color: var(--danger); font-size: 12px; padding: 2px 2px 0; white-space: pre-wrap; } .gwarn { padding: 8px 0 0; font-size: 12px; }
    .pane { display: flex; flex-direction: column; height: 100%; min-height: 0; } .pane .grow { flex: 1; margin: 0 12px; min-height: 0; }
    .pane .acts { display: flex; align-items: center; gap: 8px; padding: 8px 12px; } .pane .chk { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
    .st > .seg { flex: none; } .seg { display: inline-flex; border: 1px solid var(--border); border-radius: 6px; overflow: hidden; flex: none; } .seg a { padding: 4px 12px; font-size: 12px; cursor: pointer; color: var(--muted); }
    .seg a.on { background: var(--selected); color: var(--text); } .seg a + a { border-left: 1px solid var(--border); }
    .st .fr { margin-top: 6px; max-width: 640px; } .st .fr input { font: 12px var(--mono); }
    .cnt { color: var(--muted); font-size: 12px; margin-left: -4px; }
    .wsf { height: 24px; width: 180px; font-size: 12px; margin-left: 6px; }
    .state { font-size: 12px; color: var(--muted); display: inline-flex; align-items: center; gap: 6px; } .state.on { color: var(--ok); }
    .state i { width: 7px; height: 7px; border-radius: 50%; background: var(--ok); } .clr { height: 24px; font-size: 12px; }
    .wsl { overflow: auto; } .wm { display: grid; grid-template-columns: 18px minmax(0, 1fr) 70px 58px; gap: 8px; padding: 5px 12px; border-bottom: 1px solid var(--line); cursor: pointer; font: 12px var(--mono); align-items: baseline; }
    .wm:hover { background: var(--hover); } .wm.open { background: var(--selected); }
    .wm .tx { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .wm .tm, .wm .sz { color: var(--muted); font-size: 11px; text-align: right; }
    .wm .ar { font-weight: 700; text-align: center; } .wm.sent .ar { color: var(--accent); } .wm.received .ar { color: var(--ok); }
    .wm.info .ar, .wm.info .tx { color: var(--muted); } .wm.error .ar, .wm.error .tx { color: var(--danger); }
    .wd { padding: 6px 12px 10px 38px; border-bottom: 1px solid var(--line); background: var(--selected); } .wd pre { margin: 0 0 6px; font: 12px var(--mono); white-space: pre-wrap; word-break: break-word; max-height: 320px; overflow: auto; }
    .meth.m-PATCH ::ng-deep input { color: #a78bfa; } .meth.m-DELETE ::ng-deep input { color: var(--danger); } .meth.m-OPTIONS ::ng-deep input { color: #ec4899; }
    .m.OPTIONS { color: #ec4899 !important; } .m.HEAD { color: var(--ok) !important; }
    .gd { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--ok); margin-left: 5px; vertical-align: middle; }
    .sh { display: flex; align-items: center; gap: 10px; padding: 8px 12px 4px; } .sh b { font-weight: 600; font-size: 12.5px; }
    .hid { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); font-size: 12px; cursor: pointer; border: 1px solid var(--line); border-radius: 10px; padding: 1px 8px; }
    .kv td.ro { font: 12px var(--mono); padding: 6px 8px; color: var(--muted); }
    .ty { width: 62px; } .tyb { font-size: 11.5px; color: var(--muted); cursor: pointer; white-space: nowrap; }
    .fr { display: flex; gap: 6px; align-items: center; } .fr input { flex: 1; }
    .bin { display: flex; gap: 8px; padding: 6px 12px; } .bin input { flex: 1; font-family: var(--mono); }
    .gq { display: grid; grid-template-columns: 1.4fr 1fr; gap: 10px; padding: 0 12px 8px; } .sub0 { color: var(--muted); font-size: 12px; margin: 4px 0; }
    .ce { display: block; height: calc(100% - 8px); } .pad3 { margin: 0 12px 8px; height: calc(100% - 52px); }
    .lang { font-weight: 600; }
    .docs { padding: 0 12px 10px; height: calc(100% - 10px); display: flex; flex-direction: column; } .docs .sh { padding-left: 0; } .docs .ce { flex: 1; }
    .scr { display: grid; grid-template-columns: 150px 1fr; height: 100%; }
    .sl { border-right: 1px solid var(--line); padding: 8px 6px; display: flex; flex-direction: column; gap: 2px; }
    .sl a { padding: 6px 8px; border-radius: 6px; cursor: pointer; color: var(--muted); font-size: 12.5px; } .sl a.on { background: var(--selected); color: var(--text); }
    .se { display: flex; flex-direction: column; min-width: 0; padding-bottom: 8px; } .se .ce { margin: 0 10px; flex: 1; }
    .sets { padding: 6px 14px 12px; } .st { display: flex; align-items: center; gap: 20px; padding: 9px 0; border-bottom: 1px solid var(--line); }
    .st > div { flex: 1; } .st b { font-weight: 600; font-size: 12.5px; color: var(--text); } .st select { width: 120px; } .num { width: 100px; }
    .sw { display: inline-flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--muted); width: 120px; cursor: pointer; }
    .sw input { position: absolute; opacity: 0; width: 0; } .sw span { width: 28px; height: 16px; border-radius: 8px; background: var(--border); position: relative; transition: background .15s; }
    .sw span::after { content: ''; position: absolute; left: 2px; top: 2px; width: 12px; height: 12px; border-radius: 50%; background: #fff; transition: left .15s; }
    .sw input:checked + span { background: var(--accent); } .sw input:checked + span::after { left: 14px; } .sw input:focus-visible + span { outline: 2px solid var(--accent); outline-offset: 2px; }
    .rh { padding: 8px 10px 8px 4px; font-weight: 600; }
    .con { border: 1px solid var(--border); border-radius: var(--r-lg); background: var(--panel); flex: none; display: flex; flex-direction: column; max-height: 34%; }
    .con.open { min-height: 140px; } .conh { display: flex; align-items: center; gap: 10px; padding: 5px 12px; cursor: pointer; font-size: 12px; }
    .conb { overflow: auto; border-top: 1px solid var(--line); font: 11.5px var(--mono); }
    .cl { display: grid; grid-template-columns: 70px 56px 1fr auto 70px; gap: 8px; padding: 3px 12px; cursor: pointer; } .cl:hover { background: var(--hover); }
    .cl .u { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .cl .stt { color: var(--ok); } .cl.bad .stt { color: var(--danger); }
    .cd { padding: 4px 12px 8px 30px; background: var(--surface-2); word-break: break-all; } .cd pre { margin: 0; white-space: pre-wrap; } .cd .lg { color: var(--accent); }
    .varp { min-width: 0; position: relative; display: flex; flex-direction: column; min-height: 0; align-self: stretch; } .vl { overflow: auto; flex: 1; padding: 0 0 4px; }
    .varp .ch { box-sizing: border-box; padding: 0 8px 0 14px; } .varp .vnone { display: flex; align-items: center; padding: 0 14px; margin: 0; box-sizing: border-box; }
    .varp .vused { box-sizing: border-box; } .varp .vh { box-sizing: border-box; display: flex; align-items: center; margin-top: 0; padding: 0 14px; border-bottom: 1px solid var(--line); }
    a.vx { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 6px; color: var(--muted); cursor: pointer; } a.vx:hover { background: var(--hover); color: var(--text); }
    .vgrip2 { position: absolute; top: 0; bottom: 0; left: -5px; width: 8px; cursor: col-resize; z-index: 4; border-radius: 4px; } .vgrip2:hover, .vgrip2:active { background: color-mix(in srgb, var(--accent) 35%, transparent); }
    .vr { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: 6px; align-items: center; padding: 4px 12px; font: 12px var(--mono); }
    .vr .vn { overflow: hidden; text-overflow: ellipsis; } .vr .vv { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); } .vr.no .vn { color: var(--danger); }
    .vr input.vv { min-height: 24px; padding: 1px 6px; font: 12px var(--mono); } .vs { font: 10.5px var(--ui-font, sans-serif); color: var(--faint); }
    .vh { padding: 10px 12px 4px; font-weight: 600; border-top: 1px solid var(--line); margin-top: 6px; }
    .vg { padding: 8px 12px 2px; color: var(--muted); font-size: 12px; display: flex; align-items: center; gap: 6px; }
    .badge { width: 16px; height: 16px; border-radius: 4px; font: 700 10px/16px var(--mono); text-align: center; color: #fff; background: var(--muted); }
    .s-environment { background: #22a06b; } .s-collection { background: #c48a1d; } .s-globals { background: #4f86f7; } .s-session { background: #8b5cf6; } .s-local { background: #e05252; }
    .eg { display: grid; grid-template-columns: 240px 1fr; gap: 12px; min-height: 320px; overflow: hidden; }
    .el { display: flex; flex-direction: column; gap: 4px; border-right: 1px solid var(--line); padding-right: 10px; overflow: auto; }
    .ei { display: flex; padding: 6px 8px; border-radius: 6px; cursor: pointer; } .ei:hover { background: var(--hover); } .ei.on { background: var(--selected); } .ei .ct { margin-left: auto; }
    .el .add { margin: 2px 0; } .ee { overflow: auto; } .ee .row { margin-bottom: 8px; align-items: center; }
    .lk.bad { color: var(--danger); }
    .cks { max-height: 340px; overflow: auto; border: 1px solid var(--line); border-radius: var(--r); }
    .ckh { display: flex; padding: 6px 10px; background: var(--surface-2); } .ckr { display: grid; grid-template-columns: 160px 1fr auto; gap: 8px; padding: 4px 10px; font: 12px var(--mono); }
    .ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tabs.flat { padding: 0; }
    .sum { font-size: 13px; } .steps { overflow: auto; max-height: 340px; border: 1px solid var(--line); border-radius: var(--r); }
  `],
})
export class ApiClient implements OnInit, OnDestroy {
  readonly tab = input.required<TabView>();
  readonly visible = input(true);
  private readonly backend = inject(Backend);
  readonly ui = inject(Ui);
  private readonly rec = inject(Recorder);

  readonly methods = METHODS; readonly modes = MODES; readonly langs = LANGS; readonly snippets = SNIPPETS;
  readonly reqTabs = [{ k: 'docs', l: 'Docs' }, { k: 'params', l: 'Params' }, { k: 'auth', l: 'Authorization' }, { k: 'headers', l: 'Headers' }, { k: 'body', l: 'Body' }, { k: 'scripts', l: 'Scripts' }, { k: 'settings', l: 'Settings' }, { k: 'code', l: 'Code' }];
  readonly methodOpts: ComboOption[] = [...METHODS.map(m => ({ value: m, cls: 'mopt m-' + m })), { value: 'WS', label: 'WebSocket', cls: 'mopt m-WS' }, { value: 'GRPC', label: 'gRPC', cls: 'mopt m-GRPC' }];
  /** What the request is: an HTTP request, a WebSocket or a gRPC call. */
  readonly kind = computed<'http' | 'ws' | 'grpc'>(() => { const m = this.draft().req.method; return m === 'WS' ? 'ws' : m === 'GRPC' ? 'grpc' : 'http'; });
  readonly reqTabsNow = computed(() => {
    const k = this.kind(), t = (x: string) => this.reqTabs.find(y => y.k === x)!;
    if (k === 'ws') return [{ k: 'body', l: 'Message' }, t('params'), t('auth'), t('headers'), t('settings'), t('docs'), t('code')];
    if (k === 'grpc') return [{ k: 'body', l: 'Message' }, t('auth'), { k: 'headers', l: 'Metadata' }, { k: 'grpc', l: 'Service Definition' }, t('scripts'), t('docs'), t('code')];
    return this.reqTabs;
  });
  readonly resTabsNow = computed(() => this.kind() === 'grpc'
    ? [{ k: 'body', l: 'Body' }, { k: 'headers', l: 'Metadata & Trailers' }, { k: 'tests', l: 'Tests' }, { k: 'timeline', l: 'Request' }] : this.resTabs);
  readonly langsNow = computed(() => this.kind() === 'grpc' ? [{ v: 'curl', l: 'grpcurl' }] : this.kind() === 'ws'
    ? [{ v: 'curl', l: 'websocat' }, { v: 'javascript', l: 'JavaScript' }, { v: 'python', l: 'Python (websockets)' }] : LANGS);
  urlHint() {
    const k = this.kind();
    return k === 'ws' ? 'wss://host/path or ws://host:port/path' : k === 'grpc' ? 'host:port, grpc://host:port (plain) or grpcs://host:port (TLS)'
      : 'Enter URL, a path after the session\'s base URL, or paste a cURL command';
  }
  primaryLabel() { const k = this.kind(); return k === 'ws' ? (this.ws() ? 'Disconnect' : this.busy() ? 'Connecting…' : 'Connect') : k === 'grpc' ? (this.busy() ? 'Invoking…' : 'Invoke') : this.busy() ? 'Sending…' : 'Send'; }
  primary() { if (this.kind() === 'ws') void this.wsToggle(); else void this.send(); }
  setMethod(v: string) {
    const m = v.toUpperCase().trim() || 'GET', was = this.kind();
    const p: Partial<HRequest> = { method: m };
    if (m === 'GRPC' && !this.draft().req.body?.raw) p.body = { mode: 'json', raw: '' };
    if ((m === 'WS' || m === 'GRPC') && was === 'http' && (this.draft().req.headers ?? []).every(h => h.key === 'Accept' || h.key === 'Cache-Control')) p.headers = [];
    this.setReq(p);
    if (this.kind() !== was) { if (this.kind() !== 'http') this.reqTab.set('body'); this.resTab.set('body'); if (!this.langsNow().some(l => l.v === this.lang())) this.lang.set('curl'); }
  }

  // ---- WebSocket: one connection per request tab ----
  readonly wsState = signal<Record<number, { id: string; since: number; log: HWsMessage[] }>>({});
  readonly wsLogs = signal<Record<number, HWsMessage[]>>({});
  readonly ws = computed(() => this.wsState()[this.draft().key]);
  readonly wsLog = computed(() => this.wsLogs()[this.draft().key] ?? []);
  readonly wsOpen = signal(-1);
  wsFilter = ''; wsBinary = false;
  readonly tick = signal(0);
  private tickTimer?: ReturnType<typeof setInterval>;
  wsShown() { const f = this.wsFilter.trim().toLowerCase(); this.tick(); return f ? this.wsLog().filter(m => m.text.toLowerCase().includes(f)) : this.wsLog(); }
  wsUptime() { this.tick(); const w = this.ws(); if (!w) return ''; const s = Math.floor((Date.now() - w.since) / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
  private wsPush(key: number, m: HWsMessage) { this.wsLogs.update(l => ({ ...l, [key]: [...(l[key] ?? []), m].slice(-2000) })); }
  private wsKeyOf(id: string) { const e = Object.entries(this.wsState()).find(([, v]) => v.id === id); return e ? +e[0] : -1; }
  private onWs(e: HWsEvent) {
    const key = this.wsKeyOf(e.id);
    if (key < 0) return;
    this.wsPush(key, e.msg);
    if (e.closed) this.wsState.update(l => { const n = { ...l }; delete n[key]; return n; });
  }
  async wsToggle() {
    const d = this.draft(), w = this.ws();
    if (w) { await this.backend.httpWsClose(w.id).catch(() => undefined); return; }
    if (this.busy() || !d.req.url.trim()) return;
    this.setWsBusy(d.key, true);
    const r = this.sendReq(), now = () => new Date().toISOString();
    try {
      let o;
      try { o = await this.backend.httpWsConnect(r); } catch (e) {
        if (!/production session/i.test(errText(e))) throw e;
        if (!(await this.ui.confirm(tr('Connect to a Production API?'), tr('A WebSocket to {0} with the Production session {1}.', r.request.url, this.path()), tr('Connect'), true))) { this.setWsBusy(d.key, false); return; }
        o = await this.backend.httpWsConnect({ ...r, confirmed: true });
      }
      this.wsState.update(l => ({ ...l, [d.key]: { id: o.id, since: Date.now(), log: [] } }));
      this.wsPush(d.key, { dir: 'info', text: `Connected · ${o.handshake.statusText || '101 Switching Protocols'}`, size: 0, at: now() });
      this.res.set(o.handshake);
      this.tickTimer ??= setInterval(() => this.tick.update(n => n + 1), 1000);
      if (d.req.body?.raw?.trim()) this.ui.toast(tr('Connected. Send Message sends the message in the editor.'), 'info');
    } catch (e) {
      this.wsPush(d.key, { dir: 'error', text: errText(e), size: 0, at: now() });
    }
    this.setWsBusy(d.key, false);
  }
  async wsSend() {
    const w = this.ws(), text = this.draft().req.body?.raw ?? '';
    if (!w || !text.trim()) return;
    try { this.wsPush(this.draft().key, await this.backend.httpWsSend(w.id, text, this.wsBinary, this.vars)); }
    catch (e) { this.wsPush(this.draft().key, { dir: 'error', text: errText(e), size: 0, at: new Date().toISOString() }); }
  }
  wsPing() { const w = this.ws(); if (w) void this.backend.httpWsPing(w.id).catch(e => this.ui.toast(errText(e), 'error')); }
  wsKey(ev: KeyboardEvent) { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); void this.wsSend(); } }
  wsClear() { const k = this.draft().key; this.wsLogs.update(l => ({ ...l, [k]: [] })); this.wsOpen.set(-1); }
  wsTime(at: string) { const d = new Date(at); return isNaN(+d) ? at : d.toLocaleTimeString([], { hour12: false }); }
  wsPretty(m: HWsMessage) { if (m.binary) return m.text; try { return JSON.stringify(JSON.parse(m.text), null, 2); } catch { return m.text; } }

  // ---- gRPC: the methods of the server or the .proto files, per request tab ----
  readonly grpcInfo = signal<Record<number, { methods: HGrpcMethod[]; warnings: string[]; source: string }>>({});
  readonly grpcMethods = computed(() => this.grpcInfo()[this.draft().key]?.methods ?? []);
  readonly grpcNote = computed(() => { const g = this.grpcInfo()[this.draft().key]; return g ? `${g.methods.length} ${g.methods.length === 1 ? 'method' : 'methods'} from ${g.source}` : ''; });
  readonly grpcWarn = computed(() => this.grpcInfo()[this.draft().key]?.warnings ?? []);
  readonly grpcBusy = signal(false);
  readonly grpcErr = signal('');
  grpcSource() { return this.grpcNote() || (this.grpcUsesProto() ? tr('Methods from the .proto files (Service Definition)') : tr('Methods from the server\'s reflection')); }
  tabTitle(r: HRequest) {
    if (r.name) return r.name;
    if (r.method === 'GRPC') return r.grpc?.method ? r.grpc.method.split('/').pop()! : r.url;
    return shortPath(r.url);
  }
  grpc(): HGrpcSpec { return this.draft().req.grpc ?? {}; }
  grpcCur() { return this.grpcMethods().find(m => m.name === this.grpc().method); }
  setGrpc(p: Partial<HGrpcSpec>) { this.setReq({ grpc: { ...this.grpc(), ...p } }); }
  grpcUsesProto() { return this.grpc().proto !== undefined; }
  grpcKindText(m?: HGrpcMethod) { return !m ? '' : m.clientStream && m.serverStream ? 'bidirectional stream' : m.clientStream ? 'client stream' : m.serverStream ? 'server stream' : 'unary'; }
  async loadGrpc() {
    const d = this.draft();
    if (this.grpcBusy()) return;
    if (!this.grpcUsesProto() && !d.req.url.trim()) { this.grpcErr.set(tr('Type the server address first (host:port).')); return; }
    this.grpcBusy.set(true); this.grpcErr.set('');
    try {
      const s = await this.backend.httpGrpcDescribe(this.sendReq());
      const src = this.grpc().proto?.trim() ? tr('the .proto files') : tr('the server\'s reflection');
      this.grpcInfo.update(l => ({ ...l, [d.key]: { methods: s.methods ?? [], warnings: s.warnings ?? [], source: src } }));
      if (!this.grpc().method && s.methods?.length === 1) this.pickGrpc(s.methods[0].name);
    } catch (e) { this.grpcErr.set(errText(e)); }
    this.grpcBusy.set(false);
  }
  pickGrpc(name: string) {
    const old = this.grpcCur(), m = this.grpcMethods().find(x => x.name === name);
    const raw = this.draft().req.body?.raw ?? '';
    this.setGrpc({ method: name || undefined });
    if (m && (!raw.trim() || raw.trim() === '{}' || (old && raw === this.grpcExample(old)))) this.setBody({ mode: 'json', raw: this.grpcExample(m) });
  }
  grpcExample(m: HGrpcMethod) { return m.clientStream ? '[\n' + m.example.replace(/^/gm, '  ') + '\n]' : m.example; }
  useGrpcExample() { const m = this.grpcCur(); if (m) this.setBody({ mode: 'json', raw: this.grpcExample(m) }); }
  grpcMenu(ev: MouseEvent) {
    const l = this.grpcMethods();
    if (!l.length) { void this.loadGrpc(); return; }
    this.ui.showMenu(ev, l.map(m => ({ label: (m.name === this.grpc().method ? '✓ ' : '') + m.name + (m.clientStream || m.serverStream ? '  ·  ' + this.grpcKindText(m) : ''), icon: '', action: () => this.pickGrpc(m.name) })));
  }
  async addProto() {
    const p = await this.backend.chooseOpenFile(tr('Choose a .proto file'), [{ displayName: 'Protocol Buffers', pattern: '*.proto' }]).catch(() => '');
    if (p) { const cur = (this.grpc().proto ?? '').trim(); this.setGrpc({ proto: cur ? cur + '; ' + p : p }); }
  }
  async addImportPath() {
    const p = await this.backend.chooseDirectory(tr('Folder where imports are looked up')).catch(() => '');
    if (p) { const cur = (this.grpc().importPaths ?? '').trim(); this.setGrpc({ importPaths: cur ? cur + '; ' + p : p }); }
  }
  readonly bodyKinds = [{ v: '', l: 'none' }, { v: 'form', l: 'form-data' }, { v: 'urlencoded', l: 'x-www-form-urlencoded' }, { v: 'raw', l: 'raw' }, { v: 'binary', l: 'binary' }, { v: 'graphql', l: 'GraphQL' }];
  readonly collTabs = [{ k: 'overview', l: 'Overview' }, { k: 'auth', l: 'Authorization' }, { k: 'scripts', l: 'Scripts' }, { k: 'vars', l: 'Variables' }];
  readonly settingToggles: { k: keyof HSettings; l: string; d: string; inv?: boolean }[] = [
    { k: 'noRedirects', l: 'Automatically follow redirects', d: 'Follow HTTP 3xx answers as redirects.', inv: true },
    { k: 'followMethod', l: 'Follow original HTTP method', d: 'Redirect with the original method and body instead of changing to GET.' },
    { k: 'followAuth', l: 'Follow Authorization header', d: 'Keep the Authorization header when a redirect goes to another host.' },
    { k: 'removeReferer', l: 'Remove referer header on redirect', d: 'Send no Referer header after a redirect.' },
    { k: 'noEncode', l: 'Encode URL automatically', d: 'Encode the query parameters; off sends them as typed.', inv: true },
    { k: 'noCookies', l: 'Disable cookie jar', d: 'Neither send the cookies kept nor keep the ones this answer sets.' },
  ];
  readonly resTabs = [{ k: 'body', l: 'Body' }, { k: 'headers', l: 'Headers' }, { k: 'cookies', l: 'Cookies' }, { k: 'tests', l: 'Tests' }, { k: 'timeline', l: 'Timeline' }];
  readonly presets: HKV[] = [
    { key: 'Accept', value: 'application/json', desc: 'answer in JSON' },
    { key: 'Accept', value: 'application/yang-data+json', desc: 'RESTCONF, JSON' },
    { key: 'Accept', value: 'application/yang-data+xml', desc: 'RESTCONF, XML' },
    { key: 'Accept', value: 'application/xml', desc: 'answer in XML' },
    { key: 'Content-Type', value: 'application/json', desc: 'JSON body' },
    { key: 'Content-Type', value: 'application/yang-data+json', desc: 'RESTCONF body' },
    { key: 'Cache-Control', value: 'no-cache', desc: 'no cached answer' },
    { key: 'Accept-Encoding', value: 'gzip, deflate', desc: 'compressed answer' },
    { key: 'Accept-Language', value: 'en-US', desc: 'language' },
    { key: 'X-Request-Id', value: '{{$guid}}', desc: 'a new id each time' },
    { key: 'If-None-Match', value: '"etag"', desc: 'only if changed' },
    { key: 'If-Match', value: '"etag"', desc: 'only if not changed' },
    { key: 'Connection', value: 'close', desc: 'no keep-alive' },
  ];
  /** Header names not used yet in this request (the row's own stays), with what each is for. */
  keyOpts(cur: string): ComboOption[] {
    const used = new Set((this.draft().req.headers ?? []).map(h => h.key.toLowerCase()));
    return HTTP_HEADERS.filter(h => !used.has(h.key.toLowerCase()) || h.key.toLowerCase() === cur.toLowerCase()).map(h => ({ value: h.key, hint: h.desc }));
  }
  valueOpts(key: string): ComboOption[] { return headerValues(key).map(v => ({ value: v })); }
  hasHeader(k: string, v?: string) { return (this.draft().req.headers ?? []).some(h => !h.off && h.key.toLowerCase() === k.toLowerCase() && (v === undefined || h.value === v)); }
  addPreset(i: number) {
    const p = this.presets[i];
    const hs = (this.draft().req.headers ?? []).filter(h => h.key.trim());
    const same = hs.find(h => h.key.toLowerCase() === p.key.toLowerCase());
    if (same) same.value = p.value; else hs.push({ key: p.key, value: p.value });
    this.setReq({ headers: hs });
  }
  hostOf() {
    const u = this.draft().req.url.trim(), base = this.sess()?.apiBaseUrl ?? '';
    try { return new URL(/^https?:/i.test(u) ? u : base).host; } catch { return ''; }
  }
  bodyType() { const m = this.draft().req.body?.mode; return ({ json: 'application/json', text: 'text/plain', xml: 'application/xml', urlencoded: 'application/x-www-form-urlencoded', form: 'multipart/form-data', graphql: 'application/json' } as Record<string, string>)[m ?? ''] ?? ''; }
  readonly commonHeaders = ['Accept', 'Content-Type', 'Authorization', 'Cache-Control', 'If-Match', 'If-None-Match', 'User-Agent', 'X-Request-Id', 'X-Auth-Token', 'X-API-Key'];

  filter = '';
  readonly path = signal('');
  readonly sess = signal<Session | null>(null);
  readonly env = signal('');
  readonly token = signal<{ held: boolean; expires?: string } | null>(null);
  readonly apiFilter = (n: SessionNode) => n.protocol === 'API';
  readonly sessions = computed(() => flat(this.ui.tree()).filter(this.apiFilter));
  readonly colls = signal<HCollection[]>([]);
  /** Collections and folders that are open: kept, so the tree is as it was left. */
  readonly opened = signal<Set<string>>(readOpened());
  private readonly keepOpened = effect(() => { const l = [...this.opened()].slice(-500); try { localStorage.setItem('tw.api.opened', JSON.stringify(l)); } catch { /* not kept */ } });
  readonly draft = signal<Draft>(mkDraft(newReq()));
  /** The open request tabs; the active one's live copy is draft(). */
  readonly openTabs = signal<Draft[]>([this.draft()]);
  readonly active = signal(0);
  readonly scriptTab = signal<'pre' | 'post'>('post');
  readonly showHidden = signal(false);
  readonly bulk = signal<'' | 'params' | 'headers'>('');
  bulkText = '';
  readonly varsOpen = signal(false);
  readonly varList = signal<HVar[]>([]);
  /** The environment variable open in the row editor (-1 = none). */
  readonly varEdit = signal(-1);
  toggleVarEdit(i: number) { this.varEdit.set(this.varEdit() === i ? -1 : i); }
  readonly known = computed(() => new Set(this.varList().filter(v => v.value !== '' || v.secret).map(v => v.name)));
  readonly envList = signal<HEnv[]>([]);
  readonly envId = signal(readEnv());
  readonly envName = computed(() => this.envList().find(e => e.id === this.envId())?.name ?? '');
  readonly envsOpen = signal(false);
  readonly envEdit = signal<HEnv | null>(null);
  readonly reveal = signal<Set<number>>(new Set());
  envImportText = '';
  readonly cookiesOpen = signal(false);
  readonly cookieList = signal<HHostCookies[]>([]);
  readonly collEdit = signal<HCollection | null>(null);
  readonly collTab = signal('overview');
  readonly consoleOpen = signal(false);
  readonly consoleLog = signal<ConsoleEntry[]>([]);
  readonly reqTab = signal('params');
  readonly resTab = signal('body');
  readonly res = signal<HResponse | null>(null);
  /** Requests on their way, by tab (its draft key): every tab sends, waits and is cancelled on its own, and the
   *  answer goes to the tab that sent it - another tab can send meanwhile. */
  readonly pending = signal<Record<number, { id: string; t0: number }>>({});
  private readonly wsBusy = signal<Record<number, true>>({});
  private setWsBusy(key: number, on: boolean) { this.wsBusy.update(m => { const n = { ...m }; if (on) n[key] = true; else delete n[key]; return n; }); }
  /** This tab is waiting (its request, or a WebSocket connecting). */
  readonly busy = computed(() => !!this.wsBusy()[this.draft().key] || !!this.pending()[this.draft().key]);
  isPending(key: number) { return !!this.pending()[key]; }
  private readonly now = signal(Date.now());
  private nowT?: ReturnType<typeof setInterval>;
  /** The seconds this tab's request has been waiting. */
  readonly elapsed = computed(() => { const p = this.pending()[this.draft().key]; return p ? Math.max(0, Math.floor((this.now() - p.t0) / 1000)) : 0; });
  private setPending(key: number, v: { id: string; t0: number } | null) {
    this.pending.update(m => { const n = { ...m }; if (v) n[key] = v; else delete n[key]; return n; });
    const any = Object.keys(this.pending()).length > 0;
    if (any && !this.nowT) this.nowT = setInterval(() => this.now.set(Date.now()), 500);
    if (!any && this.nowT) { clearInterval(this.nowT); this.nowT = undefined; }
  }
  /** An answer goes to the tab that sent it, also when another tab is open now (a closed tab drops it). */
  private putRes(key: number, res: HResponse | null) {
    if (this.draft().key === key) this.res.set(res);
    else this.openTabs.update(l => l.map(t => t.key === key ? { ...t, res } : t));
  }
  /** Cancel: stops the request now (the window is free at once; the server may still get it). */
  /** Shows the progress bar sweeping back (right to left) for a moment after Cancel. */
  readonly barBack = signal(false);
  private barBackT?: ReturnType<typeof setTimeout>;
  cancelSend() {
    const p = this.pending()[this.draft().key]; if (!p) return;
    this.barBack.set(true); clearTimeout(this.barBackT); this.barBackT = setTimeout(() => this.barBack.set(false), 460);
    void this.backend.httpCancel(p.id).catch(() => {});
  }
  readonly pretty = signal(true);
  /** The answer's body in plain black / white instead of colours (kept for this viewer). */
  readonly mono = signal(readMono());
  toggleMono() { this.mono.update(v => !v); try { localStorage.setItem('tw.api.mono', this.mono() ? '1' : ''); } catch { /* not kept */ } }
  readonly history = signal<HHistoryItem[]>([]);
  readonly lang = signal('curl');
  readonly code = signal('');
  readonly renaming = signal('');
  renameText = '';
  /** Variables set by scripts in this tab (sent with the next requests). */
  private vars: Record<string, string> = {};

  readonly importOpen = signal(false);
  importText = ''; importName = ''; importUseSession = true;
  readonly importErr = signal('');
  readonly saveOpen = signal(false);
  saveName = ''; saveDefault = ''; saveColl = ''; saveNewColl = ''; saveFolder = '';
  readonly runColl = signal<HCollection | null>(null);
  runEnvId = '';
  runFolder = ''; runSession = ''; runEnv = ''; runIter = 1; runDelay = 0; runStop = false; runData = '';
  readonly running = signal(false);
  readonly runSteps = signal<HRunStep[]>([]);
  readonly runRes = signal<HRunResult | null>(null);
  readonly runErr = signal('');

  readonly prod = computed(() => this.env() === 'production' || this.sess()?.environment === 'production');
  readonly failed = computed(() => (this.res()?.tests ?? []).filter(t => !t.pass).length);
  readonly jsonHtml = computed(() => { const r = this.res(); return r ? jsonHtml(r.body) : ''; });
  private offRun: (() => void) | null = null;
  private offMon: (() => void) | null = null;

  private vh = inject(VarHover);
  private apiCtx = inject(ApiContext);
  private aiChat = inject(AIChat);
  private readonly ctxFn = () => this.aiContext();
  constructor() {
    // the {{variable}} hover boxes of the variable fields read and set these
    effect(() => { const l = this.varList(), env = this.envName(); untracked(() => { this.vh.vars.set(l); this.vh.target.set(env ? 'environment ' + env : 'globals'); this.vh.setter = (n, v) => this.setVarValue(n, v); }); });
    effect(() => { if (this.visible()) this.apiCtx.get = this.ctxFn; });

    // the variables panel follows the rows of the request (its name row, the URL row, the request's tabs)
    effect(() => { if (this.varsOpen()) { this.reqH(); this.viewOn(); this.active(); requestAnimationFrame(() => this.alignVars()); } });
    effect(() => { this.draftKey(); untracked(() => this.genNote.set('')); });
    effect(() => { if (this.ui.apiImportAsked() && this.visible()) { this.importOpen.set(true); this.ui.apiImportAsked.set(0); } });
  }

  async ngOnInit() {
    // closing this API Client asks first when requests have changes that are not saved (see Tabs.close)
    this.apiCtx.unsaved.set(this.tab().id, () => this.openTabs().map((t, i) => i === this.active() ? this.draft() : t)
      .filter(d => d.dirty && (d.coll || d.req.url.trim())).map(d => d.req.name || d.req.method + ' ' + shortPath(d.req.url)));
    void this.loadExtras();
    if (!this.ui.tree()) this.ui.tree.set(await this.backend.getSessionTree().catch(() => null));
    const p = this.tab().apiSession || '';
    if (p) await this.choose(p);
    else if (this.sessions().length === 1) await this.choose(this.sessions()[0].path);
    await this.loadColls();
    void this.loadSpecs();
    await this.loadEnvs();
    this.history.set(await this.backend.httpHistory().catch(() => []));
    void this.refreshVars();
    this.offMon = this.backend.on('api:monitor', () => void this.loadExtras());
    this.offRun = this.backend.on('http:run', (st: HRunStep) => { if (this.running()) this.runSteps.update(l => [...l, st]); });
    this.offWs = this.backend.on('api:ws', (e: HWsEvent) => this.onWs(e));
  }
  private offWs?: () => void;
  ngOnDestroy() {
    this.offRun?.(); this.offMon?.(); this.offWs?.(); this.offLoad?.();
    if (this.apiCtx.get === this.ctxFn) this.apiCtx.get = null;
    this.apiCtx.unsaved.delete(this.tab().id);
    for (const p of Object.values(this.pending())) void this.backend.httpCancel(p.id).catch(() => undefined);
    if (this.nowT) clearInterval(this.nowT);
    for (const w of Object.values(this.wsState())) void this.backend.httpWsClose(w.id).catch(() => undefined);
    if (this.tickTimer) clearInterval(this.tickTimer);
  }

  async choose(p: string) {
    this.path.set(p);
    this.sess.set(p ? await this.backend.getSession(p).catch(() => null) : null);
    this.vars = { ...this.typed }; // values typed by hand stay; those set by scripts belong to the session
    void this.loadToken();
    void this.refreshVars();
  }
  async loadToken() { this.token.set(this.path() ? await this.backend.httpToken(this.path(), this.env()).catch(() => null) : null); }
  sessEnvName() { const e = this.sess()?.environment; return e ? e.charAt(0).toUpperCase() + e.slice(1) : 'Session'; }
  authName(a: string) { return AUTH_NAMES[a] ?? a; }
  authHeader() { const s = this.sess(); if (!s) return ''; return s.apiAuth === 'apikey' ? (s.apiKeyIn === 'query' ? '?' : '') + (s.apiKeyName || 'X-API-Key') : s.apiAuth === 'login' && s.apiKeyName ? s.apiKeyName : 'Authorization'; }
  editSession() { if (this.path()) void this.ui.editSession(this.path(), undefined, true).then(() => this.choose(this.path())); }

  async loadColls() {
    const list = await this.backend.httpCollections().catch(() => []);
    const full = await Promise.all(list.map(c => this.backend.httpCollection(c.id).catch(() => null)));
    this.colls.set(full.filter((c): c is HCollection => !!c));
  }
  collName(id: string) { return this.colls().find(c => c.id === id)?.name ?? id; }
  isOpen(k: string) { return this.opened().has(k) || !!this.filter.trim(); }
  toggle(k: string) { const s = new Set(this.opened()); if (s.has(k)) s.delete(k); else s.add(k); this.opened.set(s); }

  /** A collection's requests under their folders (folders first), filtered. */
  rows(c: HCollection): Row[] {
    const q = this.filter.trim().toLowerCase();
    const reqs = c.requests.filter(r => !q || (r.name + ' ' + r.url + ' ' + r.method + ' ' + (r.folder ?? '')).toLowerCase().includes(q));
    const out: Row[] = [];
    const walk = (prefix: string, depth: number) => {
      const subs = new Set<string>();
      for (const r of reqs) {
        const f = r.folder ?? '';
        if (prefix ? f.startsWith(prefix + '/') : f !== '') subs.add((prefix ? prefix + '/' : '') + f.slice(prefix ? prefix.length + 1 : 0).split('/')[0]);
      }
      for (const f of [...subs].sort()) {
        const open = this.isOpen('f:' + c.id + ':' + f);
        out.push({ kind: 'folder', depth, folder: f, name: f.split('/').pop(), open, coll: c.id });
        if (open) walk(f, depth + 1);
      }
      for (const r of reqs) if ((r.folder ?? '') === prefix) out.push({ kind: 'req', depth, req: r, coll: c.id });
    };
    walk('', 0);
    return out;
  }

  openReq(c: HCollection, r: HRequest) {
    const i = this.openTabs().findIndex((t, j) => { const d = j === this.active() ? this.draft() : t; return d.coll === c.id && d.id === r.id; });
    if (i >= 0) {
      this.switchTab(i);
      // its tab has changes that are not saved: say so, with the way back to the saved request
      if (this.draft().dirty) void this.askUnsaved(r);
      return;
    }
    this.openDraft(mkDraft(withQuery(structuredClone(r)), c.id, r.id ?? ''));
    if (c.session && c.session !== this.path() && !this.path()) void this.choose(c.session);
    else void this.refreshVars();
    if (this.reqTab() === 'code') void this.loadCode();
  }
  histMenu(ev: MouseEvent, h: HHistoryItem) {
    ev.preventDefault();
    this.ui.showMenu(ev, [
      { label: 'Open', icon: 'open', action: () => this.openHist(h) },
      { label: 'Save to a Collection…', icon: 'save', action: () => { this.openHist(h); this.askSave(); } },
      { label: 'Copy URL', icon: 'copy', action: () => this.copy(h.url || h.request.url) },
    ]);
  }
  // ---- the side panel: its width (dragged, kept) and History (folded by default, kept) ----
  readonly sideW = signal(readNum('tw.api.sideW', 270));
  readonly histOpen = signal(readNum('tw.api.histOpen', 0) === 1);
  toggleHist() { this.histOpen.update(v => !v); try { localStorage.setItem('tw.api.histOpen', this.histOpen() ? '1' : '0'); } catch { /* not kept */ } }
  setSideW(w: number) { this.sideW.set(Math.round(Math.max(180, Math.min(w, Math.max(260, window.innerWidth * 0.5))))); try { localStorage.setItem('tw.api.sideW', String(this.sideW())); } catch { /* not kept */ } }
  gripDown(e: MouseEvent) {
    e.preventDefault();
    const x0 = e.clientX, w0 = this.sideW();
    const move = (m: MouseEvent) => this.sideW.set(Math.max(180, Math.min(w0 + m.clientX - x0, Math.max(260, window.innerWidth * 0.5))));
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); document.body.style.cursor = ''; this.setSideW(this.sideW()); };
    document.body.style.cursor = 'col-resize';
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  }
  /** The request pane's height in px (0 = the usual share), dragged at the edge above the response and kept. */
  readonly reqH = signal(readNum('tw.api.reqH', 0));
  setReqH(h: number) { this.reqH.set(Math.round(h)); try { localStorage.setItem('tw.api.reqH', String(this.reqH())); } catch { /* not kept */ } }
  vgripDown(e: MouseEvent, split: HTMLElement) {
    e.preventDefault();
    const top = split.getBoundingClientRect().top, max = split.clientHeight - 98;
    const move = (m: MouseEvent) => this.reqH.set(Math.max(90, Math.min(m.clientY - top - 1, max)));
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); document.body.style.cursor = ''; this.setReqH(this.reqH()); };
    document.body.style.cursor = 'row-resize';
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  }
  /** Right-click items for selected text in the request body and the response: Set as Variable, Ask AI. */
  readonly textMenu = (sel: string): MenuItem[] => [
    { label: 'Set as Variable…', disabled: !sel.trim(), action: () => void this.setAsVar(sel) },
    { label: 'Ask AI', disabled: !sel.trim(), action: () => this.aiChat.askAbout(tr('Selected in {0}', this.draft().req.name || shortPath(this.draft().req.url)), sel) },
  ];
  resTextMenu(e: MouseEvent) {
    e.preventDefault();
    const sel = window.getSelection()?.toString() ?? '', body = this.res()?.body ?? '';
    const copy = (x: string) => void this.backend.clipboardSet(x).then(() => this.ui.toast(tr('Copied'), 'success')).catch(() => {});
    const uri = (enc: boolean) => { try { copy(enc ? encodeURIComponent(sel) : decodeURIComponent(sel)); } catch { this.ui.toast(tr('Not URI-encoded text'), 'error'); } };
    this.ui.showMenu(e, [...this.textMenu(sel), { separator: true },
      { label: 'Copy', icon: 'copy', disabled: !sel, action: () => copy(sel) },
      { label: 'Copy Body', icon: 'copy', disabled: !body, action: () => copy(body) },
      { separator: true },
      { label: 'Copy EncodeURIComponent', disabled: !sel, action: () => uri(true) },
      { label: 'Copy DecodeURIComponent', disabled: !sel, action: () => uri(false) },
    ]);
  }
  private async setAsVar(sel: string) {
    const v = sel.trim().replace(/^"(.*)"$/s, '$1');
    const where = this.envName() ? tr('environment {0}', this.envName()) : tr('the globals');
    const name = (await this.ui.input(tr('Set as Variable'), tr('A name for "{0}" (kept where that variable already is, else in {1}; use it as {{name}})', v.length > 60 ? v.slice(0, 60) + '…' : v, where), ''))?.trim().replace(/^\{\{|\}\}$/g, '');
    if (!name) return;
    await this.setVarValue(name, v);
  }
  openHist(h: HHistoryItem) {
    this.openDraft(mkDraft(withQuery(structuredClone(h.request)), '', '', true));
    if (h.session && h.session !== this.path()) void this.choose(h.session);
    if (h.env !== undefined) this.env.set(h.env ?? '');
  }
  /** Opens a draft in a new tab (or in the active one when it is an empty, untouched request). */
  private openDraft(d: Draft) {
    const cur = this.draft();
    if (!cur.dirty && !cur.coll && !cur.req.url.trim()) {
      this.draft.set(d); this.res.set(null);
      this.openTabs.update(l => l.map((t, i) => i === this.active() ? d : t));
      return;
    }
    this.stash();
    this.openTabs.update(l => [...l, d]);
    this.active.set(this.openTabs().length - 1);
    this.draft.set(d); this.res.set(null);
  }
  private stash() { const a = this.active(), d = { ...this.draft(), res: this.res() }; this.openTabs.update(l => l.map((t, i) => i === a ? d : t)); }
  switchTab(i: number) {
    if (i === this.active()) return;
    this.stash();
    const d = this.openTabs()[i];
    this.active.set(i); this.draft.set(d); this.res.set(d.res ?? null); this.bulk.set('');
    void this.refreshVars();
    if (this.reqTab() === 'code') void this.loadCode();
  }
  newTab() { this.stash(); const d = mkDraft(newReq()); this.openTabs.update(l => [...l, d]); this.active.set(this.openTabs().length - 1); this.draft.set(d); this.res.set(null); }
  async closeTab(i: number, ev?: Event) {
    ev?.stopPropagation();
    const d = i === this.active() ? this.draft() : this.openTabs()[i];
    if (d.dirty && (d.req.url.trim() || d.coll) && !(await this.ui.confirm(tr('Close Request'), tr('{0} has changes that are not saved. Close it anyway?', d.req.name || d.req.url || tr('This request')), tr('Close'), true))) return;
    this.stash();
    const pend = this.pending()[d.key];
    if (pend) { void this.backend.httpCancel(pend.id).catch(() => {}); this.setPending(d.key, null); }
    const w = this.wsState()[d.key];
    if (w) void this.backend.httpWsClose(w.id).catch(() => undefined);
    const l = this.openTabs().filter((_, j) => j !== i);
    if (!l.length) l.push(mkDraft(newReq()));
    const a = Math.min(i <= this.active() ? Math.max(0, this.active() - (i < this.active() ? 1 : 0)) : this.active(), l.length - 1);
    this.openTabs.set(l); this.active.set(a); this.draft.set(l[a]); this.res.set(l[a].res ?? null);
  }
  setReq(p: Partial<HRequest>) { this.draft.update(d => ({ ...d, req: { ...d.req, ...p }, dirty: true })); }
  /** The URL changed: a pasted cURL command becomes the request; the query goes to Params, :names to Path Variables. */
  setUrl(u: string) {
    if (/^\s*curl\s/i.test(u)) { void this.pasteCurl(u); return; }
    const d = this.draft().req, q = u.indexOf('?');
    let params = d.params ?? [];
    if (q >= 0) {
      const kept = params.filter(p => p.off);
      params = [...u.slice(q + 1).split('&').filter(x => x).map(x => { const i = x.indexOf('='); return { key: i < 0 ? x : x.slice(0, i), value: i < 0 ? '' : x.slice(i + 1) }; }), ...kept];
    } else if ((d.url ?? '').includes('?')) params = params.filter(p => p.off);
    const names = pathNames(u), old = new Map((d.pathVars ?? []).map(p => [p.key, p]));
    const pathVars = names.map(n => old.get(n) ?? { key: n, value: '' });
    this.setReq({ url: q >= 0 ? u.slice(0, q) + '?' + u.slice(q + 1) : u, params, pathVars });
  }
  private async pasteCurl(text: string) {
    try {
      const r = withQuery(await this.backend.httpParseCurl(text));
      this.setReq({ ...r, id: undefined, name: this.draft().req.name || r.name, pathVars: pathNames(r.url).map(k => ({ key: k, value: '' })) });
    } catch (e) { this.ui.toast(errText(e), 'error'); }
  }
  /** Params changed: rebuild the URL's query. */
  urlFromParams() {
    const d = this.draft().req, base = d.url.split('?')[0];
    const q = (d.params ?? []).filter(p => !p.off && p.key).map(p => p.key + (p.value !== '' ? '=' + p.value : '')).join('&');
    this.setReq({ url: q ? base + '?' + q : base });
  }
  setBody(p: Partial<NonNullable<HRequest['body']>>) {
    this.draft.update(d => {
      const body = { ...(d.req.body ?? {}), ...p };
      if ((p.mode === 'urlencoded' || p.mode === 'form') && !body.form?.length) body.form = [{ key: '', value: '' }];
      const req = { ...d.req, body };
      if (p.mode && p.mode !== '' && d.req.method === 'GET') req.method = 'POST';
      return { ...d, req, dirty: true };
    });
  }
  touch() { this.draft.update(d => ({ ...d, dirty: true })); }
  add(k: 'params' | 'headers') { this.draft.update(d => ({ ...d, req: { ...d.req, [k]: [...(d.req[k] ?? []), { key: '', value: '' }] }, dirty: true })); }
  addForm() { this.setBody({ form: [...(this.draft().req.body?.form ?? []), { key: '', value: '' }] }); }
  del(l: HKV[], i: number) { l.splice(i, 1); this.draft.update(d => ({ ...d, req: { ...d.req }, dirty: true })); }
  count(k: string): number {
    const r = this.draft().req;
    if (k === 'params') return (r.params ?? []).filter(p => p.key && !p.off).length;
    if (k === 'headers') return (r.headers ?? []).filter(p => p.key && !p.off).length + (this.kind() === 'http' ? this.autoHeaders().length : 0);
    return 0;
  }
  dot(k: string): boolean {
    const r = this.draft().req;
    if (k === 'auth') return !!r.auth;
    if (k === 'body') return !!r.body?.mode;
    if (k === 'scripts') return !!(r.tests?.trim() || r.preScript?.trim());
    if (k === 'docs') return !!r.description?.trim();
    if (k === 'settings') return !!r.settings && Object.values(r.settings).some(v => v !== undefined && v !== '' && v !== false);
    return false;
  }
  /** Headers Termwright adds when it sends (Postman's hidden headers). */
  autoHeaders(): HKV[] {
    const out: HKV[] = [], r = this.draft().req, s = this.sess();
    const mode = r.auth || this.collAuth();
    if (mode === 'bearer' || mode === 'basic' || mode === 'oauth2') out.push({ key: 'Authorization', value: mode === 'basic' ? 'Basic ••••••••' : 'Bearer ••••••••', desc: 'from Authorization' });
    else if (mode === 'digest') out.push({ key: 'Authorization', value: 'Digest ••••••••', desc: 'from Authorization, after the server\'s 401 challenge' });
    else if (mode === 'ntlm') out.push({ key: 'Authorization', value: 'NTLM ••••••••', desc: 'from Authorization (negotiated with the server)' });
    else if (mode === 'hawk') out.push({ key: 'Authorization', value: 'Hawk ••••••••', desc: 'from Authorization' });
    else if (mode === 'oauth1') { const a = r.auth ? r.authData : this.collAuthData(); if (!a?.in) out.push({ key: 'Authorization', value: 'OAuth ••••••••', desc: 'from Authorization' }); }
    else if (mode === 'awsv4') { out.push({ key: 'Authorization', value: 'AWS4-HMAC-SHA256 ••••••••', desc: 'from Authorization' }); out.push({ key: 'X-Amz-Date', value: '<when sent>', desc: 'from Authorization' }); }
    else if (mode === 'apikey') { const a = r.auth ? r.authData : this.collAuthData(); if (a?.in !== 'query') out.push({ key: a?.key || 'API key', value: '••••••••', desc: 'from Authorization' }); }
    else if (mode !== 'none' && s?.apiAuth) out.push({ key: this.authHeader(), value: '••••••••', desc: '🔒 the session\'s authentication' });
    const ct = this.bodyType();
    if (ct && !this.hasHeader('Content-Type')) out.push({ key: 'Content-Type', value: ct, desc: 'from the Body' });
    if (!this.hasHeader('Host')) out.push({ key: 'Host', value: this.hostOf() || '(from the URL)', desc: 'from the URL' });
    if (!this.hasHeader('User-Agent')) out.push({ key: 'User-Agent', value: 'Termwright', desc: 'added by Termwright' });
    if (!this.hasHeader('Accept-Encoding')) out.push({ key: 'Accept-Encoding', value: 'gzip', desc: 'added by Termwright' });
    if (!this.hasHeader('Connection')) out.push({ key: 'Connection', value: 'keep-alive', desc: 'added by Termwright' });
    return out;
  }
  private coll() { return this.colls().find(c => c.id === this.draft().coll); }
  collAuth() { return this.coll()?.auth ?? ''; }
  collAuthData() { return this.coll()?.authData; }
  collScript() { const c = this.coll(); return this.scriptTab() === 'pre' ? !!c?.preScript?.trim() : !!c?.tests?.trim(); }
  inheritText() {
    const c = this.coll(), name = (v: string) => AUTH_TYPES.find(t => t.v === v)?.l ?? v;
    if (c?.auth) return tr('From the collection {0}: {1}.', c.name, c.auth === 'none' ? 'No Auth' : name(c.auth));
    const s = this.sess();
    if (s) return s.apiAuth ? tr('From the API session {0}: {1} (its secrets are in the credential store).', s.name, this.authName(s.apiAuth)) : tr('The API session {0} has no authentication.', s.name);
    return tr('No session and no collection authorization: nothing is sent.');
  }
  // ---- body ----
  bodyKind() { const m = this.draft().req.body?.mode ?? ''; return RAW_LANGS.some(l => l.v === m) ? 'raw' : m; }
  setKind(k: string) { this.setBody({ mode: k === 'raw' ? (RAW_LANGS.some(l => l.v === this.draft().req.body?.mode) ? this.draft().req.body!.mode : 'json') : k }); }
  rawLabel() { return RAW_LANGS.find(l => l.v === this.draft().req.body?.mode)?.l ?? 'JSON'; }
  langMenu(ev: MouseEvent) { this.ui.showMenu(ev, RAW_LANGS.map(l => ({ label: (l.v === this.draft().req.body?.mode ? '✓ ' : '') + l.l, icon: '', action: () => this.setBody({ mode: l.v }) }))); }
  async pickFile(p: HKV) { const f = await this.backend.chooseOpenFile(tr('File to send')).catch(() => ''); if (f) { p.value = f; this.touch(); } }
  async pickBinary() { const f = await this.backend.chooseOpenFile(tr('File to send')).catch(() => ''); if (f) this.setBody({ file: f }); }
  // ---- settings ----
  st(): HSettings { return this.draft().req.settings ?? {}; }
  isOn(o: { k: keyof HSettings; inv?: boolean }) { const v = !!this.st()[o.k]; return o.inv ? !v : v; }
  flip(o: { k: keyof HSettings; inv?: boolean }, on: boolean) { this.setSt({ [o.k]: o.inv ? !on : on } as Partial<HSettings>); }
  setSt(p: Partial<HSettings>) {
    const n: HSettings = { ...this.st(), ...p };
    for (const k of Object.keys(n) as (keyof HSettings)[]) if (n[k] === undefined || n[k] === '' || n[k] === false || n[k] === 0) delete n[k];
    this.setReq({ settings: Object.keys(n).length ? n : undefined });
  }
  // ---- bulk edit ----
  toggleBulk(k: 'params' | 'headers') {
    if (this.bulk() === k) { this.bulk.set(''); return; }
    this.bulkText = (this.draft().req[k] ?? []).filter(p => p.key).map(p => (p.off ? '//' : '') + p.key + ':' + p.value).join('\n');
    this.bulk.set(k);
  }
  bulkApply(k: 'params' | 'headers') {
    const l: HKV[] = this.bulkText.split('\n').map(x => x.trim()).filter(x => x && x !== '//').map(x => {
      const off = x.startsWith('//'); if (off) x = x.slice(2);
      const i = x.indexOf(':');
      return { key: (i < 0 ? x : x.slice(0, i)).trim(), value: i < 0 ? '' : x.slice(i + 1).trim(), off: off || undefined };
    });
    this.setReq({ [k]: l });
    if (k === 'params') this.urlFromParams();
  }
  // ---- header presets ----
  presetMenu(ev: MouseEvent) {
    const saved = readPresets();
    this.ui.showMenu(ev, [
      ...this.presets.map((h, i) => ({ label: h.key + ': ' + h.value, hint: h.desc, icon: '', disabled: this.hasHeader(h.key, h.value), action: () => this.addPreset(i) })),
      ...(saved.length ? [{ separator: true }, ...saved.map(p => ({ label: tr('Preset: {0}', p.name), hint: (p.headers?.length ?? 0) + ' headers', icon: '', action: () => this.applyPreset(p.headers) }))] : []),
      { separator: true },
      { label: 'Save These Headers as a Preset…', icon: 'save', disabled: !(this.draft().req.headers ?? []).some(h => h.key), action: () => void this.savePreset() },
      ...saved.map(p => ({ label: tr('Remove Preset: {0}', p.name), icon: 'trash', action: () => writePresets(readPresets().filter(x => x.name !== p.name)) })),
    ]);
  }
  private applyPreset(hs: HKV[]) {
    const cur = (this.draft().req.headers ?? []).filter(h => h.key.trim());
    for (const h of hs) { const same = cur.find(x => x.key.toLowerCase() === h.key.toLowerCase()); if (same) same.value = h.value; else cur.push({ ...h }); }
    this.setReq({ headers: cur });
  }
  private async savePreset() {
    const name = (await this.ui.input(tr('Save Header Preset'), tr('Name'), ''))?.trim();
    if (!name) return;
    writePresets([...readPresets().filter(p => p.name !== name), { name, headers: (this.draft().req.headers ?? []).filter(h => h.key).map(h => ({ key: h.key, value: h.value })) }]);
    this.ui.toast(tr('Saved the preset {0}', name), 'success');
  }
  // ---- menus ----
  sendMenu(ev: MouseEvent) { this.ui.showMenu(ev, [{ label: 'Send', icon: 'play', action: () => void this.send() }, { label: 'Send and Download', icon: 'download', action: () => void this.send(true) }]); }
  /** The ⋯ of the name row: the Save menu, and Send and Download. */
  /** Opens a header menu under its button instead of at the pointer. */
  private under(ev: MouseEvent): MouseEvent {
    const r = (ev.currentTarget as HTMLElement | null)?.getBoundingClientRect?.();
    if (!r) return ev;
    return { preventDefault: () => ev.preventDefault(), stopPropagation: () => ev.stopPropagation(), clientX: r.left, clientY: r.bottom + 4 } as unknown as MouseEvent;
  }
  /** The name box is as wide as the name (16 to 44 characters), so the session and environment beside it keep their room. */
  readonly nameSize = computed(() => Math.max(16, Math.min(44, (this.draft().req.name || '').length + 2)));
  /** ⋯ beside Save: Save is the button itself, so the menu has the other ways. */
  moreMenu(ev: MouseEvent) {
    this.ui.showMenu(this.under(ev), [{ label: 'Save As…', icon: 'save-as-c', action: () => this.askSave() },
      { label: 'Duplicate in a New Tab', icon: 'copy', action: () => this.openDraft(mkDraft(structuredClone({ ...this.draft().req, id: undefined, name: (this.draft().req.name || '') + ' copy' }), '', '', true)) },
      { label: 'Revert to Saved', icon: 'undo-c', disabled: !this.draft().dirty || !this.savedReq(), action: () => this.revert() },
      { separator: true }, { label: 'Send and Download', icon: 'download', disabled: !this.draft().req.url.trim() || this.busy(), action: () => void this.send(true) }]);
  }
  // ---- the variables panel: as wide as you make it, its rows in line with the rows of the request ----
  readonly varsW = signal(readNum('tw.api.varsW', 340));
  setVarsW(w: number) { this.varsW.set(Math.round(Math.max(260, Math.min(w, Math.max(300, window.innerWidth * 0.45))))); try { localStorage.setItem('tw.api.varsW', String(this.varsW())); } catch { /* not kept */ } }
  varsGripDown(e: MouseEvent) {
    e.preventDefault();
    const x0 = e.clientX, w0 = this.varsW();
    const move = (m: MouseEvent) => this.varsW.set(Math.round(Math.max(260, Math.min(w0 + x0 - m.clientX, window.innerWidth * 0.45))));
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); document.body.style.cursor = ''; this.setVarsW(this.varsW()); };
    document.body.style.cursor = 'col-resize';
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  }
  /** Offsets that put the panel's title on the row of the request's name, its first row on the URL row and
   *  "All variables" on the row of the request's tabs (when the request uses at most one variable). */
  readonly varAlign = signal({ top: 0, h1: 40, h2: 40, h2b: 34, h3: 37 });
  private readonly hostEl = inject(ElementRef<HTMLElement>);
  @HostListener('window:resize') protected onResize() { if (this.varsOpen()) this.alignVars(); }
  private alignVars = () => {
    const q = (s: string) => (this.hostEl.nativeElement as HTMLElement).querySelector<HTMLElement>(s)?.getBoundingClientRect();
    const main = q('.ac > .main'), crumb = q('.crumb'), bar = q('.bar'), tabs = q('.split > .card.req > .tabs');
    if (!main || !crumb || !bar || !tabs) return;
    const v = { top: Math.round(crumb.top - main.top), h1: Math.round(crumb.height), h2: Math.round(tabs.top - bar.top), h2b: Math.round(bar.height), h3: Math.round(tabs.height) };
    const o = this.varAlign();
    if (v.top !== o.top || v.h1 !== o.h1 || v.h2 !== o.h2 || v.h2b !== o.h2b || v.h3 !== o.h3) this.varAlign.set(v);
  };
  /** The request was opened again from its collection while its tab has changes that are not saved: load the saved request (the changes are lost) or keep them. */
  private async askUnsaved(r: HRequest) {
    if (await this.ui.confirm(tr('Unsaved Changes'),
      tr('{0} has unsaved changes. Do you want to load it from the collection?\n\nYes loads the saved request and your changes are lost. To keep them, choose Cancel and save them with the Save button.', r.name || r.url),
      tr('Yes, Load'), true)) this.revert();
  }
  /** The request as it is saved in its collection (undefined: not in a collection). */
  private savedReq(): HRequest | undefined { const d = this.draft(); return d.coll ? this.colls().find(c => c.id === d.coll)?.requests?.find(r => r.id === d.id) : undefined; }
  /** Drops the changes of this tab: the request as it is saved in its collection. */
  revert() {
    const r = this.savedReq(), d = this.draft();
    if (!r) return;
    this.draft.set({ ...mkDraft(withQuery(structuredClone(r)), d.coll, d.id), key: d.key });
    void this.refreshVars();
    if (this.reqTab() === 'code') void this.loadCode();
  }
  valuesMenu(ev: MouseEvent) {
    const set = (v: string) => { this.env.set(v); void this.loadToken(); void this.refreshVars(); };
    this.ui.showMenu(this.under(ev), [{ label: this.sessEnvName() + ' values (the session\'s own)', icon: !this.env() ? 'check' : '', action: () => set('') },
      { label: 'Production values', icon: this.env() === 'production' ? 'check' : '', action: () => set('production') }]);
  }

  snippetMenu(ev: MouseEvent) {
    const pre = this.scriptTab() === 'pre';
    this.ui.showMenu(ev, (pre ? PRE_SNIPPETS : SNIPPETS).map(sn => ({ label: sn.l, icon: '', action: () => {
      const cur = (pre ? this.draft().req.preScript : this.draft().req.tests)?.trim();
      const code = (cur ? cur + '\n' : '') + sn.code;
      if (pre) this.setReq({ preScript: code }); else this.setReq({ tests: code });
    } })));
  }
  resMenu(ev: MouseEvent) {
    const r = this.res(); if (!r) return;
    this.ui.showMenu(ev, [
      { label: 'Save as Example…', icon: 'save', disabled: !!r.base64, action: () => void this.saveExample(r) },
      { label: 'Save Response to File…', icon: 'save', action: () => void this.saveRes(r) },
      { label: 'Copy Body', icon: 'copy', disabled: !!r.base64, action: () => this.copy(r.body) },
      { label: 'Copy as cURL', icon: 'copy', action: () => void this.backend.httpCode(this.sendReq(), 'curl').then(c => this.copy(c)).catch(() => {}) },
      { separator: true },
      { label: 'Clear Response', icon: 'clear', action: () => this.res.set(null) },
    ]);
  }
  private async saveRes(r: HResponse) {
    const ext = /json/i.test(r.contentType ?? '') ? '.json' : /xml/i.test(r.contentType ?? '') ? '.xml' : /html/i.test(r.contentType ?? '') ? '.html' : r.base64 ? '' : '.txt';
    try { const p = await this.backend.httpSaveResponse(r.body, !!r.base64, (this.draft().req.name || 'response').replace(/[^\w.-]+/g, '-') + ext); if (p) this.ui.toast(tr('Saved {0}', p), 'success'); }
    catch (e) { this.ui.toast(errText(e), 'error'); }
  }
  // ---- variables ----
  async refreshVars() {
    try { this.varList.set(await this.backend.httpVariables(this.sendReq())); } catch { this.varList.set([]); }
  }
  varOf(n: string) { return this.varList().find(v => v.name === n); }
  /** A value typed in a {{variable}}'s hover box: kept where the variable comes from (an environment, the
   *  globals, the collection); a variable with no value yet goes to the active environment, else the globals. */
  async setVarValue(name: string, value: string) {
    const v = this.varOf(name), src = v?.source ?? '';
    try {
      const c = this.colls().find(x => x.id === this.draft().coll);
      if (src === 'collection' && c) {
        const vars = [...(c.vars ?? [])], i = vars.findIndex(x => x.key === name);
        if (i >= 0) vars[i] = { ...vars[i], value }; else vars.push({ key: name, value });
        await this.store({ ...c, vars });
      } else {
        const id = src === 'globals' || !this.envId() ? 'globals' : this.envId();
        const e = this.envs().find(x => x.id === id) ?? { id, name: 'Globals', vars: [] };
        const vars = e.vars.map(x => ({ ...x })), i = vars.findIndex(x => x.key === name);
        if (i >= 0) vars[i].value = value; else vars.push({ key: name, value });
        await this.backend.httpSaveEnvironment({ ...e, vars });
        await this.loadEnvs();
      }
      await this.refreshVars();
      this.ui.toast(tr('{0} is set', '{{' + name + '}}'), 'success', 2000);
    } catch (err) { this.ui.toast(errText(err), 'error'); }
  }
  /** {{names}} the request uses (URL, params, path variables, headers, body, authorization). */
  usedVars(): string[] {
    const r = this.draft().req, a = (r.auth ? r.authData : this.collAuthData()) ?? {};
    const text = [r.url, ...(r.params ?? []).flatMap(p => [p.key, p.value]), ...(r.pathVars ?? []).map(p => p.value), ...(r.headers ?? []).flatMap(h => [h.key, h.value]),
      r.body?.raw, r.body?.graphqlVars, r.body?.file, ...(r.body?.form ?? []).flatMap(f => [f.key, f.value]), a.token, a.user, a.password, a.key, a.value, a.tokenUrl, a.clientId, a.clientSecret, a.scope, a.accessKey, a.secretKey, a.region, a.service, a.sessionToken, a.authUrl, a.redirectUri, a.consumerKey, a.consumerSecret, a.tokenSecret, a.hawkId, a.hawkKey, a.domain].join(' ');
    const out = new Set<string>();
    for (const m of text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) if (!m[1].startsWith('$')) out.add(m[1]);
    return [...out];
  }
  unresolved() { const k = this.known(); return this.usedVars().filter(n => !k.has(n)); }
  varGroups() {
    const order = ['local', 'environment', 'session', 'collection', 'globals'];
    return order.map(src => ({ src, vars: this.varList().filter(v => v.source === src) })).filter(g => g.vars.length);
  }
  srcName(s: string) { return ({ local: 'Local (set by scripts in this tab)', environment: 'Environment: ' + this.envName(), session: 'API session: ' + (this.sess()?.name ?? ''), collection: 'Collection: ' + this.collName(this.draft().coll), globals: 'Globals' } as Record<string, string>)[s] ?? s; }
  /** Values typed in the Variables panel: they count at once (also for a Send right after typing) and stay when
   * another session is chosen - unlike values set by scripts, which belong to the session they ran with. */
  private typed: Record<string, string> = {};
  private typeTimer?: ReturnType<typeof setTimeout>;
  typeLocal(n: string, v: string) {
    if (v === '') { delete this.typed[n]; delete this.vars[n]; } else { this.typed[n] = v; this.vars[n] = v; }
    clearTimeout(this.typeTimer); this.typeTimer = setTimeout(() => void this.refreshVars(), 400);
  }
  setLocal(n: string, v: string) { if (v === '') return; this.typed[n] = v; this.vars[n] = v; void this.refreshVars(); }
  // ---- environments ----
  async loadEnvs() {
    const l = await this.backend.httpEnvironments().catch(() => [] as HEnv[]);
    this.envs.set(l); this.envList.set(l.filter(e => e.id !== 'globals'));
    if (this.envId() && !this.envList().some(e => e.id === this.envId())) this.useEnv('');
  }
  readonly envs = signal<HEnv[]>([]);
  envMenu(ev: MouseEvent) {
    this.ui.showMenu(this.under(ev), [
      { label: (this.envId() ? '' : '✓ ') + 'No Environment', icon: '', action: () => this.useEnv('') },
      ...this.envList().map(e => ({ label: (e.id === this.envId() ? '✓ ' : '') + e.name, hint: e.vars.length + ' variables', icon: '', action: () => this.useEnv(e.id) })),
      { separator: true },
      { label: 'Manage Environments…', icon: 'settings', action: () => this.openEnvs() },
    ]);
  }
  useEnv(id: string) { this.envId.set(id); try { localStorage.setItem('tw.api.environment', id); } catch { /* not kept */ } void this.refreshVars(); }
  /** Manage Environments: the active environment (else Globals) opens in its tab. */
  openEnvs() {
    void this.loadEnvs().then(() => { const cur = this.envs().find(e => e.id === this.envId()) ?? this.envsShown()[0]; if (cur) this.openEnvView(cur); });
  }
  private envOrig = '';
  editEnv(e: HEnv) { this.envEdit.set(structuredClone(e)); this.envOrig = JSON.stringify(e); this.reveal.set(new Set()); }
  newEnv() { this.envEdit.set({ id: '', name: tr('New Environment'), vars: [{ key: '', value: '' }] }); }
  toggleReveal(i: number) { const s = new Set(this.reveal()); if (s.has(i)) s.delete(i); else s.add(i); this.reveal.set(s); }
  async saveEnv() {
    const e = this.envEdit(); if (!e) return;
    try { const saved = await this.backend.httpSaveEnvironment({ ...e, vars: e.vars.filter(v => v.key.trim()) }); await this.loadEnvs(); this.editEnv(saved); if (this.view()?.kind === 'env') this.view.set({ kind: 'env', id: saved.id, name: saved.id === 'globals' ? 'Globals' : saved.name }); this.ui.toast(tr('Saved'), 'success'); if (!this.envId() && saved.id !== 'globals' && !e.id) this.useEnv(saved.id); else void this.refreshVars(); this.ui.toast(tr('Saved {0}', saved.name), 'success'); }
    catch (err) { this.ui.toast(errText(err), 'error'); }
  }
  async deleteEnv(e: HEnv) {
    if (!(await this.ui.confirm(e.id === 'globals' ? tr('Clear Globals') : tr('Delete Environment'), e.id === 'globals' ? tr('Remove every global variable?') : tr('Delete the environment {0} and its secret values?', e.name), e.id === 'globals' ? tr('Clear') : tr('Delete'), true))) return;
    // gone from the list at once; the backend deletes its file and (in the background) its secret values
    this.envEdit.set(null);
    if (this.view()?.kind === 'env' && this.view()?.id === e.id) { this.view.set(null); this.viewOn.set(false); }
    if (e.id !== 'globals') { this.envList.update(l => l.filter(x => x.id !== e.id)); this.envs.update(l => l.filter(x => x.id !== e.id)); }
    if (this.envId() === e.id) this.useEnv('');
    try { await this.backend.httpDeleteEnvironment(e.id); this.ui.toast(e.id === 'globals' ? tr('Globals cleared') : tr('Deleted the environment {0}', e.name), 'success'); } catch (err) { this.ui.toast(errText(err), 'error'); }
    await this.loadEnvs();
  }
  async importEnvFile() { try { const e = await this.backend.httpImportEnvironmentFile(); if (e?.id) this.envImported(e); } catch (err) { this.ui.toast(errText(err), 'error'); } }
  async importEnvText() { try { this.envImported(await this.backend.httpImportEnvironment(this.envImportText, '')); this.envImportText = ''; } catch (err) { this.ui.toast(errText(err), 'error'); } }
  private envImported(e: HEnv) { void this.loadEnvs().then(() => this.openEnvView(e)); this.ui.toast(tr('Imported the environment {0} ({1} variables)', e.name, e.vars.length), 'success'); }
  async exportEnv(id: string) { try { const p = await this.backend.httpExportEnvironmentFile(id); if (p) this.ui.toast(tr('Saved {0}', p), 'success'); } catch (e) { this.ui.toast(errText(e), 'error'); } }
  // ---- cookies ----
  async openCookies() { this.cookieList.set(await this.backend.httpCookies(this.path()).catch(() => [])); this.cookiesOpen.set(true); }
  async delCookie(host: string, name: string) { await this.backend.httpDeleteCookie(this.path(), host, name).catch(() => {}); this.cookieList.set(await this.backend.httpCookies(this.path()).catch(() => [])); }
  // ---- collection editor ----
  editColl(c: HCollection, tab = 'overview') { this.collEdit.set(structuredClone(c)); this.collTab.set(tab); }
  async saveCollEdit() {
    const c = this.collEdit(); if (!c) return;
    if (await this.store({ ...c, vars: (c.vars ?? []).filter(v => v.key.trim()) })) { this.collEdit.set(null); void this.refreshVars(); }
  }
  resCount(k: string): number | string {
    const r = this.res();
    if (!r) return 0;
    if (k === 'headers') return r.headers?.length ?? 0;
    if (k === 'cookies') return r.cookies?.length ?? 0;
    if (k === 'tests') return r.tests?.length ? `${r.tests.length - this.failed()}/${r.tests.length}` : 0;
    return 0;
  }
  beautify() { try { this.setBody({ raw: JSON.stringify(JSON.parse(this.draft().req.body?.raw ?? ''), null, 2) }); } catch (e) { this.ui.toast(tr('The body is not JSON: {0}', errText(e)), 'error'); } }
  snippet(i: number) { const t = this.draft().req.tests?.trim(); this.setReq({ tests: (t ? t + '\n' : '') + SNIPPETS[i].code }); }

  private sendReq(): HSendRequest {
    const d = this.draft();
    return { session: this.path(), env: this.env(), collection: d.coll || undefined, environment: this.envId() || undefined, request: wire(d.req), vars: this.vars };
  }

  /** A TLS certificate the client would not accept (self-signed, expired, not standards compliant …). */
  certErr(e: string) { return /x509|certificate|tls: /i.test(e) && !/cancelled/.test(e); }
  /** The certificate error's button: this request without the check, sent again. */
  sendNoVerify() { this.setSt({ verify: 'off' }); void this.send(); }

  async send(download = false) {
    const key = this.draft().key;
    if (this.busy() || !this.draft().req.url.trim()) return;
    const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    this.now.set(Date.now());
    this.setPending(key, { id, t0: Date.now() });
    const r = { ...this.sendReq(), sendId: id };
    try {
      let res: HResponse;
      try {
        res = await this.backend.httpSend(r);
      } catch (e) {
        if (!/production session/i.test(errText(e))) throw e;
        const ok = await this.ui.confirm(tr('Change a Production API?'), tr('{0} {1} with the Production session {2}.', r.request.method, r.request.url, this.path()), tr('Send'), true);
        if (!ok) { this.setPending(key, null); return; }
        res = await this.backend.httpSend({ ...r, confirmed: true });
      }
      this.putRes(key, res);
      this.log(res);
      if (this.rec.recording()) {
        const q = r.request, h: Record<string, string> = {};
        for (const x of q.headers ?? []) if (!x.off && x.key) h[x.key] = x.value;
        this.rec.http({ session: r.session || undefined, environment: this.envName() || undefined, collection: r.collection, method: q.method, url: q.url, headers: Object.keys(h).length ? h : undefined, body: q.body?.raw || undefined }, res.status, res.ms, res.body);
      }
      Object.assign(this.vars, res.vars ?? {});
      if (res.envSet || res.globalSet || res.vars) { void this.loadEnvs(); void this.refreshVars(); }
      if (res.collSet && Object.keys(res.collSet).length) void this.loadColls(); // pm.collectionVariables.set is saved in the collection
      if (download && res.status) void this.saveRes(res);
      if (res.tests?.length && this.draft().key === key && this.resTab() === 'body' && res.tests.some(t => !t.pass)) this.resTab.set('tests');
      this.history.set(await this.backend.httpHistory().catch(() => this.history()));
      void this.loadToken();
    } catch (e) {
      this.putRes(key, null);
      this.ui.toast(errText(e), 'error');
    }
    this.setPending(key, null);
  }

  private log(r: HResponse) {
    const e: ConsoleEntry = { at: new Date().toLocaleTimeString(), method: r.method, url: r.url, status: r.status, ms: r.ms, error: r.error, logs: r.logs ?? [], reqHeaders: r.reqHeaders ?? [], reqBody: r.reqBody, resHeaders: r.headers ?? [] };
    this.consoleLog.update(l => [e, ...l].slice(0, 300));
  }

  readonly codeDirty = signal(false);
  async pasteCode() {
    try { const t = await this.backend.clipboardGet(); if (!t?.trim()) { this.ui.toast(tr('The clipboard is empty'), 'error'); return; } this.code.set(t); await this.applyCurl(); } catch (e) { this.ui.toast(errText(e), 'error'); }
  }
  /** After a paste into the box: use the command at once. */
  onCodePaste() { setTimeout(() => { if (/^\s*curl\b/i.test(this.code())) void this.applyCurl(); else this.codeDirty.set(true); }); }
  /** The cURL command in the Code tab becomes this request (it keeps its place in its collection). */
  async applyCurl() {
    try {
      const r = withQuery(await this.backend.httpParseCurl(this.code()));
      const d = this.draft().req;
      this.setReq({ ...r, id: d.id, name: d.name || r.name, folder: d.folder, pathVars: pathNames(r.url).map(k => ({ key: k, value: d.pathVars?.find(p => p.key === k)?.value ?? '' })) });
      this.codeDirty.set(false);
      this.ui.toast(tr('cURL applied to the request'), 'success');
      void this.loadCode();
    } catch (e) { this.ui.toast(errText(e), 'error'); }
  }

  async loadCode() {
    this.codeDirty.set(false);
    try { this.code.set(await this.backend.httpCode(this.sendReq(), this.lang())); } catch (e) { this.code.set(errText(e)); }
  }

  async save() {
    const d = this.draft();
    const c = this.colls().find(x => x.id === d.coll);
    if (c && d.id) {
      const mine = { ...wire(d.req), id: d.id };
      // a request that is no longer in its collection (deleted there meanwhile) is put back instead of being dropped
      const reqs = c.requests.some(r => r.id === d.id) ? c.requests.map(r => r.id === d.id ? mine : r) : [...c.requests, mine];
      if (!(await this.store({ ...c, requests: reqs }))) return; // not stored (the error was shown): it stays "not saved"
      // the tab that was saved - another one may be open by now; changes typed while it was being stored stay "not saved"
      const clean = (x: Draft): Draft => x.key === d.key && x.req === d.req ? { ...x, dirty: false } : x;
      if (this.draft().key === d.key) this.draft.update(clean); else this.openTabs.update(l => l.map(clean));
      return;
    }
    this.askSave();
  }
  askSave() {
    const d = this.draft();
    this.saveDefault = d.req.method + ' ' + shortPath(d.req.url);
    this.saveName = d.req.name && d.req.name !== this.saveDefault ? d.req.name : '';
    this.saveColl = this.colls()[0]?.id ?? '';
    this.saveNewColl = ''; this.saveFolder = d.req.folder ?? '';
    this.saveOpen.set(true);
  }
  async saveAs() {
    let c = this.colls().find(x => x.id === this.saveColl);
    const req: HRequest = { ...wire(this.draft().req), id: '', name: this.saveName.trim() || this.saveDefault, folder: this.saveFolder.trim() };
    c = c ? { ...c, requests: [...c.requests, req] } : { id: '', name: this.saveNewColl.trim(), session: this.path() || undefined, requests: [req] };
    const saved = await this.store(c);
    if (saved) {
      const r = saved.requests[saved.requests.length - 1];
      this.draft.update(d => ({ ...d, req: { ...d.req, id: r.id, name: r.name, folder: r.folder }, coll: saved.id, id: r.id ?? '', dirty: false }));
      this.opened.update(s => new Set([...s, 'c:' + saved.id]));
    }
    this.saveOpen.set(false);
  }
  private async store(c: HCollection): Promise<HCollection | null> {
    try {
      const saved = await this.backend.httpSaveCollection(c);
      this.colls.update(l => { const i = l.findIndex(x => x.id === saved.id); return i < 0 ? [...l, saved].sort((a, b) => a.name.localeCompare(b.name)) : l.map(x => x.id === saved.id ? saved : x); });
      return saved;
    } catch (e) { this.ui.toast(errText(e), 'error'); return null; }
  }
  async newCollection() {
    const saved = await this.store({ id: '', name: tr('New collection'), session: this.path() || undefined, requests: [] });
    if (saved) { this.renameText = saved.name; this.renaming.set('c:' + saved.id); }
  }
  async renameColl(c: HCollection) {
    if (this.renaming() !== 'c:' + c.id) return;
    this.renaming.set('');
    if (this.renameText.trim() && this.renameText.trim() !== c.name) await this.store({ ...c, name: this.renameText.trim() });
  }
  async renameReq(c: HCollection, r: HRequest) {
    if (this.renaming() !== 'r:' + c.id + ':' + r.id) return;
    this.renaming.set('');
    const name = this.renameText.trim();
    if (name && name !== r.name) {
      await this.store({ ...c, requests: c.requests.map(x => x.id === r.id ? { ...x, name } : x) });
      if (this.draft().id === r.id && this.draft().coll === c.id) this.draft.update(d => ({ ...d, req: { ...d.req, name } }));
    }
  }

  readonly mocks = signal<HMockInfo[]>([]);
  readonly monitors = signal<APIMonitorState[]>([]);
  async loadExtras() {
    this.mocks.set((await this.backend.httpMocks().catch(() => [])) ?? []);
    this.monitors.set((await this.backend.apiMonitors().catch(() => [])) ?? []);
  }
  async saveExample(r: HResponse) {
    const name = await this.ui.input(tr('Save as Example'), tr('A name for this answer (the mock server answers with the first example, or the one named in the x-mock-example header)'), r.status >= 400 ? 'Error ' + r.status : 'OK');
    if (!name) return;
    const headers = (r.headers ?? []).filter(h => /^content-type$/i.test(h.key)).map(h => ({ key: h.key, value: h.value }));
    this.setReq({ examples: [...(this.draft().req.examples ?? []), { name, status: r.status, headers, body: r.body }] });
    this.ui.toast(tr('Example added - Save the request to keep it'), 'success');
  }
  delExample(i: number) { this.setReq({ examples: (this.draft().req.examples ?? []).filter((_, j) => j !== i) }); }
  async toggleMock(c: HCollection) {
    try {
      if (this.mocks().some(m => m.collection === c.id)) await this.backend.httpMockStop(c.id);
      else { const m = await this.backend.httpMockStart(c.id, 0); this.copy('http://127.0.0.1:' + m.port); this.ui.toast(tr('Mock server on http://127.0.0.1:{0} - address copied', m.port), 'success'); }
    } catch (e) { this.ui.toast(errText(e), 'error'); }
    await this.loadExtras();
  }
  mockMenu(ev: MouseEvent, m: HMockInfo) {
    this.ui.showMenu(ev, [
      { label: 'Copy Address (http://127.0.0.1:' + m.port + ')', icon: 'copy', action: () => this.copy('http://127.0.0.1:' + m.port) },
      { label: 'Stop the Mock Server', action: () => void this.stopMock(m.collection) },
    ]);
  }
  async stopMock(id: string) { await this.backend.httpMockStop(id).catch(() => {}); await this.loadExtras(); }
  async addMonitor(c: HCollection) {
    const every = await this.ui.input(tr('Monitor {0}', c.name), tr('Run the collection every how many minutes while Termwright is open? You get a notification when it starts failing and when it passes again. Changing requests are refused on production sessions.'), '5');
    if (!every) return;
    try { await this.backend.apiSaveMonitor({ name: c.name, collection: c.id, session: this.path() || c.session, every: Math.max(1, parseInt(every, 10) || 5), enabled: true }); this.ui.toast(tr('Monitor added'), 'success'); } catch (e) { this.ui.toast(errText(e), 'error'); }
    await this.loadExtras();
  }
  monMenu(ev: MouseEvent, m: APIMonitorState) {
    ev.preventDefault();
    this.ui.showMenu(ev, [
      { label: 'Run Now', icon: 'play', action: () => void this.backend.apiRunMonitor(m.id).then(() => setTimeout(() => void this.loadExtras(), 3000)) },
      { label: m.enabled ? 'Pause' : 'Resume', action: () => void this.backend.apiSaveMonitor({ ...m, enabled: !m.enabled }).then(() => this.loadExtras()) },
      { label: 'Every…', action: async () => { const v = await this.ui.input(tr('Run Every'), tr('Minutes between runs'), String(m.every)); if (v) { await this.backend.apiSaveMonitor({ ...m, every: Math.max(1, parseInt(v, 10) || m.every) }); await this.loadExtras(); } } },
      { separator: true },
      { label: 'Delete Monitor', action: () => void this.backend.apiDeleteMonitor(m.id).then(() => this.loadExtras()) },
    ]);
  }
  folderMenu(ev: MouseEvent, c: HCollection, folder: string) {
    ev.preventDefault();
    this.ui.showMenu(ev, [
      { label: 'Run Folder...', icon: 'play', action: () => { this.openRun(c); this.runFolder = folder; } },
      { label: 'New Request Here', action: () => { this.openDraft(mkDraft({ ...newReq(), folder }, c.id, '', true)); this.saveColl = c.id; } },
    ]);
  }
  // ---- the side panel's sections, and the environment or spec open in the main area ----
  private readonly secState = signal<Record<string, boolean>>(readSecs());
  secOpen(k: string) { return this.secState()[k] ?? k !== 'h'; }
  toggleSec(k: string) { this.secState.update(m => ({ ...m, [k]: !this.secOpen(k) })); try { localStorage.setItem('tw.api.secs', JSON.stringify(this.secState())); } catch { /* not kept */ } }
  private q() { return this.filter.trim().toLowerCase(); }
  collsShown() { const q = this.q(); return q ? this.colls().filter(c => c.name.toLowerCase().includes(q) || this.rows(c).some(r => r.kind === 'req')) : this.colls(); }
  envsShown(): HEnv[] {
    const g = this.envs().find(e => e.id === 'globals') ?? { id: 'globals', name: 'Globals', vars: [] };
    const l = [g, ...this.envList()], q = this.q();
    return q ? l.filter(e => (e.id === 'globals' ? 'globals' : e.name.toLowerCase()).includes(q) || e.vars.some(v => v.key.toLowerCase().includes(q))) : l;
  }
  readonly specs = signal<HSpec[]>([]);
  specsShown() { const q = this.q(); return q ? this.specs().filter(s => s.name.toLowerCase().includes(q)) : this.specs(); }
  histShown() { const q = this.q(), l = this.history(); return (q ? l.filter(h => (h.request.method + ' ' + (h.url || h.request.url)).toLowerCase().includes(q)) : l).slice(0, 60); }
  async loadSpecs() { this.specs.set(await this.backend.httpSpecs().catch(() => [] as HSpec[]) ?? []); }
  readonly view = signal<{ kind: 'env' | 'spec'; id: string; name: string } | null>(null);
  readonly viewOn = signal(false);
  async openEnvView(e: HEnv) {
    if (!(await this.leaveView())) return;
    this.editEnv(structuredClone(this.envs().find(x => x.id === e.id) ?? e));
    this.view.set({ kind: 'env', id: e.id, name: e.id === 'globals' ? 'Globals' : e.name }); this.viewOn.set(true);
  }
  async newEnvView() {
    if (!(await this.leaveView())) return;
    this.newEnv(); this.envOrig = '';
    this.view.set({ kind: 'env', id: '', name: tr('New Environment') }); this.viewOn.set(true);
    if (!this.secOpen('e')) this.toggleSec('e');
  }
  envDirty() { const e = this.envEdit(); return !!e && JSON.stringify(e) !== this.envOrig; }
  /** Leaving an environment or spec with changes not saved: ask first. */
  private async leaveView(): Promise<boolean> {
    const v = this.view(); if (!v) return true;
    if ((v.kind === 'env' && this.envDirty()) || (v.kind === 'spec' && this.specDirty())) {
      return this.ui.confirm(tr('Changes Not Saved'), tr('Leave {0} without saving your changes?', v.name), tr('Leave'), true);
    }
    return true;
  }
  async closeView(ev?: Event) { ev?.stopPropagation(); if (!(await this.leaveView())) return; this.view.set(null); this.viewOn.set(false); this.envEdit.set(null); this.specView.set(null); }
  envItemMenu(ev: MouseEvent, e: HEnv) {
    ev.preventDefault();
    const g = e.id === 'globals', copy = () => void this.backend.httpSaveEnvironment({ ...structuredClone(e), id: '', name: e.name + ' copy', vars: e.vars.filter(v => !v.secret) }).then(n => this.loadEnvs().then(() => this.openEnvView(n))).catch(err => this.ui.toast(errText(err), 'error'));
    this.ui.showMenu(ev, [
      { label: 'Open', action: () => void this.openEnvView(e) },
      ...(g ? [] : [e.id === this.envId() ? { label: 'Stop Using', action: () => this.useEnv('') } : { label: 'Use This Environment', action: () => this.useEnv(e.id) }]),
      { separator: true },
      ...(g ? [] : [{ label: 'Rename', action: () => void this.openEnvView(e) }, { label: 'Duplicate', icon: 'copy', action: copy }]),
      { label: 'Export…', action: () => void this.exportEnv(e.id) },
      { separator: true },
      { label: g ? 'Clear Globals' : 'Delete', action: () => void this.deleteEnv(e) },
    ]);
  }
  readonly specView = signal<HSpecView | null>(null);
  readonly specText = signal('');
  readonly specTab = signal<'ops' | 'def'>('ops');
  specDirty() { const v = this.specView(); return !!v && this.specText() !== v.text; }
  async openSpecView(id: string) {
    if (!(await this.leaveView())) return;
    try {
      const v = await this.backend.httpSpec(id);
      this.specView.set(v); this.specText.set(v.text); this.specTab.set('ops');
      this.view.set({ kind: 'spec', id, name: v.spec.name }); this.viewOn.set(true);
    } catch (e) { this.ui.toast(errText(e), 'error'); }
  }
  async saveSpec() {
    const v = this.specView(); if (!v) return;
    try { const n = await this.backend.httpSaveSpec(v.spec.id, this.specText()); this.specView.set(n); this.specText.set(n.text); this.view.set({ kind: 'spec', id: n.spec.id, name: n.spec.name }); void this.loadSpecs(); this.ui.toast(tr('Saved'), 'success'); }
    catch (e) { this.ui.toast(errText(e), 'error'); }
  }
  async syncSpec(id: string) {
    if (this.specView()?.spec.id === id && this.specDirty()) await this.saveSpec();
    try { const m = await this.backend.httpSpecSync(id); this.ui.toast(m, 'success'); await this.loadColls(); await this.loadSpecs(); if (this.specView()?.spec.id === id) this.specView.set(await this.backend.httpSpec(id)); }
    catch (e) { this.ui.toast(errText(e), 'error'); }
  }
  async exportSpec(id: string) { try { const p = await this.backend.httpSpecExport(id); if (p) this.ui.toast(tr('Saved {0}', p), 'success'); } catch (e) { this.ui.toast(errText(e), 'error'); } }
  specMenu(ev: MouseEvent, sp: HSpec) {
    ev.preventDefault();
    this.ui.showMenu(ev, [
      { label: 'Open', action: () => void this.openSpecView(sp.id) },
      { label: sp.collection ? 'Update Collection' : 'Make a Collection', action: () => void this.syncSpec(sp.id) },
      ...(sp.collection ? [{ label: 'Show the Collection', action: () => this.revealColl(sp.collection!) }] : []),
      { label: 'Generate Tests…', action: () => void this.openFlow(sp) },
      { label: 'Export…', action: () => void this.exportSpec(sp.id) },
      { separator: true },
      { label: 'Delete', action: () => void this.deleteSpec(sp) },
    ]);
  }
  async deleteSpec(sp: HSpec) {
    if (!(await this.ui.confirm(tr('Delete API'), tr('Delete the API document {0}? Its collection is kept.', sp.name), tr('Delete'), true))) return;
    try { await this.backend.httpDeleteSpec(sp.id); if (this.view()?.kind === 'spec' && this.view()?.id === sp.id) { this.view.set(null); this.viewOn.set(false); this.specView.set(null); } await this.loadSpecs(); }
    catch (e) { this.ui.toast(errText(e), 'error'); }
  }
  // ---- tests generated from a spec: a collection of create / retrieve / update / delete flows ----
  readonly flow = signal<{ spec: HSpec; tags: (HSpecTag & { on: boolean; state?: 'run' | 'ok' | 'err'; n?: number; err?: string })[]; extra: string; name: string; running: boolean; done: boolean; at: number; saved?: HCollection } | null>(null);
  flowCount() { return this.flow()?.tags.filter(t => t.on).length ?? 0; }
  flowAll(on: boolean) { this.flow.update(f => f && { ...f, tags: f.tags.map(t => ({ ...t, on })) }); }
  async openFlow(sp: HSpec) {
    try {
      const tags = await this.backend.httpSpecTags(sp.id);
      this.flow.set({ spec: sp, tags: tags.map(t => ({ ...t, on: true })), extra: '', name: sp.name + ' - tests', running: false, done: false, at: 0 });
    } catch (e) { this.ui.toast(errText(e), 'error'); }
  }
  async runFlow() {
    const f = this.flow(); if (!f) return;
    f.running = true; f.at = 0; this.flow.set({ ...f });
    const all: HRequest[] = [];
    for (const t of f.tags.filter(x => x.on)) {
      f.at++; t.state = 'run'; this.flow.set({ ...f });
      try { const r = await this.backend.httpSpecFlow(f.spec.id, t.tag, f.extra.trim()); all.push(...r); t.state = 'ok'; t.n = r.length; }
      catch (e) { t.state = 'err'; t.err = errText(e); }
      this.flow.set({ ...f });
    }
    f.running = false; f.done = true;
    if (all.length) {
      try { f.saved = await this.backend.httpSpecFlowSave(f.spec.id, f.name, all); await this.loadColls(); }
      catch (e) { this.ui.toast(errText(e), 'error'); }
    }
    this.flow.set({ ...f });
  }
  flowOpen(c: HCollection) { this.flow.set(null); this.revealColl(c.id); }
  flowRun(c: HCollection) { this.flow.set(null); this.revealColl(c.id); const full = this.colls().find(x => x.id === c.id) ?? c; this.openRun(full); }
  /** Tests in the request's script that did not run (inside if / else, so only in that case). */
  testsNotRun(r: HResponse) {
    const code = (this.draft().req.tests ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const n = (code.match(/\bpm\.test\s*\(/g) ?? []).length;
    return Math.max(0, n - (r.tests?.length ?? 0));
  }
  revealColl(id: string) { if (!this.secOpen('c')) this.toggleSec('c'); this.opened.update(s => new Set([...s, 'c:' + id])); }
  /** A :name path variable's value, set from the URL box. */
  setPathVar(key: string, value: string) {
    const pv = (this.draft().req.pathVars ?? []).map(p => p.key === key ? { ...p, value } : p);
    if (!pv.some(p => p.key === key)) pv.push({ key, value });
    this.setReq({ pathVars: pv });
  }
  collMenu(ev: MouseEvent, c: HCollection) {
    ev.preventDefault();
    this.ui.showMenu(ev, [
      { label: 'Run Collection...', icon: 'play', action: () => this.openRun(c) },
      { label: this.mocks().some(m => m.collection === c.id) ? 'Stop the Mock Server' : 'Start a Mock Server', action: () => void this.toggleMock(c) },
      { label: 'Monitor (Run Every Few Minutes)...', action: () => void this.addMonitor(c) },
      { label: 'Edit Collection...', icon: 'edit', action: () => this.editColl(c) },
      { label: 'Authorization...', icon: 'lock', action: () => this.editColl(c, 'auth') },
      { label: 'Variables...', icon: 'variables', action: () => this.editColl(c, 'vars') },
      { label: 'New Request', action: () => { this.openDraft(mkDraft(newReq(), c.id, '', true)); this.saveColl = c.id; } },
      { label: 'Rename', action: () => { this.renameText = c.name; this.renaming.set('c:' + c.id); } },
      { label: 'Use the Chosen Session' + (this.path() ? ' (' + this.path() + ')' : ''), disabled: !this.path(), action: () => void this.store({ ...c, session: this.path() }) },
      { separator: true },
      { label: 'Export...', action: () => void this.exportColl(c, '') },
      { label: 'Export for Postman...', icon: 'export', action: () => void this.exportColl(c, 'postman') },
      { separator: true },
      { label: 'Delete Collection', action: () => void this.deleteColl(c) },
    ]);
  }
  reqMenu(ev: MouseEvent, c: HCollection, r: HRequest) {
    ev.preventDefault();
    this.ui.showMenu(ev, [
      { label: 'Open', action: () => this.openReq(c, r) },
      { label: 'Open in a New Tab', action: () => this.openDraft(mkDraft(withQuery(structuredClone(r)), c.id, r.id ?? '')) },
      { label: 'Run', icon: 'play', action: () => { this.openRun(c); this.runOnly = [r.id ?? '']; } },
      { separator: true },
      { label: 'Ask AI', action: () => { this.openReq(c, r); setTimeout(() => this.aiChat.start(), 0); } },
      { label: 'Generate Tests', action: () => { this.openReq(c, r); this.viewOn.set(false); this.resTab.set('tests'); setTimeout(() => void this.genTests(), 50); } },
      { label: 'Copy as cURL', icon: 'copy', action: () => void this.backend.httpCode({ request: r, session: c.session || this.path() || undefined }, 'curl').then(x => this.copy(x)).catch(() => {}) },
      { label: 'Copy URL', icon: 'copy', action: () => this.copy(r.url) },
      { separator: true },
      { label: 'Rename', action: () => { this.renameText = r.name ?? ''; this.renaming.set('r:' + c.id + ':' + r.id); } },
      { label: 'Duplicate', action: () => void this.store({ ...c, requests: [...c.requests, { ...structuredClone(r), id: '', name: (r.name ?? '') + ' copy' }] }) },
      { separator: true },
      { label: 'Delete Request', action: () => void this.deleteReq(c, r) },
    ]);
  }
  async deleteColl(c: HCollection) {
    if (!(await this.ui.confirm(tr('Delete Collection'), tr('Delete the collection {0} and its {1} requests?', c.name, c.requests.length), tr('Delete'), true))) return;
    try { await this.backend.httpDeleteCollection(c.id); this.colls.update(l => l.filter(x => x.id !== c.id)); } catch (e) { this.ui.toast(errText(e), 'error'); }
  }
  async deleteReq(c: HCollection, r: HRequest) {
    if (!(await this.ui.confirm(tr('Delete Request'), tr('Delete {0} from {1}?', r.name || r.url, c.name), tr('Delete'), true))) return;
    await this.store({ ...c, requests: c.requests.filter(x => x.id !== r.id) });
  }
  async exportColl(c: HCollection, format: string) {
    try { const p = await this.backend.httpExportFile(c.id, format); if (p) this.ui.toast(tr('Saved {0}', p), 'success'); } catch (e) { this.ui.toast(errText(e), 'error'); }
  }

  async doImport() {
    this.importErr.set('');
    try {
      const c = await this.backend.httpImport(this.importText, this.importName.trim(), this.importUseSession ? this.path() : '');
      this.importDone(c);
    } catch (e) { this.importErr.set(errText(e)); }
  }
  async importFile() {
    this.importErr.set('');
    try {
      const c = await this.backend.httpImportFile(this.importUseSession ? this.path() : '');
      if (c?.id) this.importDone(c);
    } catch (e) { this.importErr.set(errText(e)); }
  }
  private importDone(c: HCollection) {
    void this.loadSpecs();
    this.colls.update(l => [...l.filter(x => x.id !== c.id), c].sort((a, b) => a.name.localeCompare(b.name)));
    this.opened.update(s => new Set([...s, 'c:' + c.id]));
    this.importOpen.set(false); this.importText = ''; this.importName = '';
    this.ui.toast(tr('Imported {0} with {1} requests', c.name, c.requests.length), 'success');
  }

  private runOnly: string[] = [];
  openRun(c: HCollection) {
    this.runOnly = []; this.runFolder = ''; this.runSession = ''; this.runEnv = this.env(); this.runEnvId = this.envId();
    this.runSteps.set([]); this.runRes.set(null); this.runErr.set('');
    this.runColl.set(c);
  }
  /** The run on its way (for Stop). */
  private runId = '';
  stopRun() { if (this.runId) void this.backend.httpCancel(this.runId).catch(() => {}); }
  async doRun() {
    const c = this.runColl();
    if (!c) return;
    this.running.set(true); this.runSteps.set([]); this.runRes.set(null); this.runErr.set('');
    this.runId = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const req = { runId: this.runId, collection: c.id, session: this.runSession || undefined, env: this.runEnv, environment: this.runEnvId || undefined, requests: this.runOnly.length ? this.runOnly : undefined, folder: this.runFolder || undefined,
      iterations: Number(this.runIter) || 1, delayMs: Number(this.runDelay) || 0, stopOnFail: this.runStop, data: this.runData };
    try {
      let r: HRunResult;
      const sess = this.sessions().find(s => s.path === (this.runSession || c.session));
      const prod = this.runEnv === 'production' || envOf(sess) === 'production';
      const changes = c.requests.some(x => !['GET', 'HEAD', 'OPTIONS'].includes(x.method) && (!this.runOnly.length || this.runOnly.includes(x.id ?? '')));
      if (prod && changes && !(await this.ui.confirm(tr('Run on Production?'), tr('{0} has requests that change the server (POST, PUT, PATCH, DELETE); they run on a Production session.', c.name), tr('Run'), true))) {
        this.running.set(false); // declined: nothing runs
        return;
      }
      r = await this.backend.httpRun({ ...req, confirmed: prod && changes });
      this.runRes.set(r); this.runSteps.set(r.steps);
      void this.loadEnvs(); void this.loadColls();
    } catch (e) { this.runErr.set(errText(e)); }
    this.running.set(false);
  }

  // ---- scripts written by the AI assistant ----
  aiAskText = '';
  get aiTarget(): 'tests' | 'pre' { return this.scriptTab() === 'pre' ? 'pre' : 'tests'; }
  readonly aiBusy = signal(false);
  readonly aiNote = signal('');
  async writeWithAI() {
    const q = this.aiAskText.trim();
    if (!q || this.aiBusy()) return;
    this.aiBusy.set(true); this.aiNote.set('');
    const d = this.draft().req, r = this.res();
    const ctx = [`The request: ${d.method} ${d.url}`, d.body?.raw ? 'Its body:\n' + d.body.raw.slice(0, 3000) : '',
      r ? `The last answer: ${r.statusText}, ${r.ms} ms, Content-Type ${r.contentType ?? ''}\n${r.base64 ? '(binary)' : r.body.slice(0, 6000)}` : 'No answer yet (send the request first for a better script).',
      `The current ${this.aiTarget === 'pre' ? 'pre-request script' : 'tests'}:\n${(this.aiTarget === 'pre' ? d.preScript : d.tests) || '(none)'}`].filter(Boolean).join('\n\n');
    try {
      const a = await this.backend.aiAsk({ kind: this.aiTarget === 'pre' ? 'apiprescript' : 'apiscript', text: ctx, question: q, deviceType: '', protocol: 'HTTP' });
      const m = /```(?:javascript|js)?\s*\n([\s\S]*?)```/.exec(a.text);
      const code = (m ? m[1] : a.text).trim();
      if (this.aiTarget === 'pre') this.setReq({ preScript: code }); else this.setReq({ tests: code });
      this.aiNote.set(tr('Written by the AI assistant ({0}). Check it, then Send to run it.', a.model) + (a.removed ? ' ' + tr('{0} secrets were removed before sending.', a.removed) : ''));
      this.aiAskText = '';
    } catch (e) { this.aiNote.set(errText(e)); }
    this.aiBusy.set(false);
  }

  // ---- generate tests, network, load test ----
  readonly genBusy = signal(false);
  readonly genNote = signal('');
  private readonly draftKey = computed(() => this.draft().key);
  /** The AI writes tests for this request from its last response (status, time, body shape, key values, the error case) into its Tests script. */
  async genTests() {
    if (this.aiBusy()) return;
    this.genBusy.set(true); this.aiBusy.set(true); this.genNote.set('');
    const d = this.draft().req, r = this.res();
    const ctx = [`The request: ${d.method} ${d.url}`, d.body?.raw ? 'Its body:\n' + d.body.raw.slice(0, 3000) : '',
      r ? `The last answer: ${r.statusText}, ${r.ms} ms, Content-Type ${r.contentType ?? ''}\n${r.base64 ? '(binary)' : r.body.slice(0, 6000)}` : 'No answer yet: write tests from the request alone.',
      `The current tests:\n${d.tests || '(none)'}`].filter(Boolean).join('\n\n');
    const q = 'Write 5 to 8 focused tests with pm.test for the answer this request gives: its status code, the response time, the content type, the shape of the body (its fields and their types) and its key values. ' +
      'Test what this answer is (also when it is an error); do not put tests inside if blocks, so every test runs. Keep the current tests; add new ones after them. Answer with the whole script only.';
    try {
      const a = await this.backend.aiAsk({ kind: 'apiscript', text: ctx, question: q, deviceType: '', protocol: 'HTTP' });
      const m = /```(?:javascript|js)?\s*\n([\s\S]*?)```/.exec(a.text);
      const code = (m ? m[1] : a.text).trim();
      if (!code) throw new Error(tr('The AI wrote no tests.'));
      this.setReq({ tests: code });
      this.scriptTab.set('post');
      const n = (code.match(/pm\.test\(/g) ?? []).length;
      this.genNote.set(tr('✦ {0} tests written by the AI ({1}) into the Tests script (After response). Check them and Save the request to keep them.', n, a.model) + (a.removed ? ' ' + tr('{0} secrets were removed before sending.', a.removed) : ''));
      this.resTab.set('tests');
    } catch (e) { this.genNote.set(errText(e)); this.resTab.set('tests'); }
    this.genBusy.set(false); this.aiBusy.set(false);
  }
  readonly netOpen = signal(false);
  certSoon(r: HResponse) { const e = r.net?.certExpires; return !!e && new Date(e).getTime() - Date.now() < 30 * 864e5; }
  saveResMenu(ev: MouseEvent) {
    const r = this.res(); if (!r) return;
    this.ui.showMenu(ev, [
      { label: 'Save Response to File…', icon: 'save', action: () => void this.saveRes(r) },
      { label: 'Save as Example…', icon: 'save', disabled: !!r.base64, action: () => void this.saveExample(r) },
      { label: 'Copy Body', icon: 'copy', disabled: !!r.base64, action: () => this.copy(r.body) },
    ]);
  }
  readonly loadOpen = signal(false);
  readonly loadRunning = signal(false);
  readonly loadStats = signal<HLoadStats | null>(null);
  loadCount = 100;
  loadPar = 10;
  private offLoad?: () => void;
  async runLoad() {
    if (this.loadRunning()) return;
    this.loadRunning.set(true); this.loadStats.set(null);
    this.offLoad ??= this.backend.on('http:load', (s: HLoadStats) => { if (this.loadRunning()) this.loadStats.set(s); });
    try { this.loadStats.set(await this.backend.httpLoadTest(this.sendReq(), Math.max(1, Math.min(100000, +this.loadCount || 1)), Math.max(1, Math.min(200, +this.loadPar || 1)))); }
    catch (e) { this.ui.toast(errText(e), 'error'); }
    this.loadRunning.set(false);
  }
  stopLoad() { void this.backend.httpLoadStop().catch(() => {}); }
  sparkPts(l: number[]) {
    if (!l.length) return '';
    const mx = Math.max(...l, 1), step = l.length > 1 ? 300 / (l.length - 1) : 0;
    return l.map((v, i) => `${(i * step).toFixed(1)},${(48 - (v / mx) * 46).toFixed(1)}`).join(' ');
  }
  /** For the AI panel opened from this tab: the request, its collection and the last answer. */
  private aiContext(): { label: string; text: string } | null {
    const dr = this.draft(), d = dr.req, r = this.res();
    if (!d.url.trim()) return null;
    const coll = this.colls().find(c => c.id === dr.coll);
    const text = [`The open request in Beacon (Termwright's API client): ${d.method} ${d.url}` + (d.name ? ` ("${d.name}")` : ''),
      dr.coll ? `Saved in collection ${coll?.name ?? dr.coll} (id ${dr.coll}), request id ${dr.id}${dr.dirty ? ' (with unsaved changes)' : ''}.` : 'Not saved in a collection.',
      this.envName() ? `Environment: ${this.envName()}.` : '', this.path() ? `API session: ${this.path()}.` : '',
      d.headers?.length ? 'Headers:\n' + d.headers.filter(h => !h.off && h.key).map(h => `${h.key}: ${/auth|token|key|secret|cookie/i.test(h.key) ? '•••' : h.value}`).join('\n') : '',
      d.body?.raw ? 'Body:\n' + d.body.raw.slice(0, 3000) : '', d.preScript ? 'Pre-request script:\n' + d.preScript : '', d.tests ? 'Tests:\n' + d.tests : '',
      r ? `Last answer: ${r.statusText || r.error}, ${r.ms} ms\n${r.base64 ? '(binary)' : r.body.slice(0, 4000)}` : 'Not sent yet.'].filter(Boolean).join('\n\n');
    return { label: `${d.method} ${d.name || shortPath(d.url)}`, text };
  }

  async clearHistory() { await this.backend.httpClearHistory().catch(() => {}); this.history.set([]); }
  copy(t: string) { void navigator.clipboard?.writeText(t).then(() => this.ui.toast(tr('Copied'), 'success')).catch(() => {}); }
  size(n: number) { return n < 1024 ? n + ' B' : n < 1 << 20 ? (n / 1024).toFixed(1) + ' KB' : (n / (1 << 20)).toFixed(1) + ' MB'; }
  isJson(r: HResponse) { const t = r.body.trimStart(); return /json/i.test(r.contentType ?? '') || t.startsWith('{') || t.startsWith('['); }
  keys(o: Record<string, unknown>) { return Object.keys(o); }
  shortUrl(u: string) { return shortPath(u); }
  phases(r: HResponse) {
    const t = r.timing, total = Math.max(t.total, 0.001);
    return [{ l: 'DNS', v: t.dns }, { l: 'Connect', v: t.connect }, { l: 'TLS', v: t.tls }, { l: 'First byte', v: t.firstByte }, { l: 'Total', v: t.total }].map(p => ({ ...p, w: Math.min(100, (p.v / total) * 100) }));
  }
}

function readOpened(): Set<string> { try { const l = JSON.parse(localStorage.getItem('tw.api.opened') || '[]'); return new Set(Array.isArray(l) ? l.filter(x => typeof x === 'string') : []); } catch { return new Set(); } }
function readSecs(): Record<string, boolean> { try { return JSON.parse(localStorage.getItem('tw.api.secs') || '{}'); } catch { return {}; } }
function readNum(k: string, d: number): number { try { const v = localStorage.getItem(k); return v === null || v === '' || isNaN(+v) ? d : +v; } catch { return d; } }
function readMono(): boolean { try { return localStorage.getItem('tw.api.mono') === '1'; } catch { return false; } }

function readEnv(): string { try { return localStorage.getItem('tw.api.environment') ?? ''; } catch { return ''; } }
interface Preset { name: string; headers: HKV[]; }
function readPresets(): Preset[] { try { return JSON.parse(localStorage.getItem('tw.api.hpresets') ?? '[]'); } catch { return []; } }
function writePresets(l: Preset[]) { try { localStorage.setItem('tw.api.hpresets', JSON.stringify(l)); } catch { /* not kept */ } }
/** The :name parts of a URL's path. */
export function pathNames(u: string): string[] {
  let p = u.split(/[?#]/)[0];
  const i = p.indexOf('://'); if (i >= 0) { p = p.slice(i + 3); const j = p.indexOf('/'); p = j < 0 ? '' : p.slice(j); }
  return p.split('/').filter(sg => sg.length > 1 && sg[0] === ':').map(sg => sg.slice(1));
}
/** A saved request as the editor shows it: its enabled parameters in the URL, as Postman does. */
export function withQuery(r: HRequest): HRequest {
  const q = (r.params ?? []).filter(p => !p.off && p.key).map(p => p.key + (p.value !== '' ? '=' + p.value : '')).join('&');
  return { ...r, url: q && !r.url.includes('?') ? r.url + '?' + q : r.url };
}
/** The editor's request as it is saved and sent: the query lives in Params only. */
export function wire(r: HRequest): HRequest {
  const i = r.url.indexOf('?');
  if (i < 0) return r;
  if (!(r.params ?? []).length) return r;
  return { ...r, url: r.url.slice(0, i) };
}

function newReq(): HRequest { return { method: 'GET', url: '', params: [], headers: [{ key: 'Accept', value: 'application/json' }, { key: 'Cache-Control', value: 'no-cache' }], body: { mode: '' } }; }

function flat(n: SessionNode | null, out: SessionNode[] = []): SessionNode[] {
  if (!n) return out;
  if (!n.isFolder && n.path) out.push(n);
  for (const c of n.children ?? []) flat(c, out);
  return out;
}

function envOf(n: SessionNode | undefined) { return n?.environment ?? ''; }

function shortPath(u: string) {
  try { const x = new URL(u); return x.pathname + x.search; } catch { return u.replace(/^\{\{[^}]+\}\}/, ''); }
}

/** JSON with keys, strings, numbers and literals in colour (escaped). */
export function jsonHtml(body: string): string {
  let text: string;
  try { text = JSON.stringify(JSON.parse(body), null, 2); } catch { text = body; }
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc(text).replace(/("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g,
    (_m, str: string, colon: string, lit: string, num: string) => str ? (colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`) : lit ? `<span class="b">${lit}</span>` : `<span class="n">${num}</span>`);
}
