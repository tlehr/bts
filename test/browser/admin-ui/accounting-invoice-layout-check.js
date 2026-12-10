'use strict';
/* eslint quotes: ["error", "single", {"allowTemplateLiterals": true}] */
const assert=require('assert');
const fs=require('fs');
const path=require('path');
module.exports=async function({c,check,click,capture}) {
 await c.evaluate(`(()=>{
  const club='ATSV Habenhausen',players=[{btp_id:901,name:'Ada Beispiel',club,state:'Bremen'},{btp_id:902,name:'Ben Demo',club,state:'Bremen'}];
  const event=(id,name,fee,indices)=>({id,name,fee,stages:[{stage_type:1,entries:indices.map(index=>({team:{players:[players[index]]}}))}]});
  const events=[event(1,'HE',10,[0,1]),event(2,'HD',10,[0]),event(3,'DE',20,[1])];
  const dates=['2026-11-28T12:16:00','2026-11-29T14:08:00'];
  const entries=dates.map((purchase_at,index)=>({id:'invoice-balls-'+index,kind:'charge',type:'item',item_id:'invoice-balls',buyer_type:'club',buyer_id:'club_ATSV_Habenhausen',buyer_name:club,club,state:'Bremen',description:'VICTOR Gold Champion',quantity:1,unit_price:38,amount:38,item_sale_unit:'Rolle à 12 Bälle',purchase_at}));
  const fee=(description,quantity,unit_price,ids,caused_by)=>({description,quantity,unit_price,amount:quantity*unit_price,sale_unit:'Meldung',position_ids:ids,caused_by});
  const clubLines=[fee('Meldegeld HE',2,10,['fee:901:1:main_draw','fee:902:1:main_draw'],[{label:'Ada Beispiel',amount:10},{label:'Ben Demo',amount:10}]),
   fee('Meldegeld HD',1,10,['fee:901:2:main_draw'],[{label:'Ada Beispiel',amount:10}]),
   fee('Meldegeld DE',1,20,['fee:902:3:main_draw'],[{label:'Ben Demo',amount:20}]),
   ...entries.map((entry,index)=>({description:index===0?'28.11.2026, 12:16: VICTOR Gold Champion':entry.description,quantity:1,unit_price:38,amount:38,sale_unit:entry.item_sale_unit,position_ids:['local:'+entry.id],caused_by:[{label:club,amount:38}]}))];
  const stateLines=[fee('Meldegeld',3,10,['fee:901:1:main_draw','fee:902:1:main_draw','fee:901:2:main_draw'],[{label:'Ada Beispiel',detail:'HE, HD',amount:20},{label:'Ben Demo',detail:'HE',amount:10}]),
   fee('Meldegeld',1,20,['fee:902:3:main_draw'],[{label:'Ben Demo',detail:'DE',amount:20}]),
   {description:'VICTOR Gold Champion',quantity:2,unit_price:38,amount:76,sale_unit:'Rolle à 12 Bälle',position_ids:entries.map(entry=>'local:'+entry.id),caused_by:[{label:club,amount:76,detail:'28.11.2026, 12:16, 1 Rolle à 12 Bälle, 29.11.2026, 14:08, 1 Rolle à 12 Bälle'}]}];
  const shared={document_type:'invoice',issued_at:'2026-12-02',due_at:'2026-12-16',total:126,paid_total:0,open_total:126,state:'Bremen'};
  const documents=[{...shared,id:'invoice-club-layout',document_number:'RE-CLUB-001',buyer_type:'club',buyer_id:'club_ATSV_Habenhausen',buyer_name:club,club,status:'cancelled',lines:clubLines},
   {...shared,id:'invoice-state-layout',document_number:'RE-STATE-001',buyer_type:'state',buyer_id:'state_Bremen',buyer_name:'Bremen',status:'issued',lines:stateLines}];
  for(const type of ['club','state']) documents.push({...documents[type==='club'?0:1],id:'receipt-'+type+'-layout',document_type:'receipt',document_number:'QU-'+type.toUpperCase()+'-001',status:'paid',paid_total:126,open_total:0,lines:clubLines});
  Object.assign(curt,{accounting_entries:entries,accounting_documents:documents,accounting_items:[],accounting_subaccounts:[],accounting_entry_fee_mode:'main_draw',btp_payments:{payments:[]}});
  window.__invoiceLayoutBefore=JSON.stringify(documents);window.__invoiceLayoutFiles=[];
  window.save_file=(blob,name)=>__invoiceLayoutFiles.push({blob,name});
  crouting.on_change({ctype:'update_btp_events',tournament_key:curt.key,val:{events:{events}}});
 })()`);
 await click('#accounting-tab-income');
 const snapshots=[];
 for(const [type,number,kind] of [['club','RE-CLUB-001','invoice'],['state','RE-STATE-001','invoice'],['club','QU-CLUB-001','receipt'],['state','QU-STATE-001','receipt']]) {
  const stem=kind==='receipt'?'quittung':'rechnung';
  await c.evaluate(`(()=>{const row=[...document.querySelectorAll('.accounting_tree_${type}')].find(row=>row.textContent.includes(${JSON.stringify(type==='club'?'ATSV Habenhausen':'Bremen')}));[...row.querySelectorAll('button')].find(button=>button.textContent==='Beleg').click();[...document.querySelectorAll('.accounting_document_row')].find(row=>row.textContent.includes(${JSON.stringify(number)})).click();})()`);
  await check(type+' '+kind+' groups entry fees and shows each person with disciplines and a subtotal',`(()=>{const rows=[...document.querySelectorAll('.accounting_document_preview_line')];const details=[...document.querySelectorAll('.accounting_document_preview_detail')].map(row=>row.textContent),own=${JSON.stringify(type==='club')};return rows.length===3&&rows.filter(row=>row.querySelector('.accounting_document_preview_position').textContent==='Meldegeld').length===2&&rows.some(row=>row.textContent.includes('3 Meldungen')&&row.textContent.includes('30,00 EUR'))&&details.some(text=>text.includes('Ada Beispiel')&&(own?!text.includes('(ATSV Habenhausen)'):text.includes('(ATSV Habenhausen)'))&&text.includes('HE, HD')&&text.includes('20,00 EUR'))&&details.some(text=>text.includes('Ben Demo')&&(own?!text.includes('(ATSV Habenhausen)'):text.includes('(ATSV Habenhausen)'))&&text.includes('DE')&&text.includes('20,00 EUR'))})()`);
  await check(type+' '+kind+' retains issue dates and quantities while hiding only the matching recipient',`(()=>{const row=[...document.querySelectorAll('.accounting_document_preview_line')].find(row=>row.textContent.includes('VICTOR Gold Champion')),detail=row.nextElementSibling;return row.textContent.includes('2 Rollen à 12 Bälle')&&row.textContent.includes('76,00 EUR')&&detail.classList.contains('accounting_document_preview_detail')&&detail.querySelector('.accounting_document_preview_position').textContent===${JSON.stringify(type==='club'?'':'ATSV Habenhausen')}&&detail.textContent.includes('28.11.2026, 12:16')&&detail.textContent.includes('29.11.2026, 14:08')&&detail.textContent.includes('1 Rolle à 12 Bälle')})()`);
  snapshots.push(await c.evaluate(`[...document.querySelector('.accounting_document_preview_lines').children].filter(row=>row.matches('.accounting_document_preview_line')).map(row=>row.textContent)`));
  if(capture) await capture(stem+'-'+type+'-einheitlich',true);
  await c.evaluate(`[...document.querySelectorAll('.accounting_document_toolbar_actions button')].find(button=>button.textContent==='PDF herunterladen').click()`);
  await c.evaluate(`(async()=>{for(let i=0;i<100&&__invoiceLayoutFiles.length<${snapshots.length};i++)await new Promise(resolve=>setTimeout(resolve,50));if(__invoiceLayoutFiles.length<${snapshots.length})throw Error('Invoice PDF download did not finish');})()`);
  const index=snapshots.length-1;
  const bytes=await c.evaluate(`(async()=>Array.from(new Uint8Array(await __invoiceLayoutFiles[${index}].blob.arrayBuffer())))()`);
  fs.writeFileSync(path.join(process.env.BTS_PREVIEWS_DIR||'/tmp',stem+'-'+type+'-einheitlich.pdf'),Buffer.from(bytes));
  const pdf=await c.evaluate(`(async()=>{const lib=await import('/static/vendor/pdfjs/pdf.min.mjs');lib.GlobalWorkerOptions.workerSrc='/static/vendor/pdfjs/pdf.worker.min.mjs';const pdf=await lib.getDocument({data:new Uint8Array(await __invoiceLayoutFiles[${index}].blob.arrayBuffer()),isEvalSupported:false}).promise;const text=[];for(let i=1;i<=pdf.numPages;i++)text.push(...(await (await pdf.getPage(i)).getTextContent()).items.map(item=>item.str));const result={pages:pdf.numPages,text};await pdf.loadingTask.destroy();return result;})()`);
  assert.equal(pdf.pages,1,'Consolidated invoice must fit on one page');
  assert.equal(pdf.text.filter(text=>text==='Meldegeld').length,2);
  assert(pdf.text.includes('126,00 EUR'));assert(pdf.text.some(text=>text.includes('HE, HD')));
  assert(pdf.text.some(text=>text.includes('28.11.2026, 12:16')));
  assert(pdf.text.some(text=>text.includes('29.11.2026, 14:08')));
  assert(pdf.text.some(text=>text.includes('1 Rolle à 12 Bälle')));
  assert(pdf.text.some(text=>text.includes('Ada Beispiel')));
  assert.equal(pdf.text.some(text=>text.includes('Ada Beispiel (ATSV Habenhausen)')),type==='state');
  if(type==='club') assert.equal(pdf.text.filter(text=>text==='ATSV Habenhausen').length,1,'Recipient club must appear only in the address');
  if(type==='club'&&kind==='invoice') {
   assert(pdf.text.some(text=>text.includes('STORNIERT')),'The cancellation status must remain visible');
   assert.equal((pdf.text.join(' ').match(/BELEG STORNIERT:/g)||[]).length,1,'PDF preparation must not duplicate cancellation notes');
  }
  await c.evaluate(`[...document.querySelectorAll('.accounting_document_toolbar_actions button')].find(button=>button.textContent==='Schließen').click()`);
 }
 for(const snapshot of snapshots.slice(1)) assert.deepEqual(snapshots[0],snapshot,'Club and state invoices and receipts must share the same position layout');
 await check('Invoice and receipt exports preserve stored documents and financial totals','JSON.stringify(curt.accounting_documents)===__invoiceLayoutBefore');
};
