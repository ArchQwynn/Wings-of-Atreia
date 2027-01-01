/* Wings of Atreia: scene-local overlay and backup normalization. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.WoAVTTScenePersistence=api})(typeof window!=='undefined'?window:globalThis,function(){
'use strict';
const MAX_OVERLAYS=500,LEGACY_OVERLAY_KEY='woa-vtt-tactical-overlays-v1';
const kinds=new Set(['aura','line','cone','circle','cube','arrow']);
const number=(v,d,min,max)=>v===null||v===''||v===undefined||!Number.isFinite(Number(v))?d:Math.max(min,Math.min(max,Number(v)));
function normalizeOverlays(input,tokenIds=null){
 if(!Array.isArray(input))return [];
 const out=[],seen=new Set();
 for(const s of input.slice(0,MAX_OVERLAYS)){
  if(!s||typeof s!=='object'||!kinds.has(s.kind)||!Number.isFinite(Number(s.x))||!Number.isFinite(Number(s.y))||s.x===null||s.y===null)continue;
  const id=String(s.id||'overlay-'+out.length).slice(0,100);
  if(seen.has(id))continue;seen.add(id);
  const tokenId=s.kind==='aura'&&typeof s.tokenId==='string'&&s.tokenId?s.tokenId:null;
  if(tokenId&&tokenIds&&!tokenIds.has(tokenId))continue;
  const x=number(s.x,0,-10000,10000),y=number(s.y,0,-10000,10000),range=number(s.range,6,.1,200),width=number(s.width,2,1,20);
  out.push({id,kind:s.kind,x,y,endX:number(s.endX,x+range,-10000,10000),endY:number(s.endY,y,-10000,10000),range,width,angle:number(s.angle,60,30,120),color:/^#[0-9a-f]{6}$/i.test(s.color||'')?s.color:'#55c8ff',opacity:number(s.opacity,.28,.08,.75),visibility:s.visibility==='players'?'players':'gm',tokenId});
 }
 return out;
}
function playerOverlays(input,visibleTokenIds){return normalizeOverlays(input,visibleTokenIds).filter(s=>s.visibility==='players')}
function migrateLegacyOverlays(collection,legacy){
 if(collection.overlayMigrationDone===true)return false;
 const active=collection.scenes.find(s=>s.id===collection.activeSceneId)||collection.scenes[0];
 if(active?.data&&!Array.isArray(active.data.tacticalOverlays)){
  active.data.tacticalOverlays=normalizeOverlays(legacy,new Set((active.data.tokens||[]).map(t=>String(t.id))));
 }
 // Every other legacy scene is empty by definition. Do not copy global overlays.
 for(const s of collection.scenes)if(s.data&&!Array.isArray(s.data.tacticalOverlays))s.data.tacticalOverlays=[];
 collection.overlayMigrationDone=true;return true;
}
function transferAttachedOverlays(source,target,tokenId){
 const moved=(source.tacticalOverlays||[]).filter(s=>s.kind==='aura'&&s.tokenId===tokenId);
 source.tacticalOverlays=(source.tacticalOverlays||[]).filter(s=>!(s.kind==='aura'&&s.tokenId===tokenId));
 const retained=(target.tacticalOverlays||[]).filter(s=>!(s.kind==='aura'&&s.tokenId===tokenId)),ids=new Set(retained.map(s=>s.id));
 for(const overlay of moved){let id=overlay.id,n=1;while(ids.has(id))id=overlay.id.slice(0,85)+'-transfer-'+n++;ids.add(id);retained.push({...overlay,id})}
 target.tacticalOverlays=normalizeOverlays(retained,new Set((target.tokens||[]).map(t=>String(t.id))));
 return moved.length;
}
function blankScene(snapshot){
 return {...snapshot,terrain:{},walls:[],map:null,fog:{enabled:false,defaultRevealed:false,exceptions:[]},attachments:[],objectGroups:[],gmNotesPins:[],assets:[],tokens:[],tacticalOverlays:[],movementIndicator:null,selected:null,combatTracker:{round:1,turn:0,activeTokenId:null}};
}
// Collection metadata is GM-local and deliberately never included in a player snapshot.
function sceneMetadata(scene){return {folder:String(scene?.folder||'').trim().slice(0,80),notes:String(scene?.notes||'').slice(0,10000),archivedAt:typeof scene?.archivedAt==='string'&&scene.archivedAt?scene.archivedAt:null}}
const copy=v=>JSON.parse(JSON.stringify(v));
function duplicateScene(snapshot,environmentOnly,makeId){
 const data=copy(snapshot);
 const ids=new Map();
 if(environmentOnly){data.tokens=[];data.selected=null;data.combatTracker={round:1,turn:0,activeTokenId:null};data.movementIndicator=null;data.tacticalOverlays=(data.tacticalOverlays||[]).filter(o=>!o.tokenId);data.attachments=(data.attachments||[]).filter(e=>!e.a.startsWith('token:')&&!e.b.startsWith('token:'));data.objectGroups=(data.objectGroups||[]).map(g=>({...g,members:g.members.filter(k=>!k.startsWith('token:'))})).filter(g=>g.members.length);for(const a of data.assets||[])if(a.advanced?.relation?.parent.startsWith('token:'))delete a.advanced.relation;return data}
 // New token IDs keep a duplicated encounter independent of its source.
 for(const t of data.tokens||[]){const id=makeId();ids.set(t.id,id);t.id=id}
 const key=k=>k.startsWith('token:')?'token:'+(ids.get(k.slice(6))||k.slice(6)):k;
 for(const t of data.tokens||[])t.runeMarks=(t.runeMarks||[]).map(m=>({...m,assassinId:ids.get(m.assassinId)||m.assassinId}));
 for(const o of data.tacticalOverlays||[])if(o.tokenId)o.tokenId=ids.get(o.tokenId)||o.tokenId;
 for(const e of data.attachments||[]){e.a=key(e.a);e.b=key(e.b)}
 for(const o of [...(data.tokens||[]),...(data.assets||[])])if(o.advanced?.relation)o.advanced.relation.parent=key(o.advanced.relation.parent);
 for(const g of data.objectGroups||[])g.members=g.members.map(key);
 if(data.selected)data.selected=ids.get(data.selected)||null;
 if(data.combatTracker?.activeTokenId)data.combatTracker.activeTokenId=ids.get(data.combatTracker.activeTokenId)||null;
 if(data.movementIndicator?.type==='token')data.movementIndicator.tokenId=ids.get(data.movementIndicator.tokenId)||null;
 return data;
}
function transferTokens(sourceInput,targetInput,ids,resetMovement){
 const source=copy(sourceInput),target=copy(targetInput),selected=new Set(ids),moved=(source.tokens||[]).filter(t=>selected.has(t.id));
 if(!moved.length||moved.length!==selected.size)throw Error('One or more selected tokens are unavailable.');
 const targetIds=new Set((target.tokens||[]).map(t=>t.id));
 if(moved.some(t=>targetIds.has(t.id)))throw Error('Destination already contains a selected character. Remove the duplicate first.');
 if(targetIds.size+moved.length>500)throw Error('Destination would exceed the 500-token limit.');
 const auras=(source.tacticalOverlays||[]).filter(s=>s.kind==='aura'&&selected.has(s.tokenId));
 if((target.tacticalOverlays||[]).length+auras.length>MAX_OVERLAYS)throw Error('Destination has too many overlays.');
 const moves=k=>k.startsWith('token:')&&selected.has(k.slice(6));
 const edges=(source.attachments||[]).filter(e=>moves(e.a)&&moves(e.b));
 source.attachments=(source.attachments||[]).filter(e=>!moves(e.a)&&!moves(e.b));
 if((target.attachments||[]).length+edges.length>1000)throw Error('Destination has too many attachments.');
 target.attachments=[...(target.attachments||[]),...edges];
 source.objectGroups=(source.objectGroups||[]).map(g=>({...g,members:g.members.filter(k=>!moves(k))})).filter(g=>g.members.length);
 for(const o of [...(source.tokens||[]),...(source.assets||[])]){const r=o.advanced?.relation;if(r&&moves(r.parent)!==(selected.has(o.id)&&source.tokens.includes(o)))delete o.advanced.relation}
 source.tokens=source.tokens.filter(t=>!selected.has(t.id));
 target.tokens=[...(target.tokens||[]),...moved.map(t=>{if(t.combatMovement)t.combatMovement=resetMovement(t.combatMovement);return t})];
 for(const t of moved)transferAttachedOverlays(source,target,t.id);
 if(selected.has(source.selected))source.selected=source.tokens[0]?.id||null;
 if(selected.has(source.combatTracker?.activeTokenId))source.combatTracker.activeTokenId=null;
 if(source.movementIndicator?.type==='token'&&selected.has(source.movementIndicator.tokenId))source.movementIndicator=null;
 target.selected=moved[0].id;
 return {source,target,moved};
}
return Object.freeze({sceneMetadata,duplicateScene,transferTokens,normalizeOverlays,playerOverlays,migrateLegacyOverlays,transferAttachedOverlays,blankScene,MAX_OVERLAYS,LEGACY_OVERLAY_KEY});
});
