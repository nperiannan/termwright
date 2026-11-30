import { Component, ElementRef, HostListener, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Backend } from '../core/backend';
import { Ui } from '../core/ui.service';
import { Tabs } from '../core/tabs.service';
import { Icon } from './icon';
import { AGENT_PERMS, AGENT_TOOLS, AgentPerm, AIChat, AiMode, ChatMsg, EFFORTS, Img, PlanItem, Step, modelChoices, nice } from '../core/ai-chat.service';

/** The chat's modes, as VS Code's chat has them: Agent (the default), Plan, Ask. */
const MODES: { k: AiMode; name: string; what: string; icon: string }[] = [
  { k: 'agent', name: 'Agent', what: 'Plans a task of several steps as a checklist, then runs it in your tabs - asking as your permissions say', icon: 'sparkles' },
  { k: 'plan', name: 'Plan', what: 'Looks with read-only commands and writes the plan; nothing changes until you press Run the Plan', icon: 'checklist' },
  { k: 'ask', name: 'Ask', what: 'Answers and explains; runs nothing', icon: 'chat' },
];
/** Tips above the message box (one, chosen when the panel opens). */
const TIPS = ['Select output in the terminal to ask about just that part.', 'Type @ to add another tab to the question.', 'Paste a screenshot with ⌘V or Ctrl+V: the AI reads it.',
  'Plan looks first with read-only commands; nothing changes until you run the plan.', 'Drop a picture or a log file on the message box to add it.'];
const PERM_ICON: Record<string, string> = { auto: 'alert', '': 'shield', every: 'lock', readonly: 'eye' };
import { AIStatus } from '../core/models';
import { tr } from '../core/i18n';

const PROVIDER: Record<string, string> = { anthropic: 'Claude', openai: 'OpenAI-compatible', ollama: 'Ollama', claudecode: 'Claude Code' };

type Span = { t: string; b?: boolean; c?: boolean };
type Block = { k: 'p' | 'li'; s: Span[] } | { k: 'code'; lang: string; lines: string[] };

/** Markdown enough for answers: paragraphs, lists, **bold**, `code` and code blocks. */
function blocks(text: string): Block[] {
  const out: Block[] = [];
  const re = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let last = 0, m: RegExpExecArray | null;
  const prose = (t: string) => {
    for (const para of t.split(/\n{2,}/)) {
      const lines = para.split('\n').filter(l => l.trim());
      let buf: string[] = [];
      const flush = () => { if (buf.length) out.push({ k: 'p', s: spans(buf.join(' ')) }); buf = []; };
      for (const l of lines) {
        const li = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(l);
        if (li) { flush(); out.push({ k: 'li', s: spans(li[1]) }); } else buf.push(l.replace(/^#+\s*/, ''));
      }
      flush();
    }
  };
  while ((m = re.exec(text))) {
    prose(text.slice(last, m.index));
    out.push({ k: 'code', lang: m[1], lines: m[2].replace(/\n$/, '').split('\n') });
    last = m.index + m[0].length;
  }
  prose(text.slice(last));
  return out;
}
function spans(t: string): Span[] {
  return t.split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean).map(x => x.startsWith('**') ? { t: x.slice(2, -2), b: true } : x.startsWith('`') && x.length > 1 ? { t: x.slice(1, -1), c: true } : { t: x });
}

/** The AI assistant as a chat panel: docked right or left, or floating. */
@Component({
  selector: 'app-ai-panel',
  imports: [FormsModule, Icon],
  host: { '[class]': "'aip ' + ai.dock()", '[style.width.px]': 'ai.width()', '[style.left.px]': "ai.dock() === 'float' ? fx() : null", '[style.top.px]': "ai.dock() === 'float' ? fy() : null", role: 'complementary', '[attr.aria-label]': "'AI Assistant'" },
  template: `
  <span class="grip" (mousedown)="resize($event)" title="Drag to resize"></span>
  <header class="hd" (mousedown)="move($event)">
    <span class="sp"><app-icon name="sparkles" [size]="16" /></span><span class="t">AI Assistant</span>
    <span class="grow"></span>
    <button type="button" class="ib" [class.on]="ai.view() === 'history'" title="Chats" aria-label="Chats" (click)="ai.view.set(ai.view() === 'history' ? 'chat' : 'history')"><app-icon name="history" [size]="15" /></button>
    <span class="sep"></span>
    <button type="button" class="ib" [class.on]="ai.dock() === 'left'" title="Dock left" aria-label="Dock left" (click)="ai.setDock('left')"><app-icon name="dock-left" [size]="15" /></button>
    <button type="button" class="ib" [class.on]="ai.dock() === 'right'" title="Dock right" aria-label="Dock right" (click)="ai.setDock('right')"><app-icon name="dock-right" [size]="15" /></button>
    <button type="button" class="ib" [class.on]="ai.dock() === 'float'" title="Float" aria-label="Float" (click)="ai.setDock('float')"><app-icon name="float" [size]="15" /></button>
    <button type="button" class="ib" title="Close" aria-label="Close" (click)="ai.show(false)"><app-icon name="x" [size]="15" /></button>
  </header>

  @if (st() && !st()!.ready) {
    <div class="empty"><span class="big"><app-icon name="sparkles" [size]="26" /></span><h3>Set up the AI assistant</h3>
      <p>Choose the AI service: Claude Code with your Claude login, Claude with an API key, an OpenAI-compatible service, or Ollama on your own network.</p>
      <button type="button" class="primary" (click)="ui.openOptions('ai')">Open AI Settings…</button></div>
  } @else if (ai.view() === 'history') {
    <div class="conv hist">
      <button type="button" class="newc wide" (click)="ai.newChat()" [disabled]="ai.busy()"><app-icon name="plus" [size]="13" />{{ tr('New Chat') }}</button>
      @for (c of ai.chats(); track c.id) {
        <div class="hrow" [class.on]="c.id === ai.currentId()" (click)="ai.openChat(c.id)" role="button" tabindex="0" (keydown.enter)="ai.openChat(c.id)">
          <div class="grow"><div class="ht">{{ c.title }}</div><div class="hint"><app-icon name="shell" [size]="11" /> {{ c.device || tr('no tab') }} · {{ ago(c.updated) }}</div></div>
          <button type="button" class="ib sm" title="Delete" aria-label="Delete chat" (click)="ai.deleteChat(c.id); $event.stopPropagation()"><app-icon name="trash" [size]="13" /></button></div>
      } @empty { <p class="hint pad">{{ tr('Your chats appear here. They stay on this computer; the device output sent with them is not kept.') }}</p> }
    </div>
  } @else {
    <div class="sub">
      <button type="button" class="ctitle" (click)="ai.view.set('history')" [title]="tr('All chats')"><app-icon name="history" [size]="12" /><span>{{ ai.current()?.title || tr('New chat') }}</span></button>
      @if (ai.used().in + ai.used().out) { <span class="usage" [title]="tr('This chat so far, as the AI service counted: {0} tokens sent, {1} received', ai.used().in.toLocaleString(), ai.used().out.toLocaleString())">⇅ {{ k(ai.used().in + ai.used().out) }} {{ tr('tokens') }}</span> }
      <button type="button" class="newc" (click)="ai.newChat()" [disabled]="ai.busy() || !ai.current()"><app-icon name="plus" [size]="12" />{{ tr('New Chat') }}</button>
    </div>
    <div class="conv" #conv>
      @if (!msgs().length) {
        <div class="empty"><span class="big"><app-icon name="sparkles" [size]="26" /></span><h3>{{ tab() ? tr('Ask about this terminal') : tr('Ask the AI assistant') }}</h3>
          <p>@if (tab(); as t) { {{ tr('Using') }} <b>{{ t.title }}</b>{{ t.session.deviceType ? ' (' + t.session.deviceType + ')' : '' }}. }{{ tr(ai.mode() === 'ask' ? 'Select output to ask about just that part, or paste a screenshot. In Agent mode the AI can also run commands in your tabs.' : 'Select output to ask about just that part, paste a screenshot, or describe a task: the agent plans it and runs the commands in your tabs, asking as your permissions say.') }}</p>
          <div class="sugg">@for (q of suggestions; track q) { <button type="button" (click)="text = tr(q); go()">{{ q }}</button> }</div></div>
      }
      @for (m of msgs(); track m.id) {
        @if (m.role === 'user') {
          <div class="msg u">
            <div class="ub">
              @for (i of m.images ?? []; track $index) { @if (i.url) { <img class="img" [src]="i.url" [alt]="i.name" /> } @else { <span class="cx"><app-icon name="image" [size]="12" />{{ i.name }}</span> } }
              @if (m.ctx?.length) { <div class="ctx">@for (c of m.ctx!; track $index) { <span class="cx"><app-icon name="shell" [size]="12" /><b>{{ c.label }}</b> · {{ c.detail }}</span> }</div> }
              <div class="ut">{{ m.text }}</div></div>
            <div class="mft"><span class="when">{{ time(m.time) }}</span><button type="button" class="mc" (click)="copy(m.text)" [title]="tr('Copy what you asked')" [attr.aria-label]="tr('Copy what you asked')"><app-icon name="copy" [size]="12" /></button></div></div>
        } @else {
          <div class="msg a">
            @if (m.error) { <div class="ab err">{{ m.error }}</div>
              @if (isSignIn(m.error)) { <div class="sib"><button type="button" class="b p" (click)="runSignIn()" [title]="tr('Opens a Local Shell tab and runs it there; sign in, then ask again')"><app-icon name="shell" [size]="12" />{{ tr('Run it in a Termwright tab') }}</button><button type="button" class="b" (click)="copySignIn()"><app-icon name="copy" [size]="12" />{{ tr('Copy the command') }}</button></div> } }
            @if (m.plan?.length && m.plan !== ai.plan()) { <div class="pold"><app-icon name="checklist" [size]="11" />{{ tr('Plan: {0} of {1} done', done(m.plan!), m.plan!.length) }}</div> }
            @if (m.text) {
              <div class="ab">
                @for (b of render(m); track $index) {
                  @switch (b.k) {
                    @case ('code') {
                      <div class="cb"><div class="cbh">{{ $any(b).lang || tab()?.session?.deviceType || '' }}<span class="grow"></span>
                        @if (tab()) { <button type="button" class="b p" (click)="paste($any(b).lines)" [title]="tr('Types it in the open tab without Enter')"><app-icon name="paste" [size]="12" />Paste</button> }
                        <button type="button" class="b" (click)="copy($any(b).lines.join('\\n'))"><app-icon name="copy" [size]="12" />Copy</button>
                        <button type="button" class="b" (click)="saveCmd($any(b).lines)" [title]="tr('Adds it to the Command Library')"><app-icon name="star" [size]="12" />Save</button></div>
                        <pre>{{ $any(b).lines.join('\\n') }}</pre></div>
                    }
                    @case ('li') { <div class="li">•&nbsp;<span>@for (x of $any(b).s; track $index) { @if (x.b) { <b>{{ x.t }}</b> } @else if (x.c) { <code class="i">{{ x.t }}</code> } @else { {{ x.t }} } }</span></div> }
                    @default { <p>@for (x of $any(b).s; track $index) { @if (x.b) { <b>{{ x.t }}</b> } @else if (x.c) { <code class="i">{{ x.t }}</code> } @else { {{ x.t }} } }</p> }
                  }
                }
              </div>
            }
            @if (worked(m)) {
              @for (k of skillsUsed(m); track k.command) { <div class="skillc" [class.bad]="k.state === 'error'" [title]="k.note || ''"><span class="sk-ic">✦</span> <b>{{ tr('Skill') }}</b> <span translate="no">{{ k.command }}</span> <span class="mut">{{ k.state === 'error' ? k.note : tr('loaded - followed as the plan') }}</span></div> }
              <details class="work" [open]="busyMsg(m)"><summary><app-icon name="chevron-down" [size]="11" /><span class="wl">@if (busyMsg(m)) { <span class="spin"></span> }{{ workLine(m) }}</span></summary>
                @if (devices(m); as ds) { @if (ds.length) {
                  <div class="devs" [attr.aria-label]="tr('Devices')">@for (d of ds; track d.tab) {
                    <span class="dv" [class]="'dv ' + d.state" [title]="tr('{0}: {1} commands run, {2} with an error', d.tab, d.ok + d.err, d.err)"><i></i>{{ d.tab }}
                      @if (d.state === 'ask') { <small>{{ tr('waiting') }}</small> } @else if (d.state === 'running') { <small>{{ tr('working') }}</small> } @else if (!d.runs) { <small>{{ d.err ? tr('not connected') : tr('connected') }}</small> } @else { <small>✓{{ d.ok }}@if (d.err) { · ✗{{ d.err }} }</small> }</span> }</div>
                } }
                @for (s of m.steps ?? []; track $index) { @if (s.state !== 'ask') {
                  <details class="step" [class]="'step ' + s.state + (s.failed ? ' failed' : '')"><summary class="sh">
                    <span class="si">@switch (s.state) { @case ('done') { <app-icon [name]="s.failed ? 'alert' : 'check'" [size]="13" /> } @case ('running') { <span class="spin"></span> } @default { <app-icon name="x" [size]="13" /> } }</span>
                    <span class="grow">@switch (s.kind) {
                      @case ('open') { {{ tr('Connect to') }} <b>{{ s.tab }}</b> }
                      @case ('find') { <app-icon name="search" [size]="11" /> {{ tr('Find sessions') }} <b>{{ s.tab }}</b> }
                      @case ('log') { <app-icon name="log" [size]="11" /> {{ tr('Logger') }} {{ s.command }} · <b>{{ s.tab }}</b> }
                      @case ('lab') { <app-icon name="cube" [size]="11" /> {{ tr('Emulated lab') }} <code>{{ s.command }}</code> }
                      @case ('record') { <app-icon name="record" [size]="11" /> {{ tr('Recorder') }} {{ s.command }} · <b>{{ s.tab }}</b> }
                      @default { <code>{{ s.command }}</code> {{ tr('on') }} <b>{{ s.tab }}</b> } }</span>
                    <span class="hint">{{ s.note || (s.auto ? tr('auto') : s.state === 'done' ? tr('allowed') : '') }}</span></summary>
                    @if (s.output) { <div class="so"><button type="button" class="mc" (click)="copy(s.output)" [title]="tr('Copy the output')" [attr.aria-label]="tr('Copy the output')"><app-icon name="copy" [size]="12" /></button><pre>{{ s.output }}</pre></div> }</details>
                } }
              </details>
            }
            @for (s of m.steps ?? []; track $index) { @if (s.state === 'ask') {
              <div class="appr" [class.danger]="s.danger"><div class="q"><app-icon name="alert" [size]="15" /><div>
                <b>{{ s.kind === 'open' ? tr('Connect to {0}?', s.tab) : s.kind === 'lab' ? tr('Change the emulated lab?') : s.kind === 'snmp' ? tr('Write to the device with SNMP?') : s.kind === 'http' ? tr('Send a change to the API?') : s.kind === 'device' ? tr('Set the device type?') : s.kind === 'tests' ? tr('Run, save or schedule tests?') : tr('Run on {0}?', s.tab) }}</b>@if (s.prod) { <span class="prodb">PROD</span> }
                @if (s.prod) { <div class="hint">{{ tr('Production session: Termwright asks before every command and connection, whatever the agent may do.') }}</div> }
                <div class="hint">{{ s.danger ? tr('This may change the device or interrupt traffic.') : s.kind === 'open' ? tr('Opens the session in a new tab.') : s.kind === 'lab' ? 'lab ' + s.command : s.kind === 'snmp' || s.kind === 'http' || s.kind === 'device' || s.kind === 'tests' ? s.kind + ' ' + s.command : tr('Check the command - it is typed in the tab as it is.') }}</div>
                @if (s.ask) { <div class="hint lask">{{ s.ask }}</div> }</div></div>
                @if (s.kind === 'run') { <input class="mono" [(ngModel)]="edits[$index + '-' + m.id]" [placeholder]="s.command" [attr.aria-label]="tr('Command')" (focus)="seed(m.id, $index, s)" /> }
                <div class="btns"><button type="button" class="primary" [class.danger]="s.danger" (click)="ai.decide(s, 'run', edits[$index + '-' + m.id])">{{ s.kind === 'open' ? tr('Connect') : s.kind === 'lab' || s.kind === 'snmp' || s.kind === 'http' || s.kind === 'device' || s.kind === 'tests' ? tr('Do It') : tr('Run') }}</button>
                  @if (s.kind === 'lab' && !s.danger) { <button type="button" (click)="ai.decide(s, 'chat')" [title]="tr('Do this and the next lab changes of this chat without asking (not the ones that may interrupt traffic)')">{{ tr('Allow for This Chat') }}</button> }
                  <button type="button" (click)="ai.decide(s, 'skip')">Skip</button><button type="button" (click)="ai.decide(s, 'stop')">Stop</button></div></div>
            } }
            @if (m.text || m.model) {
              <div class="mft"><button type="button" class="mc" (click)="copy(m.text)" [disabled]="!m.text" [title]="tr('Copy the answer')" [attr.aria-label]="tr('Copy the answer')"><app-icon name="copy" [size]="12" /></button>
                @if (m.model) { <span class="when" [title]="m.model">{{ nice(m.model) }}{{ m.secs ? ' · ' + m.secs + ' s' : '' }}</span> }
                @if (m.usage) { <span class="when tok" [title]="tr('Tokens as the AI service counted them: {0} sent (the chat so far and the instructions), {1} in the answer', m.usage.in.toLocaleString(), m.usage.out.toLocaleString())">↑ {{ k(m.usage.in) }} ↓ {{ k(m.usage.out) }}</span> }</div>
            }
          </div>
        }
      }
      @if (ai.busy()) { <div class="working"><span class="typing"><i></i><i></i><i></i></span>{{ waiting() ? tr('Waiting for you') : tr('Working…') }}</div> }
    </div>

    @if (ai.plan(); as p) {
      <div class="plan" [class.open]="planOpen()">
        <button type="button" class="ph" (click)="planOpen.set(!planOpen())" [attr.aria-expanded]="planOpen()"><app-icon name="chevron-down" [size]="11" [class.shut]="!planOpen()" /><b>{{ tr('Plan') }}</b><span class="hint">{{ tr('{0} of {1} done', done(p), p.length) }}</span><span class="pbar"><i [style.width.%]="(100 * done(p)) / p.length"></i></span></button>
        @if (planOpen()) { <ol>@for (it of p; track $index) { <li [class]="it.s === 'x' ? 'dn' : it.s === '~' ? 'on' : ''"><span class="pk">@if (it.s === 'x') { <app-icon name="check" [size]="11" /> } @else if (it.s === '~') { <span class="spin"></span> }</span><span>{{ it.t }}</span></li> }</ol> }
        @if (ai.mode() === 'plan' && !ai.busy() && done(p) < p.length) { <div class="pa"><button type="button" class="primary" (click)="ai.runPlan()"><app-icon name="play" [size]="11" />{{ tr('Run the Plan') }}</button><span class="hint">{{ tr('Switches to Agent and carries it out, asking as your permissions say') }}</span></div> }
      </div>
    }
    <div class="comp" (dragover)="$event.preventDefault()" (drop)="drop($event)">
      <div class="box" [class.busy]="ai.busy()">
        <div class="tipbar"><b>{{ tr('Tip:') }}</b> {{ tr(tip) }}</div>
        @if (ai.ctxs().length || ai.images().length) {
          <div class="ctx">
            @for (c of ai.ctxs(); track c.id) { <span class="cx"><app-icon [name]="c.kind === 'clipboard' ? 'paste' : c.kind === 'file' ? 'file' : 'shell'" [size]="12" /><b>{{ c.label }}</b> · {{ c.detail }}
              <button type="button" class="x" [attr.aria-label]="tr('Remove')" (click)="ai.removeCtx(c.id)"><app-icon name="x" [size]="10" /></button></span> }
            @for (i of ai.images(); track $index) { <span class="att"><img [src]="i.url" [alt]="i.name" /><button type="button" class="rm" [attr.aria-label]="tr('Remove')" (click)="ai.removeImage(i)"><app-icon name="x" [size]="10" /></button></span> }
          </div>
        }
        <textarea #ta [(ngModel)]="text" (ngModelChange)="grow(); at($event)" (keydown)="key($event)" (paste)="pasteIn($event)" (tw-paste-picture)="pastePicture($any($event).detail)" data-paste-pictures rows="2" spellcheck="false"
          [placeholder]="ai.mode() === 'ask' ? tr('Ask about the output') : ai.mode() === 'plan' ? tr('Describe the task to plan') : tr('Chat with the Termwright agent')" [attr.aria-label]="tr('Message')"></textarea>
        <div class="bar">
          <span class="addw"><button type="button" class="ib" [class.on]="menu()" (click)="menu.set(!menu())" aria-haspopup="menu" [attr.aria-expanded]="menu()" [title]="tr('Add context: selected text, a tab, a picture or a file')" [attr.aria-label]="tr('Add context')"><app-icon name="plus" [size]="15" /></button>
            @if (menu()) {
              <div class="menu" role="menu" (click)="$event.stopPropagation()">
                <button type="button" role="menuitem" (click)="pick('sel')"><app-icon name="shell" [size]="13" />{{ tr('Selected text') }}</button>
                <button type="button" role="menuitem" (click)="pick('clip')"><app-icon name="paste" [size]="13" />{{ tr('Copied text') }}</button>
                <button type="button" role="menuitem" (click)="pick('term')"><app-icon name="shell" [size]="13" />{{ tr('Whole terminal') }}</button>
                @for (t of otherTabs(); track t.id) { <button type="button" role="menuitem" (click)="pick('tab', t.id)"><app-icon name="tabs" [size]="13" />{{ t.title }}<small>{{ t.session.deviceType }}</small></button> }
                <button type="button" role="menuitem" (click)="pick('file')"><app-icon name="image" [size]="13" />{{ tr('Picture or file…') }}<small>⌘V</small></button>
              </div>
            }</span>
          <span class="modw"><button type="button" class="pick mdl" [class.on]="mmenu()" (click)="openModels()" [title]="provider() + ' - ' + tr('click to choose the model and its effort')" aria-haspopup="menu" [attr.aria-expanded]="mmenu()"><app-icon name="sparkles" [size]="13" /><span class="ell">{{ service() }}</span></button>
      @if (mmenu()) {
        <div class="menu models" role="menu" (click)="$event.stopPropagation()">
          <div class="mh">{{ tr('AI model') }}<small>{{ provider() }}</small></div>
          @if (isCC()) {
            <div class="grp">{{ tr('Effort') }}</div>
            <div class="effs" role="radiogroup" [attr.aria-label]="tr('Effort')">@for (e of efforts; track e.k) {
              <button type="button" role="radio" class="eff" [class.on]="(ui.settings()?.ai?.effort || '') === e.k" [attr.aria-checked]="(ui.settings()?.ai?.effort || '') === e.k" (click)="setEffort(e.k)" [title]="e.k ? tr(e.name) : tr('Default of the model')">{{ tr(e.name) }}</button> }</div>
          }
          <div class="grp">{{ tr('Model') }}</div>
          <button type="button" role="menuitemradio" [attr.aria-checked]="!st()?.model" (click)="setModel('')"><span class="ck">@if (!st()?.model) { <app-icon name="check" [size]="12" /> }</span>{{ tr('Default') }}<small>{{ lastModel() ? nice(lastModel()) : tr('the newest') }}</small></button>
          @if (models() === null) { <div class="mf">{{ tr('Loading the models…') }}</div> }
          @for (o of choices(); track o.value; let i = $index) {
            @if (o.group && o.group !== choices()[i - 1]?.group) { <div class="grp">{{ o.group }}</div> }
            <button type="button" role="menuitemradio" [attr.aria-checked]="st()?.model === o.value" (click)="setModel(o.value)"><span class="ck">@if (st()?.model === o.value) { <app-icon name="check" [size]="12" /> }</span>{{ o.label }}@if (o.hint) { <small class="mono">{{ o.hint }}</small> }</button>
          }
          @if (modelErr()) { <div class="mf">{{ modelErr() }}</div> }
          <button type="button" class="foot" (click)="mmenu.set(false); ui.openOptions('ai')"><app-icon name="options" [size]="12" />{{ tr('AI settings…') }}</button>
          <button type="button" class="foot" (click)="mmenu.set(false); ui.openOptions('ai', 'mcp')" [title]="tr('Use Termwright from Claude Desktop, Claude Code, Cursor, VS Code and other AI apps')"><app-icon name="connect" [size]="12" />{{ tr('Connect an AI App…') }}</button>
        </div>
          }</span>
          @if (ai.mode() !== 'ask') {
            <span class="toolw"><button type="button" class="ib tl" [class.on]="tmenu()" [title]="tr('Tools the agent may use')" [attr.aria-label]="tr('Tools')" (click)="tmenu.set(!tmenu())"><app-icon name="wrench" [size]="14" /><span class="cnt">{{ toolCount() }}</span></button>
              @if (tmenu()) {
                <div class="menu tools" role="dialog" [attr.aria-label]="tr('Agent tools')" (click)="$event.stopPropagation()">
                  <div class="mh">{{ tr('Tools the agent may use') }}</div>
                  @for (t of agentTools; track t.k) {
                    <label class="trow"><input type="checkbox" [checked]="ai.tools()[t.k]" (change)="ai.setTool(t.k, $any($event.target).checked)" /><span><b>{{ tr(t.name) }}</b><small>{{ tr(t.what) }}</small></span></label>
                  }
                  <div class="mf">{{ tr('Each use shows in the chat. Logger and Recorder only write files on this computer, so they never ask.') }}</div>
                </div>
              }</span>
          }
          <span class="grow"></span>
          <input #file type="file" hidden multiple accept="image/*,.txt,.log,.cfg,.conf,.csv,.json,.xml,.yaml,.yml" (change)="files($any($event.target).files); $any($event.target).value = ''" />
          <button type="button" class="ib" [title]="tr('Dictate: speak your message (the system’s dictation)')" [attr.aria-label]="tr('Dictate')" (click)="dictate()"><app-icon name="mic" [size]="15" /></button>
          @if (ai.busy()) { <button type="button" class="send stop" [title]="tr('Stop (Esc)')" [attr.aria-label]="tr('Stop')" (click)="ai.stop()"><span class="sq"></span></button> }
          @else { <button type="button" class="send" [title]="tr('Send (Enter) - Shift+Enter for a new line')" [attr.aria-label]="tr('Send')" (click)="go()" [disabled]="!canSend()"><app-icon name="up" [size]="15" /></button> }
        </div>
      </div>
      <div class="under">
        <button type="button" class="chip" (click)="ui.openOptions('ai')" [title]="tr('The AI service - click for the AI settings')"><app-icon name="sparkles" [size]="13" />{{ provider() || tr('AI') }}</button>
        <button type="button" class="chip skc" (click)="skillMenu($event)" [title]="tr('Your skills: procedures the AI follows when a request matches. Click to ask for one, or to manage them.')">✦ {{ tr('Skills') }}</button>
        <span class="modew"><button type="button" class="chip" [class.on]="omenu()" (click)="omenu.set(!omenu()); pmenu.set(false)" aria-haspopup="menu" [attr.aria-expanded]="omenu()" [attr.aria-label]="tr('Mode')" [title]="tr(modeOf(ai.mode()).what)"><app-icon [name]="modeOf(ai.mode()).icon" [size]="13" />{{ tr(modeOf(ai.mode()).name) }}</button>
          @if (omenu()) {
            <div class="menu modes" role="menu" (click)="$event.stopPropagation()">
              <div class="mh2"><app-icon name="chevron-down" [size]="11" />{{ tr('Mode') }}<span>{{ tr(modeOf(ai.mode()).name) }}</span></div>
              @for (o of modes; track o.k) { <button type="button" role="menuitemradio" [class.cur]="ai.mode() === o.k" [attr.aria-checked]="ai.mode() === o.k" (click)="ai.setMode(o.k); omenu.set(false)"><app-icon [name]="o.icon" [size]="14" /><span class="pt"><b>{{ tr(o.name) }}</b><small>{{ tr(o.what) }}</small></span></button> }
              @if (ai.mode() === 'agent') {
                <button type="button" class="mh2 sub" (click)="pexp.set(!pexp())" [attr.aria-expanded]="pexp()"><app-icon name="chevron-down" [size]="11" [class.shut]="!pexp()" />{{ tr('Permissions') }}<span><app-icon name="options" [size]="11" />{{ tr(permName()) }}</span></button>
                @if (pexp()) { @for (o of perms; track o.k) { <button type="button" role="menuitemradio" [class]="'prow ' + o.tone" [class.cur]="ai.perm() === o.k" [attr.aria-checked]="ai.perm() === o.k" (click)="setPerm(o.k)"><app-icon [name]="permIcon(o.k)" [size]="14" /><span class="pt"><span class="nl"><b>{{ tr(o.name) }}</b>@if (o.k === '') { <span class="rec">{{ tr('Recommended') }}</span> }</span><small>{{ tr(o.what) }}</small></span></button> } }
              }
            </div>
          }</span>
        @if (ai.mode() === 'agent') {
          <span class="permw"><button type="button" [class]="'chip perm ' + permTone()" [class.on]="pmenu()" (click)="pmenu.set(!pmenu()); omenu.set(false)" aria-haspopup="menu" [attr.aria-expanded]="pmenu()" [attr.aria-label]="tr('Agent permissions')" [title]="tr('What the agent may do without asking')"><i class="pd"></i><span>{{ tr(permName()) }}</span></button>
            @if (pmenu()) {
              <div class="menu perms" role="menu" (click)="$event.stopPropagation()">
                <div class="mh2"><app-icon name="chevron-down" [size]="11" />{{ tr('Permissions') }}<span><app-icon name="options" [size]="11" />{{ tr(permName()) }}</span></div>
                @for (o of perms; track o.k) {
                  <button type="button" role="menuitemradio" [class]="'prow ' + o.tone" [class.cur]="ai.perm() === o.k" [attr.aria-checked]="ai.perm() === o.k" (click)="setPerm(o.k)"><app-icon [name]="permIcon(o.k)" [size]="14" /><span class="pt"><span class="nl"><b>{{ tr(o.name) }}</b>@if (o.k === '') { <span class="rec">{{ tr('Recommended') }}</span> }</span><small>{{ tr(o.what) }}</small></span></button>
                }
                <div class="mf"><app-icon name="shield" [size]="11" /> {{ tr('Production sessions always ask before every command and connection - except in Read only, where nothing that changes anything runs.') }}</div>
                <button type="button" class="foot" (click)="pmenu.set(false); ui.actionHandler('user-guide')">{{ tr('Learn more about permissions') }}</button>
              </div>
            }</span>
        }
        <span class="grow"></span>
        @if (canSend()) { <span class="hint" [title]="tr('About how many tokens this question sends: the chat so far, what goes with it and your question')">≈ {{ k(ai.estimate(text)) }} {{ tr('tokens') }}</span> }
      </div>
      @if (ai.heavy()) {
        <div class="warn"><app-icon name="alert" [size]="13" /><span>{{ tr('About {0} tokens - that uses much more of your AI allowance. Keep the last', ai.tokens().toLocaleString()) }}
          <select [ngModel]="ai.keep()" (ngModelChange)="ai.keep.set(+$event)" [attr.aria-label]="tr('Lines to keep')"><option [ngValue]="0">{{ tr('all lines') }}</option><option [ngValue]="200">200</option><option [ngValue]="500">500</option><option [ngValue]="1000">1,000</option></select></span></div>
      }
    </div>
  }`,
  styles: [`
    .skillc { display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; margin: 6px 0; padding: 6px 10px; border-radius: 8px; font-size: 12px; border: 1px solid color-mix(in srgb, #a371f7 55%, transparent); background: color-mix(in srgb, #a371f7 10%, transparent); }
    .skillc .sk-ic { color: #a371f7; } .skillc .mut { color: var(--muted); } .skillc.bad { border-color: var(--danger); }

    :host { flex: none; display: flex; flex-direction: column; min-height: 0; min-width: 320px; max-width: 70vw; background: var(--panel); border-left: 1px solid var(--border); position: relative; font-size: calc(13px * var(--ui-scale, 1)); color: var(--text); }
    :host(.left) { border-left: 0; border-right: 1px solid var(--border); }
    :host(.float) { position: fixed; z-index: 60; height: min(680px, calc(100vh - 120px)); border: 1px solid var(--border); border-radius: 14px; box-shadow: 0 24px 60px rgba(0, 0, 0, .45); overflow: hidden; }
    .grip { position: absolute; top: 0; bottom: 0; left: -3px; width: 7px; cursor: col-resize; z-index: 3; }
    :host(.left) .grip { left: auto; right: -3px; } :host(.float) .grip { left: auto; right: 0; }
    .hd { display: flex; align-items: center; gap: 4px; padding: 7px 8px 7px 14px; border-bottom: 1px solid var(--border); background: var(--chrome); user-select: none; }
    :host(.float) .hd { cursor: move; }
    .t { font-weight: 600; white-space: nowrap; margin-left: 4px; } .sp { color: var(--accent); display: inline-flex; }
    .grow { flex: 1; min-width: 0; } .sep { width: 1px; height: 16px; background: var(--line); margin: 0 3px; }
    .ib { width: 28px; height: 28px; padding: 0; border: 0; background: none; border-radius: 7px; display: inline-flex; align-items: center; justify-content: center; color: var(--muted); flex: none; }
    .ib:hover { color: var(--text); background: var(--hover); } .ib.on { color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); } .ib.sm { width: 24px; height: 24px; }
    .conv { flex: 1; overflow: auto; padding: 14px 14px 8px; display: flex; flex-direction: column; gap: 16px; scroll-behavior: smooth; }
    .msg { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .mc { width: 22px; height: 22px; padding: 0; border: 0; border-radius: 5px; background: transparent; color: var(--muted); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; opacity: 0; transition: opacity .12s;
      &:hover { background: var(--surface-2); color: var(--text); } &:focus-visible { opacity: 1; } }
    .msg:hover .mc, .so:hover .mc { opacity: 1; }
    .ub, .ab, .ut { user-select: text; -webkit-user-select: text; }
    .so { position: relative; .mc { position: absolute; top: 4px; right: 6px; background: var(--surface); } }
    .when, .hint { color: var(--muted); font-weight: 400; font-size: calc(11px * var(--ui-scale, 1)); }
    .hint { white-space: nowrap; flex: none; } .send { flex: none; }
    .appr .lask { white-space: pre-wrap; color: var(--text); margin-top: 3px; }
    .ub { margin-left: 15%; max-width: 85%; padding: 8px 12px; border-radius: 14px 14px 4px 14px; background: color-mix(in srgb, var(--accent) 13%, var(--surface-2)); border: 1px solid color-mix(in srgb, var(--accent) 22%, var(--line)); .ctx { margin-bottom: 4px; } } .ub { line-height: 1.5; min-width: 0; }
    .ut { white-space: pre-wrap; overflow-wrap: anywhere; }
    .ctx { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
    .cx { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 6px; border: 1px solid var(--line); background: var(--bg); font-size: calc(11.5px * var(--ui-scale, 1)); color: var(--muted); max-width: 100%; height: auto; }
    .cx b { color: var(--text); font-weight: 500; } .cx .x { border: 0; background: none; padding: 0; height: auto; color: var(--muted); display: inline-flex; }
    .cx.add { border-style: dashed; color: var(--accent); cursor: pointer; }
    .ab { line-height: 1.55; min-width: 0; overflow-wrap: anywhere; } .ab p { margin: 0 0 8px; } .ab .li { display: flex; margin: 2px 0 2px 4px; }
    .ab.err { color: var(--danger); white-space: pre-wrap; }
    .sib { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
    code.i { font-family: var(--mono); font-size: calc(12px * var(--ui-scale, 1)); padding: 0 4px; border-radius: 4px; background: var(--surface-2); }
    .cb { border: 1px solid var(--line); border-radius: 9px; overflow: hidden; margin: 6px 0 10px; background: var(--bg); }
    .cbh { display: flex; align-items: center; gap: 4px; padding: 4px 6px 4px 10px; border-bottom: 1px solid var(--line); background: var(--surface); font-size: calc(11px * var(--ui-scale, 1)); color: var(--muted); }
    .cbh .b, .sib .b { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; height: 24px; border-radius: 6px; font-size: calc(11.5px * var(--ui-scale, 1)); }
    .cbh .b.p, .sib .b.p { background: var(--primary); border-color: var(--primary); color: #fff; }
    pre { margin: 0; padding: 8px 10px; font-family: var(--mono); font-size: calc(12px * var(--ui-scale, 1)); line-height: 1.5; white-space: pre; overflow: auto; max-height: 340px; user-select: text; }
    .img { max-width: 240px; max-height: 160px; border-radius: 8px; border: 1px solid var(--line); display: block; margin-bottom: 6px; }
    .step { margin-left: 29px; border: 1px solid var(--line); border-radius: 9px; background: var(--bg); font-size: calc(12px * var(--ui-scale, 1)); overflow: hidden; }
    .step .sh { display: flex; align-items: center; gap: 8px; padding: 7px 10px; cursor: pointer; list-style: none; } .step .sh::-webkit-details-marker { display: none; }
    .step code { font-family: var(--mono); font-size: calc(11.5px * var(--ui-scale, 1)); }
    .step pre { border-top: 1px solid var(--line); max-height: 220px; font-size: calc(11.5px * var(--ui-scale, 1)); color: var(--muted); }
    .si { display: inline-flex; flex: none; } .step.done .si { color: var(--ok); } .step.error .si, .step.refused .si { color: var(--danger); } .step.skipped .si { color: var(--muted); }
    .spin { width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--line); border-top-color: var(--accent); animation: spin .8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .appr { border: 1px solid color-mix(in srgb, var(--warn) 55%, var(--line)); border-radius: 10px; background: color-mix(in srgb, var(--warn) 8%, var(--surface)); padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
    .appr.danger { border-color: color-mix(in srgb, var(--danger) 60%, var(--line)); background: color-mix(in srgb, var(--danger) 7%, var(--surface)); }
    .appr .q { display: flex; gap: 8px; align-items: flex-start; app-icon { color: var(--warn); margin-top: 2px; } } .appr.danger .q app-icon { color: var(--danger); }
    .appr input { width: 100%; font-family: var(--mono); }
    .btns { display: flex; gap: 6px; flex-wrap: wrap; } button.danger { background: var(--danger); border-color: var(--danger); color: #fff; }
    .working { display: flex; align-items: center; gap: 8px; margin-left: 29px; color: var(--muted); font-size: calc(12px * var(--ui-scale, 1)); }
    .typing { display: inline-flex; gap: 4px; } .typing i { width: 6px; height: 6px; border-radius: 50%; background: var(--muted); animation: blink 1.2s infinite ease-in-out; }
    .typing i:nth-child(2) { animation-delay: .15s; } .typing i:nth-child(3) { animation-delay: .3s; }
    @keyframes blink { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }
    .comp { border-top: 1px solid var(--border); padding: 10px 12px 12px; background: var(--chrome); }
    .box { border: 1px solid var(--line); border-radius: 12px; background: var(--input-bg, var(--bg)); transition: border-color .15s, box-shadow .15s; }
    .box:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent); }
    .box .ctx { padding: 8px 10px 0; margin: 0; }
    /* as VS Code's chat: a tip on top of the box, the model in it, mode and permissions under it as quiet chips */
    .tipbar { padding: 6px 12px; font-size: calc(11.5px * var(--ui-scale, 1)); color: var(--muted); border-bottom: 1px solid var(--line); border-radius: 12px 12px 0 0;
      background: color-mix(in srgb, var(--text) 4%, transparent); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; b { color: var(--text); font-weight: 600; } }
    .pick.mdl { gap: 5px; app-icon { color: var(--muted); } }
    .under .chip { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 6px; border: 0; border-radius: 5px; background: none; color: var(--muted); font-size: calc(12px * var(--ui-scale, 1)); white-space: nowrap; min-width: 0; cursor: pointer;
      span { overflow: hidden; text-overflow: ellipsis; } &:hover, &.on { color: var(--text); background: color-mix(in srgb, var(--text) 9%, transparent); } }
    .under .chip.perm.auto { color: var(--orange); }
    .menu .mh2 { display: flex; align-items: center; gap: 6px; width: 100%; padding: 6px 8px 4px; height: auto; border: 0; background: none; font-size: calc(12px * var(--ui-scale, 1)); color: var(--muted); font-weight: 600;
      > span { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; font-weight: 400; } app-icon.shut { transform: rotate(-90deg); } }
    .menu .mh2.sub { border-top: 1px solid var(--line); margin-top: 3px; padding-top: 8px; border-radius: 0; cursor: pointer; &:hover { color: var(--text); background: none; } }
    .menu.modes button:not(.mh2), .menu.perms button:not(.foot) { align-items: flex-start; gap: 9px; > app-icon { margin-top: 2px; color: var(--muted); } }
    .menu button.cur { background: color-mix(in srgb, var(--accent) 16%, transparent); > app-icon { color: var(--accent); } }
    .under { position: relative; .modew, .permw { position: static; } .menu.modes, .menu.perms { left: 0; right: auto; width: min(330px, 100%); max-height: min(560px, calc(100vh - 160px)); } }
    .menu .nl { display: flex; align-items: center; gap: 8px; }
    .menu .prow b { color: var(--text) !important; } .menu .prow.auto b { color: var(--orange) !important; }
    .menu .rec { flex: none; padding: 1px 8px; border: 1px solid var(--line); border-radius: 999px; font-size: calc(10.5px * var(--ui-scale, 1)); color: var(--muted); }
    .menu.perms .foot { border-top: 1px solid var(--line); border-radius: 0 0 6px 6px; margin-top: 4px; color: var(--muted); }
    .addw { position: relative; display: inline-flex; }
    .menu { position: absolute; left: 0; bottom: calc(100% + 6px); width: 240px; max-height: 300px; overflow: auto; background: var(--panel); border: 1px solid var(--border); border-radius: 10px; box-shadow: var(--shadow); padding: 5px; z-index: 5; display: flex; flex-direction: column; }
    .menu button { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 0; background: none; height: auto; border-radius: 6px; font-size: calc(12.5px * var(--ui-scale, 1)); text-align: left; }
    .menu button:hover, .menu button:focus-visible { background: color-mix(in srgb, var(--accent) 16%, transparent); } .menu small { margin-left: auto; color: var(--muted); }
    .att { position: relative; display: inline-block; } .att img { height: 54px; border-radius: 6px; border: 1px solid var(--line); display: block; }
    .att .rm { position: absolute; top: -6px; right: -6px; width: 18px; height: 18px; padding: 0; border-radius: 50%; background: var(--surface-2); border: 1px solid var(--line); display: inline-flex; align-items: center; justify-content: center; }
    textarea { display: block; width: 100%; min-height: 72px; max-height: 260px; resize: none; border: 0; outline: 0; background: transparent; padding: 8px 12px; line-height: 1.5; font: inherit; color: var(--text); box-shadow: none !important; }
    .bar { display: flex; align-items: center; gap: 4px; padding: 2px 8px 7px 6px; }
    .msg.u { align-items: flex-end; gap: 3px; } .msg.a { gap: 6px; }
    .mft { display: flex; align-items: center; gap: 6px; min-height: 22px; .when { font-size: calc(11px * var(--ui-scale, 1)); } }
    .msg.u .mft { opacity: 0; transition: opacity .12s; } .msg.u:hover .mft { opacity: 1; }
    .msg.a .mft .mc { opacity: .75; } .msg.a .mft .mc:hover { opacity: 1; }
    details.work { min-width: 0; > summary { list-style: none; display: flex; align-items: center; gap: 6px; cursor: pointer; color: var(--muted); font-size: calc(12px * var(--ui-scale, 1)); padding: 2px 0; width: fit-content; max-width: 100%;
        app-icon { flex: none; transition: transform .12s; } .wl { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } }
      > summary::-webkit-details-marker { display: none; } > summary:hover { color: var(--text); } > summary app-icon { transform: rotate(-90deg); } &[open] > summary app-icon { transform: none; }
      > .step { margin-left: 17px; } }
    .pold { display: flex; align-items: center; gap: 6px; font-size: calc(11.5px * var(--ui-scale, 1)); color: var(--muted); }
    .pick { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 7px; border: 1px solid transparent; border-radius: 6px; background: none; color: var(--muted); font-size: calc(12px * var(--ui-scale, 1)); white-space: nowrap; min-width: 0; cursor: pointer;
      .ell { overflow: hidden; text-overflow: ellipsis; } &:hover, &.on { color: var(--text); background: color-mix(in srgb, var(--text) 8%, transparent); } }
    .modew { position: relative; display: inline-flex; flex: none; } .modew .pick { color: var(--text); font-weight: 600; }
    .menu.modes { width: 290px; gap: 2px; button { align-items: flex-start; padding: 7px 8px; } .pt { display: flex; flex-direction: column; gap: 1px; flex: 1; } b { font-weight: 600; } small { margin: 0; color: var(--muted); line-height: 1.35; white-space: normal; } .ck { color: var(--accent); width: 14px; flex: none; } }
    .under { display: flex; align-items: center; gap: 8px; padding: 5px 2px 0; min-height: 26px; font-size: calc(11.5px * var(--ui-scale, 1)); .hint { display: inline-flex; align-items: center; gap: 5px; } .pick { height: 22px; padding: 0 6px; font-size: calc(11.5px * var(--ui-scale, 1)); } }
    .plan { margin: 0 12px; border: 1px solid var(--line); border-bottom: 0; border-radius: 10px 10px 0 0; background: var(--panel); padding: 6px 10px 8px; font-size: calc(12px * var(--ui-scale, 1));
      .ph { app-icon { transition: transform .12s; } app-icon.shut { transform: rotate(-90deg); } display: flex; align-items: center; gap: 7px; width: 100%; height: auto; padding: 2px 0; border: 0; background: none; cursor: pointer; color: var(--text); b { font-weight: 600; } }
      .pbar { flex: 1; height: 4px; border-radius: 2px; background: var(--line); overflow: hidden; margin-left: 4px; i { display: block; height: 100%; background: var(--success, #1fa45a); transition: width .3s; } }
      ol { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 3px; max-height: 180px; overflow: auto; }
      li { display: flex; align-items: flex-start; gap: 8px; line-height: 1.4; color: var(--text); } li.dn { color: var(--muted); span:last-child { text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--muted) 60%, transparent); } } li.on { font-weight: 600; }
      .pk { width: 14px; height: 14px; margin-top: 2px; flex: none; border-radius: 50%; border: 1.5px solid var(--muted); display: inline-flex; align-items: center; justify-content: center; }
      li.dn .pk { border-color: var(--success, #1fa45a); background: var(--success, #1fa45a); color: #fff; } li.on .pk { border-color: var(--accent); .spin { width: 8px; height: 8px; } }
      .pa { display: flex; align-items: center; gap: 10px; margin-top: 8px; button { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; flex: none; } .hint { min-width: 0; line-height: 1.35; } } }
    .plan + .comp { border-top-color: var(--line); }
    .sel { width: auto; height: 26px; padding: 0 6px; font-size: calc(12px * var(--ui-scale, 1)); border-radius: 6px; }
    :host { --orange: #f5862e; --tone-ask: var(--warn); } :host-context(:root.light) { --orange: #d2600a; --tone-ask: #a87808; }
    .permw { position: relative; display: inline-flex; min-width: 0; .menu.perms { bottom: calc(100% + 6px); } }
    button.pick.perm { gap: 6px; max-width: 240px; border: 1px solid var(--line); color: var(--text);
      span { flex: 1; min-width: 0; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } }
    .pd { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--muted); }
    .auto { --tone: var(--orange); } .ask { --tone: var(--tone-ask); } .ro { --tone: var(--text); }
    button.pick.perm.auto, button.pick.perm.ask { color: var(--tone); border-color: color-mix(in srgb, var(--tone) 45%, var(--line)); }
    button.pick.perm.auto { background: color-mix(in srgb, var(--orange) 10%, var(--input-bg, var(--bg))); }
    .auto .pd, .ask .pd { background: var(--tone); } .ro .pd { background: transparent; border: 1.5px solid var(--text); }
    .menu.perms { width: 300px; gap: 2px; max-height: none; }
    .menu .prow { align-items: flex-start; padding: 7px 8px; .pd { margin-top: 5px; } .pt { display: flex; flex-direction: column; gap: 1px; flex: 1; } b { font-weight: 600; color: var(--tone); } small { margin: 0; color: var(--muted); line-height: 1.35; } .ck { color: var(--accent); } }
    .ck { width: 14px; flex: none; display: inline-flex; }
    .modw { position: relative; display: inline-flex; min-width: 0; flex: 0 1 auto; }
    .menu.models .grp { padding: 8px 8px 3px; font-size: calc(10.5px * var(--ui-scale, 1)); font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--faint); }
    .effs { display: flex; flex-wrap: wrap; gap: 4px; padding: 2px 6px 6px; }
    .menu .eff { padding: 3px 9px; border: 1px solid var(--line); border-radius: 999px; font-size: calc(11.5px * var(--ui-scale, 1)); height: auto; }
    .menu .eff.on { border-color: var(--accent); color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); }
    .menu.models { bottom: calc(100% + 6px); top: auto; left: -40px; width: 290px; max-height: min(520px, calc(100vh - 140px)); z-index: 8; .mh { display: flex; justify-content: space-between; small { margin: 0; font-weight: 400; } } .mono { font-family: var(--mono); font-size: calc(12px * var(--ui-scale, 1)); } .foot { border-top: 1px solid var(--line); border-radius: 0 0 6px 6px; margin-top: 4px; color: var(--muted); } }
    .prodb { margin-left: 6px; padding: 0 5px; border-radius: 4px; background: var(--danger); color: #fff; font-size: 10px; font-weight: 700; letter-spacing: .03em; vertical-align: 1px; }
    .devs { padding: 2px 0 6px 17px; display: flex; flex-wrap: wrap; gap: 6px; }
    .dv { display: inline-flex; align-items: center; gap: 6px; padding: 2px 9px; border-radius: 999px; border: 1px solid var(--line); background: var(--surface); font-size: calc(11.5px * var(--ui-scale, 1)); font-weight: 500;
      i { width: 7px; height: 7px; border-radius: 50%; background: var(--ok); } small { color: var(--muted); font-weight: 400; } }
    .dv.err i { background: var(--warn); } .dv.ask i { background: var(--warn); } .dv.running i { background: var(--accent); animation: blink 1.2s infinite; }
    .step.failed .si { color: var(--warn); }
    .send { width: 28px; height: 28px; padding: 0; border-radius: 7px; background: var(--primary); border-color: var(--primary); color: #fff; display: inline-flex; align-items: center; justify-content: center; }
    .send:disabled { opacity: 1; background: none; border-color: transparent; color: var(--faint); } .send.stop { background: var(--danger); border-color: var(--danger); } .sq { width: 10px; height: 10px; border-radius: 2px; background: #fff; }
    .warn { display: flex; gap: 6px; align-items: center; font-size: calc(11.5px * var(--ui-scale, 1)); color: var(--warn); padding: 7px 2px 0; select { width: auto; height: auto; padding: 0 4px; font-size: inherit; } }
    .empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; text-align: center; }
    .big { width: 52px; height: 52px; border-radius: 14px; display: inline-flex; align-items: center; justify-content: center; color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); }
    .empty h3 { margin: 4px 0 0; font-size: calc(16px * var(--ui-scale, 1)); } .empty p { margin: 0; color: var(--muted); line-height: 1.5; max-width: 340px; }
    .sugg { display: flex; flex-direction: column; gap: 6px; width: 100%; max-width: 340px; margin-top: 8px; }
    .sugg button { text-align: left; padding: 8px 12px; height: auto; border: 1px solid var(--line); border-radius: 9px; background: var(--surface); }
    .sugg button:hover { border-color: var(--accent); }
    .hist { gap: 2px; }
    .sub { display: flex; align-items: center; gap: 8px; padding: 6px 10px 6px 12px; border-bottom: 1px solid var(--line); background: var(--panel); min-height: 34px; }
    .ctitle { display: inline-flex; align-items: center; gap: 6px; border: 0; background: none; padding: 2px 4px; height: auto; color: var(--muted); min-width: 0; flex: 1; justify-content: flex-start;
      span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } &:hover { color: var(--text); } }
    .usage { font-size: calc(11px * var(--ui-scale, 1)); color: var(--muted); white-space: nowrap; padding: 1px 7px; border: 1px solid var(--line); border-radius: 999px; }
    .newc { display: inline-flex; align-items: center; gap: 4px; padding: 2px 9px; height: 24px; font-size: calc(12px * var(--ui-scale, 1)); white-space: nowrap; border-radius: 6px; }
    .newc.wide { justify-content: center; margin-bottom: 8px; height: 30px; }
    .tok { font-variant-numeric: tabular-nums; }
    .toolw { position: relative; display: inline-flex; }
    .ib.tl { width: auto; padding: 0 6px; gap: 3px; } .cnt { font-size: 10.5px; font-weight: 600; }
    .menu.tools { width: 280px; left: auto; right: -80px; gap: 2px; }
    .mh { font-weight: 600; padding: 6px 8px 4px; font-size: calc(12px * var(--ui-scale, 1)); } .mf { padding: 6px 8px 4px; font-size: calc(11px * var(--ui-scale, 1)); color: var(--muted); border-top: 1px solid var(--line); margin-top: 4px; }
    .trow { display: flex; gap: 8px; align-items: flex-start; padding: 6px 8px; border-radius: 6px; cursor: pointer; input { margin-top: 2px; } span { display: flex; flex-direction: column; } b { font-weight: 500; } small { color: var(--muted); }
      &:hover { background: var(--hover); } } .hrow { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-radius: 8px; cursor: pointer; }
    .hrow:hover { background: var(--hover); } .hrow.on { background: color-mix(in srgb, var(--accent) 12%, transparent); }
    .ht { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .pad { padding: 10px; }
    @media (prefers-reduced-motion: reduce) { .conv { scroll-behavior: auto; } .typing i, .spin { animation: none; } }
  `],
})
export class AIPanel implements OnInit {
  protected ai = inject(AIChat);
  protected ui = inject(Ui);
  private backend = inject(Backend);
  private tabs = inject(Tabs);
  private host = inject(ElementRef<HTMLElement>);
  protected readonly tr = tr;
  readonly conv = viewChild<ElementRef<HTMLElement>>('conv');
  readonly ta = viewChild<ElementRef<HTMLTextAreaElement>>('ta');
  readonly file = viewChild.required<ElementRef<HTMLInputElement>>('file');
  readonly st = signal<AIStatus | null>(null);
  readonly menu = signal(false);
  readonly tmenu = signal(false);
  readonly pmenu = signal(false);
  readonly mmenu = signal(false);
  readonly omenu = signal(false);
  /** The mode menu's Permissions section is open. */
  readonly pexp = signal(false);
  protected readonly tip = TIPS[Math.floor(Math.random() * TIPS.length)];
  permIcon(k: string) { return PERM_ICON[k] ?? 'shield'; }
  readonly planOpen = signal(true);
  protected readonly modes = MODES;
  modeOf(k: AiMode) { return MODES.find(m => m.k === k) ?? MODES[0]; }
  done(p: PlanItem[]) { return p.filter(i => i.s === 'x').length; }
  /** The answer whose steps are still going (its work line stays open). */
  worked(m: ChatMsg) { return (m.steps ?? []).some(s => s.state !== 'ask'); }
  busyMsg(m: ChatMsg) { return (m.steps ?? []).some(s => s.state === 'running' || s.state === 'ask'); }
  /** One line for what the agent did, like VS Code's "Ran 3 commands": open it for the steps. */
  skillsUsed(m: ChatMsg) { return (m.steps ?? []).filter(s => s.kind === 'skill'); }
  workLine(m: ChatMsg) {
    const ss = m.steps ?? [], cur = ss.find(s => s.state === 'running');
    if (cur) return cur.kind === 'run' ? tr('Running {0} on {1}…', cur.command, cur.tab) : cur.kind === 'open' ? tr('Connecting to {0}…', cur.tab) : tr('Working…');
    const runs = ss.filter(s => s.kind === 'run').length, opens = ss.filter(s => s.kind === 'open').length, labs = ss.filter(s => s.kind === 'lab').length, finds = ss.filter(s => s.kind === 'find').length;
    const helps = ss.filter(s => s.kind === 'help').length, stats = ss.filter(s => s.kind === 'status').length;
    const bad = ss.filter(s => s.failed || s.state === 'error' || s.state === 'refused' || s.state === 'skipped').length;
    const tabs = [...new Set(ss.filter(s => s.kind === 'run' || s.kind === 'open').map(s => s.tab))];
    const parts = [runs ? (runs === 1 ? tr('Ran 1 command') : tr('Ran {0} commands', runs)) : '', opens ? (opens === 1 ? tr('connected to 1 session') : tr('connected to {0} sessions', opens)) : '',
      labs ? (labs === 1 ? tr('1 lab step') : tr('{0} lab steps', labs)) : '', finds ? tr('searched the sessions') : '',
      helps ? tr('looked up the Termwright guides') : '', stats ? tr('read Termwright’s state') : ''].filter(Boolean);
    const on = tabs.length ? ' ' + tr('on {0}', tabs.length > 3 ? tabs.slice(0, 3).join(', ') + ' +' + (tabs.length - 3) : tabs.join(', ')) : '';
    return parts.join(', ').replace(/^./, c => c.toUpperCase()) + on + (bad ? ' · ' + tr('{0} not done', bad) : '');
  }
  readonly models = signal<string[] | null>(null);
  readonly modelErr = signal('');
  protected readonly perms = AGENT_PERMS;
  readonly permTone = computed(() => AGENT_PERMS.find(p => p.k === this.ai.perm())?.tone ?? 'ask');
  readonly permName = computed(() => AGENT_PERMS.find(p => p.k === this.ai.perm())?.name ?? 'Changes ask first');
  readonly provider = computed(() => PROVIDER[this.st()?.provider ?? ''] ?? '');
  /** The model that answered last in this chat - what "Default" is. */
  readonly lastModel = computed(() => [...(this.ai.current()?.msgs ?? [])].reverse().find(m => m.role === 'assistant' && m.model && m.model !== 'Claude Code')?.model ?? '');
  protected readonly agentTools = AGENT_TOOLS;
  readonly toolCount = computed(() => AGENT_TOOLS.filter(t => this.ai.tools()[t.k]).length);
  readonly fx = signal(Math.max(20, innerWidth - 500));
  readonly fy = signal(90);
  text = '';
  edits: Record<string, string> = {};
  readonly suggestions = ['Explain the last output', 'Find problems in this session', 'Summarise what happened in this session', 'Give me the command to show the LLDP neighbours'];

  readonly msgs = computed(() => (this.ai.current()?.msgs ?? []).filter(m => !m.hidden));
  readonly tab = computed(() => { const t = this.tabs.active(); return t && t.kind === 'terminal' ? t : null; });
  readonly otherTabs = computed(() => this.tabs.tabs().filter(t => t.kind === 'terminal' && t.id !== this.tab()?.id));
  readonly service = computed(() => { const s = this.st(); if (!s?.provider) return tr('Off'); const m = s.model || this.lastModel(); const e = EFFORTS.find(x => x.k && x.k === this.ui.settings()?.ai?.effort);
    return (m ? nice(m) : PROVIDER[s.provider] ?? s.provider) + (e && s.provider === 'claudecode' ? ' · ' + tr(e.name) : ''); });
  protected readonly nice = nice;
  readonly waiting = computed(() => (this.ai.current()?.msgs ?? []).some(m => (m.steps ?? []).some(s => s.state === 'ask')));
  private renders = new WeakMap<ChatMsg, { text: string; b: Block[] }>();

  constructor() {
    // follow the conversation to its end
    effect(() => { this.ai.current(); this.ai.busy(); queueMicrotask(() => { const c = this.conv()?.nativeElement; if (c) c.scrollTop = c.scrollHeight; }); });
    effect(() => { this.ui.settings()?.ai; void this.backend.aiState().then(s => this.st.set(s)).catch(() => this.st.set({ provider: '', model: '', hasKey: false, ready: false })); });
  }
  ngOnInit() { setTimeout(() => this.ta()?.nativeElement.focus(), 50); }

  render(m: ChatMsg) { const c = this.renders.get(m); if (c && c.text === m.text) return c.b; const b = blocks(m.text); this.renders.set(m, { text: m.text, b }); return b; }
  time(iso: string) { const d = new Date(iso); return isNaN(+d) ? '' : d.toTimeString().slice(0, 5); }
  ago(iso: string) {
    const s = (Date.now() - +new Date(iso)) / 1000;
    if (s < 60) return tr('just now'); if (s < 3600) return tr('{0} min ago', Math.floor(s / 60)); if (s < 86400) return tr('{0} h ago', Math.floor(s / 3600));
    return tr('{0} days ago', Math.floor(s / 86400));
  }
  k(n: number) { return n >= 1000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1) + 'k' : String(n); }

  /** Per device: commands that ran, those the device refused, and what it is doing now. */
  devices(m: ChatMsg) {
    const by = new Map<string, { tab: string; ok: number; err: number; runs: number; state: string }>();
    for (const s of m.steps ?? []) {
      if (s.kind !== 'run' && s.kind !== 'open') continue;
      const d = by.get(s.tab) ?? { tab: s.tab, ok: 0, err: 0, runs: 0, state: 'done' };
      if (s.kind === 'run') d.runs++;
      if (s.kind === 'run' && s.state === 'done') { if (s.failed) d.err++; else d.ok++; }
      if (s.state === 'error') d.err++;
      if (s.state === 'ask' || s.state === 'running') d.state = s.state;
      else if (d.state === 'done' && d.err) d.state = 'err';
      by.set(s.tab, d);
    }
    return [...by.values()];
  }
  openModels() {
    this.mmenu.set(!this.mmenu());
    if (!this.mmenu()) return;
    this.models.set(null); this.modelErr.set('');
    const a = this.ui.settings()?.ai;
    if (!a?.provider) { this.models.set([]); return; }
    this.backend.aiModels(a).then(l => this.models.set(l ?? [])).catch(e => { this.models.set([]); this.modelErr.set(String(e?.message ?? e)); });
  }
  readonly isCC = computed(() => this.st()?.provider === 'claudecode');
  protected readonly efforts = EFFORTS;
  readonly choices = computed(() => modelChoices(this.st()?.provider ?? '', this.models() ?? []));
  setEffort(e: string) {
    const s = this.ui.settings(); if (!s) return;
    void this.ui.saveSettings({ ...s, ai: { ...(s.ai ?? {}), effort: e } });
  }
  setModel(m: string) {
    this.mmenu.set(false);
    const s = this.ui.settings(); if (!s) return;
    void this.ui.saveSettings({ ...s, ai: { ...(s.ai ?? {}), model: m } });
  }
  /** The microphone: the system's dictation types into the message box. */
  async dictate() {
    this.ta()?.nativeElement.focus();
    try { const hint = await this.backend.startDictation(); if (hint) this.ui.toast(tr(hint), 'info', 8000); }
    catch { this.ui.toast(tr('Use your system’s dictation in the message box: on a Mac press Fn twice, on Windows press Windows+H.'), 'info', 8000); }
  }
  async skillMenu(ev: MouseEvent) {
    ev.stopPropagation();
    const l = (await this.backend.aiSkills().catch(() => [])).filter(k => k.on);
    this.ui.showMenu(ev, [
      ...l.map(k => ({ label: k.name, hint: k.description.slice(0, 60), icon: '', action: () => { this.text = `Use the skill ${k.name}: ${this.text}`.trimEnd() + ' '; this.grow(); } })),
      ...(l.length ? [{ separator: true }] : [{ label: tr('No skills yet'), disabled: true }]),
      { label: tr('Instructions & Skills…'), icon: 'settings', action: () => this.ui.openOptions('skills') },
    ]);
  }
  canSend() { return !!(this.text.trim() || this.ai.ctxs().length || this.ai.images().length); }

  go() { if (!this.canSend() || this.ai.busy()) return; const t = this.text; this.text = ''; this.grow(); this.menu.set(false); void this.ai.send(t); }
  key(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.go(); }
    else if (e.key === 'Escape') { if (this.menu()) { this.menu.set(false); e.stopPropagation(); } else if (this.ai.busy()) { this.ai.stop(); e.stopPropagation(); } }
  }
  /** "@" opens the context menu (another tab). */
  at(v: string) { if (v.endsWith('@')) { this.text = v.slice(0, -1); this.menu.set(true); } }
  grow() { const t = this.ta()?.nativeElement; if (!t) return; t.style.height = 'auto'; t.style.height = Math.min(260, Math.max(72, t.scrollHeight)) + 'px'; }

  pick(k: string, id?: string) {
    this.menu.set(false);
    if (k === 'sel') this.ai.addSelection(); else if (k === 'clip') void this.ai.addClipboard(); else if (k === 'term') this.ai.addTerminal();
    else if (k === 'tab') this.ai.addTerminal(id); else if (k === 'file') this.file().nativeElement.click();
    this.ta()?.nativeElement.focus();
  }

  pasteIn(e: ClipboardEvent) {
    const d = e.clipboardData;
    let fs = [...(d?.files ?? [])].filter(f => f.type.startsWith('image/'));
    if (!fs.length) fs = [...(d?.items ?? [])].filter(i => i.kind === 'file' && i.type.startsWith('image/')).map(i => i.getAsFile()).filter((f): f is File => !!f);
    if (fs.length) { e.preventDefault(); this.files(fs); }
  }
  /** A picture from the system clipboard, through the app's Paste (⌘V / Ctrl+V in its Edit menu). */
  pastePicture(p: { data: string; type: string }) {
    const n = (this.ai.images().length || 0) + 1;
    this.ai.addImage({ name: n > 1 ? `picture-${n}.png` : 'picture.png', mediaType: p.type, data: p.data, url: `data:${p.type};base64,${p.data}` } as Img);
  }
  drop(e: DragEvent) { e.preventDefault(); if (e.dataTransfer?.files?.length) this.files(e.dataTransfer.files); }
  files(list: FileList | File[]) {
    for (const f of [...list]) {
      if (f.type.startsWith('image/')) {
        if (f.size > 5 * 1024 * 1024) { this.ui.toast(tr('{0} is larger than 5 MB', f.name), 'error'); continue; }
        const r = new FileReader();
        r.onload = () => { const url = String(r.result); this.ai.addImage({ name: f.name || 'picture.png', mediaType: f.type, data: url.slice(url.indexOf(',') + 1), url } as Img); };
        r.readAsDataURL(f);
      } else if (f.size <= 1024 * 1024) {
        const r = new FileReader(); r.onload = () => this.ai.addFile(f.name, String(r.result)); r.readAsText(f);
      } else this.ui.toast(tr('{0} is larger than 1 MB', f.name), 'error');
    }
  }

  seed(id: number, i: number, s: Step) { const k = i + '-' + id; if (this.edits[k] === undefined) this.edits[k] = s.command; }
  async setPerm(v: AgentPerm) {
    this.pmenu.set(false);
    if (v === 'auto' && this.ai.perm() !== 'auto' && !(await this.ui.confirm(tr('Fully autonomous agent'),
      tr('The AI will run commands and change the configuration of the devices it connects to without asking you, using their saved logins. Only production sessions still ask, before every command. You can press Stop at any time.'), tr('Allow'), true))) return;
    const s = this.ui.settings(); if (s) void this.ui.saveSettings({ ...s, ai: { ...(s.ai ?? {}), agentPerm: v } });
  }

  paste(lines: string[]) {
    const t = this.tab(); if (!t) return;
    void this.tabs.paste(t.id, lines.filter(l => l.trim()).join('\n'));
    this.tabs.focus(t.id);
    this.ui.toast(tr('Pasted - check it, then press Enter in the terminal'), 'info');
  }
  isSignIn(e: string) { return /^Claude Code is not signed in/.test(e); }
  async copySignIn() { try { await this.copy(await this.backend.claudeCodeSignIn()); } catch (e) { this.ui.error(e); } }
  /** Signs Claude Code in where the person already is: a Local Shell tab of Termwright, with the command typed. */
  async runSignIn() {
    try {
      const cmd = await this.backend.claudeCodeSignIn();
      const before = new Set(this.tabs.tabs().map(t => t.id));
      await this.tabs.openLocalShell();
      for (let i = 0; i < 40; i++) {
        const t = this.tabs.tabs().find(x => !before.has(x.id) && x.kind === 'terminal');
        if (t?.state === 'connected') { await new Promise(r => setTimeout(r, 400)); await this.backend.sendInput(t.id, cmd + '\r'); return; }
        await new Promise(r => setTimeout(r, 250));
      }
      this.ui.toast(tr('The Local Shell did not start: run {0} in a terminal', cmd), 'error');
    } catch (e) { this.ui.error(e); }
  }
  async copy(text: string) { await this.backend.clipboardSet(text); this.ui.toast(tr('Copied'), 'success'); }
  async saveCmd(lines: string[]) {
    const s = this.ui.settings(); if (!s) return;
    const dt = this.tab()?.session?.deviceType ?? '';
    const add = lines.filter(l => l.trim()).map(c => ({ name: c.length > 48 ? c.slice(0, 47) + '…' : c, folder: dt ? dt + ' / AI' : 'AI', text: c, description: tr('Suggested by the AI assistant'), deviceTypes: dt ? [dt] : [] }));
    try { await this.ui.saveSettings({ ...s, snippets: [...(s.snippets ?? []), ...add] }); this.ui.toast(tr('Saved to the Command Library'), 'success'); }
    catch (e) { this.ui.error(e); }
  }

  // ---- size and place ----
  resize(e: MouseEvent) {
    e.preventDefault();
    const el = this.host.nativeElement as HTMLElement, r = el.getBoundingClientRect(), d = this.ai.dock();
    const mv = (ev: MouseEvent) => this.ai.setWidth(d === 'left' ? ev.clientX - r.left : d === 'float' ? ev.clientX - r.left : r.right - ev.clientX);
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); document.body.style.cursor = ''; };
    document.body.style.cursor = 'col-resize';
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  }
  move(e: MouseEvent) {
    if (this.ai.dock() !== 'float' || (e.target as HTMLElement).closest('button, select')) return;
    e.preventDefault();
    const sx = e.clientX - this.fx(), sy = e.clientY - this.fy();
    const mv = (ev: MouseEvent) => { this.fx.set(Math.max(0, Math.min(innerWidth - 200, ev.clientX - sx))); this.fy.set(Math.max(0, Math.min(innerHeight - 80, ev.clientY - sy))); };
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  }
  @HostListener('document:keydown.escape') esc() { this.menu.set(false); this.tmenu.set(false); this.pmenu.set(false); this.mmenu.set(false); this.omenu.set(false); }
  @HostListener('document:click', ['$event']) out(e: MouseEvent) {
    const t = e.target as HTMLElement;
    if (this.menu() && !t.closest('.addw')) this.menu.set(false);
    if (this.tmenu() && !t.closest('.toolw')) this.tmenu.set(false);
    if (this.pmenu() && !t.closest('.permw')) this.pmenu.set(false);
    if (this.mmenu() && !t.closest('.modw')) this.mmenu.set(false);
    if (this.omenu() && !t.closest('.modew')) this.omenu.set(false);
  }
}
