'use strict';
const assert=require('assert');
const database=require('../bts/database');
const correct=require('../bts/payment_buyer');
const admin=require('../bts/admin');
describe('payment buyer correction',function(){
 let app,entry,buyer,expected;
 beforeEach(async function(){
  app={db:await database.init_test()};
  entry={id:'payment',kind:'payment',buyer_type:'state',buyer_id:'state_Bremen',buyer_name:'Bremen',amount:60,
   btp_payment_transfers:[{guid:'original-guid',player_id:'1',amount:60}],btp_payment_sync_status:'synced',payment_allocations:[{amount:60,position_ids:['fee:1']} ]};
  expected={buyer_type:entry.buyer_type,buyer_id:entry.buyer_id,buyer_name:entry.buyer_name};
  buyer={buyer_type:'club',buyer_id:'club_1BremerBC',buyer_name:'1. Bremer BC',club:'1. Bremer BC',state:'Bremen'};
  await new Promise((resolve,reject)=>app.db.tournaments.insert({key:'test',accounting_entries:[entry],accounting_documents:[{id:'receipt',buyer_name:'Bremen'}]},err=>err?reject(err):resolve()));
 });
 it('corrects the payer and keeps the old identity in history without altering payment or receipt',async function(){
  const result=await correct(app,'test','payment',buyer,expected,'Tatsächlicher Zahler war der Verein');
  assert.strictEqual(result.entry.buyer_type,'club');assert.strictEqual(result.entry.buyer_name,'1. Bremer BC');
  assert.strictEqual(result.entry.amount,60);assert.strictEqual(result.entry.btp_payment_sync_status,'synced');
  assert.deepStrictEqual(result.entry.btp_payment_transfers,entry.btp_payment_transfers);
  assert.deepStrictEqual(result.entry.payment_allocations,entry.payment_allocations);
  assert.strictEqual(result.entry.buyer_corrections[0].previous.buyer_name,'Bremen');
  const stored=await app.db.tournaments.findOne_async({key:'test'});
  assert.strictEqual(stored.accounting_documents[0].buyer_name,'Bremen');
  assert.strictEqual(stored.accounting_entries[0].buyer_name,'1. Bremer BC');
  await assert.rejects(correct(app,'test','payment',buyer,expected,'Erneut'),/inzwischen/);
 });
 it('rejects cancelled payments and invalid identities',async function(){
  await assert.rejects(correct(app,'test','payment',buyer,expected,''),/Korrekturgrund/);
  await assert.rejects(correct(app,'test','payment',{...buyer,buyer_type:'bad'},expected,'Fehler'),/gültigen/);
  await app.db.tournaments.update_async({key:'test'},{$push:{accounting_entries:{is_cancellation:true,voids_entry_id:'payment'}}},{});
  await assert.rejects(correct(app,'test','payment',buyer,expected,'Fehler'),/storniert/);
 });
 it('persists an explicit club payer when booking a payment through the admin handler',async function(){
  const result=await new Promise(resolve=>admin.handle_registration_accounting_entry(app,{respond:(_msg,err,response)=>resolve({err,response})},{tournament_key:'test',entry:{...entry,...buyer,player_id:buyer.buyer_id,player_name:buyer.buyer_name,type:'other',quantity:1,unit_price:60,description:'Vereinszahlung',btp_payment_transfers:[]}}));
  assert.ifError(result.err);assert.strictEqual(result.response.entry.buyer_type,'club');assert.strictEqual(result.response.entry.buyer_name,'1. Bremer BC');
 });
});
