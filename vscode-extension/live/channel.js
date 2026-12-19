'use strict';

// An authenticated, encrypted message channel over a WebSocket.
//
// Both sides know the invite secret. The handshake proves that to each other without sending it,
// and derives a fresh key per direction for this connection. Every later frame is AES-256-GCM
// encrypted with a counter nonce, so frames cannot be read, changed, replayed or reordered.

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const PROTOCOL = 'inkwell-live/1';
const HANDSHAKE_TIMEOUT_MS = 10000;

const hmac = (secret, ...parts) => {
  const mac = crypto.createHmac('sha256', secret);
  for (const part of parts) mac.update(part);
  return mac.digest();
};

function deriveKeys(secret, serverNonce, clientNonce) {
  const salt = Buffer.concat([serverNonce, clientNonce]);
  const key = info => Buffer.from(crypto.hkdfSync('sha256', secret, salt, info, 32));
  return { clientToServer: key('inkwell client to server'), serverToClient: key('inkwell server to client') };
}

const toBuffer = data => (Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data));

class SecureChannel extends EventEmitter {
  constructor(socket, sendKey, receiveKey, peer, backlog) {
    super();
    this.socket = socket;
    this.sendKey = sendKey;
    this.receiveKey = receiveKey;
    this.peer = peer;
    this.sent = 0n;
    this.received = 0n;
    this.closed = false;
    // Frames can arrive in the same packet as the handshake's last step, before anyone listens.
    // They wait here until start().
    this.backlog = backlog;
    this.started = false;
    socket.on('message', (data, isBinary) => this.frame(data, isBinary));
    socket.on('close', () => this.finish());
    socket.on('error', () => this.close(1011, 'Socket error'));
  }

  /** Delivers frames from now on, beginning with those that arrived earlier. */
  start() {
    if (this.started) return;
    this.started = true;
    for (const [data, isBinary] of this.backlog.splice(0)) this.frame(data, isBinary);
  }

  frame(data, isBinary) {
    if (this.closed) return;
    if (!this.started) { this.backlog.push([data, isBinary]); return; }
    if (!isBinary) return this.close(1008, 'Unexpected text frame');
    let plain;
    try { plain = this.decrypt(toBuffer(data)); }
    catch { return this.close(1008, 'Frame failed authentication'); }
    this.emit('message', plain[0], plain.subarray(1));
  }

  nonce(counter) {
    const nonce = Buffer.alloc(12);
    nonce.writeBigUInt64BE(counter, 4);
    return nonce;
  }

  encrypt(plain) {
    const cipher = crypto.createCipheriv('aes-256-gcm', this.sendKey, this.nonce(this.sent++));
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([body, cipher.getAuthTag()]);
  }

  decrypt(frame) {
    if (frame.length < 16) throw new Error('Short frame');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.receiveKey, this.nonce(this.received++));
    decipher.setAuthTag(frame.subarray(frame.length - 16));
    return Buffer.concat([decipher.update(frame.subarray(0, frame.length - 16)), decipher.final()]);
  }

  /** Sends one message: a type byte and its payload. */
  send(type, payload = new Uint8Array()) {
    if (this.closed) return;
    const plain = Buffer.alloc(1 + payload.length);
    plain[0] = type;
    plain.set(payload, 1);
    this.socket.send(this.encrypt(plain), { binary: true });
  }

  close(code = 1000, reason = '') {
    if (!this.closed) {
      try { this.socket.close(code, reason); } catch { /* already closing */ }
    }
    this.finish();
  }

  finish() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
  }
}

function withTimeout(socket, promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { socket.terminate(); } catch { /* gone */ }
      reject(new Error('The connection did not complete its handshake in time.'));
    }, HANDSHAKE_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Reads handshake frames in order; frames past the handshake are kept for the channel. */
function frameReader(socket) {
  const queue = [];
  let waiter;
  let closed = false;
  const onMessage = (data, isBinary) => {
    if (waiter) { const { resolve } = waiter; waiter = undefined; resolve([data, isBinary]); }
    else queue.push([data, isBinary]);
  };
  const onClose = () => {
    closed = true;
    if (waiter) { const { reject } = waiter; waiter = undefined; reject(new Error('The connection closed during the handshake.')); }
  };
  socket.on('message', onMessage);
  socket.on('close', onClose);
  return {
    async json() {
      const [data, isBinary] = queue.length ? queue.shift() : await new Promise((resolve, reject) => {
        if (closed) reject(new Error('The connection closed during the handshake.'));
        else waiter = { resolve, reject };
      });
      if (isBinary) throw new Error('Unexpected binary frame during the handshake.');
      try { return JSON.parse(toBuffer(data).toString('utf8')); }
      catch { throw new Error('Malformed handshake frame.'); }
    },
    detach() {
      socket.off('message', onMessage);
      socket.off('close', onClose);
      return queue.splice(0);
    },
  };
}

/** Host side: authenticates a guest that opened `socket`. */
function acceptChannel(socket, secret, info) {
  socket.on('error', () => {}); // reported as a failed handshake or a closed channel
  const reader = frameReader(socket);
  return withTimeout(socket, (async () => {
    const serverNonce = crypto.randomBytes(32);
    socket.send(JSON.stringify({ protocol: PROTOCOL, nonce: serverNonce.toString('base64') }));
    const hello = await reader.json();
    const clientNonce = Buffer.from(String(hello.nonce || ''), 'base64');
    const proof = Buffer.from(String(hello.proof || ''), 'base64');
    const expected = hmac(secret, 'client', serverNonce, clientNonce);
    if (hello.protocol !== PROTOCOL || clientNonce.length !== 32 || proof.length !== expected.length ||
        !crypto.timingSafeEqual(proof, expected)) {
      socket.close(1008, 'Invalid invite');
      throw new Error('A connection with an invalid invite was refused.');
    }
    socket.send(JSON.stringify({ proof: hmac(secret, 'server', serverNonce, clientNonce).toString('base64'), info }));
    const keys = deriveKeys(secret, serverNonce, clientNonce);
    return new SecureChannel(socket, keys.serverToClient, keys.clientToServer, hello.info || {}, reader.detach());
  })());
}

/**
 * Guest side: authenticates the host behind `socket`. Call it from the socket's 'open' handler,
 * so that the host's first frame cannot be missed.
 */
function openChannel(socket, secret, info) {
  socket.on('error', () => {});
  const reader = frameReader(socket);
  return withTimeout(socket, (async () => {
    const greeting = await reader.json();
    const serverNonce = Buffer.from(String(greeting.nonce || ''), 'base64');
    if (greeting.protocol !== PROTOCOL || serverNonce.length !== 32) {
      throw new Error('The host runs an incompatible version of Inkwell live editing.');
    }
    const clientNonce = crypto.randomBytes(32);
    socket.send(JSON.stringify({
      protocol: PROTOCOL, nonce: clientNonce.toString('base64'),
      proof: hmac(secret, 'client', serverNonce, clientNonce).toString('base64'), info,
    }));
    const reply = await reader.json();
    const proof = Buffer.from(String(reply.proof || ''), 'base64');
    const expected = hmac(secret, 'server', serverNonce, clientNonce);
    if (proof.length !== expected.length || !crypto.timingSafeEqual(proof, expected)) {
      throw new Error('The host could not prove it holds this invite.');
    }
    const keys = deriveKeys(secret, serverNonce, clientNonce);
    return new SecureChannel(socket, keys.clientToServer, keys.serverToClient, reply.info || {}, reader.detach());
  })());
}

module.exports = { acceptChannel, openChannel, SecureChannel, PROTOCOL };
