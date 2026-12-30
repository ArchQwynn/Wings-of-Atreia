// Wings of Atreia VTT — isolated, authenticated WebSocket relay.
// The GM browser remains the source of truth. No scene or player notes are stored here.
import { GameRoom } from "./room.mjs";
export { GameRoom };

const ORIGIN = "https://archqwynn.github.io";
const ROOM = /^[a-f0-9]{32}$/;
const headers = {"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const json = (value,status=200) => new Response(JSON.stringify(value),{status,headers});
const randomId = () => crypto.randomUUID().replaceAll("-","");
const allowed = (origin,url) => !origin || origin === ORIGIN || origin === url.origin ||
  // Wrangler local browser integration, never an exception on a public Worker.
  (["localhost","127.0.0.1"].includes(url.hostname) && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
function cors(response,origin){
  if(!origin || response.status===101)return response;
  const h=new Headers(response.headers);
  h.set("Access-Control-Allow-Origin",origin);h.set("Vary","Origin");
  return new Response(response.body,{status:response.status,headers:h});
}
export default {
  async fetch(request,env){
    const url=new URL(request.url),origin=request.headers.get("Origin");
    if(!allowed(origin,url))return json({ok:false,error:"Origin not allowed."},403);
    if(request.method==="OPTIONS"){
      return new Response(null,{status:204,headers:{"Access-Control-Allow-Origin":origin||ORIGIN,"Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Access-Control-Max-Age":"600","Vary":"Origin"}});
    }
    const reply=(value,status)=>cors(json(value,status),origin);
    if(url.pathname==="/api/health"&&request.method==="GET"){
      return reply({ok:true,service:"wings-of-atreia-realtime",stage:"vtt-relay-v1",binding:!!env.GAME_ROOMS});
    }
    if(!env.GAME_ROOMS)return reply({ok:false,error:"Room service is not configured."},503);
    if(url.pathname==="/api/vtt/rooms"&&request.method==="POST"){
      const roomId=randomId(),secret=randomId()+randomId();
      const stub=env.GAME_ROOMS.get(env.GAME_ROOMS.idFromName("vtt-relay-v1:"+roomId));
      const response=await stub.fetch("https://room.internal/create",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({roomId,secret})});
      if(!response.ok)return reply({ok:false,error:"Room creation failed."},503);
      return reply({ok:true,roomId,secret},201);
    }
    const match=url.pathname.match(/^\/api\/vtt\/rooms\/([a-f0-9]{32})\/ws$/);
    if(match && ROOM.test(match[1]) && request.method==="GET"){
      if(request.headers.get("Upgrade")?.toLowerCase()!=="websocket")return reply({ok:false,error:"WebSocket required."},426);
      const stub=env.GAME_ROOMS.get(env.GAME_ROOMS.idFromName("vtt-relay-v1:"+match[1]));
      return stub.fetch(request);
    }
    return reply({ok:false,error:"Not found."},404);
  }
};
