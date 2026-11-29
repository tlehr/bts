'use strict';
const assert=require('assert');
module.exports=async function({c,open,check,click,metrics,capture}) {
 await open(1366,768);
 await check('Buchhaltung is available from the board navigation',`!!document.querySelector('.leitstand-nav a[href$="/accounting"]')`);
 await c.evaluate(`curt.accounting_entries=[{id:'charge-qa',kind:'charge',buyer_type:'player',buyer_id:'1',player_id:'1',player_name:'Mia Becker',buyer_name:'Mia Becker',description:'Meldegeld',amount:15,created_at:'2026-11-07T10:00:00Z'}]`);
 await c.evaluate(`window.__accountingSend=send;window.send=(message,callback)=>message.type==='tournament_get'?setTimeout(()=>callback(null,{tournament:structuredClone(curt)}),0):__accountingSend(message,callback)`);
 await click('.leitstand-nav a[href$="/accounting"]');
 await check('Accounting opens as its own page with the shared navigation',`!!document.querySelector('.page-accounting .accounting_table')&&document.querySelector('.leitstand-nav [aria-current="page"]').getAttribute('href').endsWith('/accounting')&&document.querySelector('.board-page-title').textContent==='BTS – Buchhaltung'`);
 await check('Buyer, charge and receipt actions render',`document.querySelector('.accounting_table').textContent.includes('Mia Becker')&&['Zahlung','Artikel','Beleg'].every(label=>[...document.querySelectorAll('.registration_accounting_button')].some(button=>button.textContent===label))`);
 await check('Accounting separates the overview, accounts and configuration',`document.querySelectorAll('.accounting_summary_item').length===8&&!!document.querySelector('.accounting-accounts .accounting_filters')&&!!document.querySelector('.accounting-configuration .accounting_payment_settings')&&document.querySelector('#accounting-panel-income .accounting-accounts')!==null`);
 await check('Status rows have no zebra striping',`(()=>{const rows=[...document.querySelectorAll('.accounting_row_open')];return rows.length>1&&new Set(rows.map(row=>getComputedStyle(row).backgroundColor)).size===1})()`);
 await check('Save actions use petrol and card headings align left',`getComputedStyle(document.querySelector('.accounting_document_code_control button')).backgroundColor==='rgb(49, 91, 101)'&&[...document.querySelectorAll('.page-accounting h2')].every(heading=>getComputedStyle(heading).textAlign==='left')`);
 if(capture) await capture('buchhaltung-desktop',true);
 await check('Accounting opens with six horizontal tabs and overview',`[...document.querySelectorAll('.accounting-tabs button')].map(button=>button.textContent).join('|')==='Übersicht|Einnahmen|Ausgaben|Barkasse|Artikel|Layout'&&!document.querySelector('#accounting-panel-overview').hidden`);
 await click('#accounting-tab-items');
 await check('Articles have their own panel',`!document.querySelector('#accounting-panel-items').hidden&&document.querySelector('#accounting-panel-items').children.length>0&&document.querySelector('#accounting-panel-income').hidden`);
 await click('#accounting-tab-layout');
 await check('Layout contains billing settings and letterhead controls',`!document.querySelector('#accounting-panel-layout').hidden&&!!document.querySelector('#accounting-panel-layout .accounting-configuration')&&!!document.querySelector('#accounting-panel-layout .accounting_letterhead_layout_open')&&document.querySelector('#accounting-panel-overview').hidden`);
 await click('#accounting-tab-expenses');
 await check('Expenses offers expense entry',`!document.querySelector('#accounting-panel-expenses').hidden&&!!document.querySelector('#accounting-panel-expenses .accounting-expense-form')`);
 await click('#accounting-tab-income');
 await check('Income contains accounts and keeps other panels hidden',`!document.querySelector('#accounting-panel-income').hidden&&[...document.querySelectorAll('.accounting-tab-panel')].filter(panel=>!panel.hidden).length===1`);

 await c.evaluate(`crouting.on_change({ctype:'registration_accounting_entry',tournament_key:'preview',val:{entry:{id:'charge-qa2',kind:'charge',buyer_type:'player',buyer_id:'2',player_id:'2',player_name:'Finn Sommer',buyer_name:'Finn Sommer',description:'Artikel',amount:5,created_at:'2026-11-07T10:00:00Z'}}})`);
 await check('Live accounting changes refresh the dedicated page',`document.querySelector('.accounting_table').textContent.includes('Finn Sommer')&&document.querySelector('.leitstand-nav [aria-current="page"]').getAttribute('href').endsWith('/accounting')`);
 await c.evaluate(`const search=document.querySelector('.accounting_search');search.value='Becker';search.dispatchEvent(new Event('input',{bubbles:true}))`);
 await check('Account search filters the buyer list',`[...document.querySelectorAll('.accounting_tree_row')].filter(row=>!row.hidden&&getComputedStyle(row).display!=='none').some(row=>row.textContent.includes('Mia Becker'))`);
 await click('.leitstand-nav a[href$="/edit"]');
 await check('Settings remain reachable from accounting',`!!document.querySelector('.page-settings')&&!document.querySelector('.page-accounting')`);
 await click('.leitstand-nav a[href$="/accounting"]');
 await check('Accounting navigation survives disposing the settings page',`!!document.querySelector('.page-accounting')&&!!document.querySelector('.leitstand-nav [aria-current="page"][href$="/accounting"]')`);

 await c.evaluate(`curt.events.events.push({id:'payer-event',name:'Testdisziplin',fee:0,stages:[{id:1,entries:[{team:{players:[{btp_id:99,firstname:'Test',lastname:'Spieler',club:'Testverein',state:'Testverband'}]}}]}]})`);
 await c.evaluate(`(()=>{const search=document.querySelector('.accounting_search');search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.accounting_tree_none .registration_accounting_button').click()})()`);
 await check('Free income is an assignment option even without open positions',`!!document.querySelector('.accounting_payment_target_tree .accounting_free_income_toggle')&&document.querySelector('.accounting-free-fields').hidden&&!document.querySelector('.page-accounting .accounting_free_income_toggle')`);
 await click('.registration_payment_buyer .ls-official-toggle');
 await check('Payer picker groups clubs, states and players and offers an unknown person',`(()=>{const popup=document.querySelector('.ls-official-options:not([hidden])');return popup&&['Landesverbände','Vereine','Spieler','Unbekannte Person'].every(text=>popup.textContent.includes(text))})()`);
 await c.evaluate(`(()=>{const input=document.querySelector('.registration_payment_buyer .ls-official-input');input.value='Mia';input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
 await check('Payer search filters people by name',`(()=>{const rows=[...document.querySelectorAll('.ls-official-options:not([hidden]) .ls-official-option')].filter(row=>!row.hidden);return rows.length>0&&rows.every(row=>row.textContent.includes('Mia'))})()`);
 await c.evaluate(`(()=>{const input=document.querySelector('.registration_payment_buyer .ls-official-input');input.value='Unbekannte Person';input.dispatchEvent(new Event('input',{bubbles:true}));[...document.querySelectorAll('.ls-official-option')].find(row=>!row.hidden&&row.textContent==='Unbekannte Person').click()})()`);
 await check('Unknown payer can be selected without changing its account identity',`document.querySelector('.registration_payment_buyer .ls-official-input').value==='Unbekannte Person'`);
 await click('.accounting_free_income_toggle');
 await check('Selecting free income reveals its fields in the same payment dialog',`!document.querySelector('.accounting-free-fields').hidden&&document.querySelectorAll('.registration_payment_dialog').length===1&&document.querySelector('#registration-payment-title').textContent==='Zahlung annehmen'`);
 await check('Free income offers both booking actions',`[...document.querySelectorAll('.accounting_free_income_form button[type=submit]')].map(button=>button.textContent).join('|')==='Nur buchen|Buchen und Quittung drucken'`);
 await check('Payments start with an explicit payment-method choice and disabled booking actions',`(()=>{const form=document.querySelector('.registration_payment_form'),method=form.elements.payment_method;return method.required&&method.value===''&&method.selectedOptions[0].textContent==='Bitte wählen …'&&[...form.querySelectorAll('button[type=submit]')].every(button=>button.disabled)})()`);
 await c.evaluate(`(()=>{
  window.__freeIncomeMessages=[];
  const original=send;
  window.send=(message,callback)=>{
   if(message.type!=='registration_accounting_income')return original(message,callback);
   __freeIncomeMessages.push(message);
   const charge={...message.entry,id:'income-test',kind:'charge',type:'other',quantity:1,amount:12.5,unit_price:12.5};
   const ids=['local:'+charge.id];
   window.__finishFreeIncome=()=>callback(null,{entries:[charge,{...charge,id:'income-test-payment',kind:'payment',paid_position_ids:ids,payment_target_type:'open',payment_allocations:[{target_type:'open',position_ids:ids,amount:12.5}]}]});
  };
  const form=document.querySelector('.accounting_free_income_form');
  form.elements.payment_method.value='cash';form.elements.payment_method.dispatchEvent(new Event('change',{bubbles:true}));
  form.elements.description.value='Spende ohne Artikel';form.elements.amount.value='-2';form.requestSubmit();
 })()`);
 await check('Invalid free income stays unbooked',`__freeIncomeMessages.length===0&&document.querySelector('.accounting_free_income_status').textContent.includes('größer als null')`);
 await c.evaluate(`(()=>{const form=document.querySelector('.accounting_free_income_form');form.elements.amount.value='12,50';form.elements.amount.dispatchEvent(new Event('input',{bubbles:true}));form.elements.payment_method.value='';form.elements.payment_method.dispatchEvent(new Event('change',{bubbles:true}));form.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));})()`);
 await check('Clearing the payment method disables both actions and blocks direct submission of a valid amount',`__freeIncomeMessages.length===0&&[...document.querySelectorAll('.accounting_free_income_form button[type=submit]')].every(button=>button.disabled)&&document.querySelector('.accounting_free_income_status').textContent.includes('Zahlungsart auswählen')`);
 await c.evaluate(`(()=>{const method=document.querySelector('.accounting_free_income_form').elements.payment_method;method.value='card';method.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await check('Choosing a payment method enables both booking actions for a valid amount',`[...document.querySelectorAll('.accounting_free_income_form button[type=submit]')].every(button=>!button.disabled)`);
 await c.evaluate(`(()=>{const form=document.querySelector('.accounting_free_income_form');form.requestSubmit();form.dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));})()`);
 await check('Free income sends one request and preserves its description, payer and selected card payment',`__freeIncomeMessages.length===1&&__freeIncomeMessages[0].entry.description==='Spende ohne Artikel'&&__freeIncomeMessages[0].entry.buyer_type==='none'&&__freeIncomeMessages[0].entry.payment_method==='card'&&!!__freeIncomeMessages[0].request_id&&document.querySelector('.accounting_free_income_form button[type=submit]').disabled`);
 await c.evaluate('__finishFreeIncome()');
 await check('A free income is visible as paid with no remaining balance',`(()=>{const row=document.querySelector('.accounting_tree_none');return !document.querySelector('.accounting_free_income_form')&&row.textContent.includes('Spende ohne Artikel')&&row.classList.contains('accounting_row_done')&&row.querySelector('.accounting_open,.accounting_done')?.textContent.includes('0,00')})()`);

 await c.evaluate(`(()=>{document.querySelector('.accounting_tree_none .registration_accounting_button').click()})()`);
 await click('.accounting_free_income_toggle');
 await check('Each new payment requires a fresh payment-method choice',`document.querySelector('.registration_payment_form').elements.payment_method.value===''&&[...document.querySelectorAll('.registration_payment_form button[type=submit]')].every(button=>button.disabled)`);
 await c.evaluate(`(()=>{
  window.__receiptRequests=[];const original=send;
  window.send=(message,callback)=>{if(message.type==='registration_accounting_document'){__receiptRequests.push(message);window.__finishReceiptPrint=error=>callback(error,error?undefined:{document:{...message.document,id:'printed-receipt',document_number:'QU-PRINT-TEST'}});return;}return original(message,callback);};
  const form=document.querySelector('.accounting_free_income_form');form.elements.description.value='Spende mit Quittung';form.elements.amount.value='12,50';form.elements.amount.dispatchEvent(new Event('input',{bubbles:true}));form.elements.payment_method.value='transfer';form.elements.payment_method.dispatchEvent(new Event('change',{bubbles:true}));form.requestSubmit(form.querySelector('.accounting_book_print'));
  __finishFreeIncome();
 })()`);
 await check('Book and print creates a receipt for the newly saved payment',`__receiptRequests.length===1&&__receiptRequests[0].document.document_type==='receipt'&&__receiptRequests[0].document.payment_entry_id==='income-test-payment'&&__receiptRequests[0].document.lines[0].description==='Spende mit Quittung'&&!document.querySelector('.accounting_free_income_form')`);
 await require('./accounting-print-check')({c,check});

 await c.evaluate(`(()=>{const original=send;window.__normalPaymentMessages=[];window.send=(message,callback)=>{if(message.type==='registration_accounting_entry'){__normalPaymentMessages.push(message);window.__completeNormalPayment=()=>callback(null,{entry:{...message.entry,id:'normal-'+__normalPaymentMessages.length}});return;}return original(message,callback);};})()`);
 for(const [name,print] of [['Mia Becker',false],['Finn Sommer',true]]) {
  await c.evaluate(`(()=>{for(let i=0;i<3;i++)document.querySelectorAll('.accounting_tree_toggle[aria-expanded="false"]').forEach(button=>button.click());const row=[...document.querySelectorAll('.accounting_tree_row')].find(row=>row.textContent.includes(${JSON.stringify(name)})&&row.querySelector('.registration_accounting_button'));row.querySelector('.registration_accounting_button').click();})()`);
  await check('Existing open positions also require an explicit payment method for '+name,`document.querySelector('.registration_payment_form').elements.payment_method.value===''&&[...document.querySelectorAll('.registration_payment_form button[type=submit]')].every(button=>button.disabled)`);
  await c.evaluate(`(()=>{const form=document.querySelector('.registration_payment_form');window.__beforeFreeTotal=parseFloat(form.elements.total_amount.value.replaceAll('.','').replace(',','.'));form.querySelector('.accounting_free_income_toggle').click();form.elements.description.value='Zusatz';form.elements.amount.value='2,50';form.elements.amount.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await check('A free income adds to existing positions for '+name,`parseFloat(document.querySelector('.registration_payment_form').elements.total_amount.value.replaceAll('.','').replace(',','.'))===__beforeFreeTotal+2.5`);
  await click('.accounting_free_income_toggle');
  await check('Deselecting free income excludes and disables its fields for '+name,`(()=>{const form=document.querySelector('.registration_payment_form');return document.querySelector('.accounting-free-fields').hidden&&form.elements.description.disabled&&form.elements.amount.disabled&&parseFloat(form.elements.total_amount.value.replaceAll('.','').replace(',','.'))===__beforeFreeTotal})()`);
  await check('Payment total uses two decimal places and EUR for '+name,`document.querySelector('.registration_payment_form').elements.total_amount.value===(__beforeFreeTotal.toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})+' EUR')`);
  await check('Normal payment offers both actions for '+name,`[...document.querySelectorAll('.registration_payment_form button[type=submit]')].map(button=>button.textContent).join('|')==='Nur buchen|Buchen und Quittung drucken'`);
  await c.evaluate(`(()=>{const form=document.querySelector('.registration_payment_form');form.elements.payment_method.value=${JSON.stringify(print?'card':'cash')};form.elements.payment_method.dispatchEvent(new Event('change',{bubbles:true}));form.requestSubmit(form.querySelector(${JSON.stringify(print?'.accounting_book_print':'button[type=submit]')}));form.dispatchEvent(new Event('submit',{cancelable:true}));})()`);
  await check('Both actions are blocked while saving '+name,`[...document.querySelectorAll('.registration_payment_form button[type=submit]')].every(button=>button.disabled)&&__normalPaymentMessages.length===${print?2:1}`);
  await c.evaluate('__completeNormalPayment()');
  await check('Receipt generation matches selected payment action for '+name,`__receiptRequests.length===${print?2:1}&&!document.querySelector('.registration_payment_dialog')`);
 }
 await require('./accounting-receipt-check')({c,check,click,capture});
 await click('.leitstand-nav a[href$="/preview/"]');
 await check('The board remains reachable from accounting',`!!document.querySelector('.page-leitstand')&&!document.querySelector('.main_accounting')`);
 assert(!c.events.some(event=>event.method==='Runtime.exceptionThrown'),'No browser exceptions');
};
