const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID,webcrypto}=require("node:crypto");
const {GameRoom,MAX_PLAYERS}=require("../../cloudflare/room.mjs");
global.crypto=webcrypto;
const TOKEN="a".repeat(64),ROOM="b".repeat(32);
class Socket{
 constructor(){this.info={role:"waiting",id:randomUUID(),at:Date.now(),count:0,windowAt:Date.now()};this.readyState=1;this.sent=[];}
 serializeAttachment(value){this.info=structuredClone(value);}
 deserializeAttachment(){return structuredClone(this.info);}
 send(value){assert.equal(this.readyState,1);this.sent.push(JSON.parse(value));}
 close(code,reason){this.readyState=3;this.closeCode=code;this.closeReason=reason;}
}
async function setup(){
 const sockets=[],data=new Map(),ctx={getWebSockets:()=>sockets,storage:{
  get:async k=>data.get(k),put:async(k,v)=>data.set(k,v),deleteAll:async()=>data.clear(),setAlarm:async()=>{},deleteAlarm:async()=>{}
 }};
 const room=new GameRoom(ctx);
 assert.equal((await room.fetch(new Request("https://room.internal/create",{method:"POST",body:JSON.stringify({roomId:ROOM,secret:TOKEN})}))).status,201);
 const connect=async(role,secret)=>{const s=new Socket();sockets.push(s);await room.webSocketMessage(s,JSON.stringify({type:"hello",role,...(secret?{secret}:{})}));return s;};
 const packet=(type,payload={})=>({protocolVersion:1,type,messageId:randomUUID(),sentAt:Date.now(),hostGeneration:1,revision:1,payload});
 const transmit=async(s,type,payload={},target)=>room.webSocketMessage(s,JSON.stringify({type:"data",packet:packet(type,payload),...(target?{target}:{})}));
 const approve=async(host,guest)=>{await transmit(guest,"JOIN_REQUEST",{characterName:"Test"});await transmit(host,"JOIN_ACCEPTED",{},guest.info.id);};
 return {room,data,sockets,connect,transmit,approve,packet};
}
test("GM secret is hashed and invalid credentials cannot take over the room",async()=>{
 const x=await setup(),fake=await x.connect("host","c".repeat(64));
 assert.equal(fake.closeCode,1008);
 assert.notEqual(x.data.get("relayRoom").secretHash,TOKEN);
 const gm=await x.connect("host",TOKEN);
 assert.equal(gm.sent.at(-1).type,"ready");
 assert.equal(JSON.stringify(gm.sent).includes(TOKEN),false);
});
test("players cannot join until the GM is connected",async()=>{
 const x=await setup(),guest=await x.connect("player");assert.equal(guest.closeCode,1013);
});
test("pending players cannot send actions or receive state before explicit approval",async()=>{
 const x=await setup(),gm=await x.connect("host",TOKEN),guest=await x.connect("player");
 await x.transmit(guest,"JOIN_REQUEST",{characterName:"Player"});
 await x.transmit(gm,"STATE_SNAPSHOT",{secret:"hidden"},guest.info.id);
 assert.equal(guest.sent.some(m=>m.type==="data"),false);
 await x.transmit(guest,"ACTION_REQUEST",{objectId:"test"});
 assert.equal(guest.closeCode,1008);
 assert.equal(gm.sent.some(m=>m.packet?.type==="ACTION_REQUEST"),false);
});
test("approved player snapshots and action results are targeted, never broadcast",async()=>{
 const x=await setup(),gm=await x.connect("host",TOKEN),a=await x.connect("player"),b=await x.connect("player");
 await x.approve(gm,a);await x.approve(gm,b);
 await x.transmit(gm,"STATE_SNAPSHOT",{private:"A only"},a.info.id);
 await x.transmit(gm,"ACTION_RESULT",{ok:true},a.info.id);
 assert.equal(a.sent.at(-2).packet.payload.private,"A only");
 assert.equal(a.sent.at(-1).packet.type,"ACTION_RESULT");
 assert.equal(b.sent.some(m=>m.packet?.payload?.private||m.packet?.type==="ACTION_RESULT"),false);
 await x.transmit(a,"ACTION_REQUEST",{objectId:"ranger"});
 assert.equal(gm.sent.at(-1).id,a.info.id);
 assert.equal(gm.sent.at(-1).packet.payload.objectId,"ranger");
});
test("approved player cannot spoof GM or choose another destination",async()=>{
 const x=await setup(),gm=await x.connect("host",TOKEN),a=await x.connect("player"),b=await x.connect("player");
 await x.approve(gm,a);await x.approve(gm,b);
 await x.transmit(a,"STATE_SNAPSHOT",{},b.info.id);
 assert.equal(a.closeCode,1008);
 assert.equal(b.sent.some(m=>m.packet?.type==="STATE_SNAPSHOT"),false);
});
test("GM rejection and close cannot leak data to a rejected player",async()=>{
 const x=await setup(),gm=await x.connect("host",TOKEN),a=await x.connect("player");
 await x.transmit(a,"JOIN_REQUEST",{});await x.transmit(gm,"JOIN_REJECTED",{},a.info.id);
 await x.transmit(gm,"STATE_UPDATE",{data:"private"},a.info.id);
 assert.equal(a.sent.at(-1).packet.type,"JOIN_REJECTED");
 assert.equal(a.info.approved,false);
});
test("GM reconnect retains room identity but resets player approval",async()=>{
 const x=await setup(),gm=await x.connect("host",TOKEN),a=await x.connect("player");await x.approve(gm,a);
 gm.close();x.room.webSocketClose(gm);
 assert.equal(a.sent.at(-1).type,"host-offline");
 const next=await x.connect("host",TOKEN),b=await x.connect("player");
 assert.equal(next.sent[0].type,"ready");assert.equal(b.info.approved,false);
 await x.approve(next,b);assert.equal(b.info.approved,true);
});
test("superseded host close cannot evict new participants",async()=>{
 const x=await setup(),old=await x.connect("host",TOKEN),next=await x.connect("host",TOKEN),a=await x.connect("player");
 x.room.webSocketClose(old);assert.equal(a.readyState,1);await x.approve(next,a);assert.equal(a.info.approved,true);
});
test("25 players are allowed; the 26th is rejected, with a separate GM slot",async()=>{
 const x=await setup();await x.connect("host",TOKEN);
 for(let i=0;i<MAX_PLAYERS;i++)assert.equal((await x.connect("player")).readyState,1);
 assert.equal((await x.connect("player")).closeCode,1013);
});
test("oversized packets are rejected before forwarding",async()=>{
 const x=await setup(),gm=await x.connect("host",TOKEN),a=await x.connect("player");await x.approve(gm,a);
 await x.transmit(a,"ACTION_REQUEST",{huge:"a".repeat(70000)});
 assert.equal(a.closeCode,1009);assert.equal(gm.sent.some(m=>m.packet?.type==="ACTION_REQUEST"),false);
});
test("explicit GM end removes room and disconnects participants",async()=>{
 const x=await setup(),gm=await x.connect("host",TOKEN),guest=await x.connect("player");
 await x.room.webSocketMessage(gm,JSON.stringify({type:"end"}));
 assert.equal(x.data.has("relayRoom"),false);assert.equal(guest.sent.at(-1).type,"session-ended");
});
test("a closed guest sends a leave event to only the GM",async()=>{
 const x=await setup(),gm=await x.connect("host",TOKEN),a=await x.connect("player"),b=await x.connect("player");
 a.close();x.room.webSocketClose(a);assert.deepEqual(gm.sent.at(-1),{type:"participant-left",id:a.info.id});assert.equal(b.sent.at(-1).type,"ready");
});
