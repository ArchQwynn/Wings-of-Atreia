'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const protocol = readFileSync(path.join(__dirname, '../protocol.js'), 'utf8');
const adapter = readFileSync(path.join(__dirname, '../vtt-adapter.js'), 'utf8');

function setup(mode = 'remote', advanced = false, storage = new Map()) {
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
    constructor(options) { super(); this.destroyed = false; this.options=options; peers.push(this); }
    recoveryCredential() {return advanced&&mode==='host'?{room:'a'.repeat(32),secret:'b'.repeat(64)}:null}
    connect() { this.conn = new Connection(); return this.conn; }
    destroy() { this.destroyed = true; if (this.conn && !this.conn.closed) this.conn.close(); this.emit('disconnected'); }
  }
  const search = mode === 'remote' ? '?mode=player&session='+(advanced?'a'.repeat(32):'gm-test') : mode === 'local' ? '?mode=player' : '';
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
      buildPlayerSnapshot: () => ({tokens: []}),
      validateMovementRequest: () => ({ok:true,accessKey:'test-access'})
    }
  };
  if(advanced){sandbox.WoARelayPeer=Peer;sandbox.crypto=require('node:crypto').webcrypto;sandbox.sessionStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}}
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

test('missing multiplayer transport gives a visible retry message instead of a hidden GM error', () => {
  const x = setup();
  delete x.sandbox.Peer;
  x.start();
  assertRetry(x, /Multiplayer transport failed to load/);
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

function approveTestConnection(x, peer, name) {
  const conn = new x.Connection(); conn.connect(); peer.emit('connection', conn);
  x.sendTo(conn, 'JOIN_REQUEST', {characterName: name, attemptId: 'attempt-' + name});
  const queue = x.get('multiplayer-join-queue');
  queue.children.at(-1).children[1].click();
  return conn;
}

test('idle broadcasts and unsynced camera changes do not send redundant scenes or revisions', () => {
  const x = setup('host'); let counter = 0, position = 1, yaw = 0, sync = false;
  x.sandbox.WoAVTTMultiplayerHooks.buildPlayerSnapshot = () => ({
    tokens: [{id:'ranger', x:position}], savedAt:String(++counter), camera:{yaw}
  });
  x.sandbox.WoAVTTMultiplayerHooks.getSceneMetadata = () => ({cameraSync:sync,gmPing:null});
  x.get('multiplayer-start-host').click(); const peer=x.peers[0]; peer.emit('open','gm');
  const conn=approveTestConnection(x,peer,'Alice'), startingCount=conn.sent.length, startingRevision=x.sandbox.WoAVTTMultiplayer.getState().revision;
  for(let i=0;i<5;i++){
    yaw++;
    x.sandbox.WoAVTTMultiplayer.publishScene({data:{}});
    x.tick(180);
  }
  assert.equal(conn.sent.length,startingCount);
  assert.equal(x.sandbox.WoAVTTMultiplayer.getState().revision,startingRevision);
  position=3;
  x.sandbox.WoAVTTMultiplayer.publishScene({data:{}});x.tick(180);
  assert.equal(conn.sent.filter(m=>m.type==='STATE_SNAPSHOT').length,2);
  sync=true;
  x.sandbox.WoAVTTMultiplayer.publishScene({data:{}});x.tick(180);
  assert.equal(conn.sent.filter(m=>m.type==='STATE_SNAPSHOT').at(-1).payload.cameraSync,true);
});

test('large Unicode and escaped descriptions split into valid bounded protocol packets', () => {
  const x=setup('host');
  const description=('龍"\\').repeat(19000);
  x.sandbox.WoAVTTMultiplayerHooks.buildPlayerSnapshot=()=>({tokens:[{id:'ranger',description}]});
  x.get('multiplayer-start-host').click();const peer=x.peers[0];peer.emit('open','gm');
  const conn=approveTestConnection(x,peer,'Alice');
  const meta=conn.sent.find(m=>m.type==='STATE_SNAPSHOT').payload;
  const chunks=conn.sent.filter(m=>m.type==='STATE_UPDATE');
  assert.equal(meta.total,chunks.length);
  assert.ok(chunks.length>1);
  for(const packet of chunks)assert.equal(x.sandbox.WoAMultiplayerFoundation.validateMessage(packet).ok,true);
  const serialized=chunks.map(m=>m.payload.data).join('');
  assert.equal(meta.byteLength,new TextEncoder().encode(serialized).length);
  assert.equal(JSON.parse(serialized).tokens[0].description,description);
});

test('oversized scenes report a failure once rather than flood the player with errors', () => {
  const x=setup('host'); const large='a'.repeat(2600001);
  x.sandbox.WoAVTTMultiplayerHooks.buildPlayerSnapshot=()=>({tokens:[{id:'ranger',description:large}]});
  x.get('multiplayer-start-host').click();const peer=x.peers[0];peer.emit('open','gm');
  const conn=approveTestConnection(x,peer,'Alice');
  assert.equal(conn.sent.filter(m=>m.type==='ERROR').length,1);
  assert.match(x.get('multiplayer-status').textContent,/could not be sent/);
  x.sandbox.WoAVTTMultiplayer.publishScene({data:{}});x.tick(180);
  assert.equal(conn.sent.filter(m=>m.type==='ERROR').length,1);
});

test('camera sync and GM ping metadata arrive on the actual scene message; obsolete revisions are ignored', () => {
  const x=setup(), {conn}=x.open();
  x.sendTo(conn,'JOIN_ACCEPTED',{},2);
  const gmPing={x:1,y:2,startedAt:10,expiresAt:1000};
  const serialized='{"tokens":[]}';
  x.sendTo(conn,'STATE_SNAPSHOT',{transferId:'camera',total:1,byteLength:serialized.length,cameraSync:true,gmPing},2);
  x.sendTo(conn,'STATE_UPDATE',{transferId:'camera',index:0,total:1,data:serialized},2);
  assert.equal(x.received.length,1);
  assert.equal(x.received[0].cameraSync,true);
  assert.equal(x.received[0].gmPing.x,1);
  x.sendTo(conn,'STATE_SNAPSHOT',{transferId:'stale',total:1},1);
  x.sendTo(conn,'STATE_UPDATE',{transferId:'stale',index:0,total:1,data:serialized},1);
  assert.equal(x.received.length,1);
});

test('initial scene application failure keeps the player out of a false connected state', () => {
  const x=setup(), {peer,conn}=x.open();
  x.sandbox.WoAVTTMultiplayerHooks.receiveRemoteScene=()=>false;
  x.initialScene(conn);
  assertRetry(x,/Scene validation failed/);
  assert.equal(peer.destroyed,true);
});

test('approved connection identity cannot be silently replaced by a duplicate join', () => {
  const x=setup('host');
  x.sandbox.WoAVTTMultiplayerHooks.buildPlayerSnapshot=name=>({tokens:[],identity:{playerName:name}});
  x.get('multiplayer-start-host').click(); const peer=x.peers[0];peer.emit('open','gm');
  const conn=approveTestConnection(x,peer,'Alice');
  x.sendTo(conn,'JOIN_REQUEST',{characterName:'Different Name'});
  assert.equal(x.sandbox.WoAVTTMultiplayer.getState().pendingPlayers,0);
  assert.equal(x.sandbox.WoAVTTMultiplayer.getState().connectedPlayers,1);
  x.sendTo(conn,'STATE_SNAPSHOT_REQUEST');
  assert.equal(JSON.parse(conn.sent.filter(m=>m.type==='STATE_UPDATE').at(-1).payload.data).identity.playerName,'Alice');
});

test('round cancellation rejects all queued moves and clears pending indicators', () => {
  const x=setup('host');const cleared=[];
  x.sandbox.WoAVTTMultiplayerHooks.clearPendingMovement=id=>cleared.push(id);
  x.get('multiplayer-start-host').click();const peer=x.peers[0];peer.emit('open','gm');
  const conn=approveTestConnection(x,peer,'Alice');
  x.sendTo(conn,'ACTION_REQUEST',{action:'MOVE_OBJECT',objectType:'token',objectId:'ranger',requestId:'move-1',base:{x:0,y:0,z:0},proposed:{x:1,y:1,z:5}});
  assert.equal(x.sandbox.WoAVTTMultiplayer.getState().pendingMovementRequests,1);
  x.sandbox.WoAVTTMultiplayer.cancelPendingMovements('Round ended');
  assert.equal(x.sandbox.WoAVTTMultiplayer.getState().pendingMovementRequests,0);
  assert.deepEqual(cleared,['move-1']);
  assert.equal(conn.sent.at(-1).type,'ACTION_RESULT');
  assert.equal(conn.sent.at(-1).payload.ok,false);
});

test('movement approval includes exact authoritative position after sending the snapshot', () => {
  const x=setup('host');
  x.sandbox.WoAVTTMultiplayerHooks.applyApprovedMovement=()=>({ok:true,position:{x:2,y:1,z:5}});
  x.get('multiplayer-start-host').click();const peer=x.peers[0];peer.emit('open','gm');
  const conn=approveTestConnection(x,peer,'Alice');
  x.sendTo(conn,'ACTION_REQUEST',{action:'MOVE_OBJECT',objectType:'token',objectId:'ranger',requestId:'move-1',base:{x:0,y:0,z:0},proposed:{x:2,y:1,z:5}});
  x.get('multiplayer-movement-queue').children[0].children[1].click();
  assert.equal(conn.sent.at(-2).type,'STATE_UPDATE');
  assert.equal(conn.sent.at(-1).type,'ACTION_RESULT');
  assert.equal(conn.sent.at(-1).payload.position.z,5);
});

test('remote measurement is relayed only from approved players with visible endpoints, and cleared on disconnect', () => {
  const x=setup('host'), received=[];
  x.sandbox.WoAVTTMultiplayerHooks.buildPlayerSnapshot=()=>({tokens:[{id:'ranger'},{id:'other'}],assets:[]});
  x.sandbox.WoAVTTOverlayHooks={receiveSharedMeasurement:m=>received.push(m)};
  x.get('multiplayer-start-host').click();const peer=x.peers[0];peer.emit('open','gm');
  const a=approveTestConnection(x,peer,'Alice'), b=approveTestConnection(x,peer,'Bob');
  const stranger=new x.Connection();stranger.connect();peer.emit('connection',stranger);
  const m={start:{tokenId:'ranger',name:'Not needed'},end:{tokenId:'other'},complete:true,mode:'3d'};
  x.sendTo(stranger,'MEASUREMENT_UPDATE',{measurement:m});
  x.sendTo(a,'MEASUREMENT_UPDATE',{measurement:{...m,end:{tokenId:'gm-only'}}});
  assert.equal(received.length,0);
  x.sendTo(a,'MEASUREMENT_UPDATE',{measurement:m});
  assert.equal(received.length,1);
  assert.equal(received[0].start.name,undefined);
  assert.equal(b.sent.at(-1).type,'MEASUREMENT_UPDATE');
  assert.equal(b.sent.at(-1).payload.measurement.mode,'3d');
  a.close();
  assert.equal(received.at(-1),null);
  assert.equal(b.sent.at(-1).payload.measurement,null);
});

test('scene synchronization errors remain visible after admission and clear on a good snapshot',()=>{
  const x=setup(), {conn}=x.open();x.initialScene(conn);
  x.sendTo(conn,'ERROR',{message:'Scene exceeds the transfer limit.'});
  const warning=x.get('remote-sync-warning');
  assert.equal(warning.hidden,false);
  assert.match(warning.textContent,/transfer limit/);
  x.sendTo(conn,'STATE_SNAPSHOT',{transferId:'next',total:1},2);
  x.sendTo(conn,'STATE_UPDATE',{transferId:'next',index:0,total:1,data:'{"tokens":[]}'},2);
  assert.equal(warning.hidden,true);
});

test('a player can send a cancellation only after connecting',()=>{
 const x=setup(),{conn}=x.open(),api=x.sandbox.WoAVTTMultiplayer;
 assert.equal(api.cancelMovementRequest('move-1'),false);
 x.initialScene(conn);
 assert.equal(api.cancelMovementRequest('move-1'),true);
 assert.equal(conn.sent.at(-1).type,'ACTION_REQUEST');
 assert.equal(conn.sent.at(-1).payload.action,'CANCEL_MOVE');
 assert.equal(conn.sent.at(-1).payload.requestId,'move-1');
});
function movementPayload(requestId,objectId='ranger',extra={}){
 return {action:'MOVE_OBJECT',requestId,objectType:'token',objectId,base:{x:0,y:0,z:0},proposed:{x:1,y:2,z:5},...extra};
}
test('host validates identity and position before queueing; independent objects queue and conflicting object requests fail',()=>{
 const x=setup('host'),checks=[],previews=[],cleared=[];
 const hook=x.sandbox.WoAVTTMultiplayerHooks;
 hook.validateMovementRequest=request=>{checks.push(request);return request.objectId==='hidden'||request.playerName==='Bob'&&request.objectId==='private'?{ok:false,message:'Not assigned'}:{ok:true,accessKey:'a',position:{x:0,y:0,z:0}}};
 hook.setPendingMovement=r=>previews.push(r.requestId);hook.clearPendingMovement=id=>cleared.push(id);
 x.get('multiplayer-start-host').click();const peer=x.peers[0];peer.emit('open','gm');
 const a=approveTestConnection(x,peer,'Alice'),b=approveTestConnection(x,peer,'Bob');
 x.sendTo(b,'ACTION_REQUEST',movementPayload('spoof','private',{playerName:'Alice',accessKey:'forged'}));
 assert.equal(checks.at(-1).playerName,'Bob');assert.equal(checks.at(-1).accessKey,undefined);
 assert.equal(b.sent.at(-1).payload.ok,false);
 x.sendTo(a,'ACTION_REQUEST',movementPayload('hidden','hidden'));
 assert.equal(x.sandbox.WoAVTTMultiplayer.getState().pendingMovementRequests,0);
 x.sendTo(a,'ACTION_REQUEST',movementPayload('a'));
 x.sendTo(b,'ACTION_REQUEST',movementPayload('b'));
 assert.match(b.sent.at(-1).payload.message,/already has a pending/);
 x.sendTo(b,'ACTION_REQUEST',movementPayload('b-other','other'));
 assert.equal(x.sandbox.WoAVTTMultiplayer.getState().pendingMovementRequests,2);
 assert.deepEqual(previews,['a','b-other']);
 // Another player may not cancel Alice's request or release the reservation.
 x.sendTo(b,'ACTION_REQUEST',{action:'CANCEL_MOVE',requestId:'a'});
 assert.equal(x.sandbox.WoAVTTMultiplayer.getState().pendingMovementRequests,2);
 x.sendTo(a,'ACTION_REQUEST',{action:'CANCEL_MOVE',requestId:'a'});
 assert.equal(x.sandbox.WoAVTTMultiplayer.getState().pendingMovementRequests,1);
 assert.equal(a.sent.at(-1).payload.state,'cancelled');
 assert.deepEqual(cleared,['a']);
 x.sendTo(b,'ACTION_REQUEST',{action:'CANCEL_MOVE',requestId:'b-other'});
 assert.equal(x.sandbox.WoAVTTMultiplayer.getState().pendingMovementRequests,0);
});
test('GM scene change invalidates a queued move, clears only its indicator, and returns authoritative coordinates',()=>{
 const x=setup('host'),cleared=[];let changed=false;
 x.sandbox.WoAVTTMultiplayerHooks.validateMovementRequest=request=>changed&&request.objectId==='ranger'?{ok:false,message:'The GM moved this object.',position:{x:3,y:4,z:15}}:{ok:true,accessKey:'a'};
 x.sandbox.WoAVTTMultiplayerHooks.clearPendingMovement=id=>cleared.push(id);
 x.get('multiplayer-start-host').click();const peer=x.peers[0];peer.emit('open','gm');
 const a=approveTestConnection(x,peer,'Alice'),b=approveTestConnection(x,peer,'Bob');
 x.sendTo(a,'ACTION_REQUEST',movementPayload('a'));
 x.sendTo(b,'ACTION_REQUEST',movementPayload('b','other'));
 changed=true;x.sandbox.WoAVTTMultiplayer.publishScene({data:{}});x.tick(180);
 assert.equal(x.sandbox.WoAVTTMultiplayer.getState().pendingMovementRequests,1);
 assert.deepEqual(cleared,['a']);
 const result=a.sent.filter(m=>m.type==='ACTION_RESULT').at(-1).payload;
 assert.equal(result.state,'invalidated');assert.equal(result.position.z,15);
 assert.equal(b.sent.filter(m=>m.type==='ACTION_RESULT').length,0);
});
test('approval versus cancellation is resolved once by the GM, and stale queue buttons cannot apply a cancelled movement',()=>{
 const x=setup('host');let applied=0;
 x.sandbox.WoAVTTMultiplayerHooks.applyApprovedMovement=()=>{applied++;return{ok:true,position:{x:1,y:2,z:5}}};
 x.get('multiplayer-start-host').click();const peer=x.peers[0];peer.emit('open','gm');
 const a=approveTestConnection(x,peer,'Alice');
 x.sendTo(a,'ACTION_REQUEST',movementPayload('first'));
 const stale=x.get('multiplayer-movement-queue').children[0].children[1];
 x.sendTo(a,'ACTION_REQUEST',{action:'CANCEL_MOVE',requestId:'first'});
 stale.click();assert.equal(applied,0);
 x.sendTo(a,'ACTION_REQUEST',movementPayload('second'));
 x.get('multiplayer-movement-queue').children[0].children[1].click();
 x.sendTo(a,'ACTION_REQUEST',{action:'CANCEL_MOVE',requestId:'second'});
 assert.equal(applied,1);
 const outcomes=a.sent.filter(m=>m.type==='ACTION_RESULT').map(m=>m.payload.state);
 assert.equal(outcomes.join(','),'cancelled,approved');
});


// Roster state is session-local; the optional scene ACK uses the existing
// approved-player snapshot-request envelope (no relay or permission changes).
function rosterHost(){
 const x=setup('host');x.get('multiplayer-start-host').click();const peer=x.peers[0];peer.emit('open','gm');
 const request=(name,clientId,ack=true)=>{const c=new x.Connection();c.connect();peer.emit('connection',c);x.sendTo(c,'JOIN_REQUEST',{characterName:name,attemptId:'attempt-'+name,rosterClientId:clientId,rosterAck:ack});return c};
 const approve=()=>x.get('multiplayer-join-queue').children[0].children[1].click();
 const rows=()=>x.sandbox.WoAVTTMultiplayer.getState().players;
 const ready=c=>x.sendTo(c,'STATE_SNAPSHOT_REQUEST',{rosterAck:c.sent.filter(m=>m.type==='STATE_SNAPSHOT').at(-1).payload.transferId});
 return{x,peer,request,approve,rows,ready};
}
test('GM roster shows pending names, loading, then acknowledged connection with named disconnect',()=>{
 const {x,request,approve,rows,ready}=rosterHost(),c=request('Alice','client-alice');
 assert.equal(rows()[0].status,'pending');assert.equal(x.get('multiplayer-player-roster').children[0].children[0].textContent,'Alice');
 assert.match(x.get('multiplayer-roster-summary').textContent,/1 awaiting approval/);
 approve();assert.equal(rows()[0].status,'loading');assert.equal(x.sandbox.WoAVTTMultiplayer.getState().connectedPlayers,1);
 x.sendTo(c,'STATE_SNAPSHOT_REQUEST',{rosterAck:'bogus'});assert.equal(rows()[0].status,'loading');
 const sent=c.sent.length;ready(c);assert.equal(c.sent.length,sent);assert.equal(rows()[0].status,'connected');
 c.close();assert.equal(rows()[0].status,'disconnected');assert.equal(x.sandbox.WoAVTTMultiplayer.getState().connectedPlayers,0);
 assert.match(x.get('multiplayer-status').textContent,/Alice disconnected/);
 assert.match(x.get('multiplayer-roster-summary').textContent,/1 disconnected/);
});
test('same-tab retry updates the same roster row, still requires approval and preserves other players',()=>{
 const {x,request,approve,rows,ready}=rosterHost(),a=request('Alice','client-alice');approve();ready(a);
 const original=rows()[0].number,b=request('Bob','client-bobby');approve();ready(b);
 a.close();assert.equal(rows().find(r=>r.name==='Alice').status,'disconnected');assert.equal(rows().find(r=>r.name==='Bob').status,'connected');
 const retry=request('Alice','client-alice');assert.equal(rows().length,2);assert.equal(rows().find(r=>r.name==='Alice').number,original);
 assert.equal(rows().find(r=>r.name==='Alice').status,'pending');assert.equal(x.sandbox.WoAVTTMultiplayer.getState().connectedPlayers,1);
 approve();ready(retry);assert.equal(rows().find(r=>r.name==='Alice').status,'connected');assert.equal(rows().length,2);
 x.get('multiplayer-end-session').click();assert.equal(rows().length,0);assert.match(x.get('multiplayer-roster-summary').textContent,/Start a session/);
});
test('duplicate name and duplicated client ID never collapse simultaneous connections',()=>{
 const {request,approve,rows,ready}=rosterHost();const a=request('Same Name','client-copy');approve();ready(a);
 const b=request('Same Name','client-copy');approve();ready(b);
 assert.equal(rows().length,2);assert.notEqual(rows()[0].number,rows()[1].number);
 assert.ok(rows().every(r=>r.status==='connected'));a.close();assert.equal(rows().filter(r=>r.status==='connected').length,1);assert.equal(rows().filter(r=>r.status==='disconnected').length,1);
});
test('a rejected new join disappears, while a declined returning player stays disconnected',()=>{
 const {x,request,approve,rows,ready}=rosterHost();const a=request('Alice','client-alice');approve();ready(a);a.close();
 request('Alice','client-alice');x.get('multiplayer-join-queue').children[0].children[2].click();assert.equal(rows().length,1);assert.equal(rows()[0].status,'disconnected');
 request('Bob','client-bobby');x.get('multiplayer-join-queue').children[0].children[2].click();assert.equal(rows().length,1);
 const c=request('Charlie','client-charlie');c.close();assert.equal(rows().length,1);
});
test('older clients stay compatible and a failed initial snapshot is identified',()=>{
 const {x,request,approve,rows}=rosterHost();const legacy=request('Legacy','client-legacy',false);approve();assert.equal(rows()[0].status,'connected');
 x.sandbox.WoAVTTMultiplayerHooks.buildPlayerSnapshot=()=>null;request('Loading','client-loading');approve();
 assert.equal(rows().find(r=>r.name==='Loading').status,'scene-error');assert.equal(legacy.open,true);
});
test('player negotiates scene ACK, sends it only after successful initial scene, and preserves retry ID',()=>{
 const x=setup(),{conn}=x.open();const id=conn.sent[0].payload.rosterClientId;assert.ok(id);assert.equal(conn.sent[0].payload.rosterAck,true);
 x.sendTo(conn,'JOIN_ACCEPTED',{rosterAck:true});
 assert.equal(conn.sent.length,1);
 x.sendTo(conn,'STATE_SNAPSHOT',{transferId:'initial-ack',total:1});
 x.sendTo(conn,'STATE_UPDATE',{transferId:'initial-ack',index:0,total:1,data:'{"tokens":[]}'});
 assert.equal(conn.sent.at(-1).type,'STATE_SNAPSHOT_REQUEST');assert.equal(conn.sent.at(-1).payload.rosterAck,'initial-ack');
 conn.close();const retry=x.open();assert.equal(retry.conn.sent[0].payload.rosterClientId,id);
});

function advancedHost(storage=new Map(),resume=false){
 const x=setup('host',true,storage);x.get(resume?'multiplayer-resume-host':'multiplayer-start-host').click();const peer=x.peers[0];peer.emit('open','a'.repeat(32));
 const join=(name,token)=>{const c=new x.Connection();c.connect();peer.emit('connection',c);x.sendTo(c,'JOIN_REQUEST',{characterName:name,rosterClientId:'same-client',rosterAck:true,syncV2:true,rejoinV1:true,...(token?{rejoinToken:token}:{})});return c};
 const approve=()=>x.get('multiplayer-join-queue').children[0].children[1].click();
 const change=(key,value)=>{const el=x.get(key);el.checked=value;el.onchange()};
 return {x,peer,join,approve,change,storage};
}
const returningToken=c=>c.sent.find(m=>m.type==='JOIN_ACCEPTED')?.payload.rejoinToken;
test('verified returning identity is distinct from display name; auto approval is opt-in and join lock accepts only known returning credentials',()=>{
 const {x,join,approve,change}=advancedHost();const a=join('Alice');approve();const token=returningToken(a);assert.match(token,/^[a-f0-9]{64}$/);
 a.close();const r=join('Alice',token);assert.equal(x.sandbox.WoAVTTMultiplayer.getState().pendingPlayers,1);approve();r.close();
 change('multiplayer-auto-returning',true);change('multiplayer-allow-new',false);
 const spoof=join('Alice');assert.equal(spoof.sent.at(-1).type,'JOIN_REJECTED');
 const wrong=join('Bob',token);assert.equal(wrong.sent.at(-1).type,'JOIN_REJECTED');
 const verified=join('Alice',token);assert.equal(returningToken(verified),token);
 const duplicate=join('Alice',token);assert.equal(duplicate.sent.at(-1).type,'JOIN_REJECTED');
});
test('GM can resume room and restore policies and returning identity, revoke access and force a fresh scene',()=>{
 const storage=new Map();let h=advancedHost(storage);const a=h.join('Alice');h.approve();const token=returningToken(a);h.change('multiplayer-auto-returning',true);h.change('multiplayer-allow-new',false);
 h=advancedHost(storage,true);assert.equal(h.peer.options.resume.room,'a'.repeat(32));assert.equal(h.x.get('multiplayer-auto-returning').checked,true);assert.equal(h.x.get('multiplayer-allow-new').checked,false);
 const r=h.join('Alice',token);assert.equal(returningToken(r),token);
 const count=r.sent.filter(m=>m.type==='STATE_SNAPSHOT').length;h.x.get('multiplayer-resync-all').click();assert.equal(r.sent.filter(m=>m.type==='STATE_SNAPSHOT').length,count+1);
 const row=h.x.get('multiplayer-player-roster').children[0];row.children[3].children.find(e=>e.textContent==='Revoke access').click();
 assert.equal(r.open,false);assert.equal(r.sent.at(-1).type,'SESSION_CLOSED');
 assert.equal(h.join('Alice',token).sent.at(-1).type,'JOIN_REJECTED');
 assert.equal(h.join('New').sent.at(-1).type,'JOIN_REJECTED');
 h.x.get('multiplayer-end-session').click();assert.equal(storage.has('woa-vtt-host-recovery-v1'),false);
});
test('approved players automatically retry transient failures using the original proof, but explicit removal stops retries',()=>{
 const x=setup('remote',true),{conn}=x.open(),token='c'.repeat(64);
 x.sendTo(conn,'JOIN_ACCEPTED',{rosterAck:true,syncV2:true,rejoinToken:token});
 x.sendTo(conn,'STATE_SNAPSHOT',{transferId:'one',total:1});
 x.sendTo(conn,'STATE_UPDATE',{transferId:'one',index:0,total:1,data:'{"tokens":[],"sceneRestoreEpoch":4}'});
 assert.equal(x.sandbox.WoAVTTMultiplayer.requestMovement({requestId:'move-test'}),true);assert.equal(conn.sent.at(-1).payload.sceneEpoch,4);
 conn.emit('error',{type:'network',message:'network down'});assert.match(x.playerState.textContent,/Reconnecting automatically/);x.tick(1500);
 const retry=x.peers.at(-1);retry.emit('open','player');retry.conn.connect();assert.equal(retry.conn.sent[0].payload.rejoinToken,token);
 x.sendTo(retry.conn,'SESSION_CLOSED',{reason:'The GM revoked your access.',retainCredential:true});
 x.tick(60000);assert.equal(x.peers.length,2);assert.match(x.playerState.textContent,/revoked/);
});
test('incomplete scene transfer triggers bounded resync and a fresh scene is acknowledged',()=>{
 const x=setup('remote',true),{conn}=x.open();x.sendTo(conn,'JOIN_ACCEPTED',{rosterAck:true,syncV2:true});
 x.sendTo(conn,'STATE_SNAPSHOT',{transferId:'partial',total:2});x.sendTo(conn,'STATE_UPDATE',{transferId:'partial',index:0,total:2,data:'{'});
 x.tick(15000);assert.equal(conn.sent.at(-1).payload.resync,true);
 x.sendTo(conn,'STATE_SNAPSHOT',{transferId:'fresh',total:1},2);x.sendTo(conn,'STATE_UPDATE',{transferId:'fresh',index:0,total:1,data:'{"tokens":[]}'},2);
 assert.equal(conn.sent.at(-1).payload.rosterAck,'fresh');assert.equal(x.received.length,1);assert.equal(x.classes.has('player-join-gate'),false);
 x.sendTo(conn,'STATE_SNAPSHOT',{transferId:'next',total:1},3);x.sendTo(conn,'STATE_UPDATE',{transferId:'next',index:0,total:1,data:'{"tokens":[]}'},3);
 assert.equal(conn.sent.at(-1).payload.rosterAck,'next');
});
test('stale scene epoch and replayed movement cannot enter queue; reconnect carries replay history',()=>{
 const h=advancedHost();const a=h.join('Alice');h.approve();const token=returningToken(a);
 h.x.sandbox.WoAVTTMultiplayerHooks.getSceneEpoch=()=>7;
 const move={action:'MOVE_OBJECT',objectId:'ranger',objectType:'token',base:{x:0,y:0,z:0},proposed:{x:1,y:0,z:0}};
 h.x.sendTo(a,'ACTION_REQUEST',{...move,requestId:'stale',sceneEpoch:6});assert.match(a.sent.at(-1).payload.message,/Stale/);
 h.x.sendTo(a,'ACTION_REQUEST',{...move,requestId:'valid',sceneEpoch:7});assert.equal(h.x.sandbox.WoAVTTMultiplayer.getState().pendingMovementRequests,1);
 h.x.sendTo(a,'ACTION_REQUEST',{action:'CANCEL_MOVE',requestId:'valid'});
 h.x.sendTo(a,'ACTION_REQUEST',{...move,requestId:'valid',sceneEpoch:7});assert.match(a.sent.at(-1).payload.message,/already processed/);
 a.close();const r=h.join('Alice',token);h.approve();
 h.x.sendTo(r,'ACTION_REQUEST',{...move,requestId:'valid',sceneEpoch:7});assert.match(r.sent.at(-1).payload.message,/already processed/);
});
test('identical GM scene source keys skip expensive per-player snapshot construction',()=>{
 const h=advancedHost();const a=h.join('Alice');h.approve();let calls=0;h.x.sandbox.WoAVTTMultiplayerHooks.buildPlayerSnapshot=()=>{calls++;return {tokens:[]}};
 for(let i=0;i<5;i++){h.x.sandbox.WoAVTTMultiplayer.publishScene({data:{}},'key');h.x.tick(180)}
 assert.equal(calls,1);h.x.sandbox.WoAVTTMultiplayer.publishScene({data:{}},'new-key');h.x.tick(180);assert.equal(calls,2);
});

test('private scene preparation takes precedence over stale movement epoch and reveals no coordinates',()=>{
 const h=advancedHost(),a=h.join('Alice');h.approve();
 h.x.sandbox.WoAVTTSceneManager={isPreparing:()=>true};
 h.x.sandbox.WoAVTTMultiplayerHooks.getSceneEpoch=()=>7;
 h.x.sendTo(a,'ACTION_REQUEST',{action:'MOVE_OBJECT',requestId:'paused',objectId:'ranger',objectType:'token',base:{x:0,y:0,z:0},proposed:{x:1,y:0,z:0},sceneEpoch:6});
 assert.match(a.sent.at(-1).payload.message,/preparing another scene/i);assert.equal(a.sent.at(-1).payload.position,undefined);
 assert.equal(h.x.sandbox.WoAVTTMultiplayer.getState().pendingMovementRequests,0);
});
