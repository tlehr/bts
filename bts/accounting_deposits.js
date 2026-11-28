'use strict';
const express=require('express');
const {isDeepStrictEqual}=require('util');
const fail=message=>{throw Object.assign(new Error(message),{status:400});};
const clean=(value,max)=>{
 if(typeof value!=='string'||!value.trim()||value.trim().length>max) fail('Bitte Person, Datum und Betrag vollständig angeben.');
 return value.trim();
};
function register(app) {
 const base='/h/:tournament_key/accounting/deposits';
 async function get(key) {
  const tournament=await app.db.tournaments.findOne_async({key});
  if(!tournament) throw Object.assign(new Error('Turnier nicht gefunden.'),{status:404});
  return tournament.accounting_cash_deposits || [];
 }
 async function change(key,update) {
  for(let attempt=0;attempt<8;attempt++) {
   const before=await get(key),after=update(structuredClone(before));
   const [count]=await app.db.tournaments.update_async({key,$where:function(){return isDeepStrictEqual(this.accounting_cash_deposits || [],before);}},{$set:{accounting_cash_deposits:after}});
   if(count) return after;
  }
  throw new Error('Gleichzeitige Änderung. Bitte erneut versuchen.');
 }
 const route=handler=>async(req,res)=>{
  try {await handler(req,res);} catch(error) {
   if(!error.status) app.diagnostics?.record({source:'server',level:'error',message:'Kasseneinlagen: '+error.message,tournament_key:req.params.tournament_key});
   res.status(error.status || 500).json({message:error.status?error.message:'Kasseneinlage konnte nicht gespeichert werden. Bitte erneut versuchen.'});
  }
 };
 app.get(base,route(async(req,res)=>res.json({deposits:await get(req.params.tournament_key)})));
 app.post(base,express.json({limit:'8kb'}),route(async(req,res)=>{
  const raw=req.body || {},id=clean(raw.id,80);
  if(!/^[a-zA-Z0-9_-]{16,80}$/.test(id)) fail('Ungültige Buchungskennung.');
  const amount=String(raw.amount ?? '').replace(',','.');
  if(!/^\d{1,8}(\.\d{1,2})?$/.test(amount)||Number(amount)<=0) fail('Bitte einen positiven Betrag mit höchstens zwei Nachkommastellen angeben.');
  const date=clean(raw.date,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date) fail('Bitte ein gültiges Einzahlungsdatum angeben.');
  if(typeof raw.note!=='string'||raw.note.length>1000) fail('Die Notiz darf höchstens 1000 Zeichen enthalten.');
  const values={date,person:clean(raw.person,200),amount_cents:Math.round(Number(amount)*100),note:raw.note.trim()};
  const deposits=await change(req.params.tournament_key,entries=>{
   const old=entries.find(e=>e.id===id);
   if(old) {if(!isDeepStrictEqual(old.original,values)) fail('Diese Buchungskennung wurde bereits verwendet.');return entries;}
   entries.push({id,...values,original:values,created_at:new Date().toISOString()});return entries;
  });res.json({deposits});
 }));
 app.post(base+'/:id/return',express.json({limit:'4kb'}),route(async(req,res)=>{
  const date=clean(req.body?.date,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date) fail('Bitte ein gültiges Rückzahlungsdatum angeben.');
  const deposits=await change(req.params.tournament_key,entries=>{
   const entry=entries.find(e=>e.id===req.params.id);
   if(!entry || entry.cancelled_at) fail('Aktive Einlage nicht gefunden.');
   if(!entry.returned_date) {entry.returned_date=date;entry.returned_at=new Date().toISOString();}
   return entries;
  });res.json({deposits});
 }));
 app.post(base+'/:id/cancel',express.json({limit:'4kb'}),route(async(req,res)=>{
  const reason=clean(req.body?.reason,500);
  const deposits=await change(req.params.tournament_key,entries=>{
   const entry=entries.find(e=>e.id===req.params.id);
   if(!entry) fail('Einlage nicht gefunden.');
   if(!entry.cancelled_at) {entry.cancelled_at=new Date().toISOString();entry.cancel_reason=reason;}
   return entries;
  });res.json({deposits});
 }));
 app.use(base,(error,req,res,next)=>{
  if(error.type==='entity.too.large'||error instanceof SyntaxError) return res.status(400).json({message:'Ungültige Anfrage.'});
  next(error);
 });
}
module.exports={register};
