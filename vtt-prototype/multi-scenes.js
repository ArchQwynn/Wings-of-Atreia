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
  let frozenScene=null,frozenMeta=null,lastBrowserKey='',metadataSceneId=null;
  const isPreparing=()=>!!frozenScene;
  const liveScene=()=>collection?.scenes.find(s=>s.id===collection.liveSceneId&&!s.archivedAt)||activeScene();
  const availableScenes=()=>collection.scenes.filter(s=>!s.archivedAt);
  const msg=message=>{if(status)status.textContent=message};
  window.WoAVTTSceneManager=Object.freeze({isReady:()=>ready,activeSceneId:()=>collection?.activeSceneId||null,editingName:()=>activeScene()?.name||null,liveName:()=>liveScene()?.name||null,liveSceneId:()=>collection?.liveSceneId||null,isPreparing,frozenPlayerScene:()=>frozenScene,frozenPlayerMetadata:()=>frozenMeta});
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
    captureSessionActivity(snapshot);
    if(!isPreparing())refreshSharedCharacters(snapshot);
    scene.data=snapshot;scene.updatedAt=new Date().toISOString();renderBrowser();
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
    const scenes=availableScenes();
    if(activeSelect){
      const optionsKey=JSON.stringify(scenes.map(scene=>[scene.id,scene.name,scene.id===collection.liveSceneId]));
      if(activeSelect.dataset.optionsKey!==optionsKey){
        activeSelect.replaceChildren();
        scenes.forEach(scene=>{const option=document.createElement('option');option.value=scene.id;option.textContent=scene.name+(scene.id===collection.liveSceneId?' (players viewing)':'');activeSelect.append(option)});
        activeSelect.dataset.optionsKey=optionsKey;
      }
      activeSelect.value=collection.activeSceneId;activeSelect.disabled=!isGM();
    }
    if(destinationSelect){
      const previous=destinationSelect.value;destinationSelect.replaceChildren();
      scenes.filter(s=>s.id!==collection.activeSceneId&&(!isPreparing()||s.id!==collection.liveSceneId)).forEach(scene=>{const option=document.createElement('option');option.value=scene.id;option.textContent=scene.name;destinationSelect.append(option)});
      if([...destinationSelect.options].some(o=>o.value===previous))destinationSelect.value=previous;destinationSelect.disabled=destinationSelect.options.length===0;
    }
    if(tokenSelect){
      const selected=state.tokens.find(t=>t.id===state.selected);
      const previous=tokenSelect.value;tokenSelect.replaceChildren();
      state.tokens.forEach(token=>{const option=document.createElement('option');option.value=token.id;option.textContent=token.name||'Unnamed Token';tokenSelect.append(option)});
      if([...tokenSelect.options].some(o=>o.value===previous))tokenSelect.value=previous;else if(selected)tokenSelect.value=selected.id;
      tokenSelect.disabled=!isGM()||state.tokens.length===0;
    }
    $('scene-delete')?.toggleAttribute('disabled',scenes.length<=1||!isGM()||collection.activeSceneId===collection.liveSceneId);
    $('scene-rename')?.toggleAttribute('disabled',!isGM());
    $('scene-duplicate')?.toggleAttribute('disabled',!isGM());
    $('scene-new')?.toggleAttribute('disabled',!isGM());
    $('scene-export-collection')?.toggleAttribute('disabled',!isGM());
    $('scene-import-collection')?.toggleAttribute('disabled',!isGM());
    $('scene-transfer')?.toggleAttribute('disabled',!isGM()||!destinationSelect||destinationSelect.disabled||!state.tokens.length);
    $('scene-transfer-party')?.toggleAttribute('disabled',!isGM()||!destinationSelect||destinationSelect.disabled||!state.tokens.length);
    $('scene-activate')?.toggleAttribute('disabled',!isGM()||!isPreparing());
    $('scene-return')?.toggleAttribute('disabled',!isGM()||!isPreparing());
    const editing=activeScene().name,viewing=liveScene().name,privateEditing=isPreparing();
    const setText=(id,value)=>{const node=$(id);if(node&&node.textContent!==value)node.textContent=value};
    setText('scene-editing-name',editing);setText('scene-player-name',viewing);
    setText('scene-view-state',privateEditing?'GM-only editing · Players stay on their scene; movement requests are paused.':'GM and players are on the same scene.');
    const summary=$('scene-live-summary');if(summary)summary.dataset.private=String(privateEditing);
    const banner=$('gm-scene-private-banner');
    if(banner){banner.hidden=!privateEditing||!isGM();if(privateEditing&&isGM())setText('gm-scene-private-banner','GM-only: '+editing+' · Players viewing: '+viewing);else banner.textContent=''}
    if(metadataSceneId!==collection.activeSceneId){metadataSceneId=collection.activeSceneId;$('scene-folder-name').value=activeScene().folder||'';$('scene-private-notes').value=activeScene().notes||''}
    renderBrowser();
  }
  function newBlankSnapshot(){return ScenePersistence.blankScene(clone(sceneSnapshot()))}
  function addScene(name,data,metadata={}){
    const scene={id:makeId(),name:(name||'New Scene').trim().slice(0,80)||'New Scene',data:clone(data),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),...ScenePersistence.sceneMetadata(metadata)};
    collection.scenes.push(scene);return scene;
  }
  function renderBrowser(){
    if(!collection||!$('scene-browser-list'))return;
    const search=$('scene-browser-search').value.trim().toLowerCase(),filter=$('scene-folder-filter'),currentFilter=filter.value,archived=$('scene-show-archived').checked;
    const folders=[...new Set(collection.scenes.map(s=>s.folder).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
    const folderKey=JSON.stringify(folders);if(filter.dataset.key!==folderKey){filter.dataset.key=folderKey;filter.replaceChildren(new Option('All folders',''),new Option('Unfiled','__unfiled__'),...folders.map(f=>new Option(f,f)));filter.value=[...filter.options].some(o=>o.value===currentFilter)?currentFilter:''}
    const visible=collection.scenes.filter(s=>!!s.archivedAt===archived&&(!filter.value||(filter.value==='__unfiled__'?!s.folder:s.folder===filter.value))&&(s.name+' '+(s.folder||'')).toLowerCase().includes(search));
    const key=JSON.stringify([collection.activeSceneId,collection.liveSceneId,isGM(),visible.map(s=>[s.id,s.name,s.folder,s.archivedAt,s.data.tokens?.length,s.data.map?.image?.length,s.data.map?.image?.slice(-80)])]);
    if(lastBrowserKey===key)return;lastBrowserKey=key;
    const list=$('scene-browser-list');list.replaceChildren();
    if(!visible.length){const empty=document.createElement('p');empty.className='note';empty.textContent=archived?'No archived scenes match.':'No scenes match.';list.append(empty);return}
    for(const scene of visible){
      const row=document.createElement('div');row.className='scene-browser-row';row.dataset.sceneId=scene.id;
      const thumb=document.createElement('div');thumb.className='scene-thumb';const image=scene.data.map?.image;
      if(typeof image==='string'&&/^data:image\/(png|jpeg|webp);base64,/.test(image)){const img=document.createElement('img');img.src=image;img.alt='';img.loading='lazy';thumb.append(img)}else thumb.textContent='Grid';
      const info=document.createElement('div');info.className='scene-browser-info';const title=document.createElement('strong');title.textContent=scene.name;const detail=document.createElement('small');detail.textContent=(scene.folder||'Unfiled')+' · '+(scene.data.tokens?.length||0)+' tokens';const badges=document.createElement('div');badges.className='scene-browser-badges';
      const badge=(label,state)=>{const b=document.createElement('span');b.className='scene-browser-badge';b.textContent=label;b.dataset.state=state;badges.append(b)};
      if(scene.archivedAt)badge('Archived','archived');
      else{if(scene.id===collection.activeSceneId)badge('GM editing',scene.id===collection.liveSceneId?'editing':'preparing');if(scene.id===collection.liveSceneId)badge('Players viewing','live');if(scene.id!==collection.activeSceneId&&scene.id!==collection.liveSceneId)badge('Saved','ready')}
      info.append(title,detail,badges);
      const actions=document.createElement('div');actions.className='scene-browser-actions';
      const button=(label,action,disabled=false)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.dataset.sceneAction=action;b.disabled=disabled||!isGM();b.setAttribute('aria-label',label+' '+scene.name);actions.append(b)};
      if(archived){button('Restore','restore');button('Delete permanently','purge')}
      else{button(scene.id===collection.activeSceneId?'Currently open':scene.id===collection.liveSceneId?'Return GM here':'Open for GM','open',scene.id===collection.activeSceneId);if(scene.id!==collection.liveSceneId)button('Archive','archive')}
      row.append(thumb,info,actions);list.append(row);
    }
  }
  function beginPreparation(id){
    const next=availableScenes().find(s=>s.id===id);if(!next||next.id===collection.activeSceneId||next.id===collection.liveSceneId)return;
    saveActiveScene(false);
    if(!isPreparing()){
      // Capture the live battlefield before touching the editor. All player
      // snapshots, including fresh joins and retries, are filtered from this copy.
      window.WoAVTTMultiplayer?.invalidateSceneRequests?.('The GM is preparing another scene. Movement is paused.');
      frozenScene=clone(sceneSnapshot());frozenScene.sceneRestoreEpoch=++state.sceneRestoreEpoch;
      frozenMeta={cameraSync:playerSceneMetadata().cameraSync,gmPing:null};
    }
    collection.activeSceneId=next.id;applyScene(next.data,{replaceScene:true,resetHistory:true});refreshSceneUI();saveActiveScene(false);
    msg('GM is editing "'+next.name+'" privately. Players remain on "'+liveScene().name+'".');
  }
  // Selecting a scene is always a GM editor operation. Only the dedicated
  // publish action may select a different live scene.
  function openForGM(id){
    if(!ready||!isGM()||id===collection.activeSceneId)return;
    if(id===collection.liveSceneId)switchScene(id);
    else beginPreparation(id);
  }
  function switchScene(id){
    const next=availableScenes().find(s=>s.id===id);if(!next||(!isPreparing()&&next.id===collection.liveSceneId))return;
    saveActiveScene(false);
    const wasPreparing=isPreparing(),sameEditor=next.id===collection.activeSceneId;
    const previousLive=collection.liveSceneId;
    // Clear the frozen view only after selecting the target. Scene restore
    // broadcasts exactly once through the existing authoritative pipeline.
    collection.activeSceneId=next.id;collection.liveSceneId=next.id;frozenScene=null;frozenMeta=null;state.gmPing=null;
    applyScene(next.data,{replaceScene:wasPreparing||sameEditor,resetHistory:true});
    refreshSceneUI();saveActiveScene(false);
    msg(previousLive===next.id?'GM returned to "'+next.name+'". Player scene unchanged; movement resumed.':'Players are now viewing "'+next.name+'".');
  }
  function archiveScene(id){
    const scene=availableScenes().find(s=>s.id===id);if(!scene||scene.id===collection.liveSceneId||availableScenes().length<=1)return;
    if(!confirm('Archive "'+scene.name+'"? You can restore it later.'))return;
    if(scene.id===collection.activeSceneId){saveActiveScene(false);switchScene(collection.liveSceneId)}
    scene.archivedAt=new Date().toISOString();refreshSceneUI();persist();msg('Archived "'+scene.name+'".');
  }
  function saveMetadata(){
    if(!ready||!isGM()||metadataSceneId!==collection.activeSceneId)return;
    const scene=activeScene();const folder=$('scene-folder-name').value.trim().slice(0,80),notes=$('scene-private-notes').value.slice(0,10000);
    if(scene.folder===folder&&scene.notes===notes)return;scene.folder=folder;scene.notes=notes;scene.updatedAt=new Date().toISOString();renderBrowser();persist();msg('Scene folder and private notes saved.');
  }
  $('scene-browser-search')?.addEventListener('input',renderBrowser);
  $('scene-folder-filter')?.addEventListener('change',renderBrowser);
  $('scene-show-archived')?.addEventListener('change',renderBrowser);
  $('scene-browser-list')?.addEventListener('click',event=>{
    const b=event.target.closest('[data-scene-action]');if(!b||!ready||!isGM())return;
    const scene=collection.scenes.find(s=>s.id===b.closest('[data-scene-id]')?.dataset.sceneId);if(!scene)return;
    saveMetadata();
    if(b.dataset.sceneAction==='open')openForGM(scene.id);
    if(b.dataset.sceneAction==='archive')archiveScene(scene.id);
    if(b.dataset.sceneAction==='restore'&&scene.archivedAt){scene.archivedAt=null;refreshSceneUI();persist();msg('Restored "'+scene.name+'".')}
    if(b.dataset.sceneAction==='purge'&&scene.archivedAt&&confirm('Permanently delete "'+scene.name+'"? Export a backup first if needed.')){collection.scenes=collection.scenes.filter(s=>s.id!==scene.id);refreshSceneUI();persist();msg('Permanently deleted "'+scene.name+'".')}
  });
  $('scene-metadata-save')?.addEventListener('click',saveMetadata);
  for(const id of ['scene-folder-name','scene-private-notes'])$(id)?.addEventListener('change',saveMetadata);
  $('scene-activate')?.addEventListener('click',()=>{if(ready&&isGM()&&isPreparing()){saveMetadata();switchScene(collection.activeSceneId)}});
  $('scene-return')?.addEventListener('click',()=>{if(ready&&isGM()&&isPreparing()){saveMetadata();switchScene(collection.liveSceneId)}});
  function exportCollection(){
    saveActiveScene(false);
    const payload={format:COLLECTION_FORMAT,version:1,exportedAt:new Date().toISOString(),collection};
    const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='wings-of-atreia-scene-collection.json';document.body.append(a);a.click();a.remove();URL.revokeObjectURL(url);
    if(status)status.textContent='Scene collection export started.';
  }
  function importCollection(file){
    if(isPreparing()){msg("Return to the live scene or activate your prepared scene before replacing the collection.");return}
    if(file.size>100_000_000){if(status)status.textContent='Collection is too large (maximum 100 MB).';return}
    file.text().then(text=>{
      if(isPreparing())throw Error("Return to the live scene before importing a collection.");
      const payload=JSON.parse(text),incoming=payload?.collection;
      if(payload?.format!==COLLECTION_FORMAT||payload.version!==1||!incoming||!Array.isArray(incoming.scenes)||incoming.scenes.length<1||incoming.scenes.length>200)throw new Error('Unsupported or invalid scene collection.');
      const ids=new Set();
      const scenes=incoming.scenes.map((scene,index)=>{
        if(!scene||typeof scene.id!=='string'||ids.has(scene.id)||typeof scene.name!=='string')throw new Error('Collection contains an invalid or duplicate scene.');
        ids.add(scene.id);validateScene(scene.data);
        return{id:scene.id,name:scene.name.slice(0,80)||('Scene '+(index+1)),data:scene.data,...ScenePersistence.sceneMetadata(scene),createdAt:scene.createdAt||new Date().toISOString(),updatedAt:scene.updatedAt||new Date().toISOString()};
      });
      const characters=charactersMap(incoming.characters);
      const open=scenes.filter(s=>!s.archivedAt);if(!open.length)throw Error("Collection must contain at least one unarchived scene.");const preferred=incoming.liveSceneId||incoming.activeSceneId;const active=open.some(s=>s.id===preferred)?preferred:open[0].id;
      if(!confirm('Replace the current scene collection with this backup? Export your existing collection first if you need to keep it.'))return;
      saveActiveScene(false);
      collection={format:COLLECTION_FORMAT,version:1,activeSceneId:active,liveSceneId:active,scenes,characters,overlayMigrationDone:true};
      const current=activeScene();applyScene(current.data,{resetHistory:true});refreshSceneUI();return saveActiveScene(false).then(ok=>{if(ok&&status)status.textContent='Scene collection imported and saved.'});
    }).catch(error=>{if(status)status.textContent='Collection import failed: '+(error.message||'invalid file')});
  }
  function transferToken(tokenIdOverride=null,destinationIdOverride=null){
    if(!isGM()||!ready)return;
    const ids=Array.isArray(tokenIdOverride)?[...new Set(tokenIdOverride)]:[tokenIdOverride||tokenSelect?.value];
    const destination=availableScenes().find(s=>s.id===(destinationIdOverride||destinationSelect?.value));
    if(!destination||destination.id===collection.activeSceneId||(isPreparing()&&destination.id===collection.liveSceneId)){msg('Choose an available destination scene.');return}
    const tokens=state.tokens.filter(t=>ids.includes(t.id));if(!tokens.length){msg('Select one or more tokens first.');return}
    try{
      const result=ScenePersistence.transferTokens(sceneSnapshot(),destination.data,ids,t=>window.WoAVTTCombatMovement.reset(t));
      if(!confirm('Transfer '+tokens.map(t=>t.name||'Token').join(', ')+' to "'+destination.name+'"? They will be removed from this scene.'))return;
      const source=activeScene();source.data=result.source;source.updatedAt=new Date().toISOString();destination.data=result.target;destination.updatedAt=new Date().toISOString();
      for(const moved of result.moved)collection.characters[moved.id]=defaultCharacterFields(moved);
      applyScene(source.data,{replaceScene:true,resetHistory:true});refreshSceneUI();saveActiveScene(false);
      msg(tokens.length+' token(s) transferred to "'+destination.name+'". Character information and attached auras preserved.');
    }catch(error){msg('Transfer failed: '+error.message)}
  }
  async function initialize(){
    try{
      db=await openDB();const saved=await readStored();
      if(saved&&saved.format===COLLECTION_FORMAT&&Array.isArray(saved.scenes)&&saved.scenes.length){
        collection=saved;collection.characters=charactersMap(collection.characters);
        collection.scenes.forEach(scene=>Object.assign(scene,ScenePersistence.sceneMetadata(scene)));
        if(!availableScenes().length)collection.scenes[0].archivedAt=null;
        const preferred=collection.liveSceneId||collection.activeSceneId;
        collection.activeSceneId=availableScenes().find(s=>s.id===preferred)?.id||availableScenes()[0].id;
        collection.liveSceneId=collection.activeSceneId;
      }else{
        // Restore the old scene including separately stored map media before migrating.
        const legacy=await readLegacyScene();
        collection={format:COLLECTION_FORMAT,version:1,activeSceneId:null,characters:charactersMap(),scenes:[]};
        const initial=legacy||sceneSnapshot();if(!legacy)delete initial.tacticalOverlays;
        const first=addScene('Scene 1',initial);collection.activeSceneId=collection.liveSceneId=first.id;refreshSharedCharacters(first.data);
      }
      ScenePersistence.migrateLegacyOverlays(collection,legacyOverlays());
      const current=activeScene();applyScene(current.data,{resetHistory:true});
      // Persist the first collection and legacy migration even without further edits.
      ready=true;initializing=false;refreshSceneUI();
      const savedOk=await saveActiveScene(false);
      if(savedOk&&status)status.textContent='Scene collection ready · '+collection.scenes.length+' scene(s) stored on this device.';
    }catch(error){
      ready=false;initializing=false;collection=null;storageMessage('Multi-scene storage unavailable. Single-scene fallback is available; export a backup.',true);
      await restoreSceneOnStartup();captureSessionActivity();if(status)status.textContent='Multi-scene storage could not start: '+(error.message||'IndexedDB unavailable')+'. Existing single-scene controls remain available.';
    }
  }
  function refreshSceneUI(){renderSceneControls();const label=$('scene-active-name');if(label)label.textContent=activeScene()?.name||'No scene';}
  function newScene(duplicate=false){
    if(!ready||!isGM())return;
    if(collection.scenes.length>=200){msg('Scene collection limit reached (200 scenes, including archived scenes).');return}
    const choice=prompt(duplicate?'Duplicate scene:\n1 = Entire scene (independent token copies)\n2 = Environment only':'Create a scene:\n1 = Blank battlefield\n2 = Entire scene duplicate\n3 = Environment only','1');
    if(choice===null)return;
    const mode=choice.trim();if(!(duplicate?['1','2']:['1','2','3']).includes(mode)){msg('Invalid scene type.');return}
    const name=prompt('Name the new scene:',duplicate?activeScene().name+' Copy':'Scene '+(collection.scenes.length+1));if(name===null)return;
    saveMetadata();
    const source=duplicate||mode!=='1'?ScenePersistence.duplicateScene(sceneSnapshot(),duplicate?mode==='2':mode==='3',()=>makeId().replace('scene-','token-')):newBlankSnapshot();
    const scene=addScene(name,source,{folder:activeScene().folder,notes:duplicate?activeScene().notes:''});
    beginPreparation(scene.id);
  }
  $('scene-new')?.addEventListener('click',()=>newScene(false));
  $('scene-duplicate')?.addEventListener('click',()=>newScene(true));
  $('scene-rename')?.addEventListener('click',()=>{
    if(!isGM()||!ready)return;const scene=activeScene(),name=prompt('Rename scene:',scene.name);if(name===null)return;
    scene.name=name.trim().slice(0,80)||scene.name;scene.updatedAt=new Date().toISOString();refreshSceneUI();persist();
  });
  $('scene-delete')?.addEventListener('click',()=>{if(ready&&isGM())archiveScene(collection.activeSceneId)});
  activeSelect?.addEventListener('change',()=>{if(ready&&isGM()){const target=activeSelect.value;saveMetadata();openForGM(target)}});
  $('scene-transfer')?.addEventListener('click',()=>transferToken());
  // The legacy app assigns a generic onclick handler to every static button.
  // Its list() call selects just one token, so prevent it from collapsing a
  // multi-selection before the dedicated transfer handler runs.
  for(const id of ['scene-new','scene-duplicate','scene-rename','scene-delete','scene-transfer','scene-transfer-party','scene-activate','scene-return','scene-metadata-save','scene-export-collection','scene-import-collection'])if($(id))$(id).onclick=null;
  $('scene-transfer-party')?.addEventListener('click',()=>transferToken(state.selectedTokenIds?.length?state.selectedTokenIds:(state.selected?[state.selected]:[])));
  const objectMenu=$('object-context-menu');
  objectMenu?.addEventListener('click',event=>{
    const button=event.target.closest('[data-token-action="transfer-scene"]');if(!button||!isGM()||!ready)return;
    const token=state.tokens.find(t=>t.id===objectMenu.dataset.objectKey?.slice('token:'.length));
    if(!token)return;
    const choices=availableScenes().filter(scene=>scene.id!==collection.activeSceneId&&(!isPreparing()||scene.id!==collection.liveSceneId));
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