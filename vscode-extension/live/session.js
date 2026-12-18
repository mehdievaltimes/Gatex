'use strict';

// A live editing session for one project folder, without any server of ours: the author who
// starts it hosts on their own machine, and co-authors connect straight to them with an invite.
// Every copy keeps the full project and the shared history, so work continues while disconnected.

const os = require('node:os');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const Y = require('yjs');
const { Awareness } = require('y-protocols/awareness');
const { WebSocket, WebSocketServer } = require('ws');
const { acceptChannel, openChannel } = require('./channel');
const { createInvite, newSecret, socketUrl } = require('./invite');
const { Hub } = require('./hub');
const { FolderSync } = require('./folder-sync');
const { Store } = require('./store');
const { mapPort } = require('./port-map');

const DEFAULT_PORT = 47100;
const MAX_MESSAGE_BYTES = 256 * 1024 * 1024;
const SAVE_DELAY_MS = 1000;
const COLORS = ['#d1495b', '#00798c', '#edae49', '#66a182', '#8d5a97', '#2e4057', '#e07a5f', '#3d5a80'];

class FolderNotEmptyError extends Error {}

/** Addresses on which co-authors may reach this computer, most useful first. */
function localAddresses() {
  const v4 = [];
  const v6 = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.internal) continue;
      if (entry.family === 'IPv4' || entry.family === 4) v4.push(entry.address);
      else if (!/^fe80:/iu.test(entry.address)) v6.push(entry.address);
    }
  }
  return [...new Set([...v4, ...v6, '127.0.0.1'])];
}

class LiveSession extends EventEmitter {
  /**
   * @param options.root absolute project folder
   * @param options.name display name shown to co-authors
   * @param options.trash `async (absolutePath) => void` for files a co-author deleted
   * @param options.log `(line) => void`
   */
  constructor({ root, name, trash, log }) {
    super();
    this.root = root;
    this.name = name || os.userInfo().username || 'Co-author';
    this.trash = trash;
    this.log = log || (() => {});
    this.store = new Store(root);
    this.state = 'stopped';
    this.stopped = false;
  }

  setState(state, detail = '') {
    this.state = state;
    this.detail = detail;
    this.emit('state', state, detail);
  }

  /** Loads the saved history, or starts one, and brings the folder in line with it. */
  async open({ projectId, guest }) {
    const saved = await this.store.load();
    this.doc = new Y.Doc();
    if (saved) {
      if (projectId && saved.projectId !== projectId) {
        throw new Error('This folder holds a different live project. Join into an empty folder instead.');
      }
      Y.applyUpdate(this.doc, saved.state, 'load');
      this.projectId = saved.projectId;
    } else {
      this.projectId = projectId || crypto.randomBytes(12).toString('base64url');
    }
    this.folder = new FolderSync(this.root, this.doc, { lastSynced: saved?.lastSynced, trash: this.trash });
    if (guest && !saved && (await this.folder.scan()).length) {
      // Copies merge only if they share history. A copy made outside live editing would
      // duplicate every paragraph, so a first join starts from the host's copy alone.
      throw new FolderNotEmptyError('Join into an empty folder: the first join copies the project from the host.');
    }
    await this.folder.reconcile();
    this.awareness = new Awareness(this.doc);
    this.awareness.setLocalStateField('user', { name: this.name, color: COLORS[this.doc.clientID % COLORS.length] });
    this.hub = new Hub(this.doc, this.awareness, {
      get: hash => this.folder.blob(hash),
      put: (hash, bytes) => this.folder.putBlob(hash, bytes),
    });
    this.hub.on('error', error => this.log(`Live editing: ${error.message}`));
    this.hub.on('attached', () => this.emitPeers());
    this.hub.on('detached', () => this.emitPeers());
    this.hub.on('synced', () => { for (const hash of this.folder.missingBlobs()) this.hub.want(hash); });
    this.folder.on('want', hash => this.hub.want(hash));
    this.folder.on('error', error => this.log(`Live editing: ${error.message}`));
    this.awareness.on('change', () => this.emitPeers());
    const save = () => this.scheduleSave();
    this.doc.on('update', save);
    this.folder.on('written', save);
    this.folder.on('removed', save);
    await this.save();
  }

  /** Co-authors currently present, by name. */
  peers() {
    const names = [];
    for (const [id, state] of this.awareness?.getStates() || []) {
      if (id !== this.doc.clientID && state.user?.name) names.push(state.user.name);
    }
    return names;
  }

  emitPeers() { this.emit('peers', this.peers()); }

  scheduleSave() {
    if (this.saveTimer || this.stopped) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      this.save().catch(error => this.log(`Live editing could not save its state: ${error.message}`));
    }, SAVE_DELAY_MS);
  }

  async save() {
    await this.store.save(this.projectId, this.doc, this.folder.snapshot());
  }

  /** Starts hosting. Resolves to the invite co-authors need. */
  async host({ port = DEFAULT_PORT, forwardPort = true } = {}) {
    await this.open({});
    this.secret = newSecret();
    this.server = await this.listen(port);
    const listening = this.server.address().port;
    this.server.on('connection', socket => {
      acceptChannel(socket, this.secret, { name: this.name, projectId: this.projectId })
        .then(channel => {
          this.log(`${channel.peer.name || 'A co-author'} joined.`);
          this.hub.attach(channel);
        })
        .catch(error => {
          // A guest tries every address at once and drops the slower connections mid-handshake.
          if (!/closed during the handshake/u.test(error.message)) this.log(`Live editing: ${error.message}`);
        });
    });
    const endpoints = localAddresses().map(host => ({ host, port: listening }));
    if (forwardPort) {
      const lan = endpoints.find(endpoint => !endpoint.host.includes(':') && endpoint.host !== '127.0.0.1');
      this.mapping = lan && await mapPort(listening, lan.host, this.log);
      if (this.mapping) endpoints.unshift(this.mapping.endpoint);
    }
    this.endpoints = endpoints;
    this.invite = createInvite({ endpoints, secret: this.secret, projectId: this.projectId, hostName: this.name });
    this.setState('hosting');
    return this.invite;
  }

  listen(port) {
    const attempt = (host, wanted) => new Promise((resolve, reject) => {
      const server = new WebSocketServer({ host, port: wanted, maxPayload: MAX_MESSAGE_BYTES });
      server.once('listening', () => resolve(server));
      server.once('error', error => { server.close(); reject(error); });
    });
    return attempt('::', port)
      .catch(error => (error.code === 'EADDRINUSE' ? attempt('::', 0) : Promise.reject(error)))
      .catch(error => (error.code === 'EADDRINUSE' ? Promise.reject(error) : attempt('0.0.0.0', port)
        .catch(inner => (inner.code === 'EADDRINUSE' ? attempt('0.0.0.0', 0) : Promise.reject(inner)))));
  }

  /** Joins the session an invite describes, and keeps reconnecting until stopped. */
  async join(invite) {
    this.joinInvite = invite;
    await this.open({ projectId: invite.projectId, guest: true });
    this.setState('connecting', invite.hostName);
    const first = await this.connect();
    if (!first && !this.stopped) this.retry();
    return first;
  }

  async connect() {
    const invite = this.joinInvite;
    const sockets = [];
    const attempt = endpoint => new Promise((resolve, reject) => {
      const socket = new WebSocket(socketUrl(endpoint), { handshakeTimeout: 5000, maxPayload: MAX_MESSAGE_BYTES });
      sockets.push(socket);
      socket.on('error', () => {}); // a failed attempt only rejects below
      socket.once('error', reject);
      socket.once('close', () => reject(new Error('closed')));
      socket.once('open', () => {
        openChannel(socket, invite.secret, { name: this.name, projectId: invite.projectId }).then(resolve, reject);
      });
    });
    let channel;
    try { channel = await Promise.any(invite.endpoints.map(attempt)); }
    catch {
      this.setState('unreachable', invite.hostName);
      return false;
    }
    for (const socket of sockets) if (socket !== channel.socket) socket.terminate();
    if (this.stopped) { channel.close(); return false; }
    if (channel.peer.projectId && channel.peer.projectId !== this.projectId) {
      channel.close();
      throw new Error('The host is sharing a different project.');
    }
    this.channel = channel;
    channel.on('close', () => {
      if (this.stopped) return;
      this.setState('reconnecting', invite.hostName);
      this.retry();
    });
    this.hub.attach(channel);
    this.setState('connected', channel.peer.name || invite.hostName);
    return true;
  }

  retry(delay = 2000) {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(async () => {
      if (this.stopped) return;
      try {
        if (!(await this.connect())) this.retry(Math.min(delay * 2, 30000));
      } catch (error) {
        this.log(`Live editing: ${error.message}`);
        this.setState('stopped', error.message);
      }
    }, delay);
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.saveTimer);
    this.hub?.dispose();
    if (this.server) {
      for (const client of this.server.clients) client.terminate();
      await new Promise(resolve => this.server.close(() => resolve()));
    }
    await this.mapping?.release();
    if (this.folder) {
      await this.folder.idle();
      await this.save().catch(error => this.log(`Live editing could not save its state: ${error.message}`));
      this.folder.dispose();
    }
    this.awareness?.destroy();
    this.doc?.destroy();
    this.setState('stopped');
  }
}

module.exports = { LiveSession, FolderNotEmptyError, DEFAULT_PORT, localAddresses };
