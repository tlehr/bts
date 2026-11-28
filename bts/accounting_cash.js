'use strict';
const express=require('express');
const {createHash}=require('crypto');
const {isDeepStrictEqual}=require('util');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cents=value=>Math.round(Number(String(value??'').replace(',','.'))*100);
const guid=value=>String(value||'').trim().toUpperCase();
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
function text(value,max,required=true) {
 if(typeof value!=='string'||value.trim().length>max||(required&&!value.trim())) fail('Bitte alle Pflichtfelder ausfüllen.');
 return value.trim();
}
function date(value) {
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value) fail('Ungültiges Datum.');
 return value;
}
function amount(value,zero=false) {
 const str=String(value??'').replace(',','.');
 if(!/^\d{1,8}(\.\d{1,2})?$/.test(str)||(!zero&&Number(str)<=0)) fail('Bitte einen gültigen Betrag in EUR mit höchstens zwei Nachkommastellen eingeben.');
 return cents(str);
}
const fields=['accounting_entries','btp_payments','accounting_expenses','accounting_cash_deposits','accounting_cash'];
const state=t=>Object.fromEntries(fields.map(field=>[field,t[field]]));
function sources(t) {
 const rows=[],local=t.accounting_entries||[],covered=new Set(),remoteIds=new Set();
 const add=(id,entry,amount,method,kind,description,person,when)=>{
  const invalid_amount=!Number.isSafeInteger(amount);
  if(invalid_amount) {amount=0;method=null;description='Ungültiger Betrag – '+description;}
  const row={id,invalid_amount,amount_cents:amount,default_cash:method,kind,description:String(description||''),person:String(person||''),date:String(when||'')};
  row.fingerprint=hash(row);rows.push(row);
 };
 for(const e of local.filter(e=>e.kind==='payment')) {
  for(const tr of [...(e.btp_payment_transfers||[]),...(e.original_btp_payment_transfers||[])]) if(tr.guid||tr.GUID) covered.add(guid(tr.guid||tr.GUID));
  if(e.btp_source_payment) {
   const p=e.btp_source_payment;
   if(p.guid||p.GUID) covered.add(guid(p.guid||p.GUID));
   if(p.id!=null) remoteIds.add(String(p.id));
   // BTP-only cancellations carry the original import, which was never a local payment.
   if(e.is_cancellation&&!local.some(other=>other.id===e.voids_entry_id)) add('import-original:'+e.id,p,cents(p.amount),Number(p.payment_type)===1?true:[2,3].includes(Number(p.payment_type))?false:null,'Zahlung',p.description||'BTP-Zahlung',p.player_name||p.player_id,p.payment_date);
  }
  // Position corrections explicitly do not move money: retain the initial receipt.
  if(e.replaces_entry_id || (e.is_cancellation&&e.adjustment_token)) continue;
  const method=e.is_cancellation?null:e.payment_method==='cash'?true:['transfer','card'].includes(e.payment_method)?false:null;
  add('payment:'+e.id,e,cents(e.amount),method,e.is_cancellation?'Zahlungsstorno':'Zahlung',e.description||'Zahlung',e.buyer_name||e.player_name,e.purchase_at||e.created_at);
 }
 const seen=new Set();
 for(const [index,p] of (t.btp_payments?.payments||[]).entries()) {
  const g=guid(p.guid||p.GUID);
  if((g&&covered.has(g))||remoteIds.has(String(p.id))) continue;
  const id=g||String(p.id??'row-'+index);
  if(seen.has(id)) continue;seen.add(id);
  // Without GUIDs the import may be a local payment's readback. Require explicit review.
  const method=!g||Number(p.amount)<0?null:Number(p.payment_type)===1?true:[2,3].includes(Number(p.payment_type))?false:null;
  add('btp:'+id,p,cents(p.amount),method,'BTP-Zahlung',g?'Importierte Zahlung':'BTP-Zahlung ohne eindeutige Zuordnung (möglicherweise bereits in BTS erfasst)',p.player_name||p.player_id,p.payment_date);
 }
 for(const e of t.accounting_expenses||[]) {
  if(e.cancelled_at) continue;
  if(e.funding==='private'&&!e.reimbursed_date) continue;
  add('expense:'+e.id,e,-e.amount_cents,e.funding==='private_cash'?true:null,'Ausgabe',e.description,e.person,e.reimbursed_date||e.date);
 }
 for(const e of t.accounting_cash_deposits||[]) {
  if(e.cancelled_at) continue;
  add('deposit:'+e.id,e,e.amount_cents,true,'Private Einlage',e.note||'Private Einlage',e.person,e.date);
  if(e.returned_date) add('return:'+e.id,e,-e.amount_cents,true,'Einlagenrückzahlung','Rückzahlung private Einlage',e.person,e.returned_date);
 }
 return rows;
}
function snapshot(t) {
 const cash=t.accounting_cash||{},all=sources(t),decisions=cash.decisions||[];
 for(const row of all) {
  const decision=[...decisions].reverse().find(d=>d.source_id===row.id&&d.fingerprint===row.fingerprint);
  row.cash=decision&&decision.cash!==null?decision.cash:row.default_cash;
  row.reason=decision?.reason||'';
 }
 const manual=(cash.movements||[]).filter(e=>!e.cancelled_at);
 const opening=manual.find(e=>e.kind==='opening');
 const movements=[...all.filter(e=>e.cash===true),...manual.map(e=>({...e,amount_cents:e.kind==='withdrawal'?-e.amount_cents:e.amount_cents,description:e.reason,source:'manual'}))];
 movements.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
 const unresolved=all.filter(e=>e.cash===null);
 const total=movements.reduce((sum,e)=>sum+e.amount_cents,0);
 const revision=hash({...state(t),accounting_cash:{movements:cash.movements,decisions:cash.decisions}});
 return {revision,opening_set:!!opening,complete:!!opening&&!unresolved.length,balance_cents:total,
  incoming_cents:movements.filter(e=>e.kind!=='opening'&&e.amount_cents>0).reduce((sum,e)=>sum+e.amount_cents,0),
  outgoing_cents:-movements.filter(e=>e.amount_cents<0).reduce((sum,e)=>sum+e.amount_cents,0),
  opening_cents:opening?.amount_cents??null,sources:all,unresolved,movements,
  cancelled:(cash.movements||[]).filter(e=>e.cancelled_at),counts:cash.counts||[]};
}
function register(app) {
 const base='/h/:tournament_key/accounting/cash';
 async function get(key) {const t=await app.db.tournaments.findOne_async({key});if(!t) fail('Turnier nicht gefunden.',404);return t;}
 const route=handler=>async(req,res)=>{try {await handler(req,res);} catch(error) {
  if(!error.status) app.diagnostics?.record({source:'server',level:'error',tournament_key:req.params.tournament_key,message:'Barkasse: '+error.message});
  res.status(error.status||500).json({message:error.status?error.message:'Barkasse konnte nicht gespeichert werden. Bitte erneut versuchen.'});
 }};
 app.get(base,route(async(req,res)=>res.json(snapshot(await get(req.params.tournament_key)))));
 app.post(base,express.json({limit:'12kb'}),route(async(req,res)=>{
  const raw=req.body||{},id=text(raw.id,80);
  if(!/^[a-zA-Z0-9_-]{16,80}$/.test(id)) fail('Ungültige Buchungskennung.');
  const action=raw.action;
  if(!['opening','deposit','withdrawal','classify','count','cancel'].includes(action)) fail('Ungültige Aktion.');
  let values={action};
  if(['opening','deposit','withdrawal','count'].includes(action)) values={...values,amount_cents:amount(raw.amount,action==='opening'||action==='count'),person:text(raw.person,200),date:date(raw.date),reason:text(raw.reason,1000,action!=='count')};
  if(action==='count') {
   const denominations=[50000,20000,10000,5000,2000,1000,500,200,100,50,20,10,5,2,1];
   if(!raw.denominations || typeof raw.denominations!=='object' || Array.isArray(raw.denominations) || Object.keys(raw.denominations).some(key=>!denominations.includes(Number(key)))) fail('Ungültige Stückelung.');
   let total=0;values.denominations={};
   for(const denomination of denominations) {
    const count=raw.denominations[denomination];
    if(!Number.isInteger(count)||count<0||count>100000) fail('Bitte ganze, nicht negative Stückzahlen eingeben.');
    values.denominations[denomination]=count;total+=denomination*count;
   }
   if(total!==values.amount_cents) fail('Betrag und Stückelung stimmen nicht überein.');
  }
  if(action==='classify') {
   if(![true,false,null].includes(raw.cash)) fail('Bitte einen Zahlungsweg auswählen.');
   values={...values,source_id:text(raw.source_id,200),fingerprint:text(raw.fingerprint,64),cash:raw.cash,reason:text(raw.reason,1000)};
  }
  if(action==='cancel') values={...values,target:text(raw.target,80),reason:text(raw.reason,1000)};
  const signature=hash(values);
  for(let attempt=0;attempt<8;attempt++) {
   const t=await get(req.params.tournament_key),view=snapshot(t),cash=structuredClone(t.accounting_cash||{});
   const prior=(cash.requests||[]).find(r=>r.id===id);
   if(prior) {if(prior.signature!==signature) fail('Diese Buchungskennung wurde bereits verwendet.');return res.json(view);}
   if(raw.revision!==view.revision) fail('Die Buchungen wurden inzwischen geändert. Bitte aktualisieren und erneut prüfen.',409);
   const at=new Date().toISOString();
   if(['opening','deposit','withdrawal'].includes(action)) {
    if(action==='opening'&&view.opening_set) fail('Ein Anfangsbestand ist bereits erfasst. Zum Korrigieren zuerst mit Begründung stornieren.');
    (cash.movements ||= []).push({id,kind:action,...values,created_at:at});
   } else if(action==='classify') {
    const source=view.sources.find(e=>e.id===values.source_id&&e.fingerprint===values.fingerprint);
    if(source?.invalid_amount) fail('Bitte zuerst den ungültigen Betrag in der Ausgangsbuchung korrigieren.');
    if(!source) fail('Die Ausgangsbuchung hat sich geändert. Bitte aktualisieren.',409);
    (cash.decisions ||= []).push({...values,id,created_at:at});
   } else if(action==='count') {
    (cash.counts ||= []).push({id,...values,expected_cents:view.complete?view.balance_cents:null,difference_cents:view.complete?values.amount_cents-view.balance_cents:null,revision:view.revision,created_at:at});
   } else {
    const movement=(cash.movements||[]).find(e=>e.id===values.target);
    if(!movement) fail('Kassenbewegung nicht gefunden.');
    if(!movement.cancelled_at) {movement.cancelled_at=at;movement.cancel_reason=values.reason;}
   }
   (cash.requests ||= []).push({id,signature});
   const before=state(t);
   const [count]=await app.db.tournaments.update_async({key:req.params.tournament_key,$where:function(){return isDeepStrictEqual(state(this),before);}},{$set:{accounting_cash:cash}});
   if(count) return res.json(snapshot({...t,accounting_cash:cash}));
  }
  fail('Gleichzeitige Änderung. Bitte erneut versuchen.',409);
 }));
 app.use(base,(error,req,res,next)=>{if(error.type==='entity.too.large'||error instanceof SyntaxError) return res.status(400).json({message:'Ungültige Anfrage.'});next(error);});
}
module.exports={register,snapshot,sources};
