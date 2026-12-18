'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');

// Inspect PATH without starting TeX, running a shell, or installing anything.
async function findProgram(name) {
  const suffixes = process.platform === 'win32'
    ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    if (!directory) continue;
    for (const suffix of suffixes) {
      const filename = path.join(directory.replace(/^"|"$/gu, ''), name + suffix);
      try {
        await fs.access(filename, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
        if ((await fs.stat(filename)).isFile()) return filename;
      } catch { /* Continue to the next PATH entry. */ }
    }
  }
  return undefined;
}

// Tectonic is the only build engine. Its absence is the one setup problem Gatex reports.
async function inspectEnvironment() {
  if (await findProgram('tectonic')) return { status: 'ready', missing: [], message: '' };
  return {
    status: 'missing',
    missing: ['tectonic'],
    message: 'Install Tectonic (tectonic-typesetting.github.io) to build PDFs on this computer, then check setup again.',
  };
}

module.exports = { inspectEnvironment };
