'use strict';
const assert=require('assert');
const express=require('express');
const http=require('http');
const database=require('../bts/database');
const cash=require('../bts/accounting_cash');
const denominations=()=>Object.fromEntries([50000,20000,10000,5000,2000,1000,500,200,100,50,20,10,5,2,1].map(v=>[v,0]));
describe('Cash register and denomination counts',function(){
 let app,server,base;
 beforeEach(async()=>{
  app=express();app.db=await database.init_test();
  await new Promise((resolve,reject)=>app.db.tournaments.insert({key:'cup'},e=>e?reject(e):resolve()));
  cash.register(app);server=http.createServer(app);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+server.address().port+'/h/cup/accounting/cash';
 });
 afterEach(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const get=async()=>await(await fetch(base)).json();
 async function post(data) {
  const revision=(await get()).revision;
  const response=await fetch(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,...data})});
  return {status:response.status,...await response.json()};
 }
 const movement={id:'opening_0123456789',action:'opening',amount:'50',person:'Mia',date:'2026-11-28',reason:'Wechselgeld'};
 const count=()=>({...movement,id:'count_01234567890',action:'count',amount:'48.05',denominations:{...denominations(),2000:2,200:3,50:4,1:5}});
 it('counts exact cents and stores denominations without changing the balance',async()=>{
  const opening=await post(movement);assert.equal(opening.status,200);
  const result=await post(count());assert.equal(result.status,200);
  assert.equal(result.balance_cents,5000);assert.equal(result.counts[0].amount_cents,4805);
  assert.equal(result.counts[0].difference_cents,-195);
  assert.equal(result.counts[0].denominations[1],5);
  assert.equal(result.revision,opening.revision);
  assert.equal((await post(count())).counts.length,1);
  const changed=await post({...movement,id:'deposit_0123456789',action:'deposit',amount:'10'});
  assert.equal(changed.balance_cents,6000);assert.equal(changed.counts[0].expected_cents,5000);
 });
 it('records an explicit zero opening as complete and prevents a second opening',async()=>{
  const result=await post({...movement,amount:'0,00',reason:'Kein Bargeld zu Beginn'});
  assert.equal(result.status,200);assert.equal(result.opening_set,true);assert.equal(result.opening_cents,0);assert.equal(result.complete,true);
  assert.equal(result.movements.length,1);assert.equal(result.movements[0].amount_cents,0);
  assert.equal((await post({...movement,id:'second_0123456789',amount:'0,00'})).status,400);
  assert.equal((await post({...movement,id:'deposit_0123456789',action:'deposit',amount:'0,00'})).status,400);
 });
 it('can save a physical count before opening balance is known',async()=>{
  const result=await post(count());assert.equal(result.status,200);
  assert.equal(result.counts[0].expected_cents,null);assert.equal(result.counts[0].difference_cents,null);
  assert.equal(result.complete,false);
 });
 it('rejects invalid quantities, denominations and mismatching totals',async()=>{
  for(const patch of [{2000:-1},{2000:1.5},{2000:100001},{3:1}]) {
   const value=count();value.denominations={...value.denominations,...patch};
   assert.equal((await post(value)).status,400);
  }
  assert.equal((await post({...count(),amount:'49'})).status,400);
  assert.equal((await post({...count(),denominations:{}})).status,400);
  assert.equal((await get()).counts.length,0);
 });
 it('rejects stale balances and stores concurrent retries once',async()=>{
  const revision=(await get()).revision;await post(movement);
  assert.equal((await post({...count(),revision})).status,409);
  const results=await Promise.all([post(count()),post(count())]);results.forEach(r=>assert.equal(r.status,200));
  assert.equal((await get()).counts.length,1);
  assert.equal((await post({...count(),person:'Other'})).status,400);
 });
 it('avoids counting readback and position corrections twice, and exposes ambiguous refunds',()=>{
  const t={accounting_entries:[
   {id:'p',kind:'payment',amount:20,payment_method:'cash',btp_payment_transfers:[{guid:'ABC'}]},
   {id:'c',kind:'payment',amount:-20,is_cancellation:true,adjustment_token:'x'},
   {id:'r',kind:'payment',amount:15,replaces_entry_id:'p',payment_method:'cash'},
   {id:'s',kind:'payment',amount:-5,is_cancellation:true}
  ],btp_payments:{payments:[{guid:'abc',amount:20,payment_type:1},{id:2,amount:20,payment_type:1}]},
  accounting_expenses:[{id:'e',amount_cents:500,funding:'private_cash',date:'2026-11-28'},{id:'u',amount_cents:1000,funding:'private'}],
  accounting_cash_deposits:[{id:'d',amount_cents:10000,date:'2026-11-28',returned_date:'2026-11-29'}]};
  const result=cash.snapshot(t);
  assert.equal(result.balance_cents,1500);assert.equal(result.unresolved.length,2);
 });
 for(const [type,label] of [[2,'Überweisung'],[3,'Kartenzahlung']]) {
  for(const amount of [58.5,-58.5]) {
   it('does not request a cash classification for an imported '+label+' of '+amount+' without a GUID',()=>{
    const view=cash.snapshot({btp_payments:{payments:[{id:97,player_id:1,guid:'',amount,payment_type:type}]}});
    assert.equal(view.balance_cents,0);assert.equal(view.unresolved.length,0);assert.equal(view.movements.length,0);
    assert.equal(view.sources[0].cash,false);assert(view.sources[0].description.includes(label));
   });
  }
 }
 it('does not block the cash register on a card readback already included in a club card payment',()=>{
  const view=cash.snapshot({accounting_entries:[{id:'club-card',kind:'payment',amount:312,payment_method:'card',
   btp_payment_transfers:[{guid:'sent-guid',player_id:'1',amount:58.5,payment_type:3}]}],
  btp_payments:{payments:[{id:97,player_id:1,guid:'',amount:58.5,payment_type:3}]}});
  assert.equal(view.balance_cents,0);assert.equal(view.unresolved.length,0);assert.equal(view.movements.length,0);
 });
 it('still requires review for an imported cash payment without a GUID',()=>{
  const view=cash.snapshot({btp_payments:{payments:[{id:97,player_id:1,guid:'',amount:58.5,payment_type:1}]}});
  assert.equal(view.balance_cents,0);assert.equal(view.unresolved.length,1);
  assert.equal(view.sources[0].cash,null);
 });
 it('recognizes the unique 30 EUR readback inside a 130 EUR club cash payment',()=>{
  const transfer={guid:'sent-guid',player_id:'3',amount:30,payment_type:1,payment_date:'2026-11-28T12:19:56.737Z'};
  const view=cash.snapshot({accounting_entries:[{id:'club',kind:'payment',amount:130,payment_method:'cash',btp_payment_transfers:[transfer]}],
  btp_payments:{payments:[{id:30,player_id:3,guid:'',amount:30,payment_type:1,payment_date:'2026-11-28 13:19.737'}]}});
  assert.equal(view.balance_cents,13000);assert.equal(view.unresolved.length,0);assert.equal(view.sources.length,1);
 });
 for(const [method,type] of [['cash',1],['transfer',2],['card',3]]) {
  for(const buyer of ['player','club']) {
   for(const hasGuid of [true,false]) {
    it('counts documented '+buyer+' '+method+' payments once, including cancellations '+(hasGuid?'with':'without')+' GUID readback',()=>{
     const shares=buyer==='club'?[30,20,10]:[60];
     const transfers=shares.map((amount,index)=>({guid:'sent-'+index,player_id:String(index+1),amount,payment_type:type,payment_date:'2026-11-28T12:19:56.737Z'}));
     const original={id:'original',kind:'payment',buyer_type:buyer,amount:60,payment_method:method,btp_payment_transfers:transfers};
     const imports=transfers.map((transfer,index)=>({id:100+index,player_id:Number(transfer.player_id),amount:transfer.amount,payment_type:type,
      GUID:hasGuid?transfer.guid.toUpperCase():'',payment_date:'2026-11-28 13:19.737'}));
     const tournament={accounting_entries:[original],btp_payments:{payments:imports}};
     const before=JSON.stringify(tournament);
     let view=cash.snapshot(tournament);
     assert.equal(view.unresolved.length,0);assert.equal(view.sources.length,1);
     assert.equal(view.balance_cents,method==='cash'?6000:0);
     assert.equal(JSON.stringify(tournament),before,'cash calculation must not change the stored payment');

     const inverse=transfers.map((transfer,index)=>({...transfer,guid:'reversal-'+index,amount:-transfer.amount,payment_date:'2026-11-28T12:20:56.738Z'}));
     tournament.accounting_entries.push({id:'reversal',kind:'payment',is_cancellation:true,voids_entry_id:'original',amount:-60,
      payment_method:method,btp_payment_transfers:inverse,original_btp_payment_transfers:transfers});
     tournament.btp_payments.payments.push(...inverse.map((transfer,index)=>({id:200+index,player_id:Number(transfer.player_id),
      amount:transfer.amount,payment_type:type,GUID:hasGuid?transfer.guid.toUpperCase():'',payment_date:'2026-11-28 13:20.738'})));
     view=cash.snapshot(tournament);
     assert.equal(view.unresolved.length,0);assert.equal(view.sources.length,2);
     assert.equal(view.balance_cents,0);
     assert.equal(view.movements.length,method==='cash'?2:0);

     tournament.btp_payments.payments.push({id:300,player_id:99,amount:10,payment_type:1,payment_date:'2026-11-28 13:30.000'});
     view=cash.snapshot(tournament);
     assert.equal(view.unresolved.length,1,'an independent undocumented cash payment must remain visible');
     assert.equal(view.unresolved[0].id,'btp:300');assert.equal(view.balance_cents,0);
    });
   }
  }
 }
 it('balances a cancelled cash payment automatically when it is rebooked as a card payment',()=>{
  const entries=[{id:'original',kind:'payment',amount:60,payment_method:'cash',buyer_name:'1. Bremer BC'},
   {id:'cancelled',kind:'payment',amount:-60,is_cancellation:true,voids_entry_id:'original',payment_method:'cash'},
   {id:'replacement',kind:'payment',amount:60,payment_method:'card'}];
  const view=cash.snapshot({accounting_entries:entries});
  assert.equal(view.balance_cents,0);assert.equal(view.unresolved.length,0);
  assert.deepEqual(view.movements.map(row=>row.amount_cents).sort((a,b)=>a-b),[-6000,6000]);
  assert.equal(view.sources.find(row=>row.id==='payment:replacement').cash,false);
 });
 it('does not expose repeated BTP cancellation readbacks as additional cash refunds',()=>{
  const transfers=[{guid:'one',player_id:'39',amount:-30,payment_type:1,payment_date:'2026-12-01T00:37:29.864Z',is_cancellation:true},
   {guid:'two',player_id:'41',amount:-10,payment_type:1,payment_date:'2026-12-01T00:37:29.864Z',is_cancellation:true}];
  const t={accounting_entries:[{id:'payment',kind:'payment',amount:40,payment_method:'cash'},
   {id:'cancel',kind:'payment',amount:-40,is_cancellation:true,voids_entry_id:'payment',btp_payment_transfers:transfers},
   {id:'replacement',kind:'payment',amount:40,payment_method:'card'}],
  btp_payments:{payments:[101,104,116,100,108].map((id,i)=>({...transfers[i<3?0:1],id,guid:'',payment_date:'2026-12-01 01:37.864'}))}};
  let view=cash.snapshot(t);
  assert.equal(view.unresolved.length,0);assert.equal(view.balance_cents,0);assert.equal(view.sources.length,3);
  t.btp_payments.payments.push({...t.btp_payments.payments[0],id:120,payment_date:'2026-12-01 01:38.864'});
  view=cash.snapshot(t);
  assert.equal(view.unresolved.length,1);assert.equal(view.unresolved[0].id,'btp:120');assert.equal(view.balance_cents,0);
 });
 it('follows the original payment classification for its reversal, including previous manual decisions',()=>{
  const entries=[{id:'original',kind:'payment',amount:60,payment_method:'cash'},
   {id:'cancelled',kind:'payment',amount:-60,is_cancellation:true,voids_entry_id:'original'}];
  const source=cash.sources({accounting_entries:entries}).find(row=>row.id==='payment:original');
  const view=cash.snapshot({accounting_entries:entries,accounting_cash:{decisions:[{
   source_id:source.id,fingerprint:source.fingerprint,cash:false,reason:'Tatsächlich Karte',
  }]}});
  assert.equal(view.balance_cents,0);assert.equal(view.unresolved.length,0);assert.equal(view.movements.length,0);
  assert.equal(view.sources.find(row=>row.id==='payment:cancelled').cash,false);
 });
 it('reverses cash even if an old standalone classification marked only the cancellation as non-cash',()=>{
  const entries=[{id:'original',kind:'payment',amount:60,payment_method:'cash'},
   {id:'cancelled',kind:'payment',amount:-60,is_cancellation:true,voids_entry_id:'original'}];
  const source=cash.sources({accounting_entries:entries}).find(row=>row.id==='payment:cancelled');
  const view=cash.snapshot({accounting_entries:entries,accounting_cash:{decisions:[{
   source_id:source.id,fingerprint:source.fingerprint,cash:false,reason:'Keine Auszahlung',
  }]}});
  assert.equal(view.balance_cents,0);assert.equal(view.unresolved.length,0);
  assert.equal(view.sources.find(row=>row.id==='payment:cancelled').cash,true);
 });
 it('prefers the local original when it also carries imported payment details',()=>{
  const remote={id:7,guid:'remote',amount:60,payment_type:1};
  const view=cash.snapshot({accounting_entries:[{id:'original',kind:'payment',amount:60,payment_method:'cash',btp_source_payment:remote},
   {id:'cancelled',kind:'payment',amount:-60,is_cancellation:true,voids_entry_id:'original',btp_source_payment:remote}],btp_payments:{payments:[remote]}});
  assert.equal(view.balance_cents,0);assert.equal(view.unresolved.length,0);assert.equal(view.sources.length,2);
 });
 for(const [type,expected] of [[1,true],[2,false],[3,false]]) {
  it('balances a cancelled imported payment of type '+type+' without counting readback twice',()=>{
   const remote={id:7,guid:'remote',amount:60,payment_type:type};
   const view=cash.snapshot({accounting_entries:[{id:'cancelled',kind:'payment',amount:-60,is_cancellation:true,
    voids_entry_id:'btp:remote',btp_source_payment:remote}],btp_payments:{payments:[remote]}});
   assert.equal(view.balance_cents,0);assert.equal(view.unresolved.length,0);assert.equal(view.sources.length,2);
   assert.equal(view.sources.find(row=>row.id==='payment:cancelled').cash,expected);
  });
 }
 it('does not let a reversal be classified independently from the original payment',async()=>{
  await app.db.tournaments.update_async({key:'cup'},{$set:{accounting_entries:[
   {id:'original',kind:'payment',amount:60,payment_method:'cash'},
   {id:'cancelled',kind:'payment',amount:-60,is_cancellation:true,voids_entry_id:'original'},
  ]}});
  let view=await get();const source=view.sources.find(row=>row.id==='payment:cancelled');
  const response=await post({id:'classify_01234567',action:'classify',source_id:source.id,fingerprint:source.fingerprint,cash:false,reason:'Korrektur'});
  assert.equal(response.status,400);assert(response.message.includes('ursprünglichen Zahlung'));
  view=await get();assert.equal(view.balance_cents,0);assert.equal(view.unresolved.length,0);
 });
 it('keeps a reversal with an invalid amount unresolved instead of assuming a zero reversal',()=>{
  const view=cash.snapshot({accounting_entries:[{id:'original',kind:'payment',amount:60,payment_method:'cash'},
   {id:'cancelled',kind:'payment',amount:'invalid',is_cancellation:true,voids_entry_id:'original'}]});
  assert.equal(view.balance_cents,6000);assert.equal(view.complete,false);
  assert.equal(view.unresolved.length,1);assert.equal(view.unresolved[0].invalid_amount,true);
 });
 it('invalid source amounts cannot be classified as zero cash',async()=>{
  await app.db.tournaments.update_async({key:'cup'},{$set:{accounting_entries:[{id:'bad',kind:'payment',amount:'invalid',payment_method:'cash'}]}});
  const view=await get();assert.equal(view.unresolved.length,1);
  const source=view.unresolved[0];
  assert.equal((await post({id:'classify_01234567',action:'classify',source_id:source.id,fingerprint:source.fingerprint,cash:true,reason:'Review'})).status,400);
 });
});
