'use strict';

const { randomUUID } = require('crypto');
const { isDeepStrictEqual } = require('util');

function plan(documents, original, reason, date) {
 const note = String(reason).trim();
 const type = original.document_type + '_cancellation';
 const prefix = original.document_type === 'invoice' ? 'ST-RE' : 'ST-QU';
 let sequence = documents.filter(document => document.document_type === type).length + 1;
 let number;
 do { number = prefix + '-' + date.slice(0,4) + '-' + String(sequence++).padStart(4,'0'); }
 while (documents.some(document => document.document_number === number));
 const document = {...original, id:randomUUID(), document_type:type, document_number:number,
  voids_document_id:original.id, voids_document_number:original.document_number,
  original_issued_at:original.issued_at || original.created_at,
  status:'issued', issued_at:date, created_at:date, due_at:'',
  total:-Number(original.total), paid_total:0, open_total:0,
  lines:(original.lines || []).map(line=>({...line,quantity:-Number(line.quantity ?? 1),amount:-Number(line.amount),
   caused_by:(line.caused_by || []).map(cause=>({...cause,...(cause.amount == null ? {} : {amount:-Number(cause.amount)})}))})),
  cancellation_reason:note.slice(0,500),
  note:'Storno zu ' + (original.document_type === 'invoice' ? 'Rechnung ' : 'Quittung ') + original.document_number +
   ' vom ' + String(original.issued_at || original.created_at || '').slice(0,10) + '.\nGrund: ' + note.slice(0,500) +
   '\nNur der Beleg wird aufgehoben. Leistungen und Zahlungen bleiben unverändert. Dies bestätigt keine Rückzahlung.',
 };
 if (!Number.isFinite(document.total) || document.lines.some(line=>!Number.isFinite(line.amount))) throw new Error('Ungültige Belegbeträge.');
 const updated = {...original,status:'cancelled',cancelled_at:date,cancellation_reason:document.cancellation_reason,cancellation_document_id:document.id,cancellation_document_number:number};
 const next = documents.map(item=>item.id === original.id ? updated : item).concat(document);
 return {document, original:updated, documents:next};
}

// Document corrections never change charges, payments or BTP transfers.
module.exports = async function cancel(app, key, document_id, reason) {
 const note = String(reason || '').trim();
 if (!note) throw new Error('Bitte einen Stornogrund angeben.');
 for (let attempt = 0; attempt < 5; attempt++) {
  const tournament = await app.db.tournaments.findOne_async({key});
  if (!tournament) throw new Error('Turnier nicht gefunden.');
  const documents = tournament.accounting_documents || [];
  const original = documents.find(document => document.id === document_id);
  if (!original || !['invoice','receipt'].includes(original.document_type)) throw new Error('Rechnung oder Quittung nicht gefunden.');
  const existing = documents.find(document => document.voids_document_id === original.id);
  if (existing) return {document:existing, original};
  if (original.status === 'cancelled') throw new Error('Der Beleg ist bereits storniert.');
  const date = new Date(app.clock?.now_ms?.() ?? Date.now()).toISOString();
  const {document, original:updated, documents:next} = plan(documents, original, reason, date);
  const [count] = await app.db.tournaments.update_async({key,$where:function() {
   return isDeepStrictEqual(this.accounting_documents || [],documents);
  }},{$set:{accounting_documents:next}},{});
  if (!count) continue;
  for (const item of [updated,document]) require('./admin').notify_change(app,key,'registration_accounting_document',{document:item});
  return {document,original:updated};
 }
 throw new Error('Belege wurden gleichzeitig geändert. Bitte erneut versuchen.');
};

module.exports.plan = plan;
