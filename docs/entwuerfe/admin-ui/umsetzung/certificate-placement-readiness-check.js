'use strict';
/* eslint no-undef: off -- Evaluated expressions run inside the isolated browser page. */
/* eslint quotes: ["error", "single", {"allowTemplateLiterals": true}] */
module.exports = async function({c, check, click, open, metrics, capture}) {
 await open(1366, 900);
 await c.evaluate(`(() => {
  const names=['Sieger','Zweiter','Dritter','Vierter'];
  const team=place=>({players:[{name:names[place-1]||'Spieler '+place,btp_id:2000+place}]});
  const match=(from,to)=>({_id:'certificate-place-'+from+'-'+to,tournament_key:'preview',team1_won:true,network_score:[[21,10],[21,12]],
   setup:{is_match:true,event_name:'HE',is_doubles:false,match_num:from,match_name:from===1?'Finale':from+'/'+to,
    teams:[team(from),team(to)],stage_id:1,stage_display_order:1,stage_name:'Hauptfeld',scheduled_date:'2026-11-28',scheduled_time_str:'21:00'}});
  curt.matches=[];for(let place=1;place<18;place+=2)curt.matches.push(match(place,place+1));
  const pending=match(13,16);pending.setup.match_num=68;pending.setup.state='finished';delete pending.team1_won;pending.network_score=[];curt.matches.push(pending);
  curt.certificate_export_max_place=4;curt.certificate_exports={};curt.certificate_design=btsCertificateDesign.defaults();
  curt.certificate_discipline_replacements=[{discipline:'HE',replace:'Herreneinzel'}];
  window.__placementCommands=[];window.__placementSaveFailure=false;window.__originalPlacementMatches=JSON.stringify(curt.matches);
  const original=send;window.send=(message,callback)=>{
   if(message.type==='tournament_edit_props'){__placementCommands.push(structuredClone(message));return setTimeout(()=>callback(__placementSaveFailure?{message:'Speichern fehlgeschlagen'}:null,{}),0);}
   return original(message,callback);
  };
  window.__certificatePrintedBytes=null;
  btsCertificateDocument.printPdf=async bytes=>{window.__certificatePrintedBytes=bytes.slice();};
 })()`);
 await click('.leitstand-nav a[href$="/certificates"]');
 await c.evaluate(`for(const name of ['certificate_ready_filter','certificate_export_filter']){const field=document.querySelector('[name="'+name+'"]');field.value='all';field.dispatchEvent(new Event('change',{bubbles:true}));}`);
 await check('A completed top four stays ready while the 13/16 playoff has no result', `(()=>{
  const row=document.querySelector('[data-event-key="HE"]');
  return row?.querySelector('.certificate-status-ready')?.textContent.includes('1–4 bereit')&&row.querySelector('input').checked;
 })()`);
 await check('PDF, DOCX and printing are enabled for the established top four', `['.certificate-export-pdf','.certificate-export-docx','.certificate-export-print'].every(selector=>!document.querySelector(selector).disabled)`);
 await click('[data-event-key="HE"] .certificate-event-name');
 await check('The expanded discipline shows the four certificate recipients and no relevant pending game', `(()=>{
  const detail=document.querySelector('[data-event-key="HE"]').nextElementSibling;
  return detail.querySelectorAll('.certificate-placement-list li').length===4&&['1. Platz: Sieger','2. Platz: Zweiter','3. Platz: Dritter','4. Platz: Vierter'].every(text=>detail.textContent.includes(text))&&!detail.textContent.includes('Platzierungen noch nicht endgültig');
 })()`);
 await click('.certificate-export-print');
 await c.evaluate(`(async()=>{for(let i=0;i<800&&!__certificatePrintedBytes;i++)await new Promise(resolve=>setTimeout(resolve,25));if(!__certificatePrintedBytes)throw Error('Certificate print preparation did not finish');})()`);
 await check('The print action generates exactly four real PDF certificate pages', `(async()=>{
  const pdf=await PDFLib.PDFDocument.load(__certificatePrintedBytes);
  return pdf.getPageCount()===4&&document.querySelector('.certificate-export-mark-print').textContent.includes('4');
 })()`);
 await c.evaluate(`(()=>{const count=document.querySelector('[name="max_place"]');count.value='13';count.dispatchEvent(new Event('input',{bubbles:true}));count.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await c.evaluate('new Promise(resolve=>setTimeout(resolve,300))');
 await check('Including place 13 blocks document output and identifies the unfinished 13/16 range', `(()=>{
  const detail=document.querySelector('[data-event-key="HE"]').nextElementSibling;
  return ['.certificate-export-pdf','.certificate-export-docx','.certificate-export-print'].every(selector=>document.querySelector(selector).disabled)&&detail.textContent.includes('Offene Platzierungsspiele: 13/16');
 })()`);
 await check('Blocked details identify the exact requested place, match, players and missing result', `(()=>{
  const detail=document.querySelector('[data-event-key="HE"]').nextElementSibling,issues=detail.querySelector('.certificate-placement-issues');
  return document.querySelector('[data-event-key="HE"] .certificate-status-open').textContent.includes('Platz 13 noch ungeklärt')&&detail.textContent.includes('Noch nicht bestätigt: Platz 13')&&issues.textContent.includes('Nr. 68')&&issues.textContent.includes('13/16')&&issues.textContent.includes('Spieler 13 gegen Spieler 16')&&issues.textContent.includes('Als beendet markiert, aber es ist kein Sieger gespeichert');
 })()`);
 if(capture)await capture('certificate-placement-issues',true);
 await click('[data-event-key="HE"] + .certificate-detail-row .certificate-placement-edit');
 await check('Ranking correction is separate from age assignments and prevents exporting unaccepted changes', `document.querySelectorAll('.certificate-placement-fields select').length===13&&document.querySelector('.certificate-placement-fields').textContent.includes('Spielergebnisse bleiben unverändert')&&document.querySelector('.certificate-export-print').disabled&&!curt.certificate_manual_entries?.length`);
 if(metrics){await metrics(390,844);await check('Placement editing fits narrow screens',`document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.certificate-placement-fields select')].every(node=>node.getBoundingClientRect().right<=innerWidth)`);await metrics(1366,900);}
 await c.evaluate(`(()=>{const selects=[...document.querySelectorAll('.certificate-placement-fields select')];window.__thirteenthPlacement=selects[12].value;selects[12].value=selects[0].value;selects[12].dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await check('Duplicate recipients cannot be accepted as distinct places',`document.querySelector('.certificate-placement-save').disabled&&document.querySelector('.certificate-placement-validation').textContent.includes('nur einmal')`);
 await c.evaluate(`(()=>{const selects=[...document.querySelectorAll('.certificate-placement-fields select')];selects[12].value=__thirteenthPlacement;const first=selects[0].value;selects[0].value=selects[2].value;selects[2].value=first;selects[2].dispatchEvent(new Event('change',{bubbles:true}));window.__placementSaveFailure=true;})()`);
 if(capture)await capture('certificate-placement-editor',true);
 await click('.certificate-placement-save');
 await check('A failed correction save keeps the correction available but blocks document output until retried',`!document.querySelector('.certificate-export-retry').hidden&&document.querySelector('.certificate-export-print').disabled&&document.querySelector('.certificate-export-hint').textContent.includes('Speichern fehlgeschlagen')`);
 await c.evaluate(`window.__placementSaveFailure=false;document.querySelector('.certificate-export-retry').click()`);
 await check('Confirmed places unblock only the requested certificate range and are visibly marked',`!document.querySelector('.certificate-export-print').disabled&&document.querySelector('[data-event-key="HE"] .certificate-status-ready').textContent.includes('1–13 bereit')&&document.querySelector('[data-event-key="HE"] .certificate-event-source').textContent.includes('Urkundenkorrektur aktiv')&&curt.certificate_placement_overrides.length===13&&JSON.stringify(curt.matches)===__originalPlacementMatches&&!curt.certificate_manual_entries?.length`);
 await c.evaluate(`__certificatePrintedBytes=null;document.querySelector('.certificate-export-print').click()`);
 await c.evaluate(`(async()=>{for(let i=0;i<800&&!__certificatePrintedBytes;i++)await new Promise(resolve=>setTimeout(resolve,25));if(!__certificatePrintedBytes)throw Error('Corrected certificate print did not finish');})()`);
 await check('Corrected ranking produces all thirteen real certificate pages',`(await PDFLib.PDFDocument.load(__certificatePrintedBytes)).getPageCount()===13`);
 await c.evaluate(`document.querySelector('.leitstand-nav a[href$="/preview/"]').click();document.querySelector('.leitstand-nav a[href$="/certificates"]').click()`);
 await check('Reopening certificates retains the corrected ranking',`!document.querySelector('.certificate-export-print').disabled&&document.querySelector('[data-event-key="HE"] .certificate-event-source').textContent.includes('Urkundenkorrektur aktiv')`);
 await c.evaluate(`(()=>{
  [...document.querySelectorAll('.certificate-workspace-tabs button')].find(node=>node.textContent==='Altersklassen zuordnen').click();
  window.__placementManualRow=name=>[...document.querySelectorAll('[data-manual-key]')].find(row=>row.querySelector('.certificate-manual-name').textContent===name);
  for(const [name,age]of [['Dritter','O45'],['Zweiter','O40'],['Sieger','O45'],['Vierter','O40']]){
   const row=__placementManualRow(name),select=row.querySelector('[data-manual-field="ak"]');select.value='__certificate_custom_age__';select.dispatchEvent(new Event('change',{bubbles:true}));
   const input=row.querySelector('[data-manual-field="custom-ak"]');input.value=age;input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  for(const name of ['Dritter','Sieger'])__placementManualRow(name).querySelector('[data-manual-select]').click();
 })()`);
 await c.evaluate('new Promise(resolve=>setTimeout(resolve,350))');
 await check('Age classes are calculated from the corrected overall order, independently of recipient selection',`__placementManualRow('Dritter').querySelector('.certificate-manual-place').textContent==='1. Platz'&&__placementManualRow('Sieger').querySelector('.certificate-manual-place').textContent==='2. Platz'&&__placementManualRow('Dritter').querySelector('.certificate-manual-overall').textContent.includes('Urkundenkorrektur')&&!document.querySelector('.certificate-export-print').disabled&&curt.certificate_manual_entries.length===4&&curt.certificate_placement_overrides.length===13`);
 await c.evaluate(`__certificatePrintedBytes=null;document.querySelector('.certificate-export-print').click()`);
 await c.evaluate(`(async()=>{for(let i=0;i<800&&!__certificatePrintedBytes;i++)await new Promise(resolve=>setTimeout(resolve,25));if(!__certificatePrintedBytes)throw Error('Combined certificate print did not finish');})()`);
 await check('Combined ranking and age corrections produce certificates only for the two selected recipients',`(await PDFLib.PDFDocument.load(__certificatePrintedBytes)).getPageCount()===2`);
 await c.evaluate(`[...document.querySelectorAll('.certificate-workspace-tabs button')].find(node=>node.textContent==='Disziplinen').click();document.querySelector('[data-event-key="HE"] .certificate-event-name').click();document.querySelector('[data-event-key="HE"] + .certificate-detail-row .certificate-placement-reset').click()`);
 await check('Resetting ranking corrections restores the original blocker while preserving age assignments and match results',`curt.certificate_placement_overrides.length===0&&curt.certificate_manual_entries.length===4&&document.querySelector('.certificate-export-print').disabled&&JSON.stringify(curt.matches)===__originalPlacementMatches`);
 await c.evaluate(`[...document.querySelectorAll('.certificate-workspace-tabs button')].find(node=>node.textContent==='Altersklassen zuordnen').click()`);
 await check('Age assignments also work on their own after ranking corrections are removed',`__placementManualRow('Sieger').querySelector('.certificate-manual-place').textContent==='1. Platz'&&__placementManualRow('Dritter').querySelector('.certificate-manual-place').textContent==='2. Platz'&&!__placementManualRow('Dritter').querySelector('.certificate-manual-overall').textContent.includes('Urkundenkorrektur')`);
 await c.evaluate(`document.querySelector('.certificate-workspace-tabs button').click()`);
 await c.evaluate(`(()=>{const count=document.querySelector('[name="max_place"]');count.value='4';count.dispatchEvent(new Event('input',{bubbles:true}));count.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await c.evaluate('new Promise(resolve=>setTimeout(resolve,300))');
 await check('Returning to four certificates enables printing again without changing any results', `!document.querySelector('.certificate-export-print').disabled&&curt.matches.at(-1).team1_won===undefined&&curt.matches.length===10`);
};
