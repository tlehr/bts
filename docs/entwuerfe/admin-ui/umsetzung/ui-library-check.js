'use strict';
/* eslint-env browser */
/* global curt, send, crouting, btsUI, __uiWrites, __uiBlockedBefore */

module.exports = async function({c,open,metrics,key,capture,check}) {
 const run = fn => c.evaluate('(' + fn.toString() + ')()');
 const verify = (name, fn) => check(name, '(' + fn.toString() + ')()');
 const wait = fn => c.evaluate('(async()=>{for(let i=0;i<200;i++){if((' + fn.toString() + ')())return;await new Promise(resolve=>setTimeout(resolve,30));}throw new Error("UI library did not settle");})()');
 await open(1440,1000);
 await run(()=>cflags.render_flag_el(document.body,'GER').focus());
 await key('Enter','Enter',13,'\r');
 await verify('A focused flag opens country information by keyboard',()=>document.querySelector('dialog:modal')?.textContent.includes('(GER)'));
 await key('Escape','Escape',27);
 await verify('Closing country information restores focus to its flag',()=>document.activeElement.matches('button[data-nationality=GER]'));
 await run(()=>document.activeElement.remove());
 await verify('Board search, log filter and the announcement editor use native library fields', () =>
  ['[data-board-search]','.ls-log-filter','#custom_announcement'].every(selector =>
   document.querySelector(selector)?.dataset.btsUi === 'text'));
 await verify('Dynamic text fields keep focus and selection and transfer ownership when moved or retyped', async () => {
  const box = document.createElement('div'), label = document.createElement('label'), field = document.createElement('input');
  box.append(label);label.append(field);document.body.append(box);
  try {
   field.value = 'Entwurf';field.focus();field.setSelectionRange(1,4);
   await Promise.resolve();
   if (field.dataset.btsUi !== 'text' || field.selectionEnd !== 4 || field.selectionStart !== 1 || field.labels[0] !== label || document.activeElement !== field) return false;
   const picker = document.createElement('div');picker.dataset.btsUi = 'dropdown';box.append(picker);picker.append(field);
   await Promise.resolve();
   if (field.hasAttribute('data-bts-ui') || field.classList.contains('bts-ui-text')) return false;
   label.append(field);await Promise.resolve();
   if (field.dataset.btsUi !== 'text' || field.value !== 'Entwurf') return false;
   field.type = 'hidden';await Promise.resolve();
   return !field.dataset.btsUi && !field.classList.contains('bts-ui-text');
  } finally {box.remove();}
 });
 await run(() => {
  window.__uiWrites = [];const original = send;
  window.send = (message, callback) => {
   if (['tournament_edit_prop','court_edit','scoring_format_edit'].includes(message.type)) __uiWrites.push(message);
   return original(message, callback);
  };
  document.querySelector('.leitstand-nav a[href$="/edit"]').click();
 });
 await wait(() => !!document.querySelector('.settings-debug [name=ui_library_highlight]'));
 await run(() => document.querySelector('.settings-area-link[href$="/edit/calls"]').click());
 for (const width of [1440,390]) {
  await metrics(width,900);
  await verify('Call rules keep standalone, duration and number switches at 34 × 20 px at ' + width, () => {
   const cards = document.querySelectorAll('.settings-call-rules > .settings-card');
   if (cards.length !== 2) return false;
   for (const highlight of [false,true]) {
    btsUI.setHighlight(highlight);
    for (const card of cards) {
     const switches = card.querySelectorAll('input[role=switch]');
     const layouts = new Set();
     for (const input of switches) {
      const row = input.closest('.settings-row');
      layouts.add(row.querySelector('.duration-input') ? 'duration' : row.querySelector('input[type=number]') ? 'number' : 'standalone');
      const box = input.getBoundingClientRect();
      if (box.width !== 34 || box.height !== 20) throw new Error(input.name + ' measures ' + box.width + ' × ' + box.height);
     }
     if (layouts.size !== 3) return false;
    }
   }
   btsUI.setHighlight(false);
   return true;
  });
 }
 await metrics(1440,1000);
 await run(() => document.querySelector('.settings-area-link[href$="/edit/debug"]').click());
 await verify('General and BTP use library text inputs with their original labels and native states', () => {
  const page = document.querySelector('.page-settings');
  return ['name','key','tguid','btp_ip','btp_password'].every(name=>{
   const input = page.querySelector('input[name="'+name+'"]');
   return input.dataset.btsUi==='text' && input.labels.length===1 && document.getElementById(input.getAttribute('aria-describedby'));
  }) && page.querySelector('[name=btp_password]').type==='password' && page.querySelector('[name=key]').disabled;
 });
 await verify('All mounted settings panels and the shared footer use library buttons', () => {
  const page = document.querySelector('.page-settings');
  const buttons = [...page.querySelectorAll('button,input[type=button],input[type=submit]')];
  const missing = buttons.filter(node => node.dataset.btsUi !== 'button');
  if (missing.length) throw new Error(missing.map(node => node.outerHTML.slice(0,200)).join('\n'));
  return buttons.length > 30 && page.querySelectorAll('[data-settings-section]').length >= 13;
 });
 await verify('Every settings switch, including court cells and flow limits, uses the library with its original accessible name', () => {
  const switches = [...document.querySelectorAll('.page-settings input[role=switch]')];
  return switches.length > 30 && switches.every(node => node.dataset.btsUi === 'switch' && node.classList.contains('bts-ui-switch') &&
   (node.labels.length || node.getAttribute('aria-label') || node.getAttribute('aria-labelledby')));
 });
 await verify('Settings buttons and switches match their standalone library styles', async () => {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  const loaded = new Promise(resolve => frame.addEventListener('load', resolve, {once:true}));
  frame.srcdoc = '<link rel="stylesheet" href="/static/ui-library/ui-library.css"><body></body>';
  document.body.append(frame);
  try {
   await loaded;
   const doc = frame.contentDocument;
   const properties = ['font', 'padding', 'border', 'borderRadius', 'backgroundColor', 'color', 'minHeight', 'opacity', 'whiteSpace'];
   const inputProperties = [...properties,'height'];
   const noticeProperties = ['font','padding','border','backgroundColor','color'];
   const byComponent = {
    badge:properties, card:['border','borderRadius','backgroundColor','padding','overflow'],
    dropdown:['display','position','minWidth','color','backgroundColor','border'],
    duration:inputProperties, empty:noticeProperties, field:['display','alignItems'], file:['font','color'], disclosure:['display'], fieldset:['border','padding','backgroundColor'],
    link:['font','color','textDecoration','textUnderlineOffset'], native:['accentColor','fontSize','borderRadius'],
    navigation:['borderRight','overflowY'], notice:noticeProperties, number:inputProperties,
    preview:['aspectRatio','borderRadius','color','backgroundColor','overflow'],
    table:['borderCollapse','tableLayout','fontSize'], tabs:['display','gap','borderBottom'], text:inputProperties,
   };
   for (const original of document.querySelectorAll('.page-settings [data-bts-ui]')) {
    const previewProperties = original.dataset.btsUi === 'preview' ? ['--bts-preview-foreground','--bts-preview-background','--bts-preview-scale'] : [];
    if ([...original.style].some(name => !previewProperties.includes(name))) throw new Error('Inline component styles on ' + original.outerHTML);
    doc.body.toggleAttribute('data-bts-ui-paused',!!original.closest('[data-bts-ui-paused]'));
    const copy = original.cloneNode(true);
    const parentButton = original.closest('button');
    if (original.matches('svg') && original.closest('[data-bts-ui=dropdown]')) {
     const wrapper = original.closest('[data-bts-ui=dropdown]');
     const clone = wrapper.cloneNode(true);doc.body.append(clone);
     const icons = [...wrapper.querySelectorAll('svg')];
     clone.querySelectorAll('svg')[icons.indexOf(original)].replaceWith(copy);
    } else if (original.matches('[role=tab]') && original.parentElement.dataset.btsUi === 'tabs') {
     const list=original.parentElement.cloneNode(false);list.append(copy);doc.body.append(list);
    } else if (['number','duration'].includes(original.dataset.btsUi)) {
     const wrap = original.parentElement.cloneNode(false);wrap.append(copy);doc.body.append(wrap);
    } else if (original.matches('svg') && parentButton) {
     const button = parentButton.cloneNode(false);
     if (parentButton.parentElement.dataset.btsUi === 'tabs') {
      const list=parentButton.parentElement.cloneNode(false);list.append(button);doc.body.append(list);
     } else doc.body.append(button);
     button.append(copy);
    } else {
     doc.body.append(copy);
    }
    const actual = getComputedStyle(original), reference = frame.contentWindow.getComputedStyle(copy);
    const checkProps = byComponent[original.dataset.btsUi] || (original.matches('button') ? properties :
     ['width','height','backgroundColor','border','borderRadius','opacity']);
    for (const property of checkProps) {
     if (actual[property] !== reference[property]) throw new Error(original.outerHTML.slice(0,200) + ' ' + property + ': ' + actual[property] + ' / ' + reference[property]);
    }
   }
   return true;
  } finally {frame.remove();}
 });
 await verify('Highlighting starts off and the Debug card links to the catalog', () =>
  !btsUI.isHighlighted() && !document.querySelector('[name=ui_library_highlight]').checked &&
  document.querySelector('.settings-debug a[href$="/ui-library"]').getAttribute('href') === '/admin/t/preview/ui-library');
 await run(() => document.querySelector('[name=ui_library_highlight]').click());
 await wait(() => [...document.querySelectorAll('input[role=switch]')].every(node => getComputedStyle(node).backgroundColor === 'rgb(255, 235, 59)'));
 await verify('The local Debug switch marks library elements without saving a tournament setting', () =>
  btsUI.isHighlighted() && localStorage.getItem('bts-admin-ui-highlight') === 'true' && __uiWrites.length === 0 &&
  !Object.hasOwn(curt, 'ui_library_highlight') && [...document.querySelectorAll('input[role=switch]')].every(node => getComputedStyle(node).backgroundColor === 'rgb(255, 235, 59)') &&
  [...document.querySelectorAll('.settings-card')].every(node => node.dataset.btsUi === 'card'));
 await verify('Every settings button receives the yellow background, including disabled controls', () =>
  [...document.querySelectorAll('.page-settings button')].every(button => getComputedStyle(button).backgroundColor === 'rgb(255, 235, 59)'));
 await verify('Native file selection buttons also use the highlighted library appearance', () => {
  const inputs = [...document.querySelectorAll('.page-settings input[type=file]')];
  return inputs.length >= 3 && inputs.every(input => input.classList.contains('bts-ui-file-input') &&
   getComputedStyle(input,'::file-selector-button').backgroundColor === 'rgb(255, 235, 59)');
 });
 await run(() => document.querySelector('.settings-debug a[href$="/ui-library"]').click());
 await wait(() => !!document.querySelector('.page-ui-catalog'));
 await verify('The catalog uses the same component and restores the active highlight choice', () =>
  location.pathname.endsWith('/ui-library') && document.querySelector('.leitstand-nav a[aria-current=page]').getAttribute('href').endsWith('/edit') &&
  document.querySelector('.ui-catalog-controls input').checked && document.querySelectorAll('[data-switch-example]').length === 6 &&
  [...document.querySelectorAll('.page-ui-catalog input[role=switch]')].every(node => node.dataset.btsUi === 'switch' && getComputedStyle(node).backgroundColor === 'rgb(255, 235, 59)'));
 await verify('Catalog exposes reusable cards, notices, rows, tables, navigation and native pickers', () => {
  const page=document.querySelector('.page-ui-catalog');
  for(const name of ['card','badge','notice','field','navigation','tabs','menu','toolbar','empty','table','native','battery','score','timer','disclosure','progress','banner','link','menu-item','menu-separator','media-gallery','media-choice','handle','drop-target','person','preview','action-tile','segments','fieldset','file'])
   if(!page.querySelector('[data-bts-ui="'+name+'"]')) throw new Error('Missing catalog component '+name);
  const table=page.querySelector('table[data-bts-ui=table]');
  return table.rows.length===2 && table.querySelector('th').scope==='col' &&
   page.querySelectorAll('input[data-bts-ui=native]').length>=7;
 });
 await verify('Catalog tabs move focus, activate the requested panel and wrap with the keyboard', () => {
  const tabs=document.querySelector('.page-ui-catalog [data-bts-ui=tabs]');
  const [first,last]=tabs.querySelectorAll('[role=tab]');
  first.focus();first.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));
  if(document.activeElement!==last || document.getElementById(last.getAttribute('aria-controls')).hidden) return false;
  last.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  return document.activeElement===first && first.tabIndex===0 && last.tabIndex===-1;
 });
 await verify('Escape closes a catalog menu and restores focus to its summary', () => {
  const menu=document.querySelector('.page-ui-catalog details[data-bts-ui=menu]'),summary=menu.querySelector('summary');
  summary.click();const link=menu.querySelector('a');link.focus();
  link.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  return !menu.open && document.activeElement===summary;
 });
 await verify('Standalone diagnostics restores the shared highlight and uses a button-height search field', async () => {
  const frame = document.createElement('iframe');
  frame.src = '/static/diagnostics.html';
  const loaded = new Promise(resolve => frame.addEventListener('load',resolve,{once:true}));
  document.body.append(frame);
  try {
   await loaded;
   const field = frame.contentDocument.querySelector('#search');
   return field.dataset.btsUi === 'text' && field.offsetHeight === 34 &&
    frame.contentWindow.getComputedStyle(field).backgroundColor === 'rgb(255, 235, 59)';
  } finally {frame.remove();}
 });
 for (const width of [1440,390]) {
  await metrics(width,900);
  await verify('Catalog text fields retain button height, masking and yellow highlighting at '+width, () => {
   const fields = [...document.querySelectorAll('#text input[data-bts-ui=text]')];
   const notes = document.querySelector('#text textarea[data-bts-ui=text]');
   return notes.offsetHeight>34 && getComputedStyle(notes).backgroundColor==='rgb(255, 235, 59)' && fields.length===7 && fields.every(input=>input.offsetHeight===34 && getComputedStyle(input).backgroundColor==='rgb(255, 235, 59)') &&
    fields[1].type==='password' && fields[2].disabled;
  });
  await verify('Catalog dropdown controls match the standard button height at ' + width, () => {
   const reference = document.querySelector('.page-ui-catalog button[data-variant=default]:not(.bts-ui-icon-button)');
   const height = reference.getBoundingClientRect().height;
   const controls = [...document.querySelectorAll('#dropdown [role=combobox]')];
   return height === 34 && controls.length === 5 && controls.every(node => node.getBoundingClientRect().height === height);
  });
 }
 await metrics(1440,1000);
 await verify('Grouped catalog choices preserve headings, skip disabled groups and omit hidden groups', () => {
  const button = document.querySelector('#dropdown button[aria-label^="Einstellungsbereich"]');
  const select = button.closest('[data-bts-ui=dropdown]').querySelector('select');
  const list = document.getElementById(button.getAttribute('aria-controls'));
  const [first, second] = select.querySelectorAll('optgroup');
  button.scrollIntoView({block:'center'});button.click();
  const actual = [...list.querySelectorAll('[role=group]')].map(group => document.getElementById(group.getAttribute('aria-labelledby')).textContent);
  if (actual.join('|') !== 'Turnier|Spielbetrieb') return false;
  list.querySelector('[role=group]').firstChild.click();
  if (list.hidden) return false;
  button.click();first.disabled = true;button.click();
  button.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}));
  if (document.getElementById(button.getAttribute('aria-activedescendant')).dataset.value !== 'flow') return false;
  button.click();first.disabled = false;second.hidden = true;button.click();
  const visible = list.querySelectorAll('[role=group]').length === 1 && list.querySelectorAll('[role=option]').length === 2;
  button.click();second.hidden = false;
  return visible;
 });
 await verify('Both catalog dropdowns share highlighting and the search accepts accent-free names', () => {
  const [status, search] = document.querySelectorAll('#dropdown [role=combobox]');
  for (const control of [status, search]) {
   control.scrollIntoView({block:'center'});
   control.click();
   const list = document.getElementById(control.getAttribute('aria-controls'));
   const yellow = 'rgb(255, 235, 59)';
   if (list.hidden || getComputedStyle(list).backgroundColor !== yellow || getComputedStyle(control).backgroundColor !== yellow) return false;
  }
  search.value = 'muller';search.dispatchEvent(new Event('input'));
  const list = document.getElementById(search.getAttribute('aria-controls'));
  const match = [...list.querySelectorAll('[role=option]:not([hidden])')].find(row => row.textContent.includes('Jörg'));
  match.click();
  return search.value === 'Jörg Müller' && list.hidden && __uiWrites.length === 0;
 });
 await verify('Tablet catalog keeps free text and enables matches after two letters alongside the queue and release action', () => {
  const input = document.querySelector('#dropdown .bts-ui-suggestion-field input');
  input.scrollIntoView({block:'center'});
  input.focus();
  const list = document.getElementById(input.getAttribute('aria-controls'));
  const search = text => {input.value = text;input.dispatchEvent(new Event('input'));};
  search('K');
  const yellow = 'rgb(255, 235, 59)';
  if (list.hidden || list.children.length !== 2 || getComputedStyle(list).backgroundColor !== yellow || getComputedStyle(input).backgroundColor !== yellow) return false;
  search('Ki');
  if (list.children.length !== 3 || !list.textContent.includes('Kim Berger')) return false;
  search('Eigener Ersatz');
  input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  if (!list.hidden || input.value !== 'Eigener Ersatz') return false;
  input.click();list.lastElementChild.click();
  return list.hidden && input.value === '' && __uiWrites.length === 0;
 });
 await verify('Catalog buttons use the library, keep a visible label or accessible icon name and support local actions', () => {
  const buttons = [...document.querySelectorAll('.page-ui-catalog [data-bts-ui=button]')];
  const close = buttons.find(button => button.getAttribute('aria-label') === 'Schließen');
  close.click();
  return ['default','primary','danger','warning','choice','tab','step'].every(variant => buttons.some(button => button.dataset.variant === variant)) && buttons.some(button => button.disabled) &&
   buttons.every(button => getComputedStyle(button).backgroundColor === 'rgb(255, 235, 59)') &&
   document.querySelector('.ui-catalog-examples + output').textContent === 'Schließen ausgelöst.';
 });
 await capture('ui-library-schalter-gelb');
 await run(() => document.querySelector('[data-switch-example=off] input').focus());
 await key(' ', 'Space', 32, ' ');
 await verify('Keyboard toggles the catalog example and announces its current value without server writes', () =>
  document.querySelector('[data-switch-example=off] input').checked &&
  document.querySelector('[data-switch-example=off] output').textContent === 'Aktueller Wert: an' && __uiWrites.length === 0);
 await run(() => {
  document.querySelector('[data-switch-example=disabled-on] input').click();
  document.querySelector('[data-switch-example=paused-on] label').click();
 });
 await verify('Disabled switches remain locked while paused settings remain editable', () =>
  document.querySelector('[data-switch-example=disabled-on] input').checked &&
  !document.querySelector('[data-switch-example=paused-on] input').checked && !document.querySelector('[data-switch-example=paused-on] input').disabled);
 await run(() => document.querySelector('.ui-catalog-controls input').click());
 await wait(() => getComputedStyle(document.querySelector('[data-switch-example=on] input')).backgroundColor === 'rgb(23, 90, 80)');
 await verify('Disabling highlighting restores the normal switch backgrounds', () =>
  !btsUI.isHighlighted() && getComputedStyle(document.querySelector('[data-switch-example=on] input')).backgroundColor === 'rgb(23, 90, 80)' &&
  getComputedStyle(document.querySelector('[data-switch-example=paused-off] input')).backgroundColor === 'rgb(220, 225, 223)');
 await verify('Selection groups retain their styling and disclosure behaviour with page styles disabled', () => {
  const header = document.querySelector('.page-ui-catalog [data-variant=selection-heading]');
  const toggle = header.querySelector('button[aria-controls]');
  const content = document.getElementById(toggle.getAttribute('aria-controls'));
  const selection = header.querySelector('input').checked;
  const styles = [...document.styleSheets].filter(sheet => sheet.href && !sheet.disabled && !sheet.href.includes('/ui-library/'));
  const appearance = () => [getComputedStyle(header).display, getComputedStyle(header).backgroundColor,
   getComputedStyle(header).gap, getComputedStyle(toggle).width, getComputedStyle(toggle).height].join('|');
  const normal = appearance();
  try {
   styles.forEach(sheet => { sheet.disabled = true; });
   if (!styles.length || appearance() !== normal || !content.hidden || getComputedStyle(content).display !== 'none') return false;
   toggle.click();
   if (toggle.getAttribute('aria-expanded') !== 'true' || getComputedStyle(content).display !== 'grid') return false;
   toggle.click();
   return toggle.getAttribute('aria-expanded') === 'false' && content.hidden && header.querySelector('input').checked === selection;
  } finally {
   styles.forEach(sheet => { sheet.disabled = false; });
  }
 });
 await metrics(390,844);
 await verify('The catalog and examples fit a narrow screen without horizontal scrolling', () =>
  document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('[data-switch-example]')].every(node => node.getBoundingClientRect().right <= innerWidth));
 await capture('ui-library-schalter-mobil');
 await run(() => document.querySelector('.ui-catalog-controls a').click());
 await wait(() => !!document.querySelector('.settings-debug [name=ui_library_highlight]'));
 await verify('Returning to Debug retains the local choice', () =>
  location.pathname.endsWith('/edit/debug') && !document.querySelector('[name=ui_library_highlight]').checked);
 await run(() => {
  localStorage.setItem('bts-admin-ui-highlight','true');
  window.dispatchEvent(new StorageEvent('storage', {key:'bts-admin-ui-highlight',newValue:'true'}));
 });
 await verify('A change from another browser tab updates the visible Debug control', () =>
  btsUI.isHighlighted() && document.querySelector('[name=ui_library_highlight]').checked);
 await run(() => crouting.navigate_to('t/preview/ui-library'));
 await wait(() => !!document.querySelector('.page-ui-catalog'));
 await open(1440,1000,{reload:true,ready:'!!document.querySelector(".page-ui-catalog")'});
 await verify('The catalog can be opened directly and retains the highlight choice after reloading', () =>
  document.querySelector('.ui-catalog-controls input').checked && btsUI.isHighlighted());

 // Only library files are loaded in this frame: no BTS globals or styles.
 await run(async () => {
  const frame=document.createElement('iframe');frame.id='ui-library-isolation';frame.title='Isolated UI library test';
  const loaded=new Promise(resolve=>frame.addEventListener('load',resolve,{once:true}));
  frame.srcdoc='<!DOCTYPE html><html><head><link rel="stylesheet" href="/static/ui-library/ui-library.css"></head><body><form><label>Existing input<input type="checkbox" name="existing" checked></label></form><script src="/static/ui-library/components/switch.js"></script><script src="/static/ui-library/components/native.js"></script><script src="/static/ui-library/components/text.js"></script><script src="/static/ui-library/components/icons.js"></script><script src="/static/ui-library/components/button.js"></script><script src="/static/ui-library/components/number.js"></script><script src="/static/ui-library/components/duration.js"></script><script src="/static/ui-library/components/dropdown.js"></script><script src="/static/ui-library/components/layout.js"></script><script src="/static/ui-library/components/readouts.js"></script><script src="/static/ui-library/components/battery.js"></script><script src="/static/ui-library/components/dialog.js"></script><script src="/static/ui-library/ui-library.js"></script></body></html>';
  document.body.append(frame);await loaded;
 });
 await verify('A required searchable dropdown in a modal exposes its error and accepts pointer and keyboard selection', () => {
  const win = document.getElementById('ui-library-isolation').contentWindow, doc = win.document;
  const {dialog,form,content} = win.btsUI.dialog.frame(doc.body,{title:'Selection'});
  const select = doc.createElement('select');
  select.required = true;
  select.append(new win.Option('Choose',''),new win.Option('One','1'),new win.Option('Two','2'));
  content.append(select);
  const picker = new win.btsUI.Dropdown(select,{searchable:true,label:'Number'});
  try {
   dialog.showModal();
   const trigger = content.querySelector('[role=combobox]');
   if (form.reportValidity() || doc.activeElement !== trigger || trigger.getAttribute('aria-required') !== 'true' || trigger.getAttribute('aria-invalid') !== 'true') throw new Error('Invalid combobox focus or semantics: '+trigger.outerHTML);
   trigger.click();
   const option = [...picker.popup.querySelectorAll('[role=option]')].find(row => row.textContent === 'One');
   const box = option.getBoundingClientRect();
   const target = doc.elementFromPoint(box.x + box.width/2, box.y + box.height/2);
   if (!option.contains(target) || !dialog.contains(picker.popup)) throw new Error('Popup hit '+target?.outerHTML.slice(0,200)+' at '+JSON.stringify(box.toJSON()));
   target.click();
   if (select.value !== '1' || trigger.getAttribute('aria-invalid') !== 'false') throw new Error('Pointer selection failed: '+trigger.outerHTML);
   trigger.click();
   trigger.value = 'Two';
   trigger.dispatchEvent(new win.Event('input',{bubbles:true}));
   trigger.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
   if (select.value !== '2') throw new Error('Keyboard selected '+select.value);
   return true;
  } finally {picker.destroy();dialog.close();dialog.remove();}
 });
 await verify('Dirty tracking preserves repeated names and distinguishes selected files with identical metadata', () => {
  const win = document.getElementById('ui-library-isolation').contentWindow, doc = win.document;
  const form = doc.createElement('form');
  form.innerHTML = '<input name="group" value="a"><input name="group" value="b"><input type="file" name="attachment">';
  doc.body.append(form);
  const state = win.btsUI.dialog.create(form,{onUpdate(){},confirmDiscard:()=>false});
  try {
   if (state.refresh().dirty) return false;
   form.elements.group[0].value = 'edited';
   state.refresh();
   if (state.changedFields().join() !== 'group') return false;
   state.accept();
   for (const contents of ['a','b']) {
    const data = new win.DataTransfer();
    data.items.add(new win.File([contents],'same.txt',{type:'text/plain',lastModified:1}));
    form.elements.attachment.files = data.files;
    if (!state.refresh().dirty || state.changedFields().join() !== 'attachment' || state.canClose()) return false;
    state.accept();
    if (state.refresh().dirty) return false;
   }
   return true;
  } finally {state.destroy();form.remove();}
 });
 await verify('Duration reset restores the configured value and clears stale validation', async () => {
  const win = document.getElementById('ui-library-isolation').contentWindow, doc = win.document;
  const form = doc.createElement('form'), input = doc.createElement('input');
  form.append(input);doc.body.append(form);
  try {
   const field = win.btsUI.duration.attach(input,{value:70});
   input.value='invalid';
   if (field.validate()) return false;
   form.reset();await Promise.resolve();
   return input.value==='1:10' && field.read()===70 && input.checkValidity() && !input.hasAttribute('aria-invalid');
  } finally {form.remove();}
 });
 await verify('Library CSS leaves unrelated host classes alone', () => {
  const win = document.getElementById('ui-library-isolation').contentWindow, doc = win.document;
  const node=doc.createElement('div');doc.body.append(node);
  try {
   return ['settings-row','dialog-actions-main','ls-official-option','duration-input-wrap'].every(name=>{
    node.className=name;return win.getComputedStyle(node).display==='block';
   });
  } finally {node.remove();}
 });
 await verify('Standalone number field uses the library height, highlight and native bounds without duplicate saves', () => {
  const win = document.getElementById('ui-library-isolation').contentWindow, doc = win.document;
  const input = doc.createElement('input');input.type='number';input.min='0';input.max='1';input.step='0.25';input.value='0.75';
  doc.body.append(input);
  const component = win.btsUI.number.attach(input);
  const buttons = component.wrap.querySelectorAll('button');
  let changes=0;input.addEventListener('change',()=>changes++);
  buttons[0].click();buttons[0].click();
  win.btsUI.setHighlight(true,doc);
  const valid = component===win.btsUI.number.attach(input) && buttons.length===2 && input.value==='1' && changes===1 &&
   input.getBoundingClientRect().height===34 && [input,...buttons].every(node=>win.getComputedStyle(node).backgroundColor==='rgb(255, 235, 59)');
  win.btsUI.setHighlight(false,doc);component.wrap.remove();return valid;
 });
 await verify('Duration width follows the bounds and fits milliseconds, a minus sign and existing larger values', () => {
  const win = document.getElementById('ui-library-isolation').contentWindow, doc = win.document;
  function field(options, text) {
   const input = doc.createElement('input');doc.body.append(input);
   const control = win.btsUI.duration.attach(input,{intervalMs:1,...options});
   input.value = text;
   const box = input.getBoundingClientRect(), arrows = input.nextElementSibling.getBoundingClientRect();
   const style = win.getComputedStyle(input), canvas = doc.createElement('canvas').getContext('2d');
   canvas.font = style.font || '13px sans-serif';
   const fits = box.left + parseFloat(style.paddingLeft) + 1 + canvas.measureText(text).width < arrows.left;
   return {input, control, fits, width:box.width};
  }
  const short = field({max:5},'0:04,999'), long = field({unit:'minutes',max:180},'179:59,999');
  const normal = field({},'99:59,99'), signed = field({unit:'milliseconds',signed:true,min:null},'-99:59,99');
  const legacy = field({value:1234567},'20576:07');
  const fields = [short,long,normal,signed,legacy];
  const fits = fields.every(entry=>entry.fits) && short.width < normal.width && normal.width < long.width &&
   normal.width < signed.width && short.width < 110;
  const valid = [short,long,normal,signed].every(entry=>entry.control.validate()) && !legacy.control.validate();
  signed.input.value='-99:59,991';normal.input.value='99:59,991';
  const bounded = !signed.control.validate() && !normal.control.validate();
  long.input.value='180:00';const explicit = long.control.validate();
  for (const entry of fields) entry.input.parentElement.remove();
  return fits && valid && bounded && explicit;
 });
 await verify('Duration intervals determine width, allowed values and arrow increments at equal bounds', () => {
  const win = document.getElementById('ui-library-isolation').contentWindow, doc = win.document;
  const fields = [1000,500,1].map(intervalMs=>{
   const input=doc.createElement('input');doc.body.append(input);
   const control=win.btsUI.duration.attach(input,{intervalMs,max:60,signed:true,min:-60,value:12});
   return {input,control,width:input.getBoundingClientRect().width};
  });
  const [whole,half,milli]=fields;
  const valid=(field,text)=>{field.input.value=text;return field.control.validate();};
  const ranges=whole.width<half.width && half.width<milli.width &&
   !valid(whole,'0:12,5') && !valid(half,'0:12,3') && valid(half,'-0:12,5') && valid(milli,'0:12,125');
  half.input.focus();half.input.setSelectionRange(3,5);
  half.input.nextElementSibling.firstChild.click();
  const mouse=half.control.read()===-12;
  half.input.dispatchEvent(new win.KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}));
  const keyboard=half.control.read()===-11.5;
  for(const field of fields) field.input.parentElement.remove();
  return ranges && mouse && keyboard;
 });
 await verify('Standalone duration preserves descriptions, edits fractions and shares the highlighted 34px field', () => {
  const win = document.getElementById('ui-library-isolation').contentWindow, doc = win.document;
  const input = doc.createElement('input'), hint = doc.createElement('span');
  hint.id = 'duration-help';input.setAttribute('aria-describedby',hint.id);doc.body.append(hint,input);
  const api = win.btsUI.duration, control = api.attach(input,{unit:'milliseconds',intervalMs:1,value:125,min:0,max:1000,nullable:true});
  const wrap = input.parentElement, buttons = wrap.querySelectorAll('button'), suffix = wrap.querySelector('.duration-input-unit');
  input.focus();input.setSelectionRange(5,8);buttons[0].click();
  win.btsUI.setHighlight(true,doc);
  const valid = control===api.attach(input) && buttons.length===2 && control.read()===126 && input.getBoundingClientRect().height===34 &&
   input.getAttribute('aria-describedby')===hint.id+' '+suffix.id && doc.getElementById(suffix.id)===suffix &&
   [input,...buttons].every(node=>win.getComputedStyle(node).backgroundColor==='rgb(255, 235, 59)');
  input.value='0:02';const outsideBounds=!control.validate() && input.getAttribute('aria-invalid')==='true';
  control.write(null);const empty=control.read()===null && control.validate();
  win.btsUI.setHighlight(false,doc);wrap.remove();hint.remove();return valid && outsideBounds && empty;
 });
 await verify('Standalone dropdown preserves selection, reset, implicit label and cleanup', async () => {
  const win = document.getElementById('ui-library-isolation').contentWindow;
  const doc = win.document, form = doc.querySelector('form');
  const label = doc.createElement('label'), select = doc.createElement('select');
  label.append('Status', select);form.append(label);
  select.add(new win.Option('Geplant', 'scheduled', true, true));
  select.add(new win.Option('Auf dem Feld', 'playing'));
  const dropdown = new win.btsUI.Dropdown(select, {label:'Status'});
  const trigger = label.querySelector('[role=combobox]');
  const list = doc.getElementById(trigger.getAttribute('aria-controls'));
  let changes = 0;
  select.addEventListener('change', () => changes++);
  list.querySelector('[data-value=playing]').click();
  if (changes !== 1 || select.value !== 'playing') return false;
  form.reset();await Promise.resolve();
  if (select.value !== 'scheduled' || trigger.textContent !== 'Geplant') return false;
  dropdown.destroy();
  return !list.isConnected && !trigger.isConnected && !select.hidden && label.control === select;
 });
 await verify('Standalone buttons render the shared SVG icons used in the catalog', () => {
  const win = document.getElementById('ui-library-isolation').contentWindow;
  const doc = win.document;
  const entries = [...document.querySelectorAll('.ui-catalog-icons li')];
  const names = entries.map(node => node.querySelector('code').textContent);
  if (!names.length || names.join() !== win.btsUI.icons.names.join() || new Set(names).size !== names.length) return false;
  const shapes = new Set();
  for (const [index, name] of names.entries()) {
   const button = win.btsUI.button.create({document:doc, label:name, icon:name});
   const svg = button.querySelector('svg');
   if (!svg || svg.namespaceURI !== 'http://www.w3.org/2000/svg' || !svg.childElementCount) return false;
   const catalog = name === 'edit' ? document.querySelector('.ui-catalog-examples .bts-ui-button-compact') :
    name === 'close' ? document.querySelector('.ui-catalog-examples [aria-label="Schließen"]') : null;
   if (['edit','close'].includes(name) && !svg.isEqualNode(catalog?.querySelector('svg') || null)) return false;
   if (!svg.isEqualNode(entries[index].querySelector('svg')) || shapes.has(svg.innerHTML)) return false;
   shapes.add(svg.innerHTML);
  }
  return !win.cleitstand;
 });
 await verify('Enhancing a native input in another document preserves identity, labels, values, events and form reset', () => {
  const win=document.getElementById('ui-library-isolation').contentWindow, doc=win.document, form=doc.querySelector('form'), input=doc.querySelector('input');
  let changes=0;input.addEventListener('change',()=>changes++);
  const same=win.btsUI.switch.enhance(input)===input;win.btsUI.switch.enhance(input);input.click();form.reset();
  const created=win.btsUI.switch.create({document:doc,name:'created',checked:true,label:'Created switch'});form.append(created);created.click();form.reset();
  return !win.cleitstand && !win.btsSettingsWorkspace && same && input.labels.length===1 && changes===1 && input.checked && created.checked &&
   new win.FormData(form).get('existing')==='on' && new win.FormData(form).get('created')==='on' &&
   doc.styleSheets.length===1 && win.getComputedStyle(input).width==='34px' && win.getComputedStyle(input).height==='20px';
 });
 await verify('Highlighting covers newly created and disabled components and leaves ordinary inputs alone', () => {
  const win=document.getElementById('ui-library-isolation').contentWindow, doc=win.document;
  win.btsUI.setHighlight(true);
  const legacy=doc.createElement('input');legacy.type='checkbox';doc.body.append(legacy);
  const added=win.btsUI.switch.create({document:doc,disabled:true,checked:true,label:'Added later'});doc.body.append(added);
  return win.getComputedStyle(added).backgroundColor==='rgb(255, 235, 59)' && win.getComputedStyle(added).opacity==='1' &&
   !legacy.dataset.btsUi && win.getComputedStyle(legacy).backgroundColor!=='rgb(255, 235, 59)';
 });
 await c.call('Emulation.setEmulatedMedia',{media:'print'});
 await verify('Yellow debugging backgrounds are excluded from printing', () =>
  getComputedStyle(document.querySelector('[data-switch-example=on] input')).backgroundColor!=='rgb(255, 235, 59)');
 await c.call('Emulation.setEmulatedMedia',{media:'',features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await verify('The reusable switch respects reduced motion without application styles', () => {
  const win=document.getElementById('ui-library-isolation').contentWindow;
  return win.getComputedStyle(win.document.querySelector('input')).transitionDuration==='0s';
 });
 await c.call('Emulation.setEmulatedMedia',{features:[{name:'forced-colors',value:'active'}]});
 await verify('High contrast mode uses the native checkbox presentation', () => {
  const win=document.getElementById('ui-library-isolation').contentWindow, input=win.document.querySelector('input');
  return win.getComputedStyle(input).appearance==='auto' && win.getComputedStyle(input,'::before').display==='none';
 });
 await c.call('Emulation.setEmulatedMedia',{features:[]});
 await run(() => document.getElementById('ui-library-isolation').remove());

 // A blocked Storage API must not prevent toggling for the current page.
 await run(() => {
  Object.defineProperty(window,'localStorage',{configurable:true,get(){throw new DOMException('Storage blocked','SecurityError');}});
  window.__uiBlockedBefore=btsUI.isHighlighted();document.querySelector('.ui-catalog-controls input').click();
 });
 await verify('Blocked browser storage still allows the current page to change highlighting', () =>
  btsUI.isHighlighted()!==__uiBlockedBefore && document.querySelector('[name=ui_library_highlight]').checked===btsUI.isHighlighted());
};
