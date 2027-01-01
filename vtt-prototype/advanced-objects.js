/* Scene-local object relationships and object settings. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.WoAVTTAdvanced=api})(globalThis,function(){
'use strict';
const n=(v,min,max,d=0)=>Number.isFinite(Number(v))?Math.min(max,Math.max(min,Number(v))):d;
const key=(type,id)=>type+':'+id;
const clone=x=>JSON.parse(JSON.stringify(x));
function normalize(raw){
 const a=raw&&typeof raw==='object'?raw:{},out={layer:Math.round(n(a.layer,-5,5)),control:a.control==='gm'?'gm':'inherit'};
 if(a.mount?.enabled)out.mount={enabled:true,capacity:Math.round(n(a.mount.capacity,1,12,1)),lift:n(a.mount.lift,0,30),seats:Array.from({length:Math.round(n(a.mount.capacity,1,12,1))},(_,i)=>{const s=a.mount.seats?.[i];return s&&Number.isFinite(s.x)&&Number.isFinite(s.y)?{x:n(s.x,-12,12),y:n(s.y,-12,12)}:null})};
 const r=a.relation;if(r&&['mount','follow'].includes(r.type)&&typeof r.parent==='string'&&/^(asset|token):.+/.test(r.parent)&&r.parent.length<=240)out.relation={type:r.type,parent:r.parent,seat:Math.round(n(r.seat,0,11)),dx:n(r.dx,-10000,10000),dy:n(r.dy,-10000,10000),dz:n(r.dz,-10000,10000),rotation:n(r.rotation,-360,360)};
 if(Array.isArray(a.states))out.states=Array.from({length:3},(_,i)=>String(a.states[i]||'State '+(i+1)).slice(0,60));
 if(Number.isInteger(a.activeState))out.activeState=Math.round(n(a.activeState,0,2));
 return out;
}
const map=scene=>new Map([...(scene.tokens||[]).map(o=>[key('token',o.id),o]),...(scene.assets||[]).map(o=>[key('asset',o.id),o])]);
const dims=o=>[Math.max(1,Number(o.width??o.footprint)||1),Math.max(1,Number(o.depth??o.footprint)||1)];
const center=o=>{const [w,h]=dims(o);return{x:(o._dragX??o.x)+(w-1)/2,y:(o._dragY??o.y)+(h-1)/2}};
const rotate=(x,y,degrees)=>{const r=(degrees||0)*Math.PI/180;return{x:x*Math.cos(r)-y*Math.sin(r),y:x*Math.sin(r)+y*Math.cos(r)}};
function seatOffset(o,i){const m=o.advanced.mount,[w,h]=dims(o),custom=m.seats?.[i];if(custom)return custom;const cols=Math.ceil(Math.sqrt(m.capacity)),rows=Math.ceil(m.capacity/cols);return{x:((i%cols+.5)/cols-.5)*w,y:((Math.floor(i/cols)+.5)/rows-.5)*h}}
function occupied(scene,parent,except){return new Set([...map(scene)].filter(([k,o])=>k!==except&&o.advanced?.relation?.type==='mount'&&o.advanced.relation.parent===parent).map(([,o])=>o.advanced.relation.seat))}
function reconcile(scene){
 const all=map(scene),done=new Set(),visiting=new Set(),seats=new Set();
 function visit(k){if(done.has(k))return true;if(visiting.has(k))return false;const o=all.get(k);if(!o)return false;visiting.add(k);const r=o.advanced?.relation;
 if(r){const p=all.get(r.parent),m=p?.advanced?.mount,s=r.parent+'#'+r.seat;
 if(!p||r.parent===k||!visit(r.parent)||(r.type==='mount'&&(!k.startsWith('token:')||!r.parent.startsWith('asset:')||!m?.enabled||r.seat>=m.capacity||seats.has(s))))delete o.advanced.relation;
 else {if(r.type==='mount')seats.add(s);const offset=r.type==='mount'?seatOffset(p,r.seat):{x:r.dx,y:r.dy},a=rotate(offset.x,offset.y,p.rotation),c=center(p),[w,h]=dims(o);o.x=c.x+a.x-(w-1)/2;o.y=c.y+a.y-(h-1)/2;o.z=r.type==='mount'?Number(p.z)||0:Math.max(0,Math.min(120, (Number(p.z)||0)+r.dz));delete o._dragX;delete o._dragY;if(k.startsWith('asset:'))o.rotation=((Number(p.rotation)||0)+r.rotation)%360}
 }
 visiting.delete(k);done.add(k);return true}
 for(const k of all.keys())visit(k);return scene;
}
function link(scene,child,parent,type,seat=0){const all=map(scene),o=all.get(child),p=all.get(parent);if(!o||!p||o===p||o.advanced?.relation)return {ok:false,message:'Select an unlinked child and a different parent.'};let k=parent;const seen=new Set([child]);while(k){if(seen.has(k))return{ok:false,message:'This link would create a cycle.'};seen.add(k);k=all.get(k)?.advanced?.relation?.parent}
 if(type==='mount'&&(!child.startsWith('token:')||!parent.startsWith('asset:')||!p.advanced?.mount?.enabled||!Number.isInteger(seat)||seat<0||seat>=p.advanced.mount.capacity||occupied(scene,parent).has(seat)))return{ok:false,message:'That mount seat is unavailable.'};
 const a=center(o),b=center(p),d=rotate(a.x-b.x,a.y-b.y,-(p.rotation||0));o.advanced=normalize({...o.advanced,relation:{type,parent,seat,dx:d.x,dy:d.y,dz:(o.z||0)-(p.z||0),rotation:(o.rotation||0)-(p.rotation||0)}});
 if(Array.isArray(scene.attachments))scene.attachments=scene.attachments.filter(e=>e.a!==child&&e.b!==child);reconcile(scene);return{ok:true};
}
function dismountChoices(scene,child){const all=map(scene),o=all.get(child),p=all.get(o?.advanced?.relation?.parent);if(!p||o.advanced.relation.type!=='mount')return[];const [w,h]=dims(p),[f]=dims(o),x=Math.round(p.x),y=Math.round(p.y),z=p.z||0,out=[];
 for(let yy=y-f;yy<=Math.ceil(y+h);yy++)for(let xx=x-f;xx<=Math.ceil(x+w);xx++){const overlaps=(a,b,aw,ah,c,d,cw,ch)=>a<c+cw&&a+aw>c&&b<d+ch&&b+ah>d;if(overlaps(xx,yy,f,f,p.x,p.y,w,h))continue;
 if([...all].some(([k,a])=>{if(k===child||a===p||(a.z||0)!==z)return false;const [aw,ah]=dims(a);return overlaps(xx,yy,f,f,a.x,a.y,aw,ah)}))continue;out.push({x:xx,y:yy,z})}return out.sort((a,b)=>Math.hypot(a.x-o.x,a.y-o.y)-Math.hypot(b.x-o.x,b.y-o.y)).slice(0,40)}
function unlink(scene,child,pos){const o=map(scene).get(child),r=o?.advanced?.relation;if(!r)return{ok:false,message:'Object is not linked.'};if(r.type==='mount'&&(!pos||!dismountChoices(scene,child).some(p=>p.x===pos.x&&p.y===pos.y&&p.z===pos.z)))return{ok:false,message:'Choose an available adjacent square.'};delete o.advanced.relation;if(pos)Object.assign(o,pos);return{ok:true}}
function visibleKeys(scene,allowed){const all=map(scene),seen=new Map();function visible(k,trail=new Set()){if(seen.has(k))return seen.get(k);const o=all.get(k);if(!o||trail.has(k)||!allowed(o,k.split(':')[0]))return false;trail.add(k);const r=o.advanced?.relation,v=!r||visible(r.parent,trail);seen.set(k,v);return v}return new Set([...all.keys()].filter(k=>visible(k)))}
function publicSettings(a){const out=normalize(a);delete out.states;delete out.activeState;return out}
function template(o){const copy=clone(o);if(copy.advanced){copy.advanced=normalize(copy.advanced);delete copy.advanced.relation}delete copy._dragX;delete copy._dragY;return copy}
function remap(scene,mapping){for(const o of map(scene).values()){const r=o.advanced?.relation;if(r&&mapping.has(r.parent))r.parent=mapping.get(r.parent)}return reconcile(scene)}
function sorted(entries){if(!entries.some(e=>e.item?.advanced?.layer||e.item?.advanced?.relation))return entries;const objects=entries.filter(e=>['asset','token'].includes(e.type)),rank=e=>e.item.advanced?.layer||0;objects.sort((a,b)=>rank(a)-rank(b));return entries.map(e=>['asset','token'].includes(e.type)?objects.shift():e)}
return{normalize,map,key,center,dims,reconcile,link,unlink,occupied,dismountChoices,visibleKeys,publicSettings,template,remap,sorted};
});
