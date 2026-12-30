/* Wings of Atreia dungeon geometry. All dimensions are feet except XY grid
 * coordinates (one square = 5 ft) and doorway center percentages. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.WoAVTTDungeon=api})(typeof window!=='undefined'?window:globalThis,function(){
'use strict';
const GRID=5,MIN=.15,MAX_DOORS=24;
const clamp=(v,d,min,max)=>v===null||v===''||v===undefined||!Number.isFinite(Number(v))?d:Math.max(min,Math.min(max,Number(v)));
const coord=v=>clamp(v,0,-10000,10000);
const shape=v=>['line','curve','circle'].includes(v)?v:'line';
const len=w=>Math.hypot(w.x2-w.x1,w.y2-w.y1);
const point=(w,t)=>({x:w.x1+(w.x2-w.x1)*t,y:w.y1+(w.y2-w.y1)*t});
function normalizeDoor(d={},i=0){
 d=d&&typeof d==='object'?d:{};
 const kind=['single','double','secret'].includes(d.kind)?d.kind:'single',revealed=kind!=='secret'||d.revealed===true;
 return{id:String(d.id||'door-'+i).slice(0,100),kind,width:Math.round(clamp(d.width,kind==='double'?10:5,5,50)*10)/10,center:Math.round(clamp(d.center,50,0,100)*100)/100,height:Math.round(clamp(d.height,10,5,120)/5)*5,side:d.side===-1?-1:1,revealed,open:revealed&&d.open===true};
}
function doorway(w,d){
 const length=len(w)*GRID,half=d.width/2,middle=length*d.center/100;
 if(!Number.isFinite(length)||length<d.width||middle-half<-.00001||middle+half>length+.00001)return null;
 return{door:d,start:Math.max(0,(middle-half)/length),end:Math.min(1,(middle+half)/length)};
}
function doorLayout(w,doors=w.doors||[]){
 if(shape(w.shape)!=='line')return doors.length?null:[];
 const out=[],ids=new Set();
 for(const d of doors){const p=doorway(w,d);if(!p||ids.has(d.id))return null;ids.add(d.id);out.push(p)}
 out.sort((a,b)=>a.start-b.start);
 for(let i=1;i<out.length;i++)if(out[i].start<out[i-1].end-1e-8)return null;
 return out;
}
function normalizeWall(raw={},i=0){
 const w=raw&&typeof raw==='object'?raw:{};
 const out={id:String(w.id||'wall-'+i).slice(0,100),name:String(w.name||'Wall').slice(0,80),x1:coord(w.x1),y1:coord(w.y1),x2:coord(w.x2),y2:coord(w.y2),shape:shape(w.shape),bow:Math.round(clamp(w.bow,10,-250,250)*10)/10,altitude:Math.round(clamp(w.altitude,0,0,120)/5)*5,height:Math.round(clamp(w.height,10,5,120)/5)*5,thickness:clamp(w.thickness,1,1,30),color:/^#[0-9a-f]{6}$/i.test(w.color||'')?w.color:'#788695',placement:w.placement==='free'?'free':'grid',snapMode:['center','corner','line'].includes(w.snapMode)?w.snapMode:'center',locked:w.locked===true,doors:[]};
 if(out.shape==='line'&&Array.isArray(w.doors))for(const d of w.doors.slice(0,MAX_DOORS)){const n=normalizeDoor(d,out.doors.length);if(doorLayout(out,[...out.doors,n]))out.doors.push(n)}
 return out;
}
function forPlayer(raw){
 const w=normalizeWall(raw);
 // Unrevealed secret doors must be indistinguishable from an uninterrupted wall.
 return{...w,doors:w.doors.filter(d=>d.kind!=='secret'||d.revealed).map(d=>({...d,kind:d.kind==='secret'?'single':d.kind,revealed:true}))};
}
function points(w){
 const length=len(w);if(!Number.isFinite(length)||length<MIN)return [];
 const kind=shape(w.shape);
 if(kind==='line')return[point(w,0),point(w,1)];
 if(kind==='circle'){
  const n=Math.max(24,Math.min(128,Math.ceil(2*Math.PI*length/.75))),angle=Math.atan2(w.y2-w.y1,w.x2-w.x1);
  return Array.from({length:n+1},(_,i)=>({x:w.x1+length*Math.cos(angle+i*2*Math.PI/n),y:w.y1+length*Math.sin(angle+i*2*Math.PI/n)}));
 }
 const bow=clamp(w.bow,10,-250,250)/GRID,n=Math.max(8,Math.min(128,Math.ceil((length+Math.abs(bow)*2)/.75))),nx=-(w.y2-w.y1)/length,ny=(w.x2-w.x1)/length;
 return Array.from({length:n+1},(_,i)=>{const t=i/n,p=point(w,t),bulge=4*t*(1-t)*bow;return{x:p.x+nx*bulge,y:p.y+ny*bulge}});
}
function pieces(raw,view2d=false,publicView=false){
 // Runtime receives normalized scene records; secret filtering is also enforced
 // here for a local non-GM preview of the authoritative GM scene.
 const w=publicView?{...raw,doors:(raw.doors||[]).filter(d=>d.kind!=='secret'||d.revealed)}:raw,ps=points(w);if(ps.length<2)return [];
 const base={id:w.id,name:w.name,height:w.height,altitude:w.altitude,thickness:w.thickness,color:w.color,locked:w.locked},out=[];
 const add=(a,b,extra={})=>{if(Math.hypot(b.x-a.x,b.y-a.y)<.00001)return;out.push({...base,x1:a.x,y1:a.y,x2:b.x,y2:b.y,...extra})};
 const kind=shape(w.shape);
 if(kind!=='line'){
  for(let i=0;i<ps.length-1;i++){
   const a=ps[i],b=ps[i+1],dx=b.x-a.x,dy=b.y-a.y,l=Math.hypot(dx,dy)||1,over=Math.min(.018,l*.08),closed=kind==='circle';
   add({x:a.x-dx/l*(closed||i>0?over:0),y:a.y-dy/l*(closed||i>0?over:0)},{x:b.x+dx/l*(closed||i<ps.length-2?over:0),y:b.y+dy/l*(closed||i<ps.length-2?over:0)},{_noStartCap:closed||i>0,_noEndCap:closed||i<ps.length-2});
  }
  return out;
 }
 const layout=doorLayout(w,(w.doors||[]).filter(d=>d.kind!=='secret'||d.revealed));
 if(!layout?.length){add(ps[0],ps[1]);return out}
 let cursor=0;
 for(const {door:d,start,end} of layout){
  if(start>cursor)add(point(w,cursor),point(w,start));
  const a=point(w,start),b=point(w,end),height=Math.min(w.height,d.height),leaf={_door:true,color:'#986a46',height,thickness:Math.min(w.thickness,1.5)};
  if(!view2d&&w.height>height)add(a,b,{height:w.height-height,altitude:w.altitude+height,_lintel:true});
  const m={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
  if(d.open){
   const turn=(from,to)=>({x:from.x-(to.y-from.y)*d.side,y:from.y+(to.x-from.x)*d.side});
   if(d.kind==='double'){add(a,turn(a,m),leaf);add(b,{x:b.x+(m.y-b.y)*d.side,y:b.y-(m.x-b.x)*d.side},leaf)}
   else add(a,turn(a,b),leaf);
  }else if(d.kind==='double'){add(a,m,{...leaf,color:'#9c704b'});add(m,b,{...leaf,color:'#8b5e3c'})}
  else add(a,b,leaf);
  cursor=end;
 }
 if(cursor<1)add(point(w,cursor),ps[1]);
 return out;
}
return Object.freeze({normalizeDoor,normalizeWall,forPlayer,points,pieces,doorLayout,doorway,len,MAX_DOORS,MIN,point});
});
