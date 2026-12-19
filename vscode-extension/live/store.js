'use strict';

// Saves the shared document's history beside the project, in .inkwell/live/, so that copies keep
// one common history across sessions and can merge edits made while live editing was off.

const fsp = require('node:fs/promises');
const path = require('node:path');
const Y = require('yjs');

const FORMAT = 1;

class Store {
  constructor(root) {
    this.root = root;
    this.directory = path.join(root, '.inkwell', 'live');
  }

  async load() {
    let meta;
    try { meta = JSON.parse(await fsp.readFile(path.join(this.directory, 'meta.json'), 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return undefined;
      throw new Error(`The live editing state in ${this.directory} is unreadable: ${error.message}`);
    }
    if (meta.format !== FORMAT || typeof meta.projectId !== 'string') {
      throw new Error(`The live editing state in ${this.directory} was written by an incompatible Inkwell version.`);
    }
    const state = await fsp.readFile(path.join(this.directory, 'state.bin'));
    return { projectId: meta.projectId, lastSynced: meta.lastSynced || {}, state: new Uint8Array(state) };
  }

  async save(projectId, doc, lastSynced) {
    await fsp.mkdir(this.directory, { recursive: true });
    // Keep the state out of the author's own Git history without touching their .gitignore.
    await fsp.writeFile(path.join(this.root, '.inkwell', '.gitignore'), '*\n');
    await this.write('state.bin', Y.encodeStateAsUpdate(doc));
    await this.write('meta.json', JSON.stringify({ format: FORMAT, projectId, lastSynced }, null, 1));
  }

  async write(name, data) {
    const target = path.join(this.directory, name);
    const temporary = `${target}.${process.pid}.tmp`;
    await fsp.writeFile(temporary, data);
    await fsp.rename(temporary, target);
  }
}

module.exports = { Store };
