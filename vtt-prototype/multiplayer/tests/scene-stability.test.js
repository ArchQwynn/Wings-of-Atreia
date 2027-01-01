'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const DungeonStructures=require('../../dungeon-structures.js');
const ScenePersistence=require('../../scene-persistence.js');
const Fog=require('../../fog-of-war.js');
const WoAVTTAdvanced=require('../../advanced-objects.js');
const app=readFileSync(path.join(__dirname,'../../app.js'),'utf8');
const overlays=readFileSync(path.join(__dirname,'../../overlay.js'),'utf8');
const extract=(from,to,source=app)=>{
 const start=source.indexOf(from),end=source.indexOf(to,start+from.length);
 assert.ok(start>=0&&end>start);
 return source.slice(start,end);
};

test('player snapshots preserve public token visibility but redact non-owner private status and spare images',()=>{
 const status={hpCurrent:42,hpMaximum:60,tempHp:3,ac:17,lifeStatus:'Alive'};
 const common={combatMovement:{kind:'daeva',slotsCurrent:3},visibility:'players',hidden:false,name:'Token',description:'Visible description',image:'image',imageSlots:['unused'],conditions:[{name:'Stunned'}],className:'Templar',classResource:{Resolve:{current:3}},status,playerInfo:{name:true,appearance:true,description:true,hp:true,ac:true,conditions:true,classResource:true}};
 const scene={
  combatTracker:{round:1,turn:0,activeTokenId:'gm'},
  walls:[DungeonStructures.normalizeWall({id:'wall-private',x1:0,y1:0,x2:4,y2:0,doors:[{id:'secret',kind:'secret',width:5,center:50,revealed:false}]})],
  tokens:[
   {...common,id:'specific',assignment:'specific',players:['Alice']},
   {...common,id:'shared-specific',assignment:'specific',players:['Alice','Charlie'],specificPlayerInfo:{name:false,appearance:false,description:false,hp:true,ac:true,conditions:true,classResource:true,movement:true,size:false,altitude:false}},
   {...common,id:'mixed-specific',assignment:'specific',players:['Alice'],specificPlayerInfo:{name:true,appearance:true,description:true,hp:false,ac:true,conditions:false,classResource:false,size:true,altitude:true}},
   {...common,id:'assassin',assignment:'specific',players:['Alice'],className:'Assassin'},
   {...common,id:'all',assignment:'all',runeMarks:[{assassinId:'assassin',count:2}]},
   {...common,id:'hidden',assignment:'all',hidden:true},
   {...common,id:'hidden-visibility',assignment:'all',visibility:'gm'},
   {...common,id:'gm',assignment:'gm'},
   {...common,id:'unassigned',assignment:'unassigned',playerInfo:{name:false,appearance:false,description:false,hp:false,ac:false,conditions:false,classResource:false}}
  ],
  assets:[{id:'secret-prop',assignment:'all',visibility:'gm',image:'secret'}],
  tacticalOverlays:[{id:'shown',kind:'circle',x:0,y:0,visibility:'players'},{id:'secret',kind:'circle',x:0,y:0,visibility:'gm'},{id:'hidden-aura',kind:'aura',x:0,y:0,visibility:'players',tokenId:'gm'}],attachments:[{a:'token:specific',b:'token:gm'}],gmNotesPins:[{note:'secret'}],selected:'gm'
 };
 const context={WoAVTTAdvanced,DungeonStructures,ScenePersistence,Fog,sceneSnapshot:()=>structuredClone(scene),state:{selected:'gm',sceneRestoreEpoch:4},window:{},console};
 vm.createContext(context);
 vm.runInContext(extract('function normalizeTokenPlayerInfo','function playerSceneMetadata')+'\nthis.snapshot=buildPlayerSceneSnapshot;',context);
 const alice=context.snapshot('Alice'),bob=context.snapshot('Bob'),local=context.snapshot('');
 const get=(s,id)=>s.tokens.find(t=>t.id===id);
 assert.equal(get(alice,'specific').status.hpCurrent,42);
 assert.equal(get(alice,'specific').combatMovement.slotsCurrent,3);
 assert.equal(get(bob,'specific').combatMovement,undefined);
 assert.equal(get(bob,'shared-specific').combatMovement.slotsCurrent,3);
 assert.equal(get(bob,'all').combatMovement.slotsCurrent,3);
 assert.equal(bob.combatTracker.activeTokenId,null);
 assert.equal(bob.walls[0].doors.length,0);
 assert.equal(alice.walls[0].doors.length,0);
 assert.equal(scene.walls[0].doors.length,1);
 assert.equal(get(bob,'specific').status.hpCurrent,0);
 assert.equal(get(bob,'specific').playerInfo.hp,false);
 assert.equal(get(bob,'specific').conditions.length,0);
 assert.equal(get(bob,'specific').className,'');
 assert.equal(get(local,'specific').status.hpCurrent,0);
 assert.equal(get(bob,'all').status.hpCurrent,42);
 assert.equal(get(bob,'hidden'),undefined);
 assert.equal(get(bob,'hidden-visibility'),undefined);
 const owner=get(context.snapshot(' ALICE '),'shared-specific'),coOwner=get(context.snapshot('Charlie'),'shared-specific'),other=get(bob,'shared-specific');
 for(const token of [owner,coOwner]){assert.equal(token.name,'Token');assert.equal(token.image,'image');assert.equal(token.status.hpCurrent,42);assert.ok(Object.values(token.playerInfo).every(Boolean))}
 assert.equal(other.name,'');assert.equal(other.image,'');assert.equal(other.description,'');
 assert.equal(other.status.hpCurrent,42);assert.equal(other.status.tempHp,3);assert.equal(other.status.ac,17);assert.equal(other.conditions[0].name,'Stunned');assert.equal(other.className,'Templar');assert.equal(other.classResource.Resolve.current,3);
 assert.equal(other.playerInfo.altitude,false);assert.equal(other.playerInfo.size,false);
 assert.equal(other.players.length,0);assert.equal('specificPlayerInfo' in other,false);
 const mixed=get(bob,'mixed-specific');assert.equal(mixed.status.hpCurrent,0);assert.equal(mixed.status.ac,17);assert.equal(mixed.conditions.length,0);assert.equal(mixed.className,'');assert.equal(mixed.playerInfo.size,true);assert.equal(mixed.playerInfo.altitude,true);
 assert.equal(get(alice,'all').runeMarks[0].count,2);assert.equal(get(bob,'all').runeMarks.length,0);
 assert.equal(scene.tokens.find(t=>t.id==='shared-specific').playerInfo.hp,true);
 assert.equal(get(bob,'gm'),undefined);
 assert.equal(get(bob,'unassigned').name,'');
 assert.equal(get(bob,'unassigned').image,'');
 assert.equal(get(alice,'specific').imageSlots.length,0);
 assert.equal(bob.assets.length,0);
 assert.equal(bob.gmNotesPins.length,0);
 assert.equal(bob.attachments.length,0);
 assert.equal(bob.selected,null);
 assert.equal(bob.tacticalOverlays.map(s=>s.id).join(','),'shown');
 assert.equal(bob.sceneRestoreEpoch,4);
 assert.equal(scene.tokens[0].status.hpCurrent,42);
});

test('movement success applies explicit GM coordinates and retains approved arrow',()=>{
 const obj={x:9,y:9,z:9,_dragX:9,_dragY:9};
 const proposal={requestId:'r',objectType:'token',objectId:'ranger',authoritative:{x:0,y:0,z:0}};
 const state={movementIndicator:{preview:true}};
 const context={pendingMoveProposal:proposal,state,objectFromKey:()=>obj,objectKey:()=>'',movementRequestUi:null,movementRequestStatus:()=>{},clearMovementProposal:()=>{}};
 vm.createContext(context);
 vm.runInContext(extract('function receiveMovementResult','function buildPlayerSceneSnapshot'),context);
 const indicator={type:'token',tokenId:'ranger',from:{x:0,y:0},to:{x:2,y:1}};
 context.receiveMovementResult({requestId:'r',ok:true,position:{x:2,y:1,z:5},indicator});
 assert.deepEqual(obj,{x:2,y:1,z:5});
 assert.equal(context.pendingMoveProposal,null);
 assert.deepEqual(state.movementIndicator,indicator);
});

test('the renderer has a single continuous animation loop rather than scheduling on each explicit redraw',()=>{
 const renderBody=extract('function render(){','function renderFrame()');
 assert.equal(renderBody.includes('requestAnimationFrame('),false);
 assert.equal((app.match(/requestAnimationFrame\(renderFrame\)/g)||[]).length,2);
});

test('remote Player Screens do not subscribe to local scene broadcasts; local previews request a snapshot',()=>{
 const init=app.slice(app.lastIndexOf("if(playerScreenMode){sessionRoleEl.value='player'"),app.indexOf("\nif(!playerScreenMode){const pingButton",app.lastIndexOf("if(playerScreenMode){sessionRoleEl.value='player'")));
 function run(remotePlayerMode){
  const channels=[];
  function BroadcastChannel(name){this.name=name;this.messages=[];channels.push(this)}
  BroadcastChannel.prototype.postMessage=function(m){this.messages.push(m)};
  vm.runInNewContext(init,{playerScreenMode:true,remotePlayerMode,sessionRoleEl:{},sessionPlayerNameEl:{},document:{body:{classList:{add(){}}}},BroadcastChannel,playerScreenChannel:null,receivePlayerScene:()=>{}});
  return channels;
 }
 assert.equal(run(true).length,0);
 const local=run(false);
 assert.equal(local.length,1);
 assert.equal(local[0].messages[0].type,'scene-request');
});

test('public tactical overlays omit private or hidden-token-linked auras',()=>{
 const shapes=[{id:'public',visibility:'players',kind:'circle'},{id:'private',visibility:'gm',kind:'circle'},{id:'hidden-aura',visibility:'players',kind:'aura',tokenId:'hidden'},{id:'visible-aura',visibility:'players',kind:'aura',tokenId:'visible'}];
 const ids=new Set(['visible']);
 assert.equal(ScenePersistence.playerOverlays(shapes.map(s=>({...s,x:0,y:0})),ids).map(s=>s.id).join(','),'public,visible-aura');
});

test('GM validates movement without mutation, rejects stale coordinates, assignment or hidden objects, and never exposes hidden positions',()=>{
 const token={id:'ranger',assignment:'specific',players:['Alice'],visibility:'players',x:1,y:2,z:5,locked:false,hidden:false};
 let applied=0;
 const context={isGM:()=>true,objectKey:(type,id)=>type+':'+id,objectFromKey:key=>key==='token:ranger'?token:null,MAX_ALTITUDE:120,ALTITUDE_STEP:5,changeRequestedGroupAltitude:()=>({ok:true,apply:()=>{applied++;return true}})};
 vm.createContext(context);
 vm.runInContext(extract('function movementPosition','function showMovementProposal')+extract('function validatePlayerMovementRequest','function applyApprovedPlayerMovement')+extract('function isAssignedPlayer','function specificTokenPlayerInfo'),context);
 const request={objectType:'token',objectId:'ranger',playerName:' ALICE ',base:{x:1,y:2,z:5},proposed:{x:3,y:4,z:10}};
 const valid=context.validatePlayerMovementRequest(request);
 assert.equal(valid.ok,true);assert.equal(applied,0);assert.equal(token.x,1);
 assert.equal(context.validatePlayerMovementRequest({...request,playerName:'Bob'}).ok,false);
 assert.equal(context.validatePlayerMovementRequest({...request,proposed:{x:3,y:4,z:7}}).ok,false);
 token.players.push('Charlie');assert.equal(context.validatePlayerMovementRequest({...request,accessKey:valid.accessKey}).ok,false);
 token.players.pop();token.x=2;const stale=context.validatePlayerMovementRequest(request);assert.equal(stale.ok,false);assert.equal(stale.position.x,2);
 token.x=1;token.locked=true;assert.equal(context.validatePlayerMovementRequest(request).ok,false);
 token.locked=false;token.visibility='gm';const hidden=context.validatePlayerMovementRequest(request);assert.equal(hidden.ok,false);assert.equal(hidden.position,undefined);
});

test('fogged player snapshots withhold concealed positions, attachments, terrain, map source and turn details',()=>{
 const fog=Fog.stroke({...Fog.normalize(null),enabled:true},{x:0,y:0},{x:0,y:0},1,true);
 const base={visibility:'players',assignment:'all',name:'Unit',footprint:1,x:0,y:0,z:120,status:{hpCurrent:10},playerInfo:{name:true,appearance:true}};
 const scene={tokens:[{...base,id:'seen'},{...base,id:'concealed',x:4},{...base,id:'owner',x:4,assignment:'specific',players:['Alice']},{...base,id:'gm',assignment:'gm'}],assets:[{id:'secret',x:5,y:0,visibility:'players',assignment:'all',width:1,depth:1}],terrain:{'0,0':{height:10},'4,0':{height:20}},walls:[{id:'hidden-wall',x1:4,y1:0,x2:5,y2:0}],tacticalOverlays:[{id:'hidden-overlay',kind:'aura',x:4,y:0,range:1,visibility:'players'}],attachments:[{a:'token:seen',b:'token:concealed'}],gmNotesPins:[{}],combatTracker:{activeTokenId:'concealed'},movementIndicator:{type:'token',tokenId:'seen',from:{x:4,y:0},to:{x:0,y:0}},map:{image:'unredacted'}};
 const context={WoAVTTAdvanced,DungeonStructures,ScenePersistence,Fog,sceneSnapshot:()=>structuredClone(scene),state:{fog,selected:'concealed',sceneRestoreEpoch:1},maskFogMap:()=>({image:'redacted'}),tokenTerrainBase:()=>20,window:{},console};
 vm.createContext(context);vm.runInContext(extract('function normalizeTokenPlayerInfo','function playerSceneMetadata')+'\nthis.snapshot=buildPlayerSceneSnapshot;',context);
 const alice=context.snapshot('Alice'),bob=context.snapshot('Bob');
 assert.equal(alice.tokens.map(t=>t.id).join(','),'seen,owner');assert.equal(alice.tokens[1].fogGround,20);assert.equal(bob.tokens.map(t=>t.id).join(','),'seen');
 assert.equal(Object.keys(bob.terrain).join(','),'0,0');assert.equal(bob.map.image,'redacted');assert.equal(bob.walls.length,0);assert.equal(bob.assets.length,0);assert.equal(bob.tacticalOverlays.length,0);assert.equal(bob.attachments.length,0);assert.equal(bob.gmNotesPins.length,0);assert.equal(bob.combatTracker.activeTokenId,null);assert.equal(bob.movementIndicator,null);
});

test('private preparation filters the frozen live snapshot, not the GM draft, for new players',()=>{
 const fog=Fog.stroke({...Fog.normalize(null),enabled:true},{x:0,y:0},{x:0,y:0},1,true);
 const base={visibility:'players',assignment:'all',name:'Unit',footprint:1,x:0,y:0,z:0,status:{hpCurrent:10}};
 const frozen={fog,tokens:[{...base,id:'live'},{...base,id:'secret-live',x:4},{...base,id:'owner',x:4,assignment:'specific',players:['Alice']}],assets:[],terrain:{'0,0':{height:5},'4,0':{height:20}},walls:[],tacticalOverlays:[],attachments:[],gmNotesPins:[{note:'private'}],map:{image:'live-map'},selected:'live',sceneRestoreEpoch:5};
 const context={WoAVTTAdvanced,DungeonStructures,ScenePersistence,Fog,sceneSnapshot:()=>{throw Error('draft must not be read')},state:{fog:Fog.normalize(null),sceneRestoreEpoch:99},maskFogMap:(m,f)=>{assert.equal(m.image,'live-map');assert.equal(f.enabled,true);return {image:'redacted-live-map'}},footprintTerrainBase:(x,y,w,d,r,terrain)=>terrain['4,0'].height,window:{WoAVTTSceneManager:{frozenPlayerScene:()=>frozen}},console};
 vm.createContext(context);vm.runInContext(extract('function normalizeTokenPlayerInfo','function playerSceneMetadata')+'\nthis.snapshot=buildPlayerSceneSnapshot;',context);
 const alice=context.snapshot('Alice'),bob=context.snapshot('Bob');
 assert.equal(alice.tokens.map(t=>t.id).join(','),'live,owner');assert.equal(alice.tokens[1].fogGround,20);
 assert.equal(bob.tokens.map(t=>t.id).join(','),'live');assert.equal(bob.sceneRestoreEpoch,5);assert.equal(bob.scenePreparationPaused,true);assert.equal(bob.map.image,'redacted-live-map');assert.equal(bob.gmNotesPins.length,0);assert.equal(frozen.tokens.length,3);
});
