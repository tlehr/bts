'use strict';
const assert=require('assert');
const express=require('express');
const http=require('http');
const database=require('../bts/database');
describe('Private cash deposits',function(){
 let app,server,base;
 const deposit={id:'0123456789abcdef',date:'2026-11-28',person:'Mia',amount:'100,50',note:'Wechselgeld'};
 beforeEach(async()=>{
  app=express();app.db=await database.init_test();
  await new Promise((resolve,reject)=>app.db.tournaments.insert({key:'cup'},e=>e?reject(e):resolve()));
  require('../bts/accounting_deposits').register(app);
  server=http.createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+server.address().port+'/h/cup/accounting/deposits';
 });
 afterEach(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 async function post(data,suffix='') {
  const response=await fetch(base+suffix,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  return {status:response.status,...await response.json()};
 }
 it('stores a deposit exactly once without creating income or expenses',async()=>{
  const results=await Promise.all([post(deposit),post(deposit)]);
  results.forEach(result=>assert.equal(result.status,200));
  const tournament=await app.db.tournaments.findOne_async({key:'cup'});
  assert.equal(tournament.accounting_cash_deposits.length,1);
  assert.equal(tournament.accounting_cash_deposits[0].amount_cents,10050);
  assert.equal(tournament.accounting_entries,undefined);assert.equal(tournament.accounting_expenses,undefined);
  assert.equal((await post({...deposit,amount:'120'})).status,400);
  assert.equal((await (await fetch(base)).json()).deposits.length,1);
 });
 it('rejects invalid amounts, dates and missing persons',async()=>{
  for(const patch of [{amount:'0'},{amount:'-1'},{amount:'1.234'},{amount:'abc'},{date:'2026-02-30'},{person:' '},{id:'bad'}]) assert.equal((await post({...deposit,...patch})).status,400);
  assert.deepEqual((await (await fetch(base)).json()).deposits,[]);
 });
 it('cancels with a reason while retaining the original deposit and preventing retry resurrection',async()=>{
  await post(deposit);
  assert.equal((await post({reason:''},'/'+deposit.id+'/cancel')).status,400);
  const result=await post({reason:'Doppelt erfasst'},'/'+deposit.id+'/cancel');
  assert.equal(result.status,200);assert(result.deposits[0].cancelled_at);
  assert.equal(result.deposits[0].original.amount_cents,10050);
  assert((await post(deposit)).deposits[0].cancelled_at);
 });
 it('records full repayment once and retains it on deposit retries',async()=>{
  await post(deposit);
  assert.equal((await post({date:'2026-02-30'},'/'+deposit.id+'/return')).status,400);
  const result=await post({date:'2026-11-29'},'/'+deposit.id+'/return');
  assert.equal(result.status,200);assert.equal(result.deposits[0].returned_date,'2026-11-29');
  assert.equal((await post({date:'2026-11-30'},'/'+deposit.id+'/return')).deposits[0].returned_date,'2026-11-29');
  assert.equal((await post(deposit)).deposits[0].returned_date,'2026-11-29');
  await post({reason:'Fehler'},'/'+deposit.id+'/cancel');
  assert.equal((await post({date:'2026-11-30'},'/'+deposit.id+'/return')).status,400);
 });
 it('reports database failures and rejects unknown tournaments',async()=>{
  assert.equal((await fetch(base.replace('/cup/','/missing/'))).status,404);
  app.db.tournaments.update_async=async()=>{throw new Error('disk full');};
  assert.equal((await post(deposit)).status,500);
  assert.deepEqual((await (await fetch(base)).json()).deposits,[]);
 });
});
