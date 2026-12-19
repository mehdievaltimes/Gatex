'use strict';

// An invite holds everything a guest needs: where the host listens, which project it is, and the
// secret that admits the guest. Anyone with the invite can join while the session runs.

const crypto = require('node:crypto');

const PREFIX = 'inkwell-live:1:';

function newSecret() {
  return crypto.randomBytes(32);
}

const formatEndpoint = ({ host, port }) => (host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`);

function parseEndpoint(text) {
  const match = /^(?:\[([0-9A-Fa-f:.%a-z0-9-]+)\]|([0-9A-Za-z.-]+)):(\d{1,5})$/u.exec(String(text));
  if (!match) return undefined;
  const port = Number(match[3]);
  if (port < 1 || port > 65535) return undefined;
  return { host: match[1] || match[2], port };
}

/** @param endpoints `[{ host, port }]`, most preferred first */
function createInvite({ endpoints, secret, projectId, hostName }) {
  const body = {
    e: endpoints.map(formatEndpoint), s: Buffer.from(secret).toString('base64url'), id: projectId, n: hostName || '',
  };
  return PREFIX + Buffer.from(JSON.stringify(body)).toString('base64url');
}

function parseInvite(text) {
  const value = String(text || '').trim();
  if (!value.startsWith(PREFIX)) throw new Error('This is not an Inkwell live editing invite.');
  let body;
  try { body = JSON.parse(Buffer.from(value.slice(PREFIX.length), 'base64url').toString('utf8')); }
  catch { throw new Error('The invite is damaged. Ask the host to copy it again.'); }
  const secret = Buffer.from(String(body.s || ''), 'base64url');
  if (!Array.isArray(body.e) || secret.length !== 32 ||
      typeof body.id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/u.test(body.id)) {
    throw new Error('The invite is incomplete. Ask the host to copy it again.');
  }
  const endpoints = body.e.map(parseEndpoint).filter(Boolean);
  if (!endpoints.length) throw new Error('The invite lists no address to connect to.');
  return { endpoints, secret, projectId: body.id, hostName: String(body.n || '').slice(0, 80) };
}

const socketUrl = endpoint => `ws://${formatEndpoint(endpoint)}`;

module.exports = { createInvite, parseInvite, newSecret, socketUrl, formatEndpoint };
