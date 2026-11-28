/* exported btsAccountingStock */
'use strict';
// Payments do not move article quantities: count charge positions only once.
var btsAccountingStock = function(items, entries, mandatoryPositions = []) {
 const voided = new Set(entries.filter(e => e?.kind === 'charge' && e.is_cancellation && e.voids_entry_id).map(e => String(e.voids_entry_id)));
 const totals = new Map();
 const add = e => {
  const quantity = Number(e.quantity);
  if (!e.item_id || !Number.isFinite(quantity)) return;
  const key = String(e.item_id);
  totals.set(key, (totals.get(key) || 0) + quantity);
 };
 entries.forEach(e => {
  if(e?.kind === 'charge' && !e.is_cancellation && !voided.has(String(e.id))) add(e);
 });
 const seen = new Set();
 mandatoryPositions.forEach(e => {
  if (!e?.position_id || seen.has(e.position_id)) return;
  seen.add(e.position_id);add(e);
 });
 return new Map(items.map(item => {
  const booked = Number((totals.get(String(item.id)) || 0).toFixed(8));
  const initial = item.initial_stock;
  return [String(item.id), {booked, current:initial == null ? null : Number((Number(initial) - booked).toFixed(8))}];
 }));
};
if (typeof module !== 'undefined' && module.exports) module.exports = btsAccountingStock;
