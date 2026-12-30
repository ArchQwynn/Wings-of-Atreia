'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const D=require('../../dungeon-structures.js');
const wall=(extra={})=>D.normalizeWall({id:'w',name:'Dungeon wall',x1:0,y1:0,x2:8,y2:0,height:15,thickness:2,snapMode:'line',...extra});
const door=(kind='single',extra={})=>D.normalizeDoor({id:kind,kind,center:50,width:kind==='double'?10:5,height:10,...extra});
test('legacy wall snapshots preserve dimensions, snap mode and default straight shape',()=>{
 const w=wall();assert.equal(w.shape,'line');assert.equal(w.snapMode,'line');assert.deepEqual(D.points(w),[{x:0,y:0},{x:8,y:0}]);
 assert.equal(D.pieces(w,true).length,1);assert.equal(D.pieces(w,true)[0].thickness,2);
 assert.deepEqual(D.normalizeWall(w),w);
});
test('signed curved walls and circles have finite, bounded tessellations and expected geometry',()=>{
 const up=D.points(wall({shape:'curve',bow:10})),down=D.points(wall({shape:'curve',bow:-10}));
 assert.equal(up[0].x,0);assert.equal(up.at(-1).x,8);
 assert.ok(Math.max(...up.map(p=>p.y))>1.9);assert.ok(Math.min(...down.map(p=>p.y))< -1.9);
 const c=wall({shape:'circle',x1:2,y1:1,x2:5,y2:1}),ps=D.points(c);
 assert.ok(ps.length>=25&&ps.length<=129);for(const p of ps)assert.ok(Math.abs(Math.hypot(p.x-2,p.y-1)-3)<1e-9);
 assert.ok(D.pieces(c).every(p=>p._noStartCap&&p._noEndCap));
 assert.ok(D.points(wall({shape:'circle',x2:10000})).length<=129);
});
test('doorway layout rejects overlapping and off-wall openings, and curved wall doors',()=>{
 const a=door('single',{center:25}),b=door('double',{center:75});
 assert.ok(D.doorLayout(wall(),[a,b]));assert.equal(D.doorLayout(wall(),[a,{...b,center:25}]),null);
 assert.equal(D.doorLayout(wall(),[{...b,center:0}]),null);
 assert.equal(D.doorLayout(wall({shape:'curve'}),[a]),null);
 assert.equal(D.normalizeWall({...wall(),doors:[a,{...b,center:25}]}).doors.length,1);
});
test('closed doors fill their opening; opening rotates leaves and excludes lintel from the 2D gap',()=>{
 for(const kind of ['single','double']){
  const closed=wall({doors:[door(kind)]}),open=wall({doors:[door(kind,{open:true})]});
  const solid=D.pieces(closed,true).filter(p=>p._door);
  assert.equal(solid.length,kind==='single'?1:2);assert.ok(solid.every(p=>p.y1===0&&p.y2===0));
  const pieces=D.pieces(open,true),leaves=pieces.filter(p=>p._door);
  assert.equal(leaves.length,kind==='single'?1:2);assert.ok(leaves.every(p=>Math.abs(p.x1-p.x2)<1e-8&&p.y2>0));
  const slot=D.doorway(open,open.doors[0]),mid=(slot.start+slot.end)/2*8;
  assert.ok(!pieces.some(p=>!p._door&&Math.min(p.x1,p.x2)<mid&&mid<Math.max(p.x1,p.x2)));
  assert.ok(D.pieces(open,false).some(p=>p._lintel&&p.height===5&&p.altitude===10));
  assert.equal(D.pieces(open,true).filter(p=>p._lintel).length,0);
 }
});
test('concealed secrets produce the same public snapshot and geometry as an uninterrupted wall',()=>{
 const solid=wall(),secret=wall({doors:[door('secret',{open:true,revealed:false})]});
 assert.equal(secret.doors[0].open,false);assert.deepEqual(D.forPlayer(secret),D.forPlayer(solid));
 assert.deepEqual(D.pieces(secret,false,true),D.pieces(solid,false,true));
 const shown=wall({doors:[door('secret',{revealed:true,open:true})]});
 const publicDoor=D.forPlayer(shown).doors[0];assert.equal(publicDoor.kind,'single');assert.equal(publicDoor.open,true);
 assert.equal(D.normalizeWall(shown).doors[0].kind,'secret');assert.equal(D.normalizeWall(shown).doors[0].revealed,true);
});
test('normalize deep copies door records so scene undo/export snapshots cannot mutate original doors',()=>{
 const w=wall({doors:[door()]});const snapshot=D.normalizeWall(w);w.doors[0].open=true;assert.equal(snapshot.doors[0].open,false);
});
