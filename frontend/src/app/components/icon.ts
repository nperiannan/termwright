import { Component, computed, input } from '@angular/core';

// Simple stroke icons drawn for Termwright (24x24 viewBox).
// the parts of some icons drawn filled in a light tint of their colour (two-tone)
const FILLS: Record<string, string> = {
  topology: 'M9 3h6v4.5H9zM3 16.5h6V21H3zM15 16.5h6V21h-6z',
  overview: 'M3 5h18v4.5H3z',
  appliance: 'M12 3l8 4.5L12 12 4 7.5z',
  hosts: 'M4 4h16v5H4zM4 10.5h16v5H4z',
};

// colour icons (Icons8 Flat Color Icons, MIT - see NOTICE), 48x48: [fill, path]
const COLOR: Record<string, [string, string][]> = {
  'save-c': [['#1565C0', 'M24 37.1L13 24h22zM20 4h8v4h-8zm0 6h8v4h-8z'], ['#1565C0', 'M20 16h8v11h-8zM6 40h36v4H6z']],
  'save-as-c': [['#90CAF9', 'M40 45H8V3h22l10 10z'], ['#E1F5FE', 'M38.5 14H29V4.5z'], ['#1976D2', 'M16 21h17v2H16zm0 4h13v2H16zm0 4h17v2H16zm0 4h13v2H16z']],
  'undo-c': [['#00BCD4', 'M5 18L19 6.3v23.4z'], ['#00BCD4', 'M28 14H16v8h12c2.8 0 5 2.2 5 5s-2.2 5-5 5h-3v8h3c7.2 0 13-5.8 13-13s-5.8-13-13-13']],
};

const PATHS: Record<string, string> = {
  plus: 'M12 5v14M5 12h14',
  // title-bar session list: small tiles with lines
  sessions: 'M4 5h4v4H4zM11 7h9M4 10.5h4v4H4zM11 12.5h9M4 16h4v4H4zM11 18h9',
  // Session Manager rows with two lines each (name and address)
  wrench: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z',
  float: 'M4 8h11v12H4zM9 4h11v11',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
  clip: 'M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7',
  sparkles: 'M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8zM18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z',
  server: 'M4 4.5h16v6.5H4zM4 13h16v6.5H4zM7 7.75h.01M7 16.25h.01M10 7.75h7M10 16.25h7',
  flask: 'M9 3h6M10 3v6.5L4.6 18.4A1.7 1.7 0 0 0 6.1 21h11.8a1.7 1.7 0 0 0 1.5-2.6L14 9.5V3M7.2 15h9.6',
  network: 'M12 3v5M12 8L5 16M12 8l7 8M5 16v2M19 16v2M3 18h4v3H3zM17 18h4v3h-4zM10 3h4v0M9.5 2h5v4h-5z',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
  database: 'M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
  'notes-edit': 'M8 3h10a2 2 0 0 1 2 2v5M4 7h10a2 2 0 0 1 2 2v2M4 7v11a2 2 0 0 0 2 2h5M7.5 12h5M7.5 15.5h3M13.5 21l.8-3.2 6.3-6.3a1.5 1.5 0 0 1 2.1 2.1l-6.3 6.3z',
  tag: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V4h9l8.6 8.6a2 2 0 0 1 0 2.8zM7.5 8.5h.01',
  scissors: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12',
  power: 'M12 3v8M6.4 6.6a8 8 0 1 0 11.2 0',
  rows: 'M4 4.5h16v6.5H4zM4 13h16v6.5H4zM7 7h7M7 9h4M7 15.5h7M7 17.5h4',
  // theme switch: sun (light), moon (dark), screen with a half-lit circle (follow the system)
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  'theme-system': 'M3 4.5h18v12H3zM8.5 20.5h7M12 16.5v4M12 7.5a3 3 0 0 0 0 6z',
  'folder-plus': 'M3 6h6l2 2h10v11H3zM12 11v6M9 14h6',
  folder: 'M3 6h6l2 2h10v11H3z',
  'folder-open': 'M3 6h6l2 2h8v3M3 19l3-8h16l-3 8z',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  ssh: 'M4 5h16v14H4zM7 10l3 2-3 2M12 15h5',
  telnet: 'M4 5h16v14H4zM8 9h8M12 9v7',
  serial: 'M5 8h14l-2 8H7zM9 11h.01M12 11h.01M15 11h.01M10 14h.01M14 14h.01',
  shell: 'M4 17l6-5-6-5M12 19h8',
  connect: 'M8 7l-5 5 5 5M3 12h12M14 4h6v16h-6',
  quick: 'M13 3L5 14h6l-1 7 8-11h-6z',
  reconnect: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5',
  disconnect: 'M18 6L6 18M6 6l12 12',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  save: 'M5 3h11l3 3v15H5zM8 3v5h7V3M8 21v-7h8v7',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  paste: 'M9 4h6v3H9zM7 5H5v15h14V5h-2',
  find: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5',
  // eraser
  clear: 'M15.6 4.2l4.2 4.2a1.6 1.6 0 0 1 0 2.3L11 19.5H7.2l-3-3a1.6 1.6 0 0 1 0-2.3L13.3 4.2a1.6 1.6 0 0 1 2.3 0zM9 9.6l5.4 5.4M11 19.5h9',
  // arrow down onto a line: follow new output
  autoscroll: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  log: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7',
  options: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1-2 2-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21h-3v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1-2-2 .1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3v-3h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1 2-2 .1.1a1.7 1.7 0 0 0 1.8.3H8a1.7 1.7 0 0 0 1-1.5V3h3v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1 2 2-.1.1a1.7 1.7 0 0 0-.3 1.8V8a1.7 1.7 0 0 0 1.5 1H21v3h-.2a1.7 1.7 0 0 0-1.4 1z',
  tree: 'M4 4h6v5H4zM14 15h6v5h-6zM14 4h6v5h-6zM7 9v8.5h7M10 6.5h4',
  command: 'M3 15h18v5H3zM6 17.5h8',
  buttons: 'M3 7h8v5H3zM13 7h8v5h-8zM3 14h8v5H3z',
  close: 'M6 6l12 12M18 6L6 18',
  import: 'M12 3v12M7 10l5 5 5-5M4 19h16',
  export: 'M12 15V3M7 8l5-5 5 5M4 19h16',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  sftp: 'M4 7h16v12H4zM4 7l2-3h5l2 3M9 13l3-3 3 3M12 10v6',
  script: 'M8 4h11v13a3 3 0 0 1-3 3H6a2 2 0 0 1-2-2v-2h11v2M8 4a2 2 0 0 0-2 2v10M11 9h5M11 12h5',
  record: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
  tabs: 'M3 6h7v3H3zM10 6h4v3M3 9h18v11H3z',
  'tile-v': 'M3 4h18v16H3zM12 4v16',
  'tile-h': 'M3 4h18v16H3zM3 12h18',
  grid: 'M3 4h18v16H3zM12 4v16M3 12h18',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  unlock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 6.9-.9',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2',
  chat: 'M4 5h16v11H10l-5 4v-4H4z',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  'dock-left': 'M3 4h18v16H3zM9 4v16M16 9l-3 3 3 3',
  'dock-right': 'M3 4h18v16H3zM15 4v16M8 9l3 3-3 3',
  'hide-panel': 'M3 4h18v16H3zM9 4v16M5.5 9l1.5 3-1.5 3',
  'panel-hide-left': 'M3 4h18v16H3zM9 4v16M7 9l-1.5 3L7 15',
  'panel-hide-right': 'M3 4h18v16H3zM15 4v16M17 9l1.5 3-1.5 3',
  pulse: 'M3 12h4l3-7 4 14 3-7h4',
  // Discover Devices: a radar sweep with devices showing up as dots
  radar: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0M12 12l6.4-6.4M15.5 15h.01M8 9.5h.01',
  // three dots (overflow menu) and a window with a side bar (show / hide the sessions)
  more: 'M6.2 12a1.2 1.2 0 1 1-2.4 0 1.2 1.2 0 1 1 2.4 0zM13.2 12a1.2 1.2 0 1 1-2.4 0 1.2 1.2 0 1 1 2.4 0zM20.2 12a1.2 1.2 0 1 1-2.4 0 1.2 1.2 0 1 1 2.4 0z',
  sidebar: 'M3 5h18v14H3zM9 5v14',
  x: 'M6 6l12 12M18 6L6 18',
  'chevron-down': 'M7 10l5 5 5-5',
  alert: 'M12 3l10 18H2zM12 10v5M12 18h.01',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.4 9.6a2.6 2.6 0 1 1 3.6 2.4c-.7.4-1 .9-1 1.6M12 17h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  // jump host: two points joined by a bent path; port forward: arrow through a port; remote screen
  route: 'M6 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM18 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 9v3a3 3 0 0 0 3 3h7',
  forward: 'M3 12h13M12 7l5 5-5 5M20 5v14',
  monitor: 'M3 4.5h18v12H3zM8.5 20.5h7M12 16.5v4',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  shield: 'M12 3L4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z',
  backup: 'M4 7h16v13H4zM4 7l2-3h12l2 3M10 12h4',
  checklist: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  table: 'M3 5h18v14H3zM3 10h18M9 10v9',
  // the emulated lab's pages: its topology (canvas), every device in a table, traffic, appliances (images), KVM hosts
  topology: 'M9 3h6v4.5H9zM3 16.5h6V21H3zM15 16.5h6V21h-6zM12 7.5V12M6 16.5V12h12v4.5',
  overview: 'M3 5h18v14H3zM3 9.5h18M3 14.25h18M8.5 9.5v9.5',
  traffic: 'M4 8.5h13M13.5 5L17 8.5 13.5 12M20 15.5H7M10.5 12L7 15.5l3.5 3.5',
  appliance: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
  hosts: 'M4 4h16v5H4zM4 10.5h16v5H4zM4 17h16v3H4zM7 6.5h.01M7 13h.01M10.5 6.5h6M10.5 13h6',
  bulk: 'M4 6h10M4 12h10M4 18h10M16 8l2 2 3-3M16 16l2 2 3-3',
  maximize: 'M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7',
  minimize: 'M4 14h6v6M20 10h-6V4M10 14l-7 7M14 10l7-7',
  compare: 'M4 4h7v16H4zM13 4h7v16h-7zM6.5 9h2M15.5 9h2M6.5 13h2M15.5 13h2',
  play: 'M7 5v14l11-7z',
  mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7',
  'file-plus': 'M14 3H6v18h12V7zM14 3v4h4M12 11v6M9 14h6',
  globe: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3.5 9h17M3.5 15h17M12 3c2.4 2.6 3.6 5.6 3.6 9s-1.2 6.4-3.6 9M12 3C9.6 5.6 8.4 8.6 8.4 12s1.2 6.4 3.6 9',
  upload: 'M12 15V4M7.5 8.5L12 4l4.5 4.5M4 15v4h16v-4',
  download: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M4 15v4h16v-4',
  'files-panel': 'M3 5h18v14H3zM15 5v14M17.5 9h1.5M17.5 12h1.5M17.5 15h1.5',
  'sync-right': 'M4 8h13M13 4l4 4-4 4M4 16h13M13 12l4 4-4 4',
  'sync-left': 'M20 8H7M11 4L7 8l4 4M20 16H7M11 12l-4 4 4 4',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  palette: 'M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.8 1.8-1.7 0-1.3-1-1.6-1-2.6 0-.9.7-1.5 1.6-1.5H17a4 4 0 0 0 4-4c0-4.5-4-8.2-9-8.2zM7.5 11.5h.01M10 7.5h.01M14.5 7.5h.01',
  highlight: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  keyboard: 'M2 6h20v12H2zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0',
  card: 'M3 5h18v14H3zM3 10h18M7 15h4',
  device: 'M3 7h18v10H3zM7 12h.01M11 12h.01M15 12h3',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  key: 'M14.5 4a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM10.6 13.4L3 21M6 18l2.5 2.5M8.5 15.5L11 18',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z',
};

@Component({
  selector: 'app-icon',
  template: `@if (col(); as c) { <svg viewBox="0 0 48 48" [attr.width]="size()" [attr.height]="size()" aria-hidden="true">@for (p of c; track $index) { <path [attr.d]="p[1]" [attr.fill]="p[0]" /> }</svg> }
    @else { <svg viewBox="0 0 24 24" [attr.width]="size()" [attr.height]="size()" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">@if (duo() && f()) { <path [attr.d]="f()" fill="currentColor" fill-opacity=".28" stroke="none" /> }<path [attr.d]="d()" /></svg> }`,
  styles: [`:host { display: inline-flex; line-height: 0; } svg { display: block; }`],
})
export class Icon {
  readonly name = input.required<string>();
  readonly size = input<number>(16);
  readonly d = computed(() => PATHS[this.name()] ?? '');
  readonly col = computed(() => COLOR[this.name()] ?? null);
  /** two-tone: its filled parts in a light tint */
  readonly duo = input(false);
  readonly f = computed(() => FILLS[this.name()] ?? '');
}
