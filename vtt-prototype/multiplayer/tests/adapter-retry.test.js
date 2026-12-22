'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const protocol = readFileSync(path.join(__dirname, '../protocol.js'), 'utf8');
const adapter = readFileSync(path.join(__dirname, '../vtt-adapter.js'), 'utf8');

function setup(mode = 'remote') {
  let now = 0, nextTimer = 0;
  const timers = new Map(), peers = [], elements = new Map(), classes = new Set();
  const received = [], lost = [];
  function tick(ms) {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      now = timer.at; timers.delete(id); timer.fn();
    }
    now = end;
  }
  function element() {
    return {
      textContent: '', value: '', hidden: false, disabled: false, dataset: {}, children: [],
      addEventListener(type, fn) { this['on' + type] = fn; },
      replaceChildren() { this.children = []; this.textContent = ''; },
      append(...nodes) { this.children.push(...nodes); },
      focus() {},
      click() { if (!this.disabled) this.onclick?.(); }
    };
  }
  function get(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); }
  class Connection extends EventEmitter {
    constructor() { super(); this.open = false; this.closed = false; this.sent = []; }
    send(message) { this.sent.push(message); }
    connect() { this.open = true; this.emit('open'); }
    close() { this.closed = true; this.open = false; this.emit('close'); }
  }
  class Peer extends EventEmitter {
    constructor() { super(); this.destroyed = false; peers.push(this); }
    connect() { this.conn = new Connection(); return this.conn; }
    destroy() { this.destroyed = true; if (this.conn && !this.conn.closed) this.conn.close(); this.emit('disconnected'); }
  }
  const search = mode === 'remote' ? '?mode=player&session=gm-test' : mode === 'local' ? '?mode=player' : '';
  const sandbox = {
    console, URL, URLSearchParams, TextEncoder, location: {search, href: 'https://example.com/vtt/' + search},
    Peer, setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, {fn, at: now + ms}); return id; },
    clearTimeout(id) { timers.delete(id); },
    document: {
      getElementById: get, createElement: element,
      body: {classList: {toggle(name, value) { if (value) classes.add(name); else classes.delete(name); }}}
    },
    WoAVTTMultiplayerHooks: {
      receiveRemoteScene: scene => received.push(scene),
      connectionLost: () => lost.push(true),
      buildPlayerSnapshot: () => ({tokens: []})
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(protocol, sandbox);
  vm.runInContext(adapter, sandbox);
  const button = get('multiplayer-request-join'), name = get('multiplayer-display-name'), playerState = get('multiplayer-player-state');
  name.value = 'Test Character';
  function sendTo(conn, type, payload = {}, revision = 1) {
    conn.emit('data', sandbox.WoAMultiplayerFoundation.createMessage(type, payload, {hostGeneration: 1, revision}));
  }
  function start() { button.click(); return peers.at(-1); }
  function open() {
    const peer = start();
    peer.emit('open', 'player-id');
    const conn = peer.conn;
    conn.connect();
    return {peer, conn};
  }
  function initialScene(conn) {
    sendTo(conn, 'JOIN_ACCEPTED');
    sendTo(conn, 'STATE_SNAPSHOT', {transferId: 'test-transfer', total: 1});
    sendTo(conn, 'STATE_UPDATE', {transferId: 'test-transfer', index: 0, total: 1, data: '{"tokens": []}'});
  }
  return {sandbox, peers, classes, get, button, name, playerState, tick, start, open, initialScene, sendTo, received, lost, Connection};
}
function assertRetry(x, expected) {
  assert.equal(x.button.disabled, false);
  assert.equal(x.button.textContent, 'Retry Connection');
  assert.equal(x.name.disabled, false);
  assert.equal(x.name.value, 'Test Character');
  assert.equal(x.playerState.dataset.state, 'error');
  assert.match(x.playerState.textContent, expected);
  assert.equal(x.classes.has('player-join-gate'), true);
  assert.equal(x.sandbox.WoAVTTMultiplayer.getState().role, null);
}

test('a local Player Screen opens without the remote join gate', () => {
  const x = setup('local');
  assert.equal(x.classes.has('player-join-gate'), false);
  assert.equal(x.peers.length, 0);
});

test('a signaling attempt times out, destroys its peer, and retries without reloading', () => {
  const x = setup();
  const peer = x.start();
  assert.equal(x.button.disabled, true);
  x.tick(29999);
  assert.equal(x.button.disabled, true);
  x.tick(1);
  assertRetry(x, /30 seconds/);
  assert.equal(peer.destroyed, true);
  const retry = x.start();
  assert.notEqual(retry, peer);
  // An obsolete attempt's callbacks must not touch the replacement.
  peer.emit('open', 'obsolete-id');
  peer.emit('error', {type: 'network'});
  assert.equal(x.button.disabled, true);
  assert.equal(x.sandbox.WoAVTTMultiplayer.getState().role, 'player');
  assert.equal(peer.conn, undefined);
});

test('timeout also covers a peer that opens signaling but never opens a data connection', () => {
  const x = setup(), peer = x.start();
  peer.emit('open', 'player-id');
  x.tick(30000);
  assertRetry(x, /30 seconds/);
  assert.equal(peer.conn.closed, true);
  assert.equal(peer.destroyed, true);
});

test('PeerJS and data-connection errors surface a message and release the attempt', () => {
  const x = setup(), peer = x.start();
  peer.emit('error', {type: 'peer-unavailable'});
  assertRetry(x, /session could not be found/);
  const retry = x.start();
  retry.emit('open', 'player-id');
  retry.conn.emit('error', {type: 'webrtc'});
  assertRetry(x, /direct connection/);
  assert.equal(retry.destroyed, true);
});

test('missing PeerJS gives a visible retry message instead of a hidden GM error', () => {
  const x = setup();
  delete x.sandbox.Peer;
  x.start();
  assertRetry(x, /PeerJS failed to load/);
  assert.equal(x.peers.length, 0);
});

test('GM approval is not cut off by the connection timer; rejection permits same-link retry', () => {
  const x = setup(), {peer, conn} = x.open();
  assert.equal(conn.sent[0].type, 'JOIN_REQUEST');
  assert.equal(x.playerState.textContent, 'Request submitted. Waiting for the Game Master to approve you.');
  x.tick(180000);
  assert.equal(x.button.disabled, true);
  assert.equal(peer.destroyed, false);
  x.sendTo(conn, 'JOIN_REJECTED', {reason: 'The GM declined this request.'});
  assertRetry(x, /declined/);
  assert.equal(peer.destroyed, true);
  const retry = x.open();
  x.initialScene(retry.conn);
  assert.equal(x.classes.has('player-join-gate'), false);
  assert.equal(x.received.length, 1);
});

test('after approval the initial scene has a separate 45-second timeout', () => {
  const x = setup(), {peer, conn} = x.open();
  x.sendTo(conn, 'JOIN_ACCEPTED');
  x.tick(44999);
  assert.equal(x.button.disabled, true);
  x.tick(1);
  assertRetry(x, /45 seconds/);
  assert.equal(peer.destroyed, true);
});

test('successful scene loading clears the timeout and allows movement messages', () => {
  const x = setup(), {peer, conn} = x.open();
  assert.equal(x.sandbox.WoAVTTMultiplayer.requestMovement({requestId: 'a'}), false);
  x.initialScene(conn);
  assert.equal(x.classes.has('player-join-gate'), false);
  assert.equal(x.playerState.textContent, 'Connected to GM session.');
  x.tick(120000);
  assert.equal(peer.destroyed, false);
  assert.equal(x.sandbox.WoAVTTMultiplayer.requestMovement({requestId: 'a'}), true);
  assert.equal(conn.sent.at(-1).type, 'ACTION_REQUEST');
});

test('session loss reopens the join form and clears the app movement proposal exactly once', () => {
  const x = setup(), {peer, conn} = x.open();
  x.initialScene(conn);
  x.sendTo(conn, 'SESSION_CLOSED');
  assertRetry(x, /ended the session/);
  assert.equal(x.lost.length, 1);
  assert.equal(peer.destroyed, true);
  conn.emit('close');
  assert.equal(x.lost.length, 1);
  const retry = x.open();
  x.initialScene(retry.conn);
  assert.equal(x.classes.has('player-join-gate'), false);
});

test('GM startup timeout releases the host and allows starting a new session', () => {
  const x = setup('host'), button = x.get('multiplayer-start-host');
  button.click();
  const first = x.peers[0];
  x.tick(30000);
  assert.equal(first.destroyed, true);
  assert.equal(button.disabled, false);
  assert.match(x.get('multiplayer-status').textContent, /30 seconds/);
  button.click();
  const second = x.peers[1];
  second.emit('open', 'gm-new');
  first.emit('open', 'stale');
  x.tick(30000);
  assert.match(x.get('multiplayer-invite').value, /session=gm-new/);
  assert.equal(second.destroyed, false);
});

test('GM ending a session closes actual approved connections and restores the start button', () => {
  const x = setup('host'), start = x.get('multiplayer-start-host');
  start.click();
  const peer = x.peers[0]; peer.emit('open', 'gm');
  const conn = new x.Connection(); conn.connect(); peer.emit('connection', conn);
  x.sendTo(conn, 'JOIN_REQUEST', {characterName: 'Test', attemptId: 'attempt-id'});
  x.get('multiplayer-join-queue').children[0].children[1].click();
  assert.equal(x.sandbox.WoAVTTMultiplayer.getState().connectedPlayers, 1);
  x.get('multiplayer-end-session').click();
  assert.equal(conn.closed, true);
  assert.equal(conn.sent.at(-1).type, 'SESSION_CLOSED');
  assert.equal(peer.destroyed, true);
  assert.equal(start.disabled, false);
  assert.equal(x.get('multiplayer-invite').value, '');
  assert.equal(x.sandbox.WoAVTTMultiplayer.getState().connectedPlayers, 0);
});

test('players waiting for GM approval may cancel and immediately retry', () => {
  const x = setup(), {peer} = x.open(), cancel = x.get('multiplayer-cancel-join');
  assert.equal(cancel.hidden, false);
  cancel.click();
  assert.equal(peer.destroyed, true);
  assert.equal(x.button.disabled, false);
  assert.equal(x.button.textContent, 'Retry Connection');
  assert.equal(x.name.value, 'Test Character');
  assert.match(x.playerState.textContent, /cancelled/);
  assert.equal(cancel.hidden, true);
  const retry = x.open();
  x.initialScene(retry.conn);
  assert.equal(cancel.hidden, true);
  assert.equal(x.classes.has('player-join-gate'), false);
});

test('an initial scene error becomes a retryable player-facing message', () => {
  const x = setup(), {peer, conn} = x.open();
  x.sendTo(conn, 'JOIN_ACCEPTED');
  x.sendTo(conn, 'ERROR', {message: 'Scene too large.'});
  assertRetry(x, /Scene too large/);
  assert.equal(peer.destroyed, true);
});

test('peer signaling loss during an active player session returns to retry', () => {
  const x = setup(), {peer, conn} = x.open();
  x.initialScene(conn);
  peer.emit('disconnected');
  assertRetry(x, /signaling connection was lost/);
  assert.equal(x.lost.length, 1);
});
