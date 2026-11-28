'use strict';
const {isDeepStrictEqual} = require('util');
module.exports = async function(app,key,id,buyer,expected,reason) {
 if (!buyer || !['player','club','state','none'].includes(buyer.buyer_type) || !/^[A-Za-z0-9:_-]{1,120}$/.test(buyer.buyer_id || '') || !String(buyer.buyer_name || '').trim()) throw new Error('Bitte einen gültigen Zahler auswählen.');
 if (!String(reason || '').trim()) throw new Error('Bitte einen Korrekturgrund angeben.');
 for (let attempt=0;attempt<5;attempt++) {
  const tournament=await app.db.tournaments.findOne_async({key});
  const entries=tournament?.accounting_entries || [];
  const index=entries.findIndex(entry=>entry.id===id && entry.kind==='payment' && !entry.is_cancellation);
  if(index<0) throw new Error('Zahlung nicht gefunden.');
  const original=entries[index];
  if(entries.some(entry=>entry.is_cancellation && entry.voids_entry_id===id)) throw new Error('Die Zahlung wurde bereits storniert.');
  if(original.buyer_type!==expected?.buyer_type || original.buyer_id!==expected?.buyer_id || original.buyer_name!==expected?.buyer_name) throw new Error('Der Zahler wurde inzwischen geändert. Bitte neu laden.');
  const fields={buyer_type:buyer.buyer_type,buyer_id:buyer.buyer_id,buyer_name:String(buyer.buyer_name).trim().slice(0,200),
   player_id:buyer.buyer_id,player_name:String(buyer.buyer_name).trim().slice(0,200),club:String(buyer.club || '').slice(0,200),state:String(buyer.state || '').slice(0,120)};
  const previous=Object.fromEntries(Object.keys(fields).map(field=>[field,original[field]]));
  const entry={...original,...fields,buyer_corrections:[...(original.buyer_corrections || []),{previous,corrected:fields,reason:String(reason).trim().slice(0,500),at:new Date(app.clock?.now_ms?.() ?? Date.now()).toISOString()}]};
  const [count]=await app.db.tournaments.update_async({key,$where:function(){return isDeepStrictEqual(this.accounting_entries || [],entries);}},{$set:{['accounting_entries.'+index]:entry}},{});
  if(!count) continue;
  require('./admin').notify_change(app,key,'registration_accounting_entry',{entry});
  return {entry};
 }
 throw new Error('Buchungen wurden gleichzeitig geändert. Bitte erneut versuchen.');
};
