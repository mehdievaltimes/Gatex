'use strict';

// Keeps a project folder and the shared Y.Doc in step.
//
// The doc holds one map, `files`, from a project-relative path to either a Y.Text (text files) or
// `{ blob, size }` (binary files, by SHA-256; their bytes travel separately, see hub.js).
// `lastSynced` remembers, per path, the hash of the file as it was when disk and doc last agreed.
// A file whose hash differs from it was changed outside live editing, and is merged in as an edit.
// Files open in an editor are owned by the editor binding: the folder sync never writes them.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const Y = require('yjs');
const { diffText } = require('./vendor/open-collaboration-yjs/text-diff');

const LOCAL = Symbol('inkwell-local-disk');
const WRITE_DELAY_MS = 150;

const IGNORED_DIRECTORIES = new Set(['.git', '.inkwell', 'build', '.vscode', 'node_modules', '.venv', '__pycache__']);
const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db']);
const IGNORED_SUFFIXES = [
  '.aux', '.log', '.synctex.gz', '.synctex', '.fdb_latexmk', '.fls', '.bbl', '.blg', '.bcf', '.run.xml',
  '.out', '.toc', '.lof', '.lot', '.xdv', '.swp', '~',
];
const TEXT_EXTENSIONS = new Set([
  '.tex', '.bib', '.sty', '.cls', '.bst', '.bbx', '.cbx', '.lbx', '.dtx', '.ins', '.ltx', '.def', '.cfg',
  '.yml', '.yaml', '.md', '.txt', '.json', '.py', '.csv', '.tsv', '.gitignore', '.gitattributes', '.latexmkrc',
]);

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const normalize = text => (text.includes('\r') ? text.replace(/\r\n?/gu, '\n') : text);

/** A safe, project-relative POSIX path that live editing shares, or undefined. */
function sharedPath(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 1024 || rel.includes('\\') || rel.includes('\0')) return undefined;
  const parts = rel.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return undefined;
  if (IGNORED_DIRECTORIES.has(parts[0]) && parts.length > 1) return undefined;
  const name = parts[parts.length - 1];
  if (IGNORED_NAMES.has(name) || IGNORED_SUFFIXES.some(suffix => name.endsWith(suffix))) return undefined;
  return rel;
}

function isText(rel) {
  const name = path.posix.basename(rel);
  const extension = path.posix.extname(name) || (name.startsWith('.') ? name : '');
  return TEXT_EXTENSIONS.has(extension.toLowerCase());
}

class FolderSync extends EventEmitter {
  /**
   * @param root absolute path of the project folder
   * @param doc the shared Y.Doc
   * @param options.lastSynced persisted `{ path: hash }`
   * @param options.trash `async (absolutePath) => void`, how to remove a file deleted by a co-author
   */
  constructor(root, doc, { lastSynced = {}, trash } = {}) {
    super();
    this.root = root;
    this.doc = doc;
    this.files = doc.getMap('files');
    this.lastSynced = new Map(Object.entries(lastSynced));
    this.trash = trash || (file => fsp.rm(file, { force: true }));
    this.owned = new Set();
    this.blobCache = new Map();
    this.timers = new Map();
    this.queues = new Map();
    this.disposed = false;
    this.observer = (events, transaction) => {
      if (transaction.origin === LOCAL) return;
      const touched = new Set();
      for (const event of events) {
        if (event.target === this.files) for (const key of event.changes.keys.keys()) touched.add(key);
        else if (event.path.length) touched.add(String(event.path[0]));
      }
      for (const rel of touched) if (sharedPath(rel)) this.schedule(rel);
    };
    this.files.observeDeep(this.observer);
  }

  absolute(rel) { return path.join(this.root, ...rel.split('/')); }

  /** Runs file operations on one path one at a time. */
  serial(rel, task) {
    const next = (this.queues.get(rel) || Promise.resolve()).then(() => (this.disposed ? undefined : task()))
      .catch(error => this.emit('error', error));
    this.queues.set(rel, next);
    next.finally(() => { if (this.queues.get(rel) === next) this.queues.delete(rel); });
    return next;
  }

  async idle() {
    while (this.timers.size || this.queues.size) {
      for (const [rel, timer] of this.timers) { clearTimeout(timer); this.timers.delete(rel); this.serial(rel, () => this.flush(rel)); }
      await Promise.all([...this.queues.values()]);
    }
  }

  async readDisk(rel) {
    try { return await fsp.readFile(this.absolute(rel)); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'EISDIR') return undefined; throw error; }
  }

  /** All shared files on disk, as project-relative paths. */
  async scan() {
    const found = [];
    const walk = async (directory, prefix) => {
      let entries;
      try { entries = await fsp.readdir(directory, { withFileTypes: true }); }
      catch { return; }
      for (const entry of entries) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (!IGNORED_DIRECTORIES.has(entry.name)) await walk(path.join(directory, entry.name), rel);
        } else if (entry.isFile() && sharedPath(rel)) found.push(rel);
      }
    };
    await walk(this.root, '');
    return found.sort();
  }

  /** Brings disk and doc together after loading saved state, after joining, or on first share. */
  async reconcile() {
    const onDisk = new Set(await this.scan());
    for (const rel of [...this.files.keys()]) {
      if (!sharedPath(rel)) continue;
      if (onDisk.has(rel)) {
        await this.serial(rel, () => this.ingest(rel));
        this.schedule(rel);
      } else if (this.lastSynced.has(rel)) {
        // Deleted here while live editing was off
        this.doc.transact(() => this.files.delete(rel), LOCAL);
        this.lastSynced.delete(rel);
      } else this.schedule(rel);
    }
    for (const rel of onDisk) {
      if (!this.files.has(rel)) await this.serial(rel, () => this.ingest(rel));
    }
    await this.idle();
  }

  /** Reports a change of a file on disk, made by anything but this sync. */
  diskChanged(rel) {
    if (sharedPath(rel) && !this.owned.has(rel)) return this.serial(rel, () => this.ingest(rel));
    return Promise.resolve();
  }

  diskDeleted(rel) {
    if (!sharedPath(rel)) return Promise.resolve();
    return this.serial(rel, async () => {
      if (await this.readDisk(rel)) return; // it is back
      this.lastSynced.delete(rel);
      if (this.files.has(rel)) this.doc.transact(() => this.files.delete(rel), LOCAL);
    });
  }

  /** Reads one file from disk into the doc. */
  async ingest(rel) {
    const bytes = await this.readDisk(rel);
    if (!bytes) return;
    const hash = sha256(bytes);
    const entry = this.files.get(rel);
    if (this.lastSynced.get(rel) === hash && entry !== undefined) return;
    if (isText(rel)) {
      if (this.owned.has(rel) && entry instanceof Y.Text) return;
      const text = normalize(bytes.toString('utf8'));
      this.doc.transact(() => {
        if (entry instanceof Y.Text) {
          const changes = diffText(entry.toString(), text);
          for (let i = changes.length - 1; i >= 0; i--) {
            const change = changes[i];
            if (change.end > change.start) entry.delete(change.start, change.end - change.start);
            if (change.text) entry.insert(change.start, change.text);
          }
        } else this.files.set(rel, new Y.Text(text));
      }, LOCAL);
    } else if (!entry || entry.blob !== hash) {
      this.blobCache.set(hash, bytes);
      this.doc.transact(() => this.files.set(rel, { blob: hash, size: bytes.length }), LOCAL);
    }
    this.lastSynced.set(rel, hash);
  }

  schedule(rel) {
    clearTimeout(this.timers.get(rel));
    this.timers.set(rel, setTimeout(() => {
      this.timers.delete(rel);
      this.serial(rel, () => this.flush(rel));
    }, WRITE_DELAY_MS));
  }

  /** Writes the doc's version of one file to disk, merging an unseen disk change first. */
  async flush(rel) {
    if (this.owned.has(rel)) return;
    let disk = await this.readDisk(rel);
    if (disk && this.lastSynced.has(rel) && sha256(disk) !== this.lastSynced.get(rel)) {
      // Changed on disk since the last sync: keep that change.
      await this.ingest(rel);
      disk = await this.readDisk(rel);
    }
    const entry = this.files.get(rel);
    if (entry === undefined) {
      if (disk && (!this.lastSynced.has(rel) || sha256(disk) === this.lastSynced.get(rel))) {
        this.lastSynced.delete(rel);
        await this.trash(this.absolute(rel));
        this.emit('removed', rel);
      }
      return;
    }
    let bytes;
    if (entry instanceof Y.Text) bytes = Buffer.from(entry.toString(), 'utf8');
    else {
      bytes = this.blob(entry.blob);
      if (!bytes) { this.emit('want', entry.blob); return; }
    }
    const hash = sha256(bytes);
    if (disk && sha256(disk) === hash) { this.lastSynced.set(rel, hash); return; }
    this.lastSynced.set(rel, hash);
    await fsp.mkdir(path.dirname(this.absolute(rel)), { recursive: true });
    await fsp.writeFile(this.absolute(rel), bytes);
    this.emit('written', rel);
  }

  /** The bytes of a binary file, from memory or from a file on disk known to hold them. */
  blob(hash) {
    const cached = this.blobCache.get(hash);
    if (cached) return cached;
    for (const [rel, entry] of this.files.entries()) {
      if (entry && entry.blob === hash && sharedPath(rel) && this.lastSynced.get(rel) === hash) {
        try {
          const bytes = fs.readFileSync(this.absolute(rel));
          if (sha256(bytes) === hash) return bytes;
        } catch { /* gone */ }
      }
    }
    return undefined;
  }

  /** Stores received bytes and writes every file that waits for them. */
  putBlob(hash, bytes) {
    this.blobCache.set(hash, bytes);
    for (const [rel, entry] of this.files.entries()) {
      if (entry && entry.blob === hash && sharedPath(rel)) this.schedule(rel);
    }
  }

  /** Hashes of binary files that neither memory nor disk can provide. */
  missingBlobs() {
    const missing = new Set();
    for (const entry of this.files.values()) {
      if (entry && typeof entry.blob === 'string' && !this.blob(entry.blob)) missing.add(entry.blob);
    }
    return missing;
  }

  own(rel) { this.owned.add(rel); }

  release(rel) {
    this.owned.delete(rel);
    if (this.files.has(rel)) this.schedule(rel);
  }

  /** Marks an editor-owned file as saved with `text`, if that matches the doc. */
  saved(rel, text) {
    const entry = this.files.get(rel);
    if (entry instanceof Y.Text && normalize(text) === entry.toString()) {
      this.lastSynced.set(rel, sha256(Buffer.from(text, 'utf8')));
    }
  }

  snapshot() { return Object.fromEntries(this.lastSynced); }

  dispose() {
    this.disposed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.files.unobserveDeep(this.observer);
  }
}

module.exports = { FolderSync, sharedPath, isText, sha256, LOCAL };
