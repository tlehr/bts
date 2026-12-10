'use strict';
/* eslint no-undef: off -- Expressions execute in the browser fixture. */
/* eslint quotes: ["error", "single", {"allowTemplateLiterals": true}] */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
module.exports = async function({c,check,click,capture}) {
 await c.evaluate(`(() => {
  const club='OT Bremen',clubId='club_OT_Bremen';
  const players=['Julia','Yasmin','Patrick','Anisha','Bayram'].map((name,index)=>({btp_id:String(index+1),name,club,state:'Bremen'}));
  const event=(id,fee,indices)=>({id,name:'Disziplin '+id,fee,stages:[{id:100+id,stage_type:1,entries:indices.map(index=>({team:{players:[players[index]]}}))}]});
  const events=[event(1,10,[0,1,2,3,4]),event(2,10,[2]),event(3,20,[1])];
  const entries=players.map(player=>{const relevant=events.filter(event=>event.stages[0].entries.some(entry=>entry.team.players[0]===player));const amount=relevant.reduce((sum,event)=>sum+event.fee,0);return {
   id:'receipt-pay-'+player.btp_id,kind:'payment',buyer_type:'player',buyer_id:player.btp_id,player_id:player.btp_id,player_name:player.name,buyer_name:player.name,club,state:'Bremen',description:'Zahlung',amount,payment_method:'cash',
   payment_allocations:[{target_type:'open',amount,position_ids:relevant.map(event=>'fee:'+player.btp_id+':'+event.id+':main_draw')}],
  }});
  entries.push({id:'receipt-shirts',kind:'charge',buyer_type:'club',buyer_id:clubId,buyer_name:club,club,state:'Bremen',description:'Turniershirt',quantity:2,unit_price:19,amount:38,item_sale_unit:'Stk.'});
  entries.push({id:'receipt-club-pay',kind:'payment',buyer_type:'club',buyer_id:clubId,buyer_name:club,club,state:'Bremen',description:'Zahlung',amount:38,payment_method:'cash',payment_allocations:[{target_type:'open',amount:38,position_ids:['local:receipt-shirts']}]});
  window.__itemizedLegacy={id:'legacy-receipt',document_type:'receipt',document_number:'QU-TEST-001',buyer_type:'club',buyer_id:clubId,buyer_name:club,total:118,paid_total:118,open_total:0,status:'paid',issued_at:'2026-11-29',lines:[{description:'Zahlung',quantity:6,unit_price:19.67,amount:118,position_ids:entries.filter(entry=>entry.kind==='payment').map(entry=>'local:'+entry.id)}]};
  window.__itemizedLegacyBefore=JSON.stringify(__itemizedLegacy);
  Object.assign(curt,{accounting_entries:entries,accounting_documents:[__itemizedLegacy],accounting_items:[],accounting_entry_fee_mode:'main_draw',btp_payments:{payments:[]}});
  window.__itemizedFiles=[];window.save_file=(blob,name)=>__itemizedFiles.push({blob,name});
  crouting.on_change({ctype:'update_btp_events',tournament_key:curt.key,val:{events:{events}}});
 })()`);
 await click('#accounting-tab-income');
 await c.evaluate(`(() => {const row=[...document.querySelectorAll('.accounting_tree_club')].find(row=>row.textContent.includes('OT Bremen'));[...row.querySelectorAll('button')].find(button=>button.textContent==='Beleg').click();})()`);
 await check('Existing club receipt itemizes six payments as purchased items with distinct unit prices', `(() => {
  const rows=[...document.querySelectorAll('.accounting_document_preview_line')];
  return rows.length===3&&rows.filter(row=>row.querySelector('.accounting_document_preview_position').textContent==='Meldegeld').length===2&&
   rows.some(row=>row.textContent.includes('Turniershirt')&&row.querySelector('.accounting_document_preview_quantity').textContent.startsWith('2')&&row.querySelector('.accounting_document_preview_price').textContent==='19,00 EUR')&&
   !rows.some(row=>row.textContent.includes('19,67'))&&document.querySelector('.registration_receipt_total').textContent.includes('118,00 EUR')&&JSON.stringify(__itemizedLegacy)===__itemizedLegacyBefore;
 })()`);
 await check('Club-only article positions omit the redundant buyer detail while player allocations remain visible', `(() => {
  const rows=[...document.querySelectorAll('.accounting_document_preview_line')];
  const shirt=rows.find(row=>row.textContent.includes('Turniershirt'));
  return !shirt.nextElementSibling.classList.contains('accounting_document_preview_detail')&&
   rows.find(row=>row.textContent.includes('Meldegeld')).nextElementSibling.classList.contains('accounting_document_preview_detail');
 })()`);
 if(capture) await capture('quittung-einzelposten',true);
 await c.evaluate(`[...document.querySelectorAll('.accounting_document_toolbar_actions button')].find(button=>button.textContent==='PDF herunterladen').click()`);
 await c.evaluate(`(async()=>{for(let i=0;i<100&&!__itemizedFiles.length;i++)await new Promise(resolve=>setTimeout(resolve,50));if(!__itemizedFiles.length)throw Error('Receipt PDF download did not complete');})()`);
 const bytes=await c.evaluate(`(async()=>Array.from(new Uint8Array(await __itemizedFiles[0].blob.arrayBuffer())))()`);
 const directory=process.env.BTS_PREVIEWS_DIR || '/tmp',file=path.join(directory,'quittung-einzelposten.pdf');
 fs.writeFileSync(file,Buffer.from(bytes));
 const pdfText=await c.evaluate(`(async()=>{
  const lib=await import('/static/vendor/pdfjs/pdf.min.mjs');lib.GlobalWorkerOptions.workerSrc='/static/vendor/pdfjs/pdf.worker.min.mjs';
  const pdf=await lib.getDocument({data:new Uint8Array(await __itemizedFiles[0].blob.arrayBuffer()),isEvalSupported:false}).promise;
  const pages=[];for(let i=1;i<=pdf.numPages;i++)pages.push((await (await pdf.getPage(i)).getTextContent()).items.map(item=>item.str).join(' '));
  await pdf.loadingTask.destroy();return pages.join(' ');
 })()`);
 assert(pdfText.includes('Turniershirt')&&pdfText.includes('Meldegeld')&&pdfText.includes('118,00 EUR')&&!pdfText.includes('19,67 EUR'),'Receipt PDF must contain the paid items, their prices and the unchanged total');
 assert.strictEqual(pdfText.match(/OT Bremen/g).length,1,'Club-only allocation must not repeat the buyer in the PDF');
 await check('Receipt PDF download preserves the original accounting document', `__itemizedFiles.length===1&&JSON.stringify(__itemizedLegacy)===__itemizedLegacyBefore`);
 await c.evaluate(`(() => {
  curt.accounting_documents=[];
  const previous=send;window.__itemizedCreated=[];
  window.send=(message,callback)=>{if(message.type!=='registration_accounting_document')return previous(message,callback);__itemizedCreated.push(message.document);callback(null,{document:{...message.document,id:'new-itemized-receipt',document_number:'QU-TEST-002'}});};
  [...document.querySelectorAll('.accounting_document_actions button')].find(button=>button.textContent==='Quittung erstellen').click();
  document.querySelector('.accounting_document_selection_group_header input[type=checkbox]').click();
  document.querySelector('.accounting_document_selection').requestSubmit();
 })()`);
 await check('New receipts save actual item quantities and prices while retaining payment references', `(() => {
  const receipt=__itemizedCreated[0];return __itemizedCreated.length===1&&receipt.total===118&&receipt.lines.length===3&&
   receipt.lines.some(line=>line.description==='Turniershirt'&&line.quantity===2&&line.unit_price===19&&line.amount===38)&&
   receipt.lines.some(line=>line.description==='Meldegeld'&&line.quantity===6&&line.unit_price===10&&line.amount===60)&&
   receipt.lines.some(line=>line.description==='Meldegeld'&&line.quantity===1&&line.unit_price===20&&line.amount===20)&&
   receipt.lines.every(line=>line.itemized===true)&&new Set(receipt.lines.flatMap(line=>line.position_ids)).size===6;
 })()`);
 await check('The saved receipt preview retains itemization without duplicate rows', `document.querySelectorAll('.accounting_document_preview_line').length===3&&document.querySelector('.registration_receipt_total').textContent.includes('118,00 EUR')`);
 await c.evaluate(`(() => {
  const receipt=curt.accounting_documents.find(document=>document.id==='new-itemized-receipt');
  receipt.lines.find(line=>line.description==='Turniershirt').caused_by=[{label:'OT Bremen',amount:19},{label:'Julia',amount:19}];
  [...document.querySelectorAll('.accounting_document_row')].find(row=>row.textContent.includes('QU-TEST-002')).click();
 })()`);
 await check('Shared article costs retain both the club and the other subaccount', `(() => {
  const shirt=[...document.querySelectorAll('.accounting_document_preview_line')].find(row=>row.textContent.includes('Turniershirt'));
  const first=shirt.nextElementSibling,second=first.nextElementSibling;
  return first.classList.contains('accounting_document_preview_detail')&&second.classList.contains('accounting_document_preview_detail')&&
   [first,second].some(row=>row.textContent.includes('OT Bremen'))&&[first,second].some(row=>row.textContent.includes('Julia'))&&
   [first,second].every(row=>row.textContent.includes('19,00 EUR'));
 })()`);
 await c.evaluate(`[...document.querySelectorAll('.accounting_document_toolbar_actions button')].find(button=>button.textContent==='Schließen').click()`);
};
