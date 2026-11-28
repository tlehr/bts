'use strict';
const assert = require('assert');
const database = require('../bts/database');
const cancel = require('../bts/document_cancel');
const admin = require('../bts/admin');

describe('accounting document cancellation', function() {
 let app, original, entries;
 beforeEach(async function() {
  app={db:await database.init_test(),clock:{now_ms:()=>1700000000000}};
  original={id:'invoice',document_type:'invoice',document_number:'RE-2023-TEST-0001',status:'issued',
   buyer_type:'club',buyer_id:'club_test',buyer_name:'Testverein',total:50,issued_at:'2023-11-01',
   lines:[{position_id:'one',position_ids:['one'],description:'Meldegeld',quantity:2,unit_price:25,amount:50}]};
  entries=[{id:'payment',kind:'payment',amount:20,payment_allocations:[{target_type:'invoice',invoice_id:'invoice',amount:20}]}];
  await new Promise((resolve,reject)=>app.db.tournaments.insert({key:'test',accounting_documents:[original],accounting_entries:entries},err=>err?reject(err):resolve()));
 });
 it('creates one numbered inverse document under concurrent retries without changing payments or original contents',async function() {
  const results=await Promise.all([cancel(app,'test','invoice','Falscher Empfänger'),cancel(app,'test','invoice','Falscher Empfänger')]);
  assert.strictEqual(results[0].document.id,results[1].document.id);
  const {document,original:updated}=results[0];
  assert.strictEqual(document.total,-50);
  assert.strictEqual(document.document_type,'invoice_cancellation');
  assert.strictEqual(document.lines[0].quantity,-2);
  assert.strictEqual(document.lines[0].unit_price,25);
  assert.strictEqual(document.lines[0].amount,-50);
  assert.strictEqual(document.voids_document_number,original.document_number);
  assert.strictEqual(updated.status,'cancelled');
  assert.strictEqual(updated.cancellation_document_id,document.id);
  assert.deepStrictEqual(updated.lines,original.lines);
  assert.strictEqual(updated.total,original.total);
  const tournament=await app.db.tournaments.findOne_async({key:'test'});
  assert.strictEqual(tournament.accounting_documents.length,2);
  assert.deepStrictEqual(tournament.accounting_entries,entries);
 });
 it('allows receipt cancellation without reversing the payment and rejects cancellation documents',async function() {
  await app.db.tournaments.update_async({key:'test'},{$set:{'accounting_documents.0.document_type':'receipt','accounting_documents.0.payment_entry_id':'payment'}},{});
  const {document}=await cancel(app,'test','invoice','Doppelte Quittung');
  assert.strictEqual(document.document_type,'receipt_cancellation');
  await assert.rejects(cancel(app,'test',document.id,'Fehler'),/nicht gefunden/);
  await assert.rejects(cancel(app,'test','invoice',''),/Stornogrund/);
  assert.deepStrictEqual((await app.db.tournaments.findOne_async({key:'test'})).accounting_entries,entries);
 });
 it('releases invoice positions for a new document and preserves number uniqueness',async function() {
  await cancel(app,'test','invoice','Falscher Empfänger');
  const result=await new Promise(resolve=>admin.handle_registration_accounting_document(app,{respond:(_msg,err,response)=>resolve({err,response})},
   {tournament_key:'test',document:{...original,buyer_name:'Richtiger Verein'}}));
  assert.ifError(result.err);
  assert.notStrictEqual(result.response.document.document_number,original.document_number);
  const repeated=await new Promise(resolve=>admin.handle_registration_accounting_document(app,{respond:(_msg,err)=>resolve(err)},
   {tournament_key:'test',document:original}));
  assert(repeated.message.includes('already used'));
 });
 it('rejects missing documents through the real admin handler',async function() {
  const err=await new Promise(resolve=>admin.handle_registration_accounting_document_cancel(app,{respond:(_msg,error)=>resolve(error)},
   {tournament_key:'test',document_id:'missing',reason:'Fehler'}));
  assert(err.message.includes('nicht gefunden'));
 });
});
