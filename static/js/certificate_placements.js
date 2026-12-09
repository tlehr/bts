/* global btsUI */
'use strict';
// Certificate-only ranking corrections; match results and age assignments are independent.
var btsCertificatePlacements = (() => {
 function validate(value) {
  if (!Array.isArray(value) || value.length > 10000) return 'Ungültige Urkundenplatzierungen.';
  const keys = new Set(), places = new Set();
  for (const entry of value) {
   if (!entry || typeof entry.event_name !== 'string' || !entry.event_name.trim() || entry.event_name.length > 300
    || typeof entry.key !== 'string' || !entry.key.startsWith('manual:') || entry.key.length > 2000
    || !Number.isSafeInteger(entry.place) || entry.place < 1 || entry.place > 10000) return 'Ungültige Urkundenplatzierungen.';
   try {const key=JSON.parse(decodeURIComponent(entry.key.slice(7)));if(!Array.isArray(key)||key.length!==2||!Array.isArray(key[1]))return 'Ungültige Teilnehmerkennung für die Urkundenplatzierung.';if (key[0] !== entry.event_name) return 'Urkundenplatzierung gehört zu einer anderen Disziplin.';}
   catch (_) {return 'Ungültige Teilnehmerkennung für die Urkundenplatzierung.';}
   const position = JSON.stringify([entry.event_name, entry.place]);
   if (keys.has(entry.key) || places.has(position)) return 'Jeder Teilnehmer und jeder Platz darf je Disziplin nur einmal zugeordnet werden.';
   keys.add(entry.key);places.add(position);
  }
  return '';
 }
 function create({owner, eventName, getEntries, getMaxPlace, getOverrides, onSave, onEditing = () => {}}) {
  const doc = owner.ownerDocument;
  function el(parent, tag, className = '', text) {const node=doc.createElement(tag);node.className=className;if(text!=null)node.textContent=text;parent.append(node);return node;}
  function button(parent,text,className) {const node=el(parent,'button',className,text);node.type='button';return btsUI.button.enhance(node);}
  const actions=el(owner,'div','certificate-placement-actions');
  const edit=button(actions,'Urkundenplatzierungen korrigieren','certificate-placement-edit');edit.setAttribute('aria-expanded','false');
  const reset=button(actions,'Korrektur zurücknehmen','certificate-placement-reset');
  const marker=el(owner,'p','certificate-placement-corrected');
  const fields=btsUI.card(owner,{variant:'group',className:'certificate-placement-fields'}).body;fields.hidden=true;
  let controls=[], limit=0;
  const close=()=>{fields.hidden=true;edit.setAttribute('aria-expanded','false');onEditing();};
  function refresh() {
   const count=getOverrides().filter(entry=>entry.event_name===eventName).length;
   reset.hidden=marker.hidden=!count;
   marker.textContent=count+' Gesamtplatzierungen wurden nur für Urkunden bestätigt oder korrigiert. Die Altersklassenzuordnung bleibt unabhängig davon.';
  }
  edit.addEventListener('click',()=>{
   if(!fields.hidden){close();return;}
   const participants=getEntries();limit=Math.min(Number(getMaxPlace())||0,participants.length);
   fields.replaceChildren();controls=[];fields.hidden=false;edit.setAttribute('aria-expanded','true');
   el(fields,'h3','', 'Gesamtplatzierungen für Urkunden');
   el(fields,'p','', 'Die Reihenfolge der gespielten Disziplin bestätigen oder korrigieren. Spielergebnisse bleiben unverändert. Eine Altersklassentrennung wird anschließend aus dieser Reihenfolge berechnet.');
   const grid=el(fields,'div','certificate-placement-grid');
   for(let place=1;place<=limit;place++){
    const label=el(grid,'label');el(label,'span','',place+'. Platz');
    const select=el(label,'select');select.dataset.placement=place;select.setAttribute('aria-label',place+'. Urkundenplatz in '+eventName);
    el(select,'option','','Bitte Teilnehmer wählen').value='';
    for(const entry of participants)el(select,'option','',entry.name).value=entry.key;
    select.value=participants.find(entry=>entry.place===place)?.key||'';
    const original=el(label,'small');
    controls.push({place,select,original});
   }
   const status=el(fields,'p','certificate-placement-validation');status.setAttribute('role','status');
   const footer=el(fields,'div','certificate-placement-actions');
   const save=button(footer,'Für Urkunden übernehmen','certificate-placement-save');
   const cancel=button(footer,'Abbrechen','certificate-placement-cancel');cancel.addEventListener('click',close);
   const read=()=>controls.map(({place,select})=>({event_name:eventName,key:select.value,place}));
   function check() {
    const current=getEntries(), known=new Set(current.map(entry=>entry.key));
    const value=read();
    const error=Math.min(Number(getMaxPlace())||0,current.length)!==limit?'Die Anzahl der Urkunden hat sich geändert. Bitte die Korrektur erneut öffnen.':!limit?'Keine Teilnehmer vorhanden.':value.some(entry=>!entry.key)?'Bitte jeden gewünschten Urkundenplatz einem Teilnehmer zuordnen.':value.some(entry=>!known.has(entry.key))?'Ein Teilnehmer ist nicht mehr verfügbar. Bitte die Korrektur erneut öffnen.':validate(value);
    status.textContent=error||'Die Zuordnung gilt nur für Urkunden und kann wieder zurückgenommen werden.';save.disabled=!!error;
    for(const control of controls){const entry=current.find(entry=>entry.key===control.select.value);control.original.textContent=entry?(entry.original_place?'Automatisch: '+entry.original_place+'. Platz':'Automatischer Platz noch offen'):'';}
    return !error;
   }
   controls.forEach(({select})=>select.addEventListener('change',check));
   save.addEventListener('click',()=>{if(!check())return;const value=read();close();onSave(value);refresh();edit.focus({preventScroll:true});});
   check();onEditing();controls[0]?.select.focus({preventScroll:true});
  });
  reset.addEventListener('click',()=>{close();onSave([]);refresh();edit.focus({preventScroll:true});});
  refresh();return {refresh,isOpen:()=>!fields.hidden};
 }
 return {validate,create};
})();
if (typeof module !== 'undefined') module.exports = btsCertificatePlacements;
