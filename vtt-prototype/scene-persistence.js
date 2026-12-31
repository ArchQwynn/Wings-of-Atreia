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
return Object.freeze({normalizeOverlays,playerOverlays,migrateLegacyOverlays,transferAttachedOverlays,blankScene,MAX_OVERLAYS,LEGACY_OVERLAY_KEY});
});
