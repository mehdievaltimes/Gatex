#!/usr/bin/env node
'use strict';

// Bundles the live editing module and its libraries into vscode-extension/out/live.js, copies the
// pdf.js viewer files to out/pdfjs/, and writes every shipped library's license to
// out/THIRD-PARTY-NOTICES.txt.
const fs = require('node:fs');
const path = require('node:path');

const extensionDirectory = path.resolve(__dirname, '..', 'vscode-extension');
const out = path.join(extensionDirectory, 'out');
let esbuild;
try { esbuild = require(path.join(extensionDirectory, 'node_modules', 'esbuild')); }
catch { console.error('Inkwell build: install the build dependencies first: npm ci --prefix vscode-extension'); process.exit(1); }

const result = esbuild.buildSync({
  absWorkingDir: extensionDirectory,
  entryPoints: ['live/vscode.js'],
  outfile: path.join(out, 'live.js'),
  bundle: true, platform: 'node', target: 'node20', format: 'cjs',
  external: ['vscode', 'bufferutil', 'utf-8-validate'],
  legalComments: 'inline', metafile: true, logLevel: 'warning',
});

function mit(holder) {
  return `Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
}

// Find the package root of every bundled input and collect its license text.
const packages = new Map();
for (const input of Object.keys(result.metafile.inputs)) {
  const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//u.exec(input);
  const directory = match ? path.join(extensionDirectory, match[1]) : path.join(extensionDirectory, 'live', 'vendor', 'open-collaboration-yjs');
  if (!match && !input.startsWith('live/vendor/')) continue;
  const manifest = match ? JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')) : { name: 'open-collaboration-yjs (vendored)', license: 'MIT' };
  const id = `${manifest.name}@${manifest.version || ''}`;
  if (packages.has(id)) continue;
  const licenseFile = fs.readdirSync(directory).find(name => /^(licen[cs]e|copying)(\.|-mit|$)/iu.test(name));
  const author = typeof manifest.author === 'string' ? manifest.author : manifest.author?.name || `the ${manifest.name} authors`;
  packages.set(id, {
    name: manifest.name, version: manifest.version || '', license: manifest.license || 'see package',
    text: licenseFile ? fs.readFileSync(path.join(directory, licenseFile), 'utf8').trim()
      : /\bMIT\b/u.test(String(manifest.license)) ? `Used under the MIT License, one of the licenses its manifest offers.\n\n${mit(author)}`
        : `Licensed under ${manifest.license}; the package ships no license file.`,
  });
}
// pdf.js runs in the PDF tab's webview, so it is copied rather than bundled.
const pdfjs = path.join(extensionDirectory, 'node_modules', 'pdfjs-dist');
const pdfjsManifest = JSON.parse(fs.readFileSync(path.join(pdfjs, 'package.json'), 'utf8'));
fs.rmSync(path.join(out, 'pdfjs'), { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'pdfjs'), { recursive: true });
for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  fs.copyFileSync(path.join(pdfjs, 'legacy', 'build', name), path.join(out, 'pdfjs', name));
}
packages.set('pdfjs-dist', {
  name: 'pdfjs-dist', version: pdfjsManifest.version, license: pdfjsManifest.license,
  text: fs.readFileSync(path.join(pdfjs, 'LICENSE'), 'utf8').trim(),
});

const notices = [...packages.values()].sort((a, b) => a.name.localeCompare(b.name))
  .map(item => `${item.name} ${item.version} (${item.license})\n${'-'.repeat(72)}\n${item.text}\n`).join('\n');
fs.writeFileSync(path.join(out, 'THIRD-PARTY-NOTICES.txt'),
  `Inkwell ships the following libraries: pdf.js in out/pdfjs/, the rest bundled in out/live.js.\n\n${notices}`);
console.log(`Inkwell: out/live.js and out/pdfjs/ with ${packages.size} libraries.`);
