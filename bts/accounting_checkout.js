'use strict';

const {createHash, randomUUID}=require('crypto');
const readbacks=require('./payment_readbacks');
const {payment:invoiceDefaults}=require('../static/js/accounting_defaults');
const cents=value=>Math.round(Number(value)*100);
const key=(type,id)=>type+':'+id;
const part=value=>String(value??'').trim().replace(/[^A-Za-z0-9:_-]/g,'_').slice(0,120);
const fail=(message,code='CHECKOUT_REJECTED')=>{throw Object.assign(new Error(message),{code});};
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const name=player=>player.name||[player.firstname,player.lastname].filter(Boolean).join(' ');
const normalizedName=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('de');
const belongsTo=(person,parent)=>person.type==='player'&&(parent.type==='state'?!!parent.state&&person.state===parent.state:
 parent.type==='club'&&(person.parent_key?person.parent_key===parent.key:!!parent.club&&person.club===parent.club));
function financial_state(t) {
 return {
  entries:(t.accounting_entries||[]).map(entry=>Object.fromEntries(Object.entries(entry).filter(([field])=>!field.startsWith('btp_payment_')||field==='btp_payment_transfers'))),
  imports:readbacks.external_payments(t).map(p=>JSON.stringify(p)).sort(),documents:t.accounting_documents||[],items:t.accounting_items||[],subaccounts:t.accounting_subaccounts||[],
  invoice_settings:['accounting_invoice_due_days','accounting_payment_recipient','accounting_payment_bank','accounting_payment_iban','accounting_payment_bic','accounting_document_code','name'].map(field=>t[field]),
  mode:t.accounting_entry_fee_mode||'main_draw',events:(t.events?.events||[]).map(e=>({id:e.id,name:e.name,fee:e.fee,is_drawn:e.is_drawn,match_count:e.match_count,
   stages:(e.stages||[]).map(s=>({name:s.name,stage_name:s.stage_name,stage_type:s.stage_type,entries:(s.entries||[]).map(entry=>entry.team?.players||[])}))})),
 };
}
const revision=t=>hash(financial_state(t));
function snapshot(t) {
 const customers=new Map(),positions=new Map(),mode=t.accounting_entry_fee_mode||'main_draw';
 const customer=(type,id,label,club='',state='')=>{
  const k=key(type,id);
  if(!customers.has(k)) customers.set(k,{key:k,type,id:String(id),name:label||String(id),club,state});
  const value=customers.get(k);value.club ||= club;value.state ||= state;return value;
 };
 const add=(id,owner,label,amount,quantity=1,unit='',item_id='')=>{
  if(!positions.has(id)&&Number.isSafeInteger(amount)&&amount>0) positions.set(id,{id,owner_key:owner.key,label,total_cents:amount,open_cents:amount,quantity,sale_unit:unit,item_id});
 };
 const playerCustomer=player=>{
  const playerName=name(player),id=player.btp_id!=null?String(player.btp_id):'local_'+part(playerName||'player');
  if(player.state) customer('state','state_'+part(player.state),player.state,'',player.state);
  if(player.club) customer('club','club_'+part(player.club),player.club,player.club,player.state||'');
  return customer('player',id,playerName,player.club||'',player.state||'');
 };
 for(const event of t.events?.events||[]) for(const stage of event.stages||[]) {
  const stageName=String(stage.name||stage.stage_name||'').toLowerCase(),type=Number(stage.stage_type);
  const main=type===1||stageName.includes('hauptfeld')||stageName.includes('main');
  const excluded=type===9999||stageName.includes('aussch')||stageName.includes('exclud');
  const counted=mode==='registered'||(mode==='main_draw_with_excluded'&&(main||excluded))||(main&&(mode!=='drawn'||event.is_drawn===true||Number(event.match_count)>0));
  for(const entry of stage.entries||[]) for(const player of entry.team?.players||[]) {
   const owner=playerCustomer(player);
   if(counted) add(['fee',owner.id,event.id||event.name||'',mode].join(':'),owner,'Meldegeld '+event.name,cents(event.fee),1,'Meldung');
  }
 }
 for(const account of t.accounting_subaccounts||[]) {
  customer(account.parent_type,account.parent_id,account.parent_name,account.parent_type==='club'?account.club:'',account.state);
  Object.assign(customer('player',account.id,account.name,account.club,account.state),{parent_key:account.parent_key});
 }
 const items=(t.accounting_items||[]).filter(item=>item.active!==false);
 for(const item of items) {
  const billing=item.billing_type||(item.required?'required_player':'optional');
  if(!['required_player','required_discipline','required'].includes(billing)) continue;
  const kind=billing==='required'?'required_player':billing;
  for(const owner of customers.values()) if(owner.type==='player') {
   const fees=[...positions.values()].filter(p=>p.owner_key===owner.key&&p.id.startsWith('fee:'));
   const quantity=kind==='required_discipline'?fees.length:fees.length?1:0;
   add(['required',owner.id,item.id,kind].join(':'),owner,item.name,cents(quantity*Number(item.unit_price)),quantity,item.sale_unit||item.unit||'Stk.',item.id);
  }
 }
 const entries=t.accounting_entries||[],voided=new Set(entries.filter(e=>e.is_cancellation).map(e=>e.voids_entry_id));
 for(const entry of entries) {
  const type=entry.buyer_type||'player',id=entry.buyer_id||entry.player_id||'none';
  const owner=customer(type,id,entry.buyer_name||entry.player_name||id,entry.club||'',entry.state||'');
  if(entry.kind==='charge'&&!entry.is_cancellation&&!voided.has(entry.id)) {
   add('local:'+entry.id,owner,entry.description,cents(entry.amount),Number(entry.quantity)||1,entry.item_sale_unit||'Stk.',entry.item_id||'');
   Object.assign(positions.get('local:'+entry.id)||{},{owner_name:entry.buyer_name||entry.player_name||owner.name,unit_price_cents:cents(entry.unit_price),article_type:entry.type});
  }
 }
 const invoices=(t.accounting_documents||[]).filter(d=>d.document_type==='invoice'&&d.status!=='cancelled');
 const invoicePositions=d=>[...new Set((d.lines||[]).flatMap(line=>line.position_ids||[line.position_id||line.entry_id].filter(Boolean)))];
 for(const invoice of invoices) {
  const ids=invoicePositions(invoice);
  if(!ids.length) {
   const type=invoice.buyer_type||'player',id=invoice.buyer_id||invoice.player_id||'none';
   const owner=customer(type,id,invoice.buyer_name||invoice.player_name||id,invoice.club||'',invoice.state||'');
   add('invoice:'+invoice.id,owner,'Rechnung '+invoice.document_number,cents(invoice.total));
   ids.push('invoice:'+invoice.id);
  }
  for(const id of ids) if(positions.has(id)) Object.assign(positions.get(id),{invoice_id:invoice.id,invoice_number:invoice.document_number});
 }
 function allocate(ids,amount) {
  const targets=[...new Set(ids)].map(id=>positions.get(id)).filter(p=>p&&p.open_cents>0);
  const total=targets.reduce((sum,p)=>sum+p.open_cents,0);let remaining=Math.max(0,Math.min(amount,total)),basis=total;
  for(const p of targets) {
   const share=basis>0?Math.min(p.open_cents,Math.round(remaining*p.open_cents/basis)):0;
   remaining-=share;basis-=p.open_cents;p.open_cents-=share;
  }
 }
 function ownerPositions(entry) {
  const type=entry.buyer_type||'player',id=entry.buyer_id||entry.player_id||'none',owner=customers.get(key(type,id));
  return [...positions.values()].filter(p=>{
   const target=customers.get(p.owner_key);
   if(type==='none') return p.owner_key===key(type,id)&&p.owner_name===(entry.buyer_name||entry.player_name);
   return p.owner_key===key(type,id)||(type==='club'&&owner?.club&&target.club===owner.club)||(type==='state'&&owner?.state&&target.state===owner.state);
  }).map(p=>p.id);
 }
 for(const entry of entries.filter(e=>e.kind==='payment'&&!e.is_cancellation&&!voided.has(e.id))) {
  const explicit=entry.payment_allocations?.length||entry.paid_position_ids?.length||entry.payment_target_type==='invoice';
  if(!explicit) {
   let remaining=cents(entry.amount);
   for(const transfer of entry.btp_payment_transfers||[]) {
    const ids=transfer.position_ids?.length?transfer.position_ids:[...positions.values()].filter(p=>p.owner_key===key('player',String(transfer.player_id))).map(p=>p.id);
    if(!ids.length) continue;
    const amount=Math.max(0,Math.min(remaining,cents(transfer.amount)));allocate(ids,amount);remaining-=amount;
   }
   if(remaining>0) allocate(ownerPositions(entry),remaining);
   continue;
  }
  const allocations=entry.payment_allocations?.length?entry.payment_allocations:[{amount:entry.amount,position_ids:entry.paid_position_ids||[],target_type:entry.payment_target_type,invoice_id:entry.invoice_id,invoice_number:entry.invoice_number}];
  for(const allocation of allocations) {
   const invoice=allocation.target_type==='invoice'&&invoices.find(d=>d.id===allocation.invoice_id||d.document_number===allocation.invoice_number);
   const ids=allocation.position_ids?.length?allocation.position_ids:invoice?(invoicePositions(invoice).length?invoicePositions(invoice):['invoice:'+invoice.id]):[];
   allocate(ids,cents(allocation.amount));
  }
 }
 const externalByPlayer=new Map();
 for(const payment of readbacks.external_payments(t)) externalByPlayer.set(String(payment.player_id),(externalByPlayer.get(String(payment.player_id))||0)+cents(payment.amount));
 for(const [id,amount] of externalByPlayer) if(amount>0) allocate([...positions.values()].filter(p=>p.owner_key===key('player',id)).map(p=>p.id),amount);
 for(const owner of [...customers.values()]) {
  if(owner.club) customer('club','club_'+part(owner.club),owner.club,owner.club,owner.state);
  if(owner.state) customer('state','state_'+part(owner.state),owner.state,'',owner.state);
 }
 customer('none','none','Andere Person / Gast').name='Andere Person / Gast';
 return {revision:revision(t),customers:[...customers.values()].sort((a,b)=>a.name.localeCompare(b.name,'de')),positions:[...positions.values()],
  items:items.filter(i=>Number(i.unit_price)>0).map(i=>({id:i.id,name:i.name,unit_price_cents:cents(i.unit_price),sale_unit:i.sale_unit||i.unit||'Stk.',input_type:i.input_type||'quantity'}))};
}
function money(value,zero=false) {
 const text=String(value??'').replace(',','.');
 if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(text)) fail('Bitte einen gültigen Betrag mit höchstens zwei Nachkommastellen eingeben.');
 const amount=cents(text);if(!Number.isSafeInteger(amount)||(!zero&&amount<=0)) fail('Der Betrag muss größer als null sein.');return amount;
}
function result(entries,invoice) {
 const payment=entries.find(e=>e.kind==='payment');return {entries,payment,receipt_lines:payment?.checkout_receipt_lines||[],...(invoice?{invoice}:{})};
}
async function book(app,msg,{preview=false}={}) {
 if(typeof msg.tournament_key!=='string'||!msg.tournament_key||msg.tournament_key.length>120) fail('Ungültiges Turnier.');
 const id=String(msg.request_id||'');
 if(!/^[A-Za-z0-9_-]{16,100}$/.test(id)) fail('Ungültige Buchungskennung.');
 const request={payer_key:msg.payer_key,guest_name:msg.guest_name||'',items:msg.items||[],selections:msg.selections||[],payment_method:msg.payment_method||'',tendered:msg.tendered??'',note:msg.note||''};
 if(msg.parent_key!==undefined) request.parent_key=msg.parent_key;
 if(msg.new_subaccounts!==undefined) request.new_subaccounts=msg.new_subaccounts;
 if(!Array.isArray(request.items)||!Array.isArray(request.selections)||request.items.length>100||request.selections.length>2000||[...request.items,...request.selections].some(line=>!line||typeof line!=='object'||Array.isArray(line))) fail('Zu viele oder ungültige Posten.');
 const signature=hash(request),t=await app.db.tournaments.findOne_async({key:msg.tournament_key});
 if(!t) fail('Turnier nicht gefunden.');
 const prior=(t.accounting_entries||[]).filter(e=>e.checkout_request_id===id),priorInvoice=(t.accounting_documents||[]).find(d=>d.checkout_request_id===id);
 if(prior.length||priorInvoice) {if([...prior,priorInvoice].filter(Boolean).some(e=>e.checkout_signature!==signature)) fail('Diese Buchungskennung wurde bereits anders verwendet.');return result(prior,priorInvoice);}
 if(msg.revision!==revision(t)) fail('Die Buchhaltung wurde inzwischen geändert. Bitte die Beträge aktualisieren.','CHECKOUT_STALE');
 const view=snapshot(t),customers=new Map(view.customers.map(c=>[c.key,c])),positions=new Map(view.positions.map(p=>[p.id,p]));
 const subaccounts=[],drafts=request.new_subaccounts||[];
 if(!Array.isArray(drafts)||drafts.length>100) fail('Ungültige neue Unterkonten.');
 const aliases=new Set();
 for(const draft of drafts) {
  if(!draft||typeof draft!=='object'||!/^player:local_draft_[a-f0-9]{32}$/.test(draft.key)||aliases.has(draft.key)||customers.has(draft.key)) fail('Ungültiges neues Unterkonto.');
  aliases.add(draft.key);
  const parent=customers.get(draft.parent_key),label=typeof draft.name==='string'?draft.name.normalize('NFKC').trim().replace(/\s+/g,' '):'';
  if(!parent||!['club','state'].includes(parent.type)) fail('Bitte einen Verein oder Landesverband für das Unterkonto auswählen.');
  if(!label||label.length>200||[...draft.name].some(char=>char.charCodeAt(0)<32||char.charCodeAt(0)===127)) fail('Bitte einen gültigen Namen für das Unterkonto eingeben (höchstens 200 Zeichen).');
  const matches=[...new Map([...customers.values()].filter(c=>belongsTo(c,parent)&&normalizedName(c.name)===normalizedName(label)).map(c=>[c.key,c])).values()];
  if(matches.length>1) fail('Mehrere Personen heißen so. Bitte das passende bestehende Unterkonto auswählen.');
  let account=matches[0];
  if(!account) {
   const id='local_account_'+hash([parent.key,normalizedName(label)]).slice(0,32);
   const record={id,name:label,parent_key:parent.key,parent_type:parent.type,parent_id:parent.id,parent_name:parent.name,club:parent.type==='club'?parent.club:'',state:parent.state};
   subaccounts.push(record);account={key:key('player',id),type:'player',...record};customers.set(account.key,account);
  }
  customers.set(draft.key,account);
 }
 const payer=customers.get(request.payer_key);if(!payer) fail('Bitte einen Kunden auswählen.');
 if(request.parent_key!==undefined) {
  const parent=customers.get(request.parent_key);
  if(!parent||!['club','state'].includes(parent.type)||(payer.key!==parent.key&&!belongsTo(payer,parent))) fail('Das Unterkonto gehört nicht zum ausgewählten Verein oder Landesverband.');
 }
 if(payer.type==='none') {payer.name=String(request.guest_name).trim();if(!payer.name||payer.name.length>200) fail('Bitte den Namen des Gastes eingeben.');}
 const admin=require('./admin'),entries=[],paid=[],now=new Date(app.clock?.now_ms?.()??Date.now()).toISOString();
 const base=owner=>({buyer_type:owner.type,buyer_id:owner.id,buyer_name:owner.name,player_id:owner.id,player_name:owner.name,club:owner.club,state:owner.state});
 const payload=entry=>{
  const response=admin.registration_accounting_checkout_entry(app,{tournament_key:msg.tournament_key,entry},t);
  if(response.error) fail(response.error.message);return response.entry;
 };
 const selected=new Set();
 for(const selection of request.selections) {
  if(selected.has(selection.position_id)) fail('Ein Posten wurde mehrfach ausgewählt.');selected.add(selection.position_id);
  const position=positions.get(selection.position_id),amount=money(selection.amount);
  if(!position||amount>position.open_cents) fail('Ein ausgewählter Posten ist nicht mehr in dieser Höhe offen.');
  paid.push({position,amount});
 }
 for(const [index,line] of request.items.entries()) {
  const item=view.items.find(i=>i.id===line.item_id),owner=customers.get(line.owner_key);
  if(!item||!owner) fail('Bitte einen gültigen Artikel und eine Kostenzuordnung auswählen.');
  const quantity=Number(String(line.quantity).replace(',','.'));
  if(!/^\d+(?:[.,]\d{1,2})?$/.test(String(line.quantity))||quantity<=0||quantity>100000||(item.input_type==='yesno'&&!Number.isInteger(quantity))) fail('Ungültige Artikelmenge.');
  const total=Math.round(item.unit_price_cents*quantity),amount=money(line.pay_amount??0,true);
  if(!Number.isSafeInteger(total)||total<=0||amount>total) fail('Die Artikelzahlung übersteigt den Artikelbetrag.');
  const charge={...payload({...base(owner),kind:'charge',type:'item',item_id:item.id,quantity,unit_price:item.unit_price_cents/100,amount:total/100,purchase_at:now}),id:'checkout_'+id+'_item_'+index};
  charge.sale_id=charge.id;entries.push(charge);
  const position={id:'local:'+charge.id,owner_key:owner.key,owner_name:owner.name,label:item.name,total_cents:total,open_cents:total,quantity,sale_unit:item.sale_unit,item_id:item.id,unit_price_cents:item.unit_price_cents};
  positions.set(position.id,position);if(amount) paid.push({position,amount});
 }
 const total=paid.reduce((sum,p)=>sum+p.amount,0);
 if(!Number.isSafeInteger(total)) fail('Ungültiger Gesamtbetrag.');
 if(!entries.length&&!total) fail('Bitte Artikel erfassen oder offene Posten zur Zahlung auswählen.');
 const invoiceMode=request.payment_method==='invoice';
 let invoice,payment;
 if(invoiceMode) {
  if(!total) fail('Bitte Posten für die Rechnung auswählen.');
  const existing=paid.find(({position})=>position.invoice_id);
  if(existing) fail('Der Posten „'+existing.position.label+'“ steht bereits auf Rechnung '+(existing.position.invoice_number||existing.position.invoice_id)+'. Bitte die vorhandene Rechnung über „Beleg“ öffnen.');
  if(paid.some(({position,amount})=>amount!==position.open_cents)) fail('Für die Rechnung bitte den vollständigen offenen Betrag der ausgewählten Posten verwenden.');
  const lines=paid.map(({position:p,amount})=>{
   const full=amount===p.total_cents,owner=customers.get(p.owner_key);
   return {description:(full?'':'Restbetrag: ')+p.label,quantity:full?p.quantity:1,unit_price:full?(Number.isFinite(p.unit_price_cents)?p.unit_price_cents/100:p.total_cents/100/p.quantity):amount/100,amount:amount/100,
    sale_unit:full?p.sale_unit:'',position_ids:[p.id],caused_by:[{label:p.owner_name||owner.name,amount:amount/100}]};
  });
  const due=new Date(now),configuredDays=Number(t.accounting_invoice_due_days);
  due.setUTCDate(due.getUTCDate()+(Number.isFinite(configuredDays)&&configuredDays>=0?Math.round(configuredDays):invoiceDefaults.due_days));
  const response=admin.registration_accounting_checkout_document(app,{tournament_key:msg.tournament_key,document:{...base(payer),document_type:'invoice',status:'issued',lines,total:total/100,paid_total:0,open_total:total/100,
   issued_at:now,due_at:due.toISOString(),payment_recipient:t.accounting_payment_recipient||invoiceDefaults.recipient,payment_bank:t.accounting_payment_bank||invoiceDefaults.bank,payment_iban:t.accounting_payment_iban||invoiceDefaults.iban,payment_bic:t.accounting_payment_bic||invoiceDefaults.bic,
   note:[String(request.note).slice(0,350),'Bitte überweisen Sie den offenen Betrag unter Angabe der Rechnungsnummer.'].filter(Boolean).join('\n')}},t);
  if(response.error) fail(response.error.message);
  invoice={...response.document,id:'checkout_'+id+'_invoice',checkout_request_id:id,checkout_signature:signature};
 }
 if(total&&!invoiceMode) {
  if(!['cash','card','transfer','other'].includes(request.payment_method)) fail('Bitte eine Zahlungsart auswählen.');
  const tendered=request.payment_method==='cash'?money(request.tendered===''?total/100:request.tendered):total;
  if(tendered<total) fail('Der erhaltene Barbetrag ist kleiner als die Zahlung.');
  const allocations=paid.map(({position:p,amount})=>({target_type:p.invoice_id?'invoice':'open',amount:amount/100,position_ids:[p.id],invoice_id:p.invoice_id||'',invoice_number:p.invoice_number||''}));
  const playerShares=new Map();
  for(const {position,amount} of paid) {
   const owner=customers.get(position.owner_key);
   if(owner.type!=='player'||!/^[1-9]\d*$/.test(owner.id)) continue;
   if(!playerShares.has(owner.id)) playerShares.set(owner.id,{guid:'{'+randomUUID().toUpperCase()+'}',player_id:owner.id,player_name:owner.name,amount:0,position_ids:[]});
   const share=playerShares.get(owner.id);share.amount+=amount/100;share.position_ids.push(position.id);
  }
  payment={...payload({...base(payer),kind:'payment',type:'other',description:'Zahlung',quantity:1,unit_price:total/100,amount:total/100,
   payment_method:request.payment_method,purchase_at:now,note:String(request.note).slice(0,500),payment_allocations:allocations,paid_position_ids:paid.map(p=>p.position.id),
   payment_target_type:allocations.length===1?allocations[0].target_type:'mixed',btp_payment_transfers:[...playerShares.values()]}),id:'checkout_'+id+'_payment'};
  // Club-owned articles never inherit a player's BTP transfer allocation.
  payment.btp_payment_transfers=payment.btp_payment_transfers.filter(tr=>playerShares.has(tr.player_id));
  payment.btp_payment_needsync=payment.btp_payment_transfers.length>0;payment.btp_payment_sync_status=payment.btp_payment_needsync?'pending':'';
  if(request.payment_method==='cash') {payment.cash_received_cents=tendered;payment.cash_change_cents=tendered-total;}
  payment.checkout_receipt_lines=paid.map(({position:p,amount})=>{
   const full=amount===p.total_cents,owner=customers.get(p.owner_key);
   return {description:(full?'':'Teilzahlung: ')+p.label,quantity:full?p.quantity:1,unit_price:full?(Number.isFinite(p.unit_price_cents)?p.unit_price_cents/100:(p.total_cents/100)/p.quantity):amount/100,amount:amount/100,
    sale_unit:full?p.sale_unit:'',position_ids:[p.id],caused_by:[{label:p.owner_name||owner.name,club:owner.club,state:owner.state,amount:amount/100}]};
  });entries.push(payment);
 }
 for(const entry of entries) {entry.checkout_request_id=id;entry.checkout_signature=signature;}
 const usedCustomers=new Set([payer.id,...entries.map(e=>e.buyer_id)]);
 if(subaccounts.some(c=>!usedCustomers.has(c.id))) fail('Ein neues Unterkonto wird keiner Buchung zugeordnet.');
 if(subaccounts.length) (entries[0]||invoice).checkout_customers=subaccounts;
 // Preview uses the same validation and amounts as booking, without reserving
 // document numbers, saving accounts or entries, broadcasting, or syncing BTP.
 if(preview) return {...result(entries,invoice),customer:base(payer),issued_at:now,
  receipt_number:admin.registration_accounting_document_number(t,'receipt',now)};
 const push={};
 if(entries.length) push.accounting_entries={$each:entries};
 if(invoice) push.accounting_documents={$each:[invoice]};
 if(subaccounts.length) push.accounting_subaccounts={$each:subaccounts};
 const [count]=await app.db.tournaments.update_async({key:msg.tournament_key,$where:function(){return revision(this)===msg.revision&&!(this.accounting_entries||[]).some(e=>e.checkout_request_id===id)&&!(this.accounting_documents||[]).some(d=>d.checkout_request_id===id);}},{$push:push},{});
 if(!count) {
  const current=await app.db.tournaments.findOne_async({key:msg.tournament_key}),saved=(current?.accounting_entries||[]).filter(e=>e.checkout_request_id===id),savedInvoice=(current?.accounting_documents||[]).find(d=>d.checkout_request_id===id);
  if((saved.length||savedInvoice)&&[...saved,savedInvoice].filter(Boolean).every(e=>e.checkout_signature===signature)) return result(saved,savedInvoice);
  fail('Die Buchhaltung wurde inzwischen geändert. Bitte die Beträge aktualisieren.','CHECKOUT_STALE');
 }
 for(const entry of entries) admin.notify_change(app,msg.tournament_key,'registration_accounting_entry',{entry});
 if(invoice) admin.notify_change(app,msg.tournament_key,'registration_accounting_document',{document:invoice});
 if(payment?.btp_payment_transfers.length) require('./btp_manager').update_payments(app,msg.tournament_key,payment.btp_payment_transfers,payment.id);
 return result(entries,invoice);
}
module.exports={snapshot,book,revision,preview:(app,msg)=>book(app,msg,{preview:true})};
