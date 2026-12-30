/* Wings of Atreia: advisory per-token combat movement and Flight Slots.
   Keep this computation pure; the GM owns changes to the scene. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.WoAVTTCombatMovement=api})(typeof window!=='undefined'?window:globalThis,function(){
'use strict';
const profiles=['none','daeva','bastion','other'],states=['stable','saturated','depleted'];
const number=(v,d=0,min=0,max=10000)=>v===null||v===''||v===undefined||!Number.isFinite(Number(v))?d:Math.max(min,Math.min(max,Math.round(Number(v)*10)/10));
function defaultSlots(kind,level){
 level=Math.round(number(level,1,1,20));
 if(kind==='bastion')return level<=10?3:5;
 if(kind!=='daeva')return 0;
 return level<=2?2:level<=5?3:level<=8?4:level<=12?5:level<=16?6:level<=19?7:8;
}
function normalize(raw={}){
 raw=raw&&typeof raw==='object'?raw:{};
 const kind=profiles.includes(raw.kind)?raw.kind:'none',level=Math.round(number(raw.level,1,1,20));
 const slotsMax=kind==='daeva'||kind==='bastion'?Math.round(number(raw.slotsMax,defaultSlots(kind,level),0,99)):0;
 return{kind,level,groundSpeed:number(raw.groundSpeed,30,0,1000),otherFlightSpeed:number(raw.otherFlightSpeed,30,0,1000),override:raw.override===null||raw.override===''||raw.override===undefined?null:number(raw.override,0,0,1000),aether:states.includes(raw.aether)?raw.aether:'stable',legendary:raw.legendary===true,slotsMax,slotsCurrent:Math.round(number(raw.slotsCurrent,slotsMax,0,slotsMax)),used:number(raw.used,0,0,100000),horizontal:number(raw.horizontal,0,0,100000),ascended:number(raw.ascended,0,0,100000),descended:number(raw.descended,0,0,100000),airborneMovement:raw.airborneMovement===true};
}
function reset(raw){return{...normalize(raw),used:0,horizontal:0,ascended:0,descended:0,airborneMovement:false,override:normalize(raw).override}}
function segment(before,after,feetPerGrid=5){
 if(!before||!after||!['x','y','z'].every(k=>Number.isFinite(Number(before[k]))&&Number.isFinite(Number(after[k]))))return{horizontal:0,ascended:0,descended:0,distance:0,airborne:false};
 const horizontal=Math.max(Math.abs(Number(after.x)-Number(before.x)),Math.abs(Number(after.y)-Number(before.y)))*feetPerGrid,dz=Number(after.z)-Number(before.z);
 // A grid-based advisory measurement, not terrain/pathfinding or a rules engine.
 return{horizontal,ascended:Math.max(0,dz),descended:Math.max(0,-dz),distance:Math.max(horizontal,Math.abs(dz)),airborne:Number(before.z)>0||Number(after.z)>0};
}
function record(raw,before,after,feetPerGrid=5){
 const m=normalize(raw),s=segment(before,after,feetPerGrid);
 return normalize({...m,used:m.used+s.distance,horizontal:m.horizontal+s.horizontal,ascended:m.ascended+s.ascended,descended:m.descended+s.descended,airborneMovement:m.airborneMovement||s.airborne});
}
function summary(raw,z=0){
 const m=normalize(raw),airborne=Number(z)>0,flight=airborne||m.airborneMovement,usesSlots=m.kind==='daeva'||m.kind==='bastion',vertical=m.ascended>0||m.descended>0,mixed=m.ascended>0&&m.descended>0;
 let direction='ground',base=m.groundSpeed;
 if(flight){
  direction=m.ascended>0?'ascending':m.descended>0?'descending':'horizontal';
  if(m.kind==='daeva'||m.kind==='bastion'){base=(direction==='ascending'?30:direction==='descending'?60:45)*(m.kind==='bastion'?2:1)}
  else if(m.kind==='other')base=m.otherFlightSpeed;
 }
 const allowance=m.override===null?base:m.override,layerLimit=m.kind==='bastion'?60:30;
 // Official rule: a complete altitude-layer change consumes movement. Bastion
 // rules additionally state changing altitude consumes its movement for the turn.
 const layerSpent=usesSlots&&(m.kind==='bastion'?vertical:Math.max(m.ascended,m.descended)>=30);
 const remaining=layerSpent?0:Math.max(0,allowance-m.used),warnings=[];
 if(m.used>allowance)warnings.push('Movement allowance exceeded by '+(m.used-allowance)+' ft.');
 if(layerSpent)warnings.push('Altitude change consumes remaining movement under the layer rule.');
 if(mixed&&usesSlots)warnings.push('Voluntary ascent and descent in the same turn require GM review.');
 if(usesSlots&&Math.max(m.ascended,m.descended)>layerLimit)warnings.push('Altitude change exceeds the '+layerLimit+' ft layer allowance.');
 if(airborne&&usesSlots&&!m.legendary&&Number(z)>90)warnings.push('Above 90 ft: verify access to the Legendary layer.');
 if(airborne&&m.aether==='depleted'&&m.kind!=='none')warnings.push('Depleted Aether: resolve loss of Aether-supported flight.');
 if(airborne&&usesSlots&&m.aether==='stable'&&m.slotsCurrent===0)warnings.push('No Flight Slots remaining — GM must resolve falling / Emergency Landing.');
 if(airborne&&m.kind==='none')warnings.push('Airborne token has no flight profile; configure it if this creature uses flight.');
 return{...m,airborne,flight,direction,base,allowance,remaining,layerSpent,usesSlots,warnings};
}
function endTurn(raw,z=0){
 const m=normalize(raw),prior=m.slotsCurrent,airborne=Number(z)>0;
 if(m.kind==='daeva'||m.kind==='bastion'){
  if(!airborne)m.slotsCurrent=Math.min(m.slotsMax,m.slotsCurrent+1);
  else if(m.aether==='stable')m.slotsCurrent=Math.max(0,m.slotsCurrent-1);
 }
 return{movement:m,delta:m.slotsCurrent-prior,warnings:summary(m,z).warnings};
}
return Object.freeze({normalize,defaultSlots,reset,segment,record,summary,endTurn});
});
