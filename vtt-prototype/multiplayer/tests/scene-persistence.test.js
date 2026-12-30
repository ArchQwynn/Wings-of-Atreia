'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const S=require('../../scene-persistence.js');
const shape=(id,extra={})=>({id,kind:'circle',x:1,y:2,visibility:'players',...extra});
test('overlay normalization is bounded, detached from input, safe by default and retains geometry',()=>{
 const input=[shape('line',{kind:'line',endX:5,endY:6,opacity:99,color:'#112233',visibility:'unknown'}),shape('line'),shape('invalid',{kind:'html'}),shape('bad',{x:null})];
 const [one]=S.normalizeOverlays(input);assert.equal(S.normalizeOverlays(input).length,1);assert.equal(one.endX,5);assert.equal(one.endY,6);assert.equal(one.opacity,.75);assert.equal(one.visibility,'gm');assert.equal(one.color,'#112233');one.x=50;assert.equal(input[0].x,1);assert.equal(S.normalizeOverlays(Array.from({length:600},(_,i)=>shape(String(i)))).length,500);
});
test('legacy overlays migrate once only into the active scene, excluding orphan auras',()=>{
 const collection={activeSceneId:'b',scenes:[{id:'a',data:{tokens:[]}},{id:'b',data:{tokens:[{id:'t'}]}}]};
 assert.equal(S.migrateLegacyOverlays(collection,[shape('public'),shape('linked',{kind:'aura',tokenId:'t'}),shape('orphan',{kind:'aura',tokenId:'gone'})]),true);
 assert.deepEqual(collection.scenes[0].data.tacticalOverlays,[]);assert.deepEqual(collection.scenes[1].data.tacticalOverlays.map(s=>s.id),['public','linked']);
 assert.equal(S.migrateLegacyOverlays(collection,[shape('other')]),false);assert.equal(collection.scenes[1].data.tacticalOverlays.length,2);
});
test('existing scene-local overlay data wins over stale legacy data',()=>{
 const c={activeSceneId:'a',scenes:[{id:'a',data:{tokens:[],tacticalOverlays:[]}}]};S.migrateLegacyOverlays(c,[shape('stale')]);assert.deepEqual(c.scenes[0].data.tacticalOverlays,[]);
});
test('blank scenes clear all battlefield and combat content but preserve settings',()=>{
 const data=S.blankScene({gridDisplay:{color:'#123456'},terrain:{a:1},map:{image:'map'},walls:[{}],tokens:[{}],assets:[{}],attachments:[{}],objectGroups:[{}],gmNotesPins:[{}],tacticalOverlays:[shape('a')],movementIndicator:{},selected:'t',combatTracker:{round:7,turn:1,activeTokenId:'t'}});
 for(const key of ['walls','tokens','assets','attachments','objectGroups','gmNotesPins','tacticalOverlays'])assert.deepEqual(data[key],[]);
 assert.deepEqual(data.terrain,{});assert.equal(data.map,null);assert.equal(data.movementIndicator,null);assert.deepEqual(data.combatTracker,{round:1,turn:0,activeTokenId:null});assert.equal(data.gridDisplay.color,'#123456');
});
test('token transfer moves its linked auras, leaves independent overlays and resolves collisions',()=>{
 const source={tokens:[],tacticalOverlays:[shape('a',{kind:'aura',tokenId:'t'}),shape('b'),shape('c',{kind:'aura',tokenId:'other'})]};
 const target={tokens:[{id:'t'}],tacticalOverlays:[shape('a'),shape('old',{kind:'aura',tokenId:'t'})]};
 assert.equal(S.transferAttachedOverlays(source,target,'t'),1);
 assert.deepEqual(source.tacticalOverlays.map(s=>s.id),['b','c']);assert.deepEqual(target.tacticalOverlays.map(s=>s.id),['a','a-transfer-1']);assert.equal(target.tacticalOverlays[1].tokenId,'t');
});
test('public snapshots exclude private shapes and auras attached to hidden tokens',()=>{
 const input=[shape('public'),shape('private',{visibility:'gm'}),shape('hidden',{kind:'aura',tokenId:'hidden'}),shape('visible',{kind:'aura',tokenId:'visible'})];
 assert.deepEqual(S.playerOverlays(input,new Set(['visible'])).map(s=>s.id),['public','visible']);assert.equal(input.length,4);
});
