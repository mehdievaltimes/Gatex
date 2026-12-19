'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const vscode = require('vscode');
const { findTectonic } = require('./environment');

// Errors wait for this much quiet after the last edit: the author may be mid-fix.
const QUIET_MS = 3000;
// Unsaved sources are saved after this pause, so the PDF follows the text.
const SAVE_MS = 800;
const WATCHED = new Set(['.tex', '.bib', '.sty', '.cls', '.bst', '.png', '.jpg', '.jpeg', '.pdf', '.eps']);
const IGNORED = new Set(['build', '.git', '.inkwell', 'node_modules']);
// Tectonic repeats the first error in these summaries; they say nothing new.
const NOISE = /something bad happened inside|unrecoverable error|halted on potentially-recoverable error/u;

function inside(root, uri) {
  if (uri.scheme !== root.scheme || uri.authority !== root.authority) return undefined;
  const relative = path.posix.relative(root.path, uri.path);
  if (!relative || relative.startsWith('../') || relative === '..') return undefined;
  return relative;
}

// Read Tectonic's "error: file:line: message" lines. Unlocated errors fall back to the root source.
function parseErrors(text) {
  const errors = [];
  for (const line of text.split(/\r?\n/u)) {
    const located = /^error: (.+?):(\d+): (.+)$/u.exec(line);
    if (located) errors.push({ file: located[1], line: Number(located[2]), message: located[3].trim() });
    else if (line.startsWith('error: ') && !NOISE.test(line)) errors.push({ message: line.slice(7).trim() });
  }
  const seen = new Set();
  return errors.filter(item => {
    const id = `${item.file}:${item.line}:${item.message}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Builds the selected document with Tectonic and holds its errors until the author pauses. */
class Builder {
  constructor({ output, changed, built }) {
    this.output = output;
    this.changed = changed;
    this.built = built;
    this.project = undefined;
    this.running = undefined;
    this.again = false;
    this.lastEdit = 0;
    this.pending = undefined;
    this.state = { building: false, errors: 0, failed: false, message: '' };
    this.diagnostics = vscode.languages.createDiagnosticCollection('inkwell');
    this.saveTimers = new Map();
    this.disposables = [
      this.diagnostics,
      vscode.workspace.onDidChangeTextDocument(event => this.edited(event)),
    ];
  }

  select(project) {
    if (this.project?.source.toString() === project?.source.toString()) {
      this.project = project;
      return;
    }
    this.watcher?.dispose();
    this.diagnostics.clear();
    this.pending = undefined;
    clearTimeout(this.publishTimer);
    this.project = project;
    this.state = { building: false, errors: 0, failed: false, message: '' };
    if (!project) return;
    this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(project.root, '**/*'));
    const touched = uri => {
      const relative = this.project && inside(this.project.root, uri);
      if (!relative || relative.split('/').some(part => IGNORED.has(part))) return;
      if (WATCHED.has(path.posix.extname(relative).toLowerCase())) this.request();
    };
    this.watcher.onDidCreate(touched);
    this.watcher.onDidChange(touched);
    this.watcher.onDidDelete(touched);
  }

  edited(event) {
    if (!this.project || !event.contentChanges.length) return;
    const document = event.document;
    const relative = inside(this.project.root, document.uri);
    if (!relative || !WATCHED.has(path.posix.extname(relative).toLowerCase())) return;
    this.lastEdit = Date.now();
    if (this.pending) this.publishLater();
    // Save after a pause when VS Code is not already auto-saving this file.
    const autoSave = vscode.workspace.getConfiguration('files', document.uri).get('autoSave', 'off');
    if (autoSave !== 'off') return;
    const id = document.uri.toString();
    clearTimeout(this.saveTimers.get(id));
    this.saveTimers.set(id, setTimeout(() => {
      this.saveTimers.delete(id);
      if (document.isDirty && !document.isClosed) void document.save();
    }, SAVE_MS));
  }

  /** Coalesces bursts of saves and file events into one build. */
  request() {
    clearTimeout(this.requestTimer);
    this.requestTimer = setTimeout(() => void this.build(), 150);
  }

  async build() {
    if (!this.project) return;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const project = this.project;
    this.state = { ...this.state, building: true };
    this.changed();
    this.running = this.compile(project).finally(() => { this.running = undefined; });
    const result = await this.running;
    if (this.project !== project) return;
    this.state = { ...this.state, building: false };
    this.report(project, result);
    if (this.again) {
      this.again = false;
      return this.build();
    }
    return result;
  }

  async compile(project) {
    const root = project.root.fsPath;
    const source = path.relative(root, project.source.fsPath);
    await fs.mkdir(path.join(root, 'build'), { recursive: true });
    const args = ['--synctex', '--keep-logs', '--chatter', 'minimal', '--outdir', 'build', source];
    const program = await findTectonic();
    if (!program) {
      const text = 'error: Tectonic is not installed. Install it (tectonic-typesetting.github.io), then restart VS Code.';
      this.output.appendLine(text);
      return { code: -1, text };
    }
    this.output.appendLine(`$ ${program} ${args.join(' ')}`);
    return new Promise(resolve => {
      let text = '';
      const child = spawn(program, args, { cwd: root, shell: false, windowsHide: true });
      const take = chunk => {
        const value = chunk.toString('utf8');
        text = (text + value).slice(-65536);
        this.output.append(value);
      };
      child.stdout.on('data', take);
      child.stderr.on('data', take);
      child.once('error', error => resolve({ code: -1, text: `error: ${error.code === 'ENOENT' ? 'Tectonic is not installed or not on PATH.' : error.message}` }));
      child.once('close', code => resolve({ code, text }));
    });
  }

  report(project, { code, text }) {
    if (code === 0) {
      this.pending = undefined;
      clearTimeout(this.publishTimer);
      this.diagnostics.clear();
      this.state = { building: false, errors: 0, failed: false, message: '' };
      this.changed();
      this.built(project);
      return;
    }
    const errors = parseErrors(text);
    if (!errors.length) errors.push({ message: 'The PDF could not be built. Open the Inkwell output for details.' });
    this.pending = { project, errors };
    this.publishLater();
  }

  publishLater() {
    clearTimeout(this.publishTimer);
    const wait = Math.max(0, this.lastEdit + QUIET_MS - Date.now());
    this.publishTimer = setTimeout(() => void this.publish(), wait);
  }

  async publish() {
    const pending = this.pending;
    if (!pending || pending.project !== this.project) return;
    this.pending = undefined;
    const byFile = new Map();
    for (const error of pending.errors) {
      const uri = await this.locate(pending.project, error.file);
      const line = Math.max(0, (error.line || 1) - 1);
      const diagnostic = new vscode.Diagnostic(new vscode.Range(line, 0, line, Number.MAX_SAFE_INTEGER), error.message, vscode.DiagnosticSeverity.Error);
      diagnostic.source = 'LaTeX';
      const key = uri.toString();
      if (!byFile.has(key)) byFile.set(key, { uri, list: [] });
      byFile.get(key).list.push(diagnostic);
    }
    if (pending.project !== this.project) return;
    this.diagnostics.clear();
    for (const { uri, list } of byFile.values()) this.diagnostics.set(uri, list);
    const count = pending.errors.length;
    this.state = { building: this.state.building, errors: count, failed: true, message: count === 1 ? '1 error, underlined in red.' : `${count} errors, underlined in red.` };
    this.changed();
  }

  async locate(project, file) {
    if (file) {
      for (const candidate of [file, `${file}.tex`]) {
        const uri = vscode.Uri.joinPath(project.root, candidate);
        if (!inside(project.root, uri)) continue;
        try {
          if ((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.File) return uri;
        } catch { /* Try the next spelling. */ }
      }
    }
    return project.source;
  }

  dispose() {
    clearTimeout(this.requestTimer);
    clearTimeout(this.publishTimer);
    for (const timer of this.saveTimers.values()) clearTimeout(timer);
    this.watcher?.dispose();
    for (const disposable of this.disposables) disposable.dispose();
  }
}

module.exports = { Builder, parseErrors, QUIET_MS };
