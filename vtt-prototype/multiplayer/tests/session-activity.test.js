const {test}=require('node:test');
const assert=require('node:assert/strict');
const A=require('../../session-activity.js');
const clone=x=>structuredClone(x);
const scene=()=>({combatTracker:{round:1,turn:0,activeTokenId:null},tokens:[{id:'ranger',name:'Ranger',x:0,y:0,z:0,assignment:'specific',status:{hpCurrent:30,hpMaximum:30,ac:15},className:'Ranger',classResource:{Focus:{current:3,maximum:4}},conditions:[],runeMarks:[],combatMovement:{slotsCurrent:2,slotsMax:2,aether:'stable'}},{id:'secret',name:'Secret enemy',assignment:'gm',x:0,y:2,z:0,status:{hpCurrent:23}}],assets:[{id:'crate',name:'Crate',x:0,y:0,z:0}]});
const context={scene:'Dungeon',sceneId:'scene-1',preparing:false};
const compare=(a,b,approved)=>A.diff(A.compact(a,context),A.compact(b,context),approved);
test('history ignores repeated scene saves, camera/framing, image data and note pins',()=>{
 const a=scene(),b=clone(a);b.camera={zoom:99};b.tokens[0].image='secret image';b.gmNotesPins=[{note:'secret'}];b.selected='secret';
 assert.deepEqual(compare(a,b),[]);assert.ok(!JSON.stringify([...A.compact(b).objects]).includes('secret image'));
});
test('committed ground and upward movement use actual coordinates and 5-ft grid',()=>{
 const a=scene(),b=clone(a);Object.assign(b.tokens[0],{x:2,y:1,z:15});b.assets[0].x=1;
 const events=compare(a,b);assert.equal(events.length,2);assert.match(events[0].message,/Flight · 10 ft horizontal · altitude 0 → 15 ft/);assert.match(events[1].message,/Ground movement · 5 ft horizontal/);
});
test('approved movement has one explicit record; attached objects still record movement',()=>{
 const a=scene(),b=clone(a);b.tokens[0].x=2;b.assets[0].x=2;
 assert.deepEqual(compare(a,b,{type:'token',id:'ranger'}).map(e=>e.subject),['Crate']);
});
test('combat changes, including life status, conditions, resources, rune marks and flight slots',()=>{
 const a=scene(),b=clone(a);b.combatTracker={round:2,turn:1,activeTokenId:'ranger'};
 const t=b.tokens[0];Object.assign(t.status,{hpCurrent:12,tempHp:4,lifeStatus:'Unconscious'});
 t.conditions=[{name:'Restrained',durationType:'round',remaining:2}];t.classResource.Focus.current=1;t.runeMarks=[{assassinId:'secret',count:2}];t.combatMovement.slotsCurrent=1;
 const messages=compare(a,b).map(x=>x.message).join('\n');
 for(const s of ['Round 1 → 2','Turn 0 → 1','Turn started','HP · 30 → 12','Temporary HP · 0 → 4','Life status · Alive → Unconscious','Condition applied: Restrained','Focus · 3/4 → 1/4','Rune Marks (Secret enemy) · 0 → 2','Flight Slots · 2/2 → 1/2'])assert.ok(messages.includes(s),s);
 const c=clone(b);c.tokens[0].conditions=[];c.combatTracker.activeTokenId=null;
 assert.match(compare(b,c).map(x=>x.message).join('\n'),/Condition removed or expired: Restrained/);
});
test('condition order and resource insertion order do not cause duplicate events',()=>{
 const a=scene();a.tokens[0].conditions=[{name:'A',durationType:'round',remaining:1},{name:'B',durationType:'turn',remaining:2}];const b=clone(a);b.tokens[0].conditions.reverse();
 assert.deepEqual(compare(a,b),[]);
});
test('filters combine category, character, scene, and round; bounded entry preserves plain text',()=>{
 const e=A.entry({category:'note',subject:'<script>',message:'x'.repeat(1100)},{...context,round:2,turn:4,preparing:true},1000);
 assert.equal(e.message.length,1000);assert.equal(e.subject,'<script>');assert.equal(e.preparing,true);assert.ok(A.validEntry(e));
 const records=[e,A.entry({category:'combat',subject:'Ranger',message:'HP changed'},{...context,round:3},1001)];
 assert.deepEqual(A.filter(records,{category:'combat',query:'RANGER',scene:'Dungeon',round:'3'}),[records[1]]);
 assert.deepEqual(A.filter(records,{category:'note',round:'3'}),[]);
});
test('player notice projection uses only filtered active token and permitted name, never stats',()=>{
 const a={combatTracker:{round:1,turn:0,activeTokenId:'secret'},tokens:[]};
 const p=A.playerState(a);assert.equal(p.name,'');assert.equal(p.active,null);assert.equal(A.playerNotice(null,p),'');
 const b=A.playerState({...a,combatTracker:{round:1,turn:0,activeTokenId:'ranger'},tokens:[{id:'ranger',name:'PRIVATE',playerInfo:{name:false},status:{hpCurrent:12},description:'SECRET'}]});
 assert.equal(b.name,'');assert.equal(A.playerNotice(p,b),'A visible combatant started its turn.');assert.doesNotMatch(JSON.stringify(b),/PRIVATE|SECRET|hpCurrent/);
 const c=A.playerState({...a,combatTracker:{round:1,turn:0,activeTokenId:'ranger'},tokens:[{id:'ranger',name:'Ranger',playerInfo:{name:true}}]});
 assert.equal(A.playerNotice(p,c),'Turn started: Ranger');assert.equal(A.playerNotice(c,c),'');
});
test('player reconnect and preparation do not replay private scene or historical events',()=>{
 const a=A.playerState({combatTracker:{round:2,turn:1},sceneRestoreEpoch:1});
 const b={...a,paused:true,epoch:2};assert.equal(A.playerNotice(a,b),'The GM is preparing a scene.');assert.equal(A.playerNotice(b,{...b,turn:3}),'');
 assert.equal(A.playerNotice(b,{...a,epoch:3}),'Live scene resumed.');assert.equal(A.playerNotice(null,a),'');assert.equal(A.playerNotice(a,{...a,epoch:2,round:5}),'');
});
