'use strict';

// VS Code side of live editing: commands, the status bar, open editors, file watching and the
// cursors of co-authors. The session itself (live/session.js) knows nothing about VS Code.

const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const vscode = require('vscode');
const Y = require('yjs');
const { LiveSession, FolderNotEmptyError } = require('./session');
const { parseInvite } = require('./invite');
const { sharedPath, isText } = require('./folder-sync');
const { diffText } = require('./vendor/open-collaboration-yjs/text-diff');
const { YjsTextDocumentSync } = require('./vendor/open-collaboration-yjs/yjs-text-sync');

const PENDING_JOIN = 'inkwell.live.pendingJoin';
const normalize = text => (text.includes('\r') ? text.replace(/\r\n?/gu, '\n') : text);

function gitUserName(cwd) {
  return new Promise(resolve => {
    execFile('git', ['config', '--get', 'user.name'], { cwd, timeout: 2000 }, (error, stdout) => resolve(error ? '' : stdout.trim()));
  });
}

async function liveProjectId(root) {
  try { return JSON.parse(await fsp.readFile(path.join(root, '.inkwell', 'live', 'meta.json'), 'utf8')).projectId; }
  catch { return undefined; }
}

async function isEmptyFolder(root) {
  const entries = await fsp.readdir(root);
  return entries.every(name => name === '.DS_Store' || name === 'Thumbs.db');
}

/** Keeps one open text document in step with its shared text, and draws co-authors' cursors in it. */
class EditorBinding {
  constructor(document, ytext, onError) {
    this.document = document;
    this.ytext = ytext;
    this.sync = new YjsTextDocumentSync(ytext, {
      getText: () => document.getText(),
      getEol: () => (document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n'),
      applyChanges: async changes => {
        if (document.isClosed) return false;
        const edit = new vscode.WorkspaceEdit();
        for (const change of changes) {
          edit.replace(document.uri, new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)), change.text);
        }
        // VS Code refuses the edit if the document changed after it was computed; the sync then retries.
        return vscode.workspace.applyEdit(edit);
      },
    }, { onError });
  }

  changed(event) {
    if (event.contentChanges.length === 0) { this.sync.refresh(); return; }
    const eol = this.document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    this.sync.onDidChangeContent(event.contentChanges.map(change => ({
      start: change.rangeOffset, end: change.rangeOffset + change.rangeLength, text: change.text.replace(/\r\n|\r|\n/gu, eol),
    })));
  }

  dispose() { this.sync.dispose(); }
}

class LiveController {
  /**
   * @param host.getProject `() => project | undefined`, the selected Inkwell project
   * @param host.output an OutputChannel
   * @param host.changed `() => void`, called when the live state changes
   */
  constructor(context, host) {
    this.context = context;
    this.host = host;
    this.session = undefined;
    this.bindings = new Map(); // document uri -> EditorBinding
    this.decorations = new Map(); // color -> { caret, selection }
    this.status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 4);
    this.status.command = 'inkwell.live.menu';
    this.disposables = [this.status];
    const command = (name, action) => this.disposables.push(vscode.commands.registerCommand(name, async (...args) => {
      try { await action(...args); }
      catch (error) {
        this.log(String(error.stack || error));
        void vscode.window.showErrorMessage(`Inkwell live editing: ${error.message || error}`);
      }
    }));
    command('inkwell.live.host', () => this.startHosting());
    command('inkwell.live.join', () => this.join());
    command('inkwell.live.copyInvite', () => this.copyInvite());
    command('inkwell.live.stop', () => this.stop(true));
    command('inkwell.live.menu', () => this.menu());
    this.render();
  }

  log(line) { this.host.output.appendLine(line); }

  config(root) { return vscode.workspace.getConfiguration('inkwell.live', root); }

  async displayName(root) {
    return this.config(root).get('name') || await gitUserName(root.fsPath) || require('node:os').userInfo().username;
  }

  /** What the sidebar shows. */
  info() {
    const session = this.session;
    if (!session) return { state: 'off' };
    return {
      state: session.state, detail: session.detail || '', peers: session.peers(),
      role: session.invite ? 'host' : 'guest', reachableOutside: Boolean(session.mapping),
    };
  }

  render() {
    const info = this.info();
    const count = info.peers?.length || 0;
    const texts = {
      off: '$(broadcast) Live: off',
      hosting: `$(broadcast) Live: hosting${count ? ` · ${count}` : ''}`,
      connecting: '$(sync~spin) Live: connecting',
      connected: `$(broadcast) Live: with ${info.detail || 'host'}${count > 1 ? ` +${count - 1}` : ''}`,
      reconnecting: '$(debug-disconnect) Live: reconnecting',
      unreachable: '$(debug-disconnect) Live: host unreachable',
      stopped: '$(broadcast) Live: off',
    };
    this.status.text = texts[info.state] || texts.off;
    this.status.tooltip = info.peers?.length ? `Co-authors here: ${info.peers.join(', ')}` : 'Inkwell live editing';
    // Show the item only while live; the Inkwell panel starts and joins sessions.
    if (this.session) this.status.show(); else this.status.hide();
    this.host.changed();
  }

  async menu() {
    const items = this.session
      ? [
        ...(this.session.invite ? [{ label: '$(copy) Copy invite', id: 'copy' }] : []),
        { label: '$(debug-stop) Stop live editing', id: 'stop' },
      ]
      : [{ label: '$(broadcast) Write together (host)', id: 'host' }, { label: '$(plug) Join with an invite', id: 'join' }];
    const choice = await vscode.window.showQuickPick(items, { title: 'Inkwell live editing' });
    if (choice?.id === 'copy') await this.copyInvite();
    else if (choice?.id === 'stop') await this.stop(true);
    else if (choice?.id === 'host') await vscode.commands.executeCommand('inkwell.live.host');
    else if (choice?.id === 'join') await vscode.commands.executeCommand('inkwell.live.join');
  }

  projectRoot() {
    const project = this.host.getProject();
    if (!project) throw new Error('Open an Inkwell project first.');
    if (project.root.scheme !== 'file') throw new Error('Live editing needs a project on this computer.');
    return project.root;
  }

  async startHosting() {
    if (this.session) throw new Error('Live editing is already on. Stop it first.');
    const root = this.projectRoot();
    const session = this.createSession(root, await this.displayName(root));
    try {
      await session.host({ port: this.config(root).get('port', 47100), forwardPort: this.config(root).get('forwardPort', true) });
    } catch (error) {
      await this.stop(false);
      throw error;
    }
    this.attachWorkspace(session, root);
    await vscode.env.clipboard.writeText(session.invite);
    const reach = session.mapping
      ? 'Co-authors on other networks can reach you through your router.'
      : 'Co-authors on your local network can join. Others may not reach you: your router did not open a port.';
    const choice = await vscode.window.showInformationMessage(
      `Live editing is on, and the invite is copied. Send it to your co-authors privately. ${reach}`,
      'Copy invite again', 'Stop');
    if (choice === 'Copy invite again') await this.copyInvite();
    else if (choice === 'Stop') await this.stop(true);
  }

  async copyInvite() {
    if (!this.session?.invite) throw new Error('Only the host has an invite. Start live editing first.');
    await vscode.env.clipboard.writeText(this.session.invite);
    void vscode.window.showInformationMessage('Invite copied. Anyone with it can edit this project until you stop live editing.');
  }

  async join() {
    if (this.session) throw new Error('Live editing is already on. Stop it first.');
    const text = await vscode.window.showInputBox({
      title: 'Join live editing', prompt: 'Paste the invite your co-author sent you.', password: true, ignoreFocusOut: true,
      validateInput: value => { try { parseInvite(value); return undefined; } catch (error) { return error.message; } },
    });
    if (!text) return;
    const invite = parseInvite(text);
    // A copy of this project that already shares its history joins in place.
    const candidates = [...(vscode.workspace.workspaceFolders || []).map(folder => folder.uri), ...(this.host.projectRoots?.() || [])];
    for (const root of candidates) {
      if (root.scheme === 'file' && await liveProjectId(root.fsPath) === invite.projectId) return this.connect(root, invite);
    }
    const picked = await vscode.window.showOpenDialog({
      title: 'Choose an empty folder for the shared project', openLabel: 'Join here',
      canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
    });
    if (!picked?.length) return;
    const target = picked[0];
    if (!(await isEmptyFolder(target.fsPath)) && await liveProjectId(target.fsPath) !== invite.projectId) {
      throw new Error('That folder is not empty. The first join copies the project from the host into an empty folder.');
    }
    if ((vscode.workspace.workspaceFolders || []).some(folder => folder.uri.fsPath === target.fsPath)) return this.connect(target, invite);
    // Opening the folder restarts the extension; the join continues there.
    await this.context.globalState.update(PENDING_JOIN, { invite: text, folder: target.fsPath, at: Date.now() });
    await vscode.commands.executeCommand('vscode.openFolder', target, { forceNewWindow: false });
  }

  /** Continues a join that opened its folder. */
  async resumePendingJoin() {
    const pending = this.context.globalState.get(PENDING_JOIN);
    if (!pending) return;
    const folder = (vscode.workspace.workspaceFolders || []).find(item => item.uri.fsPath === pending.folder);
    if (!folder) {
      if (Date.now() - pending.at > 10 * 60 * 1000) await this.context.globalState.update(PENDING_JOIN, undefined);
      return;
    }
    await this.context.globalState.update(PENDING_JOIN, undefined);
    try { await this.connect(folder.uri, parseInvite(pending.invite)); }
    catch (error) {
      this.log(String(error.stack || error));
      void vscode.window.showErrorMessage(`Inkwell live editing: ${error.message || error}`);
    }
  }

  async connect(root, invite) {
    const session = this.createSession(root, await this.displayName(root));
    try {
      await session.join(invite);
    } catch (error) {
      await this.stop(false);
      if (error instanceof FolderNotEmptyError) throw new Error(error.message);
      throw error;
    }
    this.attachWorkspace(session, root);
    if (session.state === 'unreachable') {
      void vscode.window.showWarningMessage(
        `Inkwell cannot reach ${invite.hostName || 'the host'} yet and keeps trying. ` +
        'If it never connects, the host may be on another network: ask a co-author on your network to host, or use a VPN you share.');
    }
  }

  createSession(root, name) {
    const session = new LiveSession({
      root: root.fsPath, name, log: line => this.log(line),
      trash: file => vscode.workspace.fs.delete(vscode.Uri.file(file), { useTrash: true }),
    });
    this.session = session;
    session.on('state', () => this.render());
    session.on('peers', () => { this.render(); this.renderCursors(); });
    return session;
  }

  /** Connects open editors, file events and cursors to a running session. */
  attachWorkspace(session, root) {
    const rel = uri => {
      if (uri.scheme !== 'file') return undefined;
      const relative = path.relative(root.fsPath, uri.fsPath).split(path.sep).join('/');
      return relative.startsWith('..') || path.isAbsolute(relative) ? undefined : sharedPath(relative);
    };
    const files = session.folder.files;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '**/*'));
    const changed = uri => { const r = rel(uri); if (r) void session.folder.diskChanged(r); };
    const deleted = uri => {
      const r = rel(uri);
      if (!r) return;
      if (files.has(r)) void session.folder.diskDeleted(r);
      else for (const key of [...files.keys()]) if (key.startsWith(`${r}/`)) void session.folder.diskDeleted(key);
    };
    const bind = async document => {
      const r = rel(document.uri);
      const key = document.uri.toString();
      if (!r || !isText(r) || document.isClosed || this.session !== session) return;
      let entry = files.get(r);
      if (!(entry instanceof Y.Text)) {
        await session.folder.diskChanged(r);
        entry = files.get(r);
      }
      if (!(entry instanceof Y.Text) || document.isClosed || this.session !== session) return;
      const existing = this.bindings.get(key);
      if (existing?.ytext === entry) return;
      existing?.dispose();
      if (document.isDirty && normalize(document.getText()) !== entry.toString()) {
        // Unsaved edits made before joining count as this author's edits.
        const changes = diffText(entry.toString(), normalize(document.getText()));
        session.doc.transact(() => {
          for (let i = changes.length - 1; i >= 0; i--) {
            const change = changes[i];
            if (change.end > change.start) entry.delete(change.start, change.end - change.start);
            if (change.text) entry.insert(change.start, change.text);
          }
        });
      }
      session.folder.own(r);
      this.bindings.set(key, new EditorBinding(document, entry, error => this.log(`Live editing (${r}): ${error.message || error}`)));
      this.renderCursors();
    };
    const unbind = document => {
      const key = document.uri.toString();
      const binding = this.bindings.get(key);
      if (!binding) return;
      binding.dispose();
      this.bindings.delete(key);
      const r = rel(document.uri);
      if (r) session.folder.release(r);
    };
    const filesObserver = event => {
      for (const key of event.changes.keys.keys()) {
        for (const document of vscode.workspace.textDocuments) {
          if (rel(document.uri) !== key) continue;
          if (files.get(key) instanceof Y.Text) void bind(document);
          else unbind(document);
        }
      }
    };
    files.observe(filesObserver);
    let cursorTimer;
    const publishCursor = () => {
      clearTimeout(cursorTimer);
      cursorTimer = setTimeout(() => {
        const editor = vscode.window.activeTextEditor;
        const binding = editor && this.bindings.get(editor.document.uri.toString());
        if (!binding || !session.awareness) { session.awareness?.setLocalStateField('cursor', null); return; }
        const offset = position => binding.sync.normalizedOffset(editor.document.offsetAt(position));
        session.awareness.setLocalStateField('cursor', {
          path: rel(editor.document.uri), anchor: offset(editor.selection.anchor), head: offset(editor.selection.active),
        });
      }, 60);
    };
    const awarenessChanged = () => this.renderCursors();
    session.awareness.on('change', awarenessChanged);
    this.workspaceDisposables = [
      watcher,
      watcher.onDidCreate(changed), watcher.onDidChange(changed), watcher.onDidDelete(deleted),
      vscode.workspace.onDidOpenTextDocument(document => void bind(document)),
      vscode.workspace.onDidCloseTextDocument(unbind),
      vscode.workspace.onDidChangeTextDocument(event => {
        this.bindings.get(event.document.uri.toString())?.changed(event);
        publishCursor();
      }),
      vscode.workspace.onDidSaveTextDocument(document => { const r = rel(document.uri); if (r) session.folder.saved(r, document.getText()); }),
      vscode.window.onDidChangeTextEditorSelection(publishCursor),
      vscode.window.onDidChangeActiveTextEditor(publishCursor),
      vscode.window.onDidChangeVisibleTextEditors(() => this.renderCursors()),
      { dispose: () => { clearTimeout(cursorTimer); files.unobserve(filesObserver); session.awareness?.off('change', awarenessChanged); } },
    ];
    for (const document of vscode.workspace.textDocuments) void bind(document);
    publishCursor();
    this.rel = rel;
  }

  decorationFor(color) {
    let types = this.decorations.get(color);
    if (!types) {
      types = {
        caret: vscode.window.createTextEditorDecorationType({
          rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
          before: { contentText: '', border: `solid 1px ${color}`, margin: '0 -1px 0 0', height: '100%' },
        }),
        selection: vscode.window.createTextEditorDecorationType({ backgroundColor: `${color}40`, rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed }),
      };
      this.decorations.set(color, types);
    }
    return types;
  }

  renderCursors() {
    const session = this.session;
    const byColor = new Map();
    for (const color of this.decorations.keys()) byColor.set(color, { carets: [], selections: [] });
    if (session?.awareness && this.rel) {
      for (const editor of vscode.window.visibleTextEditors) {
        const binding = this.bindings.get(editor.document.uri.toString());
        const r = this.rel(editor.document.uri);
        if (!binding || !r) continue;
        for (const [id, state] of session.awareness.getStates()) {
          if (id === session.doc.clientID || state.cursor?.path !== r || !state.user) continue;
          const color = /^#[0-9a-f]{6}$/iu.test(state.user.color) ? state.user.color : '#888888';
          this.decorationFor(color);
          if (!byColor.has(color)) byColor.set(color, { carets: [], selections: [] });
          const entry = byColor.get(color);
          const position = offset => editor.document.positionAt(binding.sync.editorOffset(Number(offset) || 0));
          const head = position(state.cursor.head);
          const anchor = position(state.cursor.anchor);
          entry.carets.push({ editor, option: {
            range: new vscode.Range(head, head),
            hoverMessage: String(state.user.name || 'Co-author'),
            renderOptions: { after: { contentText: ` ${String(state.user.name || '').slice(0, 24)} `, color: '#ffffff', backgroundColor: color, fontWeight: '600', margin: '0 0 0 2px', textDecoration: 'none; font-size: 0.75em; border-radius: 2px;' } },
          } });
          if (!head.isEqual(anchor)) entry.selections.push({ editor, option: { range: new vscode.Range(anchor, head) } });
        }
      }
    }
    for (const editor of vscode.window.visibleTextEditors) {
      for (const [color, entry] of byColor) {
        const types = this.decorationFor(color);
        editor.setDecorations(types.caret, entry.carets.filter(item => item.editor === editor).map(item => item.option));
        editor.setDecorations(types.selection, entry.selections.filter(item => item.editor === editor).map(item => item.option));
      }
    }
  }

  async stop(announce) {
    const session = this.session;
    this.session = undefined;
    for (const binding of this.bindings.values()) binding.dispose();
    this.bindings.clear();
    for (const disposable of this.workspaceDisposables || []) disposable.dispose();
    this.workspaceDisposables = [];
    this.rel = undefined;
    this.renderCursors();
    if (session) await session.stop();
    this.render();
    if (announce && session) void vscode.window.showInformationMessage('Live editing is off. Your copy keeps every edit; the next session merges new ones.');
  }

  dispose() {
    void this.stop(false);
    for (const types of this.decorations.values()) { types.caret.dispose(); types.selection.dispose(); }
    for (const disposable of this.disposables) disposable.dispose();
  }
}

module.exports = { LiveController };
