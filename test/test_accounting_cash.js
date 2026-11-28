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
 it('invalid source amounts cannot be classified as zero cash',async()=>{
  await app.db.tournaments.update_async({key:'cup'},{$set:{accounting_entries:[{id:'bad',kind:'payment',amount:'invalid',payment_method:'cash'}]}});
  const view=await get();assert.equal(view.unresolved.length,1);
  const source=view.unresolved[0];
  assert.equal((await post({id:'classify_01234567',action:'classify',source_id:source.id,fingerprint:source.fingerprint,cash:true,reason:'Review'})).status,400);
 });
});
