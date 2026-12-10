'use strict';
module.exports=async function({c,open,check,click,metrics,capture}) {
 await open(1366,768);
 await click('.leitstand-nav a[href$="/accounting"]');
 await click('#accounting-tab-expenses');
 await check('Expense form is available',`!!document.querySelector('.accounting-expense-form')`);
 await c.evaluate(`(()=>{const form=document.querySelector('.accounting-expense-form');Object.assign(form.elements.description,{value:'Getränke Helfer'});form.elements.amount.value='12,50';form.elements.category.value='Verpflegung';form.elements.person.value='Mia Becker';form.requestSubmit();form.requestSubmit();})()`);
 await c.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();const timer=setInterval(()=>{if(document.querySelector('.accounting-expense-row')){clearInterval(timer);resolve();}else if(Date.now()-start>5000){clearInterval(timer);reject(new Error('Expense not saved'));}},30)})`);
 await check('Private expense is saved once and awaits reimbursement',`document.querySelectorAll('.accounting-expense-row').length===1&&document.querySelector('.accounting-expense-row').textContent.includes('12,50 EUR')&&document.querySelector('.accounting-expense-status').textContent==='Erstattung offen'`);
 await c.evaluate(`(()=>{const field=document.querySelector('.accounting-expense-row input[type=file]');const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),c=>c.charCodeAt(0));const transfer=new DataTransfer();transfer.items.add(new File([bytes],'Beleg.png',{type:'image/png'}));field.files=transfer.files;field.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await c.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();const timer=setInterval(()=>{if(document.querySelector('.accounting-expense-receipts a')){clearInterval(timer);resolve();}else if(Date.now()-start>5000){clearInterval(timer);reject(new Error('Receipt not saved'));}},30)})`);
 await check('Receipt is linked to its expense',`document.querySelector('.accounting-expense-receipts a').textContent==='Beleg.png'`);
 await c.evaluate(`document.querySelector('.accounting-expense-actions button').click()`);
 await c.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();const timer=setInterval(()=>{if(document.querySelector('.accounting-expense-status').textContent.startsWith('Erstattet')){clearInterval(timer);resolve();}else if(Date.now()-start>5000){clearInterval(timer);reject(new Error('Reimbursement not saved'));}},30)})`);
 await check('Reimbursement clears the outstanding amount',`document.querySelector('.accounting-expense-list').parentElement.textContent.includes('Noch zu erstatten: 0,00 EUR')`);
 for(const width of [1366,768,390,320]) {
  await metrics(width,768);
  await check('Expense page fits at '+width,`document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.accounting-expense-form input')].every(input=>input.getBoundingClientRect().right<=innerWidth)`);
 }
 await metrics(1366,900);if(capture) await capture('buchhaltung-ausgaben',true);
 await click('#accounting-tab-overview');
 await check('Overview includes expenses and reimbursement totals',`document.querySelector('#accounting-panel-overview').textContent.includes('Ausgaben')&&[...document.querySelectorAll('#accounting-panel-overview .accounting_summary_value')].some(node=>node.textContent==='12,50 EUR')`);
 await click('#accounting-tab-expenses');
 await c.evaluate(`(()=>{const form=document.querySelector('.accounting-expense-form');form.elements.funding.value='private_cash';form.elements.funding.dispatchEvent(new Event('change'));form.elements.description.value='Bälle';form.elements.amount.value='5,00';form.elements.category.value='Material';form.elements.person.value='Tim';form.elements.cash_date.value='2026-11-28';})()`);
 await check('Cash withdrawal requests a date and private payer',`(()=>{const form=document.querySelector('.accounting-expense-form');return form.elements.person.required&&form.elements.cash_date.required&&!form.elements.cash_date.closest('label').hidden})()`);
 await c.evaluate(`document.querySelector('.accounting-expense-form').requestSubmit()`);
 await c.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();const timer=setInterval(()=>{if(document.querySelectorAll('.accounting-expense-row').length===2){clearInterval(timer);resolve();}else if(Date.now()-start>5000){clearInterval(timer);reject(new Error('Cash expense not saved'));}},30)})`);
 await check('Cash withdrawal is paid and cannot be reimbursed again',`(()=>{const row=document.querySelector('.accounting-expense-row');return row.textContent.includes('aus Kasse entnommen am 28.11.2026')&&!row.textContent.includes('Als erstattet buchen')&&row.parentElement.parentElement.textContent.includes('Noch zu erstatten: 0,00 EUR')})()`);

 await click('#accounting-tab-overview');
 await c.evaluate(`window.__resultBeforeDeposit=[...document.querySelectorAll('.accounting_summary_item')].find(node=>node.textContent.includes('Einnahmen − Ausgaben')).querySelector('.accounting_summary_value').textContent`);
 await click('#accounting-tab-cash');
 await c.evaluate("(()=>{const f=document.querySelector('.cash-register .cash-form');f.closest('details').open=true;f.elements.amount.value='12,00';[...f.querySelectorAll('button')].find(b=>b.textContent==='Betrag zählen').click();})()");
 await c.evaluate("(()=>{const i=document.querySelector('[data-denomination=\"2000\"]');i.value=3;i.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.cash-count-form').requestSubmit();})()");
 await check('Counting transfers the amount without creating a booking or cash count', "!document.querySelector('.cash-count-dialog')&&document.querySelector('.cash-register .cash-form').elements.amount.value==='60,00'&&!document.querySelector('.cash-count-history details')&&!document.querySelector('.cash-ledger').textContent.includes('60,00 EUR')");
 await c.evaluate("(()=>{const f=document.querySelector('.cash-register .cash-form');[...f.querySelectorAll('button')].find(b=>b.textContent==='Betrag zählen').click();document.querySelector('.cash-count-heading button').click();})()");
 await check('Closing the counting dialog leaves the booking amount unchanged', "document.querySelector('.cash-register .cash-form').elements.amount.value==='60,00'");
 await c.evaluate(`(()=>{const form=document.querySelector('.cash-register .cash-form');form.closest('details').open=true;form.elements.kind.value='private_deposit';form.elements.kind.dispatchEvent(new Event('change'));form.elements.person.value='Mia';form.elements.amount.value='100,50';form.elements.reason.value='Wechselgeld';form.requestSubmit();form.requestSubmit();})()`);
 await c.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();const timer=setInterval(()=>{if(document.querySelector('.accounting-deposit-list article')){clearInterval(timer);resolve();}else if(Date.now()-start>5000){clearInterval(timer);reject(new Error('Deposit not saved'));}},30)})`);
 await check('Private deposit is booked once with person and amount',`document.querySelectorAll('.accounting-deposit-list article').length===1&&document.querySelector('.accounting-deposit-list').textContent.includes('Mia · 100,50 EUR')`);
 for(const width of [1366,390,320]) {
  await metrics(width,768);
  await check('Deposit form fits at '+width,`document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.cash-register .cash-form input')].every(input=>input.getBoundingClientRect().right<=innerWidth)`);
 }
 await click('#accounting-tab-overview');
 await check('Deposit is shown separately without changing the tournament result',`(()=>{const cards=[...document.querySelectorAll('.accounting_summary_item')];return cards.find(node=>node.textContent.includes('Private Kasseneinlagen')).textContent.includes('100,50 EUR')&&cards.find(node=>node.textContent.includes('Einnahmen − Ausgaben')).querySelector('.accounting_summary_value').textContent===__resultBeforeDeposit})()`);

 await check('Unreturned deposits contribute to open payouts',`[...document.querySelectorAll('.accounting_summary_item')].find(node=>node.textContent.includes('Offene Auszahlungen')).textContent.includes('100,50 EUR')`);
 await click('#accounting-tab-cash');
 await c.evaluate(`[...document.querySelectorAll('.accounting-deposit-list button')].find(button=>button.textContent==='Als zurückgezahlt buchen').click()`);
 await c.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();const timer=setInterval(()=>{if(document.querySelector('.accounting-deposit-list').textContent.includes('Zurückgezahlt am')){clearInterval(timer);resolve();}else if(Date.now()-start>5000){clearInterval(timer);reject(new Error('Return not saved'));}},30)})`);
 await check('Returned deposits no longer contribute to open payouts',`document.querySelector('.accounting-deposit-total').textContent.includes('Noch zurückzuzahlen: 0,00 EUR')&&[...document.querySelectorAll('.accounting_summary_item')].find(node=>node.textContent.includes('Offene Auszahlungen')).textContent.includes('0,00 EUR')`);


 await c.evaluate(`(()=>{const f=document.querySelector('.cash-register .cash-form');f.closest('details').open=true;f.elements.kind.value='withdrawal';f.elements.kind.dispatchEvent(new Event('change'));f.elements.amount.value='30,00';f.elements.person.value='Tim';f.elements.reason.value='Tresor Vereinsheim';f.requestSubmit();})()`);
 await c.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();const timer=setInterval(()=>{if(document.querySelector('.cash-ledger').textContent.includes('Tresor Vereinsheim')){clearInterval(timer);resolve();}else if(Date.now()-start>5000){clearInterval(timer);reject(new Error('Withdrawal not saved'));}},30)})`);
 await check('Safekeeping withdrawal reduces cash without becoming an expense', "document.querySelector('.cash-ledger').textContent.includes('-30,00 EUR')&&[...document.querySelectorAll('.accounting_summary_item')].find(n=>n.textContent.includes('Einnahmen − Ausgaben')).querySelector('.accounting_summary_value').textContent===__resultBeforeDeposit");
 await check('Cash page lists withdrawals and has no settlement tab',`document.querySelector('#accounting-panel-cash .cash-ledger').textContent.includes('Bälle')&&!document.querySelector('#accounting-tab-settlement')&&!document.querySelector('#accounting-panel-expenses .accounting-deposits')`);

 await metrics(1366,900);
 await c.evaluate("new Promise(r=>setTimeout(r,300))");
 await c.evaluate("[...document.querySelectorAll('.cash-toolbar button')].find(b=>b.textContent==='Geld zählen').click()");
 await check('Denomination dialog shows all euro coins and notes', "document.querySelector('.cash-count-dialog').open&&document.querySelectorAll('[data-denomination]').length===15");
 await c.evaluate(`(()=>{for(const [value,quantity] of [[2000,2],[200,3],[50,4],[1,5]]){const input=document.querySelector('[data-denomination="'+value+'"]');input.value=quantity;input.dispatchEvent(new Event('input',{bubbles:true}));}})()`);
 await check('Cash count arrows retain compact padding and readable chevrons', "(()=>{const b=document.querySelector('.cash-count-dialog .number-input-increase');return getComputedStyle(b).padding==='0px'&&getComputedStyle(b).minHeight==='0px'&&b.querySelector('svg[data-icon=down]').getBoundingClientRect().width===12})()");
 await c.evaluate("document.querySelector('[data-denomination=\"2000\"]').parentElement.querySelector('.number-input-increase').click()");
 await check('Up arrow increases quantity and total', "document.querySelector('.cash-count-total').textContent==='Gezählt: 68,05 EUR'");
 await c.evaluate("document.querySelector('[data-denomination=\"2000\"]').parentElement.querySelector('.number-input-decrease').click()");
 await check('Cash total is calculated exactly and uses EUR', "document.querySelector('.cash-count-total').textContent==='Gezählt: 48,05 EUR'");
 for(const width of [1366,390,320]) {
  await metrics(width,900);
  await check('Cash count dialog fits at '+width, "[...document.querySelectorAll('.cash-count-dialog input')].every(e=>e.getBoundingClientRect().right<=innerWidth)&&document.querySelector('.cash-count-dialog').scrollWidth<=document.querySelector('.cash-count-dialog').clientWidth");
 }
 await metrics(1366,900);if(capture) await capture('buchhaltung-geld-zaehlen',true);
 await c.evaluate("(()=>{const f=document.querySelector('.cash-count-form');f.elements.person.value='Mia';f.requestSubmit();})()");
 await c.evaluate(`new Promise((resolve,reject)=>{const start=Date.now();const timer=setInterval(()=>{if(!document.querySelector('.cash-count-dialog')){clearInterval(timer);resolve();}else if(Date.now()-start>5000){clearInterval(timer);reject(new Error('Count not saved: '+document.querySelector('.cash-count-form [role=status]').textContent));}},30)})`);
 await check('Saved cash count retains denomination breakdown', "document.querySelector('.cash-count-history').textContent.includes('48,05 EUR')&&document.querySelector('.cash-count-history').textContent.includes('0,01 EUR × 5')");

 await click('#accounting-tab-expenses');
 await c.evaluate(`(async()=>{
  window.__expenseCashBefore=await(await fetch('/h/preview/accounting/cash')).json();
  const form=document.querySelector('.accounting-expense-form');
  form.elements.funding.value='cash';form.elements.funding.dispatchEvent(new Event('change'));
  form.elements.description.value='Referee Tagegeld';form.elements.amount.value='30,00';form.elements.category.value='Schiedsrichter';form.elements.person.value='';
 })()`);
 await check('Direct cash payout is offered without requiring a private payer or reimbursement date', String.raw`(()=>{const form=document.querySelector('.accounting-expense-form');return form.elements.funding.selectedOptions[0].textContent==='Aus Barkasse ausgezahlt'&&!form.elements.person.required&&form.elements.person.closest('label').textContent==='Empfänger (optional)'&&!form.elements.cash_date.required&&form.elements.cash_date.closest('label').hidden&&form.checkValidity()})()`);
 await c.evaluate(String.raw`document.querySelector('.accounting-expense-form').requestSubmit();document.querySelector('.accounting-expense-form').requestSubmit()`);
 await c.evaluate(String.raw`(async()=>{for(let i=0;i<150;i++){const row=document.querySelector('.accounting-expense-list .accounting-expense-row');if(row?.textContent.includes('Referee Tagegeld')&&row.querySelector('.accounting-expense-status').textContent==='Aus Barkasse ausgezahlt')return;await new Promise(r=>setTimeout(r,20));}throw new Error('Direct cash payout not saved');})()`);
 await check('Direct cash payout is paid immediately and has no reimbursement action', String.raw`(()=>{const row=document.querySelector('.accounting-expense-list .accounting-expense-row');return document.querySelectorAll('.accounting-expense-list .accounting-expense-row').length===3&&row.textContent.includes('30,00 EUR')&&!row.textContent.includes('Als erstattet buchen')&&row.parentElement.parentElement.textContent.includes('Noch zu erstatten: 0,00 EUR')})()`);
 await c.evaluate(String.raw`(async()=>{window.__expenseCashAfter=await(await fetch('/h/preview/accounting/cash')).json();})()`);
 await check('Saving the expense reduces cash exactly once without an unresolved classification or manual withdrawal', String.raw`__expenseCashAfter.balance_cents===__expenseCashBefore.balance_cents-3000&&__expenseCashAfter.unresolved.length===__expenseCashBefore.unresolved.length&&__expenseCashAfter.movements.filter(row=>row.description==='Referee Tagegeld').length===1&&__expenseCashAfter.movements.find(row=>row.description==='Referee Tagegeld').amount_cents===-3000`);
 await c.evaluate(`(()=>{
  const create=URL.createObjectURL,click=HTMLAnchorElement.prototype.click;
  try {
   URL.createObjectURL=blob=>{window.__expenseCashCsv=blob.text();return create.call(URL,blob);};HTMLAnchorElement.prototype.click=()=>{};
   [...document.querySelectorAll('#accounting-panel-expenses button')].find(button=>button.textContent==='Ausgaben als CSV').click();
  } finally {URL.createObjectURL=create;HTMLAnchorElement.prototype.click=click;}
 })()`);
 await check('Expense CSV identifies the direct cash payout explicitly', String.raw`(await __expenseCashCsv).includes('"Referee Tagegeld";"Schiedsrichter";"30,00";"";"Aus Barkasse ausgezahlt"')`);
 for(const width of [1366,390,320]) {
  await metrics(width,768);
  await check('Direct cash payout fits at '+width, String.raw`document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.accounting-expense-form select')].every(input=>input.getBoundingClientRect().right<=innerWidth)`);
 }
 await metrics(1366,900);if(capture) await capture('buchhaltung-barkassenausgabe',true);
 await click('#accounting-tab-cash');
 await c.evaluate(String.raw`(async()=>{for(let i=0;i<150;i++){if(document.querySelector('.cash-ledger').textContent.includes('Referee Tagegeld'))return;await new Promise(r=>setTimeout(r,20));}throw new Error('Cash ledger did not refresh after expense');})()`);
 await check('The cash ledger automatically shows the direct payout', String.raw`document.querySelector('.cash-ledger').textContent.includes('Referee Tagegeld')&&document.querySelector('.cash-ledger').textContent.includes('-30,00 EUR')`);
 await click('#accounting-tab-expenses');
 await c.evaluate(String.raw`(()=>{[...document.querySelector('.accounting-expense-list .accounting-expense-row').querySelectorAll('button')].find(button=>button.textContent==='Stornieren').click();const field=document.querySelector('.bts-confirm-dialog input');field.value='Falscher Betrag';field.dispatchEvent(new Event('input'));document.querySelector('.bts-confirm-accept').click();})()`);
 await c.evaluate(String.raw`(async()=>{for(let i=0;i<150;i++){if(document.querySelector('.accounting-expense-status').textContent==='Storniert: Falscher Betrag')return;await new Promise(r=>setTimeout(r,20));}throw new Error('Cash payout cancellation not saved');})()`);
 await check('Cancelling the payout restores the cash balance without an extra booking', String.raw`(await(await fetch('/h/preview/accounting/cash')).json()).balance_cents===__expenseCashBefore.balance_cents`);

};
