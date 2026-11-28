'use strict';
const assert=require('assert');
const database=require('../bts/database');
const adjust=require('../bts/payment_adjust');
const manager=require('../bts/btp_manager');
const {BTPConn}=require('../bts/btp_conn');
describe('payment position adjustment',function(){
 let app,entry,receipt,oldSend,sent;
 beforeEach(async function(){
  app={db:await database.init_test(),clock:{now_ms:()=>1700000000000}};sent=[];oldSend=manager.update_payments;manager.update_payments=(...args)=>sent.push(args);
  entry={id:'payment',kind:'payment',buyer_type:'club',buyer_id:'club_test',buyer_name:'Testverein',amount:30,purchase_at:'2023-10-01',btp_payment_sync_status:'synced',
   payment_allocations:[{target_type:'invoice',invoice_id:'invoice',amount:30,position_ids:['a','b']}],paid_position_ids:['a','b'],
   btp_payment_transfers:[{guid:'guid-a',player_id:'1',player_name:'Anna',amount:10,position_ids:['a']},{guid:'guid-b',player_id:'2',player_name:'Berta',amount:20,position_ids:['b']}]};
  receipt={id:'receipt',document_type:'receipt',document_number:'QU-OLD',status:'paid',payment_entry_id:'payment',buyer_name:'Testverein',total:30,lines:[{quantity:1,amount:10,position_ids:['a']},{quantity:1,amount:20,position_ids:['b']}]};
  await new Promise((resolve,reject)=>app.db.tournaments.insert({key:'test',accounting_entries:[entry],accounting_documents:[receipt]},err=>err?reject(err):resolve()));
 });
 afterEach(()=>{manager.update_payments=oldSend;});
 it('atomically replaces the payment and receipt, retaining only selected remaining allocations',async function(){
  const preview=await adjust(app,'test','payment');
  assert.deepStrictEqual(preview.positions.map(p=>p.amount),[10,20]);
  const request={token:preview.token,position_ids:['a'],reason:'Falsch gebucht'};
  const results=await Promise.all([adjust(app,'test','payment',request),adjust(app,'test','payment',request)]);
  assert.strictEqual(results[0].entries[0].id,results[1].entries[0].id);
  const stored=await app.db.tournaments.findOne_async({key:'test'});
  assert.strictEqual(stored.accounting_entries.length,3);
  assert.deepStrictEqual(stored.accounting_entries[0],entry);
  const [inverse,replacement]=results[0].entries;
  assert.strictEqual(inverse.amount,-30);assert.strictEqual(replacement.amount,20);
  assert.deepStrictEqual(replacement.payment_allocations,[{target_type:'invoice',invoice_id:'invoice',amount:20,position_ids:['b']}]);
  assert.deepStrictEqual(replacement.btp_payment_transfers.map(t=>[t.player_id,t.amount]),[['2',20]]);
  assert.strictEqual(replacement.btp_payment_after_entry_id,inverse.id);
  assert.strictEqual(stored.accounting_documents[0].status,'cancelled');
  const corrected=stored.accounting_documents.find(d=>d.payment_entry_id===replacement.id);
  assert.strictEqual(corrected.total,20);assert.strictEqual(corrected.buyer_name,'Testverein');
  assert.strictEqual(corrected.lines.length,1);assert.deepStrictEqual(corrected.lines[0].position_ids,['b']);
  assert.strictEqual(sent.length,2);
  await assert.rejects(adjust(app,'test','payment',{...request,position_ids:['b']}),/anders korrigiert/);
 });
 it('rejects stale edits, missing reasons and foreign positions without changing data',async function(){
  const preview=await adjust(app,'test','payment');
  await assert.rejects(adjust(app,'test','payment',{token:preview.token,position_ids:['x'],reason:'Fehler'}),/gültige/);
  await assert.rejects(adjust(app,'test','payment',{token:preview.token,position_ids:['a'],reason:''}),/Korrekturgrund/);
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_entries.0.buyer_name':'Changed'}},{});
  await assert.rejects(adjust(app,'test','payment',{token:preview.token,position_ids:['a'],reason:'Fehler'}),/inzwischen/);
  assert.strictEqual((await app.db.tournaments.findOne_async({key:'test'})).accounting_entries.length,1);
 });
 it('allows all positions to be removed without creating a zero receipt',async function(){
  const preview=await adjust(app,'test','payment');
  const result=await adjust(app,'test','payment',{token:preview.token,position_ids:['a','b'],reason:'Fehler'});
  assert.strictEqual(result.entries.length,1);
  assert.strictEqual(result.documents.filter(d=>d.status!=='cancelled').length,1);
  assert.strictEqual(result.documents.at(-1).document_type,'receipt_cancellation');
 });
 it('refuses ambiguous historical amounts instead of dividing them arbitrarily',async function(){
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_entries.0.btp_payment_transfers':[],accounting_documents:[]}},{});
  await assert.rejects(adjust(app,'test','payment'),/Einzelbeträge/);
 });
 it('handles consecutive corrections and independent receipts',async function(){
  const other={...receipt,id:'unrelated',payment_entry_id:'other',lines:[{amount:99,position_ids:['local:other']}],total:99};
  await app.db.tournaments.update_async({key:'test'},{$push:{accounting_documents:other}},{});
  const p=await adjust(app,'test','payment');
  const first=await adjust(app,'test','payment',{token:p.token,position_ids:['a'],reason:'Fehler'});
  const replacement=first.entries[1];
  const next=await adjust(app,'test',replacement.id);
  await adjust(app,'test',replacement.id,{token:next.token,position_ids:['b'],reason:'Auch falsch'});
  const stored=await app.db.tournaments.findOne_async({key:'test'});
  assert.deepStrictEqual(stored.accounting_documents.find(d=>d.id==='unrelated'),other);
 });
 it('uses readable grouped fee labels and the normal receipt numbering without an active source receipt',async function(){
  const positions=['fee:1:5:main_draw','fee:2:5:main_draw'];
  entry.payment_allocations=[{target_type:'open',amount:30,position_ids:positions}];
  entry.btp_payment_transfers.forEach((t,i)=>t.position_ids=[positions[i]]);
  await app.db.tournaments.update_async({key:'test'},{$set:{accounting_document_code:'CLUB',accounting_entries:[entry],accounting_documents:[]}},{});
  const preview=await adjust(app,'test','payment');
  assert(preview.positions.every(p=>p.label.includes('Meldegeld')&&!p.label.includes('fee:')));
  const result=await adjust(app,'test','payment',{token:preview.token,position_ids:[positions[0]],reason:'Abmeldung'});
  const receipt=result.documents.find(d=>d.document_type==='receipt');
  assert.strictEqual(receipt.document_number,'QU-2023-CLUB-0001');
  assert.strictEqual(receipt.lines[0].description,'Meldegeld');
  assert.strictEqual(receipt.lines[0].sale_unit,'Meldung');
  assert.strictEqual(receipt.lines[0].amount,20);
  assert(receipt.note.includes('01.10.2023'));
 });
 it('preserves article quantities and units when correcting another position',async function(){
  receipt.lines[1]={description:'Bälle',quantity:2,unit_price:10,amount:20,sale_unit:'Rolle',position_ids:['b']};
  await app.db.tournaments.update_async({key:'test'},{$set:{accounting_documents:[receipt]}},{});
  const preview=await adjust(app,'test','payment');
  const result=await adjust(app,'test','payment',{token:preview.token,position_ids:['a'],reason:'Fehler'});
  const line=result.documents.find(d=>d.document_type==='receipt'&&d.status==='paid').lines[0];
  assert.deepStrictEqual([line.description,line.quantity,line.unit_price,line.sale_unit],['Bälle',2,10,'Rolle']);
 });
 it('waits for confirmed BTP reversal before sending the replacement',async function(){
  const p=await adjust(app,'test','payment');
  const result=await adjust(app,'test','payment',{token:p.token,position_ids:['a'],reason:'Fehler'});
  const replacement=result.entries[1],requests=[];
  const conn=Object.create(BTPConn.prototype);
  Object.assign(conn,{app,tkey:'test',key_unicode:'session',pending_payment_guids:new Set(),active_payment_entry_ids:new Set()});
  conn.send=(request,callback)=>{requests.push(request);callback({Action:[{Result:[1]}]});};
  conn.update_payments(replacement.btp_payment_transfers,replacement.id);
  await new Promise(resolve=>setTimeout(resolve,30));assert.strictEqual(requests.length,0);
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_entries.1.btp_payment_sync_status':'synced'}},{});
  conn.update_payments(replacement.btp_payment_transfers,replacement.id);
  await new Promise(resolve=>setTimeout(resolve,30));assert.strictEqual(requests.length,1);
  assert.strictEqual(requests[0].Update.Tournament.Payments[0].Payment.Amount,20);
 });
});
