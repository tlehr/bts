'use strict';

const documentCancellation = require('./document_cancel');
const positions = document => (document.lines || []).flatMap(line => line.position_ids || [line.position_id || line.entry_id].filter(Boolean));

// Plan receipt reversals without touching the database. The caller commits the
// payment reversal or replacement receipt in the same atomic tournament write.
module.exports = function plan(tournament, {date, paymentIds, positionIds, buyer} = {}) {
 const cancellations = (tournament.accounting_entries || []).filter(entry => entry.kind === 'payment' && entry.is_cancellation && entry.voids_entry_id
  && (!paymentIds || paymentIds.includes(entry.voids_entry_id)));
 let documents = tournament.accounting_documents || [];
 const changed = [];
 for (const receipt of documents) {
  if (receipt.document_type !== 'receipt' || receipt.status === 'cancelled') continue;
  const ids = positions(receipt);
  const sameBuyer = buyer && receipt.buyer_type === buyer.type && String(receipt.buyer_id || receipt.player_id) === buyer.id;
  if (positionIds && !sameBuyer && !ids.some(id => positionIds.includes(id))) continue;
  const cancellation = cancellations.find(entry => receipt.payment_entry_id === entry.voids_entry_id || ids.includes('local:' + entry.voids_entry_id));
  if (!cancellation) continue;
  const result = documentCancellation.plan(documents, receipt, cancellation.note || 'Zahlung storniert', date);
  result.document.note = 'Storno zur Quittung ' + receipt.document_number + ' wegen Stornierung der zugehörigen Zahlung.\nGrund: ' + result.document.cancellation_reason + '\nDieser Beleg bestätigt keine Rückzahlung.';
  result.original.payment_cancellation_entry_id = result.document.payment_cancellation_entry_id = cancellation.id;
  documents = result.documents;
  changed.push(result.original, result.document);
 }
 return {documents, changed};
};
