'use strict';

const { randomUUID } = require('crypto');
const { isDeepStrictEqual } = require('util');

// Keep the original payment and its allocations as the audit record. A separate
// inverse payment uses new GUIDs, so retries cannot duplicate the BTP reversal.
module.exports = async function cancel(app, key, entry_id, reason, expected_amount) {
 if (!String(reason || '').trim()) throw new Error('Bitte einen Stornogrund angeben.');
 for (let attempt = 0; attempt < 5; attempt++) {
  const tournament = await app.db.tournaments.findOne_async({key});
  if (!tournament) throw new Error('Turnier nicht gefunden.');
  const entries = tournament.accounting_entries || [], documents = tournament.accounting_documents || [];
  const existing = entries.find(entry => entry.kind === 'payment' && entry.is_cancellation && entry.voids_entry_id === entry_id);
  if (existing) return {entry:existing, documents:documents.filter(document => document.payment_cancellation_entry_id === existing.id)};
  let original = entries.find(entry => entry.id === entry_id);
  if (!original && String(entry_id).startsWith('btp:')) {
   const remote = (tournament.btp_payments?.payments || []).find(payment => 'btp:' + (payment.guid || payment.id) === entry_id);
   if (remote?.guid && entries.some(entry => !entry.is_cancellation && (entry.btp_payment_transfers || []).some(transfer => transfer.guid === remote.guid))) throw new Error('Bitte die zugehörige BTS-Zahlung stornieren.');
   if (remote && Number(remote.amount) > 0) original = {id:entry_id,kind:'payment',amount:Number(remote.amount),
    buyer_type:'player',buyer_id:String(remote.player_id),player_id:String(remote.player_id),unit_price:Number(remote.amount),
    description:'BTP-Zahlung',btp_payment_sync_status:'synced',btp_source_payment:remote,
    btp_payment_transfers:[{guid:remote.guid,player_id:String(remote.player_id),amount:Number(remote.amount),payment_type:remote.payment_type}]};
  }
  if (!original || original.kind !== 'payment' || original.is_cancellation || !Number.isFinite(Number(original.amount)) || Number(original.amount) <= 0) throw new Error('Zahlung nicht gefunden.');
  if (expected_amount != null && Number(original.amount) !== Number(expected_amount)) throw new Error('Der Zahlungsbetrag wurde inzwischen geändert. Bitte neu prüfen.');
  const date = new Date(app.clock?.now_ms?.() ?? Date.now()).toISOString();
  const transfers = require('./btp_conn').accounting_reconstructed_btp_payment_transfers(tournament,original).map(transfer => ({...transfer,
   guid: '{' + randomUUID().toUpperCase() + '}', amount: -Math.abs(Number(transfer.amount)), payment_date: date, is_cancellation: true}));
  if (transfers.some(transfer => !Number.isFinite(transfer.amount) || transfer.amount === 0)) throw new Error('Ungültige BTP-Zahlungszuordnung.');
  const entry = {...original, id: randomUUID(), kind: 'payment', is_cancellation: true, voids_entry_id: entry_id,
   description: 'Storno ' + (original.description || 'Zahlung'), amount: -Math.abs(original.amount), quantity: -1,
   note: String(reason).trim().slice(0,500), original_btp_payment_transfers: require('./btp_conn').accounting_reconstructed_btp_payment_transfers(tournament,original), created_at: date, purchase_at: date,
   btp_payment_transfers: transfers, btp_payment_needsync: transfers.length > 0,
   btp_payment_sync_status: transfers.length ? 'pending' : ''};
  for (const field of ['btp_payment_sent_at','btp_payment_sending_at','btp_payment_synced_at']) delete entry[field];
  const receipts = require('./accounting_receipt_cancellations')({...tournament, accounting_entries:entries.concat(entry)}, {date, paymentIds:[entry_id]});
  const [count] = await app.db.tournaments.update_async({key, $where: function() {
   return isDeepStrictEqual(this.accounting_entries || [], entries) && isDeepStrictEqual(this.accounting_documents || [], documents) && (!original.btp_source_payment || isDeepStrictEqual(this.btp_payments,tournament.btp_payments));
  }}, {$push:{accounting_entries:entry}, ...(receipts.changed.length ? {$set:{accounting_documents:receipts.documents}} : {})}, {});
  if (!count) continue;
  require('./admin').notify_change(app,key,'registration_accounting_entry',{entry});
  for (const document of receipts.changed) require('./admin').notify_change(app,key,'registration_accounting_document',{document});
  if (transfers.length) require('./btp_manager').update_payments(app,key,transfers,entry.id);
  return {entry, documents:receipts.changed};
 }
 throw new Error('Buchungen wurden gleichzeitig geändert. Bitte erneut versuchen.');
};
