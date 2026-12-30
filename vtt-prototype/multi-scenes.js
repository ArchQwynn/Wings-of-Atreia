(() => {
  'use strict';
  if(new URLSearchParams(location.search).get('mode')==='player')return;
  const DB_NAME='woa-vtt-scenes-db', DB_STORE='collections', DB_KEY='main';
  const LEGACY_KEY='woa-vtt-scene-v1';
  const COLLECTION_FORMAT='wings-of-atreia-vtt-scene-collection';
  const $=id=>document.getElementById(id);
  const status=$('scene-save-status'),storageStatus=$('scene-persistence-status');
  const originalSaveScene=saveSceneToBrowser,originalReload=document.querySelector('[data-action="load-scene"]')?.onclick,originalExport=document.querySelector('[data-action="export-scene"]')?.onclick;
  const activeSelect=$('scene-active-select');
  const tokenSelect=$('scene-transfer-token');
  const destinationSelect=$('scene-transfer-destination');
  const collectionFile=$('scene-collection-file');
  let collection=null, db=null, ready=false, initializing=true, saveQueue=Promise.resolve(),writeSequence=0;
  window.WoAVTTSceneManager=Object.freeze({isReady:()=>ready,activeSceneId:()=>collection?.activeSceneId||null});
  const storageMessage=(message,error=false)=>{if(storageStatus){storageStatus.textContent=message;storageStatus.dataset.error=String(error)}};
  const charactersMap=value=>Object.assign(Object.create(null),value&&typeof value==='object'&&!Array.isArray(value)?value:{});
  const legacyOverlays=()=>{try{return JSON.parse(localStorage.getItem(ScenePersistence.LEGACY_OVERLAY_KEY)||'[]')}catch{return []}};
  const clone=value=>JSON.parse(JSON.stringify(value));
  const makeId=()=> 'scene-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);
  const persistentFields=['name','description','glyph','color','borderColor','visibility','assignment','players','image','imageZoom','imageX','imageY','imageSlots','status','conditions','className','classResource','runeMarks','playerInfo','specificPlayerInfo','combatMovement'];
  const defaultCharacterFields=t=>{
    const out={};for(const k of persistentFields)if(Object.prototype.hasOwnProperty.call(t,k)&&t[k]!==undefined)out[k]=clone(t[k]);
    if(out.combatMovement)out.combatMovement=window.WoAVTTCombatMovement.reset(out.combatMovement);
    return out;
  };
  function openDB(){
    return new Promise((resolve,reject)=>{
      if(!('indexedDB' in window)){reject(new Error('IndexedDB unavailable'));return}
      const request=indexedDB.open(DB_NAME,1);
      request.onupgradeneeded=()=>{const d=request.result;if(!d.objectStoreNames.contains(DB_STORE))d.createObjectStore(DB_STORE)};
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||new Error('Could not open scene storage'));
    });
  }
  function readStored(){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(DB_STORE,'readonly'),request=tx.objectStore(DB_STORE).get(DB_KEY);
      request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error);
    });
  }
  function writeStored(value){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(DB_STORE,'readwrite');tx.objectStore(DB_STORE).put(value,DB_KEY);
      tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error||new Error('Scene storage write failed'));tx.onabort=()=>reject(tx.error||new Error('Scene storage write aborted'));
    });
  }
  function activeScene(){return collection?.scenes.find(s=>s.id===collection.activeSceneId)||collection?.scenes[0]||null}
  function refreshSharedCharacters(snapshot){
    for(const token of snapshot.tokens||[])collection.characters[token.id]=defaultCharacterFields(token);
  }
  function applySharedCharacters(snapshot){
    const data=clone(snapshot);
    data.tokens=(data.tokens||[]).map(token=>{const shared=defaultCharacterFields(collection.characters[token.id]||{}),out={...token,...shared};if(shared.combatMovement){const local=window.WoAVTTCombatMovement.normalize(token.combatMovement);out.combatMovement={...shared.combatMovement,used:local.used,horizontal:local.horizontal,ascended:local.ascended,descended:local.descended,airborneMovement:local.airborneMovement}}return out});
    return data;
  }
  window.woaGetSceneUsage=()=>({
    sceneCount:collection?.scenes?.length||0,
    activeSceneName:activeScene()?.name||'No scene',
    collectionBytes:collection?new Blob([JSON.stringify(collection)]).size:0,
    ready
  });
  function persist(){
    if(!ready||!collection)return Promise.resolve(false);
    const sequence=++writeSequence;storageMessage('Local scene storage: saving…');
    saveQueue=saveQueue.catch(()=>{}).then(()=>writeStored(collection)).then(()=>{
      if(sequence===writeSequence){storageMessage('Local scene storage: saved on this device.');window.dispatchEvent(new CustomEvent('woa-scene-collection-updated'))}
      return true;
    }).catch(error=>{
      if(sequence===writeSequence)storageMessage('Local scene storage: save failed. Export a backup. '+(error.message||'Storage error'),true);
      if(status)status.textContent='Could not save scene collection: '+(error.message||'storage error');
      return false;
    });
    return saveQueue;
  }
  function saveActiveScene(showStatus=true){
    if(!ready||!collection||!isGM())return Promise.resolve(false);
    const scene=activeScene();if(!scene)return Promise.resolve(false);
    const snapshot=sceneSnapshot();
    refreshSharedCharacters(snapshot);
    scene.data=snapshot;scene.updatedAt=new Date().toISOString();
    const message='Saving "'+scene.name+'"…';
    if(showStatus&&status)status.textContent=message;
    return persist().then(ok=>{if(ok&&showStatus&&status&&status.textContent===message)status.textContent='Scene "'+scene.name+'" saved on this device.';return ok});
  }
  const originalApplyScene=applyScene;
  let lastAppliedSceneId=null;
  applyScene=function(data,options={}){
    const currentId=collection?.activeSceneId||null;
    // Undo/redo and explicit imports use exact historical records, not the latest shared attributes.
    originalApplyScene(collection&&!options.restoreHistory&&!options.replaceScene?applySharedCharacters(data):data,options);
    if(options.resetHistory||(lastAppliedSceneId!==null&&currentId!==lastAppliedSceneId)){undoHistory.length=0;redoHistory.length=0}
    lastAppliedSceneId=currentId;
  };
  saveSceneToBrowser=function(){if(!isGM())return Promise.resolve(false);if(ready)return saveActiveScene(true);if(!initializing)return originalSaveScene();return Promise.resolve(false)};
  function renderSceneControls(){
    if(!collection)return;
    const scenes=collection.scenes;
    if(activeSelect){
      activeSelect.replaceChildren();
      scenes.forEach(scene=>{const option=document.createElement('option');option.value=scene.id;option.textContent=scene.name;activeSelect.append(option)});
      activeSelect.value=collection.activeSceneId;
    }
    if(destinationSelect){
      destinationSelect.replaceChildren();
      scenes.filter(s=>s.id!==collection.activeSceneId).forEach(scene=>{const option=document.createElement('option');option.value=scene.id;option.textContent=scene.name;destinationSelect.append(option)});
      destinationSelect.disabled=destinationSelect.options.length===0;
    }
    if(tokenSelect){
      const selected=state.tokens.find(t=>t.id===state.selected);
      tokenSelect.replaceChildren();
      state.tokens.forEach(token=>{const option=document.createElement('option');option.value=token.id;option.textContent=token.name||'Unnamed Token';tokenSelect.append(option)});
      if(selected)tokenSelect.value=selected.id;
      tokenSelect.disabled=!isGM()||state.tokens.length===0;
    }
    $('scene-delete')?.toggleAttribute('disabled',scenes.length<=1||!isGM());
    $('scene-rename')?.toggleAttribute('disabled',!isGM());
    $('scene-duplicate')?.toggleAttribute('disabled',!isGM());
    $('scene-new')?.toggleAttribute('disabled',!isGM());
    $('scene-export-collection')?.toggleAttribute('disabled',!isGM());
    $('scene-import-collection')?.toggleAttribute('disabled',!isGM());
    $('scene-transfer')?.toggleAttribute('disabled',!isGM()||!destinationSelect||destinationSelect.disabled||!state.tokens.length);
  }
  function newBlankSnapshot(){return ScenePersistence.blankScene(clone(sceneSnapshot()))}
  function addScene(name,data){
    const scene={id:makeId(),name:(name||'New Scene').trim().slice(0,80)||'New Scene',data:clone(data),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
    collection.scenes.push(scene);collection.activeSceneId=scene.id;return scene;
  }
  function switchScene(id){
    const next=collection.scenes.find(s=>s.id===id);if(!next||next.id===collection.activeSceneId)return;
    saveActiveScene(false);
    collection.activeSceneId=next.id;
    applyScene(next.data);
    refreshSceneUI();saveActiveScene(false);
    if(status)status.textContent='Switched to "'+next.name+'". Previous scene captured for automatic saving.';
  }
  function exportCollection(){
    saveActiveScene(false);
    const payload={format:COLLECTION_FORMAT,version:1,exportedAt:new Date().toISOString(),collection};
    const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='wings-of-atreia-scene-collection.json';document.body.append(a);a.click();a.remove();URL.revokeObjectURL(url);
    if(status)status.textContent='Scene collection export started.';
  }
  function importCollection(file){
    if(file.size>100_000_000){if(status)status.textContent='Collection is too large (maximum 100 MB).';return}
    file.text().then(text=>{
      const payload=JSON.parse(text),incoming=payload?.collection;
      if(payload?.format!==COLLECTION_FORMAT||payload.version!==1||!incoming||!Array.isArray(incoming.scenes)||incoming.scenes.length<1||incoming.scenes.length>200)throw new Error('Unsupported or invalid scene collection.');
      const ids=new Set();
      const scenes=incoming.scenes.map((scene,index)=>{
        if(!scene||typeof scene.id!=='string'||ids.has(scene.id)||typeof scene.name!=='string')throw new Error('Collection contains an invalid or duplicate scene.');
        ids.add(scene.id);validateScene(scene.data);
        return{id:scene.id,name:scene.name.slice(0,80)||('Scene '+(index+1)),data:scene.data,createdAt:scene.createdAt||new Date().toISOString(),updatedAt:scene.updatedAt||new Date().toISOString()};
      });
      const characters=charactersMap(incoming.characters);
      const active=scenes.some(s=>s.id===incoming.activeSceneId)?incoming.activeSceneId:scenes[0].id;
      if(!confirm('Replace the current scene collection with this backup? Export your existing collection first if you need to keep it.'))return;
      saveActiveScene(false);
      collection={format:COLLECTION_FORMAT,version:1,activeSceneId:active,scenes,characters,overlayMigrationDone:true};
      const current=activeScene();applyScene(current.data,{resetHistory:true});refreshSceneUI();return saveActiveScene(false).then(ok=>{if(ok&&status)status.textContent='Scene collection imported and saved.'});
    }).catch(error=>{if(status)status.textContent='Collection import failed: '+(error.message||'invalid file')});
  }
  function transferToken(tokenIdOverride=null,destinationIdOverride=null){
    if(!isGM()||!ready)return;
    const tokenId=tokenIdOverride||tokenSelect?.value, destinationId=destinationIdOverride||destinationSelect?.value;
    const token=state.tokens.find(t=>t.id===tokenId),destination=collection.scenes.find(s=>s.id===destinationId);
    if(!token||!destination||destination.id===collection.activeSceneId)return;
    const movingAuras=(state.tacticalOverlays||[]).filter(s=>s.kind==='aura'&&s.tokenId===tokenId).length,otherOverlays=(destination.data.tacticalOverlays||[]).filter(s=>!(s.kind==='aura'&&s.tokenId===tokenId)).length;
    if(movingAuras+otherOverlays>ScenePersistence.MAX_OVERLAYS){if(status)status.textContent='Destination scene has too many overlays. Remove unused overlays first.';return}
    if(!confirm('Transfer "'+(token.name||'token')+'" to "'+destination.name+'"? The token will be removed from this scene.'))return;
    saveActiveScene(false);
    const source=activeScene(),sourceData=clone(source.data);
    const moved=sourceData.tokens.find(t=>t.id===tokenId);if(!moved)return;
    sourceData.tokens=sourceData.tokens.filter(t=>t.id!==tokenId);
    sourceData.attachments=(sourceData.attachments||[]).filter(edge=>edge.a!=='token:'+tokenId&&edge.b!=='token:'+tokenId);
    sourceData.selected=sourceData.tokens.some(t=>t.id===sourceData.selected)?sourceData.selected:(sourceData.tokens[0]?.id||null);
    source.data=sourceData;source.updatedAt=new Date().toISOString();
    const target=clone(destination.data);
    target.tokens=target.tokens.filter(t=>t.id!==tokenId);
    if(moved.combatMovement)moved.combatMovement=window.WoAVTTCombatMovement.reset(moved.combatMovement);
    if(sourceData.combatTracker?.activeTokenId===tokenId)sourceData.combatTracker.activeTokenId=null;
    target.tokens.push(clone(moved));
    ScenePersistence.transferAttachedOverlays(sourceData,target,tokenId);
    target.selected=tokenId;
    destination.data=target;destination.updatedAt=new Date().toISOString();
    collection.characters[tokenId]=defaultCharacterFields(moved);
    applyScene(source.data,{resetHistory:true});refreshSceneUI();saveActiveScene(false);
    if(status)status.textContent=(token.name||'Token')+' transferred to "'+destination.name+'". Character information and attached auras were preserved. Scene history reset for the transfer.';
  }
  async function initialize(){
    try{
      db=await openDB();const saved=await readStored();
      if(saved&&saved.format===COLLECTION_FORMAT&&Array.isArray(saved.scenes)&&saved.scenes.length){
        collection=saved;collection.characters=charactersMap(collection.characters);
        if(!collection.scenes.some(s=>s.id===collection.activeSceneId))collection.activeSceneId=collection.scenes[0].id;
      }else{
        // Restore the old scene including separately stored map media before migrating.
        const legacy=await readLegacyScene();
        collection={format:COLLECTION_FORMAT,version:1,activeSceneId:null,characters:charactersMap(),scenes:[]};
        const initial=legacy||sceneSnapshot();if(!legacy)delete initial.tacticalOverlays;
        const first=addScene('Scene 1',initial);refreshSharedCharacters(first.data);
      }
      ScenePersistence.migrateLegacyOverlays(collection,legacyOverlays());
      const current=activeScene();applyScene(current.data,{resetHistory:true});
      // Persist the first collection and legacy migration even without further edits.
      ready=true;initializing=false;refreshSceneUI();
      const savedOk=await saveActiveScene(false);
      if(savedOk&&status)status.textContent='Scene collection ready · '+collection.scenes.length+' scene(s) stored on this device.';
    }catch(error){
      ready=false;initializing=false;collection=null;storageMessage('Multi-scene storage unavailable. Single-scene fallback is available; export a backup.',true);
      await restoreSceneOnStartup();if(status)status.textContent='Multi-scene storage could not start: '+(error.message||'IndexedDB unavailable')+'. Existing single-scene controls remain available.';
    }
  }
  function refreshSceneUI(){renderSceneControls();const label=$('scene-active-name');if(label)label.textContent=activeScene()?.name||'No scene';}
  $('scene-new')?.addEventListener('click',()=>{
    if(!isGM()||!ready)return;
    const choice=prompt('Create a scene:\n1 = Blank battlefield\n2 = Duplicate current scene','1');
    if(choice===null)return;
    if(!['1','2'].includes(choice.trim())){if(status)status.textContent='Choose 1 for Blank or 2 for Duplicate.';return}
    saveActiveScene(false);
    const source=choice.trim()==='2'?sceneSnapshot():newBlankSnapshot();
    const name=prompt('Name the new scene:','Scene '+(collection.scenes.length+1));if(name===null)return;
    const scene=addScene(name,source);applyScene(scene.data);refreshSceneUI();saveActiveScene(false);
    if(status)status.textContent='Created "'+scene.name+'".';
  });
  $('scene-duplicate')?.addEventListener('click',()=>{
    if(!isGM()||!ready)return;saveActiveScene(false);
    const name=prompt('Name the duplicated scene:',activeScene().name+' Copy');if(name===null)return;
    const scene=addScene(name,sceneSnapshot());applyScene(scene.data);refreshSceneUI();saveActiveScene(false);
  });
  $('scene-rename')?.addEventListener('click',()=>{
    if(!isGM()||!ready)return;const scene=activeScene(),name=prompt('Rename scene:',scene.name);if(name===null)return;
    scene.name=name.trim().slice(0,80)||scene.name;scene.updatedAt=new Date().toISOString();refreshSceneUI();persist();
  });
  $('scene-delete')?.addEventListener('click',()=>{
    if(!isGM()||!ready||collection.scenes.length<=1)return;const scene=activeScene();
    if(!confirm('Delete "'+scene.name+'"? This cannot be undone.'))return;
    const index=collection.scenes.findIndex(s=>s.id===scene.id);collection.scenes.splice(index,1);
    const next=collection.scenes[Math.max(0,index-1)];collection.activeSceneId=next.id;applyScene(next.data);refreshSceneUI();saveActiveScene(false);
    if(status)status.textContent='Deleted "'+scene.name+'".';
  });
  activeSelect?.addEventListener('change',()=>{if(ready&&isGM())switchScene(activeSelect.value)});
  $('scene-transfer')?.addEventListener('click',()=>transferToken());
  const objectMenu=$('object-context-menu');
  objectMenu?.addEventListener('click',event=>{
    const button=event.target.closest('[data-token-action="transfer-scene"]');if(!button||!isGM()||!ready)return;
    const token=state.tokens.find(t=>t.id===objectMenu.dataset.objectKey?.slice('token:'.length));
    if(!token)return;
    const choices=collection.scenes.filter(scene=>scene.id!==collection.activeSceneId);
    if(!choices.length){if(status)status.textContent='Create another scene before transferring a token.';return}
    const promptText=choices.map((scene,index)=>(index+1)+'. '+scene.name).join('\n');
    const answer=prompt('Transfer '+(token.name||'token')+' to which scene?\n'+promptText,'1');
    if(answer===null)return;
    const index=Number(answer)-1;if(!Number.isInteger(index)||index<0||index>=choices.length){if(status)status.textContent='Invalid destination scene selection.';return}
    transferToken(token.id,choices[index].id);
  });

  $('scene-export-collection')?.addEventListener('click',()=>{if(isGM()&&ready)exportCollection()});
  $('scene-import-collection')?.addEventListener('click',()=>{if(isGM())collectionFile?.click()});
  collectionFile?.addEventListener('change',()=>{const file=collectionFile.files?.[0];if(file)importCollection(file);collectionFile.value=''});
  const saveButton=document.querySelector('[data-action="save-scene"]');
  const loadButton=document.querySelector('[data-action="load-scene"]');
  const exportButton=document.querySelector('[data-action="export-scene"]');
  if(saveButton)saveButton.onclick=()=>saveSceneToBrowser();
  if(loadButton)loadButton.onclick=()=>{if(!isGM())return;if(ready){const scene=activeScene();recordUndo();applyScene(scene.data,{replaceScene:true});saveActiveScene(false);if(status)status.textContent='Reloaded "'+scene.name+'".'}else if(!initializing)originalReload?.()};
  if(exportButton)exportButton.onclick=()=>{if(!isGM())return;if(ready){const blob=new Blob([JSON.stringify(sceneSnapshot(),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=(activeScene()?.name||'scene').replace(/[^a-z0-9-_]+/gi,'-')+'.json';document.body.append(a);a.click();a.remove();URL.revokeObjectURL(url)}else if(!initializing)originalExport?.()};
  document.addEventListener('woa-token-list-updated',renderSceneControls);
  const oldList=list;
  list=function(){oldList();if(ready)renderSceneControls()};
  const oldSelect=select;
  select=function(id){oldSelect(id);if(ready&&tokenSelect&&id)tokenSelect.value=id};
  const oldUpdateIdentityUI=updateIdentityUI;
  updateIdentityUI=function(){oldUpdateIdentityUI();if(ready)renderSceneControls()};
  sessionRoleEl.addEventListener('change',()=>{if(ready)renderSceneControls()});
  sessionPlayerNameEl.addEventListener('input',()=>{if(ready)renderSceneControls()});
  initialize();
})();