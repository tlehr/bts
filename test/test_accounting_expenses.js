'use strict';
const assert=require('assert');
const fs=require('fs').promises;
const os=require('os');
const path=require('path');
const express=require('express');
const http=require('http');
const database=require('../bts/database');
const service=require('../bts/accounting_expenses');
const cashRegister=require('../bts/accounting_cash');
describe('Accounting expenses and receipts',function(){
 let app,server,base,directory;
 const entry={id:'0123456789abcdef',date:'2026-11-28',description:'Getränke',amount:'12,50',category:'Verpflegung',person:'Mia',funding:'private',note:''};
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
 beforeEach(async()=>{
  directory=await fs.mkdtemp(path.join(os.tmpdir(),'bts-expenses-'));app=express();app.db=await database.init_test();
  await new Promise((resolve,reject)=>app.db.tournaments.insert({key:'cup'},e=>e?reject(e):resolve()));
  service.create({directory,maxBytes:1024}).register(app);
  server=http.createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+server.address().port+'/h/cup/accounting/expenses';
 });
 afterEach(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
 async function post(data,suffix='') {const response=await fetch(base+suffix,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});return {status:response.status,...await response.json()};}
 it('stores private expenses in cents exactly once, including concurrent retries',async()=>{
  const results=await Promise.all([post(entry),post(entry)]);results.forEach(result=>assert.equal(result.status,200));
  const entries=(await (await fetch(base)).json()).expenses;assert.equal(entries.length,1);assert.equal(entries[0].amount_cents,1250);
  assert.equal(entries[0].reimbursed_date,undefined);
  assert.equal((await post({...entry,amount:'15'})).status,400);
 });
 it('rejects invalid expense input without creating a booking',async()=>{
  for(const patch of [{amount:'0'},{amount:'1.234'},{amount:'-5'},{person:''},{date:'2026-02-30'},{funding:'other'},{description:''}]) assert.equal((await post({...entry,...patch})).status,400);
  assert.deepEqual((await (await fetch(base)).json()).expenses,[]);
 });
 it('records reimbursement once and keeps cancellation history and original data',async()=>{
  await post(entry);
  let result=await post({action:'reimburse',date:'2026-11-29'},'/'+entry.id+'/status');assert.equal(result.expenses[0].reimbursed_date,'2026-11-29');
  result=await post({action:'reimburse',date:'2026-11-29'},'/'+entry.id+'/status');assert.equal(result.expenses[0].history.length,1);
  assert.equal((await post({action:'cancel',reason:''},'/'+entry.id+'/status')).status,400);
  result=await post({action:'cancel',reason:'Doppelt erfasst'},'/'+entry.id+'/status');assert(result.expenses[0].cancelled_at);assert.equal(result.expenses[0].history.length,2);assert.equal(result.expenses[0].original.amount_cents,1250);
 });
 it('records private cash reimbursements with their own date and required person, without a second reimbursement',async()=>{
  const cash={...entry,funding:'private_cash',cash_date:'2026-11-29'};
  assert.equal((await post({...cash,person:''})).status,400);
  assert.equal((await post({...cash,cash_date:''})).status,400);
  const result=await post(cash);assert.equal(result.status,200);
  assert.equal(result.expenses[0].reimbursed_date,'2026-11-29');
  assert.equal(result.expenses[0].history[0].action,'reimburse_cash');
  assert.equal((await post(cash)).expenses.length,1);
  assert.equal((await post({...cash,cash_date:'2026-11-30'})).status,400);
  assert.equal((await post({action:'reimburse',date:'2026-11-29'},'/'+entry.id+'/status')).status,400);
 });
 it('does not reimburse direct club payments',async()=>{
  assert.equal((await post({...entry,funding:'club',person:''})).status,200);
  assert.equal((await post({action:'reimburse',date:'2026-11-29'},'/'+entry.id+'/status')).status,400);
 });
 it('books a direct cash payout once, without a private payer or a separate cash classification',async()=>{
  await app.db.tournaments.update_async({key:'cup'},{$set:{accounting_cash:{movements:[{
   id:'opening',kind:'opening',amount_cents:5000,date:entry.date,
  }]}}});
  const payout={...entry,funding:'cash',person:'',description:'Referee Tagegeld',amount:'30,00'};
  const results=await Promise.all([post(payout),post(payout)]);
  results.forEach(result=>assert.equal(result.status,200));
  let tournament=await app.db.tournaments.findOne_async({key:'cup'}), view=cashRegister.snapshot(tournament);
  assert.equal(tournament.accounting_expenses.length,1);
  assert.equal(tournament.accounting_expenses[0].reimbursed_date,undefined);
  assert.equal(view.balance_cents,2000);assert.equal(view.outgoing_cents,3000);
  assert.equal(view.complete,true);assert.equal(view.unresolved.length,0);
  const movement=view.movements.find(row=>row.kind==='Ausgabe');
  assert.equal(movement.amount_cents,-3000);assert.equal(movement.date,entry.date);
  assert.equal(tournament.accounting_cash.movements.length,1);
  assert.equal((await post({action:'reimburse',date:entry.date},'/'+entry.id+'/status')).status,400);
  assert.equal((await post({...payout,amount:'31,00'})).status,400);
  assert.equal((await post({action:'cancel',reason:'Falscher Betrag'},'/'+entry.id+'/status')).status,200);
  tournament=await app.db.tournaments.findOne_async({key:'cup'});view=cashRegister.snapshot(tournament);
  assert.equal(view.balance_cents,5000);assert.equal(view.outgoing_cents,0);assert.equal(view.unresolved.length,0);
  assert.equal(tournament.accounting_expenses[0].original.funding,'cash');
 });
 it('stores receipts separately, deduplicates retries and scopes downloads to the expense and tournament',async()=>{
  await post(entry);
  const upload=()=>fetch(base+'/'+entry.id+'/receipts',{method:'POST',headers:{'X-File-Name':encodeURIComponent('Beleg Getränke.png')},body:png});
  let response=await upload();assert.equal(response.status,200);const receipt=(await response.json()).expenses[0].receipts[0];
  response=await upload();assert.equal((await response.json()).expenses[0].receipts.length,1);
  response=await fetch(base+'/'+entry.id+'/receipts/'+receipt.id);assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),png);
  assert((await fetch(base+'/other/receipts/'+receipt.id)).status>=400);
  assert((await fetch(base.replace('/cup/','/other/')+'/'+entry.id+'/receipts/'+receipt.id)).status>=400);
  const stored=await app.db.tournaments.findOne_async({key:'cup'});assert(!JSON.stringify(stored).includes(png.toString('base64')));
 });
 it('keeps PDF receipts available after cancellation',async()=>{
  await post(entry);
  const bytes=Buffer.from('%PDF-1.4\nreceipt\n%%EOF');
  const response=await fetch(base+'/'+entry.id+'/receipts',{method:'POST',headers:{'X-File-Name':'Beleg.pdf'},body:bytes});
  assert.equal(response.status,200);const receipt=(await response.json()).expenses[0].receipts[0];
  await post({action:'cancel',reason:'Korrektur'},'/'+entry.id+'/status');
  const download=await fetch(base+'/'+entry.id+'/receipts/'+receipt.id);
  assert.equal(download.status,200);assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);
  assert.equal((await fetch(base+'/'+entry.id+'/receipts',{method:'POST',body:bytes})).status,400);
 });
 it('rejects unsupported and oversized receipts',async()=>{
  await post(entry);
  assert.equal((await fetch(base+'/'+entry.id+'/receipts',{method:'POST',body:'<html>test</html>'})).status,400);
  assert.equal((await fetch(base+'/'+entry.id+'/receipts',{method:'POST',body:Buffer.alloc(2048)})).status,413);
 });
 it('does not report success after a failed database write',async()=>{
  app.db.tournaments.update_async=async()=>{throw new Error('disk full');};assert.equal((await post(entry)).status,500);
  assert.deepEqual((await (await fetch(base)).json()).expenses,[]);
 });
});
