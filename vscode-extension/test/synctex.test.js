'use strict';

// Checks SyncTeX lookups on a document Tectonic builds. Expected answers come from
// TeX Live's own `synctex edit` and `synctex view` tools on the same file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const synctex = require('../synctex');

let tectonic = true;
try { execFileSync('tectonic', ['--version']); } catch { tectonic = false; }

test('jumps between source lines and PDF positions', { skip: !tectonic && 'Tectonic is not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkwell-synctex-'));
  try {
    fs.mkdirSync(path.join(dir, 'sections'));
    fs.mkdirSync(path.join(dir, 'build'));
    fs.writeFileSync(path.join(dir, 'main.tex'), '\\documentclass{article}\n\\begin{document}\nFirst line of the paper.\n\n\\input{sections/two}\n\nThird paragraph here.\n\\newpage\nPage two text.\n\\end{document}\n');
    fs.writeFileSync(path.join(dir, 'sections', 'two.tex'), 'Second paragraph from a section file,\nwith a second source line.\n');
    execFileSync('tectonic', ['--synctex', '--chatter', 'minimal', '--outdir', 'build', 'main.tex'], { cwd: dir, stdio: 'ignore' });
    const sync = await synctex.load(path.join(dir, 'build', 'main.pdf'), dir);
    const main = fs.realpathSync(path.join(dir, 'main.tex'));
    const two = fs.realpathSync(path.join(dir, 'sections', 'two.tex'));
    const where = (page, x, y) => {
      const hit = synctex.toSource(sync, page, x, y);
      return `${path.relative(fs.realpathSync(dir), fs.realpathSync(hit.file))}:${hit.line}`;
    };
    assert.equal(where(1, 200, 136), 'main.tex:3');
    assert.equal(where(1, 150, 147), path.join('sections', 'two.tex') + ':1');
    assert.equal(where(1, 340, 147), path.join('sections', 'two.tex') + ':2');
    assert.equal(where(1, 200, 160), 'main.tex:7');
    assert.equal(where(2, 150, 136), 'main.tex:9');

    // synctex view: line 1 of two.tex is on page 1, its box from y 139.7 to 148.8.
    const spot = synctex.toPdf(sync, path.join(dir, 'sections', 'two.tex'), 1);
    assert.equal(spot.page, 1);
    assert.ok(Math.abs(spot.y - 139.7) < 0.1, `y ${spot.y}`);
    assert.ok(Math.abs(spot.y + spot.height - 148.77) < 0.1);
    assert.equal(synctex.toPdf(sync, main, 9).page, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
