'use strict';

// Reads the SyncTeX file Tectonic writes beside the PDF, to jump between source and PDF.
// Coordinates come out in PDF points from the page's top-left corner, the way pdf.js draws.
const fs = require('node:fs/promises');
const { realpathSync } = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const SP_PER_BP = 65781.76;
// Compare files by their real path, so /var and /private/var name the same file.
const real = file => { try { return realpathSync(file); } catch { return path.resolve(file); } };
const RECORD = /^([[(hvkgx$])(\d+),(\d+):(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?/u;

function parse(text, base) {
  const inputs = new Map();
  let unit = 1;
  let x0 = 0;
  let y0 = 0;
  let page = 0;
  const records = [];
  const stack = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('Input:')) {
      const match = /^Input:(\d+):(.*)$/u.exec(line);
      if (match && match[2]) inputs.set(Number(match[1]), real(path.resolve(base, match[2])));
    } else if (line.startsWith('Unit:')) unit = Number(line.slice(5)) || 1;
    else if (line.startsWith('X Offset:')) x0 = Number(line.slice(9)) || 0;
    else if (line.startsWith('Y Offset:')) y0 = Number(line.slice(9)) || 0;
    else if (line.startsWith('{')) page = Number(line.slice(1));
    else if (line.startsWith(')') || line.startsWith(']')) stack.pop();
    else {
      const match = RECORD.exec(line);
      if (!match) continue;
      const [, kind, tag, number, h, v, w, ht, d] = match;
      const scale = value => Number(value || 0) * unit / SP_PER_BP;
      const record = {
        kind, page, file: inputs.get(Number(tag)), line: Number(number),
        x: scale(Number(h) + x0), y: scale(Number(v) + y0),
        width: scale(w), height: scale(ht), depth: scale(d),
        parent: stack.at(-1),
      };
      records.push(record);
      if (kind === '[' || kind === '(') stack.push(record);
    }
  }
  return { records };
}

async function load(pdfPath, base) {
  const file = pdfPath.replace(/\.pdf$/iu, '.synctex.gz');
  const data = await fs.readFile(file);
  return parse(zlib.gunzipSync(data).toString('utf8'), base);
}

/** PDF position → source { file, line }. */
function toSource(sync, page, x, y) {
  const onPage = sync.records.filter(record => record.page === page && record.file);
  // The line box under the point, tightest first.
  const lines = onPage.filter(record => record.kind === '(' &&
    x >= record.x - 2 && x <= record.x + record.width + 2 &&
    y >= record.y - record.height - 2 && y <= record.y + record.depth + 2)
    .sort((a, b) => a.width * (a.height + a.depth) - b.width * (b.height + b.depth));
  for (const box of lines) {
    // Words inside a line box carry the exact source line; take the last one at or left of x.
    const words = onPage.filter(record => record.parent === box && record.kind !== '[' && record.kind !== '(');
    const before = words.filter(record => record.x <= x + 1).sort((a, b) => b.x - a.x)[0] || words[0];
    if (before) return { file: before.file, line: before.line };
  }
  let best;
  let distance = Infinity;
  for (const record of onPage) {
    if (record.kind === '[') continue;
    const d = Math.hypot(record.x - x, record.y - y);
    if (d < distance) { best = record; distance = d; }
  }
  return best && { file: best.file, line: best.line };
}

/** Source line → PDF { page, x, y, height }, where y is the top of the line. */
function toPdf(sync, file, line) {
  const target = real(file);
  const own = sync.records.filter(record => record.file === target && record.kind !== '[');
  if (!own.length) return undefined;
  // The closest recorded line at or before the cursor; else the first after it.
  const before = own.filter(record => record.line <= line);
  const nearest = before.length ? Math.max(...before.map(record => record.line)) : Math.min(...own.map(record => record.line));
  const hits = own.filter(record => record.line === nearest)
    .sort((a, b) => a.page - b.page || a.y - b.y);
  const hit = hits[0];
  const box = hit.kind === '(' ? hit : hit.parent?.kind === '(' ? hit.parent : undefined;
  const height = box ? box.height + box.depth : 10;
  return { page: hit.page, x: box ? box.x : hit.x, y: (box ? box.y - box.height : hit.y - 8), height };
}

module.exports = { load, parse, toSource, toPdf };
