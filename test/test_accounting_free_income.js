'use strict';
const assert = require('assert');
const admin = require('../bts/admin');
const database = require('../bts/database');
const call = (app, msg) => new Promise(resolve => admin.handle_registration_accounting_income(app, {respond: (_, err, response) => resolve({err, response})}, msg));
describe('Free accounting income', function() {
 let app, msg;
 beforeEach(async function() {
  app = {db: await database.init_test()};
  await new Promise((resolve, reject) => app.db.tournaments.insert({key: 'test'}, error => error ? reject(error) : resolve()));
  msg = {tournament_key: 'test', request_id: '0123456789abcdef', entry: {buyer_type: 'none', description: 'Spende', amount: '12,50', payment_method: 'cash'}};
 });
 it('atomically records a paid free-text position without a catalog item or BTP transfer', async function() {
  const result = await call(app, msg);
  assert.ifError(result.err);
  const [charge, payment] = result.response.entries;
  assert.equal(charge.kind, 'charge'); assert.equal(payment.kind, 'payment');
  assert.equal(charge.description, 'Spende'); assert.equal(charge.amount, 12.5);
  assert.equal(payment.amount, 12.5); assert.equal(charge.item_id, '');
  assert.deepEqual(payment.paid_position_ids, ['local:' + charge.id]);
  assert.deepEqual(payment.payment_allocations, [{target_type: 'open', position_ids: ['local:' + charge.id], amount: 12.5, invoice_id: '', invoice_number: ''}]);
  assert.deepEqual(payment.btp_payment_transfers, []);
  assert.equal((await app.db.tournaments.findOne_async({key: 'test'})).accounting_entries.length, 2);
 });
 it('handles concurrent retries once and rejects changed requests under the same identifier', async function() {
  const results = await Promise.all([call(app, msg), call(app, msg)]);
  results.forEach(result => assert.ifError(result.err));
  assert.deepEqual(results[0].response.entries, results[1].response.entries);
  msg.entry.amount = 20;
  assert((await call(app, msg)).err);
  assert.equal((await app.db.tournaments.findOne_async({key: 'test'})).accounting_entries.length, 2);
 });
 for (const entry of [{description: ' '}, {amount: 0}, {amount: -1}, {amount: 'abc'}, {amount: '1.234'}, {amount: 'Infinity'}, {payment_method: 'invalid'}]) {
  it('rejects invalid input without partial entries: ' + JSON.stringify(entry), async function() {
   Object.assign(msg.entry, entry);
   assert((await call(app, msg)).err);
   assert.equal((await app.db.tournaments.findOne_async({key: 'test'})).accounting_entries, undefined);
  });
 }
 it('books selected existing positions and a free income in one payment', async function() {
  await app.db.tournaments.update_async({key:'test'}, {$push:{accounting_entries:{id:'existing',kind:'charge',type:'other',buyer_type:'none',buyer_id:'none',amount:5,description:'Bestehender Posten'}}});
  msg.payment={payment_allocations:[{target_type:'open',position_ids:['local:existing'],amount:5}]};
  const result=await call(app,msg);assert.ifError(result.err);
  const [charge,payment]=result.response.entries;
  assert.equal(charge.amount,12.5);assert.equal(payment.amount,17.5);
  assert.equal(payment.payment_target_type,'mixed');
  assert.deepEqual(payment.paid_position_ids,['local:existing','local:'+charge.id]);
  assert.equal(payment.payment_allocations.reduce((sum,a)=>sum+a.amount,0),17.5);
  assert.ifError((await call(app,msg)).err);
  assert.equal((await app.db.tournaments.findOne_async({key:'test'})).accounting_entries.length,3);
 });
 it('leaves no partial income on a database error', async function() {
  app.db.tournaments.update_async = async () => { throw new Error('Write failed'); };
  assert.equal((await call(app, msg)).err.message, 'Write failed');
  assert.equal((await app.db.tournaments.findOne_async({key: 'test'})).accounting_entries, undefined);
 });
 it('preserves a named payer and ignores externally supplied payment allocations', async function() {
  Object.assign(msg.entry, {buyer_type: 'player', buyer_id: '7', player_id: '7', buyer_name: 'Mia', payment_method: 'card', paid_position_ids: ['fee:7'], btp_payment_transfers: [{amount: 12.5, player_id: '7'}]});
  const result = await call(app, msg);
  assert.ifError(result.err);
  assert.equal(result.response.entries[1].buyer_name, 'Mia');
  assert.equal(result.response.entries[1].payment_method, 'card');
  assert.deepEqual(result.response.entries[1].btp_payment_transfers, []);
 });
});
