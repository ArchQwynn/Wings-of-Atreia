(function(root){
'use strict';
// Peer-shaped transport boundary for the existing VTT adapter. Production uses
// only HTTPS/WebSockets through its own Worker, never WebRTC or a public peer broker.
const PROD="https://wings-of-atreia-realtime.zafraclark.workers.dev";
const local=['localhost','127.0.0.1'].includes(location.hostname);
const BASE=local?'http://127.0.0.1:8787':PROD;
const ROOM=/^[a-f0-9]{32}$/;
const TOKEN=/^[a-f0-9]{64}$/;
const HEARTBEAT=20000,IDLE_LIMIT=55000,HOST_RECONNECT_MS=90000;
class Events{
 constructor(){this.events=new Map();}
 on(name,fn){if(!this.events.has(name))this.events.set(name,[]);this.events.get(name).push(fn);return this;}
 emit(name,...args){for(const fn of this.events.get(name)||[])fn(...args);}
}
const err=(message,type='network')=>Object.assign(new Error(message),{type});
class Connection extends Events{
 constructor(peer,id,open=false){super();this.peer=peer;this.id=id;this.open=open;this.closed=false;}
 send(packet){if(!this.open||this.closed)throw err('The relay connection is not open.');const message={type:'data',packet};if(this.peer.role==='host')message.target=this.id;this.peer.write(message);}
 close(){if(this.closed)return;if(this.peer.role==='host'){if(this.open)try{this.peer.write({type:'drop',target:this.id})}catch{}this.peer.connections.delete(this.id);}else this.peer.shutdownSocket();this.finish();}
 finish(){if(this.closed)return;this.closed=true;this.open=false;this.emit('close');}
}
class RelayPeer extends Events{
 constructor({resume}={}){
  super();this.role=new URLSearchParams(location.search).get('mode')==='player'?'player':'host';
  this.destroyed=false;this.socket=null;this.connections=new Map();this.connection=null;this.room=null;this.secret=null;
  this.everReady=false;this.ready=false;this.reconnectStarted=0;this.reconnectTimer=null;this.heartbeat=null;this.handshakeTimer=null;this.lastReceived=0;
  this.abort=new AbortController();
  queueMicrotask(()=>{if(this.destroyed)return;if(this.role==='host'){if(resume&&ROOM.test(resume.room)&&TOKEN.test(resume.secret)){this.room=resume.room;this.secret=resume.secret;this.openSocket()}else this.create();}else this.emit('open','relay-player');});
 }
 async create(){
  try{
   const r=await fetch(BASE+'/api/vtt/rooms',{method:'POST',signal:this.abort.signal});
   if(!r.ok)throw err('The VTT room service could not create a session (HTTP '+r.status+').');
   const data=await r.json();
   if(!data.ok||!ROOM.test(data.roomId)||!TOKEN.test(data.secret))throw err('The VTT room service is unavailable or running an older version.');
   if(this.destroyed)return;
   this.room=data.roomId;this.secret=data.secret;this.openSocket();
  }catch(e){if(!this.destroyed)this.emit('error',err(e.message||'Could not reach the VTT room service.'));}
 }
 connect(room){
  if(this.role!=='player'||this.connection)throw err('A player connection already exists.');
  if(!ROOM.test(room))throw err('This is an older invitation. Ask the GM for a new VTT invitation.','peer-unavailable');
  this.room=room;this.connection=new Connection(this,'host');this.openSocket();return this.connection;
 }
 write(message){
  const ws=this.socket;
  if(!ws||ws.readyState!==WebSocket.OPEN)throw err('The relay connection is not open.');
  if(ws.bufferedAmount>96*1024*1024)throw err('The relay is congested. Reduce scene image sizes or reconnect.');
  ws.send(JSON.stringify(message));
 }
 stopHeartbeat(){if(this.heartbeat!==null)clearInterval(this.heartbeat);this.heartbeat=null;}
 clearHandshake(){if(this.handshakeTimer!==null)clearTimeout(this.handshakeTimer);this.handshakeTimer=null;}
 shutdownSocket(){
  this.stopHeartbeat();this.clearHandshake();
  const ws=this.socket;this.socket=null;this.ready=false;
  try{ws?.close()}catch{}
 }
 openSocket(){
  if(this.destroyed||!this.room)return;
  const ws=new WebSocket(BASE.replace(/^http/,'ws')+'/api/vtt/rooms/'+this.room+'/ws');
  this.socket=ws;this.ready=false;let failure=null;
  const current=()=>!this.destroyed&&this.socket===ws;
  this.clearHandshake();this.handshakeTimer=setTimeout(()=>{if(current()&&!this.ready){failure=err('Relay handshake timed out.');try{ws.close()}catch{}}},12000);
  ws.onopen=()=>{
   if(!current())return;
   const hello={type:'hello',role:this.role};if(this.role==='host')hello.secret=this.secret;
   try{this.write(hello);}catch(e){failure=e;ws.close();return;}
   this.lastReceived=Date.now();this.stopHeartbeat();
   this.heartbeat=setInterval(()=>{
    if(!current())return;
    if(Date.now()-this.lastReceived>IDLE_LIMIT){failure=err('Relay heartbeat timed out.');ws.close();return;}
    try{ws.send('ping')}catch(e){failure=e;ws.close();}
   },HEARTBEAT);
  };
  ws.onmessage=event=>{
   if(!current())return;this.lastReceived=Date.now();if(event.data==='pong')return;
   let m;try{m=JSON.parse(event.data)}catch{return;}
   if(m.type==='error'){
    failure=err(m.message||'The room service rejected this connection.',/^GM (is not connected|disconnected)/.test(m.message||'')?'host-offline':'relay');
    if(this.role==='player')this.connection?.emit('error',failure);else if(!this.everReady)this.emit('error',failure);
    try{ws.close()}catch{}return;
   }
   if(m.type==='ready'&&!this.ready&&m.role===this.role){
    this.clearHandshake();this.ready=true;this.everReady=true;this.reconnectStarted=0;
    if(this.role==='host')this.emit('open',this.room);
    else if(this.connection&&!this.connection.closed){this.connection.open=true;this.connection.emit('open');}
    return;
   }
   if(this.role==='player'&&(m.type==='host-offline'||m.type==='session-ended')){failure=err(m.type==='session-ended'?'The GM ended this session.':'The GM connection was interrupted.',m.type);this.connection?.emit('error',failure);try{ws.close()}catch{}return;}
   if(!this.ready)return;
   if(this.role==='host'){
    if(m.type==='participant'&&!this.connections.has(m.id)){
     const c=new Connection(this,m.id,true);this.connections.set(m.id,c);this.emit('connection',c);
    }else if(m.type==='participant-left'){
     const c=this.connections.get(m.id);this.connections.delete(m.id);c?.finish();
    }else if(m.type==='data')this.connections.get(m.id)?.emit('data',m.packet);
   }else if(m.type==='data')this.connection?.emit('data',m.packet);
   
  };
  ws.onerror=()=>{if(current())failure=err('Could not connect to the VTT room service. Check the internet connection and retry.');};
  ws.onclose=event=>{
   if(!current())return;this.stopHeartbeat();this.clearHandshake();this.socket=null;this.ready=false;
   if(this.role==='player'){
    if(!failure&&["Session ended","Room expired","Connection closed by GM"].includes(event.reason))failure=err(event.reason,"session-ended");
    if(failure)this.connection?.emit('error',failure);
    this.connection?.finish();return;
   }
   for(const c of this.connections.values())c.finish();this.connections.clear();
   if(event.reason==='GM reconnected'){this.emit('disconnected','replaced');return;}
   if(failure?.type==='relay'){this.emit('disconnected','terminal');return;}
   if(!this.everReady){this.emit('error',failure||err('The GM relay connection closed before the session was ready.'));return;}
   if(!this.reconnectStarted){this.reconnectStarted=Date.now();this.emit('reconnecting');}
   if(Date.now()-this.reconnectStarted<HOST_RECONNECT_MS){
    this.reconnectTimer=setTimeout(()=>{this.reconnectTimer=null;this.openSocket();},1500);
   }else this.emit('disconnected');
  };
 }
 recoveryCredential(){return this.role==='host'&&this.room&&this.secret?{room:this.room,secret:this.secret}:null;}
 destroy({endSession=true}={}){
  if(this.destroyed)return;this.destroyed=true;this.abort.abort();
  if(this.reconnectTimer!==null)clearTimeout(this.reconnectTimer);this.reconnectTimer=null;
  if(endSession&&this.role==='host'&&this.ready)try{this.write({type:'end'})}catch{}
  for(const c of this.connections.values())c.finish();this.connections.clear();
  this.connection?.finish();this.shutdownSocket();this.secret=null;
 }
}
root.WoARelayPeer=RelayPeer;
})(window);
