import SHORTCUTS from './shortcuts.json';

/** In-window menu bar definition; mirrors the native menu built in app/run.go. */
export interface MenuDef { label?: string; action?: string; keys?: string; sep?: boolean; }

/** The shortcut of a menu action as shown in menus ("⌘D", "⌘⇧K", "Ctrl+Shift+D", "Alt+Shift+K"). */
export function shortcutOf(action: string, isMac: boolean): string {
  const v = (SHORTCUTS as Record<string, string>)[action];
  if (!v || action.startsWith('_')) return '';
  if (v.startsWith('+')) return isMac ? '⌘⇧' + v.slice(1) : 'Alt+Shift+' + v.slice(1);
  return isMac ? '⌘' + v : 'Ctrl+Shift+' + v;
}

export function menuBar(isMac: boolean): { title: string; items: MenuDef[] }[] {
  const k = (c: string) => (isMac ? '⌘' + c : 'Ctrl+Shift+' + c);
  const menus = [
    { title: 'File', items: [
      { label: 'Connect...', action: 'connect', keys: k('O') }, { label: 'Quick Connect...', action: 'quick-connect', keys: k('Q') },
      { label: 'Connect Local Shell', action: 'local-shell', keys: k('L') }, { label: 'New Session...', action: 'new-session' }, { sep: true },
      { label: 'Reconnect', action: 'reconnect', keys: k('R') }, { label: 'Disconnect', action: 'disconnect' },
      { label: 'Clone Session', action: 'clone-tab' }, { sep: true },
      { label: 'Workspaces...', action: 'workspaces' }, { label: 'Save Workspace...', action: 'save-workspace' }, { sep: true },
      { label: 'Log Session...', action: 'log-toggle' }, { label: 'Record Session', action: 'cast-toggle' }, { label: 'Add Marker to Recording...', action: 'cast-marker', keys: k('J') }, { label: 'Recordings...', action: 'recordings' }, { label: 'Save Scrollback As...', action: 'save-scrollback', keys: k('S') }, { label: 'Save Scrollback As HTML...', action: 'save-scrollback-html' }, { label: 'Copy Scrollback', action: 'copy-scrollback' }, { label: 'Copy Scrollback as HTML Report', action: 'copy-scrollback-html' },
      { label: 'Save Selection As...', action: 'save-selection' }, { label: 'Save Screen As Image...', action: 'capture-screen' }, { sep: true },
      { label: 'Import Sessions...', action: 'import' }, { label: 'Discover Devices...', action: 'discover' }, { label: 'Configuration Backups...', action: 'backups' }, { label: 'Change Checklists...', action: 'checklists' }, { label: 'Run and Collect...', action: 'collect' }, { label: 'Export Sessions...', action: 'export' }, { sep: true },
      { label: 'Close Tab', action: 'close-tab', keys: k('W') },
    ] },
    { title: 'Edit', items: [
      { label: 'Copy', action: 'copy', keys: k('C') }, { label: 'Paste', action: 'paste', keys: k('V') },
      { label: 'Copy and Paste', action: 'copy-paste' }, { label: 'Select All', action: 'select-all', keys: k('A') },
      { label: 'Find...', action: 'find', keys: k('F') }, { label: 'Save Selection as Device Fact...', action: 'teach-fact' }, { sep: true },
      { label: 'Clear Scrollback', action: 'clear-scrollback' }, { label: 'Clear Screen', action: 'clear-screen' },
      { label: 'Reset Terminal', action: 'reset' }, { sep: true },
      { label: 'Timestamps On / Off', action: 'toggle-timestamps' }, { label: 'Auto Scroll On / Off', action: 'toggle-autoscroll' },
    ] },
    { title: 'View', items: [
      { label: 'Quick Open...', action: 'quick-open', keys: k('G') }, { sep: true },
      { label: 'Session Manager', action: 'toggle-session-manager', keys: k('M') }, { label: 'Session Manager Left / Right', action: 'toggle-session-manager-side' }, { label: 'Command Window', action: 'toggle-command-window', keys: k('K') }, { label: 'Files Panel', action: 'files-panel' },
      { label: 'Button Bar', action: 'toggle-button-bar', keys: k('B') }, { label: 'Connect Bar', action: 'toggle-connect-bar' },
      { label: 'Tile / Glyph Icons', action: 'toggle-icon-style' }, { sep: true },
      { label: 'Tabbed', action: 'layout-tabs' }, { label: 'Tile Side by Side', action: 'layout-tile-v' },
      { label: 'Tile Stacked', action: 'layout-tile-h' }, { label: 'Tile Grid', action: 'layout-grid' }, { sep: true },
      { label: 'Zoom In', action: 'zoom-in', keys: isMac ? '⌘=' : 'Ctrl+=' }, { label: 'Zoom Out', action: 'zoom-out', keys: isMac ? '⌘-' : 'Ctrl+-' },
      { label: 'Reset Zoom', action: 'zoom-reset', keys: isMac ? '⌘0' : 'Ctrl+0' },
    ] },
    { title: 'Transfer', items: [
      { label: 'Open SFTP Tab', action: 'sftp-tab', keys: k('P') }, { label: 'Send File with XMODEM...', action: 'xmodem' },
      { label: 'Receive File with XMODEM...', action: 'xmodem-receive' },
      { label: 'Send Files with YMODEM...', action: 'ymodem-send' }, { label: 'Receive Files with YMODEM', action: 'ymodem-receive' },
      { label: 'Send Text File...', action: 'send-file' }, { sep: true },
      { label: 'Open Web Page Through This Session...', action: 'web-page' }, { label: 'Wake Up (Wake-on-LAN)', action: 'wake' }, { sep: true },
      { label: 'SCP Upload File...', action: 'scp-upload' }, { label: 'SCP Upload Folder...', action: 'scp-upload-folder' },
      { label: 'SCP Download...', action: 'scp-download' }, { sep: true },
      { label: 'File Servers (TFTP, FTP, HTTP)...', action: 'file-servers' }, { label: 'Network Check (Reachability, iPerf3)...', action: 'net-check' },
    ] },
    { title: 'NetBench', items: [
      { label: 'Emulated Network', action: 'lab-emu' }, { label: 'Simulated Network', action: 'lab-sim' }, { sep: true },
      { label: 'Overview', action: 'lab-overview' }, { label: 'Traffic Generator', action: 'lab-traffic' },
      { label: 'Appliances', action: 'lab-appliances' }, { label: 'KVM Hosts', action: 'lab-hosts' },
    ] },
    { title: 'SNMP', items: [
      { label: 'SNMP Browser', action: 'snmp-browser' }, { label: 'Trap Receiver', action: 'snmp-traps' }, { sep: true },
      { label: 'Load MIB Files...', action: 'snmp-load-mib' },
    ] },
    { title: 'Beacon', items: [
      { label: 'API Client', action: 'api-client' }, { label: 'New API Session...', action: 'api-new-session' }, { sep: true },
      { label: 'Import Postman, OpenAPI or cURL...', action: 'api-import' },
    ] },
    { title: 'Tests', items: [
      { label: 'Tests', action: 'tests-open' }, { label: 'Record a Device Test', action: 'test-record' }, { label: 'Record a Web Test (Playwright)', action: 'tests-web-rec' }, { label: 'Close Test Browsers...', action: 'tests-close-browsers' },
    ] },
    { title: 'Syslog', items: [
      { label: 'Syslog Server', action: 'syslog-server' }, { label: 'Start / Stop Receiving', action: 'syslog-toggle' }, { sep: true },
      { label: 'Send Test Message...', action: 'syslog-send' },
    ] },
    { title: 'Script', items: [
      { label: 'Command Library...', action: 'command-library', keys: k('E') }, { label: 'Command History...', action: 'history', keys: k('Y') }, { sep: true },
      { label: 'Run Script...', action: 'run-script' }, { label: 'Cancel Running Scripts', action: 'cancel-scripts' }, { sep: true },
      { label: 'Start / Stop Script Recording', action: 'record-toggle' },
    ] },
    { title: 'Options', items: [
      { label: 'Session Options...', action: 'session-options' }, { label: 'Global Options...', action: 'global-options', keys: isMac ? '⌘,' : 'Ctrl+,' },
      { sep: true }, { label: 'Passwords & Accounts...', action: 'passwords' },
      { label: 'Set Up Key Login / Generate Key...', action: 'key-setup' }, { label: 'Teams...', action: 'teams' }, { label: 'AI Assistant...', action: 'ai-assistant' },
      { label: 'Set Up Remote Desktop...', action: 'remote-desktop' },
    ] },
    { title: 'Tab', items: [
      { label: 'Compare Outputs...', action: 'compare' }, { sep: true },
      { label: 'Next Tab', action: 'next-tab', keys: 'Ctrl+Tab' }, { label: 'Previous Tab', action: 'prev-tab', keys: 'Ctrl+Shift+Tab' },
      { label: 'Send Command to All Tabs...', action: 'send-all' }, { label: 'Send Break', action: 'send-break' }, { sep: true },
      { label: 'Lock Session', action: 'lock' }, { label: 'Lock All Sessions', action: 'lock-all' },
    ] },
    { title: 'Help', items: [
      { label: 'Welcome...', action: 'welcome' }, { label: 'NetBench Workflow...', action: 'lab-workflow' }, { label: 'User Guide', action: 'user-guide' }, { label: 'Connect an AI App...', action: 'connect-ai' }, { label: 'Keyboard Shortcuts', action: 'shortcuts' }, { label: 'Check for Updates...', action: 'check-updates' },
      { label: 'About Termwright', action: 'about' },
    ] },
  ];
  for (const m of menus) for (const i of m.items as MenuDef[]) if (i.action) i.keys = shortcutOf(i.action, isMac) || i.keys;
  return menus;
}

/** The icon a menu entry gets when it names none: from the words of its label (first match wins). */
const ICON_RULES: [RegExp, string][] = [
  [/snmp/i, 'radar'], [/api client|rest api/i, 'globe'], [/syslog/i, 'log'], [/^send test message|^send trap/i, 'forward'],
  [/remote desktop/i, 'monitor'], [/console server ports/i, 'serial'], [/forget saved password|key login|passwords/i, 'key'],
  [/send group|send command to all/i, 'buttons'], [/files panel/i, 'files-panel'], [/^record|recording/i, 'record'], [/^log session|^log /i, 'log'],
  [/^compare/i, 'compare'], [/timestamps/i, 'clock'], [/auto scroll/i, 'autoscroll'], [/^clear screen|^clear scrollback|^reset terminal/i, 'clear'],
  [/^session options|^global options/i, 'options'], [/web page|web interface/i, 'globe'], [/^lock/i, 'lock'], [/^unlock/i, 'unlock'],
  [/^send break/i, 'alert'], [/^next tab|^previous tab/i, 'tabs'], [/device facts/i, 'device'], [/^move/i, 'forward'],
  [/^set up|^diagnose/i, 'wrench'], [/^run|^replay/i, 'play'],
  [/favourite/i, 'star'], [/^delete|^remove|^empty trash|^clear recent/i, 'trash'], [/^wake/i, 'power'],
  [/topology/i, 'topology'], [/^back up|backup/i, 'database'], [/checklist/i, 'checklist'], [/^run and collect|^collect/i, 'play'],
  [/^push|^share|^upload/i, 'upload'], [/^new folder/i, 'folder-plus'], [/^new |^add /i, 'plus'], [/^edit all|^bulk edit/i, 'notes-edit'], [/^name after/i, 'tag'], [/^rename|^edit/i, 'edit'],
  [/^copy|^duplicate|^clone/i, 'copy'], [/^cut\b/i, 'scissors'], [/^paste/i, 'paste'], [/^environment/i, 'layers'],
  [/^export|^save/i, 'export'], [/^import/i, 'import'], [/^disconnect|^close/i, 'disconnect'], [/^reconnect/i, 'reconnect'],
  [/sftp/i, 'sftp'], [/^connect|^open|^start/i, 'connect'], [/defaults|^options|properties|settings/i, 'options'],
  [/^find|^search/i, 'find'], [/^refresh|^reload/i, 'refresh'], [/^show |^view /i, 'eye'], [/^stop/i, 'close'],
];
export function menuIcon(label: string | undefined): string {
  if (!label) return '';
  for (const [re, ic] of ICON_RULES) if (re.test(label)) return ic;
  return '';
}
export const menuDanger = (label: string | undefined) => !!label && /^delete|^remove|^empty trash/i.test(label);
