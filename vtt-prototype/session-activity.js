/* Session history is GM-local. Never attach these records to scene snapshots,
   exports of scenes, the relay protocol, or the public player view. */
(function(root,factory){
 const core=factory();
 if(typeof module==='object'&&module.exports){module.exports=core;return}
 const $=id=>document.getElementById(id),player=new URLSearchParams(location.search).get('mode')==='player';
 const KEY='woa-vtt-activity-v1',limit=1500;
 const gm=()=>!player&&typeof isGM==='function'&&isGM();
 let history=[],discarded=0,storageFailed=false,baseline=null,playerPrevious=null,noticeTimer=null,renderQueued=false,shown=60,approvedMove=null;
 if(!player)try{
  const saved=JSON.parse(sessionStorage.getItem(KEY)||'null');
  if(saved?.version===1&&Array.isArray(saved.entries)){history=saved.entries.filter(core.validEntry).slice(-limit);discarded=Math.max(0,Number(saved.discarded)||0)}
 }catch{storageFailed=true}
 function persist(){
  try{sessionStorage.setItem(KEY,JSON.stringify({version:1,entries:history,discarded}));storageFailed=false}catch{storageFailed=true}
 }
 function queueRender(){if(renderQueued)return;renderQueued=true;requestAnimationFrame(()=>{renderQueued=false;render()})}
 function append(events,ctx){
  if(!gm()||!events.length)return;
  const now=Date.now();
  for(const e of events)history.push(core.entry(e,ctx,now));
  if(history.length>limit){discarded+=history.length-limit;history=history.slice(-limit)}
  persist();queueRender();
 }
 function context(){try{return typeof activityContext==='function'?activityContext():{}}catch{return{}}}
 function record(category,subject,message,extra={}){
  if(!gm())return;
  append([{category,subject,message,...extra}],context());
 }
 function commit(raw,ctx={},options={}){
  if(!gm())return;
  const current=core.compact(raw,ctx);
  if(!baseline){baseline=current;return}
  const changedScene=current.sceneId!==baseline.sceneId||current.preparing!==baseline.preparing;
  if(changedScene||options.reset){
   if(changedScene)append([{category:'session',subject:current.scene,message:current.preparing?'Private scene preparation started':'Scene activated / live scene resumed'}],current);
   else if(options.restored)append([{category:'session',subject:current.scene,message:'Scene restored'}],current);
  }else{
   const events=core.diff(baseline,current,approvedMove);
   if(options.historyAction)events.unshift({category:'session',subject:current.scene,message:options.historyAction});
   append(events,current);
  }
  baseline=current;
 }
 function withApprovedMovement(request,fn){
  const old=approvedMove;approvedMove={type:request.objectType||'token',id:request.objectId||request.tokenId};
  try{return fn()}finally{approvedMove=old}
 }
 function movement(request,outcome,position,reason){
  if(!gm()||!request)return;
  let message='Movement '+outcome+' · '+String(request.playerName||'Player');
  if(outcome==='approved'&&position)message+=' · '+core.movementText(request.base,position)+(request.countMovement===false?' · no movement spent':'');
  else if(reason)message+=' · '+String(reason);
  record('movement',request.objectName||(request.objectType==='asset'?'Asset':'Token'),message);
 }
 function render(){
  if(!gm())return;
  const list=$('activity-list'),stats=$('activity-summary');if(!list||!stats)return;
  const select=$('activity-scene'),prior=select.value;
  const scenes=[...new Set(history.map(e=>e.scene))].sort((a,b)=>a.localeCompare(b));
  const sceneKey=JSON.stringify(scenes);
  if(select.dataset.key!==sceneKey){
   select.replaceChildren(new Option('All scenes',''),...scenes.map(x=>new Option(x,x)));
   if(scenes.includes(prior))select.value=prior;select.dataset.key=sceneKey;
  }
  const filtered=core.filter(history,{query:$('activity-search').value,category:$('activity-category').value,scene:select.value,round:$('activity-round').value});
  const entries=filtered.slice(-shown).reverse(),fragment=document.createDocumentFragment();
  for(const e of entries){
   const row=document.createElement('li');row.className='activity-event';row.dataset.category=e.category;
   const heading=document.createElement('div');heading.className='activity-event-heading';
   const name=document.createElement('strong');name.textContent=e.subject||core.labels[e.category];
   const time=document.createElement('time');time.dateTime=new Date(e.at).toISOString();time.textContent=new Date(e.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});time.title=new Date(e.at).toLocaleString();heading.append(name,time);
   const message=document.createElement('div');message.textContent=e.message;
   const meta=document.createElement('small');meta.textContent=core.labels[e.category]+' · '+e.scene+' · R'+e.round+' T'+e.turn+(e.preparing?' · Private preparation':'');
   row.append(heading,message,meta);fragment.append(row);
  }
  if(!entries.length){const li=document.createElement('li');li.className='activity-empty';li.textContent=history.length?'No records match these filters.':'Significant events will appear here during play.';fragment.append(li)}
  list.replaceChildren(fragment);
  stats.textContent=filtered.length+' of '+history.length+' records'+(discarded?' · '+discarded+' older records removed':'')+(storageFailed?' · Storage unavailable; export before refreshing.':'');
  $('activity-more').hidden=filtered.length<=shown;
  $('activity-export').disabled=!history.length;$('activity-clear').disabled=!history.length;
 }
 function exportLog(){
  if(!gm()||!history.length)return;
  const payload={format:'wings-of-atreia-session-activity',version:1,visibility:'gm-only',exportedAt:new Date().toISOString(),discarded,entries:history};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='wings-of-atreia-session-log-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function notice(message){
  if(!player||!message)return;
  const el=$('player-activity-notice');if(!el)return;
  clearTimeout(noticeTimer);el.textContent=String(message).slice(0,180);el.hidden=false;
  noticeTimer=setTimeout(()=>{el.hidden=true;el.textContent=''},5000);
 }
 function acceptPlayerScene(data){
  if(!player)return;
  const next=core.playerState(data),message=core.playerNotice(playerPrevious,next);
  playerPrevious=next;if(message)notice(message);
 }
 function resetPlayer(){playerPrevious=null;clearTimeout(noticeTimer);const el=$('player-activity-notice');if(el){el.hidden=true;el.textContent=''}}
 document.addEventListener('DOMContentLoaded',()=>{
  if(player)return;
  for(const id of ['activity-search','activity-category','activity-scene','activity-round'])$(id)?.addEventListener(id==='activity-search'||id==='activity-round'?'input':'change',()=>{shown=60;render()});
  for(const id of ['activity-more','activity-export','activity-clear','activity-add-note'])if($(id))$(id).onclick=null;
  $('activity-more')?.addEventListener('click',()=>{shown+=60;render()});
  $('activity-export')?.addEventListener('click',exportLog);
  $('activity-clear')?.addEventListener('click',()=>{if(gm()&&history.length&&confirm('Clear this GM tab’s activity history? Export it first if you want to keep a copy.')){history=[];discarded=0;persist();shown=60;render()}});
  $('activity-note-form')?.addEventListener('submit',event=>{
   event.preventDefault();if(!gm())return;
   const field=$('activity-note'),note=field.value.trim();if(!note)return;
   record('note','GM note',note);field.value='';
  });
  render();
 });
 root.WoAVTTActivity=Object.freeze({commit,record,withApprovedMovement,movement,acceptPlayerScene,notice,resetPlayer});
})(typeof window!=='undefined'?window:globalThis,function(){
'use strict';
const labels=Object.freeze({session:'Session',combat:'Combat',movement:'Movement',note:'Private note'});
const str=(x,max=120)=>String(x??'').slice(0,max);
const num=x=>Number.isFinite(Number(x))?Number(x):0;
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sort=(a,b)=>String(a[0]).localeCompare(String(b[0]));
function compact(raw={},ctx={}){
 const objects=new Map();
 for(const [type,items] of [['token',raw.tokens],['asset',raw.assets]])for(const t of items||[]){
  const o={id:str(t.id,200),type,name:str(t.name||type),position:{x:num(t.x),y:num(t.y),z:num(t.z)},hidden:!!t.hidden,assignment:str(t.assignment||t.visibility),visibility:str(t.visibility)};
  if(type==='token'){
   const s=t.status||{},m=t.combatMovement||{};
   o.status={hpCurrent:num(s.hpCurrent),hpMaximum:num(s.hpMaximum),tempHp:num(s.tempHp),ac:num(s.ac),lifeStatus:str(s.lifeStatus||'Alive')};
   o.conditions=(t.conditions||[]).map(c=>[str(c.name),str(c.durationType),c.remaining??null]).sort(sort);
   o.resources=Object.entries(t.classResource||{}).map(([name,v])=>[str(name),num(v.current),num(v.maximum)]).sort(sort);
   o.marks=(t.runeMarks||[]).map(m=>[str(m.assassinId,200),num(m.count)]).sort(sort);
   o.flight=[num(m.slotsCurrent),num(m.slotsMax),str(m.aether)];o.className=str(t.className);
  }
  objects.set(type+':'+o.id,o);
 }
 const clock=raw.combatTracker||{};
 return {scene:str(ctx.scene||'Local scene'),sceneId:str(ctx.sceneId||'local',200),preparing:!!ctx.preparing,round:Math.max(1,num(clock.round)),turn:Math.max(0,num(clock.turn)),active:clock.activeTokenId||null,objects};
}
function movementText(a={},b={}){
 const h=Math.max(Math.abs(num(b.x)-num(a.x)),Math.abs(num(b.y)-num(a.y)))*5;
 const fmt=n=>String(Math.round(n*100)/100);
 const z=num(a.z)!==num(b.z)?' · altitude '+fmt(num(a.z))+' → '+fmt(num(b.z))+' ft':'';
 return (num(a.z)>0||num(b.z)>0?'Flight':'Ground movement')+' · '+fmt(h)+' ft horizontal'+z;
}
function diff(before,after,approvedMove=null){
 const out=[],add=(category,subject,message)=>out.push({category,subject,message});
 const name=id=>after.objects.get('token:'+id)?.name||before.objects.get('token:'+id)?.name||'Token';
 if(before.round!==after.round)add('combat','Combat clock','Round '+before.round+' → '+after.round);
 if(before.turn!==after.turn)add('combat','Combat clock','Turn '+before.turn+' → '+after.turn);
 if(before.active!==after.active){
  if(before.active)add('combat',name(before.active),'Turn ended');
  if(after.active)add('combat',name(after.active),'Turn started');
 }
 for(const [key,t] of after.objects){
  const old=before.objects.get(key);
  if(!old){add('session',t.name,t.type==='token'?'Token placed':'Asset placed');continue}
  if(old.name!==t.name)add('session',t.name,'Renamed from '+old.name);
  if(old.hidden!==t.hidden||old.assignment!==t.assignment||old.visibility!==t.visibility)add('session',t.name,'Visibility or assignment changed');
  if(!eq(old.position,t.position)&&!(approvedMove?.type===t.type&&approvedMove?.id===t.id))add('movement',t.name,movementText(old.position,t.position));
  if(t.type!=='token')continue;
  for(const [k,label] of Object.entries({hpCurrent:'HP',hpMaximum:'Maximum HP',tempHp:'Temporary HP',ac:'AC',lifeStatus:'Life status'}))if(old.status[k]!==t.status[k])add('combat',t.name,label+' · '+old.status[k]+' → '+t.status[k]);
  const previous=new Map(old.conditions.map(c=>[c[0],c])),current=new Map(t.conditions.map(c=>[c[0],c]));
  const duration=c=>c[1]==='until-removed'?'until removed':c[2]+' '+c[1]+(c[2]===1?'':'s');
  for(const [n,c] of current){if(!previous.has(n))add('combat',t.name,'Condition applied: '+n+' ('+duration(c)+')');else if(!eq(previous.get(n),c))add('combat',t.name,'Condition updated: '+n+' ('+duration(c)+')')}
  for(const n of previous.keys())if(!current.has(n))add('combat',t.name,'Condition removed or expired: '+n);
  if(old.className!==t.className)add('combat',t.name,'Class · '+(old.className||'None')+' → '+(t.className||'None'));
  const ro=new Map(old.resources.map(r=>[r[0],r])),rn=new Map(t.resources.map(r=>[r[0],r]));
  for(const [n,r] of rn){const prior=ro.get(n);if(prior&&!eq(prior,r))add('combat',t.name,n+' · '+prior[1]+'/'+prior[2]+' → '+r[1]+'/'+r[2]);}
  if(!eq(old.marks,t.marks)){const a=new Map(old.marks),b=new Map(t.marks);for(const id of new Set([...a.keys(),...b.keys()]))if((a.get(id)||0)!==(b.get(id)||0))add('combat',t.name,'Rune Marks ('+name(id)+') · '+(a.get(id)||0)+' → '+(b.get(id)||0))}
  if(old.flight[0]!==t.flight[0]||old.flight[1]!==t.flight[1])add('combat',t.name,'Flight Slots · '+old.flight[0]+'/'+old.flight[1]+' → '+t.flight[0]+'/'+t.flight[1]);
  if(old.flight[2]!==t.flight[2])add('combat',t.name,'Aether state · '+old.flight[2]+' → '+t.flight[2]);
 }
 for(const [key,t] of before.objects)if(!after.objects.has(key))add('session',t.name,t.type==='token'?'Token removed':'Asset removed');
 return out;
}
function entry(e,ctx,now){
 return {at:now,category:Object.hasOwn(labels,e.category)?e.category:'session',subject:str(e.subject),message:str(e.message,1000),scene:str(ctx.scene||'Local scene'),round:Math.max(1,num(ctx.round)),turn:Math.max(0,num(ctx.turn)),preparing:!!ctx.preparing};
}
function validEntry(e){return !!e&&Number.isFinite(e.at)&&e.at>=0&&e.at<=8640000000000000&&Object.hasOwn(labels,e.category)&&['subject','message','scene'].every(k=>typeof e[k]==='string'&&e[k].length<=(k==='message'?1000:120))&&Number.isFinite(e.round)&&Number.isFinite(e.turn)}
function filter(entries,{category='',scene='',round='',query=''}={}){
 const q=String(query).trim().toLowerCase();
 return entries.filter(e=>(!category||e.category===category)&&(!scene||e.scene===scene)&&(round===''||e.round===Number(round))&&(!q||[e.subject,e.message,e.scene,labels[e.category]].some(v=>String(v).toLowerCase().includes(q))));
}
function playerState(data={}){
 const c=data.combatTracker||{},active=(data.tokens||[]).find(t=>t.id===c.activeTokenId);
 return{round:Math.max(1,num(c.round)),turn:Math.max(0,num(c.turn)),epoch:num(data.sceneRestoreEpoch),paused:data.scenePreparationPaused===true,active:active?.id||null,name:active?.playerInfo?.name===true?str(active.name):''};
}
function playerNotice(before,after){
 if(!before)return '';
 if(before.paused!==after.paused)return after.paused?'The GM is preparing a scene.':'Live scene resumed.';
 if(after.paused||before.epoch!==after.epoch)return '';
 if(after.active&&before.active!==after.active)return after.name?'Turn started: '+after.name:'A visible combatant started its turn.';
 if(before.round!==after.round)return 'Round '+after.round+' started.';
 if(before.turn!==after.turn)return 'Round '+after.round+' · Turn '+after.turn;
 return '';
}
return Object.freeze({labels,compact,diff,movementText,entry,validEntry,filter,playerState,playerNotice});
});
