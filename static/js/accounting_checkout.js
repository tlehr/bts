/* global btsUI */
/* exported btsAccountingCheckout */
/* global btsNumberInput */
'use strict';

// eslint-disable-next-line no-unused-vars -- Shared by the classic admin scripts.
var btsAccountingCheckout = (()=>{
 const cents=value=>Math.round(Number(String(value).replace(',','.'))*100);
 const validMoney=value=>/^\d{1,8}(?:[.,]\d{1,2})?$/.test(String(value));
 const decimal=value=>(value/100).toFixed(2).replace('.',',');
 const token=()=>Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('');
 function cashSuggestions(total) {
  if(!Number.isSafeInteger(total)||total<=0||total>9999999999) return [];
  const smallest=total%100===0?100:total%10===0?10:1;
  return [...new Set([1,2,5,10,20,50,100,200,500,1000,2000,5000,10000,20000,50000]
   .filter(unit=>unit>=smallest).map(unit=>(Math.floor(total/unit)+1)*unit).filter(amount=>amount<=9999999999))].sort((a,b)=>a-b);
 }
 function el(parent,tag,attributes={},text) {
  const node=document.createElement(tag);
  for(const [key,value] of Object.entries(attributes)) {
   if(key==='class') node.className=value;
   else if(typeof value==='boolean') node[key]=value;
   else node.setAttribute(key,value);
  }
  if(text!=null) node.textContent=text;
  if(tag==='button') btsUI.button.enhance(node);
  parent.append(node);return node;
 }
 function mount({root,background,request,money,complete,close,previewDocument,presetKey='',tournamentKey,enhanceSelect}) {
  let view,payerKey=presetKey,parentKey='',guestName='',cart=[],selections=new Map(),method='',received='',receivedAutomatic=true,note='',pending=false,frozen=null,requestId=token(),page=1,selectionScroll=0;
  let main,selectionPage,documentPage,documentHeading,progress,paymentHeading,receiptHint,deferredHint,customerSelect,subaccountLabel,subaccountHint,amountInput,methodSelect,cashFields,receivedInput,changeText,review,afterSummary,targetRows,articleRows,articleDraft,listTotal;
  let previewing=false,prepared=null,previewCleanup=null,previewGeneration=0,previewAbort=null,destroyed=false,cashDialog=null;
  const storageKey='bts.checkout.pending.'+tournamentKey,expanded=new Set(),pickers=new Map(),drafts=new Map();
  const form=el(root,'form',{class:'registration_payment_form checkout-form'}),content=el(form,'div',{class:'checkout-content'});
  const dock=btsUI.toolbar(form,'','sticky-actions');
  const status=el(dock,'p',{class:'checkout-status',role:'status','aria-live':'polite'});
  const actions=btsUI.toolbar(dock,'checkout-actions','compact');
  const next=el(actions,'button',{type:'submit',class:'checkout-next',disabled:true},'Weiter');
  const back=el(actions,'button',{type:'button',class:'checkout-back',hidden:true},'Zurück');
  const book=el(actions,'button',{type:'submit',class:'checkout-book',hidden:true},'Buchen');
  const print=el(actions,'button',{type:'submit',class:'checkout-print accounting_book_print',hidden:true},'Buchen & Drucken');
  const cancel=el(actions,'button',{type:'button',class:'checkout-cancel'},'Abbrechen');
  root.closest('[role=dialog]')?.addEventListener('keydown',event=>{
   if(event.key!=='Tab') return;
   const nodes=[...background.querySelectorAll('button,input,select,textarea,[tabindex]')].filter(node=>!node.disabled&&node.tabIndex>=0&&node.getClientRects().length);
   if(!nodes.length) return;
   if(event.shiftKey&&document.activeElement===nodes[0]) {event.preventDefault();nodes.at(-1).focus();}
   else if(!event.shiftKey&&document.activeElement===nodes.at(-1)) {event.preventDefault();nodes[0].focus();}
  });
  const customer=key=>view?.customers.find(c=>c.key===key);
  const ownerName=key=>!key?'Kunde noch wählen':key==='none:none'&&guestName?guestName:customer(key)?.name||key;
  const item=row=>view.items.find(i=>i.id===row.item_id);
  const itemTotal=row=>Math.round((item(row)?.unit_price_cents||0)*Number(String(row.quantity).replace(',','.')));
  const paymentTotal=()=>cart.reduce((sum,row)=>sum+(cents(row.pay_amount)||0),0)+[...selections.values()].reduce((sum,value)=>sum+cents(value),0);
  function remember(payload) {try {if(payload) sessionStorage.setItem(storageKey,JSON.stringify(payload));else sessionStorage.removeItem(storageKey);} catch { /* The in-memory request remains idempotent. */ }}
  function field(parent,label,attributes,tag='input') {const wrap=el(parent,'label');el(wrap,'span',{},label);return el(wrap,tag,attributes);}
  function button(parent,text,action,attributes={}) {const node=el(parent,'button',{type:'button',...attributes},text);node.addEventListener('click',action);return node;}
  function selectOptions(select,values,value) {for(const [id,label] of values) el(select,'option',{value:id},label);select.value=value;}
  function destroyPickers(parent) {for(const [select,api] of pickers) if(!parent||parent.contains(select)) {api.destroy();pickers.delete(select);}}
  const quantityLabel=value=>Number(value).toLocaleString('de-DE',{maximumFractionDigits:2});
  function relatedGroups() {
   const payer=customer(payerKey),parent=customer(parentKey),groups=new Map();if(!payer) return [];
   const upper=parent?.key!==payer.key?parent:payer.type==='club'?view.customers.find(c=>c.type==='state'&&payer.state&&c.state===payer.state):null;
   for(const position of view.positions.filter(p=>p.open_cents>0)) {
    const owner=customer(position.owner_key);
    if(owner.type==='none'&&String(position.owner_name||'').trim().toLocaleLowerCase('de')!==guestName.trim().toLocaleLowerCase('de')) continue;
    if(owner.key!==payer.key&&owner.key!==upper?.key&&!(parent?.type==='club'&&parent.club&&owner.club===parent.club)&&!(parent?.type==='state'&&parent.state&&owner.state===parent.state)) continue;
    const fee=position.id.startsWith('fee:')||position.article_type==='entry_fee';
    const groupKey=fee?'fee':position.item_id?'item:'+position.item_id:'label:'+position.label;
    if(!groups.has(groupKey)) groups.set(groupKey,{label:fee?'Meldegeld':view.items.find(i=>i.id===position.item_id)?.name||position.label,positions:[]});
    groups.get(groupKey).positions.push(position);
   }
   return [...groups.values()].map(({label,positions})=>{
    const quantity=positions.reduce((sum,p)=>sum+Number(p.quantity||1),0),partial=positions.some(p=>p.open_cents<p.total_cents);
    return ['Offen: '+quantityLabel(quantity)+' × '+label+(partial?' (teilweise bezahlt)':''),positions];
   });
  }
  function scopeKeys() {
   return new Set([payerKey,...cart.map(row=>row.owner_key),...relatedGroups().flatMap(([,positions])=>positions.map(p=>p.owner_key))]);
  }
  function validSelection() {
   if(!view||pending||frozen||!customer(payerKey)||(payerKey==='none:none'&&!guestName.trim())) return false;
   if(!cart.length&&!selections.size) return false;
   if(!cart.every(row=>item(row)&&customer(row.owner_key)&&validMoney(row.pay_amount)&&cents(row.pay_amount)>=0&&cents(row.pay_amount)<=itemTotal(row))) return false;
   if(![...selections].every(([id,value])=>validMoney(value)&&cents(value)>0&&cents(value)<=view.positions.find(p=>p.id===id)?.open_cents)) return false;
   return true;
  }
  function canBook() {
   return validSelection()&&(!paymentTotal()||(['cash','card','invoice'].includes(method)&&(method!=='cash'||(validMoney(received)&&cents(received)>=paymentTotal()))));
  }
  function updateActions() {
   const total=paymentTotal(),invoice=method==='invoice'&&total>0;
   if(amountInput&&receivedAutomatic) {received=decimal(total);receivedInput.value=received;}
   if(listTotal) listTotal.value=Number.isFinite(total)?decimal(total):'Auswahl prüfen';
   const valid=canBook();
   next.hidden=page===3;next.disabled=pending||!!frozen||previewing||(page===2?!valid:(!validSelection()&&!(customer(payerKey)&&articleDraft?.article.value)));
   next.textContent=page===2?'Weiter zur Vorschau':'Weiter';
   back.hidden=page===1;back.disabled=pending||!!frozen;
   book.hidden=print.hidden=page!==3;book.disabled=print.disabled=page!==3||!valid||!prepared||previewing;cancel.disabled=pending;
   if(selectionPage) selectionPage.hidden=page!==1;
   if(main) main.hidden=page!==2;
   if(documentPage) documentPage.hidden=page!==3;
   if(progress) progress.textContent=['1 von 3 · Kunde und Posten','2 von 3 · Zahlungsart','3 von 3 · Dokument und Abschluss'][page-1];
   form.dataset.step=String(page);
   const panel = root.closest('[data-bts-ui=dialog-panel]');
   if (panel) panel.dataset.size = page === 3 ? 'wide' : 'medium';
   if(!amountInput) return;
   amountInput.value=Number.isFinite(total)?money(total/100):'Auswahl prüfen';
   methodSelect.disabled=!total;methodSelect.required=page===2&&total>0;methodSelect.closest('label').hidden=!total;
   amountInput.closest('label').hidden=!total;
   paymentHeading.textContent=invoice?'Auf Rechnung':total?'Jetzt zahlen':'Artikel für später buchen';
   amountInput.closest('label').querySelector('span').textContent=invoice?'Rechnungsbetrag':'Betrag';
   if(listTotal) listTotal.previousElementSibling.textContent=invoice?'Auf Rechnung (EUR)':'Jetzt zahlen (EUR)';deferredHint.hidden=!!total;
   receiptHint.textContent=invoice?'Die ausgewählten Posten werden in Rechnung gestellt. Der Betrag bleibt offen; es wird kein Zahlungseingang gebucht.':total?'Als Nächstes siehst du die Quittung zur Kontrolle. Erst danach wird gebucht. Nicht ausgewählte Artikel bleiben offen.':'Als Nächstes siehst du die Buchungsübersicht. Die Artikel werden erst mit „Buchen“ erfasst und bleiben unbezahlt.';
   cashFields.hidden=method!=='cash'||!total;receivedInput.disabled=cashFields.hidden;
   changeText.textContent=validMoney(received)&&cents(received)>=total?'Rückgeld: '+money((cents(received)-total)/100):'Der erhaltene Betrag reicht noch nicht aus.';
   const keys=scopeKeys(),previous=view.positions.filter(p=>keys.has(p.owner_key)&&(p.owner_key!=='none:none'||String(p.owner_name||'').trim().toLocaleLowerCase('de')===guestName.trim().toLocaleLowerCase('de'))).reduce((sum,p)=>sum+p.open_cents,0),added=cart.reduce((sum,row)=>sum+itemTotal(row),0);
   review.replaceChildren();
   for(const [label,value] of [['Neue Artikel',added],['Bisher offen',previous],[invoice?'Auf Rechnung':'Jetzt zahlen',total],['Danach offen',previous+added-(invoice?0:total)]]) {el(review,'dt',{},label);el(review,'dd',{},Number.isFinite(value)?money(value/100):'Auswahl prüfen');}
   afterSummary.textContent='Danach offen: '+(Number.isFinite(previous+added-total)?money((previous+added-(invoice?0:total))/100):'Auswahl prüfen');
  }
  function setPage(value,focus=true) {
   if(pending||frozen) return;
   const scroll=root.closest('.registration-payment-body')||root;
   if(page===1) selectionScroll=scroll.scrollTop;
   if(value!==3) clearPreview();
   page=value;status.textContent='';for(const api of pickers.values()) api.close();updateActions();
   if(focus) (value===3?documentHeading:value===2?paymentHeading:next)?.focus({preventScroll:true});
   scroll.scrollTop=value===1?selectionScroll:0;
  }
  function clearPreview() {
   previewGeneration++;previewing=false;prepared=null;previewAbort?.abort();previewAbort=null;previewCleanup?.();previewCleanup=null;
   documentPage?.replaceChildren();
  }
  function bookingRequest(printReceipt=false) {
   return {request_id:requestId,revision:view.revision,payer_key:payerKey,parent_key:parentKey,new_subaccounts:[...drafts.values()].filter(c=>c.key===payerKey||cart.some(row=>row.owner_key===c.key)).map(({key,name,parent_key})=>({key,name,parent_key})),guest_name:guestName,items:cart.map(({item_id,quantity,owner_key,pay_amount})=>({item_id,quantity,owner_key,pay_amount})),selections:[...selections].map(([position_id,amount])=>({position_id,amount})),payment_method:paymentTotal()>0?method:'',tendered:received,note,print_receipt:printReceipt};
  }
  function showError(error) {
   status.replaceChildren();el(status,'span',{},error.message||'Die Dokumentvorschau konnte nicht erstellt werden.');
   if(error.code==='CHECKOUT_STALE') button(status,'Beträge aktualisieren',async()=>{clearPreview();selections.clear();page=1;await load();},{class:'checkout-refresh'});
  }
  async function showDocument() {
   if(!canBook()||previewing) return;
   clearPreview();setPage(3,false);previewing=true;const generation=previewGeneration;previewAbort=new AbortController();
   documentHeading=el(documentPage,'h4',{tabindex:'-1'},'Dokumentvorschau');
   el(documentPage,'p',{class:'checkout-hint checkout-draft-hint'},'Vorschau – noch nicht gebucht. Erst „Buchen“ oder „Buchen & Drucken“ speichert den Vorgang.');
   const previewRoot=el(documentPage,'div',{class:'checkout-document-preview','aria-busy':'true'});
   status.textContent='Dokument wird vorbereitet …';updateActions();documentHeading.focus({preventScroll:true});
   try {
    const response=await request('registration_accounting_checkout_preview',bookingRequest());
    if(destroyed||generation!==previewGeneration) return;
    const preview=await previewDocument(previewRoot,response,{signal:previewAbort.signal});
    if(destroyed||generation!==previewGeneration) {preview?.destroy?.();return;}
    prepared=preview;previewCleanup=preview?.destroy;status.textContent='';previewRoot.setAttribute('aria-busy','false');
   } catch(error) {
    if(destroyed||generation!==previewGeneration) return;
    previewRoot.replaceChildren();showError(error);
    if(error.code!=='CHECKOUT_STALE') button(status,'Vorschau erneut laden',()=>{setPage(2);showDocument();},{class:'checkout-preview-retry'});
   } finally {if(!destroyed&&generation===previewGeneration) {previewing=false;updateActions();}}
  }
  function advance() {
   if(pending||frozen) return;
   if(articleDraft?.article.value) {
    if(addArticle()) {status.textContent='Artikel hinzugefügt und zur sofortigen Zahlung ausgewählt. Für spätere Zahlung das Häkchen entfernen.';content.querySelector('.checkout-new-items input')?.focus();}
    return;
   }
   if(validSelection()) setPage(2);
  }
  function treeGroup(parent,title,total,groupKey,isChecked,toggleAll,buildRows,collapsible=true) {
   const group=el(parent,'section',{class:'accounting_document_selection_group checkout-debt-group'});
   const header=btsUI.toolbar(group,'accounting_document_selection_group_header','selection-heading');
   const checkbox=el(header,'input',{type:'checkbox',checked:isChecked===true,'aria-label':title+' auswählen','data-checkout-choice':'group:'+groupKey});checkbox.indeterminate=isChecked==='partial';
   el(header,'span',{},title);el(header,'strong',{},money(total/100));
   const rows=el(group,'div',{class:'accounting_document_selection_group_rows',hidden:collapsible&&!expanded.has(groupKey)});
   btsUI.disclosureControl(header,collapsible?rows:null,{
    label:title,className:'accounting_document_selection_toggle',
    onToggle:open=>{if(open) expanded.add(groupKey);else expanded.delete(groupKey);},
   });
   checkbox.addEventListener('change',()=>{toggleAll(checkbox.checked);refreshChoice('group:'+groupKey);});
   buildRows(rows);
  }
  function refreshChoice(choice) {
   renderTree();updateActions();
   [...content.querySelectorAll('input[data-checkout-choice]')].find(input=>input.dataset.checkoutChoice===choice)?.focus({preventScroll:true});
  }
  function treeRow(parent,{label,total,checked,onCheck,positionId,choiceKey,remove}) {
   const row=btsUI.toolbar(parent,'accounting_document_selection_row checkout-selection-row','selection-row');
   const input=btsUI.native.checkbox(row,{label,checked});
   input.parentElement.classList.add('checkout-selection-label');
   input.dataset.checkoutChoice=choiceKey;
   if(positionId) input.dataset.positionId=positionId;
   el(row,'strong',{},money(total/100));
   if(remove) {
    const control=btsUI.button.append(row,{icon:'minus',iconOnly:true,label:label+' entfernen'});
    control.classList.add('checkout-remove');
    control.addEventListener('click',remove);
   }
   input.addEventListener('change',()=>{onCheck(input.checked);refreshChoice(choiceKey);});
  }
  function renderTree() {
   articleRows?.replaceChildren();targetRows?.replaceChildren();
   if(articleRows) articleRows.hidden=!cart.length;
   if(cart.length&&articleRows) {
    const selected=cart.filter(row=>cents(row.pay_amount)>0).length;
    treeGroup(articleRows,'Neue Artikel',cart.reduce((sum,row)=>sum+itemTotal(row),0),'new',selected===cart.length?true:selected?'partial':false,checked=>cart.forEach(row=>{row.pay_amount=checked?decimal(itemTotal(row)):'0,00';}),rows=>{
     cart.forEach((row,index)=>treeRow(rows,{choiceKey:'item:'+index,label:item(row)?.name+' · '+quantityLabel(row.quantity)+' '+(item(row)?.sale_unit||'')+' · '+ownerName(row.owner_key),total:itemTotal(row),checked:cents(row.pay_amount)>0,
      onCheck:checked=>{row.pay_amount=checked?decimal(itemTotal(row)):'0,00';},remove:()=>{cart.splice(index,1);renderTree();updateActions();content.querySelector('.checkout-articles-section h4').focus();}}));
    },false);
   }
   if(!targetRows) return;
   const groups=relatedGroups();
   for(const [title,positions] of groups) {
    const selected=positions.filter(p=>selections.has(p.id)).length;
    treeGroup(targetRows,title,positions.reduce((sum,p)=>sum+p.open_cents,0),title,selected===positions.length?true:selected?'partial':false,checked=>positions.forEach(p=>{if(checked) selections.set(p.id,decimal(p.open_cents));else selections.delete(p.id);}),rows=>{
     for(const p of positions) treeRow(rows,{choiceKey:'position:'+p.id,label:ownerName(p.owner_key)+' · '+p.label+(p.invoice_number?' · Rechnung '+p.invoice_number:''),total:p.open_cents,checked:selections.has(p.id),positionId:p.id,
      onCheck:checked=>{if(checked) selections.set(p.id,decimal(p.open_cents));else selections.delete(p.id);}});
    });
   }
   if(!groups.length) el(targetRows,'p',{class:'checkout-empty'},customer(payerKey)?'Keine offenen Posten für dieses Konto und sein Überkonto.':'Wähle oben den Kunden aus, um offene Posten anzuzeigen.');
  }
  function addArticle() {
   const {article,quantity}=articleDraft||{};if(!article?.value) return false;
   if(!/^\d+(?:[.,]\d{1,2})?$/.test(quantity.value)||Number(quantity.value.replace(',','.'))<=0||Number(quantity.value.replace(',','.'))>100000) {status.textContent='Bitte Artikel und Menge prüfen.';return false;}
   const existing=cart.find(row=>row.item_id===article.value&&row.owner_key===payerKey);
   const combined=(Math.round(Number(existing?.quantity||0)*100)+Math.round(Number(quantity.value.replace(',','.'))*100))/100;
   if(combined>100000) {status.textContent='Die Gesamtmenge dieses Artikels darf 100000 nicht überschreiten.';return false;}
   if(existing) {
    existing.quantity=String(combined);existing.pay_amount=decimal(itemTotal(existing));
   } else {
    const row={item_id:article.value,quantity:String(combined),owner_key:payerKey,pay_amount:'0,00'};row.pay_amount=decimal(itemTotal(row));cart.push(row);
   }
   article.value='';quantity.value='1';quantity.disabled=false;renderTree();updateActions();return true;
  }
  function renderArticles() {
   const articles=el(selectionPage,'section',{class:'checkout-articles-section checkout-positions-section'});el(articles,'h4',{tabindex:'-1'},'Offene Posten und neue Artikel');
   el(articles,'p',{class:'checkout-hint'},'Wähle die Posten, die jetzt bezahlt werden sollen. Neue Artikel sind dafür bereits ausgewählt; entferne das Häkchen, um sie später zu bezahlen.');
   const entry=el(articles,'div',{class:'checkout-article-entry'});el(entry,'h5',{},'Neue Artikel hinzufügen');
   const fields=el(entry,'div',{class:'checkout-item-fields'});
   const article=field(fields,'Artikel',{class:'checkout-item'},'select');selectOptions(article,[['','Bitte wählen …'],...view.items.map(i=>[i.id,i.name+' · '+money(i.unit_price_cents/100)+' je '+i.sale_unit])],'');
   const quantity=field(fields,'Menge',{type:'number',min:'0.01',max:'100000',step:'0.01',inputmode:'decimal',value:'1',class:'checkout-quantity'});
   if(typeof btsNumberInput!=='undefined') btsNumberInput.attach(quantity,{increment:1});
   articleDraft={article,quantity};
   article.addEventListener('change',()=>{quantity.disabled=item({item_id:article.value})?.input_type==='yesno';if(quantity.disabled) quantity.value='1';updateActions();});
   quantity.addEventListener('input',updateActions);
   const add=btsUI.button.append(fields,{icon:'plus',iconOnly:true,label:'Artikel hinzufügen'});
   add.classList.add('checkout-add-item');
   add.addEventListener('click',()=>{if(!article.value) status.textContent='Bitte einen Artikel auswählen.';else addArticle();});
   el(entry,'p',{class:'checkout-hint'},'Neue Artikel werden dem oben ausgewählten Kunden zugeordnet und standardmäßig jetzt bezahlt. Für spätere Zahlung das Häkchen entfernen.');
   const list=el(articles,'div',{class:'accounting_document_selection accounting_payment_target_tree checkout-position-list','aria-label':'Neue Artikel und offene Posten'});
   articleRows=el(list,'div',{class:'accounting_document_selection_rows checkout-new-items'});
   targetRows=el(list,'div',{class:'accounting_document_selection_rows checkout-open-items'});
   const totalLabel=el(list,'label',{class:'checkout-list-payment'});el(totalLabel,'span',{},'Jetzt zahlen (EUR)');
   listTotal=el(totalLabel,'input',{type:'text',readonly:'readonly',class:'checkout-list-total',value:decimal(paymentTotal())});
  }
  function renderMain() {
   destroyPickers(main);main.replaceChildren();amountInput=null;
   for(const row of cart) row.owner_key=payerKey;
   renderTree();
   if(!customer(payerKey)) {el(main,'p',{class:'checkout-empty'},'Wähle zum Buchen einen Kunden aus.');updateActions();return;}
   el(main,'p',{class:'registration_receipt_player'},ownerName(payerKey));
   paymentHeading=el(main,'h4',{class:'checkout-payment-heading',tabindex:'-1'},'Jetzt zahlen');
   deferredHint=el(main,'p',{class:'checkout-hint'},'Die neuen Artikel bleiben zur späteren Zahlung offen.');
   amountInput=field(main,'Betrag',{type:'text',name:'total_amount',class:'checkout-total',readonly:'readonly'});
   methodSelect=field(main,'Zahlungsart',{name:'payment_method',class:'checkout-method'},'select');selectOptions(methodSelect,[['','Bitte wählen …'],['cash','Bar'],['card','Karte'],['invoice','Auf Rechnung']],method);
   methodSelect.addEventListener('change',()=>{method=methodSelect.value;updateActions();});
   cashFields=el(main,'div',{class:'checkout-cash-fields'});receivedInput=field(cashFields,'Erhalten (EUR)',{type:'text',inputmode:'decimal',pattern:'[0-9]{1,8}([.,][0-9]{1,2})?',value:received,class:'checkout-received'});changeText=el(cashFields,'p',{class:'checkout-change',role:'status'});
   receivedInput.addEventListener('input',()=>{received=receivedInput.value;receivedAutomatic=false;updateActions();});
   const notes=field(main,'Notiz (optional)',{maxlength:'500',value:note,class:'checkout-note',placeholder:'Notiz'});notes.addEventListener('input',()=>{note=notes.value;});
   const summary=btsUI.disclosure(main,'checkout-summary');afterSummary=el(summary,'summary');review=el(summary,'dl',{class:'checkout-review'});
   receiptHint=el(main,'p',{class:'accounting_payment_receipt_hint'});
   updateActions();
  }
  const belongsTo=(person,parent)=>person.type==='player'&&(parent.type==='state'?!!parent.state&&person.state===parent.state:
   parent.type==='club'&&(person.parent_key?person.parent_key===parent.key:!!parent.club&&person.club===parent.club));
  function changeCustomer(key) {
   payerKey=key;selections.clear();expanded.clear();method='';received='';receivedAutomatic=true;renderMain();
  }
  function renderSubaccounts(selected='') {
   destroyPickers(subaccountLabel);subaccountLabel.replaceChildren();
   el(subaccountLabel,'span',{class:'match_edit_field_label'},'Unterkonto (Person)');
   const parent=customer(parentKey),select=el(subaccountLabel,'select',{class:'checkout-subaccount',disabled:!parent});
   el(select,'option',{value:''},parent?(parent.type==='club'?'Verein selbst':'Landesverband selbst'):'Zuerst Landesverband oder Verein wählen …');
   for(const c of view.customers.filter(c=>parent&&belongsTo(c,parent))) el(select,'option',{value:c.key},c.name+(parent.type==='state'&&c.club?' · '+c.club:''));
   select.value=selected;
   subaccountHint.textContent=drafts.has(selected)?'Neues Unterkonto: '+ownerName(selected)+' · wird beim Buchen unter '+parent.name+' angelegt.':'Eine Person auswählen oder einen neuen Namen eingeben und „Unterkonto anlegen“ wählen.';
   if(enhanceSelect) pickers.set(select,enhanceSelect(select,{
    toggleLabel:'Unterkonto auswählen',searchPlaceholder:'Person suchen oder neuen Namen eingeben …',
    emptyText:'Keine passende Person gefunden',createLabel:name=>'Unterkonto „'+name+'“ anlegen',
    onCreate:name=>{
     const label=name.normalize('NFKC').trim().replace(/\s+/g,' ');
     if(!label||label.length>200||[...label].some(char=>char.charCodeAt(0)<32||char.charCodeAt(0)===127)) {status.textContent='Bitte einen gültigen Namen mit höchstens 200 Zeichen eingeben.';return;}
     const matches=view.customers.filter(c=>belongsTo(c,parent)&&c.name.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('de')===label.toLocaleLowerCase('de'));
     if(matches.length>1) {status.textContent='Mehrere Personen heißen so. Bitte das passende bestehende Unterkonto auswählen.';return;}
     let key=matches[0]?.key;
     if(!key) {
      key='player:local_draft_'+token();
      const draft={key,type:'player',id:key.slice(7),name:label,parent_key:parent.key,club:parent.type==='club'?parent.club:'',state:parent.state};
      drafts.set(key,draft);view.customers.push(draft);
     }
     renderSubaccounts(key);changeCustomer(key);subaccountLabel.querySelector('.ls-official-input')?.focus();
    },
   }));
   select.addEventListener('change',()=>{changeCustomer(select.value||parentKey);subaccountHint.textContent=drafts.has(select.value)?'Neues Unterkonto: '+ownerName(select.value)+' · wird beim Buchen unter '+parent.name+' angelegt.':'Eine Person auswählen oder einen neuen Namen eingeben und „Unterkonto anlegen“ wählen.';});
  }
  function render() {
   if(!view) return;destroyPickers();content.replaceChildren();status.textContent='';
   const payer=customer(payerKey);
   if(!parentKey&&payer) parentKey=['club','state'].includes(payer.type)?payer.key:
    payer.parent_key||view.customers.find(c=>c.type==='club'&&payer.club&&c.club===payer.club)?.key||view.customers.find(c=>c.type==='state'&&payer.state&&c.state===payer.state)?.key||'';
   progress=el(content,'p',{class:'checkout-progress','aria-live':'polite'});
   selectionPage=el(content,'div',{class:'checkout-selection-page'});
   const payerLabel=el(selectionPage,'label',{class:'registration_payment_buyer'});el(payerLabel,'span',{class:'match_edit_field_label'},'Kunde (Landesverband oder Verein)');
   customerSelect=el(payerLabel,'select',{class:'checkout-customer',name:'payment_customer'});
   el(customerSelect,'option',{value:''},'Bitte Landesverband oder Verein wählen …');
   for(const [type,title] of [['state','Landesverbände'],['club','Vereine']]) {
    el(customerSelect,'option',{value:'',disabled:true},title);
    for(const c of view.customers.filter(c=>c.type===type)) el(customerSelect,'option',{value:c.key},c.name);
   }
   customerSelect.value=parentKey;if(enhanceSelect) pickers.set(customerSelect,enhanceSelect(customerSelect,{searchPlaceholder:'Landesverband oder Verein suchen …'}));
   subaccountLabel=el(selectionPage,'label',{class:'registration_payment_buyer'});
   subaccountHint=el(selectionPage,'p',{class:'checkout-hint checkout-subaccount-hint'});
   renderSubaccounts(payer?.type==='player'?payerKey:'');
   el(selectionPage,'p',{class:'checkout-hint'},'Der Kunde wird unabhängig von den ausgewählten Posten auf der Quittung gespeichert.');
   clearPreview();renderArticles();main=el(content,'div',{class:'checkout-main'});documentPage=el(content,'div',{class:'checkout-document-page',hidden:true});renderMain();
   customerSelect.addEventListener('change',()=>{parentKey=customerSelect.value;renderSubaccounts();changeCustomer(parentKey);});
   (page===2?paymentHeading:customer(payerKey)&&view.items.length?articleDraft.article:payerLabel.querySelector('.ls-official-input')||customerSelect)?.focus();
  }
  form.addEventListener('submit',event=>{event.preventDefault();if(page===1&&!frozen) advance();else if(page===2&&!frozen) showDocument();else submit(event.submitter===print);});
  back.addEventListener('click',()=>setPage(Math.max(1,page-1)));
  cancel.addEventListener('click',close);
  async function load() {
   status.textContent='Konten und offene Posten werden geladen …';next.disabled=book.disabled=print.disabled=true;
   try {view=await request('registration_accounting_checkout_prepare',{});for(const draft of drafts.values()) view.customers.push(draft);render();}
   catch(error) {status.textContent=error.message||'Die Konten konnten nicht geladen werden.';button(content,'Erneut laden',load);}
  }
  function confirmCash(printReceipt) {
   if(cashDialog||pending||frozen||page!==3||!prepared||!canBook()) return;
   const total=paymentTotal(),previousFocus=printReceipt?print:book;
   let draft=receivedAutomatic?'':received,stage=1,finished=false;
   const {dialog,close:dismiss,content:body,footer}=btsUI.dialog.frame(document.body,{
    title:'Barzahlung', id:'checkout-cash-title', className:'checkout-cash-dialog',
    contentClass:'checkout-cash-content', closeLabel:'Zurück zur Dokumentvorschau', withForm:false,
   });
   dismiss.classList.add('checkout-cash-close');
   dismiss.addEventListener('click',()=>finish(false));
   const back=button(footer,'Zurück zur Vorschau',()=>{if(stage===1) finish(false);else {stage=1;renderCash();}},{class:'checkout-cash-back'});
   const accept=button(footer,'Weiter zur Übergabe',()=>{if(!validDraft()) return;if(stage===1) {stage=2;renderCash();}else finish(true);},{class:'checkout-cash-confirm'});
   btsUI.button.enhance(accept,'primary');
   const observer=new MutationObserver(()=>{if(!background.isConnected) finish(false);});
   function validDraft() {return validMoney(draft)&&cents(draft)>=total;}
   function finish(approved) {
    if(finished||approved&&!validDraft()) return;finished=true;observer.disconnect();cashDialog=null;
    if(dialog.open) dialog.close();dialog.remove();
    if(previousFocus?.isConnected) previousFocus.focus({preventScroll:true});
    if(approved) {received=draft;receivedAutomatic=false;receivedInput.value=received;updateActions();submit(printReceipt,true);}
   }
   function summary(parent,label,value,className='') {
    const row=el(parent,'div',{class:'checkout-cash-summary '+className});el(row,'span',{},label);el(row,'strong',{},money(value/100));
   }
   function renderCash() {
    body.replaceChildren();dialog.dataset.step=String(stage);
    el(body,'p',{class:'checkout-cash-customer'},ownerName(payerKey));
    const title=el(body,'h3',{tabindex:'-1'},stage===1?'Erhaltenen Betrag angeben':cart.length?'Rückgeld und Ware übergeben':'Zahlung abschließen');
    summary(body,'Zu zahlen',total,'checkout-cash-due');
    back.textContent=stage===1?'Zurück zur Vorschau':'Betrag ändern';
    accept.textContent=stage===1?'Weiter zur Übergabe':printReceipt?'Bestätigen, buchen & drucken':'Bestätigen & buchen';
    accept.disabled=!validDraft();
    if(stage===2) {
     summary(body,'Erhalten',cents(draft),'checkout-cash-tendered');summary(body,'Rückgeld',cents(draft)-total,'checkout-cash-change');
     if(cart.length) {
      const list=el(body,'ul',{class:'checkout-cash-goods'});
      for(const row of cart) el(list,'li',{},quantityLabel(row.quantity)+' × '+item(row).name+(cents(row.pay_amount)?'':' · später zahlen'));
     }
     el(body,'p',{class:'checkout-cash-handover'},cart.length?'Bestätige die Buchung erst, wenn das Rückgeld und die Ware übergeben wurden.':'Bestätige die Buchung erst, wenn die Barzahlung und die Rückgeldübergabe abgeschlossen sind.');
     title.focus({preventScroll:true});return;
    }
    const choices=btsUI.toolbar(body,'checkout-cash-choices','compact');
    choices.setAttribute('role','group');
    choices.setAttribute('aria-label','Erhaltenen Betrag auswählen');
    let input,change;
    for(const amount of [total,...cashSuggestions(total)]) {
     const choice=button(choices,amount===total?'Passend · '+money(amount/100):money(amount/100),()=>{draft=decimal(amount);input.value=draft;updateCash();input.focus({preventScroll:true});},{class:'checkout-cash-amount','data-cents':String(amount),'aria-pressed':String(validDraft()&&cents(draft)===amount)});
     btsUI.button.enhance(choice,'choice');
    }
    input=btsUI.field(body,{label:'Erhalten (EUR)',variant:'stacked',attributes:{type:'text',inputmode:'decimal',pattern:'[0-9]{1,8}([.,][0-9]{1,2})?',autocomplete:'off',value:draft,placeholder:'Betrag eingeben',class:'checkout-cash-received'}});
    change=btsUI.notice(body,{className:'checkout-cash-change'});
    function updateCash() {
     accept.disabled=!validDraft();
     change.dataset.tone=!draft?'info':validDraft()?'success':'warning';
     change.textContent=!draft?'Bitte den erhaltenen Betrag auswählen oder eingeben.':!validMoney(draft)?'Bitte einen gültigen Betrag mit höchstens zwei Nachkommastellen eingeben.':cents(draft)<total?'Es fehlen noch '+money((total-cents(draft))/100)+'.':'Rückgeld: '+money((cents(draft)-total)/100);
     for(const choice of choices.children) choice.setAttribute('aria-pressed',String(validDraft()&&cents(draft)===Number(choice.dataset.cents)));
    }
    input.addEventListener('input',()=>{draft=input.value;updateCash();});
    input.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing) {event.preventDefault();if(validDraft()) {stage=2;renderCash();}}});
    updateCash();input.focus({preventScroll:true});input.select();
   }
   dialog.addEventListener('cancel',event=>{event.preventDefault();finish(false);});
   dialog.addEventListener('close',()=>finish(false));
   dialog.addEventListener('click',event=>{if(event.target===dialog) finish(false);});
   dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape') {event.preventDefault();event.stopPropagation();finish(false);return;}
    if(event.key!=='Tab') return;event.preventDefault();event.stopPropagation();
    const controls=[...dialog.querySelectorAll('button,input')].filter(node=>!node.disabled&&node.getClientRects().length),index=controls.indexOf(document.activeElement);
    controls[(index+(event.shiftKey?-1:1)+controls.length)%controls.length]?.focus();
   });
   cashDialog={close:()=>finish(false)};observer.observe(document.body,{childList:true,subtree:true});
   try {dialog.showModal();renderCash();} catch(error) {finish(false);showError(error);}
   dismiss.title='Zurück zur Dokumentvorschau';
  }
  async function submit(printReceipt,cashConfirmed=false) {
   if(pending) return;
   if(!frozen&&(page!==3||!canBook()||!prepared||previewing)) return;
   if(!frozen&&paymentTotal()>0&&method==='cash'&&!cashConfirmed) {confirmCash(printReceipt);return;}
   if(!frozen) frozen={...bookingRequest(printReceipt),...(printReceipt&&prepared?.document?.document_type==='booking_summary'?{preview_document:prepared.document}:{})};
   remember(frozen);pending=true;background.dataset.checkoutPending='true';form.querySelectorAll('input,select,button').forEach(node=>{node.disabled=true;});status.textContent=frozen.payment_method==='invoice'?'Rechnung wird erstellt …':'Buchung wird gespeichert …';
   try {
    const response=await request('registration_accounting_checkout',frozen),saved=frozen;remember(null);frozen=null;pending=false;delete background.dataset.checkoutPending;
    complete(response,saved.print_receipt,prepared||(saved.preview_document?{document:saved.preview_document}:null));
   } catch(error) {
    pending=false;
    if(['CHECKOUT_REJECTED','CHECKOUT_STALE'].includes(error.code)) {
     remember(null);frozen=null;requestId=token();delete background.dataset.checkoutPending;page=2;render();status.textContent=error.message;
     if(error.code==='CHECKOUT_STALE') button(status,'Beträge aktualisieren',async()=>{selections.clear();page=1;await load();},{class:'checkout-refresh'});
     else if(!view) button(status,'Konten neu laden',load);
    } else {
     status.textContent='Der Buchungsstatus konnte nicht bestätigt werden. Bitte den Vorgang prüfen, bevor du neu buchst. '+(error.message||'');
     button(status,'Buchungsstatus prüfen',()=>submit(frozen.print_receipt),{class:'checkout-retry'});
     button(status,'Später prüfen',()=>{delete background.dataset.checkoutPending;close();});
    }
   }
  }
  let stored;try {stored=JSON.parse(sessionStorage.getItem(storageKey)||'null');} catch { /* No recoverable request. */ }
  if(stored) {
   frozen=stored;next.hidden=back.hidden=book.hidden=true;next.disabled=book.disabled=print.disabled=true;print.hidden=true;cancel.disabled=false;background.dataset.checkoutPending='true';
   el(content,'p',{},'Für den letzten Kassiervorgang fehlt noch die Bestätigung. Bitte zuerst den Buchungsstatus prüfen.');
   button(content,'Letzten Kassiervorgang prüfen',()=>submit(stored.print_receipt),{class:'checkout-recover'});
   cancel.addEventListener('click',()=>{delete background.dataset.checkoutPending;close();},{once:true});
  } else load();
  return {reload:load,destroy:()=>{destroyed=true;cashDialog?.close();clearPreview();destroyPickers();}};
 }
 return {mount,cashSuggestions};
})();
