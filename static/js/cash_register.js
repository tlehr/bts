/* global btsAdminButton */
/* global btsUI */
'use strict';
/* global uiu */
// Amounts and denomination totals stay in integer cents; the server validates both.
var btsCashRegister=(()=>{
 const denominations=[50000,20000,10000,5000,2000,1000,500,200,100,50,20,10,5,2,1];
 const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
 const requestId=()=>Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('');
 function create({parent,key,money,onPrivateDeposit}) {
  const endpoint='/h/'+encodeURIComponent(key)+'/accounting/cash';
  const {node:root,body}=btsUI.card(parent,{title:'Barkasse',description:'Barzahlungen, private Einlagen, Kassenentnahmen und Kassensturz.',
   className:'accounting-card cash-register',headingClass:'accounting-card-heading',bodyClass:'accounting-card-body'});
  parent.prepend(root);
  const toolbar=uiu.el(body,'div','cash-toolbar');
  const refreshButton=btsAdminButton(toolbar, {type:'button'},'Aktualisieren');
  const countButton=btsAdminButton(toolbar, {type:'button',disabled:true},'Geld zählen');
  const exportButton=btsAdminButton(toolbar, {type:'button',disabled:true},'Kassenbuch als CSV');
  const status=uiu.el(body,'p',{role:'status','aria-live':'polite'});
  const summary=uiu.el(body,'div','cash-summary');
  const hint=uiu.el(body,'p');
  const movementDetails=btsUI.disclosure(body);uiu.el(movementDetails,'summary',{},'Einlage / Entnahme erfassen');
  const movementForm=uiu.el(movementDetails,'form','cash-form');
  function field(form,label,name,type,attrs={}) {
   return btsUI.field(form,{label,variant:'stacked',attributes:{type,name,...attrs}});
  }
  const kindLabel=uiu.el(movementForm,'label');uiu.el(kindLabel,'span',{},'Buchungsart');
  const kind=uiu.el(kindLabel,'select',{name:'kind'});
  for(const [value,label] of [['opening','Anfangsbestand'],['private_deposit','Private Einlage (rückzahlbar)'],['deposit','Geld aus Vereinsbank / Vereinskasse einlegen'],['withdrawal','Entnahme (z. B. sichere Verwahrung oder Bank)']]) uiu.el(kind,'option',{value},label);
  const amount=field(movementForm,'Betrag (EUR)','amount','text',{required:true,inputmode:'decimal',pattern:'[0-9]{1,8}([.,][0-9]{1,2})?',placeholder:'0,00'});
  const countAmount=btsAdminButton(amount.parentElement, {type:'button'},'Betrag zählen');
  countAmount.addEventListener('click',()=>openCountDialog(true));
  const zeroOpening=btsAdminButton(amount.parentElement, {type:'button'},'0,00 EUR einsetzen');
  zeroOpening.addEventListener('click',()=>{
   amount.value='0,00';amount.dispatchEvent(new Event('input',{bubbles:true}));
   if(!reason.value.trim()) {reason.value='Kein Bargeld zu Beginn';reason.dispatchEvent(new Event('input',{bubbles:true}));}
  });
  const person=field(movementForm,'Verantwortliche Person','person','text',{required:true,maxlength:200});
  const date=field(movementForm,'Datum','date','date',{required:true,value:today()});
  const reason=field(movementForm,'Verwendungszweck / Herkunft','reason','text',{required:true,maxlength:1000});
  const movementHint=uiu.el(movementForm,'p','cash-form-note');
  function describeMovement() {
   const privateDeposit=kind.value==='private_deposit',withdrawal=kind.value==='withdrawal';
   zeroOpening.hidden=kind.value!=='opening';
   person.previousElementSibling.textContent=privateDeposit?'Eingezahlt von':withdrawal?'Entnommen von / verantwortlich':'Verantwortliche Person';
   reason.previousElementSibling.textContent=withdrawal?'Ziel / Aufbewahrungsort und Zweck':'Verwendungszweck / Herkunft';
   movementHint.textContent=privateDeposit?'Privates Geld, z. B. Wechselgeld. Die Einlage bleibt als Rückzahlung offen und zählt nicht zu den Turniereinnahmen.':
    withdrawal?'Diese Entnahme verringert das Bargeld in der Halle und zählt nicht als Ausgabe. Person und Ziel dokumentieren. Rückzahlungen privater Einlagen bitte unten bei der jeweiligen Einlage buchen.':
    kind.value==='opening'?'Auch 0,00 EUR kann ausdrücklich als Anfangsbestand gebucht werden. Anfangsbestand vor der ersten Buchung angeben. Private Einlagen zusätzlich nur erfassen, wenn sie nicht schon im Anfangsbestand enthalten sind.':
    'Geld aus Vereinsbank oder Vereinskasse einlegen, auch nach vorheriger Entnahme. Einnahmen und Ausgaben auf ihren jeweiligen Seiten buchen, damit sie nicht doppelt erfasst werden.';
  }
  kind.addEventListener('change',describeMovement);describeMovement();
  btsAdminButton(movementForm, {type:'submit'},'Kassenbewegung buchen');
  const unresolved=uiu.el(body,'div','cash-unresolved');
  const ledger=uiu.el(body,'div','cash-ledger');
  const classification=btsUI.disclosure(body);uiu.el(classification,'summary',{},'Zahlungswege prüfen / korrigieren');
  const classified=uiu.el(classification,'div');
  const history=uiu.el(body,'div','cash-count-history');
  let view=null,generation=0,pending=false,manualId=null;
  async function fetchState(options) {
   const response=await fetch(endpoint,options);
   const data=await response.json().catch(()=>({message:'Ungültige Serverantwort (HTTP '+response.status+').'}));
   if(!response.ok) {const error=new Error(data.message||'HTTP '+response.status);error.status=response.status;throw error;}
   return data;
  }
  async function refresh() {
   const current=++generation;refreshButton.disabled=true;
   try {const data=await fetchState();if(current!==generation||!root.isConnected) return;view=data;draw();status.textContent='';}
   catch(error) {if(current===generation) status.textContent=error.message;}
   finally {if(current===generation) refreshButton.disabled=false;}
  }
  async function save(payload) {
   const revision=view.revision;++generation;
   try {const data=await fetchState({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,revision})});view=data;if(root.isConnected) draw();}
   catch(error) {if(error.status===409) await refresh();throw error;}
   finally {refreshButton.disabled=false;}
  }
  function valuePair(container,label,value) {const item=uiu.el(container,'div');uiu.el(item,'span',{},label);uiu.el(item,'strong',{},value);}
  function sourceForm(container,source) {
   const form=uiu.el(container,'form','cash-classification');
   uiu.el(form,'p',{},source.kind+' · '+source.description+' · '+source.person+' · '+money(source.amount_cents/100));
   if(source.reverses_source_id) {
    uiu.el(form,'p',{},'Dieses Storno gleicht die ursprüngliche Zahlung automatisch aus. Den Zahlungsweg bei der ursprünglichen Zahlung ändern.');
    return;
   }
   if(source.kind==='Zahlungsstorno') uiu.el(form,'p',{},'Die ursprüngliche Zahlung ist nicht eindeutig zugeordnet. Bitte den Zahlungsweg prüfen.');
   const label=uiu.el(form,'label');uiu.el(label,'span',{},'Zahlungsweg');
   const select=uiu.el(label,'select',{required:true});
   uiu.el(select,'option',{value:''},'Bitte auswählen');uiu.el(select,'option',{value:'cash'},'Bargeld: Kassenbestand verändern');
   uiu.el(select,'option',{value:'outside'},'Keine Barbewegung / bereits berücksichtigt');
   select.value=source.cash===null?'':source.cash?'cash':'outside';
   const note=field(form,'Begründung','reason','text',{required:true,maxlength:1000,value:source.reason});
   const button=btsAdminButton(form, {type:'submit'},'Zuordnung speichern');
   let id=null;
   form.addEventListener('input',()=>{id=null;});
   form.addEventListener('submit',async event=>{
    event.preventDefault();if(button.disabled) return;button.disabled=true;id ||= requestId();
    try {await save({action:'classify',id,source_id:source.id,fingerprint:source.fingerprint,cash:select.value==='cash',reason:note.value});status.textContent='Zahlungsweg gespeichert.';}
    catch(error) {status.textContent=error.message;button.disabled=false;}
   });
  }
  function draw() {
   countButton.disabled=false;exportButton.disabled=false;summary.replaceChildren();
   valuePair(summary,'Anfangsbestand',view.opening_set?money(view.opening_cents/100):'Noch nicht erfasst');
   valuePair(summary,'Einzahlungen',money(view.incoming_cents/100));valuePair(summary,'Auszahlungen',money(view.outgoing_cents/100));
   valuePair(summary,view.complete?'Rechnerischer Kassenbestand':'Vorläufiger Kassenbestand',money(view.balance_cents/100));
   hint.textContent=view.complete?'Der rechnerische Bestand enthält alle zugeordneten Barbewegungen. Ein Kassensturz verändert ihn nicht.':
    'Bestand noch vorläufig: '+(!view.opening_set?'Anfangsbestand fehlt. ':'')+(view.unresolved.length?view.unresolved.length+' Zahlungswege müssen geklärt werden.':'');
   movementDetails.open=!view.opening_set;
   kind.querySelector('[value=opening]').disabled=view.opening_set;
   if(view.opening_set&&kind.value==='opening') kind.value='deposit';
   describeMovement();
   unresolved.replaceChildren();classified.replaceChildren();
   if(view.unresolved.length) uiu.el(unresolved,'h3',{},'Ungeklärte Barbewegungen');
   for(const source of view.sources) sourceForm(source.cash===null?unresolved:classified,source);
   ledger.replaceChildren();uiu.el(ledger,'h3',{},'Kassenbewegungen');
   for(const e of view.movements) {
    const row=uiu.el(ledger,'div','cash-movement');
    uiu.el(row,'span',{},(e.date||'').slice(0,10)+' · '+e.person+' · '+e.description);
    uiu.el(row,'strong',{},money(e.amount_cents/100));
    if(e.source==='manual') {
     const cancel=btsAdminButton(row, {type:'button'},'Stornieren');
     cancel.addEventListener('click',async()=>{const reason=await btsUI.dialog.reason({owner:cancel,title:'Buchung stornieren',message:'Es erfolgt keine tatsächliche Rückzahlung.',confirmLabel:'Stornieren',danger:true});if(!reason?.trim()) return;cancel.disabled=true;
      try {await save({action:'cancel',id:requestId(),target:e.id,reason});status.textContent='Kassenbewegung storniert.';} catch(error) {status.textContent=error.message;cancel.disabled=false;}});
    }
   }
   for(const e of view.cancelled) uiu.el(ledger,'p',{},'Storniert: '+e.date+' · '+e.person+' · '+money(e.amount_cents/100)+' · '+e.cancel_reason);
   if(!view.movements.length) uiu.el(ledger,'p',{},'Noch keine Barbewegungen erfasst.');
   history.replaceChildren();uiu.el(history,'h3',{},'Gespeicherte Kassenstürze');
   for(const count of [...view.counts].reverse()) {
    const details=btsUI.disclosure(history);
    uiu.el(details,'summary',{},count.date+' · '+count.person+' · Gezählt: '+money(count.amount_cents/100)+
     (count.difference_cents===null?' · Bestand damals ungeklärt':' · Differenz: '+money(count.difference_cents/100)));
    if(count.expected_cents!==null) uiu.el(details,'p',{},'Rechnerischer Bestand zum Zählzeitpunkt: '+money(count.expected_cents/100));
    if(count.revision!==view.revision) uiu.el(details,'p',{},'Die Buchungen haben sich seit diesem Kassensturz geändert.');
    if(count.reason) uiu.el(details,'p',{},count.reason);
    for(const denomination of denominations) if(count.denominations?.[denomination]) uiu.el(details,'p',{},money(denomination/100)+' × '+count.denominations?.[denomination]);
   }
   if(!view.counts.length) uiu.el(history,'p',{},'Noch kein Kassensturz gespeichert.');
  }
  movementForm.addEventListener('input',()=>{if(!pending) manualId=null;});
  movementForm.addEventListener('submit',async event=>{
   event.preventDefault();if(pending||!view) return;pending=true;manualId ||= requestId();
   for(const control of movementForm.elements) control.disabled=true;
   try {
    if(kind.value==='private_deposit') {
     const response=await fetch('/h/'+encodeURIComponent(key)+'/accounting/deposits',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:manualId,amount:amount.value.trim(),date:date.value,person:person.value,note:reason.value})});
     const result=await response.json();
     if(!response.ok) throw new Error(result.message||'Einlage konnte nicht gespeichert werden.');
     await refresh();await onPrivateDeposit?.();
    } else await save({action:kind.value,id:manualId,amount:amount.value.trim(),date:date.value,person:person.value,reason:reason.value});
    manualId=null;amount.value='';reason.value='';status.textContent='Kassenbewegung gespeichert.';}
   catch(error) {status.textContent=error.message;}
   finally {pending=false;for(const control of movementForm.elements) control.disabled=false;}
  });
  countButton.addEventListener('click',()=>openCountDialog(false));
  function openCountDialog(forBooking) {
   let countedRevision=view?.revision;
   const dialog=uiu.el(root,'dialog','cash-count-dialog');
   const head=uiu.el(dialog,'div','cash-count-heading');uiu.el(head,'h2',{},forBooking?'Buchungsbetrag zählen':'Bargeld zählen');
   const close=btsUI.button.append(head,{label:'Dialog schließen',icon:'close',iconOnly:true,variant:'header'});
   const form=uiu.el(dialog,'form','cash-count-form');
   const columns=uiu.el(form,'div','cash-count-columns');
   const inputs=new Map(),rowTotals=new Map();
   for(const [title,values] of [['Scheine',denominations.filter(v=>v>=500)],['Münzen',denominations.filter(v=>v<500)]]) {
    const group=uiu.el(columns,'fieldset');uiu.el(group,'legend',{},title);
    for(const denomination of values) {
     const row=uiu.el(group,'label','cash-count-row');uiu.el(row,'span',{},money(denomination/100));
     const input=uiu.el(row,'input',{type:'number',min:0,max:100000,step:1,value:0,required:true,inputmode:'numeric','aria-label':'Anzahl '+money(denomination/100),'data-denomination':denomination});
     inputs.set(denomination,input);rowTotals.set(denomination,uiu.el(row,'span',{},money(0)));
    }
   }
   const total=uiu.el(form,'p',{'class':'cash-count-total','aria-live':'polite'});
   const difference=uiu.el(form,'p','cash-count-difference');
   const meta=uiu.el(form,'div','cash-form');
   meta.hidden=forBooking;
   const who=field(meta,'Gezählt von','person','text',{required:true,maxlength:200});
   const when=field(meta,'Datum','date','date',{required:true,value:today()});
   const note=field(meta,'Notiz (optional)','note','text',{maxlength:1000});
   if(forBooking) for(const input of meta.querySelectorAll('input')) input.disabled=true;
   const message=uiu.el(form,'p',{role:'status'});
   const actions=uiu.el(form,'div','cash-toolbar');
   const cancel=btsAdminButton(actions, {type:'button'},'Abbrechen');const submit=btsAdminButton(actions, {type:'submit'},forBooking?'Betrag übernehmen':'Kassensturz speichern');
   let id=null,busy=false;
   function counted() {return [...inputs].reduce((sum,[value,input])=>sum+value*Number(input.value||0),0);}
   function update() {
    id=null;for(const [value,input] of inputs) rowTotals.get(value).textContent=money(value*Number(input.value||0)/100);
    const sum=counted();total.textContent='Gezählt: '+money(sum/100);
    difference.textContent=forBooking?'Die Summe wird ins Betragsfeld übernommen. Anschließend die Kassenbewegung im Formular buchen.':view.complete?'Rechnerischer Bestand: '+money(view.balance_cents/100)+' · Differenz: '+money((sum-view.balance_cents)/100):'Eine Kassendifferenz kann erst nach Klärung des Anfangsbestands und aller Zahlungswege berechnet werden. Die Zählung kann bereits gespeichert werden.';
   }
   form.addEventListener('input',update);update();
   const dismiss=()=>{if(!busy) dialog.close();};close.addEventListener('click',dismiss);cancel.addEventListener('click',dismiss);
   dialog.addEventListener('cancel',event=>{if(busy) event.preventDefault();});dialog.addEventListener('close',()=>dialog.remove(),{once:true});
   form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy) return;
    if(forBooking) {
     amount.value=(counted()/100).toFixed(2).replace('.',',');
     amount.dispatchEvent(new Event('input',{bubbles:true}));
     dialog.close();amount.focus();return;
    }
    if(view.revision!==countedRevision) {countedRevision=view.revision;update();message.textContent='Die Buchungen haben sich geändert. Bitte die aktualisierte Differenz prüfen und erneut speichern. Ihre Stückzahlen bleiben erhalten.';return;}
    busy=true;id ||= requestId();for(const control of form.elements) control.disabled=true;
    try {await save({action:'count',id,amount:(counted()/100).toFixed(2),denominations:Object.fromEntries([...inputs].map(([value,input])=>[value,Number(input.value)])),person:who.value,date:when.value,reason:note.value});dialog.close();status.textContent='Kassensturz gespeichert.';}
    catch(error) {message.textContent=error.message;}
    finally {busy=false;for(const control of form.elements) control.disabled=false;}
   });
   dialog.showModal();inputs.get(50000).focus();
  }
  exportButton.addEventListener('click',()=>{
   const cell=value=>'"'+String(value??'').replace(/^[\s\uFEFF]*[=+@-]/,"'$&").replace(/"/g,'""')+'"';
   const rows=[['Datum','Art','Person','Beschreibung','Betrag EUR'],...view.movements.map(e=>[e.date,e.kind,e.person,e.description,(e.amount_cents/100).toFixed(2).replace('.',',')]),
    ...view.counts.map(c=>[c.date,'Kassensturz',c.person,c.expected_cents===null?'Bestand ungeklärt':'Differenz '+money(c.difference_cents/100),(c.amount_cents/100).toFixed(2).replace('.',',')])];
   const url=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(row=>row.map(cell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
   const link=document.createElement('a');link.href=url;link.download='Barkasse-'+key+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  refreshButton.addEventListener('click',refresh);refresh();return {refresh};
 }
 return {create};
})();
