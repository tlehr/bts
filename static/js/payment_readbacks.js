'use strict';

// Shared by the cash register, payment sync and accounting UI. Never match
// payments by buyer totals: player, signed amount, method and date must agree.
var payment_readbacks = (function() {
const guid=value=>String(value||'').trim().toUpperCase();
function match(tournament,extraTransfers=[]) {
 const payments=tournament.btp_payments?.payments||[],transfers=new Map(),conflicts=new Set(),dateCache=new Map();
 const retryEvidence=new Set();
 const transferData=transfer=>JSON.stringify([String(transfer.player_id),Number(transfer.amount),Number(transfer.payment_type),transfer.payment_date]);
 const importedGuids=new Set(payments.map(p=>guid(p.guid||p.GUID)).filter(Boolean));
 const addTransfers=(list,entry={})=>{
  for(const transfer of list) {
   const id=guid(transfer.guid||transfer.GUID);
   if(!id||importedGuids.has(id)||conflicts.has(id)) continue;
   if(transfers.has(id)&&transferData(transfers.get(id))!==transferData(transfer)) {
    transfers.delete(id);conflicts.add(id);
   } else transfers.set(id,transfer);
   // A logged inverse or persisted write confirmation identifies retry copies.
   // Older senders saved only the completed batch's synced state, without
   // per-transfer ACKs. Other duplicate legacy imports remain ambiguous.
   if(((entry.is_cancellation||transfer.is_cancellation)&&Number(transfer.amount)<0)||
    entry.btp_payment_sync_status==='synced'||
    (entry.btp_payment_acknowledged_guids||[]).some(value=>guid(value)===id)) retryEvidence.add(id);
  }
 };
 for(const entry of tournament.accounting_entries||[]) {
  if(entry.kind!=='payment') continue;
  addTransfers([...(entry.btp_payment_transfers||[]),...(entry.original_btp_payment_transfers||[])],entry);
 }
 addTransfers(extraTransfers);
 const dateKeys=(value,omitSeconds=false)=>{
  const text=String(value||''),cacheKey=text+'|'+omitSeconds;
  if(dateCache.has(cacheKey)) return dateCache.get(cacheKey);
  // Older BTS imports stored minute.millisecond, omitting the seconds.
  const legacy=text.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})\.(\d{3})$/);
  const wallClock=text.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}):(\d{2})(?:\.(\d{1,3}))?$/);
  let keys=[];
  if(legacy) keys=[text];
  // BTP returns a wall clock without a time zone. Do not reinterpret it in
  // the browser's/server's own zone, which would produce different matches.
  else if(wallClock) keys=[wallClock[1]+' '+wallClock[2]+(omitSeconds?'':':'+wallClock[3])+'.'+String(wallClock[4]||'').padEnd(3,'0')];
  else if(text) {
   const date=new Date(text);
   if(Number.isFinite(date.getTime())) keys=['UTC','Europe/Berlin'].map(timeZone=>{
    const parts=Object.fromEntries(new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date).map(p=>[p.type,p.value]));
    return parts.year+'-'+parts.month+'-'+parts.day+' '+parts.hour+':'+parts.minute+(omitSeconds?'':':'+parts.second)+'.'+String(date.getUTCMilliseconds()).padStart(3,'0');
   });
  }
  dateCache.set(cacheKey,keys);return keys;
 };
 const signature=payment=>{
  const amount=Number(String(payment.amount??'').replace(',','.')),type=Number(payment.payment_type),player=String(payment.player_id??'').trim();
  return /^\d+$/.test(player)&&Number.isFinite(amount)&&amount!==0&&[1,2,3].includes(type)?JSON.stringify([player,Math.round(amount*100),type]):null;
 };
 const bySignature=new Map();
 for(const [id,transfer] of transfers) {
  const key=signature(transfer);if(!key) continue;
  if(!bySignature.has(key)) bySignature.set(key,[]);
  bySignature.get(key).push([id,transfer]);
 }
 const candidates=new Map(),owners=new Map(),represented=new Set();
 const hasZone=value=>/(?:Z|[+-]\d{2}:?\d{2})$/i.test(String(value||''));
 for(const payment of payments) {
  if(guid(payment.guid||payment.GUID)) continue;
  const dates=dateKeys(payment.payment_date),omitSeconds=/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}\.\d{3}$/.test(String(payment.payment_date));
  const matches=(bySignature.get(signature(payment))||[]).filter(([,transfer])=>{
   // Explicit offsets identify instants; do not confuse UTC with a local
   // clock reading from another payment one or two hours earlier.
   if(hasZone(payment.payment_date)&&hasZone(transfer.payment_date)) return Date.parse(payment.payment_date)===Date.parse(transfer.payment_date);
   return dateKeys(transfer.payment_date,omitSeconds).some(date=>dates.includes(date));
  });
  candidates.set(payment,matches);
  // Distinct confirmed transfers can have the same complete payment data
  // (e.g. original and replacement after a position correction). Their
  // readbacks represent local money, even when individual GUID assignment is
  // impossible. Never use this group recognition to confirm or retry a GUID.
  if(matches.length>1&&!omitSeconds&&matches.some(([id])=>retryEvidence.has(id))) represented.add(payment);
  for(const [id] of matches) {if(!owners.has(id)) owners.set(id,new Set());owners.get(id).add(payment);}
 }
 const result=new Map();
 for(const [payment,matches] of candidates) {
  if(matches.length!==1) continue;
  const id=matches[0][0],copies=[...owners.get(id)];
  if(copies.length!==1&&!(retryEvidence.has(id)&&copies.every(copy=>
   candidates.get(copy).length===1&&copy.payment_date===payment.payment_date))) continue;
  result.set(payment,id);
  represented.add(payment);
 }
 result.represented=represented;
 return result;
}
function confirmed_guids(tournament,extraTransfers=[]) {
 return new Set([
  ...(tournament.btp_payments?.payments||[]).map(payment=>guid(payment.guid||payment.GUID)),
  ...match(tournament,extraTransfers).values(),
  ...(tournament.accounting_entries||[]).filter(entry=>entry.kind==='payment')
   .flatMap(entry=>entry.btp_payment_acknowledged_guids||[]).map(guid),
 ].filter(Boolean));
}
function represented_payments(tournament) {
 const represented=match(tournament).represented,known=new Set(),sources=[];
 for(const entry of tournament.accounting_entries||[]) {
  if(entry.kind!=='payment') continue;
  for(const transfer of [...(entry.btp_payment_transfers||[]),...(entry.original_btp_payment_transfers||[])]) {
   const id=guid(transfer.guid||transfer.GUID);if(id) known.add(id);
  }
  if(entry.btp_source_payment) {
   sources.push(entry.btp_source_payment);
   const id=guid(entry.btp_source_payment.guid||entry.btp_source_payment.GUID);if(id) known.add(id);
  }
 }
 const sourceKey=payment=>JSON.stringify([payment.id,String(payment.player_id??''),Number(payment.amount),Number(payment.payment_type),payment.payment_date||'']);
 const sourceKeys=new Set(sources.filter(payment=>payment.id!=null).map(sourceKey));
 for(const payment of tournament.btp_payments?.payments||[]) {
  const id=guid(payment.guid||payment.GUID);
  if((id&&known.has(id))||(payment.id!=null&&sourceKeys.has(sourceKey(payment)))) represented.add(payment);
 }
 return represented;
}
function external_payments(tournament) {
 const represented=represented_payments(tournament),seen=new Set();
 return (tournament.btp_payments?.payments||[]).filter(payment=>{
  if(represented.has(payment)) return false;
  const id=guid(payment.guid||payment.GUID)||payment.id;
  if(id==null) return true;
  const key=JSON.stringify([id,String(payment.player_id??''),Number(payment.amount),Number(payment.payment_type),payment.payment_date||'']);
  if(seen.has(key)) return false;
  seen.add(key);return true;
 });
}
return Object.assign(tournament=>new Set(match(tournament).keys()),{match,confirmed_guids,guid,represented_payments,external_payments});
})();

/*@DEV*/
if (typeof module !== 'undefined') module.exports = payment_readbacks;
/*/@DEV*/
