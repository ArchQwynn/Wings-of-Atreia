/* GM-only fog brush. Paint gestures commit a single undo/save/broadcast. */
(() => {
 'use strict';
 if(playerScreenMode)return;
 const panel=document.getElementById('fog-tools');if(!panel)return;
 const $=id=>document.getElementById(id),enabled=$('fog-enabled'),mode=$('fog-mode'),brush=$('fog-brush'),status=$('fog-status');
 let draft=null,pointer=null,last=null;
 const allowed=()=>isGM()&&state.fog.enabled&&mode.value!=='off';
 function refresh(){
  if(!isGM()||!state.fog.enabled){mode.value='off';draft=null;pointer=null;last=null}
  enabled.checked=state.fog.enabled;enabled.disabled=!isGM();
  [mode,brush,$('fog-reveal-all'),$('fog-reset')].forEach(el=>el.disabled=!isGM()||!state.fog.enabled);
  canvas.classList.toggle('fog-painting',allowed());
  const f=state.fog,n=f.defaultRevealed?Fog.COUNT-f.exceptions.length:f.exceptions.length;
  status.textContent=!f.enabled?'Fog is off for this scene.':mode.value==='off'?n.toLocaleString()+' of '+Fog.COUNT.toLocaleString()+' squares revealed.':(mode.value==='reveal'?'Reveal':'Conceal')+' brush active. Drag across the map. Esc stops painting.';
 }
 function stop(){draft=null;pointer=null;last=null;mode.value='off';refresh()}
 function commit(next){
  if(!isGM())return;
  next=Fog.normalize(next);
  if(JSON.stringify(next)===JSON.stringify(state.fog)){refresh();return}
  recordUndo();state.fog=next;refresh();
  saveSceneToBrowser();broadcastPlayerScene(true);render();
 }
 enabled.addEventListener('change',()=>commit({...state.fog,enabled:enabled.checked}));
 mode.addEventListener('change',()=>{draft=null;pointer=null;last=null;refresh()});
 $('fog-reveal-all').addEventListener('click',()=>{if(isGM()&&state.fog.enabled){stop();commit(Fog.setAll(state.fog,true))}});
 $('fog-reset').addEventListener('click',()=>{if(isGM()&&state.fog.enabled&&confirm('Conceal the entire battlefield? Existing revealed squares will be hidden.')){stop();commit(Fog.setAll(state.fog,false))}});
 function point(e){const r=canvas.getBoundingClientRect();return screenToGround(e.clientX-r.left,e.clientY-r.top)}
 function valid(p){return Number.isFinite(p.x)&&Number.isFinite(p.y)&&Math.abs(p.x)<=Fog.RADIUS+.5&&Math.abs(p.y)<=Fog.RADIUS+.5}
 function paint(p){if(!valid(p)){last=null;return}draft=Fog.stroke(draft||state.fog,last||p,p,Number(brush.value),mode.value==='reveal');last=p}
 function intercept(e){e.preventDefault();e.stopImmediatePropagation()}
 canvas.addEventListener('pointerdown',e=>{
  if(!allowed()||e.button!==0)return;intercept(e);if(pointer!==null)return;
  pointer=e.pointerId;draft=state.fog;last=null;canvas.setPointerCapture?.(pointer);paint(point(e));
 },true);
 canvas.addEventListener('pointermove',e=>{if(pointer!==e.pointerId)return;intercept(e);paint(point(e))},true);
 canvas.addEventListener('pointerup',e=>{if(pointer!==e.pointerId)return;intercept(e);paint(point(e));const next=draft;draft=null;pointer=null;last=null;if(next)commit(next)},true);
 canvas.addEventListener('pointercancel',e=>{if(pointer!==e.pointerId)return;intercept(e);draft=null;pointer=null;last=null;refresh()},true);
 canvas.addEventListener('lostpointercapture',e=>{if(pointer===e.pointerId){draft=null;pointer=null;last=null;refresh()}});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&mode.value!=='off'){e.preventDefault();e.stopImmediatePropagation();stop()}},true);
 // Leaving the tool makes normal movement and other editors available again.
 document.addEventListener('click',e=>{if(mode.value!=='off'&&e.target.closest('button')&&!panel.contains(e.target))stop()},true);
 document.addEventListener('change',e=>{if(e.target.id==='gm-tool-jump'&&e.target.value!=='fog')stop()},true);
 window.WoAVTTFogUI=Object.freeze({preview:()=>draft,reset:stop,refresh});
 refresh();
})();
