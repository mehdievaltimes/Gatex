'use strict';

// Live editing core, end to end over real sockets on this machine. Run: npm test --prefix vscode-extension
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { WebSocket, WebSocketServer } = require('ws');
const { LiveSession, FolderNotEmptyError } = require('../live/session');
const { createInvite, parseInvite, newSecret } = require('../live/invite');
const { acceptChannel, openChannel } = require('../live/channel');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, what, timeout = 8000) {
  const start = Date.now();
  for (;;) {
    let ok = false;
    try { ok = await check(); } catch { ok = false; }
    if (ok) return;
    if (Date.now() - start > timeout) throw new Error(`Timed out waiting for ${what}`);
    await sleep(25);
  }
}
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'inkwell-live-'));
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (root, rel) => fs.existsSync(path.join(root, rel));
async function write(session, rel, text) {
  const file = path.join(session.root, rel);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, text);
  await session.folder.diskChanged(rel); // the VS Code file watcher does this in the extension
}
const localOnly = invite => {
  const parsed = parseInvite(invite);
  return { ...parsed, endpoints: parsed.endpoints.filter(endpoint => endpoint.host === '127.0.0.1') };
};

function makeHostFolder() {
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'sections'));
  fs.mkdirSync(path.join(root, 'figures'));
  fs.mkdirSync(path.join(root, 'build'));
  fs.writeFileSync(path.join(root, 'paper.tex'), '\\documentclass{article}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n');
  fs.writeFileSync(path.join(root, 'sections', 'intro.tex'), 'Introduction.\n\nSecond paragraph.\n');
  fs.writeFileSync(path.join(root, 'references.bib'), '@misc{a, title={A}}\n');
  fs.writeFileSync(path.join(root, 'figures', 'plot.png'), crypto.randomBytes(300000));
  fs.writeFileSync(path.join(root, 'build', 'paper.pdf'), 'not shared');
  fs.writeFileSync(path.join(root, 'paper.aux'), 'not shared');
  return root;
}

test('invites round-trip and reject damaged text', () => {
  const secret = newSecret();
  const invite = createInvite({ endpoints: [{ host: '10.0.0.2', port: 47100 }, { host: 'fd00::5', port: 47100 }], secret, projectId: 'abcdefgh12', hostName: 'Ada' });
  const parsed = parseInvite(invite);
  assert.deepEqual(parsed.endpoints, [{ host: '10.0.0.2', port: 47100 }, { host: 'fd00::5', port: 47100 }]);
  assert.equal(Buffer.compare(parsed.secret, secret), 0);
  assert.equal(parsed.projectId, 'abcdefgh12');
  assert.throws(() => parseInvite('hello'), /not an Inkwell/u);
  assert.throws(() => parseInvite(invite.slice(0, -10)), /damaged|incomplete/u);
});

test('a channel admits only holders of the secret and rejects tampered frames', async () => {
  const secret = newSecret();
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise(resolve => server.once('listening', resolve));
  const url = `ws://127.0.0.1:${server.address().port}`;
  const accepted = [];
  server.on('connection', socket => acceptChannel(socket, secret, { name: 'host' }).then(c => accepted.push(c), () => {}));
  const connect = async key => {
    const socket = new WebSocket(url);
    return new Promise((resolve, reject) => {
      socket.once('open', () => openChannel(socket, key, { name: 'guest' }).then(resolve, reject));
      socket.once('error', reject);
    });
  };
  await assert.rejects(connect(newSecret()));
  const channel = await connect(secret);
  await waitFor(() => accepted.length === 1, 'the host side');
  const received = new Promise(resolve => accepted[0].once('message', (type, payload) => resolve([type, Buffer.from(payload).toString()])));
  accepted[0].start();
  channel.start();
  channel.send(7, Buffer.from('hello'));
  assert.deepEqual(await received, [7, 'hello']);
  const closed = new Promise(resolve => accepted[0].once('close', resolve));
  channel.socket.send(Buffer.from('forged frame bytes!'), { binary: true });
  await closed;
  channel.close();
  server.close();
});

test('live session: join, edit both ways, binaries, deletes, offline merge', async () => {
  const hostRoot = makeHostFolder();
  const guestRoot = tempDir();
  const host = new LiveSession({ root: hostRoot, name: 'Host' });
  const invite = await host.host({ port: 0, forwardPort: false });
  let guest = new LiveSession({ root: guestRoot, name: 'Guest' });
  try {
    assert.equal(await guest.join(localOnly(invite)), true);

    // First join copies the shared files, and only those.
    await waitFor(() => exists(guestRoot, 'figures/plot.png') && exists(guestRoot, 'sections/intro.tex'), 'the first copy');
    assert.equal(read(guestRoot, 'paper.tex'), read(hostRoot, 'paper.tex'));
    assert.equal(Buffer.compare(fs.readFileSync(path.join(guestRoot, 'figures/plot.png')), fs.readFileSync(path.join(hostRoot, 'figures/plot.png'))), 0);
    assert.equal(exists(guestRoot, 'build/paper.pdf'), false);
    assert.equal(exists(guestRoot, 'paper.aux'), false);
    await waitFor(() => host.peers().includes('Guest') && guest.peers().includes('Host'), 'presence');

    // Concurrent edits to the same file merge.
    await Promise.all([
      write(host, 'sections/intro.tex', 'Introduction, by the host.\n\nSecond paragraph.\n'),
      write(guest, 'sections/intro.tex', 'Introduction.\n\nSecond paragraph, by the guest.\n'),
    ]);
    const merged = 'Introduction, by the host.\n\nSecond paragraph, by the guest.\n';
    await waitFor(() => read(hostRoot, 'sections/intro.tex') === merged && read(guestRoot, 'sections/intro.tex') === merged, 'a merged file on both sides');

    // New files, binaries and deletes travel.
    await write(guest, 'sections/methods.tex', 'Methods.\n');
    await write(guest, 'figures/new.png', crypto.randomBytes(5000));
    await waitFor(() => exists(hostRoot, 'sections/methods.tex') && exists(hostRoot, 'figures/new.png'), 'new files at the host');
    await fsp.rm(path.join(hostRoot, 'references.bib'));
    await host.folder.diskDeleted('references.bib');
    await waitFor(() => !exists(guestRoot, 'references.bib'), 'a delete at the guest');

    // Offline: the guest leaves; both edit; the guest returns and both edits survive.
    await guest.stop();
    await write(host, 'paper.tex', read(hostRoot, 'paper.tex').replace('\\begin{document}', '\\begin{document}\n% host offline edit'));
    fs.writeFileSync(path.join(guestRoot, 'sections/methods.tex'), 'Methods, edited while Inkwell was closed.\n');
    guest = new LiveSession({ root: guestRoot, name: 'Guest' });
    assert.equal(await guest.join(localOnly(invite)), true);
    await waitFor(() => read(guestRoot, 'paper.tex').includes('% host offline edit') &&
      read(hostRoot, 'sections/methods.tex') === 'Methods, edited while Inkwell was closed.\n', 'the offline merge');
    assert.equal(read(hostRoot, 'paper.tex'), read(guestRoot, 'paper.tex'));
  } finally {
    await guest.stop();
    await host.stop();
  }
});

test('a first join refuses a folder that already has files', async () => {
  const hostRoot = makeHostFolder();
  const host = new LiveSession({ root: hostRoot, name: 'Host' });
  const invite = await host.host({ port: 0, forwardPort: false });
  const guestRoot = tempDir();
  fs.writeFileSync(path.join(guestRoot, 'paper.tex'), 'a copy made by email');
  const guest = new LiveSession({ root: guestRoot, name: 'Guest' });
  try {
    await assert.rejects(guest.join(localOnly(invite)), FolderNotEmptyError);
  } finally {
    await guest.stop();
    await host.stop();
  }
});

test('anyone with the shared history can host the next session', async () => {
  const aRoot = makeHostFolder();
  const bRoot = tempDir();
  const a = new LiveSession({ root: aRoot, name: 'A' });
  const b = new LiveSession({ root: bRoot, name: 'B' });
  await b.join(localOnly(await a.host({ port: 0, forwardPort: false })));
  await waitFor(() => exists(bRoot, 'paper.tex'), 'the first copy');
  await b.stop();
  await a.stop();
  // Next day, B hosts and A joins its existing copy.
  const b2 = new LiveSession({ root: bRoot, name: 'B' });
  const a2 = new LiveSession({ root: aRoot, name: 'A' });
  try {
    const invite = await b2.host({ port: 0, forwardPort: false });
    await write(b2, 'sections/intro.tex', 'Rewritten by B.\n');
    assert.equal(await a2.join(localOnly(invite)), true);
    await waitFor(() => read(aRoot, 'sections/intro.tex') === 'Rewritten by B.\n', 'B\'s edit at A');
    assert.equal(read(aRoot, 'paper.tex'), read(bRoot, 'paper.tex'));
  } finally {
    await a2.stop();
    await b2.stop();
  }
});

test('the host relays edits and figures between two guests', async () => {
  const hostRoot = makeHostFolder();
  const host = new LiveSession({ root: hostRoot, name: 'Host' });
  const invite = localOnly(await host.host({ port: 0, forwardPort: false }));
  const aRoot = tempDir();
  const bRoot = tempDir();
  const a = new LiveSession({ root: aRoot, name: 'A' });
  const b = new LiveSession({ root: bRoot, name: 'B' });
  try {
    await a.join(invite);
    await b.join(invite);
    await waitFor(() => exists(aRoot, 'paper.tex') && exists(bRoot, 'paper.tex'), 'both copies');
    await waitFor(() => a.peers().includes('B') && b.peers().includes('A'), 'guests seeing each other');
    const figure = crypto.randomBytes(80000);
    await write(a, 'figures/from-a.png', figure);
    await write(a, 'sections/intro.tex', 'Edited by A.\n');
    await waitFor(() => exists(bRoot, 'figures/from-a.png') && read(bRoot, 'sections/intro.tex') === 'Edited by A.\n', 'A\'s work at B');
    assert.equal(Buffer.compare(fs.readFileSync(path.join(bRoot, 'figures/from-a.png')), figure), 0);
    await a.stop();
    await waitFor(() => !b.peers().includes('A'), 'A leaving');
  } finally {
    await a.stop();
    await b.stop();
    await host.stop();
  }
});
