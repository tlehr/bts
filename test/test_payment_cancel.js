'use strict';
const assert = require('assert');
const database = require('../bts/database');
const cancel = require('../bts/payment_cancel');
const proto = require('../bts/btp_proto');
const {BTPConn} = require('../bts/btp_conn');
const manager = require('../bts/btp_manager');

describe('payment cancellation', function() {
 let db, app, original_send, sent;
 beforeEach(async function() {
  db = await database.init_test(); app = {db,clock:{now_ms:()=>1700000000000}}; sent=[];
  original_send=manager.update_payments;manager.update_payments=(...args)=>sent.push(args);
  await new Promise((resolve,reject)=>db.tournaments.insert({key:'test',accounting_entries:[{
   id:'payment',kind:'payment',buyer_type:'player',buyer_id:'1',amount:20,quantity:1,unit_price:20,
   payment_allocations:[{target_type:'invoice',invoice_id:'invoice',amount:20}],
   btp_payment_transfers:[{guid:'{00000000-0000-0000-0000-000000000001}',player_id:'1',amount:20}],
   btp_payment_sync_status:'synced',btp_payment_needsync:false,
  }]},err=>err?reject(err):resolve()));
 });
 afterEach(()=>{manager.update_payments=original_send;});
 it('keeps the original and creates exactly one inverse payment under concurrent retries',async function() {
  const results=await Promise.all([cancel(app,'test','payment','Falsch gebucht'),cancel(app,'test','payment','Falsch gebucht')]);
  assert.strictEqual(results[0].entry.id,results[1].entry.id);
  const entries=(await db.tournaments.findOne_async({key:'test'})).accounting_entries;
  assert.strictEqual(entries.length,2);assert.strictEqual(entries[0].amount,20);
  assert.strictEqual(entries[1].amount,-20);assert.strictEqual(entries[1].voids_entry_id,'payment');
  assert.strictEqual(entries[1].btp_payment_sync_status,'pending');
  assert.deepStrictEqual(entries[1].payment_allocations,entries[0].payment_allocations);
  assert.strictEqual(sent.length,1);
  const transfer=entries[1].btp_payment_transfers[0];
  assert.notStrictEqual(transfer.guid,entries[0].btp_payment_transfers[0].guid);
  const request=proto.update_payments_request([transfer],'test');
  assert.strictEqual(request.Update.Tournament.Payments[0].Payment.Amount,-20);
 });
 it('requires a reason and rejects cancellation of a cancellation',async function() {
  await assert.rejects(cancel(app,'test','payment',''),/Stornogrund/);
  const {entry}=await cancel(app,'test','payment','Fehler');
  await assert.rejects(cancel(app,'test',entry.id,'Fehler'),/nicht gefunden/);
 });
 it('does not cancel a GUID-less readback again when it belongs to a logged payment',async()=>{
  await db.tournaments.update_async({key:'test'},{$set:{
   'accounting_entries.0.btp_payment_transfers.0.payment_type':1,
   'accounting_entries.0.btp_payment_transfers.0.payment_date':'2026-11-28T12:19:56.737Z',
   btp_payments:{payments:[{id:7,guid:'',player_id:1,amount:20,payment_type:1,payment_date:'2026-11-28 13:19:56.737'}]},
  }});
  await assert.rejects(cancel(app,'test','btp:7','Fehler',20),/zugehörige BTS-Zahlung/);
  assert.equal((await db.tournaments.findOne_async({key:'test'})).accounting_entries.length,1);
  assert.equal(sent.length,0);
 });
 it('starts the inverse with its own delivery journal',async()=>{
  const guid=(await db.tournaments.findOne_async({key:'test'})).accounting_entries[0].btp_payment_transfers[0].guid;
  await db.tournaments.update_async({key:'test'},{$set:{'accounting_entries.0.btp_payment_attempted_guids':[guid],'accounting_entries.0.btp_payment_acknowledged_guids':[guid]}});
  const {entry}=await cancel(app,'test','payment','Fehler');
  assert.equal(entry.btp_payment_attempted_guids,undefined);assert.equal(entry.btp_payment_acknowledged_guids,undefined);
 });
 it('reverses one entire club payment including every player allocation exactly once',async function() {
  const original={id:'club-payment',kind:'payment',buyer_type:'club',buyer_id:'club_test',amount:50,
   payment_allocations:[{target_type:'invoice',invoice_id:'one',amount:20},{target_type:'invoice',invoice_id:'two',amount:30}],
   btp_payment_transfers:[{guid:'club-one',player_id:'1',amount:20},{guid:'club-two',player_id:'2',amount:30}],
   btp_payment_sync_status:'synced'};
  await db.tournaments.update_async({key:'test'},{$push:{accounting_entries:original}},{});
  const {entry}=await cancel(app,'test','club-payment','Verein hat doppelt bezahlt',50);
  assert.strictEqual(entry.amount,-50);
  assert.strictEqual(entry.buyer_type,'club');
  assert.strictEqual(entry.buyer_id,'club_test');
  assert.deepStrictEqual(entry.payment_allocations,original.payment_allocations);
  assert.deepStrictEqual(entry.btp_payment_transfers.map(t=>[t.player_id,t.amount]),[['1',-20],['2',-30]]);
  assert.strictEqual((await cancel(app,'test','club-payment','Erneuter Klick',50)).entry.id,entry.id);
  const entries=(await db.tournaments.findOne_async({key:'test'})).accounting_entries;
  assert.strictEqual(entries.length,3);
  assert.deepStrictEqual(entries[1],original);
  assert.strictEqual(entries[0].amount,20,'an independent player payment stays untouched');
  assert.strictEqual(sent.length,1);
 });
 it('does not erase a concurrently appended cancellation when marking the original sent',async function() {
  const conn=Object.create(BTPConn.prototype);Object.assign(conn,{app,tkey:'test'});
  await Promise.all([cancel(app,'test','payment','Fehler'),new Promise(resolve=>conn.mark_payment_sent('payment',resolve))]);
  const entries=(await db.tournaments.findOne_async({key:'test'})).accounting_entries;
  assert.strictEqual(entries.length,2);assert.strictEqual(entries[1].is_cancellation,true);
 });
 it('cancels imported BTP payments and rejects a changed amount',async function() {
  await db.tournaments.update_async({key:'test'},{$set:{btp_payments:{payments:[{id:7,guid:'remote-guid',player_id:2,amount:30}]}}},{});
  await assert.rejects(cancel(app,'test','btp:remote-guid','Fehler',20),/inzwischen/);
  const {entry}=await cancel(app,'test','btp:remote-guid','Fehler',30);
  assert.strictEqual(entry.amount,-30);assert.strictEqual(entry.btp_source_payment.id,7);
  assert.strictEqual(entry.btp_payment_transfers[0].player_id,'2');
  assert.strictEqual((await cancel(app,'test','btp:remote-guid','Fehler',30)).entry.id,entry.id);
 });
 it('retries inverse transfers with the same GUID and confirms them on readback',async function() {
  const {entry}=await cancel(app,'test','payment','Fehler');
  const requests=[], conn=Object.create(BTPConn.prototype);
  Object.assign(conn,{app,tkey:'test',key_unicode:'session',pending_payment_guids:new Set(),active_payment_entry_ids:new Set()});
  conn.send=(request,callback)=>{requests.push(request);callback(null,Object.assign(new Error('Connection refused'),{btp_phase:'connect'}));};
  const wait=async condition=>{for(let i=0;i<100;i++){if(await condition())return;await new Promise(resolve=>setTimeout(resolve,5));}throw new Error('Payment did not settle');};
  conn.push_pending_payments();
  await wait(()=>requests.length===1 && conn.active_payment_entry_ids.size===0);
  assert.strictEqual(requests[0].Update.Tournament.Payments[0].Payment.Amount,-20);
  conn.push_pending_payments();
  await wait(()=>requests.length===2 && conn.active_payment_entry_ids.size===0);
  assert.strictEqual(requests[0].Update.Tournament.Payments[0].Payment.GUID,requests[1].Update.Tournament.Payments[0].Payment.GUID);
  await db.tournaments.update_async({key:'test'},{$set:{btp_payments:{payments:[{guid:entry.btp_payment_transfers[0].guid,amount:-20,player_id:1}]}}},{});
  conn.push_pending_payments();
  await wait(async()=> (await db.tournaments.findOne_async({key:'test'})).accounting_entries[1].btp_payment_sync_status==='synced');
  assert.strictEqual(requests.length,2);
 });
 it('waits for the original payment before sending its inverse',async function() {
  const {entry}=await cancel(app,'test','payment','Fehler');
  await db.tournaments.update_async({key:'test'},{$set:{'accounting_entries.0.btp_payment_sync_status':'pending'}},{});
  const requests=[],conn=Object.create(BTPConn.prototype);
  Object.assign(conn,{app,tkey:'test',key_unicode:'session',pending_payment_guids:new Set(),active_payment_entry_ids:new Set()});
  conn.send=request=>requests.push(request);
  conn.update_payments(entry.btp_payment_transfers,entry.id);
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.strictEqual(requests.length,0);assert.strictEqual(conn.active_payment_entry_ids.size,0);
 });
 it('rejects ordinary negative payment requests',function() {
  assert.deepStrictEqual(proto.update_payments_request([{player_id:1,amount:-20}],'test').Update.Tournament.Payments,[]);
 });
});
