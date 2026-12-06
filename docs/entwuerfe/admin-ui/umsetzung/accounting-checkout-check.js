'use strict';
const assert=require('assert');
module.exports=async function({c,open,check,click,metrics,app,capture}) {
 const fixture=()=>({key:'preview',accounting_items:[{id:'balls',name:'Testbälle',unit_price:38,sale_unit:'Rolle',input_type:'quantity',active:true},{id:'cones',name:'Testhütchen',unit_price:5,sale_unit:'Stück',input_type:'quantity',active:true}],
  accounting_entries:[],accounting_documents:[],accounting_subaccounts:[],btp_payments:{payments:[]},accounting_entry_fee_mode:'main_draw',
  events:{events:[{id:901,name:'Testeinzel',fee:10,stages:[{stage_type:1,name:'Hauptfeld',entries:[
   {team:{players:[{btp_id:901,name:'Ada Kasse',club:'Kassenverein',state:'Bremen'}]}},
   {team:{players:[{btp_id:902,name:'Ben Kasse',club:'Kassenverein',state:'Bremen'}]}},
   {team:{players:[{btp_id:903,name:'Chris Hamburg',club:'Anderer Verein',state:'Hamburg'}]}},
  ]}]}]}});
 const wait=async expression=>{for(let i=0;i<100;i++){if(await c.evaluate(expression)) return;await new Promise(resolve=>setTimeout(resolve,30));}throw new Error('Checkout browser timed out: '+expression);};
 async function toSelection() {while(await c.evaluate('Number(document.querySelector(".checkout-form")?.dataset.step)>1')) await click('.checkout-back');}
 async function toPayment() {
  if(await c.evaluate('document.querySelector(".checkout-form")?.dataset.step==="3"')) await click('.checkout-back');
  if(await c.evaluate('document.querySelector(".checkout-form")?.dataset.step==="1"')) {await click('.checkout-next');await wait('document.querySelector(".checkout-form")?.dataset.step==="2"');}
 }
 async function toDocument() {
  await toPayment();await click('.checkout-next');
  await wait('document.querySelector(".checkout-form")?.dataset.step==="3"&&(!document.querySelector(".checkout-book").disabled||!!document.querySelector(".checkout-preview-retry,.checkout-refresh"))');
 }
 async function finish(print=false) {
  await toDocument();if(await c.evaluate('!document.querySelector(".checkout-book").disabled')) await click(print?'.checkout-print':'.checkout-book');
  if(await c.evaluate('!!document.querySelector(".checkout-cash-dialog")')) {
   if(await c.evaluate('document.querySelector(".checkout-cash-confirm").disabled')) await click('.checkout-cash-amount');
   await click('.checkout-cash-confirm');await click('.checkout-cash-confirm');
  }
 }
 async function change(selector,value) {
  if(['.checkout-method','.checkout-received','.checkout-note'].includes(selector)) await toPayment();
  else await toSelection();
  await c.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 }
 async function cashAmount(value) {
  await c.evaluate(`(()=>{const input=document.querySelector('.checkout-cash-received');input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 }
 const entries=async()=>(await app.db.tournaments.findOne_async({key:'preview'})).accounting_entries;
 await open(1366,1000);
 await c.evaluate(`(async()=>{
  const lib=await btsLibraries.pdf(),save=lib.PDFDocument.prototype.save;
  lib.PDFDocument.prototype.save=async function(...args) {const bytes=await save.apply(this,args);window.__cashPreviewBytes=bytes;return bytes;};
  window.__cashPreviewText=async()=>{
   const renderer=await import('/static/vendor/pdfjs/pdf.min.mjs');renderer.GlobalWorkerOptions.workerSrc='/static/vendor/pdfjs/pdf.worker.min.mjs';
   const task=renderer.getDocument({data:window.__cashPreviewBytes.slice(),isEvalSupported:false});
   try {const pdf=await task.promise,text=[];for(let i=1;i<=pdf.numPages;i++)text.push(...(await (await pdf.getPage(i)).getTextContent()).items.map(item=>item.str));return text;}
   finally {await task.destroy();}
  };
 })()`);
 await c.evaluate(`window.__cashOriginalSend=send;window.__cashRequests=[];window.__cashDocuments=[];window.send=(msg,callback)=>{
  if(msg.type==='tournament_get'&&window.__cashFixture) {callback(null,{tournament:structuredClone(curt)});return;}
  if(msg.type.startsWith('registration_accounting_checkout')) {
   if(msg.type==='registration_accounting_checkout_preview'&&window.__cashPreviewFail) {window.__cashPreviewFail=false;callback({message:'Test: Vorschau nicht verfügbar'});return;}
   __cashRequests.push(structuredClone(msg));fetch('/__checkout_test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(msg)}).then(r=>r.json()).then(({error,response})=>{
    if(msg.type==='registration_accounting_checkout_preview'&&window.__cashPreviewHold) {window.__cashPreviewRelease=()=>callback(error,response);return;}
    if(msg.type==='registration_accounting_checkout'&&window.__cashHold) {window.__cashRelease=()=>callback(error,response);return;}
    if(msg.type==='registration_accounting_checkout'&&window.__cashLose) {window.__cashLose=false;callback({message:'Test: Antwort verloren'});return;}
    callback(error,response);
   });return;
  }
  if(msg.type==='registration_accounting_document'&&window.__cashCaptureReceipt) {__cashDocuments.push(structuredClone(msg));callback({message:'Test: Quittung konnte nicht erstellt werden'});return;}
  __cashOriginalSend(msg,callback);
 };`);
 async function reset() {
  const data=fixture();await app.db.tournaments.update_async({key:'preview'},{$set:data});
  await c.evaluate(`Object.assign(curt,${JSON.stringify(data)});window.__cashFixture=true;window.__cashLose=false;window.__cashHold=false;window.__cashPreviewFail=false;window.__cashPreviewHold=false;window.__cashCaptureReceipt=false;window.__cashRequests=[];window.__cashDocuments=[];sessionStorage.removeItem('bts.checkout.pending.preview');document.querySelector('.registration_payment_dialog')?.remove();`);
  await click('.leitstand-nav a[href$="/accounting"]');
 }
 async function openDialog() {
  await c.evaluate('(()=>{const button=[...document.querySelectorAll(".accounting_checkout_start")].find(el=>el.getClientRects().length);button.focus();button.click();})()');
  await wait('!!document.querySelector(".checkout-customer")');
 }
 async function start(payer='player:901') {
  await openDialog();await choose('.checkout-customer',payer);
 }
 async function choose(selector,value) {
  if(selector==='.checkout-customer'&&value.startsWith('player:')) {await choose('.checkout-customer','club:club_Kassenverein');selector='.checkout-subaccount';}
  await change(selector,value);
  await c.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)}).closest('label').querySelector('.ls-official-input');if(input?.getAttribute('aria-expanded')==='true')input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));})()`);
 }
 async function addItem(quantity='1',article='balls') {
  await change('.checkout-item',article);await change('.checkout-quantity',quantity);await click('.checkout-add-item');
 }
 async function payItem() {
  await toSelection();
  await c.evaluate('(()=>{const input=document.querySelector(".checkout-new-items .checkout-selection-label input");if(!input.checked) input.click();})()');
 }
 async function deferItem() {await toSelection();await c.evaluate('(()=>{const input=document.querySelector(".checkout-new-items .checkout-selection-label input");if(input.checked) input.click();})()');}
 async function payFee() {
  await toSelection();
  await c.evaluate('(()=>{const input=document.querySelector("input[data-position-id]"),group=input.closest(".accounting_document_selection_group");if(group.querySelector(".accounting_document_selection_group_rows").hidden)group.querySelector(".accounting_document_selection_toggle").click();input.click();})()');
 }
 async function createPerson(name,keyboard=false) {
  await c.evaluate(`(()=>{const input=document.querySelector('.checkout-subaccount').closest('label').querySelector('.ls-official-input');input.focus();input.value=${JSON.stringify(name)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  if(keyboard) await c.evaluate('document.querySelector(\'.checkout-subaccount\').closest(\'label\').querySelector(\'.ls-official-input\').dispatchEvent(new KeyboardEvent(\'keydown\',{key:\'Enter\',bubbles:true,cancelable:true}))');
  else await c.evaluate('document.querySelector(\'.ls-official-options:not([hidden]) .ls-picker-create\').click()');
 }
 await reset();await openDialog();
 await check('Customer starts with one combined club and association dropdown and a disabled person dropdown','(()=>{const select=document.querySelector(".checkout-customer");return select.closest("label").textContent.includes("Kunde")&&[...select.options].some(o=>o.value==="state:state_Bremen")&&[...select.options].some(o=>o.value==="club:club_Kassenverein")&&![...select.options].some(o=>o.value.startsWith("player:"))&&document.querySelector(".checkout-subaccount").disabled})()');
 await choose('.checkout-customer','club:club_Kassenverein');
 await check('Person dropdown contains only the selected club members and allows booking on the club itself','(()=>{const select=document.querySelector(".checkout-subaccount");return !select.disabled&&select.value===""&&[...select.options].some(o=>o.value==="player:901")&&![...select.options].some(o=>o.value==="player:903")&&document.querySelector(".registration_receipt_player").textContent==="Kassenverein"})()');
 await createPerson('Clara Neukonto',true);await addItem();
 await check('A typed new person is only a draft and immediately owns their automatically assigned articles','document.querySelector(".checkout-subaccount-hint").textContent.includes("wird beim Buchen")&&document.querySelector(".checkout-new-items").textContent.includes("Clara Neukonto")&&curt.accounting_entries.length===0');
 assert.equal((await app.db.tournaments.findOne_async({key:'preview'})).accounting_subaccounts.length,0);
 await click('.checkout-cancel');assert.equal((await entries()).length,0);
 assert.equal((await app.db.tournaments.findOne_async({key:'preview'})).accounting_subaccounts.length,0);
 await start('club:club_Kassenverein');await createPerson('Clara Neukonto');await addItem();await payItem();await change('.checkout-method','card');
 await finish();await wait('!document.querySelector(".accounting_checkout_dialog")');
 const created=await app.db.tournaments.findOne_async({key:'preview'}),person=created.accounting_subaccounts[0];
 assert.equal(person.parent_key,'club:club_Kassenverein');assert.equal(created.accounting_entries.find(e=>e.kind==='payment').buyer_id,person.id);
 assert.equal(created.accounting_entries.find(e=>e.kind==='payment').btp_payment_transfers.length,0);
 await check('New local subaccounts appear in the accounting overview after booking','document.body.textContent.includes("Clara Neukonto")');
 await start('club:club_Kassenverein');
 await check('Booked subaccounts are available again without creating a duplicate','[...document.querySelector(".checkout-subaccount").options].filter(o=>o.textContent==="Clara Neukonto").length===1');
 await choose('.checkout-customer','state:state_Hamburg');
 await check('Changing the parent resets the person and restricts membership to that association','document.querySelector(".checkout-subaccount").value===""&&[...document.querySelector(".checkout-subaccount").options].some(o=>o.value==="player:903")&&![...document.querySelector(".checkout-subaccount").options].some(o=>o.textContent.includes("Clara"))');
 await createPerson('Dana Verband');await addItem();await deferItem();await finish();await wait('!document.querySelector(".accounting_checkout_dialog")');
 const associationPerson=(await app.db.tournaments.findOne_async({key:'preview'})).accounting_subaccounts.find(a=>a.name==='Dana Verband');
 assert.equal(associationPerson.parent_type,'state');assert.equal(associationPerson.state,'Hamburg');assert.equal(associationPerson.club,'');
 await reset();await openDialog();
 await check('Payer selection comes first while new articles remain permanently visible underneath','!!document.querySelector(".checkout-selection-page").firstElementChild.querySelector(".checkout-customer")&&!!(document.querySelector(".checkout-customer").closest("label").compareDocumentPosition(document.querySelector(".checkout-articles-section"))&Node.DOCUMENT_POSITION_FOLLOWING)&&!document.querySelector(".checkout-articles-section summary")&&document.activeElement===document.querySelector(".checkout-customer").closest("label").querySelector(".ls-official-input")');
 await addItem();await payItem();
 await check('Articles can be entered and selected for payment before choosing a payer','document.querySelector(".checkout-new-items").textContent.includes("Kunde noch wählen")&&!document.querySelector(".checkout-new-items .accounting_document_selection_toggle")&&!document.querySelector(".checkout-new-items .accounting_document_selection_group_rows").hidden&&document.querySelector(".checkout-book").disabled&&curt.accounting_entries.length===0');
 await choose('.checkout-customer','player:901');
 await check('Unassigned article costs follow the subsequently selected payer','document.querySelector(".checkout-new-items").textContent.includes("Ada Kasse")&&document.querySelector(".checkout-method").value===""');
 await change('.checkout-method','card');await finish();await wait('!document.querySelector(".accounting_checkout_dialog")');
 const articleFirst=await entries();assert.equal(articleFirst.find(e=>e.kind==='charge').buyer_id,'901');assert.equal(articleFirst.find(e=>e.kind==='payment').amount,38);
 await check('Article-first booking sends the resolved owner without draft-only flags','(()=>{const item=__cashRequests.find(m=>m.type==="registration_accounting_checkout").items[0];return item.owner_key==="player:901"&&!Object.hasOwn(item,"automatic_owner")})()');
 await reset();await start('club:club_Kassenverein');await addItem();await change('.checkout-method','cash');await toDocument();await click('.checkout-book');
 await check('Cash booking first opens a modal with amount suggestions and requires an active received amount','document.querySelector(".checkout-cash-dialog").open&&document.querySelector(".checkout-cash-dialog").dataset.step==="1"&&document.querySelector(".checkout-cash-received").value===""&&document.querySelector(".checkout-cash-confirm").disabled&&[3800,4000,5000,10000].every(value=>document.querySelector(".checkout-cash-amount[data-cents=\'"+value+"\']"))&&!__cashRequests.some(m=>m.type==="registration_accounting_checkout")');
 assert.equal((await entries()).length,0);
 await click('.checkout-cash-amount[data-cents="5000"]');
 await check('A suggested tender amount calculates change without changing the sale total','document.querySelector(".checkout-cash-received").value==="50,00"&&document.querySelector(".checkout-cash-change").textContent.includes("12,00 EUR")&&document.querySelector(".checkout-cash-due").textContent.includes("38,00 EUR")&&!document.querySelector(".checkout-cash-confirm").disabled');
 await cashAmount('37,99');
 await check('Insufficient received cash blocks the handover step and shows the missing amount','document.querySelector(".checkout-cash-confirm").disabled&&document.querySelector(".checkout-cash-change").textContent.includes("0,01 EUR")');
 for(const value of ['-50','50,001','abc']) {await cashAmount(value);assert(await c.evaluate('document.querySelector(".checkout-cash-confirm").disabled'));}
 await cashAmount('100,50');await click('.checkout-cash-confirm');
 await check('The second cash step shows received money, change and goods before booking','document.querySelector(".checkout-cash-dialog").dataset.step==="2"&&document.querySelector(".checkout-cash-tendered").textContent.includes("100,50 EUR")&&document.querySelector(".checkout-cash-change").textContent.includes("62,50 EUR")&&document.querySelector(".checkout-cash-goods").textContent.includes("Testbälle")&&document.querySelector(".checkout-cash-handover").textContent.includes("Ware übergeben")&&!__cashRequests.some(m=>m.type==="registration_accounting_checkout")');
 assert.equal((await entries()).length,0);
 if(capture) await capture('kasse-bar-uebergabe',true);
 await click('.checkout-cash-back');
 await check('Returning from handover preserves the entered amount','document.querySelector(".checkout-cash-dialog").dataset.step==="1"&&document.querySelector(".checkout-cash-received").value==="100,50"');
 await click('.checkout-cash-back');
 await check('Cancelling cash confirmation returns to the unchanged PDF preview without booking','!document.querySelector(".checkout-cash-dialog")&&document.querySelector(".checkout-form").dataset.step==="3"&&document.activeElement===document.querySelector(".checkout-book")&&!sessionStorage.getItem("bts.checkout.pending.preview")');
 assert.equal((await entries()).length,0);
 await click('.checkout-book');await click('.checkout-cash-amount[data-cents="3800"]');
 await check('Exact cash is available as a shortcut with zero change','document.querySelector(".checkout-cash-change").textContent.includes("0,00 EUR")');
 await click('.checkout-cash-confirm');await c.evaluate('document.querySelector(".checkout-cash-dialog").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))');
 await check('Escape closes only the cash modal and does not book the payment','!document.querySelector(".checkout-cash-dialog")&&!!document.querySelector(".accounting_checkout_dialog")&&document.querySelector(".checkout-form").dataset.step==="3"');
 assert.equal((await entries()).length,0);
 await click('.checkout-book');await cashAmount('40');await click('.checkout-cash-confirm');await click('.checkout-cash-confirm');await wait('!document.querySelector(".accounting_checkout_dialog")');
 const cashPaid=(await entries()).find(entry=>entry.kind==='payment');assert.equal(cashPaid.amount,38);assert.equal(cashPaid.cash_received_cents,4000);assert.equal(cashPaid.cash_change_cents,200);
 assert.equal(require('../../../../bts/accounting_cash').snapshot(await app.db.tournaments.findOne_async({key:'preview'})).balance_cents,3800);

 await reset();await start();await addItem();await change('.checkout-method','cash');await toDocument();await click('.checkout-book');await cashAmount('50');await click('.checkout-cash-confirm');await c.evaluate('window.__cashLose=true');await click('.checkout-cash-confirm');await wait('!!document.querySelector(".checkout-retry")');
 assert.equal((await entries()).filter(entry=>entry.kind==='payment').length,1);await click('.checkout-retry');await wait('!document.querySelector(".accounting_checkout_dialog")');
 await check('A lost cash confirmation retries the original booking without requesting cash or handover again','!document.querySelector(".checkout-cash-dialog")&&!sessionStorage.getItem("bts.checkout.pending.preview")&&__cashRequests.filter(m=>m.type==="registration_accounting_checkout").length===2');
 const recoveredCash=(await entries()).filter(entry=>entry.kind==='payment');assert.equal(recoveredCash.length,1);assert.equal(recoveredCash[0].cash_received_cents,5000);assert.equal(recoveredCash[0].cash_change_cents,1200);

 await reset();await start();await addItem();await change('.checkout-method','cash');await toDocument();await c.evaluate('window.__cashCaptureReceipt=true');await click('.checkout-print');await cashAmount('50');await click('.checkout-cash-confirm');
 await check('Cash handover preserves the selected print action','document.querySelector(".checkout-cash-confirm").textContent.includes("drucken")');
 await click('.checkout-cash-confirm');await wait('__cashDocuments.length===1');assert.equal((await entries()).filter(entry=>entry.kind==='payment').length,1);
 await c.evaluate('[...document.querySelectorAll(".bts-confirm-dialog button")].find(button=>button.textContent==="Schließen"&&button.getClientRects().length)?.click()');
 await reset();
 const disciplineFixture=fixture();disciplineFixture.events.events[0].name='HE';
 disciplineFixture.events.events.push({...disciplineFixture.events.events[0],id:902,name:'HD',stages:[{stage_type:1,name:'Hauptfeld',entries:[disciplineFixture.events.events[0].stages[0].entries[0]]}]});
 await app.db.tournaments.update_async({key:'preview'},{$set:{events:disciplineFixture.events}});
 await c.evaluate(`curt.events=${JSON.stringify(disciplineFixture.events)}`);
 await start('club:club_Kassenverein');await addItem();
 await c.evaluate('document.querySelector(".checkout-open-items .accounting_document_selection_group_header input").click()');
 await change('.checkout-method','card');await toDocument();
 await check('Unbooked receipt groups fees like the state invoice and shows disciplines and amounts per person','(async()=>{const words=await __cashPreviewText(),text=words.join(" ");return words.filter(word=>word==="Meldegeld").length===1&&text.includes("3 Meldungen")&&text.includes("30,00 EUR")&&/Ada Kasse[\\s\\S]*HE, HD[\\s\\S]*20,00 EUR/.test(text)&&/Ben Kasse[\\s\\S]*HE[\\s\\S]*10,00 EUR/.test(text)&&/\\d{2}:\\d{2}/.test(text)&&text.includes("1 Rolle")})()');
 assert.equal((await entries()).length,0);
 if(capture) await capture('kasse-quittung-disziplinen',true);
 await click('.checkout-cancel');assert.equal((await entries()).length,0);
 await reset();await openDialog();await addItem();await addItem('2');await choose('.checkout-customer','player:901');await choose('.checkout-customer','player:902');
 await check('Changing the selected customer updates all draft article assignments','(()=>{const rows=[...document.querySelectorAll(".checkout-new-items .checkout-selection-label")];return rows.length===1&&rows[0].textContent.includes("Ben Kasse")&&rows[0].textContent.includes("3 Rolle")})()');
 await click('.checkout-cancel');assert.equal((await entries()).length,0);
 await reset();await start('club:club_Kassenverein');await createPerson('Vorschau Person');await addItem();
 await change('.checkout-method','cash');await change('.checkout-received','100');await change('.checkout-note','Vorschau kontrollieren');
 await toDocument();
 await check('Third page renders the receipt PDF before booking and offers exactly the final actions','(async()=>{const text=(await __cashPreviewText()).join(" ");return document.querySelector(".checkout-progress").textContent.startsWith("3 von 3")&&document.querySelector(".checkout-main").hidden&&!!document.querySelector(".checkout-document-pages canvas")&&text.includes("Quittung")&&text.includes("Vorschau Person")&&!document.querySelector(".checkout-document-preview details")&&JSON.stringify([...document.querySelectorAll(".checkout-actions button")].filter(b=>b.getClientRects().length).map(b=>b.textContent))===JSON.stringify(["Zurück","Buchen","Buchen & Drucken","Abbrechen"])})()');
 await check('Document preview explicitly stays unbooked without a pending booking marker','document.querySelector(".checkout-draft-hint").textContent.includes("noch nicht gebucht")&&!sessionStorage.getItem("bts.checkout.pending.preview")&&!__cashRequests.some(m=>m.type==="registration_accounting_checkout")');
 const draft=await app.db.tournaments.findOne_async({key:'preview'});
 assert.equal(draft.accounting_entries.length,0);assert.equal(draft.accounting_documents.length,0);assert.equal(draft.accounting_subaccounts.length,0);
 if(capture) await capture('kasse-dokumentvorschau',true);
 await click('.checkout-back');
 await check('Back from document preview retains payment details without saving','document.querySelector(".checkout-form").dataset.step==="2"&&document.querySelector(".checkout-method").value==="cash"&&document.querySelector(".checkout-received").value==="100"&&document.querySelector(".checkout-note").value==="Vorschau kontrollieren"');
 await toSelection();await addItem();await toDocument();
 await check('Changing articles replaces the previous document with recalculated quantities and totals','(async()=>{const text=(await __cashPreviewText()).join(" ");return text.includes("76,00 EUR")&&text.includes("2 Rollen")&&document.querySelectorAll(".checkout-document-pages canvas").length===1})()');
 await click('.checkout-back');await change('.checkout-method','invoice');await toDocument();
 await check('Changing payment mode replaces the receipt preview with an unpaid invoice','(async()=>{const text=(await __cashPreviewText()).join(" ");return text.includes("Rechnung")&&text.includes("Offen")&&text.includes("76,00 EUR")&&text.includes("Vorschau Person")})()');
 await check('Invoice preview retains issue times for new articles before they exist in the journal','(async()=>{const text=(await __cashPreviewText()).join(" ");return /\\d{2}\\.\\d{2}\\.\\d{4}.*\\d{2}:\\d{2}/.test(text)&&text.includes("2 Rollen")})()');
 assert.equal((await entries()).length,0);await click('.checkout-cancel');
 assert.equal((await entries()).length,0);assert.equal((await app.db.tournaments.findOne_async({key:'preview'})).accounting_subaccounts.length,0);

 await reset();await start();await addItem();await change('.checkout-method','card');
 await c.evaluate('window.__cashPreviewFail=true');await toDocument();
 await check('Preview failure blocks booking and leaves back and cancel available','document.querySelector(".checkout-status").textContent.includes("Vorschau nicht verfügbar")&&document.querySelector(".checkout-book").disabled&&document.querySelector(".checkout-print").disabled&&!document.querySelector(".checkout-back").disabled&&!document.querySelector(".checkout-cancel").disabled');
 assert.equal((await entries()).length,0);
 await click('.checkout-preview-retry');await wait('!document.querySelector(".checkout-book").disabled');
 await check('Retrying a preview produces a PDF without booking','!!document.querySelector(".checkout-document-pages canvas")&&!__cashRequests.some(m=>m.type==="registration_accounting_checkout")');
 await click('.checkout-cancel');

 await reset();await start();await addItem();await change('.checkout-method','card');
 await c.evaluate('window.__cashPreviewHold=true');await click('.checkout-next');await wait('!!window.__cashPreviewRelease');
 await click('.checkout-back');await c.evaluate('window.__cashPreviewHold=false;window.__cashPreviewRelease();window.__cashPreviewRelease=null');
 await check('Returning while the preview loads discards the delayed response','document.querySelector(".checkout-form").dataset.step==="2"&&document.querySelector(".checkout-document-page").hidden&&document.querySelector(".checkout-book").hidden');
 assert.equal((await entries()).length,0);await click('.checkout-cancel');

 await reset();await start();await addItem();await change('.checkout-method','card');await toDocument();
 await app.db.tournaments.update_async({key:'preview'},{$set:{accounting_items:[]}});
 await click('.checkout-book');await wait('!!document.querySelector(".checkout-refresh")');
 await check('A ledger change after preview still rejects booking without partial writes','document.querySelector(".checkout-status").textContent.includes("geändert")&&document.querySelector(".checkout-form").dataset.step==="2"');
 assert.equal((await entries()).length,0);await click('.checkout-cancel');

 await reset();await start();await addItem();await deferItem();await toDocument();
 await check('Deferred articles always get a booking summary PDF without claiming payment','(async()=>{const text=(await __cashPreviewText()).join(" ");return text.includes("Buchungsübersicht")&&text.includes("keine Zahlung gebucht")&&!!document.querySelector(".checkout-document-pages canvas")&&!document.querySelector(".checkout-print").disabled})()');
 await c.evaluate('window.__cashSavedPrint=btsPdfPrint.print;window.__cashSummaryPrint=null;btsPdfPrint.print=async(bytesPromise,options)=>{const bytes=await bytesPromise;window.__cashSummaryPrint={title:options.title,size:bytes.byteLength||bytes.length};}');
 await click('.checkout-print');await wait('!!window.__cashSummaryPrint');
 await check('Deferred booking and print saves only the charge and prints the booking summary','!document.querySelector(".accounting_checkout_dialog")&&__cashSummaryPrint.title.includes("Buchungs_bersicht")&&__cashSummaryPrint.size>100');
 const deferred=await app.db.tournaments.findOne_async({key:'preview'});assert.equal(deferred.accounting_entries.length,1);assert.equal(deferred.accounting_entries[0].kind,'charge');assert.equal(deferred.accounting_documents.length,0);
 await c.evaluate('btsPdfPrint.print=window.__cashSavedPrint');
 await reset();await start();await addItem();await deferItem();await toDocument();
 await c.evaluate('window.__cashLose=true;window.__cashSummaryPrint=null;btsPdfPrint.print=async(bytesPromise,options)=>{const bytes=await bytesPromise;window.__cashSummaryPrint={title:options.title,size:bytes.byteLength||bytes.length};}');
 await click('.checkout-print');await wait('!!document.querySelector(".checkout-retry")');
 await c.evaluate('[...document.querySelectorAll(".checkout-status button")].find(button=>button.textContent==="Später prüfen").click()');
 await c.evaluate('[...document.querySelectorAll(".accounting_checkout_start")].find(el=>el.getClientRects().length).click()');
 await wait('!!document.querySelector(".checkout-recover")');await click('.checkout-recover');await wait('!!window.__cashSummaryPrint');
 await check('Recovery retains the deferred booking summary for printing without booking the charge twice','!document.querySelector(".accounting_checkout_dialog")&&__cashSummaryPrint.size>100&&!sessionStorage.getItem("bts.checkout.pending.preview")');
 assert.equal((await entries()).length,1);assert.equal((await entries())[0].kind,'charge');
 await c.evaluate('btsPdfPrint.print=window.__cashSavedPrint');
 await reset();await start();
 await c.evaluate('document.querySelector(".checkout-quantity").closest(".number-input-wrap").querySelector("[data-step=up]").click()');
 await check('Quantity has working up and down arrows','document.querySelector(".checkout-quantity").type==="number"&&document.querySelector(".checkout-quantity").value==="2"');
 await c.evaluate('document.querySelector(".checkout-quantity").closest(".number-input-wrap").querySelector("[data-step=down]").click()');
 assert.equal(await c.evaluate('document.querySelector(".checkout-quantity").value'),'1');
 await addItem();await deferItem();await addItem('2');
 await check('Adding more units selects the whole merged article without hidden partial amounts','document.querySelectorAll(".checkout-new-items .checkout-selection-row").length===1&&document.querySelector(".checkout-new-items .checkout-selection-label").textContent.includes("3 Rolle")&&document.querySelector(".checkout-new-items .checkout-selection-label input").checked&&!document.querySelector(".checkout-partial")');
 await toPayment();
 await check('Merged articles use their full price','document.querySelector(".checkout-total").value.includes("114,00")&&document.querySelector(".checkout-review").textContent.includes("114,00")');
 await click('.checkout-cancel');assert.equal((await entries()).length,0);
 await reset();await start();await addItem();await payItem();await toPayment();
 await check('Next opens payment without booking and hides the position editor','document.querySelector(".checkout-form").dataset.step==="2"&&document.querySelector(".checkout-selection-page").hidden&&!document.querySelector(".checkout-main").hidden&&!document.querySelector(".checkout-next").hidden&&document.querySelector(".checkout-book").hidden&&!document.querySelector(".checkout-back").hidden&&document.querySelector(".checkout-progress").textContent.startsWith("2 von 3")');
 assert.equal((await entries()).length,0);
 await change('.checkout-method','cash');await change('.checkout-received','100');await change('.checkout-note','Notiz bleibt erhalten');
 await toSelection();
 await check('Back retains articles and creates neither a charge nor a payment','document.querySelector(".checkout-form").dataset.step==="1"&&document.querySelectorAll(".checkout-new-items .checkout-selection-label input:checked").length===1&&curt.accounting_entries.length===0');
 await addItem();await toPayment();
 await check('Returning to payment retains method, received cash and note while recalculating change','document.querySelector(".checkout-method").value==="cash"&&document.querySelector(".checkout-received").value==="100"&&document.querySelector(".checkout-note").value==="Notiz bleibt erhalten"&&document.querySelector(".checkout-total").value.includes("76,00")&&document.querySelector(".checkout-change").textContent.includes("24,00")');
 await click('.checkout-cancel');assert.equal((await entries()).length,0);
 await reset();await start();
 await check('Cashier starts with customer and positions and keeps payment on a second page','!!document.querySelector(".checkout-form .registration_payment_buyer .ls-official-input")&&document.querySelector(".checkout-progress").textContent.startsWith("1 von 3")&&!document.querySelector(".checkout-next").hidden&&document.querySelector(".checkout-main").hidden&&document.querySelector(".checkout-book").hidden');
 await check('New articles only ask for article and quantity and use the customer selected above','!document.querySelector(".checkout-owner")&&document.querySelectorAll(".checkout-item-fields label").length===2&&document.querySelector(".checkout-articles-section").textContent.includes("oben ausgewählten Kunden")');
 await check('Cashier uses explicit booking and cancel actions','document.querySelector(".checkout-book").textContent==="Buchen"&&document.querySelector(".checkout-print").textContent==="Buchen & Drucken"&&document.querySelector(".checkout-cancel").textContent==="Abbrechen"');
 await addItem();
 await check('New articles default to immediate payment and the total appears below every group','(()=>{const list=document.querySelector(".checkout-position-list"),total=list.querySelector(".checkout-list-total");return document.querySelector(".checkout-new-items .checkout-selection-label input").checked&&total.value==="38,00"&&total.readOnly&&list.lastElementChild===total.closest("label")&&!list.querySelector(".checkout-partial")&&!list.querySelector(".checkout-item-payment")&&!list.querySelector(".checkout-debt-amount")&&curt.accounting_entries.length===0})()');
 await click('.checkout-cancel');assert.equal((await entries()).length,0);
 await check('Cancelling the cashier dialog creates no charges or payments','!document.querySelector(".accounting_checkout_dialog")');
 await check('Closing the cashier returns keyboard focus to its opener','document.activeElement.classList.contains("accounting_checkout_start")');
 await check('Closing the cashier removes its picker popups','!document.querySelector(".ls-official-options")');
 await start();
 await c.evaluate('(()=>{const input=document.querySelector(\'.checkout-subaccount\').closest(\'label\').querySelector(\'.ls-official-input\');input.focus();input.value=\'Ben\';input.dispatchEvent(new Event(\'input\',{bubbles:true}));})()');
 await check('Payer search uses the familiar grouped picker','[...document.querySelectorAll(".ls-official-options:not([hidden]) .ls-official-option:not(.ls-picker-create)")].filter(row=>!row.hidden&&row.textContent.includes("Ben")).length===1');
 await c.evaluate('[...document.querySelectorAll(".ls-official-options:not([hidden]) .ls-official-option:not(.ls-picker-create)")].find(row=>!row.hidden&&row.textContent.includes("Ben")).click()');
 await check('Choosing another payer updates the same dialog','document.querySelector(".checkout-subaccount").value==="player:902"&&document.querySelector(".registration_receipt_player").textContent==="Ben Kasse"');
 await click('.checkout-cancel');

 await start();await payFee();await change('.checkout-method','cash');await addItem();await payItem();await toPayment();
 await check('Adding selected positions updates the automatic received amount and booking state','document.querySelector(".checkout-received").value.replace(",",".")==="48.00"&&document.querySelector(".checkout-list-total").value==="48,00"&&!document.querySelector(".checkout-next").disabled');
 await click('.checkout-cancel');
 await start();await change('.checkout-item','balls');
 await check('Choosing an article enables Next before anything has been added or paid','!document.querySelector(".checkout-next").disabled&&curt.accounting_entries.length===0');
 await click('.checkout-next');
 await check('An unadded selected article is retained before booking anything','document.querySelector(".checkout-status").textContent.includes("Artikel hinzugefügt")&&document.querySelector(".checkout-new-items .checkout-selection-row").textContent.includes("Testbälle")');
 assert.equal((await entries()).length,0);await click('.checkout-cancel');

 await start();await addItem();await deferItem();await toPayment();
 await check('Deferred articles can be booked without selecting a payment method','document.querySelector(".checkout-payment-heading").textContent==="Artikel für später buchen"&&document.querySelector(".checkout-method").closest("label").hidden&&!document.querySelector(".checkout-method").required&&!document.querySelector(".checkout-next").disabled&&document.querySelector(".checkout-print").hidden');
 await finish();await wait('!document.querySelector(".accounting_checkout_dialog")');
 assert.equal((await entries()).length,1);assert.equal((await entries())[0].amount,38);assert.equal((await entries())[0].buyer_id,'901');
 await check('Unpaid article is booked exactly once without a payment','curt.accounting_entries.filter(e=>e.kind==="charge").length===1&&!curt.accounting_entries.some(e=>e.kind==="payment")');

 await reset();await start('club:club_Kassenverein');await addItem();await payItem();await payFee();
 await check('Selecting positions retains keyboard focus inside the modal','document.activeElement.matches("input[data-checkout-choice]")&&!!document.activeElement.closest(".accounting_checkout_dialog")');
 await check('Open positions use the familiar collapsible selection tree','document.querySelectorAll(".checkout-form .accounting_document_selection_group_header input[type=checkbox]").length>=2&&!!document.querySelector(".accounting_document_selection_toggle[aria-expanded]")');
 await toPayment();
 await check('Payment method requires an active choice','document.querySelector(".checkout-method").value===""&&document.querySelector(".checkout-book").disabled');
 await change('.checkout-method','cash');await change('.checkout-received','100');
 await check('Cash payment shows change without increasing the amount due','document.querySelector(".checkout-change").textContent.includes("52,00")&&document.querySelector(".checkout-total").value.includes("48,00")');
 await check('Total, payer and remaining balance are visible in the same form','document.querySelector(".registration_receipt_player").textContent==="Kassenverein"&&document.querySelector(".checkout-review").textContent.includes("48,00")&&document.querySelector(".checkout-summary summary").textContent.includes("10,00")');
 await check('Booking actions stay visible in a long payment form','(()=>{const box=document.querySelector(".checkout-actions").getBoundingClientRect();return box.top>=0&&box.bottom<=innerHeight})()');
 if(capture) await capture('kasse-zusammenfassung',true);
 await c.evaluate('window.__cashHold=true');await finish();
 await wait('!!window.__cashRelease');await c.evaluate('document.querySelector(".registration-payment-heading button").click()');
 await check('A pending save blocks booking, cancellation and header close','!!document.querySelector(".accounting_checkout_dialog")&&document.querySelector(".checkout-book").disabled&&document.querySelector(".checkout-cancel").disabled&&document.querySelector(".checkout-back").disabled');
 await c.evaluate('window.__cashHold=false;window.__cashRelease();window.__cashRelease=null');await wait('!document.querySelector(".accounting_checkout_dialog")');
 const booked=await entries();assert.equal(booked.length,2);assert.equal(booked.find(e=>e.kind==='payment').amount,48);assert.equal(booked.find(e=>e.kind==='payment').cash_change_cents,5200);
 await start('club:club_Kassenverein');
 await check('Cashier omits payment history and cancellation controls even after a payment was booked','!document.querySelector(".checkout-history")&&!document.querySelector(".accounting_checkout_dialog .registration_payment_history")&&!document.querySelector(".accounting_checkout_dialog").textContent.includes("Gebuchte Zahlungen")');
 await click('.checkout-cancel');

 await reset();
 const groupedCharges=[
  {id:'club-balls',kind:'charge',type:'item',item_id:'balls',buyer_type:'club',buyer_id:'club_Kassenverein',buyer_name:'Kassenverein',club:'Kassenverein',state:'Bremen',amount:114,unit_price:38,quantity:3,description:'Testbälle'},
  {id:'player-balls',kind:'charge',type:'item',item_id:'balls',buyer_type:'player',buyer_id:'902',player_id:'902',buyer_name:'Ben Kasse',player_name:'Ben Kasse',club:'Kassenverein',state:'Bremen',amount:38,unit_price:38,quantity:1,description:'Testbälle'},
 ];
 await app.db.tournaments.update_async({key:'preview'},{$push:{accounting_entries:{$each:groupedCharges}}});
 await c.evaluate(`curt.accounting_entries.push(...${JSON.stringify(groupedCharges)})`);await start('club:club_Kassenverein');
 await check('Outstanding headers group all accounts by article and show quantities','(()=>{const headers=[...document.querySelectorAll(".checkout-open-items .accounting_document_selection_group_header")].map(n=>n.textContent);return headers.length===2&&headers.some(t=>t.includes("Offen: 4 × Testbälle")&&t.includes("152,00"))&&headers.some(t=>t.includes("Offen: 2 × Meldegeld")&&t.includes("20,00"))})()');
 await c.evaluate('for(let i=0;i<2;i++) document.querySelectorAll(".checkout-open-items .accounting_document_selection_group_header input")[i].click()');
 await change('.checkout-method','card');
 assert.match(await c.evaluate('document.querySelector(".checkout-total").value'),/172,00/);
 if(capture) {await toSelection();await capture('kasse-artikelgruppen',true);await toPayment();}
 await finish();await wait('!document.querySelector(".accounting_checkout_dialog")');
 const groupedPayment=(await entries()).find(e=>e.kind==='payment');assert.equal(groupedPayment.amount,172);
 assert.equal(groupedPayment.payment_allocations.length,4);
 assert.deepEqual(groupedPayment.paid_position_ids.slice().sort(),['fee:901:901:main_draw','fee:902:901:main_draw','local:club-balls','local:player-balls'].sort());
 await start('club:club_Kassenverein');
 await check('Paid article groups disappear without affecting other accounts','!document.querySelector(".checkout-open-items input[data-position-id]")');
 await click('.checkout-cancel');

 await reset();
 const inherited=[
  {id:'club-open',kind:'charge',type:'other',buyer_type:'club',buyer_id:'club_Kassenverein',buyer_name:'Kassenverein',club:'Kassenverein',state:'Bremen',amount:12,unit_price:12,quantity:1,description:'Offene Vereinskosten'},
  {id:'state-open',kind:'charge',type:'other',buyer_type:'state',buyer_id:'state_Bremen',buyer_name:'Bremen',state:'Bremen',amount:8,unit_price:8,quantity:1,description:'Offene Verbandskosten'},
  {id:'unrelated-open',kind:'charge',type:'other',buyer_type:'player',buyer_id:'904',player_id:'904',buyer_name:'Fremdes Konto',club:'Fremder Verein',state:'Bremen',amount:5,unit_price:5,quantity:1,description:'Fremde Kosten'},
 ];
 await app.db.tournaments.update_async({key:'preview'},{$push:{accounting_entries:{$each:inherited}}});
 await c.evaluate(`curt.accounting_entries.push(...${JSON.stringify(inherited)})`);
 await start();
 await check('Own and parent debt groups share the article area and start collapsed','(()=>{const section=document.querySelector(\'.checkout-positions-section\');return !!section.querySelector(\'input[data-position-id="fee:901:901:main_draw"]\')&&!!section.querySelector(\'input[data-position-id="local:club-open"]\')&&!!section.querySelector(\'.checkout-item\')&&[...section.querySelectorAll(\'.checkout-open-items .accounting_document_selection_group_rows\')].every(row=>row.hidden)&&!section.querySelector(\'input[data-position-id="local:unrelated-open"]\')&&!section.querySelector(\'input[data-position-id="local:state-open"]\')})()');
 await choose('.checkout-customer','state:state_Bremen');await choose('.checkout-subaccount','player:901');
 await check('Selecting the association exposes its own open debt and related member accounts','!!document.querySelector(\'input[data-position-id="local:state-open"]\')&&!!document.querySelector(\'input[data-position-id="local:unrelated-open"]\')');
 await choose('.checkout-customer','club:club_Kassenverein');await choose('.checkout-subaccount','player:901');
 await payFee();
 await c.evaluate('(()=>{const input=document.querySelector(\'input[data-position-id="local:club-open"]\'),group=input.closest(".accounting_document_selection_group");if(group.querySelector(".accounting_document_selection_group_rows").hidden) group.querySelector(".accounting_document_selection_toggle").click();input.click();})()');
 await addItem('1','cones');await deferItem();await addItem();await change('.checkout-method','card');
 await check('Checked positions are paid in full and an unchecked new article stays open','document.querySelector(".checkout-total").value.includes("60,00")&&document.querySelectorAll(".checkout-new-items .checkout-selection-row").length===2&&!document.querySelector(".checkout-next").disabled&&document.querySelectorAll(".checkout-new-items .checkout-selection-label input:checked").length===1');
 if(capture) {await toSelection();await capture('kasse-offene-posten-und-artikel',true);await toPayment();}
 await finish();await wait('!document.querySelector(".accounting_checkout_dialog")');
 const mixed=await app.db.tournaments.findOne_async({key:'preview'}),mixedPayment=mixed.accounting_entries.find(e=>e.kind==='payment');
 assert.equal(mixedPayment.amount,60);assert.equal(mixed.accounting_entries.filter(e=>e.kind==='charge'&&e.checkout_request_id).length,2);
 const mixedView=require('../../../../bts/accounting_checkout').snapshot(mixed);
 assert.equal(mixedView.positions.find(p=>p.id==='local:club-open').open_cents,0);
 assert.equal(mixedView.positions.find(p=>p.id==='fee:901:901:main_draw').open_cents,0);
 assert.deepEqual(mixedView.positions.filter(p=>p.id.startsWith('local:checkout_')).map(p=>p.open_cents).sort((a,b)=>a-b),[0,500]);
 await check('Mixed checkout settles only the checked debt and leaves the deferred article unpaid','(()=>{const m=__cashRequests.find(m=>m.type==="registration_accounting_checkout");return m.selections.length===2&&m.items.length===2&&m.items[0].item_id==="cones"&&m.items[0].pay_amount==="0,00"&&m.items[1].item_id==="balls"&&m.items[1].pay_amount==="38,00"})()');
 await reset();
 const priorPartial=[
  {id:'partly-paid-balls',kind:'charge',type:'item',item_id:'balls',buyer_type:'club',buyer_id:'club_Kassenverein',buyer_name:'Kassenverein',club:'Kassenverein',state:'Bremen',amount:76,unit_price:38,quantity:2,description:'Testbälle'},
  {id:'previous-partial',kind:'payment',type:'other',buyer_type:'club',buyer_id:'club_Kassenverein',buyer_name:'Kassenverein',club:'Kassenverein',state:'Bremen',amount:38,payment_method:'card',payment_allocations:[{target_type:'open',amount:38,position_ids:['local:partly-paid-balls']}],paid_position_ids:['local:partly-paid-balls']},
 ];
 await app.db.tournaments.update_async({key:'preview'},{$push:{accounting_entries:{$each:priorPartial}}});await c.evaluate(`curt.accounting_entries.push(...${JSON.stringify(priorPartial)})`);
 await start('club:club_Kassenverein');
 await check('Existing partial payments remain visible without offering a partial amount editor','document.querySelector(".checkout-open-items").textContent.includes("Offen: 2 × Testbälle (teilweise bezahlt)")&&!document.querySelector(".checkout-partial")');
 await c.evaluate('(()=>{const group=document.querySelector(\'input[data-position-id="local:partly-paid-balls"]\').closest(".accounting_document_selection_group");group.querySelector(".accounting_document_selection_group_header input").click();})()');
 await change('.checkout-method','card');assert.match(await c.evaluate('document.querySelector(".checkout-total").value'),/38,00/);
 await finish();await wait('!document.querySelector(".accounting_checkout_dialog")');
 assert.equal((await entries()).find(e=>e.checkout_request_id&&e.kind==='payment').amount,38);

 await reset();await start();await payFee();await change('.checkout-method','card');
 await c.evaluate('window.__cashLose=true');await finish();await wait('!!document.querySelector(".checkout-retry")');
 assert.equal((await entries()).filter(e=>e.kind==='payment').length,1);
 await c.evaluate('[...document.querySelectorAll(".checkout-status button")].find(button=>button.textContent==="Später prüfen").click()');
 await c.evaluate('[...document.querySelectorAll(".accounting_checkout_start")].find(el=>el.getClientRects().length).click()');
 await check('A lost booking confirmation is recovered before starting a new customer','!!document.querySelector(".checkout-recover")&&!document.querySelector(".checkout-customer")');
 await click('.checkout-recover');await wait('!document.querySelector(".accounting_checkout_dialog")');
 assert.equal((await entries()).filter(e=>e.kind==='payment').length,1);
 assert.equal((await entries()).find(e=>e.kind==='payment').amount,10);
 await check('Recovery reuses the same request and clears its pending marker','!sessionStorage.getItem("bts.checkout.pending.preview")&&__cashRequests.filter(m=>m.type==="registration_accounting_checkout").length===2&&new Set(__cashRequests.filter(m=>m.type==="registration_accounting_checkout").map(m=>m.request_id)).size===1');

 await reset();await start('club:club_Kassenverein');await addItem();await payFee();await change('.checkout-method','invoice');
 await check('Payment methods are cash, card and invoice with an explicit initial choice','JSON.stringify([...document.querySelector(".checkout-method").options].map(option=>option.value))===JSON.stringify(["","cash","card","invoice"])');
 await check('Invoice completion leaves the amount open and offers invoice actions','document.querySelector(".checkout-book").hidden&&document.querySelector(".checkout-print").hidden&&document.querySelector(".checkout-payment-heading").textContent==="Auf Rechnung"&&document.querySelector(".checkout-summary summary").textContent.includes("58,00")&&document.querySelector(".accounting_payment_receipt_hint").textContent.includes("kein Zahlungseingang")');
 assert.equal((await app.db.tournaments.findOne_async({key:'preview'})).accounting_documents.length,0);
 if(capture) await capture('kasse-auf-rechnung',true);
 await finish();await wait('!document.querySelector(".accounting_checkout_dialog")');
 const billed=await app.db.tournaments.findOne_async({key:'preview'});assert.equal(billed.accounting_documents.length,1);assert.equal(billed.accounting_documents[0].document_type,'invoice');
 assert.equal(billed.accounting_documents[0].total,48);assert.equal(billed.accounting_documents[0].open_total,48);assert.equal(billed.accounting_documents[0].paid_total,0);
 assert.equal(billed.accounting_entries.length,1);assert.equal(billed.accounting_entries[0].kind,'charge');
 assert.equal(require('../../../../bts/accounting_cash').snapshot(billed).balance_cents,0);
 await check('Invoice is remembered in the existing documents menu without creating a payment','curt.accounting_documents.some(d=>d.document_type==="invoice"&&d.total===48)&&!curt.accounting_entries.some(e=>e.kind==="payment")');
 await start('club:club_Kassenverein');await payFee();await change('.checkout-method','invoice');await finish();
 await wait('document.querySelector(".checkout-status").textContent.includes("bereits auf Rechnung")');
 await check('Already invoiced positions are rejected without a duplicate invoice or charge','document.querySelector(".checkout-form").dataset.step==="3"&&curt.accounting_documents.length===1&&curt.accounting_entries.length===1');
 assert.equal((await app.db.tournaments.findOne_async({key:'preview'})).accounting_documents.length,1);await click('.checkout-cancel');

 await reset();await start();await payFee();await change('.checkout-method','invoice');await c.evaluate('window.__cashLose=true');await finish();await wait('!!document.querySelector(".checkout-retry")');
 assert.equal((await app.db.tournaments.findOne_async({key:'preview'})).accounting_documents.length,1);assert.equal((await entries()).length,0);
 await c.evaluate('[...document.querySelectorAll(".checkout-status button")].find(button=>button.textContent==="Später prüfen").click()');
 await c.evaluate('[...document.querySelectorAll(".accounting_checkout_start")].find(el=>el.getClientRects().length).click()');
 await wait('!!document.querySelector(".checkout-recover")');await click('.checkout-recover');await wait('!document.querySelector(".accounting_checkout_dialog")');
 await check('An invoice-only checkout recovers a lost response without creating a second invoice','curt.accounting_documents.length===1&&curt.accounting_documents[0].total===10&&!curt.accounting_entries.some(e=>e.kind==="payment")&&!sessionStorage.getItem("bts.checkout.pending.preview")');
 assert.equal((await app.db.tournaments.findOne_async({key:'preview'})).accounting_documents.length,1);

 await reset();await start();await addItem();await change('.checkout-method','invoice');await toSelection();await deferItem();await toPayment();
 await check('Deferring all articles after selecting invoice returns to a charge-only completion','document.querySelector(".checkout-payment-heading").textContent==="Artikel für später buchen"&&document.querySelector(".checkout-method").closest("label").hidden');
 await finish();await wait('!document.querySelector(".accounting_checkout_dialog")');
 assert.equal((await entries()).length,1);assert.equal((await entries())[0].kind,'charge');assert.equal((await app.db.tournaments.findOne_async({key:'preview'})).accounting_documents.length,0);

 await reset();await start();await addItem();await change('.checkout-method','invoice');
 await c.evaluate('window.__cashSavedPrint=btsPdfPrint.print;window.__cashInvoicePrint=null;btsPdfPrint.print=async(bytesPromise,options)=>{const bytes=await bytesPromise;window.__cashInvoicePrint={title:options.title,size:bytes.byteLength||bytes.length};}');
 await finish(true);await wait('!!window.__cashInvoicePrint');
 await check('Print on account generates the saved invoice PDF instead of a paid receipt','!document.querySelector(".accounting_checkout_dialog")&&__cashInvoicePrint.size>100&&curt.accounting_documents.length===1&&curt.accounting_documents[0].document_type==="invoice"&&!curt.accounting_entries.some(e=>e.kind==="payment")');
 await c.evaluate('btsPdfPrint.print=window.__cashSavedPrint');

 await reset();await start();await addItem();await payItem();await change('.checkout-method','card');
 await app.db.tournaments.update_async({key:'preview'},{$push:{accounting_entries:{id:'concurrent',kind:'charge',type:'other',buyer_type:'player',buyer_id:'902',player_id:'902',player_name:'Ben Kasse',club:'Kassenverein',state:'Bremen',amount:1,quantity:1,unit_price:1}}});
 await finish();await wait('!!document.querySelector(".checkout-refresh")');
 assert.equal((await entries()).length,1);
 await check('Concurrent ledger changes reject the whole checkout without partial article booking','document.querySelector(".checkout-status").textContent.includes("geändert")&&curt.accounting_entries.length===0');
 await click('.checkout-refresh');await wait('!document.querySelector(".checkout-refresh")');await click('.checkout-cancel');

 await reset();await start();await addItem();await payItem();await change('.checkout-method','card');
 await c.evaluate('window.__cashCaptureReceipt=true');await finish(true);await wait('__cashDocuments.length===1');
 await check('Receipt uses the selected purchased article and price instead of a generic payment','__cashDocuments[0].document.lines.some(line=>line.description==="Testbälle"&&line.quantity===1&&line.unit_price===38&&line.amount===38)&&!document.querySelector(".accounting_checkout_dialog")');
 assert.equal((await entries()).filter(e=>e.kind==='payment').length,1);
 await c.evaluate('[...document.querySelectorAll(".bts-confirm-dialog button")].find(button=>button.textContent==="Schließen"&&button.getClientRects().length)?.click()');
 await metrics(390,844);await reset();await start();await addItem();await payItem();await change('.checkout-method','card');
 await check('Cashier fits a narrow screen without horizontal scrolling','document.documentElement.scrollWidth<=innerWidth&&document.querySelector(".registration_payment_box").getBoundingClientRect().width<=innerWidth');
 await c.evaluate('document.querySelector(".checkout-cancel").focus();document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",bubbles:true,cancelable:true}))');
 await check('Keyboard focus stays in the cashier modal','document.activeElement===document.querySelector(".registration-payment-heading button")');
 if(capture) {await capture('kasse-zahlung-mobil',true);await toSelection();await capture('kasse-mobil',true);}
 await toDocument();
 await check('The PDF document and final actions fit a narrow screen','document.documentElement.scrollWidth<=innerWidth&&document.querySelector(".checkout-document-pages canvas").getBoundingClientRect().width<=innerWidth&&[...document.querySelectorAll(".checkout-actions button")].filter(b=>b.getClientRects().length).every(b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})');
 if(capture) await capture('kasse-dokumentvorschau-mobil',true);
 await change('.checkout-method','cash');await toDocument();await click('.checkout-book');
 await check('Cash entry and amount shortcuts fit a narrow screen and keyboard focus stays in the modal','document.documentElement.scrollWidth<=innerWidth&&document.querySelector(".checkout-cash-dialog").getBoundingClientRect().width<=innerWidth&&document.activeElement===document.querySelector(".checkout-cash-received")');
 if(capture) await capture('kasse-bar-betrag-mobil',true);
 await c.evaluate('document.querySelector(".checkout-cash-close").focus();document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",shiftKey:true,bubbles:true,cancelable:true}))');
 await check('Cash dialog traps keyboard focus on its visible controls','document.activeElement===document.querySelector(".checkout-cash-back")');
 await cashAmount('50');await click('.checkout-cash-confirm');
 if(capture) await capture('kasse-bar-uebergabe-mobil',true);
 await click('.checkout-cash-close');
 await click('.checkout-cancel');
};
