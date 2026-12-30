// Durable Object WebSocket relay. Socket attachments survive hibernation.
// Explicit targeting ensures a private, filtered snapshot never broadcasts to other players.
export const MAX_PLAYERS=25,MAX_PACKET=65536,MAX_FRAME=MAX_PACKET+1024;
const MAX_ROOM_AGE=24*60*60*1000,AUTH_TIMEOUT=15000;
const TOKEN=/^[a-f0-9]{64}$/,ID=/^[a-f0-9-]{36}$/;
const playerTypes=new Set(["JOIN_REQUEST","ACTION_REQUEST","MEASUREMENT_UPDATE","STATE_SNAPSHOT_REQUEST"]);
const hostTypes=new Set(["JOIN_ACCEPTED","JOIN_REJECTED","STATE_SNAPSHOT","STATE_UPDATE","ACTION_RESULT","MEASUREMENT_UPDATE","SESSION_CLOSED","ERROR"]);
const size=value=>new TextEncoder().encode(value).byteLength;
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,"0")).join("");
const attachment=socket=>{try{return socket.deserializeAttachment()||{}}catch{return{}}};
const send=(socket,message)=>{try{socket.send(JSON.stringify(message));return true}catch{return false}};
const close=(socket,code=1000,reason="Closed")=>{try{socket.close(code,reason)}catch{}};
const validPacket=(p,types)=>p&&typeof p==="object"&&!Array.isArray(p)&&p.protocolVersion===1&&types.has(p.type)&&
  typeof p.messageId==="string"&&p.messageId.length>=8&&p.messageId.length<=100&&Number.isFinite(p.sentAt)&&p.sentAt>=0&&
  Number.isSafeInteger(p.hostGeneration)&&p.hostGeneration>=0&&Number.isSafeInteger(p.revision)&&p.revision>=0&&
  p.payload&&typeof p.payload==="object"&&!Array.isArray(p.payload)&&size(JSON.stringify(p))<=MAX_PACKET;
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
export class GameRoom{
  constructor(ctx){this.ctx=ctx;
    if(typeof WebSocketRequestResponsePair!=="undefined")ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping","pong"));
  }
  sockets(){return this.ctx.getWebSockets().filter(s=>s.readyState===1);}
  byRole(role){return this.sockets().filter(s=>attachment(s).role===role);}
  host(){return this.byRole("host")[0];}
  player(id){return this.byRole("player").find(s=>attachment(s).id===id);}
  error(socket,message,code=1008){send(socket,{type:"error",message});close(socket,code,"Relay rejected");}
  async fetch(request){
    const url=new URL(request.url);
    if(url.pathname==="/create"&&request.method==="POST"){
      const {roomId,secret}=await request.json();
      if(!/^[a-f0-9]{32}$/.test(roomId)||!TOKEN.test(secret))return json({ok:false},400);
      const secretHash=await hash(secret);
      if(await this.ctx.storage.get("relayRoom"))return json({ok:false},409);
      await this.ctx.storage.put("relayRoom",{roomId,secretHash,createdAt:Date.now()});
      await this.ctx.storage.setAlarm(Date.now()+MAX_ROOM_AGE);
      return json({ok:true},201);
    }
    if(!/^\/api\/vtt\/rooms\/[a-f0-9]{32}\/ws$/.test(url.pathname)||request.headers.get("Upgrade")?.toLowerCase()!=="websocket")return json({ok:false},404);
    if(!await this.ctx.storage.get("relayRoom"))return json({ok:false,error:"Room expired or not found."},404);
    for(const socket of this.byRole("waiting"))if(Date.now()-attachment(socket).at>AUTH_TIMEOUT)close(socket,1008,"Authentication timeout");
    if(this.byRole("waiting").length>=8||this.sockets().length>=MAX_PLAYERS+9)return json({ok:false,error:"Room connection limit reached."},429);
    const pair=new WebSocketPair(),client=pair[0],server=pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({role:"waiting",at:Date.now(),id:crypto.randomUUID(),windowAt:Date.now(),count:0});
    return new Response(null,{status:101,webSocket:client});
  }
  async webSocketMessage(socket,raw){
    if(raw==="ping"){try{socket.send("pong")}catch{}return;}
    if(typeof raw!=="string"||raw.length>MAX_FRAME||size(raw)>MAX_FRAME)return this.error(socket,"Message exceeds relay size limit.",1009);
    let message;try{message=JSON.parse(raw)}catch{return this.error(socket,"Invalid relay message.");}
    if(!message||typeof message!=="object"||Array.isArray(message))return this.error(socket,"Invalid relay message.");
    let info=attachment(socket);
    // Enforce a bounded rolling window on guest input. Authenticated GM can send
    // many chunks at once, since every recipient has a separate filtered snapshot.
    const now=Date.now();
    if(now-info.windowAt>=10000){info.windowAt=now;info.count=0;}
    info.count=(info.count||0)+1;
    if(info.count>(info.role==="host"?20000:100))return this.error(socket,"Relay rate limit reached.",1008);
    socket.serializeAttachment(info);
    if(info.role==="waiting"){
      if(now-info.at>AUTH_TIMEOUT||message.type!=="hello")return this.error(socket,"Authentication required.");
      if(message.role==="host"){
        const room=await this.ctx.storage.get("relayRoom");
        if(!room||typeof message.secret!=="string"||!TOKEN.test(message.secret)||await hash(message.secret)!==room.secretHash)return this.error(socket,"Invalid GM credentials.");
        // Recheck after async authentication. Replacing an old GM connection
        // invalidates its existing participant connections; they must rejoin.
        if(attachment(socket).role!=="waiting"||socket.readyState!==1)return;
        for(const old of this.byRole("host")){old.serializeAttachment({...attachment(old),role:"replaced"});close(old,1000,"GM reconnected");}
        for(const guest of this.byRole("player")){send(guest,{type:"host-offline"});close(guest,1012,"GM reconnected");}
        socket.serializeAttachment({...info,role:"host"});
        send(socket,{type:"ready",id:info.id,role:"host"});
        return;
      }
      if(message.role!=="player"||Object.hasOwn(message,"secret"))return this.error(socket,"Invalid role.");
      const host=this.host();
      if(!host)return this.error(socket,"GM is not connected. Retry when the GM is ready.",1013);
      if(this.byRole("player").length>=MAX_PLAYERS)return this.error(socket,"Session is full.",1013);
      socket.serializeAttachment({...info,role:"player",pending:false,approved:false});
      if(!send(host,{type:"participant",id:info.id})){this.error(socket,"GM is not connected.",1013);return;}
      send(socket,{type:"ready",id:info.id,role:"player"});return;
    }
    if(info.role==="host"){
      if(message.type==="end"){
        socket.serializeAttachment({...info,role:"ended"});
        await this.ctx.storage.deleteAll();
        await this.ctx.storage.deleteAlarm();
        for(const guest of this.byRole("player")){send(guest,{type:"session-ended"});close(guest,1000,"Session ended");}
        close(socket,1000,"Session ended");return;
      }
      if(!ID.test(message.target||""))return this.error(socket,"Invalid target.");
      const guest=this.player(message.target);
      if(!guest)return; // A late delivery to a departed recipient is harmless.
      if(message.type==="drop"){close(guest,1000,"Connection closed by GM");return;}
      if(message.type!=="data"||!validPacket(message.packet,hostTypes))return this.error(socket,"Invalid GM packet.");
      const recipient=attachment(guest),type=message.packet.type;
      if(type==="JOIN_ACCEPTED"){
        if(!recipient.pending||recipient.approved)return;
        guest.serializeAttachment({...recipient,pending:false,approved:true});
      }else if(type==="JOIN_REJECTED"){
        if(!recipient.pending||recipient.approved)return;
        guest.serializeAttachment({...recipient,pending:false});
      }else if(type!=="ERROR"&&type!=="SESSION_CLOSED"&&!recipient.approved)return;
      send(guest,{type:"data",packet:message.packet});return;
    }
    if(info.role==="player"){
      if(message.type!=="data"||Object.hasOwn(message,"target")||!validPacket(message.packet,playerTypes))return this.error(socket,"Invalid player packet.");
      const type=message.packet.type;
      if(type==="JOIN_REQUEST"){
        if(info.pending||info.approved)return;
        socket.serializeAttachment({...info,pending:true});
      }else if(!info.approved)return this.error(socket,"GM approval is required.");
      const host=this.host();
      if(!host)return this.error(socket,"GM disconnected.",1013);
      if(!send(host,{type:"data",id:info.id,packet:message.packet}))this.error(socket,"GM disconnected.",1013);
      return;
    }
    this.error(socket,"Connection is no longer active.");
  }
  webSocketClose(socket){
    const info=attachment(socket);
    if(info.role==="player"){const host=this.host();if(host)send(host,{type:"participant-left",id:info.id});}
    if(info.role==="host"&&!this.host()){
      for(const guest of this.byRole("player")){send(guest,{type:"host-offline"});close(guest,1012,"GM disconnected");}
    }
    close(socket);
  }
  webSocketError(socket){this.webSocketClose(socket);}
  async alarm(){
    // Active rooms stay alive. Abandoned metadata is removed; no scene data is persisted.
    if(this.host()){await this.ctx.storage.setAlarm(Date.now()+MAX_ROOM_AGE);return;}
    for(const socket of this.sockets())close(socket,1000,"Room expired");
    await this.ctx.storage.deleteAll();await this.ctx.storage.deleteAlarm();
  }
}
