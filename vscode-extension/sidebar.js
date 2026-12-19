'use strict';

const crypto = require('node:crypto');
const vscode = require('vscode');

const key = uri => uri?.toString() || '';
const ACTIONS = new Set([
  'newProject', 'openFolder', 'build', 'checkEnvironment',
  'liveHost', 'liveJoin', 'liveCopyInvite', 'liveStop',
]);

/** A small writing panel; it never runs webview input. */
class WritingSidebar {
  constructor(context, actions) {
    this.actions = actions;
    this.state = { projects: [], building: false, message: '' };
    this.revision = 0;
    this.disposed = false;
    this.disposables = [vscode.window.registerWebviewViewProvider('inkwell.home', this)];
  }

  async update(state) {
    if (this.disposed) return;
    this.state = { ...state, projects: state.projects || [] };
    this.revision += 1;
    this.sendState();
  }

  resolveWebviewView(view) {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    const messages = view.webview.onDidReceiveMessage(message => {
      void this.receive(message).catch(error => {
        if (!this.disposed) void vscode.window.showErrorMessage(`Inkwell: ${error.message || error}`);
      });
    });
    const closed = view.onDidDispose(() => {
      messages.dispose();
      closed.dispose();
      if (this.view === view) this.view = undefined;
    });
    this.disposables.push(messages, closed);
    view.webview.html = html();
  }

  sendState() {
    if (!this.view || this.disposed) return;
    const { project, projects, building, message, environment, live } = this.state;
    void this.view.webview.postMessage({
      type: 'state', revision: this.revision,
      project: project ? { name: String(project.name || '') } : null,
      projects: projects.map(item => ({ name: item.name })),
      selected: projects.findIndex(item => key(item.configUri) === key(project?.configUri)),
      building: Boolean(building),
      message: typeof message === 'string' ? message : '',
      environment: {
        status: ['ready', 'missing'].includes(environment?.status) ? environment.status : 'checking',
        message: typeof environment?.message === 'string' ? environment.message : '',
      },
      live: {
        state: ['hosting', 'connecting', 'connected', 'reconnecting', 'unreachable'].includes(live?.state) ? live.state : 'off',
        role: live?.role === 'host' ? 'host' : 'guest',
        detail: typeof live?.detail === 'string' ? live.detail.slice(0, 80) : '',
        peers: Array.isArray(live?.peers) ? live.peers.slice(0, 20).map(name => String(name).slice(0, 40)) : [],
        reachableOutside: Boolean(live?.reachableOutside),
      },
    });
  }

  async receive(message) {
    if (this.disposed || !message || typeof message !== 'object') return;
    if (message.type === 'ready') {
      this.sendState();
      return;
    }
    if (message.type !== 'action') return;
    if (message.action === 'selectProject') {
      // Webview messages contain an index, never an arbitrary URI or command.
      if (message.revision !== this.revision) return;
      if (!Number.isInteger(message.index) || message.index < 0) return;
      const selected = this.state.projects[message.index];
      if (selected) await this.actions.selectProject?.(selected.configUri);
    } else if (ACTIONS.has(message.action)) {
      await this.actions[message.action]?.();
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables = [];
    this.view = undefined;
  }
}

function html() {
  const nonce = crypto.randomBytes(24).toString('base64');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<title>Inkwell</title>
<style nonce="${nonce}">
:root { color-scheme: light dark; }
body { margin: 0; padding: 14px 16px 18px; color: var(--vscode-foreground); background: var(--vscode-sideBar-background); font: var(--vscode-font-size)/1.5 var(--vscode-font-family); }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
h1 { margin: 0 0 6px; font-size: 17px; line-height: 1.3; font-weight: 600; overflow-wrap: anywhere; }
p { margin: 0 0 12px; }
.muted { color: var(--vscode-descriptionForeground); }
.actions { display: grid; gap: 7px; }
button, select { font: inherit; min-height: 30px; width: 100%; }
button { cursor: pointer; border: 1px solid var(--vscode-button-border, transparent); border-radius: 3px; padding: 5px 9px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
button:hover { background: var(--vscode-button-hoverBackground); }
button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
button:disabled { cursor: default; opacity: .6; }
button:focus-visible, select:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
select { margin: 0 0 12px; padding: 4px; color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, transparent); border-radius: 3px; }
.status { min-height: 1.5em; margin: 2px 0 0; color: var(--vscode-descriptionForeground); overflow-wrap: anywhere; }
.setup { margin: 0 0 13px; padding: 12px; border: 1px solid var(--vscode-widget-border, var(--vscode-sideBarSectionHeader-border, transparent)); border-radius: 4px; }
.setup p { overflow-wrap: anywhere; }
.live { margin-top: 14px; }
.live p { margin-bottom: 8px; overflow-wrap: anywhere; white-space: pre-line; }
@media (max-width: 230px) { .pair { grid-template-columns: 1fr; } body { padding: 12px; } }
</style>
</head>
<body>
  <section id="empty">
    <h1>Start writing</h1>
    <p class="muted">Start a new paper, or open a folder with a .tex file.</p>
    <div class="actions">
      <button data-action="newProject">New paper</button>
      <button class="secondary" data-action="openFolder">Open folder</button>
      <button class="secondary" data-action="liveJoin">Join a co-author</button>
    </div>
  </section>
  <section id="current" hidden>
    <h1 id="projectName"></h1>
    <select id="projects" aria-label="Choose document" hidden></select>
    <div id="setup" class="setup" hidden>
      <p id="setupMessage" role="status" aria-live="polite"></p>
      <button id="checkEnvironment" class="secondary" data-action="checkEnvironment">Check again</button>
    </div>
    <div id="writing" class="actions">
      <button id="build" data-action="build">Build PDF</button>
      <p id="status" class="status" role="status" aria-live="polite"></p>
    </div>
    <div id="live" class="live">
      <p id="liveStatus" class="muted" role="status" aria-live="polite" hidden></p>
      <button id="liveHost" class="secondary" data-action="liveHost">Write together</button>
      <div id="liveOn" class="pair" hidden>
        <button id="liveCopy" class="secondary" data-action="liveCopyInvite">Copy invite</button>
        <button class="secondary" data-action="liveStop">Stop</button>
      </div>
    </div>
  </section>
<script nonce="${nonce}">
(() => {
  const vscode = acquireVsCodeApi();
  let revision = -1;
  let projectsKey = '';
  const el = id => document.getElementById(id);
  document.querySelectorAll('button[data-action]').forEach(button => {
    button.addEventListener('click', () => {
      vscode.postMessage({ type: 'action', action: button.dataset.action, revision });
    });
  });
  el('projects').addEventListener('change', () => {
    const index = Number(el('projects').value);
    if (Number.isInteger(index) && index >= 0) {
      vscode.postMessage({ type: 'action', action: 'selectProject', index, revision });
    }
  });
  window.addEventListener('message', event => {
    const state = event.data;
    if (!state || state.type !== 'state') return;
    revision = state.revision;
    const live = state.live || { state: 'off', peers: [] };
    const on = live.state !== 'off';
    // A guest joining from an empty folder has no document yet, but is live.
    const active = Boolean(state.project) || on;
    const environment = state.environment || { status: 'checking' };
    const missing = Boolean(state.project) && environment.status === 'missing';
    el('empty').hidden = active;
    el('current').hidden = !active;
    el('projectName').textContent = state.project?.name || 'Shared paper';
    el('setup').hidden = !missing;
    el('setupMessage').textContent = environment.message || '';
    el('writing').hidden = !state.project || missing;
    el('build').disabled = state.building;
    el('build').textContent = state.building ? 'Building…' : 'Build PDF';
    el('status').textContent = state.message || '';
    const guests = list => list.length ? list.join(', ') : '';
    const guestsOfHost = guests(live.peers.filter(name => name !== live.detail));
    el('liveStatus').hidden = !on;
    el('liveStatus').textContent = {
      hosting: 'Host: you\\nGuests: ' + (guests(live.peers) || 'none yet') + (live.reachableOutside ? '' : '\\nOnly your local network can reach you.'),
      connecting: 'Connecting to ' + (live.detail || 'the host') + '…',
      connected: 'Host: ' + (live.detail || 'unknown') + '\\nGuests: ' + (guestsOfHost || 'you'),
      reconnecting: 'Connection lost. Reconnecting; your edits are kept.',
      unreachable: 'Cannot reach ' + (live.detail || 'the host') + '. Retrying; your edits are kept.',
    }[live.state] || '';
    el('liveHost').hidden = on || !state.project;
    el('liveOn').hidden = !on;
    el('liveCopy').hidden = live.role !== 'host';
    el('liveOn').classList.toggle('pair', live.role === 'host');
    const projects = Array.isArray(state.projects) ? state.projects : [];
    el('projects').hidden = projects.length < 2;
    const nextKey = JSON.stringify(projects);
    if (nextKey !== projectsKey) {
      projectsKey = nextKey;
      const options = projects.map((project, index) => {
        const option = document.createElement('option');
        option.value = String(index);
        option.textContent = project.name;
        return option;
      });
      const placeholder = document.createElement('option');
      placeholder.value = '-1';
      placeholder.textContent = 'Choose a document';
      placeholder.disabled = true;
      el('projects').replaceChildren(placeholder, ...options);
    }
    el('projects').value = String(state.selected ?? -1);
  });
  vscode.postMessage({ type: 'ready' });
})();
</script>
</body>
</html>`;
}

module.exports = { WritingSidebar };
