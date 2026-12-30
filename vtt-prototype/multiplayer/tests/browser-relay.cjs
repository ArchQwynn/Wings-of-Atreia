const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
  try {
    const url='http://127.0.0.1:8000/vtt-prototype/';
    const pages=[];
    for(let i=0;i<3;i++){
      const context=await browser.newContext();
      const page=await context.newPage();
      page.on('pageerror',e=>console.log('PAGE ERROR',i,e.message));
      pages.push(page);
    }
    const [gm,a,b]=pages;
    await gm.goto(url);
    await gm.waitForFunction(()=>window.WoAVTTMultiplayerHooks && window.WoARelayPeer);
    // GM-only collapse/restore must resize the actual canvas without changing the camera.
    const toggle=gm.locator('#gm-panel-toggle'),panel=gm.locator('#gm-controls-panel');
    const stage=()=>gm.locator('.stage-card').boundingBox();
    const camera=()=>gm.evaluate(()=>({...state.camera}));
    const originalCamera=await camera(),expanded=await stage();
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    await toggle.click();
    assert.equal(await panel.isHidden(),true);
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    assert.ok((await stage()).width>expanded.width+250,'Collapsed panel should reclaim the sidebar width');
    assert.equal(await gm.evaluate(()=>canvas.width===Math.round(canvas.getBoundingClientRect().width*Math.min(devicePixelRatio||1,2))),true);
    assert.deepEqual(await camera(),originalCamera);
    await toggle.click();
    assert.equal(await panel.isVisible(),true);
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    assert.equal((await stage()).width,expanded.width);
    await gm.locator('#session-role').evaluate(el=>{el.value='player';el.dispatchEvent(new Event('change',{bubbles:true}))});
    assert.equal(await toggle.isHidden(),true);
    await gm.locator('#session-role').evaluate(el=>{el.value='gm';el.dispatchEvent(new Event('change',{bubbles:true}))});
    assert.equal(await toggle.isVisible(),true);
    await gm.setViewportSize({width:390,height:844});
    const portraitExpanded=await stage();
    await toggle.click();
    assert.equal(await panel.isHidden(),true);
    assert.ok((await stage()).height>portraitExpanded.height,'Collapsed portrait panel should reclaim vertical space');
    await toggle.click();
    assert.equal(await panel.isVisible(),true);
    await gm.setViewportSize({width:1280,height:720});
    await gm.locator('#multiplayer-start-host').evaluate(el=>el.click());
    await gm.waitForFunction(()=>document.getElementById('multiplayer-invite').value.includes('session='),null,{timeout:90000});
    const invite=await gm.locator('#multiplayer-invite').inputValue();
    for(const [page,name] of [[a,'Player A'],[b,'Player B']]){
      await page.goto(invite);
      await page.waitForFunction(()=>window.WoAVTTMultiplayerHooks && window.WoARelayPeer);
      await page.locator('#multiplayer-display-name').fill(name);
      await page.locator('#multiplayer-request-join').evaluate(el=>el.click());
      await gm.waitForFunction(()=>window.WoAVTTMultiplayer.getState().pendingPlayers===1,null,{timeout:90000});
      await gm.locator('#multiplayer-join-queue button').first().evaluate(el=>el.click());
      await page.waitForFunction(()=>!document.body.classList.contains('player-join-gate'),null,{timeout:90000});
      assert.equal(await page.locator('#gm-panel-toggle').isHidden(),true);
      assert.equal(await page.locator('#gm-controls-panel').isHidden(),true);
    }
    const read=page=>page.evaluate(()=>{const t=window.WoAVTTMultiplayerHooks.buildPlayerSnapshot().tokens.find(t=>t.id==='ranger');return {x:t.x,y:t.y,z:t.z}});
    await toggle.click();
    assert.equal(await panel.isHidden(),true);
    const base=await read(gm);
    assert.deepEqual(await read(a),base);
    assert.deepEqual(await read(b),base);
    const proposed={x:base.x+2,y:base.y+1,z:base.z===120?115:base.z+5};
    await a.evaluate(({base,proposed})=>{showMovementProposal({requestId:'browser-approve',objectType:'token',objectId:'ranger',tokenId:'ranger',base,proposed});const t=objectFromKey('token:ranger');Object.assign(t,proposed);document.querySelector('.player-movement-request button').click()},{base,proposed});
    await gm.waitForFunction(()=>window.WoAVTTMultiplayer.getState().pendingMovementRequests===1);
    assert.deepEqual(await read(gm),base);
    assert.deepEqual(await read(b),base);
    await toggle.click();
    assert.equal(await panel.isVisible(),true);
    await gm.locator('#multiplayer-movement-queue button').first().evaluate(el=>el.click());
    for(const page of pages)await page.waitForFunction(p=>{const t=window.WoAVTTMultiplayerHooks.buildPlayerSnapshot().tokens.find(t=>t.id==='ranger');return t.x===p.x&&t.y===p.y&&t.z===p.z},proposed,{timeout:60000});
    await a.waitForFunction(()=>pendingMoveProposal===null);
    const rejected={...proposed,x:proposed.x+2};
    await a.evaluate(({proposed,rejected})=>{showMovementProposal({requestId:'browser-reject',objectType:'token',objectId:'ranger',tokenId:'ranger',base:proposed,proposed:rejected});Object.assign(objectFromKey('token:ranger'),rejected);document.querySelector('.player-movement-request button').click()},{proposed,rejected});
    await gm.waitForFunction(()=>window.WoAVTTMultiplayer.getState().pendingMovementRequests===1);
    await gm.locator('#multiplayer-movement-queue button').nth(1).evaluate(el=>el.click());
    await a.waitForFunction(()=>pendingMoveProposal===null);
    for(const page of pages)assert.deepEqual(await read(page),proposed);
    assert.equal(await a.evaluate(()=>playerScreenChannel===null),true);
    assert.equal(await b.evaluate(()=>playerScreenChannel===null),true);
    const yaw=await gm.evaluate(()=>{document.getElementById('player-camera-sync').checked=true;state.camera.yaw+=.25;const now=Date.now();state.gmPing={x:2,y:3,startedAt:now,expiresAt:now+15000};broadcastPlayerScene();return state.camera.yaw});
    for(const page of [a,b])await page.waitForFunction(y=>Math.abs(state.camera.yaw-y)<.001&&state.gmPing?.x===2&&state.gmPing?.y===3,yaw,{timeout:10000});
    
    // Disconnect one player while the other stays live; reuse the same invitation,
    // reapprove, and verify the current authoritative scene is loaded.
    await a.evaluate(()=>window.WoAVTTMultiplayer.close());
    await gm.waitForFunction(()=>window.WoAVTTMultiplayer.getState().connectedPlayers===1);
    await a.locator('#multiplayer-request-join').evaluate(el=>el.click());
    await gm.waitForFunction(()=>window.WoAVTTMultiplayer.getState().pendingPlayers===1);
    await gm.locator('#multiplayer-join-queue button').first().evaluate(el=>el.click());
    await a.waitForFunction(()=>!document.body.classList.contains('player-join-gate'));
    assert.deepEqual(await read(a),proposed);assert.deepEqual(await read(b),proposed);
    await gm.locator('#multiplayer-end-session').evaluate(el=>el.click());
    for(const page of [a,b])await page.waitForFunction(()=>document.body.classList.contains('player-join-gate'));
    console.log('Three-browser relay: GM panel collapse/restore, player isolation, join, movement and altitude approval/rejection, camera/ping, local-channel isolation, retry/reapproval and session end passed');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
