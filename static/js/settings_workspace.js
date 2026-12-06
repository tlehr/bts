/* global cleitstand, btsUI */
'use strict';

// Keep the existing settings controls mounted while switching their surrounding pages.
// eslint-disable-next-line no-unused-vars -- Used by the classic tournament script.
var btsSettingsWorkspace = (() => {
 const dropdowns = new WeakMap();
 function refreshDropdown(select) {dropdowns.get(select)?.refresh();}
 function card(parent, {title, description, badge, badgeTone}) {
  return btsUI.card(parent,{title,description,badgeText:badge,badgeTone,className:'settings-card',
   headingClass:'settings-card-heading',bodyClass:'settings-card-body',badgeClass:'settings-card-badge'}).body;
 }
 const field = btsUI.field;
 function textField(parent, options) {
  return btsUI.text.enhance(field(parent, options));
 }
 const groups = [
  ['Turnier', [
   ['general', 'Allgemein', 'settings'],
   ['btp', 'BTP-Verbindung', 'refresh'],
   ['locations', 'Spielorte & Felder', 'court'],
   ['scoring', 'Punktsysteme', 'sheet'],
  ]],
  ['Spielbetrieb', [
   ['flow', 'Ablauf', 'play'],
   ['calls', 'Aufrufe', 'speaker'],
   ['officials', 'Tabletbedienung & Offizielle', 'umpire'],
   ['speech', 'Sprache & Durchsagen', 'mic'],
  ]],
  ['Darstellung & Ausgabe', [
   ['devices', 'Oberflächen & Profile', 'monitor'],
   ['advertisements', 'Werbung', 'flag'],
   ['ticker', 'Ticker', 'server'],
  ]],
  ['System', [
   ['maintenance', 'Wartung', 'folder'],
   ['debug', 'Debug-Einstellungen', 'code'],
  ]],
 ];
 const sections = groups.flatMap(([, entries]) => entries);
 const resolve = id => id === 'tabletoperators' ? 'officials' : ['preparation', 'court-call'].includes(id) ? 'calls' : id === 'upcoming' || sections.some(section => section[0] === id) ? id : 'general';
 function create({owner, content, tournamentKey, section, status, back, onSelect, onDispose}) {
  const doc = owner.ownerDocument, lifetime = new AbortController(), {signal} = lifetime;
  function el(parent, tag, className, text) {
   const node = doc.createElement(tag);node.className = className || '';
   if (text != null) node.textContent = text;parent.append(node);return node;
  }
  const page = el(owner, 'section', 'leitstand page-settings');page.setAttribute('aria-labelledby', 'leitstand-page-title');
  const saveStatus = el(page, 'div', 'settings-save-status');
  status.setAttribute('role', 'status');status.setAttribute('aria-live', 'polite');saveStatus.append(status);
  const workspace = el(page, 'div', 'settings-workspace');
  const sidebar = btsUI.navigation(workspace,{label:'Einstellungsbereiche',className:'settings-navigation',variant:'sidebar'});
  const mobile = el(workspace, 'div', 'settings-mobile-navigation');
  const mobileLabel = el(mobile, 'label', '', 'Einstellungsbereich');
  const select = el(mobile, 'select');select.name = 'settings_section';select.id = 'settings-section-select';mobileLabel.htmlFor = select.id;
  content.classList.add('settings-content');workspace.append(content);
  const panels = new Map([...content.children].filter(node => node.dataset.settingsSection).map(node => [node.dataset.settingsSection, node]));
  const selections = new Map();
  for (const select of content.querySelectorAll('.settings-row-control > select:not([multiple])')) {
   const picker = new btsUI.Dropdown(select, {libraryButton:true, showSymbol:false});
   selections.set(select,picker);dropdowns.set(select,picker);
  }
  const optionsObserver = new MutationObserver(records => {
   const changed = new Set(records.map(record => (record.target.nodeType === 3 ? record.target.parentElement : record.target)?.closest('select')));
   for (const select of changed) refreshDropdown(select);
  });
  for (const select of selections.keys()) optionsObserver.observe(select,{subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['disabled','selected','value','label','aria-describedby']});
  const legacy = panels.get('upcoming');
  if (legacy) {legacy.classList.add('settings-panel');legacy.setAttribute('role', 'region');legacy.setAttribute('aria-label', 'Bisherige Web-Spielübersichten');}
  const links = new Map();
  for (const [group, entries] of groups) {
   const available = entries.filter(([id]) => panels.has(id));if (!available.length) continue;
   el(sidebar, 'div', 'settings-navigation-group bts-ui-nav-group', group);
   const options = el(select, 'optgroup');options.label = group;
   for (const [id, label, symbol] of available) {
    const panel = panels.get(id);
    const link = el(sidebar, 'a', 'settings-area-link');link.href = '/admin/t/' + encodeURIComponent(tournamentKey) + '/edit' + (id === 'general' ? '' : '/' + id);
    link.innerHTML = cleitstand.icon(symbol);el(link, 'span', '', label);links.set(id, link);
    panel.classList.add('settings-panel');panel.id = 'settings-panel-' + id;panel.setAttribute('role', 'region');panel.setAttribute('aria-label', label);
    link.setAttribute('aria-controls', panel.id);
    const option = el(options, 'option', '', label);option.value = id;
    link.addEventListener('click', event => {
     if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
     event.preventDefault();onSelect(id);
    }, {signal});
   }
  }
  const navigationPicker = new btsUI.Dropdown(select, {libraryButton:true, showSymbol:false});
  selections.set(select,navigationPicker);
  content.addEventListener('click', event => {
   const link = event.target.closest('a[data-settings-target]');
   if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
   event.preventDefault();onSelect(link.dataset.settingsTarget);
  }, {signal});
  const footer = el(page, 'footer', 'settings-footer');
  footer.append(back);
  let selected, disposed = false, frame = null;
  function show(id, focus = false) {
   if (disposed) return;const next = resolve(id), changed = selected !== next;
   const previous = panels.get(selected);
   if (changed) for (const picker of selections.values()) picker.close();
   if (previous?.contains(doc.activeElement)) doc.activeElement.blur();
   selected = next;select.value = next === 'upcoming' ? 'devices' : next;navigationPicker.refresh();
   for (const [key, panel] of panels) panel.hidden = key !== next;
   for (const [key, link] of links) {
    if (key === (next === 'upcoming' ? 'devices' : next)) link.setAttribute('aria-current', 'page');else link.removeAttribute('aria-current');
   }
   page.dataset.settingsSection = next;
   if (changed) {
    window.scrollTo({top: 0, behavior: 'instant'});
    if (focus) {const heading = panels.get(next).querySelector('h2');if (heading) {heading.tabIndex = -1;heading.focus({preventScroll: true});}}
   }
  }
  select.addEventListener('change', () => onSelect(select.value), {signal});
  const top = doc.querySelector('.toprow');
  function sizeBars() {
   if (disposed) return;
   const sizes = [['--settings-header-height', top.offsetHeight + 'px'], ['--settings-footer-height', footer.offsetHeight + 'px'], ['--settings-status-height', saveStatus.offsetHeight + 'px']];
   for (const [name, value] of sizes) if (page.style.getPropertyValue(name) !== value) page.style.setProperty(name, value);
  }
  const resize = new ResizeObserver(() => {
   if (!disposed && frame === null) frame = requestAnimationFrame(() => {frame = null;sizeBars();});
  });resize.observe(top);resize.observe(footer);resize.observe(saveStatus);
  function dispose() {
   if (disposed) return;disposed = true;lifetime.abort();resize.disconnect();observer.disconnect();
   optionsObserver.disconnect();
   for (const [select,picker] of selections) {dropdowns.delete(select);picker.destroy();}
   if (frame !== null) cancelAnimationFrame(frame);page.remove();onDispose();
  }
  const observer = new MutationObserver(() => {if (!page.isConnected) dispose();});observer.observe(owner, {childList: true});
  if (owner.parentNode) observer.observe(owner.parentNode, {childList: true});
  show(section);sizeBars();doc.getElementById('leitstand-page-title')?.focus({preventScroll: true});
  return {page, tournamentKey, show, selected: () => selected, dispose};
 }
 return {create, resolve, card, field, textField, refreshDropdown};
})();
