'use strict';
const assert = require('assert');
const database = require('../bts/database');
const admin = require('../bts/admin');
const cancel = require('../bts/payment_cancel');
const cancelDocument = require('../bts/document_cancel');
const manager = require('../bts/btp_manager');
const call = (handler, app, msg) => new Promise(resolve => handler(app, {respond:(_msg, error, response) => resolve({error, response})}, {tournament_key:'test', ...msg}));

describe('Receipt lifecycle when cancelling and rebooking a club payment', function() {
 let app, payment, receipt, invoice, updatePayments;
 const read = () => app.db.tournaments.findOne_async({key:'test'});
 const rebook = async () => {
  const result = await call(admin.handle_registration_accounting_entry, app, {entry:payment});
  assert.ifError(result.error);return result.response.entry;
 };
 const issue = entry => call(admin.handle_registration_accounting_document, app, {document:{...receipt, payment_entry_id:entry.id}});
 beforeEach(async function() {
  app = {db:await database.init_test(), clock:{now_ms:() => Date.parse('2026-11-29T08:00:00Z')}};
  updatePayments = manager.update_payments;manager.update_payments = () => false;
  payment = {id:'club-payment', kind:'payment', type:'other', buyer_type:'club', buyer_id:'club_ATSV_Habenhausen', buyer_name:'ATSV Habenhausen',
   amount:38, quantity:1, unit_price:38, payment_method:'cash', payment_target_type:'open',
   paid_position_ids:['fee:10:1:main_draw'], payment_allocations:[{target_type:'open', amount:38, position_ids:['fee:10:1:main_draw']}]};
  receipt = {id:'receipt', document_type:'receipt', document_number:'QU-2026-TEST-0001', status:'paid', payment_entry_id:payment.id,
   buyer_type:payment.buyer_type, buyer_id:payment.buyer_id, buyer_name:payment.buyer_name, total:38, paid_total:38, open_total:0, issued_at:'2026-11-28',
   lines:[{description:'Meldegeld', quantity:2, unit_price:19, amount:38, position_ids:['fee:10:1:main_draw'], caused_by:[{label:'Spieler A', amount:38}]}]};
  invoice = {...receipt, id:'invoice', document_type:'invoice', document_number:'RE-2026-TEST-0001', status:'issued'};
  await new Promise((resolve, reject) => app.db.tournaments.insert({key:'test', accounting_entries:[payment], accounting_documents:[receipt, invoice]}, error => error ? reject(error) : resolve()));
 });
 afterEach(() => {manager.update_payments = updatePayments;});
 it('atomically cancels the receipt once, keeps its contents and the invoice, and permits a new receipt for the rebooking', async function() {
  const results = await Promise.all([cancel(app,'test',payment.id,'Falsche Zahlart',38), cancel(app,'test',payment.id,'Falsche Zahlart',38)]);
  assert.strictEqual(results[0].entry.id, results[1].entry.id);
  const current = await read(), original = current.accounting_documents.find(document => document.id === receipt.id);
  const inverse = current.accounting_documents.find(document => document.document_type === 'receipt_cancellation');
  assert.strictEqual(current.accounting_entries.length, 2);assert.strictEqual(current.accounting_documents.length, 3);
  assert.strictEqual(original.status, 'cancelled');assert.deepStrictEqual(original.lines, receipt.lines);
  assert.strictEqual(original.issued_at, receipt.issued_at);assert.strictEqual(original.cancellation_document_id, inverse.id);
  assert.strictEqual(inverse.total, -38);assert.strictEqual(inverse.lines[0].amount, -38);assert.strictEqual(inverse.lines[0].caused_by[0].amount, -38);
  assert.match(inverse.note, /Stornierung der zugehörigen Zahlung/);assert.deepStrictEqual(current.accounting_documents.find(document => document.id === invoice.id), invoice);
  assert.strictEqual(results[0].documents.length, 2);assert.strictEqual(results[1].documents.length, 2);
  const next = await rebook(), result = await issue(next);assert.ifError(result.error);
  assert.notStrictEqual(result.response.document.document_number, receipt.document_number);
  assert.match((await issue(next)).error.message, /already used/);
 });
 it('also recognises a consolidated receipt by its local payment references', async function() {
  await app.db.tournaments.update_async({key:'test'}, {$set:{'accounting_documents.0.payment_entry_id':'', 'accounting_documents.0.lines.0.position_ids':['local:' + payment.id]}});
  const result = await cancel(app,'test',payment.id,'Fehler',38);
  assert.strictEqual(result.documents.length, 2);assert.strictEqual((await read()).accounting_documents[0].status, 'cancelled');
 });
 it('repairs a conflicting receipt left by an older payment cancellation when issuing the replacement receipt', async function() {
  await app.db.tournaments.update_async({key:'test'}, {$push:{accounting_entries:{...payment, id:'legacy-cancellation', is_cancellation:true, voids_entry_id:payment.id, amount:-38, note:'Falsche Zahlart'}}});
  const next = await rebook(), result = await issue(next);assert.ifError(result.error);
  assert.strictEqual(result.response.documents.length, 2);
  const current = await read();assert.strictEqual(current.accounting_documents[0].status, 'cancelled');
  assert.strictEqual(current.accounting_documents.filter(document => document.document_type === 'receipt_cancellation').length, 1);
  assert.strictEqual(current.accounting_documents.filter(document => document.document_type === 'receipt' && document.status !== 'cancelled').length, 1);
  assert.strictEqual(current.accounting_entries.length, 3, 'repairing a receipt must never book another payment');
 });
 it('still rejects duplicate positions covered by a valid receipt', async function() {
  const next = await rebook(), result = await issue(next);
  assert.match(result.error.message, /already used/);assert.deepStrictEqual((await read()).accounting_documents, [receipt, invoice]);
 });
 it('also repairs the old receipt when an already booked replacement payment is selected through Beleg', async function() {
  await app.db.tournaments.update_async({key:'test'}, {$push:{accounting_entries:{...payment, id:'legacy-cancellation', is_cancellation:true, voids_entry_id:payment.id, amount:-38, note:'Fehler'}}});
  const next = await rebook();
  const result = await call(admin.handle_registration_accounting_document, app, {document:{...receipt, payment_entry_id:'',
   lines:receipt.lines.map(line => ({...line, itemized:true, position_ids:['local:' + next.id]}))}});
  assert.ifError(result.error);assert.strictEqual(result.response.documents.length, 2);
  const current = await read();assert.strictEqual(current.accounting_documents[0].status, 'cancelled');assert.strictEqual(current.accounting_entries.length, 3);
 });
 it('does not repair unrelated historical receipts while issuing a receipt for another buyer and other positions', async function() {
  await app.db.tournaments.update_async({key:'test'}, {$push:{accounting_entries:{...payment, id:'legacy-cancellation', is_cancellation:true, voids_entry_id:payment.id, amount:-38, note:'Fehler'}}});
  const result = await call(admin.handle_registration_accounting_document, app, {document:{...receipt, payment_entry_id:'', buyer_id:'other-club',
   lines:receipt.lines.map(line => ({...line, position_ids:['local:other-payment']}))}});
  assert.ifError(result.error);assert.deepStrictEqual(result.response.documents, []);assert.deepStrictEqual((await read()).accounting_documents[0], receipt);
 });
 it('does not issue a new receipt for the cancelled payment itself', async function() {
  await cancel(app,'test',payment.id,'Fehler',38);
  assert.match((await issue(payment)).error.message, /Zahlung.*storniert/);
 });
 it('does not duplicate a document cancellation that was already made separately', async function() {
  await cancelDocument(app,'test',receipt.id,'Falscher Beleg');
  assert.strictEqual((await cancel(app,'test',payment.id,'Fehler',38)).documents.length, 0);
  assert.strictEqual((await read()).accounting_documents.length, 3);
 });
 it('leaves payment and receipt intact if the combined cancellation cannot be saved', async function() {
  app.db.tournaments.update_async = async () => {throw Error('Write failed');};
  await assert.rejects(cancel(app,'test',payment.id,'Fehler',38), /Write failed/);
  const current = await read();assert.deepStrictEqual(current.accounting_entries, [payment]);assert.deepStrictEqual(current.accounting_documents, [receipt, invoice]);
 });
 it('does not partly repair historical receipts if the requested new receipt is invalid', async function() {
  await app.db.tournaments.update_async({key:'test'}, {$push:{accounting_entries:{...payment, id:'legacy-cancellation', is_cancellation:true, voids_entry_id:payment.id, amount:-38, note:'Fehler'}}});
  const next = await rebook();
  const result = await call(admin.handle_registration_accounting_document, app, {document:{...receipt, payment_entry_id:next.id, total:0}});
  assert(result.error);assert.deepStrictEqual((await read()).accounting_documents, [receipt, invoice]);
 });
 it('rejects malformed historical receipt amounts through the handler without changing anything', async function() {
  await app.db.tournaments.update_async({key:'test'}, {$set:{'accounting_documents.0.total':'invalid'}, $push:{accounting_entries:{...payment, id:'legacy-cancellation', is_cancellation:true, voids_entry_id:payment.id, amount:-38, note:'Fehler'}}});
  const next = await rebook(), before = await read(), result = await issue(next);
  assert.match(result.error.message, /Belegbeträge/);assert.deepStrictEqual((await read()).accounting_documents, before.accounting_documents);
 });
 it('keeps concurrent receipt creation and payment cancellation consistent', async function() {
  await app.db.tournaments.update_async({key:'test'}, {$set:{accounting_documents:[invoice]}});
  await Promise.all([issue(payment), cancel(app,'test',payment.id,'Fehler',38)]);
  const current = await read();
  assert(current.accounting_entries.some(entry => entry.is_cancellation));
  assert(!current.accounting_documents.some(document => document.document_type === 'receipt' && document.status !== 'cancelled' && document.payment_entry_id === payment.id));
 });
});
