/* Wings of Atreia — local GM workspace. Existing controls are moved, never cloned. */
(() => {
  'use strict';
  const panel = document.getElementById('gm-controls-panel');
  if (!panel || playerScreenMode || panel.dataset.organized === 'true') return;
  const prefKey = 'woa-vtt-gm-workspace-v1';
  const defaults = {tab:'play', width:'380', open:{}};
  let prefs = {...defaults};
  try {
    const saved = JSON.parse(localStorage.getItem(prefKey) || '{}');
    prefs = {...defaults, ...saved, open: typeof saved.open === 'object' && saved.open ? saved.open : {}};
  } catch {}
  const savePrefs = () => { try { localStorage.setItem(prefKey, JSON.stringify(prefs)); } catch {} };
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const button = (id, label) => {const b=el('button','',label); b.id=id; b.type='button'; return b;};
  const sections = [...panel.querySelectorAll(':scope > section')];
  const byHeading = new Map(sections.map(section => [
    section.querySelector(':scope > .eyebrow')?.textContent.trim().replace(/\s+/g,' ').toUpperCase(), section
  ]));
  const groups = [
    {id:'play', label:'Play', description:'Combat, altitude, effects and notes'},
    {id:'objects', label:'Objects', description:'Tokens, props, groups and library'},
    {id:'map', label:'Map', description:'Map, grid, terrain, walls and fog'},
    {id:'scenes', label:'Scenes', description:'Scene management, transfers and backups'},
    {id:'session', label:'Session', description:'Multiplayer and local preview'}
  ];
  const panes = new Map(), tabs = new Map(), destinations = new Map();
  const header = el('div','gm-desk-header');
  const heading = el('div','gm-desk-heading');
  heading.append(el('strong','','GM Workspace'));
  const sceneLabel=el('span','gm-scene-label','Current scene');
  sceneLabel.id='gm-active-scene-label';
  heading.append(sceneLabel);
  const sessionSummary=button('gm-session-summary','Local session');
  sessionSummary.className='gm-session-summary';
  sessionSummary.title='Open multiplayer session controls';
  heading.append(sessionSummary);
  header.append(heading);
  const nav=el('div','gm-desk-tabs'); nav.id='gm-workspace-tabs'; nav.setAttribute('role','tablist'); nav.setAttribute('aria-label','GM workspace');
  header.append(nav);
  const tools=el('div','gm-desk-tools');
  const jump=el('select',''); jump.id='gm-tool-jump'; jump.setAttribute('aria-label','Jump to GM tool');
  jump.append(new Option('Jump to tool…',''));
  const width=el('select','gm-width-select'); width.id='gm-workspace-width'; width.setAttribute('aria-label','GM panel width'); width.title='GM panel width (desktop)';
  for(const [value,label] of [['320','Compact'],['380','Standard'],['460','Wide']])width.append(new Option(label,value));
  const undo=button('gm-workspace-undo','Undo'),redo=button('gm-workspace-redo','Redo');
  undo.title='Undo last edit in this scene (Ctrl+Z)';redo.title='Redo last edit in this scene (Ctrl+Y)';
  undo.addEventListener('click',()=>{if(isGM()&&undoHistory.length)undoLastAction();});
  redo.addEventListener('click',()=>{if(isGM()&&redoHistory.length)redoLastAction();});
  tools.append(jump,width,undo,redo); header.append(tools);
  const feedback=$('scene-save-status');
  if(feedback){feedback.classList.add('gm-workspace-feedback');header.append(feedback);}
  for (const group of groups) {
    const tab=button('gm-tab-'+group.id,group.label);
    tab.setAttribute('role','tab');tab.setAttribute('aria-controls','gm-pane-'+group.id);tab.title=group.description;
    nav.append(tab);tabs.set(group.id,tab);
    const pane=el('div','gm-workspace-pane');
    pane.id='gm-pane-'+group.id;pane.setAttribute('role','tabpanel');pane.setAttribute('aria-labelledby',tab.id);
    panes.set(group.id,pane);
  }
  let activeTab='play';
  function showTab(id, {focus=false, remember=true, scroll=true}={}) {
    if(!panes.has(id))id='play';
    activeTab=id;
    panes.forEach((pane,key)=>{pane.hidden=key!==id;});
    tabs.forEach((tab,key)=>{tab.setAttribute('aria-selected',String(key===id));tab.tabIndex=key===id?0:-1;});
    if(remember&&isGM()){prefs.tab=id;savePrefs();}
    if(scroll)panel.scrollTop=0;
    if(focus)tabs.get(id).focus();
  }
  tabs.forEach((tab,id)=>tab.addEventListener('click',()=>showTab(id)));
  nav.addEventListener('keydown',event=>{
    const index=groups.findIndex(group=>group.id===activeTab);
    let target;
    if(event.key==='ArrowRight')target=groups[(index+1)%groups.length].id;
    if(event.key==='ArrowLeft')target=groups[(index+groups.length-1)%groups.length].id;
    if(event.key==='Home')target=groups[0].id;
    if(event.key==='End')target=groups[groups.length-1].id;
    if(target){event.preventDefault();showTab(target,{focus:true});}
  });
  function rememberDisclosure(details,key,defaultOpen) {
    details.open=typeof prefs.open[key]==='boolean'?prefs.open[key]:defaultOpen;
    details.addEventListener('toggle',()=>{prefs.open[key]=details.open;savePrefs();});
  }
  function addGroup(tab,key,title,content,defaultOpen=false) {
    if(!content)return;
    const details=el('details','panel-group gm-tool-section');details.id='gm-tool-'+key;
    const summary=el('summary','',title);details.append(summary);
    const body=el('div','gm-section-body');body.append(content);details.append(body);
    rememberDisclosure(details,key,defaultOpen);
    panes.get(tab).append(details);destinations.set(key,{tab,details,summary,title});
    return details;
  }
  function take(heading) {
    const section=byHeading.get(heading);
    if(section){const eyebrow=section.querySelector(':scope > .eyebrow');if(eyebrow)eyebrow.remove();}
    return section;
  }
  function splitRange(container,first,last,title,key) {
    if(!container || !first || !last || first.parentElement!==container || last.parentElement!==container) return;
    const nodes=[...container.children],start=nodes.indexOf(first),end=nodes.indexOf(last);
    if(start<0||end<start)return;
    const detail=el('details','panel-subgroup gm-advanced');
    detail.append(el('summary','',title));const content=el('div','gm-advanced-body');
    container.insertBefore(detail,first);nodes.slice(start,end+1).forEach(node=>content.append(node));detail.append(content);
    rememberDisclosure(detail,key,false);
  }
  // Frequently used play controls: a concise selection card plus existing editors.
  const selected=el('div','gm-selection-card');
  selected.id='gm-selection-card';
  const selectedName=el('strong','','No object selected'), selectedMeta=el('small','','Select a token or prop on the battlefield.');
  selectedName.id='gm-selected-name';selectedMeta.id='gm-selected-meta';
  selected.append(selectedName,selectedMeta);
  const selectionActions=el('div','gm-selection-actions');
  const locate=button('gm-locate-selected','Locate'), edit=button('gm-edit-selected','Edit Object');
  selectionActions.append(locate,edit);selected.append(selectionActions);
  const statusForm=el('form','gm-vitals-form');statusForm.id='gm-vitals-form';
  statusForm.innerHTML='<div class="gm-vitals-heading">Token status</div><div class="gm-vitals-grid"><label>HP current<input name="hpCurrent" type="number" min="0" max="9999" step="1"></label><label>HP maximum<input name="hpMaximum" type="number" min="0" max="9999" step="1"></label><label>Temp HP<input name="tempHp" type="number" min="0" max="9999" step="1"></label><label>AC<input name="ac" type="number" min="0" max="999" step="1"></label></div><label>Life status<select name="lifeStatus"><option>Alive</option><option>Unconscious</option><option>Dead</option></select></label><div class="gm-vitals-actions"><button type="submit" id="gm-vitals-apply">Apply Status</button><button type="button" id="gm-vitals-reset">Cancel</button></div><small id="gm-vitals-message" role="status"></small>';
  selected.append(statusForm);panes.get('play').append(selected);
  const roster=take('STANDEES');
  if(roster){
    const search=el('input','gm-roster-search');search.id='gm-roster-search';search.type='search';
    search.placeholder='Find a token…';search.setAttribute('aria-label','Find a token on the roster');
    const list=roster.querySelector('#tokens'),empty=el('p','note','No matching tokens.');empty.hidden=true;
    if(list){
      list.before(search);list.after(empty);
      const filter=()=>{const query=search.value.trim().toLocaleLowerCase();let count=0;
        for(const item of list.children){item.hidden=!!query&&!item.textContent.toLocaleLowerCase().includes(query);if(!item.hidden)count++;}
        empty.hidden=count>0||!query;
      };
      search.addEventListener('input',filter);new MutationObserver(filter).observe(list,{childList:true});
    }
  }
  addGroup('play','standees','Token roster',roster,true);
  addGroup('play','combat-movement','Combat movement & flight',take('COMBAT MOVEMENT & FLIGHT'),true);
  addGroup('play','altitude','Altitude & view',take('TABLETOP'),false);
  addGroup('play','conditions','Conditions',take('CONDITIONS'),true);
  addGroup('play','resources','Class resources',take('CLASS RESOURCE'),false);
  const overlays=panel.querySelector(':scope > .tactical-overlay-panel');
  if(overlays){
    overlays.id='gm-tool-overlays';overlays.classList.add('gm-tool-section');
    const summary=overlays.querySelector(':scope > summary');rememberDisclosure(overlays,'overlays',false);
    panes.get('play').append(overlays);destinations.set('overlays',{tab:'play',details:overlays,summary,title:'Tactical overlays & measurement'});
  }
  addGroup('play','notes','Private GM notes & pins',take('GM NOTES & PINS · GM'),false);
  // Keep existing editors and listeners, but hide detailed image settings until needed.
  const tokenSection=take('TOKEN MANAGEMENT'),tokenEditor=tokenSection?.querySelector('.token-editor');
  splitRange(tokenEditor,$('token-image-file')?.closest('label')?.nextElementSibling,$('token-image-status'),'Artwork & saved images','token-artwork');
  const tokenName=$('token-name');if(tokenName){tokenName.setAttribute('aria-label','Token name');}
  const glyph=$('token-glyph');if(glyph){glyph.setAttribute('aria-label','Token glyph');}
  const assetSection=take('PROPS & ASSETS · GM'),assetEditor=assetSection?.querySelector('.asset-editor');
  // Keep the upload control visible; only advanced swap/framing settings collapse.
  splitRange(assetEditor,$('asset-swap-image-file')?.closest('label'),assetEditor?.querySelector('[data-image-framing="asset"]'),'Artwork & saved images','asset-artwork');
  const library=take('ASSET LIBRARY · GM');
  if(library){
    const cloud=library.querySelector('.asset-library-cloud');
    if(cloud){const setup=el('details','panel-subgroup gm-advanced');setup.append(el('summary','','Cloud library connection'));cloud.before(setup);const body=el('div','gm-advanced-body');body.append(cloud);setup.append(body);rememberDisclosure(setup,'library-connection',true);}
  }
  addGroup('objects','object-list','Scene object browser',take('SCENE OBJECTS · GM'),true);
  addGroup('objects','token-editor','Create & edit tokens',tokenSection,false);
  addGroup('objects','asset-editor','Create & edit props',assetSection,false);
  addGroup('objects','advanced-objects','Advanced object tools',document.getElementById('advanced-object-tools'),false);
  addGroup('objects','groups','Object groups',take('OBJECT GROUPS · GM'),false);
  addGroup('objects','library','Asset library',library,false);
  addGroup('map','map-image','Battlefield map',take('BATTLEFIELD MAP · GM'),true);
  addGroup('map','terrain','Terrain & ramps',take('TERRAIN EDITOR · GM'),false);
  addGroup('map','walls','Dungeon walls & doors',take('WALL EDITOR · GM'),false);
  addGroup('map','fog','Fog of War',take('FOG OF WAR · GM'),false);
  addGroup('map','grid','Grid appearance',take('GRID DISPLAY · GM'),false);
  const scene=take('SCENE MANAGER');
  if(scene){
    const editor=scene.querySelector('.token-editor');
    const children=[...editor.children];
    const transfer=el('div','token-editor'),backup=el('div','token-editor');
    const transferStart=children.findIndex(node=>node.classList.contains('eyebrow')&&node.textContent.trim()==='TRANSFER TOKEN');
    const backupStart=children.findIndex(node=>node.classList.contains('eyebrow')&&node.textContent.trim()==='SCENE COLLECTION BACKUP');
    if(transferStart>=0&&backupStart>transferStart){
      children.slice(transferStart+1,backupStart).forEach(node=>transfer.append(node));
      children.slice(backupStart+1).forEach(node=>backup.append(node));
      children[transferStart].remove();children[backupStart].remove();
    }
    const storage=$('storage-usage-panel');
    const sceneActions=scene.querySelector('.control-grid');
    if(sceneActions&&sceneActions.querySelector('[data-action="export-scene"]')){
      // Keep Save/Reload with the active scene; export/import belong with backups.
      const exportImport=el('div','editor-row');
      for(const name of ['export-scene','import-scene']){
        const control=sceneActions.querySelector('[data-action="'+name+'"]');if(control)exportImport.append(control);
      }
      if(exportImport.children.length)backup.append(exportImport);
    }
    const importFile=$('scene-import-file');if(importFile)backup.append(importFile);
    addGroup('scenes','scene-manager','Switch GM scene & player view',scene,true);
    if(transfer.children.length)addGroup('scenes','transfer','Transfer tokens between scenes',transfer,false);
    if(backup.children.length)addGroup('scenes','backup','Import & export backups',backup,false);
    if(storage)addGroup('scenes','storage','Local storage usage',storage,false);
  }
  const session=take('REMOTE MULTIPLAYER');
  if(session){
    const joinQueue=$('multiplayer-join-queue');if(joinQueue)joinQueue.before(el('div','eyebrow gm-queue-heading','JOIN REQUESTS'));
    addGroup('session','multiplayer','Multiplayer session',session,true);
  }
  const activityGroup=addGroup('session','activity','Session activity & combat log',take('SESSION ACTIVITY'),false);
  addGroup('session','preview','Local GM / player preview',take('LOCAL PLAYER / GM PREVIEW'),true);
  // Obsolete prototype checklist and explanatory footer note are not runtime controls.
  const oldChecklist=byHeading.get('TEST STATUS');if(oldChecklist)oldChecklist.remove();
  // Preserve any future or unclassified section rather than silently dropping its controls.
  for(const section of sections)if(section.parentElement===panel){
    const title=section.querySelector(':scope > .eyebrow')?.textContent.trim()||'Additional tools';
    addGroup('scenes','extra-'+destinations.size,title,section,false);
  }
  panel.replaceChildren(header,...panes.values());
  panel.classList.add('gm-workspace');
  panel.dataset.organized='true';
  document.body.classList.add('gm-workspace-ready');
  for(const group of groups) {
    const opts=el('optgroup','');opts.label=group.label;
    for(const [key,dest] of destinations)if(dest.tab===group.id)opts.append(new Option(dest.title,key));
    if(opts.children.length)jump.append(opts);
  }
  function reveal(key,focus=false) {
    const dest=destinations.get(key);if(!dest)return;
    if(isGM()&&document.body.classList.contains('gm-panel-collapsed'))setGmPanelCollapsed(false);
    showTab(dest.tab);dest.details.open=true;
    if(focus)dest.summary.focus({preventScroll:true});
    requestAnimationFrame(()=>dest.details.scrollIntoView({block:'nearest',inline:'nearest'}));
  }
  jump.addEventListener('change',()=>{if(jump.value)reveal(jump.value,true);jump.value='';});
  function applyWidth(value){
    prefs.width=['320','380','460'].includes(String(value))?String(value):'380';
    width.value=prefs.width;
    document.body.style.setProperty('--gm-panel-width',prefs.width+'px');resize();
  }
  width.addEventListener('change',()=>{applyWidth(width.value);savePrefs();});
  applyWidth(prefs.width);
  showTab(!isGM()?'session':panes.has(prefs.tab)?prefs.tab:'play',{remember:false,scroll:false});
  const topRequest=button('gm-request-alert','Requests');topRequest.hidden=true;
  topRequest.className='gm-request-alert';
  $('gm-panel-toggle').before(topRequest);
  function showRequests(){
    if(!isGM())return;
    reveal('multiplayer');
    const data=window.WoAVTTMultiplayer?.getState();
    const queue=data?.pendingPlayers?$('multiplayer-join-queue'):data?.pendingMovementRequests?$('multiplayer-movement-queue'):null;
    if(queue)requestAnimationFrame(()=>queue.scrollIntoView({block:'nearest',inline:'nearest'}));
  }
  topRequest.addEventListener('click',showRequests);
  sessionSummary.addEventListener('click',showRequests);
  function selection(){
    const keys=selectedObjectKeys();
    if(keys.length>1)return{count:keys.length};
    const single=keys[0];
    if(single?.startsWith('asset:')||(!single&&state.selectedAsset)){
      const item=state.assets.find(a=>a.id===(single?.slice(6)||state.selectedAsset));
      if(item&&canSeeAsset(item))return{type:'asset',item,key:'asset:'+item.id};
    }
    const item=state.tokens.find(t=>t.id===(single?.startsWith('token:')?single.slice(6):state.selected));
    if(item&&canSeeToken(item))return{type:'token',item,key:'token:'+item.id};
    return {};
  }
  let editKey='', baseline='', dirty=false, wasGM=isGM();
  const fields=[...statusForm.querySelectorAll('input,select')],apply=$('gm-vitals-apply'),cancel=$('gm-vitals-reset'),message=$('gm-vitals-message');
  function syncVitals(sel,force=false){
    const token=sel.type==='token'&&isGM()?sel.item:null;
    statusForm.hidden=!token;
    if(!token){editKey='';baseline='';dirty=false;return;}
    const values=readEditableTokenStatus(token.status),signature=JSON.stringify(values);
    if(force||editKey!==sel.key||(!dirty&&baseline!==signature)){
      fields.forEach(field=>{field.value=String(values[field.name]);});
      editKey=sel.key;baseline=signature;dirty=false;
      setText(message,token.locked?'Token locked. Unlock it to edit status.':'');
    }
    if(token.locked&&dirty){dirty=false;fields.forEach(field=>{field.value=String(values[field.name]);});baseline=signature;}
    for(const field of fields)field.disabled=!!token.locked;
    apply.disabled=!dirty||!!token.locked;cancel.disabled=!dirty;
    if(token.locked)setText(message,'Token locked. Unlock it to edit status.');
    else if(message.textContent==='Token locked. Unlock it to edit status.')setText(message,'');
  }
  statusForm.addEventListener('input',()=>{
    dirty=true;apply.disabled=false;cancel.disabled=false;setText(message,'Unsaved changes');
  });
  cancel.addEventListener('click',()=>syncVitals(selection(),true));
  statusForm.addEventListener('submit',event=>{
    event.preventDefault();
    const sel=selection();
    if(!isGM()||sel.type!=='token'||sel.key!==editKey||sel.item.locked){
      syncVitals(sel,true);return;
    }
    if(JSON.stringify(readEditableTokenStatus(sel.item.status))!==baseline){
      syncVitals(sel,true);setText(message,'Status changed elsewhere. Review the updated values.');return;
    }
    const next=Object.fromEntries(fields.map(field=>[field.name,field.value]));
    commitTokenStatus(sel.item,next);
    syncVitals(sel,true);setText(message,'Status applied.');
  });
  locate.addEventListener('click',()=>{const sel=selection();if(isGM()&&sel.item)locateSceneObject(sel.type,sel.item.id);});
  edit.addEventListener('click',()=>{const sel=selection();if(isGM()&&sel.item)reveal(sel.type==='token'?'token-editor':'asset-editor',true);});
  function refresh(){
    const gm=isGM();
    if(wasGM!==gm){
      wasGM=gm;
      // A local preview can always return to the role selector; remote player pages never create this workspace.
      if(!gm)showTab('session',{remember:false});
      else showTab(prefs.tab,{remember:false});
    }
    if(activityGroup)activityGroup.hidden=!gm;
    selected.hidden=!gm;
    undo.disabled=!gm||!undoHistory.length;redo.disabled=!gm||!redoHistory.length;
    const transferSummary=$('scene-transfer-summary');if(transferSummary){const n=state.selectedTokenIds?.length||(state.selected?1:0);setText(transferSummary,n+' token(s) selected · Ctrl+drag to select multiple.')}
    const sceneSelect=$('scene-active-select');
    const sceneName=window.WoAVTTSceneManager?.editingName?.()||sceneSelect?.selectedOptions[0]?.textContent?.trim()||'Current scene';
    const privateEditing=!!window.WoAVTTSceneManager?.isPreparing?.();
    setText(sceneLabel,privateEditing?'GM only: '+sceneName:sceneName);sceneLabel.title=privateEditing?'GM editing: '+sceneName+' · Players viewing: '+(window.WoAVTTSceneManager?.liveName?.()||'Live scene'):sceneName;
    const mp=window.WoAVTTMultiplayer?.getState();
    const pending=gm?(Number(mp?.pendingPlayers)||0)+(Number(mp?.pendingMovementRequests)||0):0;
    const online=Number(mp?.connectedPlayers)||0;
    const error=$('multiplayer-status')?.dataset.state==='error';
    setText(sessionSummary,!gm?'Player preview':error?'Session warning':mp?.role==='host'?(online+' player'+(online===1?'':'s')+' online'):'Local session');
    sessionSummary.disabled=!gm;
    sessionSummary.title=error?($('multiplayer-status')?.textContent||'Check session controls'):'Open multiplayer session controls';
    sessionSummary.dataset.state=error?'error':mp?.role==='host'?'online':'local';
    topRequest.hidden=!pending;
    if(pending){setText(topRequest,pending+' request'+(pending===1?'':'s'));topRequest.title=(mp.pendingPlayers||0)+' join · '+(mp.pendingMovementRequests||0)+' movement';}
    setText(tabs.get('session'),pending?'Session ('+pending+')':'Session');
    tabs.get('session').classList.toggle('has-requests',!!pending);
    const sel=gm?selection():{};
    setText(selectedName,sel.item?(sel.item.name||'Unnamed object'):sel.count?sel.count+' objects selected':'No object selected');
    setText(selectedMeta,sel.item?(sel.type==='token'?(sel.item.className||'Token'):'Prop / asset')+' · '+(Number(sel.item.z)||0)+' ft'+(sel.item.locked?' · Locked':''):sel.count?'Use Object groups for multi-object editing.':'Select a token or prop on the battlefield.');
    locate.disabled=edit.disabled=!sel.item||!gm;
    syncVitals(sel);
  }
  $('session-role').addEventListener('change',refresh);
  refresh();
  setInterval(refresh,250);
})();