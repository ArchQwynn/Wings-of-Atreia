(function(root){
'use strict';
const transport=()=>root.WoARelayPeer||root.Peer; // Peer injection remains only for existing isolated tests.
const F=root.WoAMultiplayerFoundation,params=new URLSearchParams(location.search),playerMode=params.get('mode')==='player',sessionId=params.get('session');
const $=id=>document.getElementById(id),s={peer:null,role:null,connection:null,connections:new Map(),pending:new Map(),approved:new Map(),roster:new Map(),rosterSequence:0,rosterClientId:null,rosterAck:false,generation:1,revision:0,sessionId:null,attemptId:null,transfer:null,lastPublishedSerialized:new Map(),failedSnapshotKeys:new Map(),pendingSceneData:null,publishTimer:null,movementRequests:new Map(),sharedMeasurement:null,joinPhase:'idle',joinTimer:null,hostTimer:null,retryTimer:null,retryCount:0,eligible:false,syncV2:false,syncTimer:null,transferTimer:null,resyncAttempts:0,lastSyncAt:0,syncProbeAt:0,sceneEpoch:0,credentials:new Map(),allowNew:true,autoReturning:false,lastSourceKey:null,ready:false};
const CONNECTION_TIMEOUT_MS=30000,INITIAL_SCENE_TIMEOUT_MS=45000;
const SCENE_MAX_BYTES=2600000,SCENE_CHUNK_SIZE=16000,SCENE_MAX_CHUNKS=Math.ceil(SCENE_MAX_BYTES/SCENE_CHUNK_SIZE);
const bytes=value=>new TextEncoder().encode(value).length;
const ui={status:$('multiplayer-status'),host:$('multiplayer-host'),join:$('multiplayer-join'),joinGate:$('player-join-gate'),hostButton:$('multiplayer-start-host'),joinButton:$('multiplayer-request-join'),cancel:$('multiplayer-cancel-join'),name:$('multiplayer-display-name'),invite:$('multiplayer-invite'),copy:$('multiplayer-copy-invite'),queue:$('multiplayer-join-queue'),moveQueue:$('multiplayer-movement-queue'),playerState:$('multiplayer-player-state'),warning:$('remote-sync-warning'),end:$('multiplayer-end-session'),roster:$('multiplayer-player-roster'),rosterSummary:$('multiplayer-roster-summary'),resume:$('multiplayer-resume-host'),allowNew:$('multiplayer-allow-new'),autoReturning:$('multiplayer-auto-returning'),resyncAll:$('multiplayer-resync-all'),syncPanel:$('multiplayer-player-sync'),syncText:$('multiplayer-sync-text'),resync:$('multiplayer-resync-player')};
function logActivity(category,subject,message){try{root.WoAVTTActivity?.record?.(category,subject,message)}catch(e){console.warn('Activity record skipped:',e)}}
function logMove(request,outcome,position,reason){try{root.WoAVTTActivity?.movement?.(request,outcome,position,reason)}catch(e){console.warn('Movement history skipped:',e)}}
function status(t,k){if(ui.status){ui.status.textContent=t;ui.status.dataset.state=k||'info'}if(ui.warning&&playerMode){if(s.joinPhase!=='connected'||k==='good'){ui.warning.hidden=true;ui.warning.textContent=''}else if(k==='error'){ui.warning.hidden=false;ui.warning.textContent=t}}}
function id(){return root.crypto?.randomUUID?.()||'woa-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}
// Display-only participant identity. A retry in the same browser tab can reuse
// the roster row; approval and permissions still belong to the actual connection.
function rosterClientId(){
 if(s.rosterClientId)return s.rosterClientId;
 const key='woa-vtt-roster:'+String(sessionId||'');
 try{const saved=root.sessionStorage?.getItem(key);if(typeof saved==='string'&&/^[a-zA-Z0-9-]{8,100}$/.test(saved))return s.rosterClientId=saved}catch{}
 s.rosterClientId=id();try{root.sessionStorage?.setItem(key,s.rosterClientId)}catch{}return s.rosterClientId;
}
// Tab-local credentials are never included in scene snapshots, invitation URLs or public state.
const HOST_KEY='woa-vtt-host-recovery-v1',PLAYER_KEY='woa-vtt-return-v1:'+String(sessionId||'');
const proofValid=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function stored(key){try{return JSON.parse(root.sessionStorage?.getItem(key)||'null')}catch{return null}}
function store(key,value){try{if(value===null)root.sessionStorage?.removeItem(key);else root.sessionStorage?.setItem(key,JSON.stringify(value));return true}catch{return false}}
function proof(){try{return Array.from(root.crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')}catch{return null}}
function hostRecovery(){const h=stored(HOST_KEY);return h&&/^[a-f0-9]{32}$/.test(h.room)&&proofValid(h.secret)?h:null}
function persistRecovery(){
 const h=s.peer?.recoveryCredential?.();if(s.role!=='host'||!h)return;
 store(HOST_KEY,{...h,allowNew:s.allowNew,autoReturning:s.autoReturning,credentials:[...s.credentials],sequence:s.rosterSequence,
  rows:[...s.roster.values()].filter(row=>row.approvedOnce).map(({number,name,clientId,changedAt,approvedOnce})=>({number,name,clientId,changedAt,approvedOnce,status:'disconnected'}))});
}
function playerProof(name){const p=stored(PLAYER_KEY);return p?.name===name&&proofValid(p.token)?p.token:null}
function syncText(message){if(ui.syncText)ui.syncText.textContent=message;if(ui.syncPanel)ui.syncPanel.hidden=!playerMode||s.joinPhase!=='connected'}
function clearSync(){for(const key of ['syncTimer','transferTimer']){if(s[key]!==null)clearTimeout(s[key]);s[key]=null} s.syncProbeAt=0;s.resyncAttempts=0;s.lastSyncAt=0;}
function clearRetry(){if(s.retryTimer!==null)clearTimeout(s.retryTimer);s.retryTimer=null}
const quality=ms=>ms<300?'Good':ms<1200?'Fair':'Slow';
const timeText=at=>new Date(at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});
function resyncPlayer(manual=false){
 if(!s.connection?.open||!['loading','connected'].includes(s.joinPhase))return false;
 if(manual)s.resyncAttempts=0;
 if(s.resyncAttempts>=3){syncText('Scene sync failed · retry manually');status('Scene sync incomplete. Select Resync Scene or reconnect.','error');return false}
 s.resyncAttempts++;s.transfer=null;if(s.transferTimer!==null)clearTimeout(s.transferTimer);
 syncText('Requesting fresh scene…');s.transferTimer=setTimeout(()=>resyncPlayer(),15000);
 return send(s.connection,'STATE_SNAPSHOT_REQUEST',{resync:true});
}
function scheduleSync(){
 if(!s.syncV2||s.joinPhase!=='connected')return;
 if(s.syncTimer!==null)clearTimeout(s.syncTimer);
 s.syncTimer=setTimeout(()=>{
  if(s.joinPhase!=='connected')return;
  if(s.syncProbeAt&&Date.now()-s.syncProbeAt>18000){syncText('Sync delayed · requesting scene');if(!s.transfer)resyncPlayer()}
  s.syncProbeAt=Date.now();send(s.connection,'STATE_SNAPSHOT_REQUEST',{syncCheck:true});scheduleSync();
 },20000);
}
function removeParticipant(number,revoke){
 const row=s.roster.get(number);if(!row)return;
 if(revoke)logActivity('session',row.name,'Returning access revoked');
 if(revoke){for(const record of s.credentials.values())if(record.number===number)record.revoked=true;row.revoked=true;}
 else for(const record of s.credentials.values())if(record.number===number)record.manual=true;
 persistRecovery();
 for(const [conn,entry] of [...s.approved,...s.pending])if(entry.rosterNumber===number){send(conn,'SESSION_CLOSED',{reason:revoke?'The GM revoked your access.':'The GM disconnected you.',retainCredential:true});conn.close();}
 rosterRender();status(row.name+(revoke?' · access revoked.':' · disconnected.'));
}
const rosterLabels={pending:'Awaiting approval',loading:'Loading scene',connected:'Connected','scene-error':'Scene issue',disconnected:'Disconnected'};
function rosterRows(){
 const rank={connected:0,loading:1,'scene-error':1,pending:2,disconnected:3};
 return [...s.roster.values()].sort((a,b)=>(rank[a.status]-rank[b.status])||a.number-b.number);
}
function rosterView(){return rosterRows().map(({number,name,status,changedAt,approvedOnce})=>({number,name,status,changedAt,approvedOnce}))}
function rosterRender(){
 if(playerMode||!ui.roster||!ui.rosterSummary)return;
 const rows=rosterRows(),online=rows.filter(r=>['connected','loading','scene-error'].includes(r.status)).length,
 pending=rows.filter(r=>r.status==='pending').length,offline=rows.filter(r=>r.status==='disconnected').length;
 ui.rosterSummary.textContent=s.role!=='host'?'Start a session to see players.':online+' online · '+pending+' awaiting approval · '+offline+' disconnected';
 ui.roster.replaceChildren();
 if(!rows.length){const li=document.createElement('li');li.className='multiplayer-roster-empty';li.textContent=s.role==='host'?'No players have joined yet.':'No active session.';ui.roster.append(li);return}
 for(const r of rows){
  const li=document.createElement('li');li.className='multiplayer-roster-row';li.dataset.status=r.status;li.dataset.playerName=r.name;
  const name=document.createElement('strong');name.className='multiplayer-roster-name';name.textContent=r.name;
  const badge=document.createElement('span');badge.className='multiplayer-roster-badge';badge.dataset.status=r.status;badge.textContent=rosterLabels[r.status];
  const detail=document.createElement('small');detail.className='multiplayer-roster-detail';
  const duplicates=rows.filter(other=>other.name.toLowerCase()===r.name.toLowerCase()).length>1;
  const at=new Date(r.changedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});
  detail.textContent=(r.revoked?'Access revoked · ':'')+(r.lastSyncAt?'Last sync '+timeText(r.lastSyncAt)+' · '+quality(r.latency||0)+' · ':'')+(duplicates?'Connection '+r.number+' · ':'')+(r.status==='pending'&&r.approvedOnce?'Returning player · ':'')+(r.status==='disconnected'?'Last disconnected: ':r.status==='connected'?'Connected since: ':'Status since: ')+at;
  li.append(name,badge,detail);
  const connection=[...s.approved].find(([,entry])=>entry.rosterNumber===r.number)?.[0];
  if(connection||r.approvedOnce&&!r.revoked){
   const actions=document.createElement('div');actions.className='multiplayer-roster-actions';
   const button=(label,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;actions.append(b)};
   if(connection){button('Resync',()=>sendSnapshot(connection,snapshot(r.name),true));button('Disconnect',()=>removeParticipant(r.number,false))}
   if(!r.revoked)button('Revoke access',()=>{if(!root.confirm||root.confirm('Revoke returning access for '+r.name+'?'))removeParticipant(r.number,true)});
   li.append(actions);
  }ui.roster.append(li);
 }
}
function rosterSet(entry,status){
 const row=s.roster.get(entry?.rosterNumber);if(!row||row.status===status)return;
 row.status=status;row.changedAt=Date.now();
 if(['loading','connected','scene-error'].includes(status)){row.approvedOnce=true;row.disconnectedAt=null}
 if(status==='connected'&&!entry.activityConnected){entry.activityConnected=true;logActivity('session',row.name,'Player connected · scene ready')}
 persistRecovery();rosterRender();
}
function rosterRequest(name,clientId,returning){
 const safeId=typeof clientId==='string'&&/^[a-zA-Z0-9-]{8,100}$/.test(clientId)?clientId:null;
 const matching=safeId?[...s.roster.values()].filter(r=>r.clientId===safeId&&r.name.toLowerCase()===name.toLowerCase()):[];
 const offline=matching.filter(r=>r.status==='disconnected');
 // Duplicated tabs or names never merge active rows or bypass GM approval.
 const reusable=returning?s.roster.get(returning.number):offline.length===1&&matching.every(r=>r.status==='disconnected')?offline[0]:null;
 if(reusable){reusable.status='pending';reusable.changedAt=Date.now();return reusable.number}
 const number=++s.rosterSequence;s.roster.set(number,{number,name,clientId:safeId,status:'pending',changedAt:Date.now(),approvedOnce:false});return number;
}
function rosterDepart(entry){
 const row=s.roster.get(entry?.rosterNumber);if(!row)return;
 if(row.approvedOnce&&row.status!=='disconnected'&&row.status!=='pending')logActivity('session',row.name,'Player disconnected');
 if(row.approvedOnce){const at=row.status==='pending'&&row.disconnectedAt?row.disconnectedAt:Date.now();row.status='disconnected';row.disconnectedAt=at;row.changedAt=at}else s.roster.delete(row.number);
 // Bound long-running session history without removing any live participant.
 const offline=[...s.roster.values()].filter(r=>r.status==='disconnected').sort((a,b)=>a.changedAt-b.changedAt||a.number-b.number);
 while(offline.length>100)s.roster.delete(offline.shift().number);
 persistRecovery();rosterRender();
}
function rosterTransferFailed(conn){
 const entry=s.approved.get(conn);if(entry?.awaitingSceneAck||entry?.syncV2)rosterSet(entry,'scene-error');
 return 'failed';
}
function rosterTransferSent(conn,transferId){
 const entry=s.approved.get(conn);if(!entry)return;entry.lastSentRevision=s.revision;
 if(!entry.awaitingSceneAck&&!entry.syncV2)return;
 entry.sentTransfers.set(transferId,Date.now());while(entry.sentTransfers.size>32)entry.sentTransfers.delete(entry.sentTransfers.keys().next().value);
 if(entry.awaitingSceneAck)rosterSet(entry,'loading');
}
function rosterConfirmScene(conn,transferId){
 const entry=s.approved.get(conn);if(!entry||(!entry.awaitingSceneAck&&!entry.syncV2)||typeof transferId!=='string'||!entry.sentTransfers.has(transferId))return;
 const row=s.roster.get(entry.rosterNumber);if(row){row.lastSyncAt=Date.now();row.latency=Math.max(0,Date.now()-entry.sentTransfers.get(transferId))}
 entry.awaitingSceneAck=false;entry.sentTransfers.delete(transferId);rosterSet(entry,'connected');rosterRender();
}
function packet(type,payload){return F.createMessage(type,payload,{hostGeneration:s.generation,revision:s.revision})}
function send(c,type,payload){if(!c?.open)return false;try{c.send(packet(type,payload));return true}catch(e){status(e.message,'error');return false}}
function invitation(){const u=new URL(location.href);u.searchParams.delete('session');u.searchParams.set('mode','player');u.searchParams.set('session',s.sessionId);return u.toString()}
function setMode(){if(ui.host)ui.host.hidden=playerMode;if(ui.join)ui.join.hidden=!playerMode;if(ui.end)ui.end.hidden=s.role!=='host';if(ui.hostButton)ui.hostButton.disabled=s.role==='host';if(ui.resume)ui.resume.hidden=playerMode||!!s.peer||!hostRecovery();if(ui.resyncAll)ui.resyncAll.disabled=!s.ready;if(ui.allowNew)ui.allowNew.disabled=!s.ready;if(ui.autoReturning)ui.autoReturning.disabled=!s.ready;if(ui.syncPanel)ui.syncPanel.hidden=!playerMode||s.joinPhase!=='connected';if(ui.cancel)ui.cancel.hidden=!['connecting','approval','loading'].includes(s.joinPhase)&&s.retryTimer===null;document.body.classList.toggle('player-join-gate',playerMode&&!!sessionId&&s.joinPhase!=='connected')}
function playerStatus(message,kind='info'){status(message,kind);if(ui.playerState){ui.playerState.textContent=message;ui.playerState.dataset.state=kind}}
function clearJoinTimer(){if(s.joinTimer!==null)clearTimeout(s.joinTimer);s.joinTimer=null}
function clearHostTimer(){if(s.hostTimer!==null)clearTimeout(s.hostTimer);s.hostTimer=null}
function armJoinTimer(peer,ms,message){clearJoinTimer();const phase=s.joinPhase;s.joinTimer=setTimeout(()=>{if(s.peer===peer&&s.joinPhase===phase)failPlayer(message,peer,'error',true)},ms)}
function peerErrorMessage(error){switch(error?.type){case 'peer-unavailable':return 'The Game Master session could not be found. Ask the GM to confirm the session is active and the invitation is current.';case 'host-offline':case 'session-ended':case 'relay':return error.message||'The room service rejected this connection.';case 'network':if(root.WoARelayPeer)return error.message||'The VTT room service could not be reached.';case 'server-error':case 'socket-error':case 'socket-closed':case 'disconnected':return 'The signaling service could not be reached. Check your internet connection and try again.';case 'webrtc':return 'A direct connection to the Game Master could not be established. Check your network and try again.';case 'browser-incompatible':return 'This browser does not support the required multiplayer connection.';default:return 'Multiplayer connection failed'+(error?.message?': '+error.message:'.')}}
function disposePeer(peer,conn,endSession=true){try{conn?.close()}catch(e){console.warn('Could not close multiplayer connection:',e)}try{if(peer&&!peer.destroyed)peer.destroy({endSession})}catch(e){console.warn('Could not destroy multiplayer peer:',e)}}
function failPlayer(message,expectedPeer=s.peer,kind='error',transient=false){
 if(s.peer!==expectedPeer)return;
 const peer=s.peer,conn=s.connection,wasConnected=s.joinPhase==='connected';
 clearJoinTimer();clearSync();clearRetry();
 // Invalidate before disposal: late events from a previous attempt must not affect a retry.
 s.peer=null;s.connection=null;s.role=null;s.attemptId=null;s.transfer=null;s.revision=0;s.joinPhase='retry';s.rosterAck=false;
 if(wasConnected)try{root.WoAVTTMultiplayerHooks?.connectionLost?.()}catch(e){console.warn('Could not reset the disconnected player movement preview:',e)}
 disposePeer(peer,conn);setMode();
 if(ui.joinButton){ui.joinButton.disabled=false;ui.joinButton.textContent='Retry Connection'}
 if(ui.name)ui.name.disabled=false;
 if(transient&&root.WoARelayPeer&&s.eligible&&s.retryCount<6){
  const delay=[1500,3000,6000,10000,15000,20000][s.retryCount++];
  s.retryTimer=setTimeout(()=>{s.retryTimer=null;join(true)},delay);
  if(ui.name)ui.name.disabled=true;
  playerStatus(message+' Reconnecting automatically ('+s.retryCount+'/6)…',kind);setMode();
 }else playerStatus(message+' Select Retry Connection to try again.',kind);
}
function checkMovement(request){
 try{const result=root.WoAVTTMultiplayerHooks?.validateMovementRequest?.(request);return result||{ok:false,message:'The tabletop is not ready to validate movement.'}}catch(error){return{ok:false,message:'The movement request could not be validated.'}}
}
function resolvePending(requestId,request,state,message,position){
 if(s.movementRequests.get(requestId)!==request)return false;
 s.movementRequests.delete(requestId);rememberRequest(request.connection,requestId);
 root.WoAVTTMultiplayerHooks?.clearPendingMovement?.(requestId);
 logMove(request,state,position,message);
 send(request.connection,'ACTION_RESULT',{requestId,ok:false,state,message,...(position?{position}:{})});
 movementQueueRender();return true;
}
function pruneInvalidMovementRequests(){
 for(const [requestId,request] of s.movementRequests){
  const valid=checkMovement(request);
  if(!valid.ok)resolvePending(requestId,request,'invalidated',valid.message||'The GM changed this object. Submit a new movement request.',valid.position);
 }
}
function movementQueueRender(){if(!ui.moveQueue)return;ui.moveQueue.replaceChildren();if(!s.movementRequests.size){ui.moveQueue.textContent='No pending movement requests.';return}s.movementRequests.forEach((request,requestId)=>{
 const row=document.createElement('div');row.className='multiplayer-request';
 const label=document.createElement('span');label.textContent=request.playerName+' · '+(request.objectType==='asset'?'Asset: ':'Token: ')+(request.objectName||request.objectId||request.tokenId)+' · X '+request.base.x+' → '+request.proposed.x+', Y '+request.base.y+' → '+request.proposed.y+', Z '+request.base.z+' → '+request.proposed.z+' ft';
 if(request.operation)label.textContent=request.playerName+' · '+request.operation+' · '+(request.objectName||request.objectId)+' · '+(request.mountName||'mount')+' · Seat '+(request.seat+1);
 const advisory=root.WoAVTTMultiplayerHooks?.movementAdvisory?.(request);if(advisory)label.textContent+=' · '+advisory;
 const free=document.createElement('input');free.type='checkbox';free.checked=false;
 const freeLabel=document.createElement('label');freeLabel.className='movement-free-label';const freeText=document.createElement('span');freeText.textContent='Approve without spending movement';freeLabel.append(free,freeText);if(request.operation)freeLabel.hidden=true;
 const yes=document.createElement('button');yes.type='button';yes.textContent='Approve';
 yes.onclick=()=>{
  if(s.movementRequests.get(requestId)!==request||!s.approved.has(request.connection))return;
  request.countMovement=!request.operation&&!free.checked;
  let result;try{const apply=()=>root.WoAVTTMultiplayerHooks?.applyApprovedMovement?.(request);result=root.WoAVTTActivity?.withApprovedMovement?root.WoAVTTActivity.withApprovedMovement(request,apply):apply()}catch(e){result={ok:false,message:'Movement could not be applied.'}}
  if(!result?.ok){const message=result?.message||'Movement could not be applied.';resolvePending(requestId,request,'invalidated',message,result?.position);status(message,'error');return}
  s.movementRequests.delete(requestId);rememberRequest(request.connection,requestId);logMove(request,'approved',result.position);movementQueueRender();s.revision++;
  let failed=false;for(const conn of s.approved.keys()){if(sendSnapshot(conn,snapshot(s.approved.get(conn)?.name||''),true)==='failed')failed=true}
  send(request.connection,'ACTION_RESULT',{requestId,ok:true,message:'Movement approved.',state:'approved',position:result.position,indicator:result.indicator});status('Movement approved for '+request.playerName+(failed?'; a scene update could not be delivered.':'.'),failed?'error':'good')
 };
 const no=document.createElement('button');no.type='button';no.textContent='Reject';no.onclick=()=>{
  if(s.movementRequests.get(requestId)!==request)return;
  const valid=checkMovement(request);resolvePending(requestId,request,'rejected','The GM rejected this movement request.',valid.position);status('Movement request rejected.');
 };
 row.append(label,yes,no);if(request.objectType==='token')row.append(freeLabel);ui.moveQueue.append(row)
})}
function queueRender(){if(!ui.queue)return;ui.queue.replaceChildren();if(!s.pending.size){ui.queue.textContent='No pending join requests.';return}s.pending.forEach((entry,conn)=>{const row=document.createElement('div');row.className='multiplayer-request';const label=document.createElement('span');label.textContent=entry.name+' is requesting to join';const yes=document.createElement('button');yes.type='button';yes.textContent='Approve';yes.onclick=()=>approve(conn);const no=document.createElement('button');no.type='button';no.textContent='Reject';no.onclick=()=>reject(conn);row.append(label,yes,no);ui.queue.append(row)})}
function snapshot(playerName=''){return root.WoAVTTMultiplayerHooks?.buildPlayerSnapshot?.(playerName)||null}
function prepareSnapshot(data){
 if(!data)return null;
 const meta=root.WoAVTTMultiplayerHooks?.getSceneMetadata?.()||{},cameraSync=meta.cameraSync===true,gmPing=meta.gmPing||null;
 // A saved timestamp, unsynced camera, and local 2D/3D mode are not scene changes.
 const serialized=JSON.stringify({...data,savedAt:undefined,camera:cameraSync?data.camera:undefined,view2d:undefined});
 return{serialized,key:serialized+JSON.stringify({cameraSync,gmPing}),cameraSync,gmPing};
}
function sendSnapshot(conn,data=snapshot(s.approved.get(conn)?.name||''),force=false,prepared=prepareSnapshot(data)){
 if(!prepared){send(conn,'ERROR',{message:'Player scene snapshot is not available.'});return rosterTransferFailed(conn)}
 const {serialized,key,cameraSync,gmPing}=prepared;
 if(!force&&s.lastPublishedSerialized.get(conn)===key)return 'unchanged';
 if(!force&&s.failedSnapshotKeys.get(conn)===key)return 'failed';
 const byteLength=bytes(serialized);
 if(byteLength>SCENE_MAX_BYTES){
  send(conn,'ERROR',{message:'This scene exceeds the multiplayer transfer limit (2.6 MB). Reduce image sizes or remove unused images.'});s.failedSnapshotKeys.set(conn,key);return rosterTransferFailed(conn);
 }
 const total=Math.ceil(serialized.length/SCENE_CHUNK_SIZE),transferId=id();
 if(!send(conn,'STATE_SNAPSHOT',{transferId,total,byteLength,cameraSync,gmPing}))return rosterTransferFailed(conn);
 for(let index=0;index<total;index++){
  if(!send(conn,'STATE_UPDATE',{transferId,index,total,data:serialized.slice(index*SCENE_CHUNK_SIZE,(index+1)*SCENE_CHUNK_SIZE)})){send(conn,'ERROR',{message:'Scene transfer was interrupted. Request a new connection if the tabletop does not update.'});return rosterTransferFailed(conn)}
 }
 s.lastPublishedSerialized.set(conn,key);s.failedSnapshotKeys.delete(conn);rosterTransferSent(conn,transferId);return 'sent';
}
function publishScene(message,sourceKey){
 if(s.role!=='host'||!s.approved.size||!message?.data)return;
 if(sourceKey!==undefined&&sourceKey===s.lastSourceKey)return;s.lastSourceKey=sourceKey;
 s.pendingSceneData=true;
 if(s.publishTimer)return;
 s.publishTimer=setTimeout(()=>{
  s.publishTimer=null;const pending=s.pendingSceneData;s.pendingSceneData=null;if(!pending||!s.approved.size)return;
  pruneInvalidMovementRequests();
  const changes=[];
  for(const [conn,entry] of s.approved){const data=snapshot(entry.name),prepared=prepareSnapshot(data);if(!prepared||(s.lastPublishedSerialized.get(conn)!==prepared.key&&s.failedSnapshotKeys.get(conn)!==prepared.key))changes.push({conn,data,prepared})}
  if(!changes.length)return;
  s.revision++;let failed=false, sent=0;
  for(const {conn,data,prepared} of changes){const result=sendSnapshot(conn,data,false,prepared);if(result==='failed')failed=true;else if(result==='sent')sent++}
  if(failed)status('A scene update could not be delivered. Check the connection or reduce image sizes.','error');
  else if(sent)status('Scene update sent · revision '+s.revision+'.','good');
 },180)
}
function cancelPendingMovements(message='Movement requests were cancelled.'){
 for(const [requestId,request] of s.movementRequests){resolvePending(requestId,request,'invalidated',message,checkMovement(request).position)}
}
function validatedMeasurement(value,scene){
 if(!value||!scene)return null;
 const endpoint=p=>{
  if(p&&typeof p.tokenId==='string'&&scene.tokens?.some(t=>t.id===p.tokenId))return{tokenId:p.tokenId};
  if(p&&typeof p.assetId==='string'&&scene.assets?.some(a=>a.id===p.assetId))return{assetId:p.assetId};
  return null;
 };
 const start=endpoint(value.start),end=endpoint(value.end);
 return start&&end?{start,end,complete:value.complete===true,mode:value.mode==='3d'?'3d':'2d'}:null;
}
function relayMeasurement(conn,value){
 if(!s.approved.has(conn))return;
 if(value!==null&&root.WoAVTTSceneManager?.isPreparing?.())return;
 const measurement=value===null?null:validatedMeasurement(value,snapshot(s.approved.get(conn).name));
 if(value!==null&&!measurement)return; // Reject malformed or hidden endpoints.
 if(measurement===null&&s.sharedMeasurement?.owner!==conn)return;
 s.sharedMeasurement=measurement?{owner:conn,measurement}:null;
 root.WoAVTTOverlayHooks?.receiveSharedMeasurement?.(measurement);
 for(const [other,entry] of s.approved){
  if(other===conn)continue;
  const visible=measurement?validatedMeasurement(measurement,snapshot(entry.name)):null;
  send(other,'MEASUREMENT_UPDATE',{measurement:visible});
 }
}
function approve(conn){
 const entry=s.pending.get(conn);if(!entry||!conn.open)return;
 logActivity('session',entry.name,entry.proof?'Returning player approved':'Join request approved');
 s.pending.delete(conn);s.approved.set(conn,entry);entry.awaitingSceneAck=entry.supportsRosterAck;entry.sentTransfers=new Map();entry.completedRequests=new Set(entry.proof?s.credentials.get(entry.proof)?.completed||[]:[]);
 let token=entry.proof;
 if(entry.rejoinV1){
  if(!token&&s.credentials.size<500)token=proof();
  if(token){s.credentials.set(token,{name:entry.name,number:entry.rosterNumber,revoked:false,manual:false,completed:[...entry.completedRequests]});entry.proof=token}
 }
 rosterSet(entry,entry.awaitingSceneAck?'loading':'connected');persistRecovery();
 send(conn,'JOIN_ACCEPTED',{displayName:entry.name,...(entry.supportsRosterAck?{rosterAck:true}:{}),...(entry.syncV2?{syncV2:true}:{}),...(token?{rejoinToken:token}:{})});
 s.revision++;const sent=sendSnapshot(conn,snapshot(entry.name),true);queueRender();status(entry.name+(sent==='sent'?' approved. Initial scene sent.':' approved, but the initial scene could not be sent.'),sent==='sent'?'good':'error');
}
function rememberRequest(conn,requestId){const seen=s.approved.get(conn)?.completedRequests;if(!seen)return;seen.add(requestId);if(seen.size>128)seen.delete(seen.values().next().value);const token=s.approved.get(conn)?.proof,record=token?s.credentials.get(token):null;if(record){record.completed=[...seen];persistRecovery()}}
function reject(conn){const entry=s.pending.get(conn);if(!entry)return;logActivity('session',entry.name,'Join request declined');send(conn,'JOIN_REJECTED',{reason:'The GM declined this request.'});s.pending.delete(conn);rosterDepart(entry);conn.close();queueRender();status('Join request rejected.')}
// Cancellation uses the existing ACTION_REQUEST envelope (no Worker changes).
// One queue entry per object and per player; only its owner can withdraw it.
function handleMovementAction(conn,p){
 const entry=s.approved.get(conn);if(!entry)return;
 if(typeof p.requestId!=='string'||!p.requestId.length||p.requestId.length>100){send(conn,'ACTION_RESULT',{requestId:'',ok:false,state:'rejected',message:'Invalid movement request.'});return}
 const requestId=p.requestId,existing=s.movementRequests.get(requestId);
 if(p.action==='CANCEL_MOVE'){
  // If approval/rejection already won, its result is already on the ordered
  // connection. Never undo it or cancel a different player's request.
  if(existing&&existing.connection===conn){const valid=checkMovement(existing);resolvePending(requestId,existing,'cancelled','Movement request cancelled.',valid.position);status(entry.name+' cancelled a movement request.')}
  return;
 }
 const reject=(message,position)=>{if(entry.syncV2)rememberRequest(conn,requestId);return send(conn,'ACTION_RESULT',{requestId,ok:false,state:'rejected',message,...(position?{position}:{})})};
 if(existing){if(existing.connection!==conn)reject('Invalid or duplicate movement request ID.');return}
 if(root.WoAVTTSceneManager?.isPreparing?.()){reject('The GM is preparing another scene. Movement is paused until the live scene resumes.');return}
 if(entry.syncV2&&(entry.completedRequests.has(requestId)||p.sceneEpoch!==(root.WoAVTTMultiplayerHooks?.getSceneEpoch?.()??0))){reject('Stale or already processed movement request. Resync and submit a new request.');return}
 const objectType=p.objectType||(p.action==='MOVE_TOKEN'?'token':''),objectId=p.objectId||p.tokenId;
 if((p.action!=='MOVE_OBJECT'&&p.action!=='MOVE_TOKEN')||!['token','asset'].includes(objectType)||typeof objectId!=='string'||!objectId||objectId.length>200||!p.base||!p.proposed||![p.base.x,p.base.y,p.base.z,p.proposed.x,p.proposed.y,p.proposed.z].every(Number.isFinite)){reject('Invalid movement request.');return}
 const request={requestId,objectType,objectId,tokenId:objectType==='token'?objectId:undefined,base:{x:p.base.x,y:p.base.y,z:p.base.z},proposed:{x:p.proposed.x,y:p.proposed.y,z:p.proposed.z},playerName:entry.name,connection:conn,createdAt:Date.now()};
 if(p.operation!==undefined){if(!['mount','dismount'].includes(p.operation)||objectType!=='token'||typeof p.mountId!=='string'||p.mountId.length>200||!Number.isInteger(p.seat)||p.seat<0||p.seat>11){reject('Invalid mount request.');return}Object.assign(request,{operation:p.operation,mountId:p.mountId,seat:p.seat})}
 const valid=checkMovement(request);if(!valid.ok){reject(valid.message||'The movement request was not permitted.',valid.position);return}
 // Remove stale reservations first, then reserve the object without changing its position.
 pruneInvalidMovementRequests();
 if([...s.movementRequests.values()].some(r=>r.objectType===objectType&&r.objectId===objectId)){reject('Another player already has a pending request for this object.',valid.position);return}
 if([...s.movementRequests.values()].some(r=>r.connection===conn)){reject('You already have a pending movement request. Resolve or cancel it first.',valid.position);return}
 if(valid.accessKey!==undefined)request.accessKey=valid.accessKey;
 if(valid.mountName)request.mountName=valid.mountName;
 if(valid.obj?.name)request.objectName=String(valid.obj.name).slice(0,120);
 s.movementRequests.set(requestId,request);rememberRequest(conn,requestId);if(!request.operation)root.WoAVTTMultiplayerHooks?.setPendingMovement?.(request);movementQueueRender();status(entry.name+' submitted a movement request.');
}
function acceptConnection(conn,peer=s.peer){conn.on('data',raw=>{if(s.peer!==peer||s.role!=='host')return;const v=F.validateMessage(raw);if(!v.ok){send(conn,'ERROR',{message:v.error});return}const m=v.message;if(m.hostGeneration!==s.generation)return;if(m.type==='JOIN_REQUEST'){if(s.approved.has(conn)||s.pending.has(conn))return;const name=String(m.payload.characterName||m.payload.displayName||'').trim().slice(0,40);if(!name||s.pending.size+s.approved.size>=25){send(conn,'JOIN_REJECTED',{reason:name?'Session is full.':'A display name is required.'});return}const token=proofValid(m.payload.rejoinToken)?m.payload.rejoinToken:null,known=token?s.credentials.get(token):null;
 if(known&&(known.revoked||known.name!==name||[...s.approved.values(),...s.pending.values()].some(entry=>entry.proof===token))){send(conn,'JOIN_REJECTED',{reason:'Returning access is invalid, revoked, or already connected.'});return}
 if(!known&&!s.allowNew){send(conn,'JOIN_REJECTED',{reason:'The GM is not accepting new players.'});return}
 const entry={name,attemptId:m.payload.attemptId||id(),supportsRosterAck:m.payload.rosterAck===true,syncV2:m.payload.syncV2===true,rejoinV1:m.payload.rejoinV1===true,proof:known?token:null,rosterNumber:rosterRequest(name,m.payload.rejoinV1===true&&!known?null:m.payload.rosterClientId,known)};
 s.pending.set(conn,entry);logActivity('session',entry.name,known?'Returning player requested access':'Player requested access');rosterRender();queueRender();if(known&&s.autoReturning&&!known.manual)approve(conn);else status(name+' is waiting for GM approval.');}else if(m.type==='ACTION_REQUEST'&&s.approved.has(conn)){handleMovementAction(conn,m.payload||{})}else if(m.type==='MEASUREMENT_UPDATE'&&s.approved.has(conn)){if(Object.prototype.hasOwnProperty.call(m.payload,'measurement'))relayMeasurement(conn,m.payload.measurement)}else if(m.type==='STATE_SNAPSHOT_REQUEST'&&s.approved.has(conn)){if(Object.prototype.hasOwnProperty.call(m.payload,'rosterAck'))rosterConfirmScene(conn,m.payload.rosterAck);else if(m.payload.syncCheck===true&&s.approved.get(conn)?.syncV2){
  const entry=s.approved.get(conn),data=snapshot(entry.name),prepared=prepareSnapshot(data);
  if(!prepared||s.lastPublishedSerialized.get(conn)!==prepared.key)sendSnapshot(conn,data,true,prepared);
  else send(conn,'STATE_SNAPSHOT',{syncStatus:true});
 }else sendSnapshot(conn,snapshot(s.approved.get(conn)?.name||''),true);}});conn.on('close',()=>{if(s.peer!==peer||s.role!=='host')return;const entry=s.approved.get(conn)||s.pending.get(conn);if(s.sharedMeasurement?.owner===conn)relayMeasurement(conn,null);for(const [requestId,request] of s.movementRequests)if(request.connection===conn)rememberRequest(conn,requestId);s.pending.delete(conn);s.approved.delete(conn);rosterDepart(entry);s.lastPublishedSerialized.delete(conn);s.failedSnapshotKeys.delete(conn);for(const [requestId,request] of s.movementRequests){if(request.connection===conn){root.WoAVTTMultiplayerHooks?.clearPendingMovement?.(requestId);s.movementRequests.delete(requestId)}}movementQueueRender();queueRender();if(entry)status(entry.name+' disconnected.');else status('A participant disconnected.')});conn.on('error',e=>{if(s.peer===peer&&s.role==='host')status('Player connection error: '+e.message,'error')})}
function startHost(resume=false){
 if(!transport()){status('Multiplayer transport failed to load. Refresh the page.','error');return}
 if(s.peer)return;
 const saved=resume?hostRecovery():null;
 if(resume&&!saved){status('No recoverable session found. Start a new session.','error');return}
 if(!resume&&hostRecovery()&&root.confirm&&!root.confirm('Start a new room instead of recovering the previous invitation?'))return;
 s.role='host';s.ready=false;s.revision=0;s.roster.clear();s.credentials.clear();s.rosterSequence=0;s.lastSourceKey=null;
 if(saved){s.credentials=new Map(saved.credentials||[]);s.rosterSequence=saved.sequence||0;for(const row of saved.rows||[]){row.revoked=[...s.credentials.values()].some(record=>record.number===row.number&&record.revoked);s.roster.set(row.number,row)}s.allowNew=saved.allowNew!==false;s.autoReturning=saved.autoReturning===true;}
 else{store(HOST_KEY,null);s.allowNew=true;s.autoReturning=false}
 if(ui.allowNew)ui.allowNew.checked=s.allowNew;if(ui.autoReturning)ui.autoReturning.checked=s.autoReturning;
 status(resume?'Recovering GM session…':'Starting GM session…');setMode();rosterRender();
 let peer;
 try{peer=new (transport())(saved?{resume:saved}:undefined);s.peer=peer}catch(e){close(peerErrorMessage(e),'error');return}
 s.hostTimer=setTimeout(()=>{if(s.peer===peer&&!s.sessionId)close('GM session could not start within 30 seconds. Check the room service and internet connection, then try again.','error',!!saved)},CONNECTION_TIMEOUT_MS);
 peer.on('open',peerId=>{if(s.peer!==peer)return;clearHostTimer();if(!s.sessionId)logActivity('session','Multiplayer',resume?'GM session resumed':'Multiplayer session started');s.sessionId=peerId;s.ready=true;persistRecovery();setMode();if(ui.invite)ui.invite.value=invitation();status('Session ready. Share the invitation link.'+(root.WoARelayPeer&&!hostRecovery()?' Browser session storage unavailable; refresh recovery is disabled.':''),'good')});
 peer.on('connection',conn=>{if(s.peer===peer)acceptConnection(conn,peer);else conn.close()});
 peer.on('reconnecting',()=>{if(s.peer===peer){s.ready=false;persistRecovery();setMode();status('GM relay connection interrupted. Reconnecting; players can retry the same invitation.','error')}});
 peer.on('disconnected',reason=>{if(s.peer===peer)close(reason==='replaced'?'Another GM tab resumed this room.':'GM relay connection lost. Resume the previous session to keep its invitation.','error',reason!=='replaced'&&reason!=='terminal')});
 peer.on('error',e=>{if(s.peer!==peer)return;const message=peerErrorMessage(e);if(!s.sessionId||peer.destroyed)close(message,'error',!!saved&&e?.type!=='relay');else status(message,'error')});
}
function join(auto=false){
 clearRetry();if(!auto)s.retryCount=0;
 const name=String(ui.name?.value||'').trim().slice(0,40);
 if(!name){playerStatus('Please enter your Character Name.','error');ui.name?.focus();return}
 if(!sessionId){playerStatus('Open the invitation link supplied by the GM.','error');return}
 if(s.peer)return;
 if(!transport()){failPlayer('Multiplayer transport failed to load. Refresh the invitation.');return}
 s.role='player';s.attemptId=id();s.joinPhase='connecting';s.rosterAck=false;s.syncV2=false;s.eligible=s.eligible||!!playerProof(name);
 if(ui.joinButton){ui.joinButton.disabled=true;ui.joinButton.textContent='Connecting…'}
 if(ui.name)ui.name.disabled=true;
 playerStatus('Connecting to the Game Master…');setMode();
 let peer;
 try{peer=new (transport())();s.peer=peer}catch(e){failPlayer(peerErrorMessage(e));return}
 armJoinTimer(peer,CONNECTION_TIMEOUT_MS,'Could not connect to the Game Master within 30 seconds. Check your internet connection and confirm that the GM session is still active.');
 peer.on('open',()=>{
  if(s.peer!==peer||s.joinPhase!=='connecting'||s.connection)return;
  let c;
  try{c=peer.connect(sessionId,{reliable:true});if(!c)throw new Error('No data connection was created.');s.connection=c}catch(e){failPlayer(peerErrorMessage(e),peer);return}
  const current=()=>s.peer===peer&&s.connection===c;
  c.on('open',()=>{
   if(!current()||s.joinPhase!=='connecting')return;
   if(!send(c,'JOIN_REQUEST',{characterName:name,displayName:name,attemptId:s.attemptId,rosterClientId:rosterClientId(),rosterAck:true,...(root.WoARelayPeer?{syncV2:true,rejoinV1:true,...(playerProof(name)?{rejoinToken:playerProof(name)}:{})}:{})})){failPlayer('Could not send the join request to the Game Master.',peer);return}
   clearJoinTimer();s.joinPhase='approval';
   if(ui.joinButton)ui.joinButton.textContent='Waiting for GM Approval…';
   playerStatus('Request submitted. Waiting for the Game Master to approve you.');
  });
  c.on('data',raw=>{
   if(!current())return;
   const v=F.validateMessage(raw);if(!v.ok){if(s.joinPhase!=='connected')failPlayer('Invalid response from the Game Master: '+v.error,peer);else status(v.error,'error');return}
   const m=v.message;if(m.hostGeneration!==s.generation)return;
   if(m.type==='JOIN_ACCEPTED'&&s.joinPhase==='approval'){
    s.joinPhase='loading';s.rosterAck=m.payload.rosterAck===true;s.syncV2=m.payload.syncV2===true;if(proofValid(m.payload.rejoinToken)){store(PLAYER_KEY,{name,token:m.payload.rejoinToken});s.eligible=true;}playerStatus('Approved by GM. Loading scene…','good');
    if(ui.joinButton)ui.joinButton.textContent='Loading Scene…';
    armJoinTimer(peer,INITIAL_SCENE_TIMEOUT_MS,'The initial tabletop scene did not arrive within 45 seconds. Ask the GM to check their connection.');
   }else if(m.type==='JOIN_REJECTED'&&s.joinPhase==='approval'){
    failPlayer(m.payload.reason||'The Game Master declined your request.',peer);
   }else if(m.type==='STATE_SNAPSHOT'&&s.joinPhase==='connected'&&m.payload.syncStatus===true){
    if(!s.transfer&&s.lastSyncAt){syncText('Connected · '+quality(s.syncProbeAt?Date.now()-s.syncProbeAt:0)+' · last scene '+timeText(s.lastSyncAt));}s.syncProbeAt=0;
   }else if(m.type==='STATE_SNAPSHOT'&&['loading','connected'].includes(s.joinPhase)&&m.payload.transferId){
    const total=m.payload.total;
    if(m.revision<s.revision)return;
    if(!Number.isInteger(total)||total<1||total>SCENE_MAX_CHUNKS||(m.payload.byteLength!==undefined&&(!Number.isInteger(m.payload.byteLength)||m.payload.byteLength<1||m.payload.byteLength>SCENE_MAX_BYTES))){if(s.syncV2){status('Invalid scene transfer.','error');resyncPlayer()}else if(s.joinPhase==='loading')failPlayer('The Game Master sent an invalid scene transfer.',peer);else status('Invalid scene transfer.','error');return}
    s.syncProbeAt=0;s.transfer={id:m.payload.transferId,total,parts:new Array(total),received:0,byteLength:m.payload.byteLength,revision:m.revision,cameraSync:m.payload.cameraSync===true,gmPing:m.payload.gmPing||null};status('Receiving GM scene…');syncText('Receiving scene…');if(s.syncV2){if(s.transferTimer!==null)clearTimeout(s.transferTimer);s.transferTimer=setTimeout(()=>resyncPlayer(),15000)}
   }else if(m.type==='STATE_UPDATE'&&s.transfer&&m.payload.transferId===s.transfer.id){
    const t=s.transfer;
    if(m.revision===t.revision&&Number.isInteger(m.payload.index)&&m.payload.index>=0&&m.payload.index<t.total&&typeof m.payload.data==='string'&&m.payload.data.length<=40000&&t.parts[m.payload.index]===undefined){
     t.parts[m.payload.index]=m.payload.data;t.received++;
     if(t.received===t.total){
      s.transfer=null;
      try{
       const serialized=t.parts.join('');const byteLength=bytes(serialized);if(byteLength>SCENE_MAX_BYTES||(t.byteLength!==undefined&&byteLength!==t.byteLength))throw new Error('Scene transfer size did not match the GM snapshot.');
       const data=JSON.parse(serialized);
       if(typeof root.WoAVTTMultiplayerHooks?.receiveRemoteScene!=='function'||root.WoAVTTMultiplayerHooks.receiveRemoteScene({type:'scene',data,cameraSync:t.cameraSync,gmPing:t.gmPing})===false)throw new Error('Scene validation failed.');
       s.revision=m.revision;s.sceneEpoch=Number(data.sceneRestoreEpoch)||0;s.eligible=true;s.retryCount=0;s.lastSyncAt=Date.now();s.syncProbeAt=0;s.resyncAttempts=0;if(s.transferTimer!==null)clearTimeout(s.transferTimer);s.transferTimer=null;
       const firstScene=s.joinPhase==='loading';clearJoinTimer();s.joinPhase='connected';setMode();playerStatus('Connected to GM session.','good');
       // Existing relay envelope supports an optional acknowledgement; older hosts
       // never negotiate it, so retries and snapshot requests remain compatible.
       if((firstScene&&s.rosterAck)||s.syncV2)send(c,'STATE_SNAPSHOT_REQUEST',{rosterAck:t.id});syncText('Connected · last scene '+timeText(s.lastSyncAt));if(firstScene)scheduleSync();
      }catch(e){if(s.syncV2){status('Could not load the received scene: '+e.message,'error');resyncPlayer()}else if(s.joinPhase!=='connected')failPlayer('Could not load the received scene: '+e.message,peer);else status('Could not load the received scene: '+e.message,'error')}
     }
    }
   }else if(m.type==='MEASUREMENT_UPDATE'&&s.joinPhase==='connected'){root.WoAVTTOverlayHooks?.receiveSharedMeasurement?.(m.payload.measurement||null);
   }else if(m.type==='ACTION_RESULT'&&s.joinPhase==='connected'){
    root.WoAVTTMultiplayerHooks?.movementResult?.(m.payload||{});
   }else if(m.type==='SESSION_CLOSED'){
    s.eligible=false;if(!m.payload.retainCredential)store(PLAYER_KEY,null);failPlayer(m.payload.reason||'The Game Master ended the session. Confirm the invitation is still valid before trying again.',peer);
   }else if(m.type==='ERROR'){
    const message=m.payload.message||'The Game Master reported a session error.';
    if(s.joinPhase!=='connected')failPlayer(message,peer);else{if(s.transferTimer!==null)clearTimeout(s.transferTimer);s.transferTimer=null;s.transfer=null;syncText('Scene sync issue · use Resync Scene');status(message,'error');}
   }
  });
  c.on('close',()=>{if(current())failPlayer('Disconnected from the Game Master. Confirm that the session is still active.',peer,'error',true)});
  c.on('error',e=>{if(current())failPlayer(peerErrorMessage(e),peer,'error',['network','host-offline','disconnected'].includes(e?.type))});
 });
 peer.on('disconnected',()=>{if(s.peer===peer)failPlayer('The signaling connection was lost. Check your internet connection.',peer,'error',true)});
 peer.on('error',e=>{if(s.peer===peer)failPlayer(peerErrorMessage(e),peer,'error',['network','host-offline','disconnected'].includes(e?.type))});
}
function close(message='Multiplayer session closed.',kind='info',preserve=false){
 if(playerMode){failPlayer(message,s.peer,'info');return}
 if(s.role==='host'&&s.sessionId)logActivity('session','Multiplayer',preserve?'GM connection interrupted · session recoverable':'Multiplayer session ended');
 clearHostTimer();clearJoinTimer();
 if(preserve)persistRecovery();else store(HOST_KEY,null);s.ready=false;
 const peer=s.peer;
 s.peer=null;s.connection=null;s.role=null;s.sessionId=null;
 if(s.publishTimer)clearTimeout(s.publishTimer);s.publishTimer=null;s.pendingSceneData=null;s.lastPublishedSerialized.clear();s.failedSnapshotKeys.clear();
 // Map keys are the actual connections, not the participant records.
 for(const conn of new Set([...s.pending.keys(),...s.approved.keys()])){if(!preserve)send(conn,'SESSION_CLOSED',{});try{conn.close()}catch(e){console.warn('Could not close participant connection:',e)}}
 s.pending.clear();s.approved.clear();s.roster.clear();s.rosterSequence=0;s.sharedMeasurement=null;root.WoAVTTOverlayHooks?.receiveSharedMeasurement?.(null);
 s.movementRequests.forEach((request,requestId)=>root.WoAVTTMultiplayerHooks?.clearPendingMovement?.(requestId));s.movementRequests.clear();movementQueueRender();
 s.credentials.clear();s.lastSourceKey=null;disposePeer(peer,null,!preserve);if(ui.invite)ui.invite.value='';setMode();queueRender();rosterRender();status(message,kind);
}
ui.hostButton?.addEventListener('click',()=>startHost());ui.resume?.addEventListener('click',()=>startHost(true));ui.joinButton?.addEventListener('click',()=>join());ui.allowNew?.addEventListener('change',()=>{s.allowNew=ui.allowNew.checked;persistRecovery();if(!s.allowNew)for(const [conn,entry] of [...s.pending])if(!entry.proof)reject(conn)});ui.autoReturning?.addEventListener('change',()=>{s.autoReturning=ui.autoReturning.checked;persistRecovery()});ui.resyncAll?.addEventListener('click',()=>{for(const conn of s.approved.keys())sendSnapshot(conn,snapshot(s.approved.get(conn).name),true);status('Fresh scene requested for all approved players.')});ui.resync?.addEventListener('click',()=>resyncPlayer(true));ui.cancel?.addEventListener('click',()=>{if(['connecting','approval','loading'].includes(s.joinPhase)||s.retryTimer!==null)failPlayer('Connection attempt cancelled.',s.peer,'info')});ui.end?.addEventListener('click',()=>close());ui.copy?.addEventListener('click',()=>{if(ui.invite?.value)navigator.clipboard?.writeText(ui.invite.value).then(()=>status('Invitation link copied.','good')).catch(()=>status('Copy failed. Select and copy the link.','error'))});
if(playerMode&&sessionId){const saved=stored(PLAYER_KEY);if(saved&&proofValid(saved.token)&&ui.name){ui.name.value=saved.name;s.eligible=true;}}
setMode();rosterRender();
root.WoAVTTMultiplayer=Object.freeze({getState:()=>({role:s.role,sessionId:s.sessionId,connectedPlayers:s.approved.size,pendingPlayers:s.pending.size,pendingMovementRequests:s.movementRequests.size,revision:s.revision,players:rosterView()}),publishScene,publishMeasurement:measurement=>s.role==='player'&&s.joinPhase==='connected'&&s.connection?.open?send(s.connection,'MEASUREMENT_UPDATE',{measurement}):false,cancelPendingMovements:message=>{if(s.role==='host')cancelPendingMovements(message)},invalidateSceneRequests:message=>{if(s.role==='host'){cancelPendingMovements(message);s.sharedMeasurement=null;root.WoAVTTOverlayHooks?.receiveSharedMeasurement?.(null);for(const conn of s.approved.keys())send(conn,'MEASUREMENT_UPDATE',{measurement:null})}},cancelPendingMovementsForObject:(type,id,message)=>{if(s.role==='host')for(const [requestId,request] of [...s.movementRequests])if(request.objectType===type&&(request.objectId||request.tokenId)===id)resolvePending(requestId,request,'invalidated',message,checkMovement(request).position)},requestMovement:payload=>s.role==='player'&&s.joinPhase==='connected'&&s.connection?.open?send(s.connection,'ACTION_REQUEST',{...payload,action:'MOVE_OBJECT',...(s.syncV2?{sceneEpoch:s.sceneEpoch}:{})}):false,cancelMovementRequest:requestId=>s.role==='player'&&s.joinPhase==='connected'&&s.connection?.open?send(s.connection,'ACTION_REQUEST',{action:'CANCEL_MOVE',requestId}):false,close:()=>close()});
})(window);
