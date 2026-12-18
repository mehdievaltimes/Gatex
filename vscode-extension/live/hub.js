'use strict';

// Carries the shared document, presence and binary files over any number of secure channels.
// The host attaches one channel per guest and forwards what one guest sends to the others;
// a guest attaches the single channel to its host. The same code serves both.

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');
const syncProtocol = require('y-protocols/sync');
const awarenessProtocol = require('y-protocols/awareness');

const MSG = { SYNC: 0, AWARENESS: 1, BLOB_WANT: 2, BLOB_DATA: 3 };

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

class Hub extends EventEmitter {
  /**
   * @param doc the shared Y.Doc
   * @param awareness a y-protocols Awareness for `doc`
   * @param blobs `{ get(hash): Uint8Array | undefined, put(hash, bytes) }` for binary files, by SHA-256
   */
  constructor(doc, awareness, blobs) {
    super();
    this.doc = doc;
    this.awareness = awareness;
    this.blobs = blobs;
    this.channels = new Map(); // channel -> Set of awareness client ids that arrived over it
    this.missing = new Set(); // blob hashes this side wants
    this.pending = new Map(); // blob hash -> channels waiting for it
    this.onUpdate = (update, origin) => {
      const encoder = encoding.createEncoder();
      syncProtocol.writeUpdate(encoder, update);
      this.broadcast(MSG.SYNC, encoding.toUint8Array(encoder), origin);
    };
    this.onAwareness = ({ added, updated, removed }, origin) => {
      const changed = added.concat(updated, removed);
      const clients = this.channels.get(origin);
      if (clients) {
        for (const id of added.concat(updated)) clients.add(id);
        for (const id of removed) clients.delete(id);
      }
      this.broadcast(MSG.AWARENESS, awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed), origin);
    };
    doc.on('update', this.onUpdate);
    awareness.on('update', this.onAwareness);
  }

  get size() { return this.channels.size; }

  attach(channel) {
    this.channels.set(channel, new Set());
    channel.on('message', (type, payload) => {
      try { this.receive(channel, type, payload); }
      catch (error) {
        this.emit('error', error);
        channel.close(1008, 'Malformed message');
      }
    });
    channel.on('close', () => this.detach(channel));
    channel.start();
    const encoder = encoding.createEncoder();
    syncProtocol.writeSyncStep1(encoder, this.doc);
    channel.send(MSG.SYNC, encoding.toUint8Array(encoder));
    const known = [...this.awareness.getStates().keys()];
    if (known.length) channel.send(MSG.AWARENESS, awarenessProtocol.encodeAwarenessUpdate(this.awareness, known));
    for (const hash of this.missing) channel.send(MSG.BLOB_WANT, Buffer.from(hash, 'hex'));
    this.emit('attached', channel);
  }

  detach(channel) {
    const clients = this.channels.get(channel);
    if (!clients) return;
    this.channels.delete(channel);
    for (const waiting of this.pending.values()) waiting.delete(channel);
    if (clients.size) awarenessProtocol.removeAwarenessStates(this.awareness, [...clients], 'disconnect');
    this.emit('detached', channel);
  }

  broadcast(type, payload, except) {
    for (const channel of this.channels.keys()) {
      if (channel !== except) channel.send(type, payload);
    }
  }

  receive(channel, type, payload) {
    switch (type) {
      case MSG.SYNC: {
        const encoder = encoding.createEncoder();
        const kind = syncProtocol.readSyncMessage(decoding.createDecoder(payload), encoder, this.doc, channel);
        if (encoding.length(encoder) > 0) channel.send(MSG.SYNC, encoding.toUint8Array(encoder));
        if (kind === syncProtocol.messageYjsSyncStep2) this.emit('synced', channel);
        break;
      }
      case MSG.AWARENESS:
        awarenessProtocol.applyAwarenessUpdate(this.awareness, payload, channel);
        break;
      case MSG.BLOB_WANT: {
        const hash = Buffer.from(payload.subarray(0, 32)).toString('hex');
        const bytes = this.blobs.get(hash);
        if (bytes) {
          channel.send(MSG.BLOB_DATA, Buffer.concat([Buffer.from(hash, 'hex'), bytes]));
        } else {
          if (!this.pending.has(hash)) this.pending.set(hash, new Set());
          this.pending.get(hash).add(channel);
          this.want(hash);
        }
        break;
      }
      case MSG.BLOB_DATA: {
        const hash = Buffer.from(payload.subarray(0, 32)).toString('hex');
        const bytes = Buffer.from(payload.subarray(32));
        if (sha256(bytes) !== hash || (!this.missing.has(hash) && !this.pending.has(hash))) break;
        this.missing.delete(hash);
        this.blobs.put(hash, bytes);
        for (const waiting of this.pending.get(hash) || []) waiting.send(MSG.BLOB_DATA, payload);
        this.pending.delete(hash);
        this.emit('blob', hash);
        break;
      }
      default:
        throw new Error(`Unknown message type ${type}`);
    }
  }

  /** Asks every connected peer for a binary file this side lacks. */
  want(hash) {
    if (this.missing.has(hash) || this.blobs.get(hash)) return;
    this.missing.add(hash);
    this.broadcast(MSG.BLOB_WANT, Buffer.from(hash, 'hex'));
  }

  dispose() {
    this.doc.off('update', this.onUpdate);
    this.awareness.off('update', this.onAwareness);
    for (const channel of [...this.channels.keys()]) channel.close(1001, 'Session ended');
    this.channels.clear();
  }
}

module.exports = { Hub, MSG, sha256 };
