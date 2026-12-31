/* Wings of Atreia: GM-authored, shared fog on the 5-ft battlefield grid.
 * Pure geometry and disclosure rules; no browser or transport dependencies. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.WoAVTTFog=api})(typeof window!=='undefined'?window:globalThis,function(){
'use strict';
const RADIUS=40,COUNT=(RADIUS*2+1)**2,MIN=-RADIUS-.5,MAX=RADIUS+.5;
const key=(x,y)=>x+','+y,cell=v=>Math.floor(Number(v)+.5),inside=(x,y)=>Number.isInteger(x)&&Number.isInteger(y)&&Math.abs(x)<=RADIUS&&Math.abs(y)<=RADIUS;
function normalize(value){
 const enabled=value?.enabled===true,defaultRevealed=value?.defaultRevealed===true,seen=new Set();
 if(Array.isArray(value?.exceptions))for(const entry of value.exceptions.slice(0,COUNT*2)){
  if(typeof entry!=='string'||!/^[-]?\d{1,2},[-]?\d{1,2}$/.test(entry))continue;
  const [x,y]=entry.split(',').map(Number);if(inside(x,y))seen.add(key(x,y));
 }
 return {enabled,defaultRevealed,exceptions:[...seen].sort()};
}
const cache=new WeakMap();
function compile(value){
 if(value&&typeof value==='object'&&cache.has(value))return cache.get(value);
 const fog=normalize(value),exceptions=new Set(fog.exceptions);
 const at=(x,y)=>!fog.enabled||(inside(x,y)&&(fog.defaultRevealed!==exceptions.has(key(x,y))));
 const out={fog,at,point:(x,y)=>Number.isFinite(x)&&Number.isFinite(y)&&at(cell(x),cell(y))};
 if(value&&typeof value==='object')cache.set(value,out);return out;
}
function rectangles(fog,visible){
 const c=compile(fog),out=[],active=new Map();
 for(let y=-RADIUS;y<=RADIUS;y++){
  const next=new Map();
  for(let x=-RADIUS;x<=RADIUS;){
   if(c.at(x,y)!==visible){x++;continue}
   const x1=x;while(x<RADIUS&&c.at(x+1,y)===visible)x++;
   const x2=x,id=key(x1,x2),old=active.get(id),rect=old||{x1,x2,y1:y,y2:y};rect.y2=y;next.set(id,rect);x++;
  }
  for(const [id,r] of active)if(!next.has(id))out.push(r);
  active.clear();for(const [id,r] of next)active.set(id,r);
 }
 out.push(...active.values());return out;
}
function setAll(value,revealed){return {enabled:value?.enabled===true,defaultRevealed:revealed===true,exceptions:[]}}
function stroke(value,from,to,size,reveal){
 const fog=normalize(value);if(!fog.enabled)return fog;
 const set=new Set(fog.exceptions),r=Math.floor(Math.max(1,Math.min(9,Number(size)||1))/2);
 let x=cell(from.x),y=cell(from.y),x2=cell(to.x),y2=cell(to.y);
 if(![x,y,x2,y2].every(Number.isFinite))return fog;
 x=Math.max(-RADIUS-r,Math.min(RADIUS+r,x));x2=Math.max(-RADIUS-r,Math.min(RADIUS+r,x2));y=Math.max(-RADIUS-r,Math.min(RADIUS+r,y));y2=Math.max(-RADIUS-r,Math.min(RADIUS+r,y2));
 const dx=Math.abs(x2-x),dy=-Math.abs(y2-y),sx=x<x2?1:-1,sy=y<y2?1:-1;let err=dx+dy;
 while(true){
  for(let yy=y-r;yy<=y+r;yy++)for(let xx=x-r;xx<=x+r;xx++)if(inside(xx,yy)){const k=key(xx,yy);if(reveal===fog.defaultRevealed)set.delete(k);else set.add(k)}
  if(x===x2&&y===y2)break;const e=2*err;if(e>=dy){err+=dy;x+=sx}if(e<=dx){err+=dx;y+=sy}
 }
 return {...fog,exceptions:[...set].sort()};
}
function boxVisible(c,l,b,r,t){
 if(!c.fog.enabled)return true;
 if(![l,b,r,t].every(Number.isFinite)||l<MIN-1e-8||r>MAX+1e-8||b<MIN-1e-8||t>MAX+1e-8)return false;
 const loX=cell(l+1e-7),hiX=cell(r-1e-7),loY=cell(b+1e-7),hiY=cell(t-1e-7);
 for(let y=loY;y<=Math.max(loY,hiY);y++)for(let x=loX;x<=Math.max(loX,hiX);x++)if(!c.at(x,y))return false;
 return true;
}
function footprintVisible(c,o,type='token'){
 if(!c.fog.enabled)return true;
 const w=Math.max(1,Number(type==='asset'?o.width:o.footprint)||1),d=Math.max(1,Number(type==='asset'?o.depth:o.footprint)||1),x=Number(o.x)+(w-1)/2,y=Number(o.y)+(d-1)/2;
 const a=type==='asset'?(Number(o.rotation)||0)*Math.PI/180:0,hw=(Math.abs(Math.cos(a))*w+Math.abs(Math.sin(a))*d)/2,hd=(Math.abs(Math.sin(a))*w+Math.abs(Math.cos(a))*d)/2;
 return boxVisible(c,x-hw,y-hd,x+hw,y+hd);
}
function specificOwner(o,name){const n=String(name||'').trim().toLowerCase();return o.assignment==='specific'&&!!n&&(o.players||[]).some(p=>String(p).trim().toLowerCase()===n)}
function objectVisible(c,o,type,name){
 return !!o&&!o.hidden&&o.visibility!=='gm'&&o.assignment!=='gm'&&(!c.fog.enabled||(type==='token'&&specificOwner(o,name))||footprintVisible(c,o,type));
}
// Split a line at cell boundaries. A wall on a grid edge belongs to either
// adjacent revealed cell. No coordinates from concealed portions are returned.
function clipSegment(c,x1,y1,x2,y2){
 if(![x1,y1,x2,y2].every(Number.isFinite))return [];
 if(!c.fog.enabled)return [{x1,y1,x2,y2}];
 const dx=x2-x1,dy=y2-y1,ts=[0,1];
 for(let i=-RADIUS;i<=RADIUS+1;i++){
  const edge=i-.5;
  for(const [base,delta] of [[x1,dx],[y1,dy]])if(Math.abs(delta)>1e-10){const t=(edge-base)/delta;if(t>0&&t<1)ts.push(t)}
 }
 ts.sort((a,b)=>a-b);const spans=[];
 for(let i=1;i<ts.length;i++){
  const s=ts[i-1],e=ts[i];if(e-s<1e-8)continue;
  const x=x1+dx*(s+e)/2,y=y1+dy*(s+e)/2;
  const visible=[-1e-7,1e-7].some(ex=>[-1e-7,1e-7].some(ey=>c.point(x+ex,y+ey)));
  if(!visible)continue;
  const last=spans.at(-1);if(last&&Math.abs(last[1]-s)<1e-8)last[1]=e;else spans.push([s,e]);
 }
 return spans.map(([s,e])=>({x1:x1+dx*s,y1:y1+dy*s,x2:x1+dx*e,y2:y1+dy*e}));
}
function segmentVisible(c,a,b){if(!c.fog.enabled)return true;if(!a||!b||!c.point(a.x,a.y)||!c.point(b.x,b.y))return false;const spans=clipSegment(c,a.x,a.y,b.x,b.y);return spans.length===1&&Math.hypot(spans[0].x1-a.x,spans[0].y1-a.y)<1e-6&&Math.hypot(spans[0].x2-b.x,spans[0].y2-b.y)<1e-6}
const wallCache=new WeakMap();
function walls(c,input,D){
 if(!Array.isArray(input))return [];
 if(!c.fog.enabled)return input.map(w=>D.forPlayer(w));
 const signature=JSON.stringify(input),prior=wallCache.get(c);if(prior?.signature===signature)return prior.items;
 const out=[];
 for(const raw of input){
  const w=D.forPlayer(raw),pieces=D.pieces(w,false,true);
  // Full public wall/door model is safe only when all of its geometry is revealed.
  const points=D.points(w),segments=points.slice(1).map((p,i)=>({x1:points[i].x,y1:points[i].y,x2:p.x,y2:p.y,thickness:w.thickness}));
  if(pieces.length&&[...pieces,...segments].every(p=>{
   const pad=Math.max(.1,(Number(p.thickness)||1)/10);
   return boxVisible(c,Math.min(p.x1,p.x2)-pad,Math.min(p.y1,p.y2)-pad,Math.max(p.x1,p.x2)+pad,Math.max(p.y1,p.y2)+pad);
  })){out.push(w);continue}
  for(const p of pieces)for(const seg of clipSegment(c,p.x1,p.y1,p.x2,p.y2)){
   if(Math.hypot(seg.x2-seg.x1,seg.y2-seg.y1)<.001)continue;
   out.push(D.normalizeWall({...seg,id:'fog-fragment-'+out.length,name:p._door?'Door':'Wall',shape:'line',height:p.height,altitude:p.altitude,thickness:p.thickness,color:p.color,locked:true,placement:'free',doors:[]}));
  }
 }
 const items=out.slice(0,1000);wallCache.set(c,{signature,items});return items;
}
function overlayVisible(c,s,tokens){
 if(!c.fog.enabled)return true;
 let x=Number(s.x),y=Number(s.y),r=Math.max(1,Number(s.range)||1);
 if(s.tokenId){const t=tokens.find(t=>t.id===s.tokenId);if(!t)return false;x=t.x+(Math.max(1,t.footprint||1)-1)/2;y=t.y+(Math.max(1,t.footprint||1)-1)/2}
 if(s.kind==='line'||s.kind==='arrow'){const ex=Number(s.endX),ey=Number(s.endY),pad=Math.max(.5,Number(s.width)||1)/2;return boxVisible(c,Math.min(x,ex)-pad,Math.min(y,ey)-pad,Math.max(x,ex)+pad,Math.max(y,ey)+pad)}
 // Conservative bounding box prevents the hidden center/radius or geometry of a
 // partially revealed overlay from being exposed in the player snapshot.
 return boxVisible(c,x-r,y-r,x+r,y+r);
}
return Object.freeze({RADIUS,COUNT,normalize,compile,rectangles,setAll,stroke,boxVisible,footprintVisible,specificOwner,objectVisible,clipSegment,segmentVisible,walls,overlayVisible});
});
