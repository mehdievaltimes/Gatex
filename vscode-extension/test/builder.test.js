'use strict';

// Runs the builder against real Tectonic with a small stand-in for the VS Code API.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');

class Uri {
  constructor(file) { this.scheme = 'file'; this.authority = ''; this.path = file; this.fsPath = file; }
  static file(file) { return new Uri(file); }
  static joinPath(base, ...parts) { return new Uri(path.posix.join(base.path, ...parts)); }
  with({ path: file }) { return new Uri(file); }
  toString() { return `file://${this.path}`; }
}

const listeners = [];
const published = new Map();
const vscode = {
  Uri,
  FileType: { File: 1, Directory: 2 },
  DiagnosticSeverity: { Error: 0 },
  Range: class { constructor(line) { this.line = line; } },
  Diagnostic: class { constructor(range, message) { this.range = range; this.message = message; } },
  RelativePattern: class {},
  languages: {
    createDiagnosticCollection: () => ({
      set: (uri, list) => published.set(uri.path, list),
      clear: () => published.clear(),
      dispose() {},
    }),
  },
  workspace: {
    onDidChangeTextDocument: listener => { listeners.push(listener); return { dispose() {} }; },
    createFileSystemWatcher: () => ({ onDidCreate() {}, onDidChange() {}, onDidDelete() {}, dispose() {} }),
    getConfiguration: () => ({ get: () => 'afterDelay' }),
    fs: { stat: async uri => ({ type: fs.statSync(uri.fsPath).isFile() ? 1 : 2 }) },
  },
};
const load = Module._load;
Module._load = function (request, ...rest) {
  return request === 'vscode' ? vscode : load.call(this, request, ...rest);
};
const { Builder, parseErrors, QUIET_MS } = require('../builder');

let tectonic = true;
try { execFileSync('tectonic', ['--version']); } catch { tectonic = false; }

test('reads located and unlocated Tectonic errors', () => {
  const errors = parseErrors([
    'error: sections/intro:12: Undefined control sequence',
    'error: something bad happened inside XeTeX; its output follows:',
    'error: paper.tex:3: LaTeX Error: File `nope.sty\' not found.',
    'error: sections/intro:12: Undefined control sequence',
    'error: the XeTeX engine had an unrecoverable error',
    'error: halted on potentially-recoverable error as specified',
  ].join('\n'));
  assert.deepEqual(errors, [
    { file: 'sections/intro', line: 12, message: 'Undefined control sequence' },
    { file: 'paper.tex', line: 3, message: 'LaTeX Error: File `nope.sty\' not found.' },
  ]);
});

test('builds, and holds errors until the author stops typing', { skip: !tectonic && 'Tectonic is not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkwell-build-'));
  const main = path.join(dir, 'main.tex');
  fs.mkdirSync(path.join(dir, 'sections'));
  fs.writeFileSync(main, '\\documentclass{article}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n');
  fs.writeFileSync(path.join(dir, 'sections', 'intro.tex'), 'Hello.\n');
  const root = Uri.file(dir);
  const project = { root, source: Uri.file(main), pdf: Uri.file(path.join(dir, 'build', 'main.pdf')) };
  const output = { append() {}, appendLine() {} };
  let builds = 0;
  const builder = new Builder({ output, changed() {}, built: () => { builds += 1; } });
  builder.select(project);
  try {
    await builder.build();
    assert.equal(builds, 1);
    assert.ok(fs.existsSync(path.join(dir, 'build', 'main.pdf')));
    assert.ok(fs.existsSync(path.join(dir, 'build', 'main.synctex.gz')));

    // An edit in progress breaks the build: no error shows while typing continues.
    const intro = Uri.file(path.join(dir, 'sections', 'intro.tex'));
    const type = () => listeners.forEach(listener => listener({ document: { uri: intro }, contentChanges: [{}] }));
    type();
    fs.writeFileSync(intro.fsPath, 'Hello \\undefinedthing.\n');
    await builder.build();
    assert.equal(published.size, 0);
    await new Promise(resolve => setTimeout(resolve, QUIET_MS / 2));
    type();
    await new Promise(resolve => setTimeout(resolve, QUIET_MS / 2 + 300));
    assert.equal(published.size, 0, 'typing again restarts the wait');
    await new Promise(resolve => setTimeout(resolve, QUIET_MS / 2 + 200));
    assert.deepEqual([...published.keys()], [intro.path]);
    assert.equal(published.get(intro.path)[0].range.line, 0);
    assert.match(published.get(intro.path)[0].message, /Undefined control sequence/u);
    assert.equal(builder.state.errors, 1);

    // Fixing it clears the error at once.
    fs.writeFileSync(intro.fsPath, 'Hello again.\n');
    await builder.build();
    assert.equal(published.size, 0);
    assert.equal(builder.state.errors, 0);
    assert.equal(builds, 2);
  } finally {
    builder.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
