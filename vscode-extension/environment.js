'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// VS Code started from the Dock inherits a minimal PATH that lacks Homebrew, so also look where installers put Tectonic.
const COMMON_DIRECTORIES = process.platform === 'win32' ? [] : [
  '/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin', '/Library/TeX/texbin',
  path.join(os.homedir(), '.cargo', 'bin'), path.join(os.homedir(), '.local', 'bin'),
];

// Inspect PATH without starting TeX, running a shell, or installing anything.
async function findProgram(name, extraDirectories = []) {
  const suffixes = process.platform === 'win32'
    ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  const pathDirectories = (process.env.PATH || '').split(path.delimiter);
  for (const directory of [...pathDirectories, ...extraDirectories]) {
    if (!directory) continue;
    for (const suffix of suffixes) {
      const filename = path.join(directory.replace(/^"|"$/gu, ''), name + suffix);
      try {
        await fs.access(filename, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
        if ((await fs.stat(filename)).isFile()) return filename;
      } catch { /* Continue to the next directory. */ }
    }
  }
  return undefined;
}

// The full path to Tectonic, or undefined when it is not installed anywhere Inkwell looks.
function findTectonic() {
  return findProgram('tectonic', COMMON_DIRECTORIES);
}

// Tectonic is the only build engine. Its absence is the one setup problem Inkwell reports.
async function inspectEnvironment() {
  if (await findTectonic()) return { status: 'ready', missing: [], message: '' };
  return {
    status: 'missing',
    missing: ['tectonic'],
    message: 'Install Tectonic (tectonic-typesetting.github.io) to build PDFs on this computer, then check setup again.',
  };
}

module.exports = { inspectEnvironment, findTectonic };
