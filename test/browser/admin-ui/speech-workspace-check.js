'use strict';
const fs=require('fs'),path=require('path');

module.exports=async function({c,open,metrics,capture,verify}) {
 const settle=expression=>c.evaluate('(async()=>{for(let i=0;i<150;i++){if('+expression+')return;await new Promise(resolve=>setTimeout(resolve,20));}throw new Error("Speech workspace did not settle");})()');
 await open(1920,1080);
 await c.call('Emulation.setFocusEmulationEnabled',{enabled:true});
 await c.evaluate(String.raw`(()=>{
  window.__speechPlaybackGate=true;const input=document.querySelector('#custom_announcement');input.value='Ansage beim Wechsel zum Sprachsystem';input.dispatchEvent(new Event('input'));document.querySelector('#local_announce_btn').dataset.speechState='ready';document.querySelector('#local_announce_btn').click();
  window.__systemDocument=document;window.__systemService=btsSpeechService;window.__systemCancels=0;window.__systemUnloads=0;btsSpeechService.cancel=()=>__systemCancels++;window.addEventListener('beforeunload',()=>__systemUnloads++);
 })()`);
 await settle('typeof __releaseSpeechPlayback==="function"');
 await c.evaluate(String.raw`document.querySelector('.leitstand-nav a[href$="/speech-planning/"]').click()`);
 await verify('Opening the speech system from tournament control retains the actual running announcement once',String.raw`document.querySelector('.page-speech')&&document===__systemDocument&&btsSpeechService===__systemService&&announcementPlaybackActive&&__localAnnouncements.length===1&&__systemCancels===0&&__systemUnloads===0`);
 await settle('document.querySelector(".speech-system-plan")?.contentDocument?.querySelector("#view-games")');
 await c.evaluate(String.raw`window.__systemFrame=document.querySelector('.speech-system-plan');window.__systemPlan=__systemFrame.contentDocument;window.__systemControls=[...document.querySelectorAll('.page-speech input,.page-speech select')];`);
 await verify('The original preparation overview, state diagram, game readiness and concrete queue remain available',String.raw`__systemPlan.querySelector('#view-overview')&&__systemPlan.querySelector('#view-diagram')&&__systemPlan.querySelector('#view-games')&&__systemPlan.querySelector('#queue')&&__systemPlan.querySelector('.masthead').getBoundingClientRect().height===0&&__systemFrame.getBoundingClientRect().height>0`);
 await verify('Preparation cards share the outer workspace card surface, title typography and body spacing', String.raw`(()=>{
  const outer=document.querySelector('#speech-panel-playback [data-bts-ui=card]');
  const inside=__systemPlan.querySelector('.speech_plan_live');
  const css=(node)=>node.ownerDocument.defaultView.getComputedStyle(node);
  return ['backgroundColor','borderRadius','borderTopWidth','borderTopColor'].every(key=>css(outer)[key]===css(inside)[key]) &&
   css(outer.querySelector('.bts-ui-card-title')).font===css(inside.querySelector('#now-name')).font &&
   css(outer.querySelector('.bts-ui-card-body')).padding===css(inside.querySelector('.now')).padding &&
   ['#phase-summary','.plan-subtitle','.detail-description'].every(selector=>parseFloat(css(__systemPlan.querySelector(selector)).fontSize)<=parseFloat(css(inside.querySelector('#now-name')).fontSize)) &&
   [...__systemPlan.querySelectorAll('.workspace .panel,.workspace .plan')].every(node=>node.dataset.btsUi==='card');
 })()`);
 await c.evaluate(String.raw`(()=>{
  const diagram=__systemFrame.contentWindow.btsSpeechPlanningDiagram;
  window.__originalPlanUpdate=diagram.update;
  diagram.update=snapshot=>__originalPlanUpdate({...snapshot,state:'disabled',mode:window.__disabledMode});
 })()`);
 for(const [mode,expected] of [['browser','Aufrufe verwenden die Browserstimme.'],['auto','Für Aufrufe ist ein Browser-Fallback eingestellt.'],['server','Für Aufrufe ist ausschließlich Server-Audio eingestellt.']]) {
  await c.evaluate('window.__disabledMode='+JSON.stringify(mode));
  await settle('__systemPlan.querySelector("#now-subtitle").textContent==='+JSON.stringify(expected));
  await verify('A disabled plan shows one generation notice and omits current-job actions in '+mode,String.raw`
   __systemPlan.body.innerText.split('Lokale Generierung ausgeschaltet').length===2 &&
   !__systemPlan.querySelector('#jump-current').getClientRects().length &&
   !__systemPlan.querySelector('#now-why').getClientRects().length &&
   __systemPlan.querySelector('.workspace').getBoundingClientRect().top-__systemPlan.querySelector('.speech_plan_live').getBoundingClientRect().bottom>=19`);
 }
 await c.evaluate('__systemFrame.contentWindow.btsSpeechPlanningDiagram.update=__originalPlanUpdate');
 await settle('__systemPlan.querySelector("#now-name").textContent==="Alles bereit"');
 await verify('Job information returns when local generation resumes',String.raw`
  ['#conditions','#now-why'].every(selector=>__systemPlan.querySelector(selector).getClientRects().length)&&__systemPlan.querySelector('.speech_plan_follow_status').hidden`);
 await verify('The empty queue has one heading and one live status message',String.raw`
  __systemPlan.querySelector('#speech-plan-queue-heading').textContent==='Warteschlange'&&
  __systemPlan.querySelector('.speech_plan_queue_summary').textContent==='Keine offenen Aufträge.'&&
  !__systemPlan.querySelector('#queue .bts-ui-card-heading [data-bts-ui=badge]')`);
 await c.evaluate(String.raw`document.querySelector('#speech-tab-games').click()`);
 await verify('The existing game view still opens inside the shared workspace',String.raw`!__systemPlan.querySelector('#games-panel').hidden&&__systemPlan.querySelector('.games-search')?.dataset.btsUi==='text'&&document.querySelector('.speech-system-plan')===__systemFrame`);
 await c.evaluate(String.raw`document.querySelector('#speech-tab-diagram').click()`);
 await verify('The state diagram retains export, print and selection tools',String.raw`!__systemPlan.querySelector('#diagram-panel').hidden&&__systemPlan.querySelector('#download')&&__systemPlan.querySelector('#print')&&__systemPlan.querySelector('#diagram-current')`);
 await c.evaluate(String.raw`__systemPlan.querySelector('#diagram-details').click()`);
 await verify('A single tab bar controls the plan and an internal jump restores the preparation URL and selected tab',String.raw`__systemPlan.querySelector('.view-switch').getClientRects().length===0&&document.querySelector('#speech-tab-preparation').getAttribute('aria-selected')==='true'&&location.pathname.endsWith('/speech-planning/')&&!__systemPlan.querySelector('#detail-column').hidden`);
 for(const width of [1920,390,320]) {
  await metrics(width,1000);
  await verify('Shared speech workspace and embedded plan fit at '+width,String.raw`(()=>{const box=document.querySelector('.page-speech').getBoundingClientRect();return box.width<=1440.5&&box.left>=0&&box.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+1&&__systemPlan.documentElement.scrollWidth<=__systemFrame.clientWidth+1;})()`);
  await c.evaluate('window.scrollTo(0,0)');
  await verify('Shared status, speech tabs and the selected panel appear in order with workspace spacing at '+width,String.raw`(()=>{
   const tabs=document.querySelector('.speech-system-tabs'), bounds=tabs.getBoundingClientRect();
   const buttons=[...tabs.querySelectorAll('[role=tab]')].map(button=>button.getBoundingClientRect());
   const info=document.querySelector('.speech-system-settings').getBoundingClientRect();
   const panel=document.querySelector('.speech-system-panel:not([hidden])').getBoundingClientRect();
   return tabs.dataset.variant==='workspace' && buttons.every(button=>button.height===34) &&
    Math.abs(info.top-document.querySelector('.toprow').getBoundingClientRect().bottom-20)<1 &&
    Math.abs(buttons[0].top-info.bottom-20)<1 && Math.abs(panel.top-bounds.bottom-20)<1 && Math.abs(info.width-bounds.width)<1;
  })()`);
  await verify('Speech settings summary fits the card and uses a single desktop row at '+width,String.raw`(()=>{
   const card=document.querySelector('.speech-system-settings');
   const parts=['.speech-system-mode','.speech-system-infrastructure','a'].map(selector=>card.querySelector(selector).getBoundingClientRect());
   const bounds=card.getBoundingClientRect();
   return parts.every(box=>box.left>=bounds.left&&box.right<=bounds.right&&box.bottom<=bounds.bottom)&&
    (innerWidth<700||Math.max(...parts.map(box=>box.top))<Math.min(...parts.map(box=>box.bottom)));
  })()`);
  if(width===1920)await capture('sprachsystem-vorbereitung');
  if(width===390)await capture('sprachsystem-vorbereitung-mobil');
 }
 for(const area of ['diagram','games','playback','pronunciation']) {
  await c.evaluate('document.getElementById('+JSON.stringify('speech-tab-'+area)+').click()');
  await verify('The '+area+' view fits the narrow mobile workspace', String.raw`
   document.documentElement.scrollWidth<=innerWidth+1&&(__systemFrame.offsetWidth===0||__systemPlan.documentElement.scrollWidth<=__systemFrame.clientWidth+1)`);
 }
 await metrics(1920,1080);
 await c.evaluate(String.raw`document.querySelector('#speech-tab-games').click();document.querySelector('#speech-tab-games').focus();document.querySelector('.speech-system-tabs').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));`);
 await verify('Tab keyboard navigation selects playback and moves focus without rebuilding controls or stopping audio',String.raw`document.querySelector('.page-speech').dataset.speechSection==='playback'&&document.activeElement.id==='speech-tab-playback'&&__systemControls.every(node=>node.isConnected)&&announcementPlaybackActive&&__localAnnouncements.length===1&&__systemCancels===0`);
 await verify('Playback uses library notices, status indicators and separate cards for local playback and recordings',String.raw`(()=>{
  const playback=document.querySelector('#speech-panel-playback');
  return playback.querySelectorAll(':scope > [data-bts-ui=card]').length===2 &&
   playback.querySelectorAll('[data-bts-ui=notice].local_speech_status,[data-bts-ui=notice].local_speech_playback_status').length===2 &&
   playback.querySelectorAll('.local_speech_legend [data-bts-ui=badge]').length===4;
 })()`);
 await capture('sprachsystem-wiedergabe');
 await c.evaluate(String.raw`document.querySelector('#speech-tab-pronunciation').click();history.back()`);
 await settle('document.querySelector(".page-speech")?.dataset.speechSection==="playback"');
 await verify('Browser Back restores the previous speech tab with its existing controls and plan',String.raw`location.pathname.endsWith('/speech-planning/playback')&&__systemControls.every(node=>node.isConnected)&&document.querySelector('.speech-system-plan')===__systemFrame`);
 await c.evaluate('history.forward()');await settle('document.querySelector(".page-speech")?.dataset.speechSection==="pronunciation"');
 await verify('Pronunciation fields and submit action use the same height and explicit library labels',String.raw`(()=>{
  const form=document.querySelector('.settings-normalization-form');
  return [...form.elements].every(el=>el.offsetHeight===34 && el.dataset.btsUi) &&
   [...form.querySelectorAll('input,select')].every(el=>el.labels[0].matches('[data-bts-ui=field][data-variant=stacked]'));
 })()`);
 await verify('Browser Forward restores pronunciation without disturbing playback',String.raw`location.pathname.endsWith('/speech-planning/pronunciation')&&announcementPlaybackActive&&__systemCancels===0`);
 await c.evaluate(String.raw`document.querySelector('.speech-system-settings a').click()`);
 await verify('The settings link returns directly to the six configuration fields while the announcement continues',String.raw`document.querySelector('.page-settings').dataset.settingsSection==='speech'&&document.querySelector('[name=no_match_cascade_announcements_enabled]')&&!document.querySelector('.page-speech')&&announcementPlaybackActive&&__localAnnouncements.length===1&&__systemUnloads===0`);
 await c.evaluate(String.raw`document.querySelector('.leitstand-nav a[href$="/certificates"]').click();document.querySelector('.leitstand-nav a[href$="/speech-planning/"]').click()`);
 await verify('Certificate navigation also opens the speech system in the same document with uninterrupted audio',String.raw`document===__systemDocument&&document.querySelector('.page-speech')&&announcementPlaybackActive&&__systemCancels===0&&__systemUnloads===0&&__localAnnouncements.length===1`);
 await c.evaluate(String.raw`document.querySelector('.leitstand-nav a[href$="/edit"]').click();window.__speechPlaybackGate=false;__releaseSpeechPlayback()`);
 for(const area of ['','diagram','games','playback','pronunciation']) {
  await c.evaluate('crouting.navigate_to('+JSON.stringify('t/preview/speech-planning/'+area)+')');
  const start=c.events.length;await c.call('Page.reload');
  for(let i=0;!c.events.slice(start).some(event=>event.method==='Page.loadEventFired');i++) {
   if(i===200)throw new Error('Speech workspace reload did not finish');await new Promise(resolve=>setTimeout(resolve,20));
  }
  await c.evaluate(fs.readFileSync(path.join(__dirname,'fixture.js'),'utf8'));
  await settle('!!document.querySelector(".page-speech")');
  if (area === 'diagram' || area === 'games') {
   const panel = JSON.stringify('#' + area + '-panel');
   await settle('document.querySelector(".speech-system-plan")?.contentDocument?.querySelector('+panel+')?.hidden===false');
  }
  await verify('Reloading the speech-system URL directly opens '+(area||'preparation'),`document.querySelector('.page-speech').dataset.speechSection===${JSON.stringify(area||'preparation')}&&document.querySelector('.board-page-title').textContent==='BTS – Sprachsystem'&&document.querySelectorAll('.page-speech').length===1`);
 }
 await c.evaluate(String.raw`window.__systemQueueRequests=0;const queue=btsSpeechService.queue;btsSpeechService.queue=async()=>{__systemQueueRequests++;return queue();};document.querySelector('.leitstand-nav a[href$="/edit"]').click()`);
 await c.evaluate('(async()=>{await new Promise(resolve=>setTimeout(resolve,3200));})()');
 await verify('Leaving the speech system releases its queue polling, frame and workspace',String.raw`!document.querySelector('.page-speech,.speech-system-plan')&&__systemQueueRequests===0&&document.querySelector('.page-settings')`);
};
