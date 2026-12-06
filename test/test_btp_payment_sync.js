'use strict';
const assert=require('assert');
const database=require('../bts/database');
const {BTPConn}=require('../bts/btp_conn');
const sync=require('../bts/btp_sync');

describe('BTP payment write and readback confirmation',function() {
 let app;
 const transfer={guid:'{11111111-1111-1111-1111-111111111111}',player_id:'39',amount:30,payment_type:1,payment_date:'2026-12-01T00:37:29.864Z'};
 const read=()=>app.db.tournaments.findOne_async({key:'test'});
 const entry=async()=>(await read()).accounting_entries[0];
 const wait=async condition=>{
  for(let i=0;i<100;i++) {if(await condition()) return;await new Promise(resolve=>setTimeout(resolve,5));}
  throw new Error('Payment did not settle');
 };
 function connection(reply=()=>({Action:[{Result:[1]}]})) {
  const conn=Object.create(BTPConn.prototype),requests=[],result={conn,requests,settled:0};
  Object.assign(conn,{app,tkey:'test',key_unicode:'session',pending_payment_guids:new Set(),active_payment_entry_ids:new Set()});
  conn.send=(request,callback)=>{
   requests.push(request);const result=reply(requests.length,request);
   if(result instanceof Error) callback(null,result);else callback(result);
  };
  for(const name of ['mark_payment_sent','mark_payment_synced']) {
   const original=conn[name];conn[name]=function(id,callback,...args) {
    original.call(this,id,(...values)=>{result.settled++;callback?.(...values);},...args);
   };
  }
  return result;
 }
 beforeEach(async()=>{
  app={db:await database.init_test()};
  await new Promise((resolve,reject)=>app.db.tournaments.insert({key:'test',accounting_entries:[{id:'payment',kind:'payment',amount:30,
   payment_method:'cash',btp_payment_sync_status:'pending',btp_payment_transfers:[transfer]}]},err=>err?reject(err):resolve()));
 });
 it('persists an accepted write without a response GUID and never resends it after restart',async()=>{
  const first=connection();first.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='synced'&&!first.conn.active_payment_entry_ids.size);
  assert.equal(first.requests.length,1);
  assert.deepEqual((await entry()).btp_payment_acknowledged_guids,[transfer.guid]);
  // An old/stale sync status must not discard the durable acknowledgement.
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_entries.0.btp_payment_sync_status':'sent'}});
  const restarted=connection();restarted.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='synced');
  assert.equal(restarted.requests.length,0);
 });
 it('retries only the failed part of a club payment after restart',async()=>{
  const second={...transfer,guid:'{22222222-2222-2222-2222-222222222222}',player_id:'41',amount:10};
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_entries.0.amount':40,'accounting_entries.0.btp_payment_transfers':[transfer,second]}});
  const first=connection(n=>n===1?{Action:[{Result:[1]}]}:Object.assign(new Error('Connection refused'),{btp_phase:'connect'}));
  first.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='sent'&&!first.conn.active_payment_entry_ids.size);
  assert.equal(first.requests.length,2);
  assert.deepEqual((await entry()).btp_payment_acknowledged_guids,[transfer.guid]);
  const restarted=connection();restarted.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='synced'&&!restarted.conn.active_payment_entry_ids.size);
  assert.equal(restarted.requests.length,1);
  assert.equal(restarted.requests[0].Update.Tournament.Payments[0].Payment.GUID,second.guid);
  assert.deepEqual((await entry()).btp_payment_acknowledged_guids,[transfer.guid,second.guid]);
 });
 it('uses a GUID-less readback after a lost response instead of inserting another payment',async()=>{
  const first=connection(()=>null);first.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='uncertain'&&!first.conn.active_payment_entry_ids.size);
  const withoutReadback=connection();withoutReadback.conn.push_pending_payments();
  await wait(()=>withoutReadback.settled>0&&!withoutReadback.conn.active_payment_entry_ids.size);
  assert.equal(withoutReadback.requests.length,0,'a lost answer must not cause another insertion');
  await app.db.tournaments.update_async({key:'test'},{$set:{btp_payments:{payments:[{
   id:101,guid:'',player_id:39,amount:30,payment_type:1,payment_date:'2026-12-01 01:37.864',
  }]}}});
  const restarted=connection();restarted.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='synced');
  assert.equal(restarted.requests.length,0);
 });
 it('does not resend an already imported negative cancellation, including retry copies',async()=>{
  const inverse={...transfer,amount:-30,is_cancellation:true};
  await app.db.tournaments.update_async({key:'test'},{$set:{
   'accounting_entries.0.is_cancellation':true,'accounting_entries.0.amount':-30,
   'accounting_entries.0.btp_payment_transfers':[inverse],
   btp_payments:{payments:[101,104,116].map(id=>({id,guid:'',player_id:39,amount:-30,payment_type:1,payment_date:'2026-12-01 01:37.864'}))},
  }});
  const current=connection();current.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='synced');
  assert.equal(current.requests.length,0);
 });
 it('does not resend after a crash between the durable claim and the response',async()=>{
  const first=connection();
  await new Promise((resolve,reject)=>first.conn.update_payment_transfer_state('payment',transfer.guid,'attempted',err=>err?reject(err):resolve()));
  const restarted=connection();restarted.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='uncertain');
  assert.equal(restarted.requests.length,0);
 });
 it('claims transfers atomically across competing outboxes without losing acknowledgements',async()=>{
  const other={...transfer,guid:'{22222222-2222-2222-2222-222222222222}',player_id:'41',amount:10};
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_entries.0.amount':40,'accounting_entries.0.btp_payment_transfers':[transfer,other]}});
  const first=connection(),second=connection();first.conn.push_pending_payments();second.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_acknowledged_guids?.length===2&&!first.conn.active_payment_entry_ids.size&&!second.conn.active_payment_entry_ids.size);
  const requests=[...first.requests,...second.requests];
  assert.equal(requests.length,2);
  assert.deepEqual(requests.map(r=>r.Update.Tournament.Payments[0].Payment.GUID).sort(),[transfer.guid,other.guid].sort());
 });
 it('does not send if the durable attempt cannot be saved',async()=>{
  const update=app.db.tournaments.update;
  app.db.tournaments.update=function(query,patch,options,callback) {
   if(Object.keys(patch.$addToSet||{}).some(key=>key.endsWith('btp_payment_attempted_guids'))) return callback(new Error('disk full'));
   return update.call(this,query,patch,options,callback);
  };
  const current=connection();current.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='sent'&&!current.conn.active_payment_entry_ids.size);
  assert.equal(current.requests.length,0);
  app.db.tournaments.update=update;
  const retry=connection();retry.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='synced'&&!retry.conn.active_payment_entry_ids.size);
  assert.equal(retry.requests.length,1);
 });
 it('does not resend an accepted write if saving its acknowledgement failed',async()=>{
  const update=app.db.tournaments.update;
  app.db.tournaments.update=function(query,patch,options,callback) {
   if(Object.keys(patch.$addToSet||{}).some(key=>key.endsWith('btp_payment_acknowledged_guids'))) return callback(new Error('disk full'));
   return update.call(this,query,patch,options,callback);
  };
  const first=connection();first.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='uncertain'&&!first.conn.active_payment_entry_ids.size);
  assert.equal(first.requests.length,1);
  app.db.tournaments.update=update;
  const restarted=connection();restarted.conn.push_pending_payments();
  await wait(()=>restarted.settled>0&&!restarted.conn.active_payment_entry_ids.size);
  assert.equal(restarted.requests.length,0);
 });
 it('can retry a rejected write without changing its GUID',async()=>{
  const first=connection(()=>({Action:[{Result:[0]}]}));first.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='sent'&&!first.conn.active_payment_entry_ids.size);
  const retry=connection();retry.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='synced'&&!retry.conn.active_payment_entry_ids.size);
  assert.equal(first.requests.length,1);assert.equal(retry.requests.length,1);
  assert.equal(first.requests[0].Update.Tournament.Payments[0].Payment.GUID,retry.requests[0].Update.Tournament.Payments[0].Payment.GUID);
 });
 it('does not automatically repeat an unconfirmed write from an older sender',async()=>{
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_entries.0.btp_payment_sync_status':'sent'}});
  const current=connection();current.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='uncertain');
  assert.equal(current.requests.length,0);
 });
 it('retains seconds and milliseconds when importing BTP payment dates',async()=>{
  await new Promise((resolve,reject)=>sync._integrate_btp_payments(app,'test',{payments:new Map([[101,{
   ID:[101],PlayerID:[39],Amount:[30],PaymentType:[1],GUID:[''],
   PaymentDate:[{year:2026,month:12,day:1,hour:1,minute:37,second:29,ms:864}],
  }]])},err=>err?reject(err):resolve()));
  assert.equal((await read()).btp_payments.payments[0].payment_date,'2026-12-01 01:37:29.864');
  const current=connection();current.conn.push_pending_payments();
  await wait(async()=>(await entry()).btp_payment_sync_status==='synced');
  assert.equal(current.requests.length,0);
 });
});
