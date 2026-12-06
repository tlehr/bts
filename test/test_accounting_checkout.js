'use strict';
const assert=require('assert');
const database=require('../bts/database');
const checkout=require('../bts/accounting_checkout');
const cash=require('../bts/accounting_cash');
const manager=require('../bts/btp_manager');
const cancel=require('../bts/payment_cancel');
const {EventEmitter}=require('events');
const admin=require('../bts/admin');

function throughWebSocket(app,message) {
 return new Promise(resolve=>{
  const ws=new EventEmitter();ws.readyState=1;
  ws.send=bytes=>{const reply=JSON.parse(bytes);ws.emit('close');resolve(reply);};
  require('../bts/wshandler').handle({on_connect(){},on_close(){},handle_registration_accounting_checkout:admin.handle_registration_accounting_checkout},app,ws);
  ws.emit('message',JSON.stringify({type:'registration_accounting_checkout',rid:7,...message}));
 });
}

describe('Atomic cashier checkout',function() {
 let app,send,transfers;
 const fixture=()=>({key:'test',accounting_items:[{id:'balls',name:'Bälle',unit_price:38,sale_unit:'Rolle',input_type:'quantity',active:true}],
  events:{events:[{id:1,name:'HE',fee:10,stages:[{stage_type:1,entries:[{team:{players:[{btp_id:1,name:'Ada',club:'Verein A',state:'Bremen'}]}},{team:{players:[{btp_id:2,name:'Ben',club:'Verein A',state:'Bremen'}]}}]}]}]},accounting_entries:[],accounting_documents:[]});
 const tournament=()=>app.db.tournaments.findOne_async({key:'test'});
 const quote=async()=>checkout.snapshot(await tournament());
 async function request(extra={}) {
  return {tournament_key:'test',request_id:'cashier_0123456789',revision:(await quote()).revision,payer_key:'player:1',items:[],selections:[],payment_method:'',...extra};
 }
 beforeEach(async()=>{
  app={db:await database.init_test(),clock:{now_ms:()=>1796120000000}};transfers=[];
  await new Promise((resolve,reject)=>app.db.tournaments.insert(fixture(),error=>error?reject(error):resolve()));
  send=manager.update_payments;manager.update_payments=(...values)=>transfers.push(values);
 });
 afterEach(()=>{manager.update_payments=send;});
 it('prepares people, clubs, associations and unpaid fees without booking anything',async()=>{
  const before=JSON.stringify(await tournament()),view=await quote();
  assert(view.customers.some(c=>c.key==='player:1'));
  assert(view.customers.some(c=>c.key==='club:club_Verein_A'));
  assert(view.customers.some(c=>c.key==='state:state_Bremen'));
  assert.equal(view.positions.reduce((sum,p)=>sum+p.open_cents,0),2000);
  assert.equal(JSON.stringify(await tournament()),before);
 });
 for(const method of ['cash','card','invoice','']) it('previews '+(method||'deferred articles')+' using booking validation without writing or syncing',async()=>{
  const before=JSON.stringify(await tournament()),msg=await request({payment_method:method,
   items:[{item_id:'balls',quantity:2,owner_key:'player:1',pay_amount:method?76:0}],tendered:100});
  const update=app.db.tournaments.update_async;
  app.db.tournaments.update_async=async()=>{throw new Error('Preview must never write');};
  let preview;
  try {preview=await checkout.preview(app,msg);} finally {app.db.tournaments.update_async=update;}
  assert.equal(preview.customer.buyer_name,'Ada');assert(preview.receipt_number.startsWith('QU-'));
  assert.equal(preview.entries.filter(e=>e.kind==='charge')[0].amount,76);
  if(method==='invoice') {assert.equal(preview.invoice.total,76);assert.equal(preview.payment,undefined);}
  else if(method) {assert.equal(preview.payment.amount,76);assert.equal(preview.receipt_lines[0].quantity,2);}
  else assert.equal(preview.payment,undefined);
  assert.equal(JSON.stringify(await tournament()),before);assert.equal(transfers.length,0);
  const saved=await checkout.book(app,msg);
  assert.deepEqual(saved.entries.map(e=>[e.id,e.kind,e.amount]),preview.entries.map(e=>[e.id,e.kind,e.amount]));
  if(saved.invoice) {assert.equal(saved.invoice.document_number,preview.invoice.document_number);assert.deepEqual(saved.invoice.lines,preview.invoice.lines);}
 });
 it('does not save draft subaccounts or reserve invoice numbers while previewing',async()=>{
  const key='player:local_draft_'+'a'.repeat(32),msg=await request({payer_key:key,parent_key:'club:club_Verein_A',
   new_subaccounts:[{key,name:'Neue Person',parent_key:'club:club_Verein_A'}],payment_method:'invoice',
   items:[{item_id:'balls',quantity:1,owner_key:key,pay_amount:38}]});
  const before=JSON.stringify(await tournament()),first=await checkout.preview(app,msg),second=await checkout.preview(app,msg);
  assert.equal(first.invoice.document_number,second.invoice.document_number);assert.equal(first.invoice.buyer_name,'Neue Person');
  assert.equal(JSON.stringify(await tournament()),before);assert.equal(transfers.length,0);
 });
 it('rejects stale booking after a successful preview without saving any of its entries',async()=>{
  const msg=await request({payment_method:'card',items:[{item_id:'balls',quantity:1,owner_key:'player:1',pay_amount:38}]});
  await checkout.preview(app,msg);
  await app.db.tournaments.update_async({key:'test'},{$set:{accounting_items:[]}});
  await assert.rejects(checkout.book(app,msg),error=>error.code==='CHECKOUT_STALE');
  assert.equal((await tournament()).accounting_entries.length,0);assert.equal(transfers.length,0);
 });
 it('books articles for later without a payment method or cash movement',async()=>{
  const result=await checkout.book(app,await request({items:[{item_id:'balls',quantity:2,owner_key:'club:club_Verein_A',pay_amount:0}]}));
  assert.equal(result.entries.length,1);assert.equal(result.payment,undefined);
  assert.equal(result.entries[0].amount,76);assert.equal(result.entries[0].buyer_type,'club');
  assert.equal(cash.snapshot(await tournament()).balance_cents,0);assert.equal(transfers.length,0);
 });
 it('creates an invoice and new charges atomically without receiving money or notifying BTP',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$set:{accounting_payment_recipient:'Testverband',accounting_payment_iban:'TEST-IBAN',accounting_invoice_due_days:3}});
  const result=await checkout.book(app,await request({payer_key:'club:club_Verein_A',payment_method:'invoice',note:'Bitte beachten',
   selections:[{position_id:'fee:1:1:main_draw',amount:10}],items:[{item_id:'balls',quantity:1,owner_key:'player:1',pay_amount:38},{item_id:'balls',quantity:1,owner_key:'player:2',pay_amount:0}]}));
  assert.equal(result.entries.length,2);assert.equal(result.payment,undefined);
  assert.equal(result.invoice.document_type,'invoice');assert.equal(result.invoice.total,48);assert.equal(result.invoice.open_total,48);assert.equal(result.invoice.paid_total,0);
  assert.equal(result.invoice.buyer_id,'club_Verein_A');assert.equal(result.invoice.payment_recipient,'Testverband');assert.equal(result.invoice.payment_iban,'TEST-IBAN');
  assert.equal(Date.parse(result.invoice.due_at)-Date.parse(result.invoice.issued_at),3*86400000);
  assert(result.invoice.note.includes('Bitte beachten'));assert.equal(result.invoice.lines.length,2);
  assert(result.invoice.lines.some(line=>line.description==='Bälle'&&line.unit_price===38&&line.quantity===1));
  const t=await tournament();assert.equal(t.accounting_documents.length,1);assert.equal(cash.snapshot(t).balance_cents,0);assert.equal(transfers.length,0);
  assert.equal((await quote()).positions.reduce((sum,p)=>sum+p.open_cents,0),9600);
 });
 it('replays an invoice-only checkout exactly once, including concurrent and lost responses',async()=>{
  const msg=await request({payment_method:'invoice',selections:[{position_id:'fee:1:1:main_draw',amount:10}]});
  const [first,second]=await Promise.all([checkout.book(app,msg),checkout.book(app,msg)]);
  assert.deepEqual(first,second);assert.deepEqual(await checkout.book(app,msg),first);
  assert.equal(first.entries.length,0);assert.equal((await tournament()).accounting_documents.length,1);
  assert.equal((await tournament()).accounting_entries.length,0);assert.equal(transfers.length,0);
  await assert.rejects(checkout.book(app,{...msg,payment_method:'card'}),/Buchungskennung/);
  await assert.rejects(checkout.book(app,await request({request_id:'cashier_second012345',payment_method:'invoice',selections:msg.selections,items:[{item_id:'balls',quantity:1,owner_key:'player:1',pay_amount:38}]})),/bereits auf Rechnung/);
  assert.equal((await tournament()).accounting_entries.length,0);
 });
 it('rolls back both invoice and charges if the database write fails',async()=>{
  const msg=await request({payment_method:'invoice',items:[{item_id:'balls',quantity:1,owner_key:'player:1',pay_amount:38}]}),update=app.db.tournaments.update_async;
  app.db.tournaments.update_async=async()=>{throw new Error('test unavailable');};
  await assert.rejects(checkout.book(app,msg),/test unavailable/);app.db.tournaments.update_async=update;
  const t=await tournament();assert.equal(t.accounting_documents.length,0);assert.equal(t.accounting_entries.length,0);
 });
 it('rejects invoicing only part of a selected position or nothing at all',async()=>{
  await assert.rejects(checkout.book(app,await request({payment_method:'invoice',selections:[{position_id:'fee:1:1:main_draw',amount:5}]})),/vollständigen offenen Betrag/);
  await assert.rejects(checkout.book(app,await request({payment_method:'invoice',items:[{item_id:'balls',quantity:1,owner_key:'player:1',pay_amount:0}]})),/Posten für die Rechnung/);
  assert.equal((await tournament()).accounting_documents.length,0);assert.equal((await tournament()).accounting_entries.length,0);
 });
 it('allows the whole remaining balance of an earlier partial payment to be invoiced',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$push:{accounting_entries:{id:'partial',kind:'payment',buyer_type:'player',buyer_id:'1',amount:5,payment_allocations:[{target_type:'open',amount:5,position_ids:['fee:1:1:main_draw']}]}}});
  const result=await checkout.book(app,await request({payment_method:'invoice',selections:[{position_id:'fee:1:1:main_draw',amount:5}]}));
  assert.equal(result.invoice.total,5);assert.equal(result.invoice.lines[0].amount,5);assert(result.invoice.lines[0].description.startsWith('Restbetrag:'));
 });
 it('settles an invoice later through a real card payment with its original allocations',async()=>{
  const invoice=await checkout.book(app,await request({payment_method:'invoice',selections:[{position_id:'fee:1:1:main_draw',amount:10}]}));
  const paid=await checkout.book(app,await request({request_id:'cashier_second012345',payment_method:'card',selections:[{position_id:'fee:1:1:main_draw',amount:10}]}));
  assert.equal(paid.payment.amount,10);assert.equal(paid.payment.payment_allocations[0].invoice_id,invoice.invoice.id);
  assert.equal(paid.payment.payment_allocations[0].target_type,'invoice');assert.equal((await quote()).positions.find(p=>p.id==='fee:1:1:main_draw').open_cents,0);
  assert.equal((await tournament()).accounting_documents.length,1);assert.equal(transfers.length,1);
 });
 it('rejects stale invoice settings before any journal or invoice is created',async()=>{
  const msg=await request({payment_method:'invoice',selections:[{position_id:'fee:1:1:main_draw',amount:10}]});
  await app.db.tournaments.update_async({key:'test'},{$set:{accounting_payment_iban:'changed'}});
  await assert.rejects(checkout.book(app,msg),error=>error.code==='CHECKOUT_STALE');assert.equal((await tournament()).accounting_documents.length,0);
 });
 it('books consolidated whole units of a yes/no article and rejects fractional units',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_items.0.input_type':'yesno'}});
  await assert.rejects(checkout.book(app,await request({items:[{item_id:'balls',quantity:1.5,owner_key:'player:1',pay_amount:0}]})),/Artikelmenge/);
  const result=await checkout.book(app,await request({payment_method:'card',items:[{item_id:'balls',quantity:2,owner_key:'player:1',pay_amount:38}]}));
  assert.equal(result.entries.find(e=>e.kind==='charge').quantity,2);
  assert.equal(result.entries.find(e=>e.kind==='charge').amount,76);assert.equal(result.payment.amount,38);
  assert.equal((await quote()).positions.find(p=>p.id.startsWith('local:')).open_cents,3800);
 });
 const draftKey='player:local_draft_0123456789abcdef0123456789abcdef';
 function newCustomer(parent='club:club_Verein_A',name='Neue Person') {
  return {payer_key:draftKey,parent_key:parent,new_subaccounts:[{key:draftKey,parent_key:parent,name}],
   items:[{item_id:'balls',quantity:1,owner_key:draftKey,pay_amount:0}]};
 }
 it('persists a new customer with an invoice-only checkout and returns it on replay',async()=>{
  const msg=await request({...newCustomer(),items:[],payment_method:'invoice',selections:[{position_id:'fee:1:1:main_draw',amount:10}]}),result=await checkout.book(app,msg);
  const t=await tournament();assert.equal(t.accounting_entries.length,0);assert.equal(t.accounting_subaccounts.length,1);
  assert.equal(result.invoice.buyer_id,t.accounting_subaccounts[0].id);assert.deepEqual(result.invoice.checkout_customers,t.accounting_subaccounts);
  assert.deepEqual(await checkout.book(app,msg),result);assert.equal((await tournament()).accounting_documents.length,1);
 });
 it('creates a reusable club subaccount once and retains it after its last charge is removed',async()=>{
  const msg=await request(newCustomer()),[result,retried]=await Promise.all([checkout.book(app,msg),checkout.book(app,msg)]),t=await tournament();
  assert.deepEqual(result,retried);
  assert.equal(t.accounting_subaccounts.length,1);
  const account=t.accounting_subaccounts[0];
  assert.equal(account.name,'Neue Person');assert.equal(account.parent_key,'club:club_Verein_A');
  assert.equal(result.entries[0].buyer_id,account.id);assert.equal(result.entries[0].club,'Verein A');
  assert.equal((await quote()).customers.find(c=>c.id===account.id).parent_key,account.parent_key);
  assert.deepEqual(await checkout.book(app,msg),result);assert.equal((await tournament()).accounting_subaccounts.length,1);
  await app.db.tournaments.update_async({key:'test'},{$set:{accounting_entries:[]}});
  assert((await quote()).customers.some(c=>c.id===account.id),'the account survives removal of its last charge');
 });
 it('creates association subaccounts without assigning them to a member club or sending them to BTP',async()=>{
  const result=await checkout.book(app,await request({...newCustomer('state:state_Bremen'),payment_method:'card',
   items:[{item_id:'balls',quantity:1,owner_key:draftKey,pay_amount:38}]}));
  assert.equal(result.payment.club,'');assert.equal(result.payment.state,'Bremen');
  assert.equal(result.payment.btp_payment_transfers.length,0);assert.equal(transfers.length,0);
  assert.equal((await tournament()).accounting_subaccounts[0].parent_type,'state');
  assert.equal((await quote()).positions.find(p=>p.id.startsWith('local:')).open_cents,0);
 });
 it('reuses an existing person instead of creating duplicates with whitespace or case differences',async()=>{
  const result=await checkout.book(app,await request(newCustomer('club:club_Verein_A','  ADA  ')));
  assert.equal(result.entries[0].buyer_id,'1');assert.equal((await tournament()).accounting_subaccounts,undefined);
  await checkout.book(app,await request({...newCustomer(),request_id:'cashier_second012345'}));
  await checkout.book(app,await request({...newCustomer('club:club_Verein_A','  neue   PERSON '),request_id:'cashier_third0123456'}));
  assert.equal((await tournament()).accounting_subaccounts.length,1);
 });
 it('keeps equally named people under different parents separate',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$push:{accounting_entries:{id:'other-club',kind:'charge',type:'other',buyer_type:'club',buyer_id:'club_Anderer_Verein',buyer_name:'Anderer Verein',club:'Anderer Verein',state:'Bremen',amount:1}}});
  await checkout.book(app,await request(newCustomer()));
  await checkout.book(app,await request({...newCustomer('club:club_Anderer_Verein'),request_id:'cashier_second012345'}));
  const records=(await tournament()).accounting_subaccounts;assert.equal(records.length,2);
  assert.notEqual(records[0].id,records[1].id);assert.notEqual(records[0].parent_key,records[1].parent_key);
  assert.equal((await quote()).customers.filter(c=>c.name==='Neue Person').length,2);
  await assert.rejects(checkout.book(app,await request({...newCustomer('state:state_Bremen'),request_id:'cashier_third0123456'})),/Mehrere Personen/);
  await assert.rejects(checkout.book(app,await request({request_id:'cashier_fourth012345',payer_key:'player:1',parent_key:'club:club_Anderer_Verein',items:[{item_id:'balls',quantity:1,owner_key:'player:1',pay_amount:0}]})),/gehört nicht/);
 });
 it('rejects invalid names, parents, mismatched memberships and malformed drafts without writing',async()=>{
  const before=JSON.stringify(await tournament());
  for(const extra of [newCustomer('player:1'),newCustomer('club:missing'),newCustomer('club:club_Verein_A',' '),newCustomer('club:club_Verein_A','x'.repeat(201)),
   newCustomer('club:club_Verein_A','Bad\nName'),{...newCustomer(),new_subaccounts:{}},
   {payer_key:'player:1',parent_key:'club:missing',items:[{item_id:'balls',quantity:1,owner_key:'player:1',pay_amount:0}]}]) {
   await assert.rejects(checkout.book(app,await request(extra)),error=>error.code==='CHECKOUT_REJECTED');
  }
  assert.equal(JSON.stringify(await tournament()),before);
 });
 it('does not save new subaccounts when booking is rejected or the database write fails',async()=>{
  await assert.rejects(checkout.book(app,await request({...newCustomer(),items:[]})),/Artikel/);
  const update=app.db.tournaments.update_async;app.db.tournaments.update_async=async()=>{throw new Error('test database unavailable');};
  await assert.rejects(checkout.book(app,await request(newCustomer())),/database unavailable/);
  app.db.tournaments.update_async=update;assert.equal((await tournament()).accounting_subaccounts,undefined);
 });
 it('lets only one competing creation commit and makes the other refresh before reuse',async()=>{
  const msg=await request(newCustomer());
  const outcomes=await Promise.allSettled([checkout.book(app,msg),checkout.book(app,{...msg,request_id:'cashier_second012345'})]);
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(outcomes.filter(r=>r.reason?.code==='CHECKOUT_STALE').length,1);
  assert.equal((await tournament()).accounting_subaccounts.length,1);
 });
 it('atomically books new articles and selected old debt with a different payer and correct change',async()=>{
  const result=await checkout.book(app,await request({payer_key:'club:club_Verein_A',payment_method:'cash',tendered:'100',
   items:[{item_id:'balls',quantity:1,owner_key:'club:club_Verein_A',pay_amount:'38'}],
   selections:[{position_id:'fee:1:1:main_draw',amount:'10'}]}));
  assert.equal(result.entries.length,2);assert.equal(result.payment.amount,48);
  assert.equal(result.payment.cash_received_cents,10000);assert.equal(result.payment.cash_change_cents,5200);
  assert.equal(result.entries[0].buyer_id,'club_Verein_A');
  assert.equal(result.payment.btp_payment_transfers.length,1);
  assert.equal(result.payment.btp_payment_transfers[0].amount,10,'club-owned goods must not be sent as player fees');
  assert.equal(cash.snapshot(await tournament()).balance_cents,4800);
  assert.equal((await quote()).positions.find(p=>p.id==='fee:1:1:main_draw').open_cents,0);
  assert.equal(result.receipt_lines.reduce((sum,line)=>sum+line.amount,0),48);
  assert(result.receipt_lines.some(line=>line.description==='Bälle'&&line.unit_price===38&&line.sale_unit==='Rolle'));
 });
 it('retains the original cost owner when another person pays for new articles',async()=>{
  const result=await checkout.book(app,await request({payment_method:'card',items:[{item_id:'balls',quantity:1,owner_key:'player:2',pay_amount:38}]}));
  assert.equal(result.entries[0].buyer_id,'2');assert.equal(result.payment.buyer_id,'1');
  assert.equal(result.payment.btp_payment_transfers[0].player_id,'2');
  assert.equal(result.payment.btp_payment_transfers[0].amount,38);
 });
 it('supports partial new-article and existing-position payments without marking the remainder paid',async()=>{
  const result=await checkout.book(app,await request({payment_method:'card',items:[{item_id:'balls',quantity:2,owner_key:'player:1',pay_amount:30}],selections:[{position_id:'fee:1:1:main_draw',amount:4}]}));
  assert.equal(result.payment.amount,34);
  const view=await quote();assert.equal(view.positions.find(p=>p.id==='fee:1:1:main_draw').open_cents,600);
  assert.equal(view.positions.find(p=>p.id.startsWith('local:checkout_')).open_cents,4600);
  assert(result.receipt_lines.every(line=>line.description.startsWith('Teilzahlung:')));
 });
 it('handles repeated and concurrent requests once, including a retry after other ledger changes',async()=>{
  const msg=await request({payment_method:'card',selections:[{position_id:'fee:1:1:main_draw',amount:10}]});
  const results=await Promise.all([checkout.book(app,msg),checkout.book(app,msg)]);
  assert.deepEqual(results[0],results[1]);assert.equal((await tournament()).accounting_entries.length,1);assert.equal(transfers.length,1);
  await app.db.tournaments.update_async({key:'test'},{$push:{accounting_entries:{id:'another-charge',kind:'charge',type:'other',buyer_type:'player',buyer_id:'2',player_id:'2',amount:5}}});
  assert.deepEqual(await checkout.book(app,msg),results[0]);
  await assert.rejects(checkout.book(app,{...msg,payment_method:'cash'}),/Buchungskennung/);
 });
 it('rejects stale totals and competing checkouts before they can both pay the same debt',async()=>{
  const msg=await request({payment_method:'card',selections:[{position_id:'fee:1:1:main_draw',amount:10}]});
  const outcomes=await Promise.allSettled([checkout.book(app,msg),checkout.book(app,{...msg,request_id:'cashier_9876543210'})]);
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(outcomes.filter(r=>r.status==='rejected'&&r.reason.code==='CHECKOUT_STALE').length,1);
  assert.equal((await tournament()).accounting_entries.length,1);
 });
 it('does not make the quote stale when only a BTP delivery acknowledgement changes',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$push:{accounting_entries:{id:'payment',kind:'payment',amount:1,payment_method:'card',btp_payment_sync_status:'pending'}}});
  const before=(await quote()).revision;
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_entries.0.btp_payment_sync_status':'synced','accounting_entries.0.btp_payment_attempted_guids':['guid'],'accounting_entries.0.btp_payment_acknowledged_guids':['guid']}});
  assert.equal((await quote()).revision,before);
 });
 it('does not silently use a changed catalog price',async()=>{
  const msg=await request({items:[{item_id:'balls',quantity:1,owner_key:'player:1',pay_amount:0}]});
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_items.0.unit_price':40}});
  await assert.rejects(checkout.book(app,msg),error=>error.code==='CHECKOUT_STALE');
  assert.equal((await tournament()).accounting_entries.length,0);
 });
 it('leaves neither articles nor payment behind when saving fails',async()=>{
  const msg=await request({payment_method:'card',items:[{item_id:'balls',quantity:1,owner_key:'player:1',pay_amount:38}]});
  app.db.tournaments.update_async=async()=>{throw new Error('disk full');};
  await assert.rejects(checkout.book(app,msg),/disk full/);
  assert.equal((await tournament()).accounting_entries.length,0);assert.equal(transfers.length,0);
 });
 it('keeps invoice partial payments on their selected positions',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$set:{accounting_documents:[{id:'invoice',document_type:'invoice',status:'issued',document_number:'RE-1',total:20,lines:[{position_ids:['fee:1:1:main_draw','fee:2:1:main_draw'],amount:20}]}]}});
  const result=await checkout.book(app,await request({payment_method:'card',selections:[{position_id:'fee:1:1:main_draw',amount:6}]}));
  assert.equal(result.payment.payment_allocations[0].target_type,'invoice');
  const positions=(await quote()).positions;
  assert.equal(positions.find(p=>p.id==='fee:1:1:main_draw').open_cents,400);
  assert.equal(positions.find(p=>p.id==='fee:2:1:main_draw').open_cents,1000);
 });
 it('restores the selected outstanding positions when the cashier payment is cancelled',async()=>{
  const result=await checkout.book(app,await request({payment_method:'cash',selections:[{position_id:'fee:1:1:main_draw',amount:10}]}));
  await cancel(app,'test',result.payment.id,'Zahlung storniert');
  assert.equal((await quote()).positions.find(p=>p.id==='fee:1:1:main_draw').open_cents,1000);
  assert.equal(cash.snapshot(await tournament()).balance_cents,0);
 });
 it('settles a standalone invoice and retains its unpaid remainder',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$set:{accounting_documents:[{id:'standalone',document_type:'invoice',document_number:'RE-2',status:'issued',buyer_type:'player',buyer_id:'1',buyer_name:'Ada',total:50,lines:[{description:'Sonstiger Posten',quantity:1,unit_price:50,amount:50}]}]}});
  assert.equal((await quote()).positions.find(p=>p.id==='invoice:standalone').open_cents,5000);
  await checkout.book(app,await request({payment_method:'card',selections:[{position_id:'invoice:standalone',amount:20}]}));
  assert.equal((await quote()).positions.find(p=>p.id==='invoice:standalone').open_cents,3000);
 });
 it('recognises legacy invoice payments without an allocations array',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$set:{accounting_documents:[{id:'legacy',document_type:'invoice',document_number:'RE-L',status:'issued',total:10,lines:[{position_ids:['fee:1:1:main_draw'],amount:10}]}],
   accounting_entries:[{id:'legacy-payment',kind:'payment',buyer_type:'player',buyer_id:'1',amount:10,payment_target_type:'invoice',invoice_id:'legacy',payment_method:'card'}]}});
  assert.equal((await quote()).positions.find(p=>p.id==='fee:1:1:main_draw').open_cents,0);
 });
 it('recognises legacy payments that only store BTP position references',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$set:{accounting_entries:[{id:'legacy-payment',kind:'payment',buyer_type:'club',buyer_id:'club_Verein_A',amount:10,
   btp_payment_transfers:[{player_id:'1',amount:10,position_ids:['fee:1:1:main_draw']}]}]}});
  const positions=(await quote()).positions;
  assert.equal(positions.find(p=>p.id==='fee:1:1:main_draw').open_cents,0);
  assert.equal(positions.find(p=>p.id==='fee:2:1:main_draw').open_cents,1000);
 });
 it('does not offer already paid legacy player balances without position references again',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$set:{accounting_entries:[{id:'legacy-payment',kind:'payment',buyer_type:'player',buyer_id:'1',amount:10,payment_method:'card'}]}});
  assert.equal((await quote()).positions.find(p=>p.id==='fee:1:1:main_draw').open_cents,0);
 });
 it('preserves the original guest cost owner when another guest pays',async()=>{
  const first=await checkout.book(app,await request({payer_key:'none:none',guest_name:'Mira',items:[{item_id:'balls',quantity:1,owner_key:'none:none',pay_amount:0}]}));
  const result=await checkout.book(app,await request({request_id:'cashier_guest_98765',payer_key:'none:none',guest_name:'Leon',payment_method:'card',selections:[{position_id:'local:'+first.entries[0].id,amount:38}]}));
  assert.equal(result.payment.buyer_name,'Leon');assert.equal(result.receipt_lines[0].caused_by[0].label,'Mira');
 });
 it('does not subtract confirmed BTP readbacks from the outstanding amount a second time',async()=>{
  const result=await checkout.book(app,await request({payment_method:'card',selections:[{position_id:'fee:1:1:main_draw',amount:4}]}));
  const before=await quote(),transfer=result.payment.btp_payment_transfers[0];
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_entries.0.btp_payment_sync_status':'synced',btp_payments:{payments:[1,2].map(id=>({id,player_id:1,amount:4,payment_type:3,guid:'',payment_date:transfer.payment_date}))}}});
  const after=await quote();assert.equal(after.positions.find(p=>p.id==='fee:1:1:main_draw').open_cents,600);assert.equal(after.revision,before.revision);
 });
 it('adds required article costs once for each eligible player',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$push:{accounting_items:{id:'required',name:'Pflichtartikel',unit_price:2,billing_type:'required_discipline'}}});
  const required=(await quote()).positions.filter(p=>p.id.startsWith('required:'));
  assert.equal(required.length,2);assert.equal(required.reduce((sum,p)=>sum+p.open_cents,0),400);
 });
 it('preserves definite rejections and stale-quote codes across the real WebSocket response protocol',async()=>{
  const msg=await request({selections:[{position_id:'fee:1:1:main_draw',amount:10}]});
  const rejected=await throughWebSocket(app,msg);
  assert.equal(rejected.type,'error');assert.equal(rejected.code,'CHECKOUT_REJECTED');assert.equal(rejected.rid,7);
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_items.0.unit_price':40}});
  const stale=await throughWebSocket(app,{...msg,payment_method:'card'});
  assert.equal(stale.code,'CHECKOUT_STALE');assert.equal((await tournament()).accounting_entries.length,0);
 });
 for(const patch of [
  {payment_method:''},{payment_method:'invalid'},{payment_method:'cash',tendered:'1'},{payment_method:'cash',tendered:0},
  {selections:[{position_id:'missing',amount:10}]},{selections:[{position_id:'fee:1:1:main_draw',amount:11}]},
  {selections:[{position_id:'fee:1:1:main_draw',amount:5},{position_id:'fee:1:1:main_draw',amount:5}]},
  {items:[{item_id:'balls',quantity:-1,owner_key:'player:1',pay_amount:0}]},
  {items:[{item_id:'balls',quantity:1,owner_key:'player:1',pay_amount:39}]},
  {items:[{item_id:'missing',quantity:1,owner_key:'player:1',pay_amount:0}]},
 ]) it('rejects invalid input without partial entries: '+JSON.stringify(patch),async()=>{
  const msg=await request({payment_method:'card',selections:[{position_id:'fee:1:1:main_draw',amount:10}],...patch});
  await assert.rejects(checkout.book(app,msg));assert.equal((await tournament()).accounting_entries.length,0);assert.equal(transfers.length,0);
 });
});
