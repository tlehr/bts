/* eslint-env browser */
/* global btsAdminHighlight, btsUI, btsSettingsWorkspace, btsDurationInput, cflags */
/* exported btsUICatalog */
'use strict';

// BTS integration: storage, navigation and examples stay outside the library.
// eslint-disable-next-line no-unused-vars -- Public classic-script API.
var btsUICatalog = (() => {
 function bindHighlight(input, signal) {
  input.checked = btsUI.isHighlighted();
  input.addEventListener('change', () => btsAdminHighlight.set(input.checked), {signal});
  document.addEventListener('bts-ui-highlight-change', () => {input.checked = btsUI.isHighlighted();}, {signal});
 }
 function link(parent, text, path, navigate, signal) {
  const node = btsUI.link(parent,{label:text,href:'/admin/' + path});
  node.addEventListener('click', event => {
   if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
   event.preventDefault();navigate(path);
  }, {signal});return node;
 }
 function mountDebug(parent, {tournamentKey, navigate}) {
  const lifetime = new AbortController(), {signal} = lifetime;
  const body = btsSettingsWorkspace.card(parent, {title:'UI Library', description:'Gemeinsame Bedienelemente ansehen und bereits umgestellte Elemente erkennen.'});
  const input = btsSettingsWorkspace.field(body, {label:'Library-Elemente gelb markieren',
   description:'Markiert die übernommenen Elemente auf diesem Browser. Die Auswahl bleibt beim Seitenwechsel und Neuladen erhalten.',
   attributes:{type:'checkbox',role:'switch',name:'ui_library_highlight'}});
  bindHighlight(input, signal);
  link(body, 'Komponentenkatalog öffnen →', 't/' + encodeURIComponent(tournamentKey) + '/ui-library', navigate, signal).className = 'settings-related-link';
  return () => lifetime.abort();
 }
 function mount(owner, {tournamentKey, navigate}) {
  const doc = owner.ownerDocument, lifetime = new AbortController(), {signal} = lifetime;
  function el(parent, tag, className, text) {
   const node = doc.createElement(tag);node.className = className || '';
   if (text != null) node.textContent = text;parent.append(node);return node;
  }
  /**
   * Add a framed example while preserving native label association for inputs.
   * @param {HTMLElement} parent - Example grid.
   * @param {string} tag - Label or block container.
   * @param {string} [caption] - Visible field caption.
   * @returns {HTMLElement} Container for the demonstrated component.
   */
  function exampleFrame(parent, tag, caption) {
   const frame = el(parent,tag,'ui-catalog-example',caption);
   frame.dataset.btsUi = 'field';
   frame.dataset.variant = 'framed';
   return frame;
  }
  const page = el(owner, 'section', 'leitstand page-ui-catalog');
  function catalogSection(title, id) {
   const {node, body} = btsUI.card(page, {title, className:'ui-catalog-card'});
   if (id) node.id = id;
   return body;
  }
  el(page, 'h1', '', 'Komponentenkatalog');
  el(page, 'p', 'ui-catalog-intro', 'Hier findest du Beispiele der bereits übernommenen UI-Elemente. Alle Beispiele lassen sich ohne Änderungen an Turnierdaten ausprobieren.');
  const controls = el(page, 'section', 'ui-catalog-controls');
  const highlightLabel = el(controls, 'label', 'ui-catalog-option');
  const highlight = btsUI.switch.create({document:doc, name:'ui_library_highlight'});highlightLabel.append(highlight);
  el(highlightLabel, 'span', '', 'Library-Elemente gelb markieren');bindHighlight(highlight, signal);
  link(controls, 'Zurück zu Debug-Einstellungen', 't/' + encodeURIComponent(tournamentKey) + '/edit/debug', navigate, signal);
  const card = catalogSection('Ein/Aus-Schalter', 'switch');
  el(card, 'p', '', 'Verwendung: Einstellungen einschließlich Ablaufgrenzen, Feldertabelle und Punktsystem-Dialoge.');
  el(card, 'p', '', 'Mit Klick, Beschriftung oder Leertaste bedienen. Pausierte Untereinstellungen bleiben bearbeitbar; deaktivierte Schalter sind gesperrt.');
  const examples = el(card, 'div', 'ui-catalog-examples');
  for (const [id, label, options] of [
   ['off', 'Aus', {}], ['on', 'An', {checked:true}],
   ['disabled-off', 'Deaktiviert · aus', {disabled:true}], ['disabled-on', 'Deaktiviert · an', {disabled:true,checked:true}],
   ['paused-off', 'Übergeordnet pausiert · aus', {paused:true}], ['paused-on', 'Übergeordnet pausiert · an', {paused:true,checked:true}],
  ]) {
   const example = exampleFrame(examples, 'div');example.dataset.switchExample = id;
   const labelNode = el(example, 'label', 'ui-catalog-option');
   const input = btsUI.switch.create({document:doc, ...options});labelNode.append(input);el(labelNode, 'span', '', label);
   const state = el(example, 'output', 'ui-catalog-state');state.setAttribute('aria-live', 'polite');
   const update = () => {state.textContent = input.checked ? 'Aktueller Wert: an' : 'Aktueller Wert: aus';};
   input.addEventListener('change', update, {signal});update();
  }
  const actions = catalogSection('Buttons und Symbolknöpfe');
  el(actions, 'p', '', 'Die Einstellungen verwenden diese Buttons für Aktionen, Bestätigungen, Reiter und Eingabehilfen.');
  const buttons = el(actions, 'div', 'ui-catalog-examples');
  const feedback = el(actions, 'output', 'ui-catalog-state');
  const inlineAction = el(buttons,'button');
  inlineAction.type = 'button';
  btsUI.button.inline(inlineAction,{icon:'speaker',label:'Spiel aufrufen',size:'wide'});
  const confirmAction = el(buttons,'button');
  confirmAction.type='button';
  btsUI.button.inline(confirmAction,{icon:'check',label:'Bestätigen',size:'confirm',showLabel:true});
  confirmAction.onclick=()=>{feedback.textContent='Bestätigt.';};
  inlineAction.onclick = () => {feedback.textContent = 'Spiel aufgerufen.';};
  for (const options of [{label:'Bearbeiten',compact:true,icon:'edit'}, {label:'Wiederholen',size:'inline'}, {label:'Abbrechen'}, {label:'Übernehmen',variant:'primary'},
   {label:'Schließen',iconOnly:true,icon:'close'}, {label:'Gesperrt',disabled:true},
   {label:'Zurücksetzen',variant:'danger'}, {label:'Änderungen verwerfen',variant:'warning'},
   {label:'Lokal',icon:'speaker',variant:'playback'}, {label:'Anzeigeprofile',variant:'tab'}, {label:'Kennfarbe auswählen',variant:'choice'},
   {label:'Wert erhöhen',variant:'step',iconOnly:true,icon:'down'}, {label:'Wert verringern',variant:'step',iconOnly:true,icon:'down'}]) {
   const button = btsUI.button.create({document:doc,...options});
   if (options.variant === 'step') {
    button.dataset.step = options.label === 'Wert erhöhen' ? 'up' : 'down';
    el(buttons, 'div', 'ui-catalog-step').append(button);
   } else buttons.append(button);
   button.addEventListener('click', () => {feedback.textContent = options.label + ' ausgelöst.';}, {signal});
  }
  const fileLabel = el(actions, 'label', 'ui-catalog-option', 'Dateiauswahl');
  const file = el(fileLabel, 'input');file.type = 'file';btsUI.button.enhanceFileInput(file);
  const cards = catalogSection('Inhaltskarten und Kacheln');
  const cardExamples = el(cards,'div','ui-catalog-examples');
  btsUI.card(cardExamples,{variant:'group',title:'Spielstatus'});
  const personCard = btsUI.card(cardExamples,{variant:'row',compact:true});
  personCard.node.append(btsUI.icons.create('umpire',doc),doc.createTextNode('Schiedsrichterin'));
  const infoCard = btsUI.card(cardExamples,{title:'Spielort',description:'Felder in dieser Halle',badgeText:'6 Felder'});
  el(infoCard.body,'span','','Sporthalle Nord');
  btsUI.card(cardExamples,{title:'Nächster Aufruf',compact:true});
  const dialogs = catalogSection('Dialoge und Bestätigungen');
  btsUI.button.append(dialogs,{label:'Auswahldialog öffnen'}).onclick=()=>{
   const sample=btsUI.dialog.frame(dialogs,{title:'Auswahl',id:'catalog-dialog-title'});
   el(sample.content,'p','','Eintrag auswählen');
   const actions=btsUI.dialog.actions(sample.footer);
   const done=btsUI.button.append(actions.main,{label:'Schließen'});
   done.onclick=sample.close.onclick=()=>sample.dialog.close();
   sample.dialog.addEventListener('close',()=>sample.dialog.remove(),{once:true});sample.dialog.showModal();
  };
  btsUI.button.append(dialogs,{label:'Bestätigung öffnen'}).onclick=()=>btsUI.dialog.confirm({owner:dialogs,title:'Auswahl verwerfen?',message:'Die Auswahl im Beispiel wird verworfen.',confirmLabel:'Verwerfen',cancelLabel:'Abbrechen',warning:true});
  btsUI.button.append(dialogs,{label:'Begründung eingeben'}).onclick=()=>btsUI.dialog.reason({owner:dialogs,title:'Korrektur begründen',message:'Beispiel für eine begründungspflichtige Änderung.',confirmLabel:'Übernehmen'});
  const panelExample = btsUI.button.append(dialogs,{label:'Dialog mit Navigation öffnen'});
  panelExample.addEventListener('click',() => {
   const dismiss = () => {overlay.remove();panelExample.focus();};
   const overlay = btsUI.dialog.overlay(doc.body,{dismiss});
   const panel = btsUI.dialog.documentPanel(overlay,{title:'Beispieldialog',size:'wide',dismiss});
   const close = btsUI.button.append(panel,{label:'Schließen'});
   close.addEventListener('click',dismiss);
   overlay.addEventListener('keydown',event => {if (event.key === 'Escape') dismiss();});
   close.focus();
   signal.addEventListener('abort',() => overlay.remove(),{once:true});
  },{signal});
  const nativeFields = catalogSection('Native Eingabefelder');
  const nativeExamples=el(nativeFields,'div','ui-catalog-examples');
  btsUI.native.checkbox(nativeExamples,{label:'Mehrfachauswahl'});
  for(const [type,label] of [['radio','Einzelauswahl'],['date','Datum'],['datetime-local','Datum und Uhrzeit'],['time','Uhrzeit'],['color','Farbe'],['range','Schieberegler']]) {
   const field=exampleFrame(nativeExamples, 'label', label),input=el(field,'input');input.type=type;btsUI.native.sync(input);
  }
  const formFields = catalogSection('Formularzeile');
  const venue=btsUI.field(formFields,{label:'Spielort',description:'Name für die Turnierübersicht',attributes:{type:'text'}});
  btsUI.text.enhance(venue);
  const group = btsUI.fieldset(formFields,{title:'Meldedaten'});
  btsUI.field(group,{label:'Verein',variant:'stacked'});
  btsUI.field(group,{label:'Satzpause aktivieren',variant:'compact-row',attributes:{type:'checkbox',role:'switch'}});
  const tables = catalogSection('Datentabelle');
  const exampleTable = btsUI.table(tables,'',{label:'Feldbelegung'});
  const headerRow=el(el(exampleTable,'thead'),'tr');
  for(const name of ['Feld','Belegung']) el(headerRow,'th','',name).scope='col';
  const exampleRow=el(el(exampleTable,'tbody'),'tr');el(exampleRow,'td','','1');el(exampleRow,'td','','Frei');
  const sortCell=exampleTable.tHead.rows[0].cells[0], sortLabel=sortCell.textContent;
  sortCell.replaceChildren();
  sortCell.setAttribute('aria-sort','none');
  btsUI.button.append(sortCell,{label:sortLabel,variant:'sort'}).onclick=()=>{
   const next=sortCell.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending';
   sortCell.setAttribute('aria-sort',next);
  };
  const groupedTable = btsUI.table(tables,'',{variant:'grouped',label:'Doppelpaarungen'});
  const groupedHead = el(el(groupedTable,'thead'),'tr');
  for (const label of ['Meldung','Spieler','Status']) el(groupedHead,'th','',label).scope='col';
  const partners = el(groupedTable,'tbody');
  for (const [index,name] of ['Alex','Kim'].entries()) {
   const row = el(partners,'tr');
   if (!index) el(row,'td','','1').rowSpan=2;
   el(row,'td','',name);
   row.dataset.tone=index ? 'error' : 'success';
   el(row,'td','',index ? 'Abwesend' : 'Anwesend');
  }
  const ledger = btsUI.table(tables,'',{variant:'ledger',label:'Zahlungsstatus'});
  const ledgerHead = el(el(ledger,'thead'),'tr');
  for (const label of ['Konto','Stand']) el(ledgerHead,'th','',label).scope='col';
  const accounts = el(ledger,'tbody');
  for (const [label,tone] of [['Offen','warning'],['Bezahlt','success']]) {
   const row = el(accounts,'tr');row.dataset.tone=tone;
   el(row,'td','','Meldegeld').dataset.mobileLabel='Konto';
   el(row,'td','',label).dataset.mobileLabel='Stand';
  }
  const selectionHeading = btsUI.toolbar(tables,'','selection-heading');
  btsUI.native.checkbox(selectionHeading,{label:'Auswählen'});
  el(selectionHeading,'span','','Startgebühren');
  el(selectionHeading,'strong','','24,00 €');
  const positions = btsUI.toolbar(tables,'','selection-row');
  btsUI.native.checkbox(positions,{label:'Startgebühr Einzel'});
  el(positions,'strong','','24,00 €');
  positions.hidden = true;
  btsUI.disclosureControl(selectionHeading,positions,{label:'Startgebühren'});
  const expandable = btsUI.table(tables,'',{variant:'expandable',label:'Aufklappbare Disziplin'});
  const items = el(expandable,'tbody'), item = el(items,'tr'), detail = el(items,'tr');
  item.dataset.row='item';detail.dataset.row='detail';detail.hidden=true;
  const title = el(item,'td');title.dataset.column='title';
  const toggle = btsUI.button.append(title,{label:'Herrendoppel',icon:'chevron',variant:'disclosure'});
  toggle.setAttribute('aria-expanded','false');
  el(detail,'td','','11 Paarungen');
  toggle.onclick=()=>{detail.hidden=!detail.hidden;toggle.setAttribute('aria-expanded',String(!detail.hidden));};
  const responsiveTable = btsUI.table(tables,'',{variant:'responsive',label:'Mobile Tabellenbeschriftung'});
  const responsiveHead = el(el(responsiveTable,'thead'),'tr');
  const responsiveRow = el(el(responsiveTable,'tbody'),'tr');
  for(const [label,value] of [['Original','U 17'],['Ersetzung','U siebzehn']]) {
   el(responsiveHead,'th','',label).scope='col';
   const cell = el(responsiveRow,'td');
   el(cell,'span','bts-ui-cell-label',label).setAttribute('aria-hidden','true');
   cell.append(value);
  }
  const footer = btsUI.toolbar(catalogSection('Aktionsleiste am unteren Rand'), '', 'sticky-actions');
  el(footer,'span','','Beispieldatei');
  const footerActions = btsUI.toolbar(footer,'','compact');
  btsUI.button.append(footerActions,{label:'Vorschau'}).onclick=()=>panelExample.click();
  const flagBox = catalogSection('Länderinformation');
  cflags.render_flag_el(flagBox,'GER');
  const choices = btsUI.toolbar(catalogSection('Umschaltbare Aktionsbuttons'));
  const attendanceButton = btsUI.button.append(choices,{label:'Anwesend',icon:'check',variant:'choice'});
  attendanceButton.setAttribute('aria-pressed','false');
  attendanceButton.addEventListener('click',()=>attendanceButton.setAttribute('aria-pressed',String(attendanceButton.getAttribute('aria-pressed')!=='true')));
  const actionStack = btsUI.toolbar(catalogSection('Gruppierte Schaltflächen'),'','stacked');
  const pairActions = btsUI.toolbar(actionStack,'','grouped-actions');
  btsUI.button.append(pairActions,{label:'Paarung aufrufen',icon:'speaker',iconOnly:true});
  for (const label of ['Alex','Kim']) {
   const individual = btsUI.toolbar(pairActions,'','labelled-action');
   btsUI.button.append(individual,{label:'Aufrufen: '+label,icon:'speaker',iconOnly:true});
   const select = el(individual,'select');
   for (const [tone,description] of [['success','Angemeldet'],['warning','Unbekannt'],['error','Abgemeldet']]) {
    el(select,'option','',description).value=tone;
   }
   const picker = new btsUI.Dropdown(select,{label:'Meldestatus',libraryButton:true,showSymbol:false,selectedText:()=>label});
   const trigger = select.parentElement.querySelector('[role=combobox]');
   const refreshStatus = () => {
    trigger.dataset.tone=select.value;
    trigger.setAttribute('aria-description',select.selectedOptions[0].textContent);
   };
   refreshStatus();
   select.addEventListener('change',refreshStatus,{signal});
   signal.addEventListener('abort',()=>picker.destroy(),{once:true});
  }
  const toggleGroup = btsUI.toolbar(actionStack,'','toggle-group');
  const toggleRow = btsUI.toolbar(toggleGroup,'','toggle-row');
  for (const [label,icon] of [['Rotation','people'],['Vorbereitung','mic']]) {
   const toggle = btsUI.button.append(toggleRow,{label,icon,variant:'compact-toggle'});
   toggle.setAttribute('aria-pressed','true');
   toggle.onclick = () => toggle.setAttribute('aria-pressed',String(toggle.getAttribute('aria-pressed') !== 'true'));
  }
  btsUI.field(actionStack,{label:'Detailprotokoll für 10 Minuten',variant:'inline',attributes:{type:'checkbox',role:'switch'}});
  const filters = catalogSection('Such- und Filterleiste');
  const filterBar=btsUI.toolbar(filters,'','panel'),filterLabel=el(filterBar,'label','','Spiel suchen');
  const filterInput=el(filterLabel,'input');filterInput.type='search';btsUI.text.enhance(filterInput);
  const hits=el(filterBar,'output','','2 Spiele');
  filterInput.oninput=()=>{const count=['Einzel','Doppel'].filter(name=>name.toLowerCase().includes(filterInput.value.toLowerCase())).length;hits.textContent=count===1 ? '1 Spiel' : count+' Spiele';};
  const empties = catalogSection('Leer- und Ladezustände');
  btsUI.empty(empties,'','Noch keine Einträge vorhanden.');
  btsUI.empty(empties,'','Keine Treffer für diese Suche.');
  btsUI.empty(empties,'','Daten werden geladen …');
  const notices = catalogSection('Hinweise und Rückmeldungen');
  const noticeExamples = el(notices,'div','ui-catalog-examples');
  for (const [text,tone] of [['Speichert …','info'],['Gespeichert','success'],['Verbindung unterbrochen','warning'],['Speichern fehlgeschlagen','error']])
   btsUI.notice(noticeExamples,{text,tone,role:null});
  const tabCard = catalogSection('Reiter');
  const tabBar = btsUI.toolbar(tabCard,'','workspace-tabs');
  const tabList = btsUI.tabs(el(tabBar,'div'));tabList.setAttribute('aria-label','Katalogbeispiel');
  btsUI.badge(tabBar,'Live',{tone:'success',variant:'indicator'});
  for (const [index,label] of ['Übersicht','Details'].entries()) {
   const tab = btsUI.button.append(tabList,{label,variant:'tab'});
   tab.id='catalog-tab-'+index;tab.setAttribute('role','tab');
   const panel=el(tabCard,'div','',index ? 'Zeitplan und Felder' : 'Spiele des Turniertages');
   panel.id='catalog-panel-'+index;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',tab.id);
   tab.setAttribute('aria-controls',panel.id);tab.setAttribute('aria-selected',String(index===0));tab.tabIndex=index ? -1 : 0;panel.hidden=!!index;
   tab.onclick=()=>{for(const other of tabList.children){other.setAttribute('aria-selected',String(other===tab));other.tabIndex=other===tab ? 0 : -1;doc.getElementById(other.getAttribute('aria-controls')).hidden=other!==tab;}};
  }
  const navCard = catalogSection('Bereichsnavigation');
  const nav=btsUI.navigation(navCard,{label:'Katalogbereiche'});
  for(const [text,href] of [['Schalter','#switch'],['Textfelder','#text']]) {
   const item=el(nav,'a','',text);item.href=href;
  }
  const menus = catalogSection('Menüs');
  const menu = btsUI.menu(menus,{label:'Ansichten',icon:btsUI.icons.create('monitor',doc)});
  btsUI.menuItem(menu.content,{label:'Zum Ein/Aus-Schalter',href:'#switch'});
  btsUI.menuSeparator(menu.content);
  btsUI.menuItem(menu.content,{label:'Menü schließen',action:() => {menu.node.open = false;menu.trigger.focus();}});
  const participantExamples = catalogSection('Teilnehmerstatus');
  for (const [tone,label] of [['success','Eingecheckt'],['error','Ausstehend'],['warning','Spielt'],['blocked','Gesperrt']]) {
   btsUI.person(el(participantExamples,'span','',label),tone);
  }
  const banner = btsUI.banner(catalogSection('Hinweis mit Aktion'),{title:'Audioausgabe',description:'Die Audioausgabe wartet auf Aktivierung.'});
  btsUI.button.append(banner.box,{label:'Aktivieren',variant:'primary'}).onclick = () => {banner.message.textContent='Audioausgabe aktiviert.';};
  const alert = btsUI.banner(catalogSection('Störungsmeldung'),{title:'Sprachverbindung unterbrochen',description:'Die Verbindung wird erneut aufgebaut.',variant:'alert'});
  const technical = btsUI.disclosure(alert.box);
  el(technical,'summary','','Technische Details');
  el(technical,'p','','Die letzte Statusabfrage hat das Zeitlimit überschritten.');
  btsUI.statusMessage(el(catalogSection('Speicherstatus'),'p'),{text:'Änderungen gespeichert',tone:'success',icon:'check'});
  const services = catalogSection('Dienststatus');
  for (const [tone,label] of [['success','Aktiv'],['warning','Wartet'],['error','Fehler'],['neutral','Aus']]) {
   btsUI.setStatusTone(btsUI.badge(services,label,{variant:'service'}),tone);
  }
  const handles = catalogSection('Kachelgriffe');
  btsUI.handle(handles,{label:'Verschieben'});
  const targets = catalogSection('Ablageflächen');
  for (const [state,label] of [['active','Zulässiges Ziel'],['hover','Ausgewähltes Ziel']]) {
   const target = btsUI.dropTarget(el(targets,'div','',label));
   target.dataset.state = state;
  }
  const screen = btsUI.preview(catalogSection('Medienvorschau'),{variant:'device',label:'Geräteprofil'});
  screen.append(btsUI.icons.create('monitor',doc));
  const media = btsUI.mediaGallery(catalogSection('Medienauswahl'),{label:'Beispielmedien'});
  const choice = btsUI.mediaChoice(media,{name:'catalog-media',value:'logo',title:'Turnierlogo',checked:true});
  btsUI.icons.court(choice.preview,1);
  const progress = catalogSection('Fortschritt');
  btsUI.segments(progress,{label:'6 von 10 fertig, 2 in Bearbeitung',parts:[{percent:60,tone:'success'},{percent:20,tone:'warning'}]});
  const tile = el(progress,'button','', '6 von 10 bereit');
  tile.type='button';tile.dataset.btsUi='action-tile';tile.dataset.variant='cell';tile.setAttribute('aria-pressed','false');
  tile.onclick=()=>tile.setAttribute('aria-pressed',String(tile.getAttribute('aria-pressed')!=='true'));
  btsUI.progress(progress,{label:'Upload',value:0.6});
  const details = btsUI.disclosure(catalogSection('Aufklappbare Details'),'', 'group');
  details.firstElementChild.append('Details anzeigen');
  el(details,'p','','Die zusätzlichen Angaben sind sichtbar.');
  const courts = catalogSection('Feldnummer');
  btsUI.icons.court(courts,3,{label:'Feld 3'});
  btsUI.icons.court(courts,12,{label:'Feld 12',large:true});
  const clocks = catalogSection('Zeit- und Ergebnisanzeige');
  btsUI.timer(el(clocks,'span'),'-0:30');
  btsUI.score(el(clocks,'span'),'21:12 · 18:21 · 21:15');
  const batteries = catalogSection('Akkustand');
  for (const [percent, charging, compact] of [[76,false,false],[18,true,true],[null,false,false]]) {
   btsUI.battery.create(batteries,{compact}).update(percent,charging);
  }
  const tasks = el(catalogSection('Auftragskachel'),'ol');
  const task = btsUI.taskCard(tasks);
  task.node.dataset.tone='warning';
  task.rank.textContent='Jetzt';task.status.textContent='In Arbeit';
  task.text.textContent='Spielaufruf vorbereiten';task.meta.textContent='Sprachserver';
  task.reason.textContent='Die Aufnahme wird für den nächsten Aufruf benötigt.';
  const comments = catalogSection('Kommentare');
  btsUI.comment(comments,{author:'Anmeldung',text:'Rückfrage zur Paarung.'});
  btsUI.comment(comments,{author:'Turnierleitung',text:'Die Paarung ist bestätigt.',read:true});
  const badges = catalogSection('Zähler und Statusmarken');
  const badgeExamples = el(badges,'div','ui-catalog-option');
  for (const [label,tone] of [['6 Felder','neutral'],['Verbunden','success'],['Verbindet','warning'],['Fehler','error']]) btsUI.badge(badgeExamples,label,{tone});
  for (const [label,tone] of [['Auf dem Feld','oncourt'],['In Vorbereitung','preparation'],['Aufrufkandidat','candidate'],['Beendet','finished'],['Teilnehmer offen','incomplete'],['Gesperrt','blocked']]) {
   btsUI.badge(badgeExamples,label,{variant:'match-state',tone});
  }
  const texts = catalogSection('Textfelder', 'text');
  const textExamples = el(texts,'div','ui-catalog-examples');
  for (const [label, attributes] of [
   ['Turniername',{type:'text',value:'Vereinsmeisterschaft'}],
   ['Passwort',{type:'password',value:'Beispiel',autocomplete:'off'}],
   ['Turnierkennung (gesperrt)',{type:'text',value:'verein-2026',disabled:true,readOnly:true}],
   ['Suche',{type:'search',placeholder:'Spieler suchen'}],
   ['E-Mail',{type:'email'}], ['Telefon',{type:'tel'}], ['Webadresse',{type:'url'}],
   ['Bemerkung',{rows:3}],
  ]) {
   const field = exampleFrame(textExamples, 'label');
   el(field,'span','',label);
   const input = el(field,attributes.rows ? 'textarea' : 'input');Object.assign(input,attributes);btsUI.text.enhance(input);
  }
  const numbers = catalogSection('Zahlenfelder', 'number');
  const numberExamples = el(numbers,'div','ui-catalog-examples');
  for (const [label, value, step, max] of [['Blöcke voraus','1','1','10'], ['Schrittweite 0,25','0.5','0.25','2']]) {
   const field = exampleFrame(numberExamples, 'label');el(field,'span','',label);
   const input = el(field,'input');input.type = 'number';input.min = '0';input.max = max;input.step = step;input.value = value;
   btsUI.number.attach(input,{labels:['Erhöhen','Verringern']});
  }
  const durations = catalogSection('Zeitdauerfelder', 'duration');
  const durationExamples = el(durations,'div','ui-catalog-examples');
  for (const [label, options] of [['Mindestabstand',{value:70,max:300}], ['Durchsagenpause',{unit:'milliseconds',intervalMs:1,value:125,max:5000}], ['Zeitversatz',{value:-30,intervalMs:1,signed:true,min:null}], ['Einblenddauer',{value:12,min:1,max:60}]]) {
   const field = exampleFrame(durationExamples, 'div');
   const caption = el(field,'label','',label), input = el(field,'input');input.id = 'catalog-duration-' + durationExamples.children.length;caption.htmlFor = input.id;
   btsDurationInput.attach(input,options);
  }
  const dropdowns = catalogSection('Dropdowns', 'dropdown');
  const fields = el(dropdowns, 'div', 'ui-catalog-examples');
  function example(label, options, entries) {
   const field = exampleFrame(fields, 'label');
   el(field, 'span', '', label);
   const select = el(field, 'select');
   let parent = select;
   for (const [value, text, icon, group] of entries) {
    if (group && parent.label !== group) {parent = el(select, 'optgroup');parent.label = group;}
    if (!group) parent = select;
    const option = el(parent, 'option', '', text);option.value = value;
    if (icon) option.dataset.icon = icon;
   }
   const dropdown = new btsUI.Dropdown(select, {label, ...options});
   signal.addEventListener('abort', () => dropdown.destroy(), {once:true});
  }
  example('Spielstatus', {}, [['scheduled','Geplant','info'], ['preparation','In Vorbereitung','mic'], ['on_court','Auf dem Feld','play']]);
  example('Schiedsrichter', {searchable:true, role:'umpire', searchPlaceholder:'Namen suchen …'},
   [['','Nicht zugewiesen'], ['muller','Jörg Müller'], ['berger','Kim Berger']]);
  example('Teilnehmer-Regel',{libraryButton:true, showSymbol:false},[
   ['disabled','deaktiviert'], ['checked_in','Alle Spieler müssen eingecheckt sein'],
   ['pause_expired','Pausenzeiten aller beteiligten Spieler müssen abgelaufen sein'],
  ]);
  example('Einstellungsbereich', {libraryButton:true, showSymbol:false}, [
   ['general','Allgemein',null,'Turnier'], ['locations','Spielorte & Felder',null,'Turnier'],
   ['flow','Ablauf',null,'Spielbetrieb'], ['calls','Aufrufe',null,'Spielbetrieb'],
  ]);
  const tablet = exampleFrame(fields, 'label');
  el(tablet,'span','','Tabletbedienung');
  const name = el(tablet,'input');name.placeholder = 'Spieler suchen oder Namen eingeben';
  const people = ['Jörg Müller','Kim Berger'];
  const suggestions = new btsUI.Dropdown(name, {
   label:'Tabletbedienung', minQueryLength:2,
   getMatches:query => people.filter(person => person.toLocaleLowerCase().includes(query)).map(label => ({label})),
   getLeadingOptions:() => [{label:'Mia Weber', symbol:'tabletWaiting', rank:1}],
   getTrailingOptions:() => [{label:'Besetzung freigeben', text:'', symbol:'tabletOff'}],
   renderSymbols(node, item) {
    node.append(btsUI.icons.create(item.symbol || 'people',doc));
    if (item.rank) el(node,'span','ls-tablet-queue-position',item.rank);
   },
  });
  suggestions.prefix.append(btsUI.icons.create('search',doc));
  signal.addEventListener('abort', () => suggestions.destroy(), {once:true});
  const icons = catalogSection('Icons');
  const list = el(icons, 'ul', 'ui-catalog-icons');
  for (const name of btsUI.icons.names) {
   const item = el(list, 'li');
   item.append(btsUI.icons.create(name, doc));
   el(item, 'code', '', name);
  }
  const observer = new MutationObserver(() => {if (!page.isConnected) {lifetime.abort();observer.disconnect();}});
  observer.observe(owner, {childList:true});
  return page;
 }
 return {mountDebug, mount};
})();
