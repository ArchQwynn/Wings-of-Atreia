// Run only against the dedicated VTT Worker (never the Abyss Warfront Worker).
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const base=process.env.VTT_RELAY_URL||"https://wings-of-atreia-realtime.zafraclark.workers.dev";
assert.match(base,/^https:\/\/wings-of-atreia-realtime\.[a-z0-9-]+\.workers\.dev$/);
const request=async(path,options)=>{const response=await fetch(base+path,{...options,signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error(path+": HTTP "+response.status);return response.json();};
const packet=(type,payload={})=>({protocolVersion:1,type,messageId:randomUUID(),sentAt:Date.now(),hostGeneration:1,revision:1,payload});
function socket(room,role,secret){
 const ws=new WebSocket(base.replace(/^https:/,"wss:")+"/api/vtt/rooms/"+room+"/ws"),messages=[],waiters=[];
 const fail=err=>{for(const w of waiters.splice(0)){clearTimeout(w.timer);w.reject(err);}};
 ws.addEventListener("open",()=>ws.send(JSON.stringify({type:"hello",role,...(secret?{secret}:{})})));
 ws.addEventListener("message",e=>{if(e.data==="pong")return;const m=JSON.parse(e.data);const i=waiters.findIndex(w=>w.pred(m));if(i<0){messages.push(m);return;}const [w]=waiters.splice(i,1);clearTimeout(w.timer);w.resolve(m);});
 ws.addEventListener("error",()=>fail(Error("Relay WebSocket error")));
 ws.addEventListener("close",()=>fail(Error("Relay WebSocket closed")));
 return {ws,messages,send:(type,payload,target)=>ws.send(JSON.stringify({type:"data",packet:packet(type,payload),...(target?{target}:{})})),
  next:(pred,timeout=10000)=>new Promise((resolve,reject)=>{const i=messages.findIndex(pred);if(i>=0)return resolve(messages.splice(i,1)[0]);const w={pred,resolve,reject,timer:setTimeout(()=>{const i=waiters.indexOf(w);if(i>=0)waiters.splice(i,1);reject(Error("Expected relay message timed out"));},timeout)};waiters.push(w);})};
}
const clients=[];let gm;
try{
 // Worker Builds and GitHub Actions run concurrently after a commit. Wait
 // for the expected service version before creating any live test room.
 const deadline=Date.now()+150000;
 let health,lastHealthError;
 do{
  try{
   health=await request("/api/health");
   if(health.service==="wings-of-atreia-realtime"&&health.stage==="vtt-relay-v1"&&health.binding===true)break;
   lastHealthError=Error("Waiting for relay deployment: stage="+String(health.stage)+", binding="+String(health.binding));
  }catch(e){lastHealthError=e;}
  if(Date.now()>=deadline)throw lastHealthError;
  console.log(lastHealthError.message);
  await new Promise(resolve=>setTimeout(resolve,5000));
 }while(true);
 assert.equal(health.service,"wings-of-atreia-realtime");assert.equal(health.stage,"vtt-relay-v1");assert.equal(health.binding,true);console.log("PASS: dedicated Worker deployment and Durable Object binding");
 const room=await request("/api/vtt/rooms",{method:"POST"});assert.match(room.roomId,/^[a-f0-9]{32}$/);assert.match(room.secret,/^[a-f0-9]{64}$/);
 gm=socket(room.roomId,"host",room.secret);clients.push(gm);await gm.next(m=>m.type==="ready");console.log("PASS: room creation and authenticated GM");
 const join=async name=>{const p=socket(room.roomId,"player");clients.push(p);await p.next(m=>m.type==="ready");const id=(await gm.next(m=>m.type==="participant")).id;p.send("JOIN_REQUEST",{characterName:name});await gm.next(m=>m.type==="data"&&m.id===id&&m.packet.type==="JOIN_REQUEST");gm.send("JOIN_ACCEPTED",{},id);await p.next(m=>m.packet?.type==="JOIN_ACCEPTED");return {...p,id};};
 const a=await join("Relay test A"),b=await join("Relay test B");console.log("PASS: two independent player sockets approved");
 const marker=randomUUID();gm.send("STATE_SNAPSHOT",{marker},a.id);assert.equal((await a.next(m=>m.packet?.type==="STATE_SNAPSHOT")).packet.payload.marker,marker);
 gm.send("STATE_SNAPSHOT",{marker:"B"},b.id);assert.equal((await b.next(m=>m.packet?.type==="STATE_SNAPSHOT")).packet.payload.marker,"B");
 a.send("ACTION_REQUEST",{action:"MOVE_OBJECT",objectId:"test"});assert.equal((await gm.next(m=>m.packet?.type==="ACTION_REQUEST")).id,a.id);
 gm.send("ACTION_RESULT",{ok:true},a.id);assert.equal((await a.next(m=>m.packet?.type==="ACTION_RESULT")).packet.payload.ok,true);
 assert.equal(b.messages.some(m=>m.packet?.payload?.marker===marker||m.packet?.type==="ACTION_RESULT"),false);
 console.log("PASS: targeted scene isolation and two-way movement/result relay");
 a.ws.close();await gm.next(m=>m.type==="participant-left"&&m.id===a.id);const retry=await join("Relay test A");assert.notEqual(retry.id,a.id);console.log("PASS: player disconnect and reapproval");
 const ended=b.next(m=>m.type==="session-ended");gm.ws.send(JSON.stringify({type:"end"}));await ended;console.log("PASS: explicit session close");
}catch(e){console.error(e.message);process.exitCode=1;}
finally{if(gm?.ws.readyState===WebSocket.OPEN){try{gm.ws.send(JSON.stringify({type:"end"}));}catch{}}for(const c of clients){try{c.ws.close();}catch{}}}
