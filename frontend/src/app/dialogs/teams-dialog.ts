import { tr } from '../core/i18n';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Backend, errText } from '../core/backend';
import { Ui } from '../core/ui.service';
import { Icon } from '../components/icon';
import { Autofocus } from '../core/autofocus';
import { SessionNode, TeamDetails, TeamInfo, TeamMember, TeamSetUpResult, TeamSetUpStep, TeamView } from '../core/models';

const ROLE: Record<string, string> = { owner: 'Owner', 'co-owner': 'Co-owner', member: 'Member' };

/**
 * Teams: the team servers this Termwright joined, to see who uses which
 * device. Off until a team is joined or set up. Owners and co-owners see the
 * invite and manage the members; anyone can set up a team server for a lab on
 * a Linux host with Docker.
 */
@Component({
  selector: 'app-teams-dialog',
  imports: [FormsModule, Icon, Autofocus],
  template: `
  <div class="modal-backdrop" (click)="close()">
    <div class="modal teams" (click)="$event.stopPropagation()">
      <div class="modal-head"><span class="mh-ic"><app-icon name="sessions" [size]="17" /></span>
        <span class="mh-t">{{ view() === 'setup' ? 'Set Up a Team Server' : view() === 'join' ? 'Join a Team' : view() === 'update' ? 'Update the Team Server' : view() === 'members' ? 'Members of ' + (det()?.name || '…') : 'Teams' }}
          <span class="mh-s">{{ view() === 'setup' ? 'A small Docker container on a Linux host of your lab - your team connects to it'
            : view() === 'join' ? 'Paste the invite the team\\'s owner sent you'
            : view() === 'members' ? 'Who is in the team, their roles and the invite'
            : view() === 'update' ? (upd()?.name + ' runs ' + (upd()?.version || '?') + ' - ' + (channel === 'nightly' ? 'install the nightly build' : channel === 'release' ? 'install the latest release' : 'this Termwright brings it to ' + upd()?.update))
            : 'Who uses which device - shared with your team servers only' }}</span></span></div>

      @switch (view()) {
      @case ('list') {
      <div class="modal-body">
        @if (loading() && !teams().length) { <p class="muted">Asking the team servers…</p> }
        @if (!loading() && !teams().length) {
          <div class="empty">
            <b>Teams are off.</b> Termwright works on its own as always. With a team, everyone sees which devices the others have open or reserved.
            <br />Join your team with an invite from its owner, or set up a team server for your lab.
          </div>
        }
        @for (t of teams(); track t.id) {
          <div class="team" [class.sel]="t.id === sel()" (click)="pick(t.id)">
            <span class="dot" [class.off]="!t.reachable"></span>
            <div class="tm">
              <div class="th"><b>{{ t.name }}</b><span class="pill" [class.own]="t.role !== 'member'">{{ role(t.role) }}</span><span class="sp"></span>
                @if (t.role !== 'member' && t.reachable) {
                  <button type="button" class="ic" (click)="$event.stopPropagation(); openAdmin(t)" title="Inventory, approvals, scans and members - opens in your browser, signed in"><app-icon name="globe" [size]="14" />Admin Page</button>
                }
                @if (t.reachable) { <button type="button" class="ic" (click)="$event.stopPropagation(); toMembers(t)" title="Who is in the team, their roles and the invite"><app-icon name="sessions" [size]="14" />Members…</button> }
                <button type="button" class="quiet" (click)="$event.stopPropagation(); leave(t)">{{ t.role === 'owner' ? 'Leave…' : 'Leave' }}</button></div>
              <div class="mono muted">{{ t.address }}@if (t.reachable) { · {{ t.members }} member{{ t.members === 1 ? '' : 's' }} · {{ t.online }} online · server {{ t.version || '?' }} }</div>
              @if (t.error) { <div class="err">{{ t.error }}</div> }
              @if (t.signIn) { <div class="upd"><app-icon name="key" [size]="13" /><span>Your team uses single sign-on.</span><a (click)="$event.stopPropagation(); signInAgain(t)">{{ ssoBusy() ? 'Waiting for the browser…' : 'Sign In Again…' }}</a></div> }
              @if (t.reachable && t.update) {
                <div class="upd"><app-icon name="download" [size]="13" />
                  @if (t.role !== 'member') { <span>Version <b>{{ t.update }}</b> is available for the team server (it runs {{ t.version || 'an older one' }}).</span>
                    <a (click)="$event.stopPropagation(); toUpdate(t)">Update Server…</a> }
                  @else { <span>The team server runs {{ t.version || 'an older version' }}, older than this Termwright. Its owner can update it from Termwright.</span> }
                </div>
              }
              @if (t.reachable && !t.update && t.role !== 'member') {
                <div class="upd re"><span>Server {{ t.version || '?' }}</span><a (click)="$event.stopPropagation(); toUpdate(t)" title="Install the newest nightly build or the latest release on the team server, also when it runs this version">Reinstall or Update…</a></div>
              }
              @if (t.reachable && t.newer) {
                <div class="upd new"><app-icon name="alert" [size]="13" /><span>The team server runs {{ t.version }}, newer than this Termwright - update Termwright (Help → Check for Updates).</span></div>
              }
            </div>
          </div>
        }
        @if (error()) { <p class="err">{{ error() }}</p> }
        <div class="me">You appear as
          <input name="dn" [(ngModel)]="displayName" (keydown.enter)="save()" [placeholder]="ident().name" />
          <span class="mono muted">{{ ident().user }}&#64;{{ ident().machine }}</span></div>
      </div>
      <div class="modal-foot">
        <button type="button" class="ic" (click)="toJoin()"><app-icon name="plus" [size]="14" />Join a Team…</button>
        <button type="button" class="ic" (click)="toSetup()"><app-icon name="server" [size]="14" />Set Up a Team Server…</button>
        <span class="spacer"></span>
        <button type="button" class="quiet" (click)="close()">Close</button>
        <button type="button" class="primary" (click)="save()" title="Saves the name your teams see">Save</button>
      </div>
      }

      @case ('members') {
      <div class="modal-body">
        @if (det(); as d) {
          @if (d.inviteLink) {
            <div class="lbl">Invite to {{ d.name }} <span class="muted">- send it to your team by chat or e-mail</span></div>
            <div class="inv"><span class="mono">{{ d.inviteLink }}</span>
              <button type="button" (click)="copy(d.inviteLink)">{{ copied() ? 'Copied' : 'Copy' }}</button>
              <button type="button" (click)="rotate(d)" title="A new invite - the old one stops working">New Invite</button></div>
          }
          <div class="lbl">Members</div>
          <div class="members">
            @for (m of d.members; track m.id) {
              <div class="mem">
                <span class="dot" [class.off]="!m.online" [title]="m.online ? 'online' : 'offline'"></span>
                <span class="mn">{{ m.name }}@if (m.id === d.me) { <span class="muted"> (you)</span> }</span>
                <span class="mono muted">{{ m.user }}&#64;{{ m.machine }}</span>
                <span class="pill" [class.own]="m.role !== 'member'">{{ role(m.role) }}</span>
                <span class="sp"></span>
                @if (d.role === 'owner' && m.id !== d.me) {
                  <a (click)="handOver(d, m)" title="Make them the owner of the team; you stay as co-owner">Make owner…</a>
                }
                @if (canManage(d, m)) {
                  <a (click)="setRole(d, m, m.role === 'member' ? 'co-owner' : 'member')">{{ m.role === 'member' ? 'Make co-owner' : 'Make member' }}</a>
                  <a class="danger" (click)="removeMember(d, m)">Remove</a>
                }
              </div>
            }
          </div>
          @if (!d.members.length) { <p class="muted">No member yet - send the invite.</p> }
        } @else { <p class="muted">Asking the team server…</p> }
        @if (error()) { <p class="err">{{ error() }}</p> }
      </div>
      <div class="modal-foot">
        <button type="button" (click)="back()">Back</button>
        <span class="spacer"></span>
        <button type="button" (click)="close()">Close</button>
      </div>
      }

      @case ('join') {
      <form class="modal-body" (ngSubmit)="join()" id="joinf">
        <div class="lbl">Invite</div>
        <textarea name="inv" class="mono" rows="3" [(ngModel)]="invite" (ngModelChange)="checkInvite()" appAutofocus spellcheck="false"
          placeholder="termwright-team://10.200.100.141:7443/?k=…&fp=…"></textarea>
        @if (info(); as i) {
          <div class="found"><app-icon name="check" [size]="14" /> <b>{{ i.name }}</b> · {{ i.members }} member{{ i.members === 1 ? '' : 's' }}, {{ i.online }} online · server {{ i.version }}</div>
          @if (i.sso) {
            <div class="sso"><button type="button" class="primary" (click)="joinSSO()" [disabled]="busy()"><app-icon name="key" [size]="14" /> {{ busy() ? 'Waiting for the sign-in in your browser…' : 'Join with ' + i.sso }}</button>
              @if (busy()) { <button type="button" (click)="cancelSSO()">Cancel</button> }
              <span class="muted small">{{ i.inviteToo ? 'or Join with the invite key below' : 'this team uses single sign-on' }}</span></div>
          }
        }
        <p class="hint">The invite holds the server's address, the team key and the fingerprint of its certificate: Termwright talks only to that server.
          Your name, user name and computer name are shown to the team - never passwords, keys or sessions.</p>
        @if (error()) { <p class="err">{{ error() }}</p> }
      </form>
      <div class="modal-foot">
        <button type="button" (click)="back()">Back</button>
        <span class="spacer"></span>
        <button type="button" (click)="close()">Close</button>
        @if (!info()?.sso || info()?.inviteToo) {
          <button type="submit" form="joinf" [class.primary]="!info()?.sso" [disabled]="busy() || !invite.trim()">{{ busy() ? 'Joining…' : 'Join' }}</button>
        }
      </div>
      }

      @case ('update') {
      <form class="modal-body" (ngSubmit)="update()" id="updf">
        <div class="lbl">Host <span class="muted">- the SSH session of the Linux host the team server runs on ({{ upd()?.address }})</span></div>
        <select name="uhost" [(ngModel)]="host" [disabled]="!!run()">
          <option value="" disabled>Pick an SSH session…</option>
          @for (p of sshSessions(); track p) { <option [value]="p">{{ p }}</option> }
        </select>
        @if (hostAddr() && !host && !run()) {
          <p class="hint warnh">No SSH session logs in to {{ hostAddr() }}. Pick the session of that host above, or create one (File → New Session…, address {{ hostAddr() }}, a user who may use Docker there) and come back.</p>
        }
        <div class="lbl">Version</div>
        <div class="seg">
          @if (upd()?.update) { <button type="button" [class.on]="channel === ''" (click)="channel = ''" [disabled]="!!run()">This Termwright's ({{ upd()?.update }})</button> }
          <button type="button" [class.on]="channel === 'nightly'" (click)="channel = 'nightly'" [disabled]="!!run()">Nightly build</button>
          <button type="button" [class.on]="channel === 'release'" (click)="channel = 'release'" [disabled]="!!run()">Latest release</button>
        </div>
        <span class="muted small"> {{ channel === 'nightly' ? 'the newest build of develop: fixes before they are released' : channel === 'release' ? 'the latest published release' : 'the team server of this Termwright' }}</span>
        <div class="lbl">Container image</div>
        <div class="seg">
          <button type="button" [class.on]="image === 'download'" (click)="image = 'download'" [disabled]="!!run()">Download (GitHub)</button>
          <button type="button" [class.on]="image === 'copy'" (click)="image = 'copy'" [disabled]="!!run()">Copy over SSH</button>
        </div>
        <span class="muted small"> {{ image === 'download' ? 'the host downloads it; falls back to copying when the host has no internet' : 'this computer downloads it and copies it to the host - for labs without internet' }}</span>
        @if (steps().length) {
          <div class="steps">
            @for (s of steps(); track s.step + s.text) {
              <div [class]="s.state"><span class="st">{{ s.state === 'ok' ? '✓' : s.state === 'fail' ? '✕' : s.state === 'info' ? 'i' : '●' }}</span>{{ s.text }}</div>
            }
          </div>
        }
        @if (done(); as r) {
          @if (r.error) { <p class="err">{{ r.error }}</p> }
          @else { <div class="found"><app-icon name="check" [size]="14" /> {{ upd()?.name }} is up to date. Members reconnect by themselves.</div> }
        }
        @if (!run() && !done()) {
          <p class="hint">Termwright logs in to the host, gets the team server ({{ channel === 'nightly' ? 'nightly build' : channel === 'release' ? 'latest release' : upd()?.update }}) there and starts the team's container again with the same name, port, network and data volume.
            The team, its members, inventory, usage history, certificate and invite stay. The team is offline for a few seconds; if the new version does not answer within 90 seconds, the old one is started again.
            Only the container whose certificate is this team's is touched; a server from Docker Compose is updated with Compose.</p>
        }
        @if (error()) { <p class="err">{{ error() }}</p> }
      </form>
      <div class="modal-foot">
        @if (done() && !done()!.error) { <button type="button" (click)="back()">Back to Teams</button><span class="spacer"></span><button type="button" class="primary" (click)="close()">Close</button> }
        @else {
          <button type="button" (click)="run() ? cancelSetup() : back()">{{ run() ? 'Cancel' : 'Back' }}</button>
          <span class="spacer"></span>
          <button type="button" (click)="close()" [disabled]="!!run()" [title]="run() ? 'Cancel the update first' : ''">Close</button>
          <button type="submit" form="updf" class="primary" [disabled]="!!run() || !host">{{ run() ? 'Updating…' : done() ? 'Try Again' : 'Update' }}</button>
        }
      </div>
      }

      @case ('setup') {
      <form class="modal-body" (ngSubmit)="setUp()" id="setf">
        <div class="lbl">Host <span class="muted">- an SSH session of a Linux host with Docker; it logs in as the session does (best with a key)</span></div>
        <select name="host" [(ngModel)]="host" [disabled]="!!run()">
          <option value="" disabled>Pick an SSH session…</option>
          @for (p of sshSessions(); track p) { <option [value]="p">{{ p }}</option> }
        </select>
        <div class="row2">
          <div><div class="lbl">Team name</div><input name="tn" [(ngModel)]="teamName" [disabled]="!!run()" placeholder="e.g. Switching Lab B" /></div>
          <div><div class="lbl">Port</div><input name="pt" class="mono" [(ngModel)]="port" [disabled]="!!run()" placeholder="free one from 7443" /></div>
        </div>
        <div class="lbl">Container image</div>
        <div class="seg">
          <button type="button" [class.on]="image === 'download'" (click)="image = 'download'" [disabled]="!!run()">Download (GitHub)</button>
          <button type="button" [class.on]="image === 'copy'" (click)="image = 'copy'" [disabled]="!!run()">Copy over SSH</button>
        </div>
        <span class="muted small"> {{ image === 'download' ? 'the host downloads it; falls back to copying when the host has no internet' : 'this computer downloads it and copies it to the host - for labs without internet' }}</span>
        <label class="hn"><input type="checkbox" name="hn" [(ngModel)]="hostNetwork" [disabled]="!!run()" />
          <span>Use the host's network <span class="muted small">- scans from the admin page then also find MAC addresses (devices on the host's own subnet). Off: the container has its own network and only the port is shared.</span></span></label>
        @if (steps().length) {
          <div class="steps">
            @for (s of steps(); track s.step + s.text) {
              <div [class]="s.state"><span class="st">{{ s.state === 'ok' ? '✓' : s.state === 'fail' ? '✕' : s.state === 'info' ? 'i' : '●' }}</span>{{ s.text }}</div>
            }
          </div>
        }
        @if (done(); as r) {
          @if (r.error) { <p class="err">{{ r.error }}</p> }
          @else {
            <div class="found"><app-icon name="check" [size]="14" /> The team server runs. Send this invite to your team:</div>
            <div class="inv"><span class="mono">{{ r.invite }}</span><button type="button" (click)="copy(r.invite)">{{ copied() ? 'Copied' : 'Copy' }}</button></div>
          }
        }
        @if (!run() && !done()) {
          <p class="hint">Termwright checks Docker, picks a free port (it never touches 80, 8080 or anything in use), starts <span class="mono">termwright-team-{{ slugOf() || 'name' }}</span>
            with its own data volume, restarting with the host, and makes you its owner. Several teams can use the same host. Nothing else on the host is changed.</p>
        }
        @if (error()) { <p class="err">{{ error() }}</p> }
      </form>
      <div class="modal-foot">
        @if (done()?.teamId) { <button type="button" (click)="back()">Back to Teams</button><span class="spacer"></span><button type="button" class="primary" (click)="close()">Close</button> }
        @else {
          <button type="button" (click)="run() ? cancelSetup() : back()">{{ run() ? 'Cancel' : 'Back' }}</button>
          <span class="spacer"></span>
          <button type="button" (click)="close()" [disabled]="!!run()" [title]="run() ? 'Cancel the setup first' : ''">Close</button>
          <button type="submit" form="setf" class="primary" [disabled]="!!run() || !host || !teamName.trim()">{{ run() ? 'Setting up…' : done() ? 'Try Again' : 'Set Up' }}</button>
        }
      </div>
      }
      }
    </div>
  </div>`,
  styles: [`
    .teams { width: min(700px, 94vw); }
    .modal-body { max-height: min(640px, calc(100vh - 180px)); overflow: auto; }
    .muted { color: var(--muted); } .small { display: block; margin-top: 5px; font-size: calc(12px * var(--ui-scale, 1)); }
    .empty { padding: 14px; border: 1px dashed var(--border); border-radius: 10px; line-height: 1.55; color: var(--muted); b { color: var(--text); } }
    .team { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; margin-bottom: 8px; cursor: pointer; }
    .team.sel { border-color: color-mix(in srgb, var(--primary) 55%, var(--border)); background: color-mix(in srgb, var(--primary) 5%, transparent); }
    button.ic { display: inline-flex; align-items: center; gap: 6px; app-icon { color: var(--muted); } }
    button.quiet { background: transparent; border-color: transparent; color: var(--muted); &:hover:not(:disabled) { color: var(--text); background: var(--hover); } }
    .tm { flex: 1; min-width: 0; .mono { font-size: calc(12px * var(--ui-scale, 1)); } }
    .th { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; flex-wrap: wrap; button { flex: none; } } /* the team's name, then its buttons on the same line */
    .team > .dot { margin-top: 9px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; flex: none; } .dot.off { background: var(--muted); opacity: .5; }
    .pill { margin-left: 4px; font-size: calc(11px * var(--ui-scale, 1)); border-radius: 5px; padding: 1px 7px; background: color-mix(in srgb, var(--text) 8%, transparent); }
    .pill.own { background: transparent; border: 1px solid var(--border); color: var(--muted); }
    .lbl { color: var(--muted); font-size: calc(12px * var(--ui-scale, 1)); margin: 12px 0 5px; }
    .inv { display: flex; gap: 8px; align-items: center; padding: 6px 6px 6px 10px; border: 1px solid var(--border); border-radius: 8px;
      .mono { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: calc(12px * var(--ui-scale, 1)); } }
    .members { display: flex; flex-direction: column; gap: 2px; }
    .members { border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
    .mem { display: flex; align-items: center; gap: 10px; padding: 8px 12px; font-size: calc(12.5px * var(--ui-scale, 1)); white-space: nowrap;
      & + .mem { border-top: 1px solid var(--border); }
      .mn, .pill, a { flex: none; } .mono { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: calc(11.5px * var(--ui-scale, 1)); }
      a { color: var(--accent); cursor: pointer; } a.danger { color: var(--danger); } }
    .mn { font-weight: 500; } .sp { flex: 1; }
    .me { display: flex; align-items: center; gap: 8px; margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--border); color: var(--muted);
      input { width: 180px; } .mono { font-size: calc(12px * var(--ui-scale, 1)); } }
    textarea { width: 100%; resize: vertical; }
    select, .row2 input { width: 100%; }
    .row2 { display: grid; grid-template-columns: 1fr 170px; gap: 10px; }
    .hn { display: flex; gap: 8px; align-items: flex-start; margin-top: 10px; line-height: 1.4; .small { display: inline; } }
    .seg { display: inline-flex; width: auto; max-width: 100%; flex-wrap: wrap; > button { flex: 0 0 auto; padding: 0 14px; white-space: nowrap; } } /* each choice as wide as its words: no overlap */
    .steps { margin-top: 12px; border: 1px solid var(--border); border-radius: 10px; padding: 8px 12px; font-family: var(--mono); font-size: calc(12px * var(--ui-scale, 1)); line-height: 1.7;
      .st { display: inline-block; width: 18px; } .ok .st { color: #22c55e; } .fail { color: var(--danger); } .run .st { color: var(--accent); } .info { color: var(--muted); } }
    .upd { display: flex; align-items: center; gap: 6px; margin-top: 6px; padding: 5px 9px; border-radius: 7px; font-size: calc(12px * var(--ui-scale, 1));
      background: color-mix(in srgb, var(--accent) 10%, transparent); app-icon { color: var(--accent); flex: none; }
      span { flex: 1; } a { color: var(--accent); cursor: pointer; font-weight: 600; white-space: nowrap; } }
    .upd.re { background: none; padding: 0 2px; color: var(--muted); a { margin-left: auto; } }
    .upd.new { background: color-mix(in srgb, var(--text) 6%, transparent); app-icon { color: var(--muted); } }
    .sso { display: flex; align-items: center; gap: 10px; margin: 4px 0 6px; flex-wrap: wrap; button app-icon { margin-right: 4px; } }
    .found { display: flex; align-items: center; gap: 6px; margin: 10px 0 6px; app-icon { color: #22c55e; } }
    .hint.warnh { color: #d97706; }
    .hint { color: var(--muted); font-size: calc(12px * var(--ui-scale, 1)); margin: 10px 0 0; line-height: 1.45; }
    .err { color: var(--danger); margin: 10px 0 0; white-space: pre-wrap; }
  `],
})
export class TeamsDialog implements OnInit, OnDestroy {
  protected ui = inject(Ui);
  private backend = inject(Backend);
  readonly view = signal<'list' | 'join' | 'setup' | 'update' | 'members'>('list');
  /** the team whose server is updated */
  readonly upd = signal<TeamView | null>(null);
  /** Update Server…: '' = this Termwright's version, 'nightly' or 'release'. */
  channel: '' | 'nightly' | 'release' = '';
  /** the team's host address when no SSH session logs in to it */
  readonly hostAddr = signal('');
  readonly teams = signal<TeamView[]>([]);
  readonly loading = signal(false);
  readonly sel = signal('');
  readonly det = signal<TeamDetails | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly copied = signal(false);
  readonly ident = signal({ name: '', user: '', machine: '' });
  displayName = '';
  // join
  invite = '';
  readonly info = signal<TeamInfo | null>(null);
  // setup
  host = '';
  teamName = '';
  port = '';
  image: 'download' | 'copy' = 'download';
  hostNetwork = false;
  readonly run = signal('');
  readonly steps = signal<TeamSetUpStep[]>([]);
  readonly done = signal<TeamSetUpResult | null>(null);
  private offs: (() => void)[] = [];

  readonly sshSessions = computed(() => {
    const out: string[] = [];
    const walk = (n: SessionNode) => (n.children ?? []).forEach(c => c.isFolder ? walk(c) : c.protocol === 'SSH2' && out.push(c.path));
    const r = this.ui.tree();
    if (r) walk(r);
    return out;
  });

  role(r: string) { return ROLE[r] ?? r; }
  slugOf() { return this.teamName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, ''); }

  ngOnInit() {
    this.displayName = this.ui.settings()?.teamDisplayName ?? '';
    void this.backend.teamIdentity().then(i => this.ident.set(i)).catch(() => {});
    void this.load().then(() => {
      // opened from an update notice: straight to Update the Team Server
      const id = this.ui.teamsUpdate();
      if (!id) return;
      this.ui.teamsUpdate.set('');
      const t = this.teams().find(x => x.id === id);
      if (t?.update) this.toUpdate(t);
    });
    this.offs.push(this.backend.on('team:setup', (s: TeamSetUpStep) => {
      if (this.run() !== 'pending' && s.run !== this.run()) return;
      // a step replaces its own running line
      this.steps.update(l => [...l.filter(x => !(x.step === s.step && x.state === 'run')), s]);
    }));
    this.offs.push(this.backend.on('team:setup:done', (r: TeamSetUpResult) => {
      if (this.run() !== 'pending' && r.run !== this.run()) return;
      this.run.set('');
      this.done.set(r);
      if (r.teamId) { this.sel.set(r.teamId); void this.load(); }
    }));
  }
  ngOnDestroy() { this.offs.forEach(f => f()); }

  close() {
    if (this.run()) return; // a setup runs: Cancel first
    this.ui.close();
  }

  async load() {
    this.loading.set(true);
    try {
      const t = await this.backend.teams();
      this.teams.set(t ?? []);
      if (!t?.some(x => x.id === this.sel())) this.sel.set(t?.[0]?.id ?? '');
      await this.loadDetails();
    } catch (e) { this.error.set(errText(e)); }
    finally { this.loading.set(false); }
  }

  async loadDetails() {
    const id = this.sel();
    const t = this.teams().find(x => x.id === id);
    if (!t?.reachable) { this.det.set(null); return; }
    try { this.det.set(await this.backend.teamDetails(id)); } catch (e) { this.det.set(null); this.error.set(errText(e)); }
  }

  pick(id: string) { this.sel.set(id); this.error.set(''); void this.loadDetails(); }
  /** The team's own page: its members (roles, remove) and the invite. */
  toMembers(t: TeamView) { if (this.sel() !== t.id) this.det.set(null); this.pick(t.id); this.view.set('members'); }

  canManage(d: TeamDetails, m: TeamMember) {
    if (m.id === d.me || m.role === 'owner') return false;
    return d.role === 'owner' || (d.role === 'co-owner' && m.role === 'member');
  }

  async copy(text: string) {
    await this.backend.clipboardSet(text);
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 1500);
  }

  async rotate(d: TeamDetails) {
    if (!(await this.ui.confirm('New invite', `A new invite for ${d.name}: the old one stops working. People who already joined stay in the team.`, 'New Invite'))) return;
    try { await this.backend.teamRotateInvite(d.id); await this.loadDetails(); } catch (e) { this.error.set(errText(e)); }
  }

  async setRole(d: TeamDetails, m: TeamMember, role: string) {
    try { await this.backend.teamSetRole(d.id, m.id, role); await this.loadDetails(); } catch (e) { this.error.set(errText(e)); }
  }

  /** The owner hands the team over: the other member becomes the owner, they stay as co-owner. */
  async handOver(d: TeamDetails, m: TeamMember) {
    if (!(await this.ui.confirm(tr('Make {0} the owner of {1}?', m.name, d.name),
      tr('{0} can then do everything you can now - remove members, hand the team over again, update and back up the server. You stay in the team as co-owner.', m.name), 'Make Owner'))) return;
    try { await this.backend.teamSetRole(d.id, m.id, 'owner'); this.ui.toast(tr('{0} is the owner of {1} now.', m.name, d.name), 'success'); await this.load(); }
    catch (e) { this.error.set(errText(e)); }
  }

  async removeMember(d: TeamDetails, m: TeamMember) {
    if (!(await this.ui.confirm('Remove ' + m.name, `${m.name} (${m.user}@${m.machine}) leaves ${d.name} and no longer sees or shares device status. They can join again only with a new invite - make one if they had the current one.`, 'Remove', true))) return;
    try { await this.backend.teamRemoveMember(d.id, m.id); await this.load(); } catch (e) { this.error.set(errText(e)); }
  }

  async leave(t: TeamView) {
    const owner = t.role === 'owner';
    if (!(await this.ui.confirm('Leave ' + t.name, owner
      ? `You are the owner. The owner can leave only when nobody else is in the team; the team server keeps running on ${t.host || 'its host'}` + (t.container ? ` (${t.container})` : '') + '.'
      : `You stop seeing and sharing device status with ${t.name}, and its team folder is removed from your Session Manager (your own sessions stay). You need a new invite to join again.`, 'Leave', true))) return;
    try { await this.backend.teamLeave(t.id, false); }
    catch (e) {
      const msg = errText(e);
      if (!(await this.ui.confirm('Forget ' + t.name + '?', msg + '\n\nForget the team on this computer anyway?', 'Forget', true))) return;
      await this.backend.teamLeave(t.id, true).catch(() => {});
    }
    await this.load();
  }

  async openAdmin(t: TeamView) {
    try {
      await this.backend.teamOpenAdmin(t.id);
      this.ui.toast('The admin page opens in your browser. Its certificate is the team server\'s own: accept it once if the browser asks.', 'info', 7000);
    } catch (e) { this.error.set(errText(e)); }
  }

  nameChanged() { return (this.ui.settings()?.teamDisplayName ?? '') !== this.displayName.trim(); }

  /** Save: the name the teams see (the rest of the window acts at once), then close. */
  async save() {
    const s = this.ui.settings();
    if (s && this.nameChanged()) {
      try { await this.ui.saveSettings({ ...s, teamDisplayName: this.displayName.trim() }); }
      catch (e) { this.error.set(errText(e)); return; }
      void this.backend.teamIdentity().then(i => this.ident.set(i)).catch(() => {});
    }
    this.close();
  }

  toJoin() { this.error.set(''); this.info.set(null); this.invite = ''; this.view.set('join'); }
  toSetup() {
    this.error.set(''); this.steps.set([]); this.done.set(null);
    if (!this.host) this.host = this.sshSessions()[0] ?? '';
    this.view.set('setup');
  }
  back() { this.error.set(''); this.view.set('list'); void this.load(); }

  /** Update Server…: the host's session is the one it was set up with, or one that logs in to its address. */
  toUpdate(t: TeamView) {
    this.error.set(''); this.steps.set([]); this.done.set(null); this.upd.set(t); this.channel = t.update ? '' : 'nightly';
    const ssh = this.sshSessions(), addr = t.address.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
    const byAddr: string[] = [];
    const walk = (n: SessionNode) => (n.children ?? []).forEach(c => c.isFolder ? walk(c) : c.protocol === 'SSH2' && (c.hostname ?? '').toLowerCase() === addr && byAddr.push(c.path));
    const r = this.ui.tree(); if (r) walk(r);
    this.host = t.host && ssh.includes(t.host) ? t.host : byAddr[0] ?? '';
    this.hostAddr.set(byAddr.length || (t.host && ssh.includes(t.host)) ? '' : addr);
    this.view.set('update');
  }

  async update() {
    const t = this.upd();
    if (!t) return;
    this.error.set(''); this.steps.set([]); this.done.set(null);
    try {
      this.run.set('pending');
      const id = await this.backend.teamUpdateServer({ teamId: t.id, sessionPath: this.host, image: this.image, channel: this.channel });
      if (this.run() === 'pending') this.run.set(id);
    } catch (e) { this.run.set(''); this.error.set(errText(e)); }
  }

  private infoTimer = 0;
  checkInvite() {
    clearTimeout(this.infoTimer);
    this.info.set(null);
    this.error.set('');
    const v = this.invite.trim();
    if (!v) return;
    this.infoTimer = window.setTimeout(async () => {
      try { this.info.set(await this.backend.teamInviteInfo(v)); } catch (e) { this.error.set(errText(e)); }
    }, 400);
  }

  readonly ssoBusy = signal(false);
  /** Joins with the company account: the sign-in opens in the browser. */
  async joinSSO() {
    this.busy.set(true); this.error.set('');
    try {
      const t = await this.backend.teamJoinSSO(this.invite.trim());
      this.sel.set(t.id);
      this.ui.toast(tr('You joined {0}', t.name), 'success');
      this.back();
    } catch (e) { const m = errText(e); if (m !== 'cancelled') this.error.set(m); }
    finally { this.busy.set(false); }
  }
  cancelSSO() { void this.backend.teamSSOCancel(); }
  async signInAgain(t: TeamView) {
    if (this.ssoBusy()) return;
    this.ssoBusy.set(true);
    try { await this.backend.teamSSOAgain(t.id); this.ui.toast(tr('Signed in to {0}', t.name), 'success'); await this.load(); }
    catch (e) { const m = errText(e); if (m !== 'cancelled') this.error.set(m); }
    finally { this.ssoBusy.set(false); }
  }

  async join() {
    this.busy.set(true);
    this.error.set('');
    try {
      const t = await this.backend.teamJoin(this.invite.trim());
      this.sel.set(t.id);
      this.ui.toast(`You joined ${t.name}`, 'success');
      this.back();
    } catch (e) { this.error.set(errText(e)); }
    finally { this.busy.set(false); }
  }

  async setUp() {
    this.error.set('');
    this.steps.set([]);
    this.done.set(null);
    const port = this.port.trim() ? Number(this.port.trim()) : 0;
    if (!Number.isInteger(port) || port < 0) { this.error.set('The port is a number (or empty for a free one).'); return; }
    try {
      this.run.set('pending');
      const id = await this.backend.teamSetUp({ sessionPath: this.host, name: this.teamName.trim(), port, image: this.image, hostNetwork: this.hostNetwork });
      if (this.run() === 'pending') this.run.set(id); // (done already when it ended at once)
    } catch (e) { this.run.set(''); this.error.set(errText(e)); }
  }

  cancelSetup() { if (this.run()) void this.backend.teamSetUpCancel(this.run()); }
}
