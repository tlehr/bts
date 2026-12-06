'use strict';
const assert=require('assert');
const readbacks=require('../bts/payment_readbacks');

describe('BTP payment readback matching without GUIDs',function(){
 const transfer={guid:'sent-guid',player_id:'3',amount:30,payment_type:1,payment_date:'2026-11-28T12:19:56.737Z'};
 const payment={id:30,player_id:3,guid:'',amount:30,payment_type:1,payment_date:'2026-11-28 13:19.737'};
 const tournament=(payments=[payment],transfers=[transfer])=>({accounting_entries:[{kind:'payment',btp_payment_transfers:transfers}],btp_payments:{payments}});
 it('matches old imports, UTC timestamps and Berlin summer time',()=>{
  for(const date of [payment.payment_date,transfer.payment_date,'2026-11-28T13:19:56.737+01:00']) {
   const imported={...payment,payment_date:date};assert(readbacks(tournament([imported])).has(imported));
  }
  const imported={...payment,payment_date:'2026-07-28 14:19.737'};
  assert(readbacks(tournament([imported],[{...transfer,payment_date:'2026-07-28T12:19:56.737Z'}])).has(imported));
 });
 it('keeps records for a different player, amount, payment type or timestamp separate',()=>{
  for(const patch of [{player_id:4},{amount:20},{amount:-30},{payment_type:3},{payment_date:'2026-11-28 13:20.737'},
   {payment_date:'2026-11-28 13:19.738'},{payment_date:'2026-11-28T13:19:56.737Z'},{payment_date:''},{payment_date:'invalid'}]) {
   assert.equal(readbacks(tournament([{...payment,...patch}])).size,0);
  }
 });
 it('matches full BTP wall clocks independently of the server or browser time zone',()=>{
  const oldZone=process.env.TZ;
  try {
   for(const zone of ['UTC','Europe/Berlin','America/New_York']) {
    process.env.TZ=zone;
    const imported={...payment,payment_date:'2026-11-28 13:19:56.737'};
    assert(readbacks(tournament([imported])).has(imported));
    assert.equal(readbacks(tournament([{...imported,payment_date:'2026-11-28 14:19:56.737'}])).size,0);
   }
  } finally {if(oldZone===undefined) delete process.env.TZ;else process.env.TZ=oldZone;}
 });
 it('requires uniqueness on both sides when old timestamps omit seconds',()=>{
  assert.equal(readbacks(tournament([payment,{...payment,id:31}])).size,0);
  assert.equal(readbacks(tournament([payment],[transfer,{...transfer,guid:'other-guid',payment_date:'2026-11-28T12:19:57.737Z'}])).size,0);
 });
 it('does not consume another cash record when the transfer already has a GUID readback',()=>{
  assert.equal(readbacks(tournament([payment,{...payment,id:31,guid:'SENT-GUID'}])).size,0);
 });
 it('deduplicates repeated transfer references from cancellations and corrections',()=>{
  const t=tournament();t.accounting_entries.push({kind:'payment',original_btp_payment_transfers:[transfer]});
  assert.equal(readbacks(t).size,1);
 });
 it('does not guess between conflicting records that reuse a GUID',()=>{
  assert.equal(readbacks(tournament([payment],[transfer,{...transfer,amount:20}])).size,0);
 });
 it('recognizes inverse payments independently of their originals',()=>{
  const inverse={...payment,amount:-30};
  assert(readbacks(tournament([inverse],[{...transfer,amount:-30}])).has(inverse));
 });
 it('assigns repeated negative readbacks to their single logged cancellation',()=>{
  const inverse={...transfer,amount:-30,is_cancellation:true};
  const copies=[101,104,116].map(id=>({...payment,id,amount:-30}));
  const t=tournament(copies,[inverse]);
  assert.equal(readbacks(t).size,3);
  assert.deepEqual([...readbacks.confirmed_guids(t)],['SENT-GUID']);
  const unrelated={...copies[0],id:117,payment_date:'2026-11-28 13:20.737'};
  t.btp_payments.payments.push(unrelated);
  assert.equal(readbacks(t).size,3);assert(!readbacks(t).has(unrelated));
 });
 it('retains ambiguous inverse readbacks when two logged transfers could own them',()=>{
  const inverse={...transfer,amount:-30,is_cancellation:true};
  const copies=[101,104].map(id=>({...payment,id,amount:-30}));
  assert.equal(readbacks(tournament(copies,[inverse,{...inverse,guid:'other-guid'}])).size,0);
 });
 it('recognizes repeated positive readbacks with either per-transfer ACKs or an older synced batch',()=>{
  for(const confirmation of [{btp_payment_acknowledged_guids:['SENT-GUID']},{btp_payment_sync_status:'synced'}]) {
   const copies=[101,104].map(id=>({...payment,id})),t=tournament(copies);
   assert.equal(readbacks(t).size,0);
   Object.assign(t.accounting_entries[0],confirmation);
   assert.equal(readbacks(t).size,2);
   const independent={...payment,id:120,payment_date:'2026-11-28 13:20.737'};
   t.btp_payments.payments.push(independent);
   assert.equal(readbacks(t).size,2);assert(!readbacks(t).has(independent));
  }
 });
 it('does not resolve conflicting positive transfers merely because their batch is synced',()=>{
  const copies=[101,104].map(id=>({...payment,id}));
  const t=tournament(copies,[transfer,{...transfer,guid:'another-transfer'}]);
  t.accounting_entries[0].btp_payment_sync_status='synced';
  assert.equal(readbacks(t).size,0);
 });
 it('leaves unknown methods, missing identifiers and non-payment records unpaired',()=>{
  assert.equal(readbacks(tournament([payment],[{...transfer,guid:''}])).size,0);
  assert.equal(readbacks(tournament([{...payment,payment_type:0}],[{...transfer,payment_type:0}])).size,0);
  const t=tournament();t.accounting_entries[0].kind='charge';assert.equal(readbacks(t).size,0);
 });
 for(const type of [1,2,3]) for(const withGuid of [false,true]) {
  it('keeps only independent BTP payments for method '+type+' with GUIDs='+withGuid+' throughout cancellation readback',()=>{
   const original={...transfer,payment_type:type},inverse={...transfer,guid:'inverse-guid',amount:-30,payment_type:type,payment_date:'2026-12-01T00:37:29.864Z',is_cancellation:true};
   const imported={...payment,payment_type:type,guid:withGuid?original.guid:''};
   const refund={...imported,id:200,amount:-30,guid:withGuid?inverse.guid:'',payment_date:'2026-12-01 01:37:29.864'};
   const independent={...imported,id:300,guid:'independent',payment_date:'2026-11-29T12:19:56.737Z'};
   const t={accounting_entries:[{kind:'payment',id:'original',btp_payment_transfers:[original],btp_payment_sync_status:'synced'},
    {kind:'payment',id:'inverse',is_cancellation:true,voids_entry_id:'original',btp_payment_transfers:[inverse],original_btp_payment_transfers:[original]}]};
   for(const stage of [[],[imported],[refund],[imported,refund],[refund,imported,{...refund,id:201},{...imported,id:101}]]) {
    t.btp_payments={payments:[...stage,independent]};
    const before=JSON.stringify(t);
    assert.deepEqual(readbacks.external_payments(t),[independent]);
    t.btp_payments.payments.reverse();
    assert.deepEqual(readbacks.external_payments(t),[independent]);
    t.btp_payments.payments.reverse();assert.equal(JSON.stringify(t),before,'reconciliation must not change the ledger');
   }
  });
 }
 it('does not subtract player totals when a separate payment arrives before a local readback',()=>{
  const independent={...payment,id:400,amount:10,payment_date:'2026-11-29 13:19.737'};
  assert.deepEqual(readbacks.external_payments(tournament([independent])),[independent]);
 });
 it('distinguishes imported sources that have the same numeric BTP id for different players',()=>{
  const other={...payment,player_id:4};
  const t={accounting_entries:[{kind:'payment',is_cancellation:true,btp_source_payment:payment}],btp_payments:{payments:[payment,other]}};
  assert.deepEqual(readbacks.external_payments(t),[other]);
 });
 it('does not count identical confirmed original and replacement transfers again after position corrections',()=>{
  const original={...transfer},replacement={...transfer,guid:'replacement-guid'};
  const imports=[101,102].map(id=>({...payment,id,payment_date:'2026-11-28 13:19:56.737'}));
  const t={accounting_entries:[{id:'original',kind:'payment',btp_payment_sync_status:'synced',btp_payment_transfers:[original]},
   {id:'replacement',kind:'payment',btp_payment_sync_status:'synced',btp_payment_transfers:[replacement]}],btp_payments:{payments:imports}};
  assert.equal(readbacks.match(t).size,0,'an ambiguous readback cannot confirm a particular GUID');
  assert.deepEqual(readbacks.external_payments(t),[],'money already recorded locally is not additional income');
  t.accounting_entries.forEach(entry=>{entry.btp_payment_sync_status='pending';});
  assert.equal(readbacks.external_payments(t).length,2,'unconfirmed ambiguous records still require review');
 });
});
