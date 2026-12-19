'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');
const { parseProject } = require('./project');
const { createProject } = require('./create-project');
const { WritingSidebar } = require('./sidebar');
const { inspectEnvironment } = require('./environment');
const { Builder } = require('./builder');
const { PdfViewer, VIEW_TYPE } = require('./pdf-viewer');

// Live editing is bundled from live/ with its dependencies by `npm run build`.
function loadLive() {
  try { return require('./out/live').LiveController; }
  catch (error) { return error; }
}

const VIEWER = VIEW_TYPE;
const EXCLUDES = '**/{.git,.inkwell,node_modules,build,templates,.venv}/**';
// A file that starts a LaTeX document: \documentclass outside a comment.
const DOCUMENT = /^[^%\n]*\\documentclass/mu;
const MAGIC_ROOT = /^\s*%\s*!\s*tex\s+root\s*=\s*(.+?)\s*$/imu;
const same = (a, b) => a?.toString() === b?.toString();
const parent = uri => uri.with({ path: path.posix.dirname(uri.path) });

class WritingWorkspace {
  constructor(context) {
    this.context = context;
    this.disposed = false;
    this.project = undefined;
    this.projects = [];
    this.sequence = Promise.resolve();
    this.attemptedBuilds = new Set();
    // The author closed the PDF; leave it closed until they ask to build.
    this.previewClosed = false;
    this.environment = { status: 'checking', message: '' };
    this.environmentKey = undefined;
    this.output = vscode.window.createOutputChannel('Inkwell');
    this.viewer = new PdfViewer(context, this.output);
    context.subscriptions.push(this, this.output, this.viewer);
    this.builder = new Builder({
      output: this.output,
      changed: () => this.updateStatus(),
      built: project => this.enqueue(() => this.afterBuild(project)),
    });
    const action = callback => (...args) => this.enqueue(() => callback(...args), true);
    this.sidebar = new WritingSidebar(context, {
      newProject: action(() => createProject(context, this.output)),
      openFolder: action(() => this.openFolder()),
      build: action(() => this.buildSelected()),
      selectProject: action(uri => this.openProject(uri)),
      checkEnvironment: action(async () => {
        if (await this.checkEnvironment(true)) await this.present(this.project, true);
      }),
      liveHost: () => vscode.commands.executeCommand('inkwell.live.host'),
      liveJoin: () => vscode.commands.executeCommand('inkwell.live.join'),
      liveCopyInvite: () => vscode.commands.executeCommand('inkwell.live.copyInvite'),
      liveStop: () => vscode.commands.executeCommand('inkwell.live.stop'),
    });
    const LiveController = loadLive();
    if (LiveController instanceof Error) {
      this.output.appendLine(`Live editing is unavailable: ${LiveController.message}. Run npm run build in vscode-extension.`);
    } else this.live = new LiveController(context, {
      getProject: () => this.project,
      projectRoots: () => this.projects.map(item => item.root),
      output: this.output,
      changed: () => this.updateStatus(),
    });
    if (this.live) context.subscriptions.push(this.live);
  }

  updateStatus() {
    if (this.disposed) return;
    void vscode.commands.executeCommand('setContext', 'inkwell.hasProject', Boolean(this.project));
    const state = this.builder.state;
    void this.sidebar?.update({
      project: this.project && { name: this.project.settings.name || path.posix.basename(this.project.root.path), configUri: this.project.configUri },
      projects: this.projects.map(item => ({
        name: item.settings.name || vscode.workspace.asRelativePath(item.root, true),
        configUri: item.configUri,
      })),
      building: state.building,
      message: this.project && this.environment.status === 'ready' ? state.message : '',
      environment: this.environment,
      live: this.live?.info(),
    });
  }

  async refreshProjects() {
    const candidates = await vscode.workspace.findFiles('**/project.yml', EXCLUDES, 200);
    const found = await Promise.all(candidates.map(async uri => {
      try { return await this.readProject(uri); }
      catch (error) { this.output.appendLine(`${uri.fsPath}: ${error.message}`); return undefined; }
    }));
    this.projects = found.filter(Boolean).sort((a, b) => a.root.path.localeCompare(b.root.path));
    if (this.project && !this.project.loose) {
      const selected = this.projects.find(item => same(item.configUri, this.project.configUri));
      if (selected) await this.select(selected);
      else await this.select(undefined);
    }
    this.updateStatus();
  }

  async openFolder() {
    const folders = await vscode.window.showOpenDialog({
      canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
      title: 'Open a folder with your paper', openLabel: 'Open',
    });
    if (folders?.length) await vscode.commands.executeCommand('vscode.openFolder', folders[0], false);
  }

  async openProject(configUri) {
    // The sidebar supplies URIs from the discovered project list only.
    if (!this.projects.some(item => same(item.configUri, configUri))) return;
    await this.present(await this.readProject(configUri), true);
  }

  async buildSelected() {
    const project = this.project && !this.project.loose ? await this.readProject(this.project.configUri) : await this.choose(true);
    if (!project) return;
    await this.select(project);
    this.previewClosed = false;
    if (!(await this.checkEnvironment(true))) {
      await vscode.commands.executeCommand('workbench.view.extension.inkwell');
      return;
    }
    await this.builder.build();
    await this.ensurePreview();
  }

  async checkEnvironment(force = false) {
    if (!this.project) return false;
    const key = this.project.configUri.toString();
    if (!force && this.environmentKey === key) return this.environment.status === 'ready';
    this.environment = await inspectEnvironment();
    this.environmentKey = key;
    if (this.environment.status !== 'ready') this.output.appendLine(this.environment.message);
    this.updateStatus();
    return this.environment.status === 'ready';
  }

  // Serialize layout operations so they never interleave.
  enqueue(action, report = false) {
    // A click that prints nothing never reached Inkwell; a line that never gets a "running" line is stuck behind earlier work.
    if (report) this.output.appendLine('Inkwell: received a command, waiting for earlier work to finish.');
    this.sequence = this.sequence.then(async () => {
      if (this.disposed) return;
      if (!vscode.workspace.isTrusted) {
        if (report) void vscode.window.showWarningMessage('Inkwell needs this folder to be trusted. Trust it in VS Code, then try again.');
        return;
      }
      if (report) this.output.appendLine('Inkwell: running command.');
      await action();
    }).catch(error => {
      this.output.appendLine(String(error.stack || error));
      if (report) void vscode.window.showErrorMessage(`Inkwell: ${error.message || error}`);
    });
    return this.sequence;
  }

  async exists(uri) {
    try { return Boolean((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.File); }
    catch (error) {
      if (error.code === 'FileNotFound' || error.code === 'ENOENT') return false;
      throw error;
    }
  }

  async text(uri) {
    const open = vscode.workspace.textDocuments.find(document => same(document.uri, uri));
    if (open) return open.getText();
    try { return await fs.readFile(uri.fsPath, 'utf8'); } catch { return ''; }
  }

  async readProject(configUri) {
    const folder = vscode.workspace.getWorkspaceFolder(configUri);
    if (!folder) throw new Error('Open the project folder before using Inkwell.');
    const data = await vscode.workspace.fs.readFile(configUri);
    const settings = parseProject(Buffer.from(data).toString('utf8'));
    const root = parent(configUri);
    const source = vscode.Uri.joinPath(root, settings.source);
    if (!(await this.exists(source))) throw new Error(`Missing source: ${source.fsPath}`);
    return { settings, root, source, configUri, pdf: this.pdfFor(root, source) };
  }

  pdfFor(root, source) {
    return vscode.Uri.joinPath(root, 'build', path.posix.basename(source.path).replace(/\.tex$/iu, '.pdf'));
  }

  // Any .tex file that starts a document can be built; project.yml is optional.
  looseProject(source) {
    const root = parent(source);
    return {
      settings: { name: path.posix.basename(source.path, '.tex') }, root, source,
      configUri: source, pdf: this.pdfFor(root, source), loose: true,
    };
  }

  async documentFor(uri) {
    if (!uri || uri.scheme !== 'file' || path.posix.extname(uri.path).toLowerCase() !== '.tex') return undefined;
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (!folder) return undefined;
    const text = await this.text(uri);
    const magic = MAGIC_ROOT.exec(text);
    if (magic) {
      const target = vscode.Uri.joinPath(parent(uri), magic[1]);
      if (vscode.workspace.getWorkspaceFolder(target) && await this.exists(target)) return this.looseProject(target);
    }
    if (DOCUMENT.test(text)) return this.looseProject(uri);
    // A section file: use the one document beside it, or one folder up.
    for (let dir = parent(uri), steps = 0; steps < 2; dir = parent(dir), steps += 1) {
      if (!vscode.workspace.getWorkspaceFolder(dir)) break;
      const documents = await this.documentsIn(dir);
      if (documents.length === 1) return this.looseProject(documents[0]);
      if (same(dir, folder.uri)) break;
    }
    return undefined;
  }

  async documentsIn(dir) {
    let entries = [];
    try { entries = await vscode.workspace.fs.readDirectory(dir); } catch { return []; }
    const found = [];
    for (const [name, type] of entries) {
      if (!(type & vscode.FileType.File) || !name.toLowerCase().endsWith('.tex')) continue;
      const uri = vscode.Uri.joinPath(dir, name);
      if (DOCUMENT.test(await this.text(uri))) found.push(uri);
    }
    return found;
  }

  async nearest(uri) {
    const folder = uri && vscode.workspace.getWorkspaceFolder(uri);
    if (!folder) return undefined;
    let dir = parent(uri);
    while (dir.path === folder.uri.path || dir.path.startsWith(folder.uri.path.replace(/\/$/u, '') + '/')) {
      const config = vscode.Uri.joinPath(dir, 'project.yml');
      if (await this.exists(config)) return this.rooted(await this.readProject(config), uri);
      if (same(dir, folder.uri)) break;
      dir = parent(dir);
    }
    return this.documentFor(uri);
  }

  // A project can hold several documents. The file being edited builds its own root: the file named
  // by a `% !TeX root` line, the file itself when it has \documentclass, or else the project's main file.
  async rooted(project, uri) {
    if (!uri || uri.scheme !== 'file' || path.posix.extname(uri.path).toLowerCase() !== '.tex') return project;
    const inside = target => target.path.startsWith(project.root.path.replace(/\/$/u, '') + '/');
    const text = await this.text(uri);
    const magic = MAGIC_ROOT.exec(text);
    let root = project.source;
    if (magic) {
      const target = vscode.Uri.joinPath(parent(uri), magic[1]);
      if (inside(target) && await this.exists(target)) root = target;
    } else if (DOCUMENT.test(text)) {
      root = uri;
    }
    if (same(root, project.source) || !inside(root)) return project;
    return { ...project, source: root, pdf: this.pdfFor(project.root, root) };
  }

  async choose(interactive) {
    const activeUri = vscode.window.activeTextEditor?.document.uri;
    const active = await this.nearest(activeUri);
    if (active) return active;
    const saved = this.context.workspaceState.get('lastProject');
    const candidates = await vscode.workspace.findFiles('**/project.yml', EXCLUDES);
    const remembered = candidates.find(uri => vscode.workspace.asRelativePath(uri, true) === saved);
    if (remembered) return this.readProject(remembered);
    if (candidates.length === 1) return this.readProject(candidates[0]);
    if (!candidates.length) {
      const documents = [];
      for (const folder of vscode.workspace.workspaceFolders || []) documents.push(...await this.documentsIn(folder.uri));
      if (documents.length === 1) return this.looseProject(documents[0]);
      if (interactive && documents.length > 1) {
        const choice = await vscode.window.showQuickPick(documents.map(uri => ({
          label: path.posix.basename(uri.path), description: vscode.workspace.asRelativePath(parent(uri), true), uri,
        })), { title: 'Which document?', placeHolder: 'Choose the file to build' });
        return choice && this.looseProject(choice.uri);
      }
    }
    if (!interactive) return undefined;
    if (!candidates.length) {
      if (activeUri && path.posix.extname(activeUri.path).toLowerCase() === '.tex') {
        void vscode.window.showWarningMessage(`${path.posix.basename(activeUri.path)} has no \\documentclass line, so there is no document to build. Start it with \\documentclass{article}, or click New paper in Inkwell.`);
      } else await vscode.commands.executeCommand('workbench.view.extension.inkwell');
      return undefined;
    }
    const choice = await vscode.window.showQuickPick(candidates.map(uri => ({
      label: path.posix.basename(parent(uri).path), description: vscode.workspace.asRelativePath(parent(uri), true), uri,
    })), { title: 'Open a document', placeHolder: 'Choose what you want to write' });
    return choice ? this.readProject(choice.uri) : undefined;
  }

  async select(project) {
    if (project && same(this.project?.pdf, project.pdf)) {
      this.project = project;
      this.builder.select(project);
      return;
    }
    const previous = this.previewTab();
    this.project = project;
    this.builder.select(project);
    this.environmentKey = undefined;
    this.previewClosed = false;
    if (previous) await vscode.window.tabGroups.close(previous.tab, true);
    if (!project) return this.updateStatus();
    await this.context.workspaceState.update('lastProject', vscode.workspace.asRelativePath(project.configUri, true));
    this.updateStatus();
  }

  previewTab() {
    for (const group of vscode.window.tabGroups.all) {
      const tab = group.tabs.find(item => item.input instanceof vscode.TabInputCustom &&
        item.input.viewType === VIEWER && same(item.input.uri, this.project?.pdf));
      if (tab) return { group, tab };
    }
    return undefined;
  }

  async ensurePreview() {
    if (!this.project || this.previewClosed || this.previewTab()) return;
    if (!(await this.exists(this.project.pdf))) return;
    await vscode.commands.executeCommand('vscode.openWith', this.project.pdf, VIEWER, {
      viewColumn: vscode.ViewColumn.Two, preserveFocus: true, preview: false,
    });
  }

  async afterBuild(project) {
    if (!same(project.pdf, this.project?.pdf)) return;
    await this.ensurePreview();
    // Show where the author is writing, the way the PDF followed the cursor before.
    const editor = vscode.window.activeTextEditor;
    if (editor && editor.document.uri.scheme === 'file' && editor.document.languageId === 'latex') {
      await this.viewer.toPdf(project.pdf, editor.document.uri.fsPath, editor.selection.active.line + 1);
    }
  }

  async showSource(project, explicit) {
    const editor = vscode.window.activeTextEditor;
    const current = editor && await this.nearest(editor.document.uri);
    const keep = editor?.document.languageId === 'latex' && same(current?.pdf, project.pdf);
    const document = keep ? editor.document : await vscode.workspace.openTextDocument(project.source);
    await vscode.window.showTextDocument(document, {
      viewColumn: vscode.ViewColumn.One, preserveFocus: !explicit,
      preview: false, ...(keep ? { selection: editor.selection } : {}),
    });
  }

  async open(interactive = false) {
    const project = await this.choose(interactive);
    if (project) await this.present(project, interactive);
  }

  async present(project, interactive) {
    if (!project) return;
    await this.select(project);
    if (interactive) this.previewClosed = false;
    if (!(await this.checkEnvironment())) {
      // Existing output stays viewable without Tectonic.
      await this.ensurePreview();
      await vscode.commands.executeCommand('workbench.view.extension.inkwell');
      return;
    }
    await this.showSource(project, interactive);
    if (await this.exists(project.pdf)) await this.ensurePreview();
    else if (interactive || !this.attemptedBuilds.has(project.pdf.toString())) {
      // Build a missing PDF once; later builds follow edits.
      this.attemptedBuilds.add(project.pdf.toString());
      void this.builder.build();
    }
  }

  start() {
    const sub = this.context.subscriptions;
    const command = (name, action) => sub.push(vscode.commands.registerCommand(name, (...args) => this.enqueue(() => action(...args), true)));
    command('inkwell.newProject', () => createProject(this.context, this.output));
    command('inkwell.build', () => this.buildSelected());
    sub.push(this.builder);
    sub.push(vscode.window.onDidChangeActiveTextEditor(editor => {
      if (editor?.document.languageId !== 'latex') return;
      void this.enqueue(async () => {
        const project = await this.nearest(editor.document.uri);
        if (project && !same(project.pdf, this.project?.pdf)) await this.present(project, false);
      });
    }));
    sub.push(vscode.workspace.onDidSaveTextDocument(document => {
      // Saving a new \documentclass line makes a loose file buildable.
      if (this.project || document.languageId !== 'latex') return;
      void this.enqueue(async () => {
        const project = await this.nearest(document.uri);
        if (project && !this.project) await this.present(project, false);
      });
    }));
    sub.push(vscode.window.tabGroups.onDidChangeTabs(event => {
      if (this.project && event.closed.some(tab =>
        tab.input instanceof vscode.TabInputCustom && same(tab.input.uri, this.project.pdf))) {
        this.previewClosed = true;
      }
    }));
    sub.push(vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void this.enqueue(async () => { await this.select(undefined); await this.refreshProjects(); await this.open(); });
    }));
    const projectsWatcher = vscode.workspace.createFileSystemWatcher('**/project.yml');
    const refresh = () => {
      clearTimeout(this.projectsTimer);
      this.projectsTimer = setTimeout(() => void this.enqueue(() => this.refreshProjects()), 200);
    };
    sub.push(projectsWatcher, projectsWatcher.onDidCreate(refresh), projectsWatcher.onDidChange(refresh), projectsWatcher.onDidDelete(refresh));
    this.updateStatus();
    void this.enqueue(async () => {
      await this.refreshProjects();
      await this.live?.resumePendingJoin();
      await this.open();
      if (this.project && !this.context.workspaceState.get('writingSidebarShown')) {
        await vscode.commands.executeCommand('workbench.view.extension.inkwell');
        await this.context.workspaceState.update('writingSidebarShown', true);
      }
    });
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.projectsTimer);
    this.sidebar?.dispose();
  }
}

let workspace;

function activate(context) {
  workspace = new WritingWorkspace(context);
  workspace.start();
}

// Saves the live editing history before the window closes.
function deactivate() {
  return workspace?.live?.stop(false);
}

module.exports = { activate, deactivate };
