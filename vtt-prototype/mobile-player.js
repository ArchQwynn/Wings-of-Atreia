/* Mobile Player Screen: touch gestures and a compact local-controls dock.
   Authoritative movement still goes through the existing GM request workflow. */
(function(){
'use strict';
if(!playerScreenMode)return;
const stage=document.querySelector('.stage-card'),dock=document.getElementById('player-mobile-bottom');
if(!stage||!dock)return;
const $=id=>document.getElementById(id),button=action=>dock.querySelector('[data-mobile-action="'+action+'"]');
const cameraPanel=$('mobile-camera-panel'),altitudePanel=$('mobile-altitude-panel'),slider=$('mobile-altitude-slider'),info=$('player-token-info');
const HOLD_MS=520,DRAG_THRESHOLD=9;
let gesture=null,lastTouchAt=-Infinity,pinch=null,sheet=null,altitudeKey=null,mode=null;
const visible=()=>!document.body.classList.contains('player-join-gate');
const paused=()=>!$('player-scene-paused')?.hidden;
function assignText(el,text){if(el&&el.textContent!==text)el.textContent=text}
function assignAttr(el,key,value){if(el&&el.getAttribute(key)!==String(value))el.setAttribute(key,String(value))}
function canMove(key){
 if(!key||paused()||!visible())return false;
 const obj=objectFromKey(key);if(!obj||obj.locked)return false;
 if(key.startsWith('token:')?!canControlToken(obj)||!canSeeToken(obj):!canControlAsset(obj)||!canSeeAsset(obj))return false;
 const p=pendingMoveProposal;
 return !p||!p.submitted&&!p.cancelling&&objectKey(p.objectType||'token',p.objectId||p.tokenId)===key;
}
function selectKey(key){
 const obj=objectFromKey(key);
 if(!obj)return;
 if(key.startsWith('token:')&&canSeeToken(obj)){state.selected=obj.id;state.selectedTokenIds=[obj.id];state.selectedAsset=null;state.selectedAssetIds=[];renderPlayerInfo(obj,null)}
 else if(key.startsWith('asset:')&&canSeeAsset(obj)){state.selected=null;state.selectedTokenIds=[];state.selectedAsset=obj.id;state.selectedAssetIds=[obj.id];renderPlayerInfo(null,obj)}
}
function closeSheet(){
 sheet=null;altitudeKey=null;cameraPanel.hidden=true;altitudePanel.hidden=true;
 dock.classList.remove('mobile-sheet-open');assignAttr(button('camera'),'aria-expanded',false);assignAttr(button('altitude'),'aria-expanded',false);
}
function openSheet(key){
 if(key===sheet){closeSheet();return}
 if(key==='altitude'){
  const tokenKey=state.selected?objectKey('token',state.selected):null;
  if(!canMove(tokenKey))return;
  altitudeKey=tokenKey;
 }
 sheet=key;cameraPanel.hidden=key!=='camera';altitudePanel.hidden=key!=='altitude';
 dock.classList.add('mobile-sheet-open');assignAttr(button('camera'),'aria-expanded',key==='camera');assignAttr(button('altitude'),'aria-expanded',key==='altitude');refresh();
}
function setAltitude(next){
 if(sheet!=='altitude'||!canMove(altitudeKey)){closeSheet();return}
 const t=objectFromKey(altitudeKey);
 if(!t)return;
 const z=Math.max(0,Math.min(MAX_ALTITUDE,Math.round(Number(next)/ALTITUDE_STEP)*ALTITUDE_STEP));
 if(!Number.isFinite(z)||z===(Number(t.z)||0))return;
 const p=pendingMoveProposal;
 const base=p?.base||movementPosition(t),proposed={x:p?.proposed.x??t.x,y:p?.proposed.y??t.y,z};
 if(p&&sameMovementPosition(base,proposed)){clearMovementProposal();refresh();return}
 showMovementProposal({requestId:p?.requestId||('move-'+Date.now()+'-'+Math.random().toString(36).slice(2)),objectType:'token',objectId:t.id,tokenId:t.id,base,proposed,submitted:false});
 refresh();render();
}
function refresh(){
 if(!playerMobileLayout())return;
 assignText(button('view'),state.view2d?'2D':'3D');
 assignAttr(button('view'),'aria-pressed',state.view2d);
 button('zoom-in').disabled=state.camera.zoom>=MAX_ZOOM-.001;button('zoom-out').disabled=state.camera.zoom<=MIN_ZOOM+.001;
 button('measure').disabled=paused()&&!window.WoAVTTOverlayHooks?.isMeasuring?.();
 button('altitude').disabled=!state.selected||!canMove(objectKey('token',state.selected));
 for(const action of ['rotate-left','rotate-right','tilt-up','tilt-down'])button(action).disabled=state.view2d;
 if(sheet==='altitude'){
  if(!canMove(altitudeKey)||altitudeKey!==objectKey('token',state.selected)){closeSheet();return}
  const t=objectFromKey(altitudeKey),z=Number(t.z)||0;
  assignText($('mobile-altitude-name'),(tokenViewerInfo(t).name===false?'Selected token':t.name||'Token')+' · Altitude');
  assignText($('mobile-altitude-value'),z+' ft');
  if(slider.value!==String(z))slider.value=String(z);
  button('altitude-down').disabled=z<=0;button('altitude-up').disabled=z>=MAX_ALTITUDE;
 }
}
function layout(){
 const mobile=playerMobileLayout(),changed=mode!==mobile;if(changed&&mode)cancelInteraction();mode=mobile;
 document.body.classList.toggle('mobile-player-mode',mobile);dock.hidden=!mobile;
 const request=document.querySelector('.player-movement-request');
 for(const el of [info,request,$("player-activity-notice")])if(el&&el.parentElement!==(mobile?dock:stage))(mobile?dock:stage).append(el);
 if(request){assignText(request.querySelector('[data-move-submit]'),mobile?'Submit':'Submit Movement Request');assignText(request.querySelector('[data-move-cancel]'),mobile?'Cancel':'Cancel Request')}
 if(changed){if(!mobile)closeSheet();resize();refresh()}
}
function zoomBy(factor){
 const c=state.camera,old=c.zoom,next=Math.max(MIN_ZOOM,Math.min(MAX_ZOOM,old*factor));
 if(state.view2d&&old>0){c.panX*=next/old;c.panY*=next/old}
 c.zoom=next;
}
dock.addEventListener('click',e=>{
 const el=e.target.closest('[data-mobile-action]');if(!el||el.disabled)return;
 const action=el.dataset.mobileAction;
 if(action==='view'){cancelInteraction();document.querySelector('.camera-pad [data-action="2d"]')?.click()}
 else if(action==='zoom-out')zoomBy(.8);
 else if(action==='zoom-in')zoomBy(1.25);
 else if(action==='camera')openSheet('camera');
 else if(action==='altitude')openSheet('altitude');
 else if(action==='close-sheet')closeSheet();
 else if(action==='measure'){closeSheet();document.querySelector('.player-measure-button')?.click()}
 else if(action==='rotate-left')state.camera.yaw-=.28;
 else if(action==='rotate-right')state.camera.yaw+=.28;
 else if(action==='tilt-up')state.camera.elevation=Math.min(.95,state.camera.elevation+.1);
 else if(action==='tilt-down')state.camera.elevation=Math.max(.38,state.camera.elevation-.1);
 else if(action==='reset-camera'){cancelInteraction();resetCamera();openSheet('camera')}
 else if(action==='altitude-down')setAltitude(Number(slider.value)-ALTITUDE_STEP);
 else if(action==='altitude-up')setAltitude(Number(slider.value)+ALTITUDE_STEP);
 refresh();render();
});
dock.addEventListener('click',e=>{if(e.target.closest('[data-move-submit]')&&pendingMoveProposal?.submitted)closeSheet();if(e.target.closest('[data-move-cancel]'))closeSheet()});
slider.addEventListener('input',()=>setAltitude(slider.value));
function stop(e){e.preventDefault();e.stopImmediatePropagation()}
function stopHold(){if(gesture?.timer!==null&&gesture?.timer!==undefined){clearTimeout(gesture.timer);gesture.timer=null}}
function clearDrag(restore){
 const asset=state.movingAsset,token=state.movingToken,base=state.moveStart;
 if(restore&&asset&&base)Object.assign(asset,base);
 if(token){delete token._dragX;delete token._dragY}
 if(restore&&(asset||token)&&gesture)state.movementIndicator=gesture.indicator;
 state.movingToken=null;state.movingAsset=null;state.moveStart=null;state.moveUndoSnapshot=null;state.groupMoveStart=null;state.moveDistance=0;state.drag=null;
}
function resetPointers(){
 stopHold();gesture=null;pinch=null;
 state.pointers.clear();state.pinchDistance=null;state.lastPinchMid=null;state.drag=null;
}
function cancelInteraction(){
 if(!mode&&!gesture)return;
 clearDrag(true);resetPointers();closeSheet();hideObjectContextMenu();
}
function pair(){
 const pts=[...state.pointers.values()];
 return pts.length>=2?{distance:Math.max(1,dist(pts[0],pts[1])),mid:mid(pts[0],pts[1])}:null;
}
function applyPinch(next){
 if(!pinch||!next){pinch=next;return}
 const rect=canvas.getBoundingClientRect(),before=screenToGround(pinch.mid.x-rect.left,pinch.mid.y-rect.top);
 const c=state.camera;c.zoom=Math.max(MIN_ZOOM,Math.min(MAX_ZOOM,c.zoom*next.distance/pinch.distance));
 const after=screenToGround(next.mid.x-rect.left,next.mid.y-rect.top);
 if([before.x,before.y,after.x,after.y].every(Number.isFinite)){
  if(state.view2d){c.panX+=(after.x-before.x)*CELL_PX*c.zoom;c.panY-=(after.y-before.y)*CELL_PX*c.zoom}
  else{c.targetX+=before.x-after.x;c.targetY+=before.y-after.y}
 }
 pinch=next;
}
function pointerDown(e){
 if(e.pointerType!=='touch'||!playerMobileLayout()||!visible())return;
 stop(e);lastTouchAt=performance.now();
 if(gesture&&!state.pointers.size){stopHold();gesture=null;pinch=null}
 try{canvas.setPointerCapture(e.pointerId)}catch{}
 state.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(gesture){
  stopHold();clearDrag(true);gesture.phase='pinch';pinch=pair();closeSheet();return;
 }
 const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
 const measuring=window.WoAVTTOverlayHooks?.isMeasuring?.()===true;
 const token=!measuring?hit(x,y):null,asset=!measuring&&!token?hitAsset(x,y):null;
 const key=token?objectKey('token',token.id):asset?objectKey('asset',asset.id):null;
 closeSheet();hideObjectContextMenu();
 gesture={id:e.pointerId,x:e.clientX,y:e.clientY,key,measuring,phase:'tap',indicator:state.movementIndicator,timer:null};
 if(key)selectKey(key);
 if(token&&canMove(key)){
  gesture.timer=setTimeout(()=>{
   if(!gesture||gesture.phase!=='tap'||state.pointers.size!==1||!canMove(key))return;
   gesture.timer=null;gesture.phase='hold';selectKey(key);openSheet('altitude');render();
  },HOLD_MS);
 }
 render();
}
function pointerMove(e){
 if(e.pointerType!=='touch'||!gesture||!state.pointers.has(e.pointerId))return;
 if(gesture.phase==='pinch'){
  stop(e);state.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});applyPinch(pair());return
 }
 if(e.pointerId!==gesture.id||gesture.phase==='hold'){stop(e);return}
 if(gesture.phase==='tap'){
  if(Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)<DRAG_THRESHOLD){stop(e);return}
  stopHold();
  const key=gesture.key,obj=objectFromKey(key),r=canvas.getBoundingClientRect();
  if(!gesture.measuring&&canMove(key)&&obj){
   const g=screenToGround(gesture.x-r.left,gesture.y-r.top);
   state.moveStart=movementPosition(obj);state.moveDistance=0;state.moveUndoSnapshot=null;
   state.groupMoveStart=[{key,...state.moveStart}];
   if(key.startsWith('token:')){state.movingToken=obj;const world=tokenWorld(obj);state.moveOffset={x:world.x-g.x,y:world.y-g.y};obj._dragX=obj.x;obj._dragY=obj.y}
   else{state.movingAsset=obj;state.assetMoveOffset={x:obj.x-g.x,y:obj.y-g.y}}
   gesture.phase='drag';
  }else{
   state.drag={x:gesture.x,y:gesture.y,lastX:gesture.x,lastY:gesture.y,moved:false,mode:'pan'};gesture.phase='pan'
  }
 }
 // Let the existing VTT pointer-move handler update the same movement preview
 // or camera-pan state. It never submits a request on its own.
}
function pointerUp(e){
 if(e.pointerType!=='touch'||!gesture||!state.pointers.has(e.pointerId))return;
 stop(e);lastTouchAt=performance.now();stopHold();
 if(gesture.phase==='pinch'){
  state.pointers.delete(e.pointerId);pinch=pair();
  if(!state.pointers.size)resetPointers();return;
 }
 if(gesture.phase==='drag'&&canMove(gesture.key))end(e);
 else if(gesture.phase==='pan'){state.pointers.delete(e.pointerId);state.drag=null}
 else if(gesture.phase==='tap'){
  if(gesture.measuring&&!paused())window.WoAVTTOverlayHooks?.measureAt?.(e.clientX,e.clientY);
  else if(!gesture.key&&!pendingMoveProposal){state.selected=null;state.selectedAsset=null;state.selectedTokenIds=[];state.selectedAssetIds=[];renderPlayerInfo(null,null)}
 }else if(gesture.phase==='drag')clearDrag(true);
 resetPointers();refresh();render();
}
function pointerCancel(e){
 if(e.pointerType==='touch'&&gesture&&state.pointers.has(e.pointerId)){stop(e);cancelInteraction();render()}
}
function beforeSnapshot(data,restored){
 if(restored||data.scenePreparationPaused){cancelInteraction();return}
 if(!gesture||gesture.phase!=='drag')return;
 const key=gesture.key,type=key?.startsWith('token:')?'token':'asset',local=objectFromKey(key),incoming=(type==='token'?data.tokens:data.assets)?.find(o=>objectKey(type,o.id)===key);
 const base=pendingMoveProposal?.base||state.moveStart;
 if(!local||!incoming||incoming.locked||movementAccessKey(local)!==movementAccessKey(incoming)||!sameMovementPosition(base,movementPosition(incoming)))cancelInteraction();
}
canvas.addEventListener('pointerdown',pointerDown,{capture:true,passive:false});
canvas.addEventListener('pointermove',pointerMove,{capture:true,passive:false});
canvas.addEventListener('pointerup',pointerUp,{capture:true,passive:false});
canvas.addEventListener('pointercancel',pointerCancel,{capture:true,passive:false});
canvas.addEventListener('lostpointercapture',e=>{if(gesture&&state.pointers.has(e.pointerId))cancelInteraction()});
document.addEventListener('visibilitychange',()=>{if(!mode)return;if(document.hidden)cancelInteraction();else{resize();render()}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&sheet)closeSheet()});
window.addEventListener('resize',()=>{layout();if(mode)resize()});
playerMobileMedia?.addEventListener?.('change',layout);
window.visualViewport?.addEventListener('resize',()=>{if(mode)resize()});
if(typeof ResizeObserver==='function')new ResizeObserver(()=>{if(mode)resize()}).observe(stage);
window.WoAVTTMobilePlayer={layout,refresh,beforeSnapshot,cancelInteraction,suppressContextMenu:e=>e.pointerType==='touch'||!!gesture||!e.pointerType&&performance.now()-lastTouchAt<900};
document.addEventListener('DOMContentLoaded',()=>{dock.querySelectorAll('[data-mobile-action]').forEach(el=>{el.onclick=null});layout();refresh()},{once:true});
layout();
})();
