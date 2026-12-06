'use strict';
const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const {isDeepStrictEqual} = require('util');
const MAX_BYTES = 15 * 1024 * 1024;
const fail = message => {throw Object.assign(new Error(message), {status:400});};
function text(value, max, required = false) {
 if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) fail('Bitte die Textfelder vollständig und innerhalb der angegebenen Länge ausfüllen.');
 return value.trim();
}
function date(value) {
 if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) fail('Bitte ein gültiges Datum angeben.');
 return value;
}
function create({directory = path.join(require('./utils').root_dir(),'data','accounting_receipts'), maxBytes = MAX_BYTES} = {}) {
 async function tournament(app,key) {
  const item = await app.db.tournaments.findOne_async({key});
  if (!item) throw Object.assign(new Error('Turnier nicht gefunden.'),{status:404});
  return item;
 }
 async function change(app,key,fn) {
  for (let attempt=0;attempt<8;attempt++) {
   const current = await tournament(app,key), before = current.accounting_expenses || [];
   const after = fn(structuredClone(before));
   const [count] = await app.db.tournaments.update_async({key,$where:function(){return isDeepStrictEqual(this.accounting_expenses || [],before);}},{$set:{accounting_expenses:after}});
   if (count) return after;
  }
  throw new Error('Gleichzeitige Änderung. Bitte erneut versuchen.');
 }
 const route = handler => async (req,res) => {
  try {await handler(req,res);} catch (error) {
   if (!error.status) req.app.diagnostics?.record({source:'server',level:'error',message:'Ausgaben: '+error.message,tournament_key:req.params.tournament_key});
   if (!res.headersSent) res.status(error.status || 500).json({message:error.status ? error.message : 'Speichern fehlgeschlagen: '+error.message});
  }
 };
 const base = '/h/:tournament_key/accounting/expenses';
 function register(app) {
  app.get(base, route(async(req,res) => res.json({expenses:(await tournament(app,req.params.tournament_key)).accounting_expenses || []})));
  app.post(base, express.json({limit:'16kb'}), route(async(req,res) => {
   const raw=req.body || {}, id=text(raw.id,80,true);
   if (!/^[a-zA-Z0-9_-]{16,80}$/.test(id)) fail('Ungültige Buchungskennung.');
   const amount=String(raw.amount ?? '').replace(',','.');
   if (!/^\d{1,8}(\.\d{1,2})?$/.test(amount) || Number(amount)<=0) fail('Bitte einen positiven Betrag mit höchstens zwei Nachkommastellen angeben.');
   const funding=raw.funding;
   if (!['private','private_cash','cash','club'].includes(funding)) fail('Bitte angeben, wer die Ausgabe bezahlt hat.');
   const values={date:date(raw.date),description:text(raw.description,240,true),person:text(raw.person,200,['private','private_cash'].includes(funding)),
    category:text(raw.category,100,true),note:text(raw.note,1000),amount_cents:Math.round(Number(amount)*100),funding};
   if (funding==='private_cash') values.reimbursed_date=date(raw.cash_date);
   const expenses=await change(app,req.params.tournament_key,entries=>{
    const old=entries.find(entry=>entry.id===id);
    if (old) {if (!isDeepStrictEqual(old.original,values)) fail('Diese Buchungskennung wurde bereits verwendet.');return entries;}
    entries.push({id,...values,original:values,created_at:new Date().toISOString(),receipts:[],history:funding==='private_cash'?[{action:'reimburse_cash',date:values.reimbursed_date,at:new Date().toISOString()}]:[]});return entries;
   });
   res.json({expenses});
  }));
  app.post(base+'/:expense_id/status',express.json({limit:'4kb'}),route(async(req,res)=>{
   const raw=req.body || {};
   if (!['reimburse','cancel'].includes(raw.action)) fail('Ungültige Aktion.');
   const reason=raw.action==='cancel'?text(raw.reason,500,true):'';
   const paidDate=raw.action==='reimburse'?date(raw.date):'';
   const expenses=await change(app,req.params.tournament_key,entries=>{
    const entry=entries.find(item=>item.id===req.params.expense_id);
    if (!entry) fail('Ausgabe nicht gefunden.');
    if (raw.action==='cancel') {
     if (entry.cancelled_at) return entries;
     entry.cancelled_at=new Date().toISOString();entry.cancel_reason=reason;
    } else {
     if (entry.cancelled_at || entry.funding!=='private') fail('Diese Ausgabe kann nicht erstattet werden.');
     if (entry.reimbursed_date) return entries;
     entry.reimbursed_date=paidDate;
    }
    entry.history.push({action:raw.action,date:paidDate,reason,at:new Date().toISOString()});return entries;
   });res.json({expenses});
  }));
  app.post(base+'/:expense_id/receipts',express.raw({type:()=>true,limit:maxBytes}),route(async(req,res)=>{
   const key=req.params.tournament_key, expenseId=req.params.expense_id;
   const entry=((await tournament(app,key)).accounting_expenses || []).find(item=>item.id===expenseId);
   if (!entry || entry.cancelled_at) fail('Aktive Ausgabe nicht gefunden.');
   const bytes=req.body;
   if (!Buffer.isBuffer(bytes) || !bytes.length) fail('Bitte eine Belegdatei auswählen.');
   let ext;
   if (bytes.subarray(0,5).toString()==='%PDF-') ext='pdf';
   else if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ext='png';
   else if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) ext='jpg';
   else if (bytes.subarray(0,4).toString()==='RIFF' && bytes.subarray(8,12).toString()==='WEBP') ext='webp';
   else fail('Bitte PDF, JPG, PNG oder WebP verwenden.');
   let name;try {name=decodeURIComponent(req.get('X-File-Name') || 'Beleg.'+ext);} catch (_) {fail('Ungültiger Dateiname.');}
   name=name.split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g,'').slice(0,180) || 'Beleg.'+ext;
   const hash=crypto.createHash('sha256').update(key+'\0'+expenseId+'\0').update(bytes).digest('hex'), id=hash+'.'+ext;
   if(entry.receipts.length>=20 && !entry.receipts.some(file=>file.id===id)) fail('Maximal 20 Belege pro Ausgabe.');
   await fs.mkdir(directory,{recursive:true});
   const temporary=path.join(directory,'.upload-'+crypto.randomBytes(16).toString('hex'));
   try {
    await fs.writeFile(temporary,bytes,{flag:'wx'});
    await fs.rename(temporary,path.join(directory,id));
   } finally {await fs.unlink(temporary).catch(error=>{if(error.code!=='ENOENT') throw error;});}
   const expenses=await change(app,key,entries=>{
    const item=entries.find(e=>e.id===expenseId);
    if(!item || item.cancelled_at) fail('Aktive Ausgabe nicht gefunden.');
    if(!item.receipts.some(file=>file.id===id)) {
     if(item.receipts.length>=20) fail('Maximal 20 Belege pro Ausgabe.');
     item.receipts.push({id,name,size:bytes.length,uploaded_at:new Date().toISOString()});
    }return entries;
   });res.json({expenses});
  }));
  app.get(base+'/:expense_id/receipts/:asset_id',route(async(req,res)=>{
   const id=req.params.asset_id;
   if(!/^[a-f0-9]{64}\.(pdf|png|jpg|webp)$/.test(id)) fail('Ungültiger Beleg.');
   const entry=((await tournament(app,req.params.tournament_key)).accounting_expenses || []).find(e=>e.id===req.params.expense_id);
   const file=entry?.receipts.find(item=>item.id===id);
   if(!file) return res.status(404).end();
   res.set('X-Content-Type-Options','nosniff');res.set('Cache-Control','private, no-store');
   res.download(path.join(directory,id),file.name,error=>{if(error&&!res.headersSent) res.status(404).end();});
  }));
  app.use('/h/:tournament_key/accounting/expenses', (error,req,res,next)=>{
   if(error.type==='entity.too.large') return res.status(413).json({message:'Die Datei ist zu groß. Maximal 15 MB pro Beleg.'});
   if(error instanceof SyntaxError) return res.status(400).json({message:'Ungültige Anfrage.'});
   next(error);
  });
 }
 return {register};
}
module.exports={create,...create(),MAX_BYTES};
