'use strict';
const {randomUUID,createHash}=require('crypto');
const {isDeepStrictEqual}=require('util');
const cents=value=>Math.round(Number(value)*100);
const guid=()=>'{'+randomUUID().toUpperCase()+'}';
const ids=line=>line.position_ids || [line.position_id || line.entry_id].filter(Boolean);
const revision=(entry,documents)=>createHash('sha256').update(JSON.stringify([entry,documents])).digest('hex');
function plan(tournament,id) {
 const entries=tournament.accounting_entries || [], documents=tournament.accounting_documents || [];
 const original=entries.find(e=>e.id===id && e.kind==='payment' && !e.is_cancellation);
 if(!original || entries.some(e=>e.is_cancellation && e.voids_entry_id===id)) throw new Error('Die Zahlung ist nicht mehr aktiv. Bitte neu laden.');
 const allocations=original.payment_allocations || [];
 if(!allocations.length || allocations.some(a=>!a.position_ids?.length)) throw new Error('Für diese ältere Zahlung fehlen eindeutige Postenzuordnungen.');
 const transfers=require('./btp_conn').accounting_reconstructed_btp_payment_transfers(tournament,original);
 const receipts=documents.filter(d=>d.document_type==='receipt' && d.status!=='cancelled' && (d.payment_entry_id===id || (d.lines || []).some(l=>ids(l).includes('local:'+id))));
 if(receipts.some(d=>cents(d.total)!==cents(original.amount) || (d.payment_entry_id!==id && (d.lines || []).some(l=>ids(l).some(p=>p!=='local:'+id))))) throw new Error('Eine Quittung umfasst weitere Zahlungen. Bitte diesen Beleg zuerst separat korrigieren.');
 const lines=[...receipts.flatMap(d=>d.lines || []),...documents.filter(d=>d.document_type==='invoice' && allocations.some(a=>a.invoice_id===d.id || a.invoice_number===d.document_number)).flatMap(d=>d.lines || [])];
 const positions=[], seen=new Set();
 for(const [allocation_index,a] of allocations.entries()) {
  for(const id of a.position_ids) {
   if(seen.has(id)) throw new Error('Ein Posten ist mehrfach zugeordnet. Die Zahlung muss separat geprüft werden.');
   seen.add(id);
   const transfer=transfers.find(t=>t.position_ids?.length===1 && t.position_ids[0]===id);
   const line=lines.find(l=>ids(l).includes(id));
   const amount=transfer ? cents(transfer.amount) : a.position_ids.length===1 ? cents(a.amount) : line && ids(line).length===1 ? cents(line.amount) :
    line && Number(line.quantity)===ids(line).length && cents(line.unit_price)*ids(line).length===cents(line.amount) ? cents(line.unit_price) : NaN;
   if(!Number.isSafeInteger(amount) || amount<=0) throw new Error('Die ursprünglichen Einzelbeträge sind nicht eindeutig gespeichert. Eine automatische Aufteilung wäre unsicher.');
   const name=transfer?.player_name || transfers.find(t=>t.position_ids?.includes(id))?.player_name;
   const charge=(tournament.accounting_entries || []).find(e=>'local:'+e.id===id);
   const source=line || documents.flatMap(d=>d.lines || []).find(l=>ids(l).includes(id) && !String(l.description || '').includes(id));
   const isFee=id.startsWith('fee:');
   const description=isFee ? 'Meldegeld' : source?.description || charge?.description || 'Zahlungsposten';
   const quantity=isFee ? 1 : ids(source || {}).length===1 && Number(source.quantity)>0 ? Number(source.quantity) : Number(charge?.quantity)>0 ? Number(charge.quantity) : 1;
   const receipt_line={description,quantity,unit_price:amount/100/quantity,amount:amount/100,
    sale_unit:isFee?'Meldung':source?.sale_unit || charge?.sale_unit || '',position_id:id,position_ids:[id]};
   positions.push({id,allocation_index,amount:amount/100,label:[name,description].filter(Boolean).join(' · '),receipt_line});
  }
  if(positions.filter(p=>p.allocation_index===allocation_index).reduce((sum,p)=>sum+cents(p.amount),0)!==cents(a.amount)) throw new Error('Die Einzelbeträge passen nicht zur ursprünglichen Zahlung.');
 }
 if(positions.reduce((sum,p)=>sum+cents(p.amount),0)!==cents(original.amount)) throw new Error('Die Posten ergeben nicht den ursprünglichen Zahlungsbetrag.');
 const covered=new Set();
 for(const t of transfers) {
  if(!t.position_ids?.length || t.position_ids.some(id=>!seen.has(id) || covered.has(id))) throw new Error('Die BTP-Zuordnung lässt sich nicht eindeutig aufteilen.');
  t.position_ids.forEach(id=>covered.add(id));
  if(positions.filter(p=>t.position_ids.includes(p.id)).reduce((sum,p)=>sum+cents(p.amount),0)!==cents(t.amount)) throw new Error('Die BTP-Einzelbeträge stimmen nicht überein.');
 }
 return {original,positions,transfers,receipts,token:revision(original,documents)};
}
function number(documents,prefix,date) {
 let n=1,value;
 do {value=prefix+'-'+date.slice(0,4)+'-'+String(n++).padStart(4,'0');} while(documents.some(d=>d.document_number===value));
 return value;
}
module.exports=async function(app,key,id,request={}) {
 for(let attempt=0;attempt<5;attempt++) {
  const tournament=await app.db.tournaments.findOne_async({key});
  if(!tournament) throw new Error('Turnier nicht gefunden.');
  const entries=tournament.accounting_entries || [], documents=tournament.accounting_documents || [];
  const prior=request.token && entries.find(e=>e.adjustment_token===request.token && e.voids_entry_id===id && e.is_cancellation);
  if(prior) {
   if(!isDeepStrictEqual(prior.removed_position_ids,[...new Set(request.position_ids || [])].sort())) throw new Error('Die Zahlung wurde bereits anders korrigiert. Bitte neu laden.');
   return {entries:entries.filter(e=>e.id===prior.id || e.id===prior.replacement_entry_id),documents:documents.filter(d=>d.payment_adjustment_id===prior.id)};
  }
  const p=plan(tournament,id);
  if(!request.token) return {token:p.token,positions:p.positions,amount:p.original.amount,buyer_name:p.original.buyer_name,receipt_count:p.receipts.length};
  if(request.token!==p.token) throw new Error('Zahlung oder Belege wurden inzwischen geändert. Bitte neu prüfen.');
  const remove=[...new Set(request.position_ids || [])].sort();
  if(!remove.length || remove.some(id=>!p.positions.some(pos=>pos.id===id))) throw new Error('Bitte gültige Posten auswählen.');
  if(!String(request.reason || '').trim()) throw new Error('Bitte einen Korrekturgrund angeben.');
  const reason=String(request.reason).trim().slice(0,500),date=new Date(app.clock?.now_ms?.() ?? Date.now()).toISOString();
  const keep=p.positions.filter(pos=>!remove.includes(pos.id)),total=keep.reduce((sum,pos)=>sum+cents(pos.amount),0)/100;
  const cancellation={...p.original,id:randomUUID(),is_cancellation:true,voids_entry_id:id,amount:-p.original.amount,quantity:-1,
   description:'Korrektur '+p.original.description,note:reason,created_at:date,purchase_at:date,adjustment_token:p.token,removed_position_ids:remove,
   original_btp_payment_transfers:p.transfers,btp_payment_transfers:p.transfers.map(t=>({...t,guid:guid(),amount:-t.amount,payment_date:date,is_cancellation:true})),
   btp_payment_needsync:!!p.transfers.length,btp_payment_sync_status:p.transfers.length?'pending':''};
  const allocations=p.original.payment_allocations.map((a,i)=>({...a,position_ids:keep.filter(pos=>pos.allocation_index===i).map(pos=>pos.id),amount:keep.filter(pos=>pos.allocation_index===i).reduce((sum,pos)=>sum+cents(pos.amount),0)/100})).filter(a=>a.amount>0);
  const replacement=total>0 ? {...p.original,id:randomUUID(),replaces_entry_id:id,adjustment_token:p.token,amount:total,unit_price:total,quantity:1,description:'Korrigierte Zahlung',note:reason,
   payment_allocations:allocations,paid_position_ids:keep.map(pos=>pos.id),created_at:date,
   // Do not send the replacement until the inverse is confirmed by BTP.
   btp_payment_after_entry_id:cancellation.id,
   btp_payment_transfers:p.transfers.map(t=>({...t,guid:guid(),position_ids:t.position_ids.filter(id=>!remove.includes(id)),amount:keep.filter(pos=>t.position_ids.includes(pos.id)).reduce((sum,pos)=>sum+cents(pos.amount),0)/100})).filter(t=>t.amount>0)} : null;
  delete cancellation.replaces_entry_id;
  cancellation.replacement_entry_id=replacement?.id || null;
  if(replacement) {
   replacement.payment_target_type=allocations.length===1?allocations[0].target_type:'mixed';
   const invoices=allocations.filter(a=>a.target_type==='invoice');
   replacement.invoice_id=invoices.length===1?invoices[0].invoice_id:'';
   replacement.invoice_number=invoices.length===1?invoices[0].invoice_number:'';
  }
  if(replacement) {replacement.btp_payment_needsync=!!replacement.btp_payment_transfers.length;replacement.btp_payment_sync_status=replacement.btp_payment_needsync?'pending':'';}
  for(const e of [cancellation,replacement].filter(Boolean)) for(const field of ['btp_payment_sent_at','btp_payment_sending_at','btp_payment_synced_at','btp_payment_acknowledged_guids','btp_payment_attempted_guids','buyer_corrections']) delete e[field];
  const nextDocuments=documents.slice(), changed=[];
  for(const receipt of p.receipts) {
   const inverse={...receipt,id:randomUUID(),document_type:'receipt_cancellation',document_number:number(nextDocuments,'ST-QU',date),status:'issued',total:-receipt.total,paid_total:0,open_total:0,
    voids_document_id:receipt.id,voids_document_number:receipt.document_number,issued_at:date,created_at:date,payment_adjustment_id:cancellation.id,
    lines:(receipt.lines || []).map(l=>({...l,quantity:-Number(l.quantity || 1),amount:-Number(l.amount)})),
    note:'Storno zu Quittung '+receipt.document_number+'. Grund: '+reason+'. Korrigierter Zahlungsbetrag: '+total.toFixed(2)+' EUR. Keine Bestätigung einer Rückzahlung.'};
   const original={...receipt,status:'cancelled',cancellation_document_id:inverse.id,cancellation_document_number:inverse.document_number,cancelled_at:date,cancellation_reason:reason,payment_adjustment_id:cancellation.id};
   nextDocuments[nextDocuments.findIndex(d=>d.id===receipt.id)]=original;nextDocuments.push(inverse);changed.push(original,inverse);
  }
  if(replacement) {
   // One consolidated replacement receipt covers the remaining original payment.
   const receipt={id:randomUUID(),document_type:'receipt',document_number:require('./admin').registration_accounting_document_number({...tournament,accounting_documents:nextDocuments},'receipt',date),status:'paid',tournament_key:key,
    buyer_type:replacement.buyer_type,buyer_id:replacement.buyer_id,buyer_name:replacement.buyer_name,player_id:replacement.player_id,player_name:replacement.player_name,club:replacement.club,state:replacement.state,
    payment_entry_id:replacement.id,payment_adjustment_id:cancellation.id,payment_target_type:replacement.payment_target_type,payment_allocations:allocations,paid_position_ids:replacement.paid_position_ids,
    issued_at:date,created_at:date,total,paid_total:total,open_total:0,
    lines:keep.map(pos=>pos.receipt_line),
    note:'Korrigierte Quittung zur Zahlung vom '+String(p.original.purchase_at || p.original.created_at || '').slice(0,10).split('-').reverse().join('.')+'. Ersetzt '+(p.receipts.map(d=>d.document_number).join(', ') || 'den bisherigen Zahlungsnachweis')+'. Grund: '+reason+'.'};
   nextDocuments.push(receipt);changed.push(receipt);
  }
  const added=[cancellation,replacement].filter(Boolean);
  const [count]=await app.db.tournaments.update_async({key,$where:function(){return isDeepStrictEqual(this.accounting_entries || [],entries) && isDeepStrictEqual(this.accounting_documents || [],documents);}},{$set:{accounting_entries:entries.concat(added),accounting_documents:nextDocuments}},{});
  if(!count) continue;
  const admin=require('./admin');
  for(const entry of added) admin.notify_change(app,key,'registration_accounting_entry',{entry});
  for(const document of changed) admin.notify_change(app,key,'registration_accounting_document',{document});
  for(const entry of added) if(entry.btp_payment_needsync) require('./btp_manager').update_payments(app,key,entry.btp_payment_transfers,entry.id);
  return {entries:added,documents:changed};
 }
 throw new Error('Buchungen wurden gleichzeitig geändert. Bitte erneut versuchen.');
};
