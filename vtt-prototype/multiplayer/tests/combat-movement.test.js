'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const M=require('../../combat-movement.js');
const start={x:1,y:1,z:0};
test('track confirmed grid segments independently, including diagonal and vertical movement',()=>{
 let m=M.record({kind:'daeva',level:6},start,{x:3,y:3,z:5});
 assert.equal(m.used,10);assert.equal(m.horizontal,10);assert.equal(m.ascended,5);
 m=M.record(m,{x:3,y:3,z:5},{x:4,y:3,z:5});
 assert.equal(m.used,15);assert.equal(M.summary(m,5).allowance,30);assert.equal(M.summary(m,5).remaining,15);
 assert.equal(M.reset(m).used,0);assert.equal(M.reset(m).slotsCurrent,4);
});
test('fixed Daeva and Bastion direction speeds, despite walking bonuses',()=>{
 for(const [kind,factor] of [['daeva',1],['bastion',2]]){
  const m={kind,groundSpeed:75};
  assert.equal(M.summary(m,30).allowance,45*factor);
  assert.equal(M.summary(M.record(m,{...start,z:30},{...start,z:35}),35).allowance,30*factor);
  assert.equal(M.summary(M.record(m,{...start,z:30},{...start,z:25}),25).allowance,60*factor);
  assert.equal(M.summary(m,0).allowance,75);
 }
 assert.equal(M.summary({groundSpeed:40,override:70,used:45}).remaining,25);
 assert.equal(M.summary({groundSpeed:40,override:0,used:5}).remaining,0);
});
test('layer and mixed direction restrictions are advisory, not hard rejections',()=>{
 let m=M.record({kind:'daeva'},start,{...start,z:30});
 assert.equal(M.summary(m,30).layerSpent,true);assert.equal(M.summary(m,30).remaining,0);
 m=M.record(m,{...start,z:30},{...start,z:25});
 assert.match(M.summary(m,25).warnings.join(' '),/ascent and descent/);
 assert.equal(M.summary(M.record({kind:'bastion'},start,{...start,z:5}),5).remaining,0);
 assert.match(M.summary(M.record({kind:'bastion'},start,{...start,z:65}),65).warnings.join(' '),/60 ft layer allowance/);
 assert.match(M.summary({kind:'daeva'},95).warnings.join(' '),/Legendary/);
});
test('Flight Slots are independent, bounded, and resolve once per explicit active turn',()=>{
 assert.deepEqual([1,2,3,6,9,13,17,20].map(l=>M.defaultSlots('daeva',l)),[2,2,3,4,5,6,7,8]);
 assert.deepEqual([1,10,11,20].map(l=>M.defaultSlots('bastion',l)),[3,3,5,5]);
 const pilot=M.normalize({kind:'daeva',level:11,slotsCurrent:3});
 const bastion=M.endTurn({kind:'bastion',level:11,slotsCurrent:2},30);
 assert.equal(bastion.movement.slotsCurrent,1);assert.equal(pilot.slotsCurrent,3);
 assert.equal(M.endTurn(pilot,0).movement.slotsCurrent,4);
 assert.equal(M.endTurn({...pilot,aether:'saturated'},30).delta,0);
 assert.equal(M.endTurn({...pilot,aether:'depleted'},30).delta,0);
 const empty=M.endTurn({...pilot,slotsCurrent:1},30);assert.equal(empty.delta,-1);assert.match(empty.warnings.join(' '),/Emergency Landing/);
 assert.equal(M.endTurn({...pilot,slotsCurrent:5},0).delta,0);
 assert.equal(M.normalize({kind:'daeva',slotsMax:4,slotsCurrent:50}).slotsCurrent,4);
 assert.equal(M.normalize({kind:'none',slotsCurrent:3}).slotsCurrent,0);
});
