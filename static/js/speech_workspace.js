/* global btsUI, btsSettingsWorkspace, btsSpeechInfrastructure */
/* exported btsSpeechWorkspace */
'use strict';

// eslint-disable-next-line no-unused-vars -- Used by the classic tournament script.
var btsSpeechWorkspace = (() => {
 const sections = [['preparation','Vorbereitung'], ['diagram','Zustandsdiagramm'], ['games','Spiele'], ['playback','Aufnahmen & Wiedergabe'], ['pronunciation','Aussprache']];
 function create({owner, tournamentKey, service, request, section, onSelect, onDispose}) {
  const doc = owner.ownerDocument, lifetime = new AbortController(), {signal} = lifetime, cleanup = [];
  const el = (parent, tag, className, text) => {
   const node = doc.createElement(tag);node.className = className || '';
   if (text != null) node.textContent = text;parent.append(node);return node;
  };
  const page = el(owner,'section','leitstand page-speech settings-speech');
  page.setAttribute('aria-labelledby','leitstand-page-title');
  const overview = btsUI.card(page,{title:'Sprachausgabe',className:'speech-system-settings',compact:true});
  const row = btsUI.toolbar(overview.body,'','split');
  const info = btsUI.toolbar(row);
  const summary = el(info,'span','speech-system-mode');
  function link(parent, path, text) {
   const node = btsUI.link(parent,{label:text,href:'/admin/t/' + encodeURIComponent(tournamentKey) + path});
   node.addEventListener('click',event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();window.crouting.navigate_to('t/' + encodeURIComponent(tournamentKey) + path);
   },{signal});return node;
  }
  const serverStatus=el(info,'span','speech-system-infrastructure', 'Sprachserver: Status wird geladen …');
  serverStatus.setAttribute('role','status');
  link(row,'/edit/speech','Spracheinstellungen öffnen');
  const monitoring=btsSpeechInfrastructure.monitor(overview.node,{request,onStatus:value=>{if(!disposed){const text=btsSpeechInfrastructure.statusText(value);if(serverStatus.textContent!==text)serverStatus.textContent=text;}}});
  cleanup.push(()=>monitoring.dispose());
  const tabs = btsUI.tabs(el(page,'div','speech-system-tabs'), {variant:'workspace'});
  tabs.setAttribute('aria-label','Sprachsystem');
  const panels = new Map(), buttons = new Map();
  for (const [id,label] of sections) {
   const button = btsUI.button.append(tabs,{label,variant:'tab'});button.id = 'speech-tab-' + id;button.setAttribute('role','tab');
   const panelId = ['diagram','games'].includes(id) ? 'preparation' : id;
   let panel = panels.get(panelId);
   if (!panel) {
    panel = el(page,'section','speech-system-panel');
    panel.id = 'speech-panel-' + panelId;
    panel.setAttribute('role','tabpanel');
    panels.set(panelId,panel);
   }
   button.setAttribute('aria-controls',panel.id);button.addEventListener('click',() => onSelect(id),{signal});
   buttons.set(id,button);
  }
  const preparation = panels.get('preparation');
  const frameStatus = btsUI.empty(preparation,'','Vorbereitungsplan wird geladen …');frameStatus.setAttribute('role','status');
  const frameRetry = btsUI.button.append(preparation,{label:'Erneut laden'});frameRetry.hidden = true;
  const frame = el(preparation,'iframe','speech-system-plan');frame.title = 'Sprachvorbereitung: Übersicht, Zustandsdiagramm und Spiele';
  let disposed = false, selected, loaded = false, frameResize, frameTimer;
  function syncPlan() {
   if (preparation.hidden) return;
   frame.contentDocument?.dispatchEvent(new CustomEvent('bts-plan-select', {
    detail:selected === 'preparation' ? 'overview' : selected,
   }));
  }
  frame.addEventListener('bts-plan-navigate', event => {
   const id = event.detail === 'overview' ? 'preparation' : event.detail;
   if (!preparation.hidden && buttons.has(id) && selected !== id) onSelect(id);
  },{signal});
  function loadPlan() {
   loaded = true;frameStatus.hidden = false;frameRetry.hidden = true;
   frame.src = '/admin/t/' + encodeURIComponent(tournamentKey) + '/speech-planning/plan/?embedded=1';
   clearTimeout(frameTimer);frameTimer = setTimeout(() => {
    frameStatus.textContent = 'Der Vorbereitungsplan konnte noch nicht geladen werden.';frameRetry.hidden = false;
   },15000);
  }
  frameRetry.addEventListener('click',loadPlan,{signal});
  frame.addEventListener('load',() => {
   if (disposed || !loaded) return;
   clearTimeout(frameTimer);frameResize?.disconnect();
   const content = frame.contentDocument?.querySelector('main.app');
   if (!content) {frameStatus.textContent = 'Der Vorbereitungsplan konnte nicht geladen werden.';frameRetry.hidden = false;return;}
   frameStatus.hidden = true;frameRetry.hidden = true;
   syncPlan();
   const resize = () => {
    if (disposed || preparation.hidden) return;
    const height = Math.ceil(content.getBoundingClientRect().height + 4);
    if (height > 0 && frame.style.height !== height + 'px') frame.style.height = height + 'px';
   };
   frameResize = new ResizeObserver(resize);frameResize.observe(content);resize();
  },{signal});
  const playback = btsSettingsWorkspace.card(panels.get('playback'),{title:'Aufnahmen und Wiedergabe',description:'Gespeicherte Aufnahmen, Vorbereitungsstatus und Audio auf diesem Gerät'});
  const recordings = btsSettingsWorkspace.card(panels.get('playback'),{title:'Texte und Reihenfolge'});
  const pronunciation = btsSettingsWorkspace.card(panels.get('pronunciation'),{title:'Aussprache und Textersetzungen',description:'Originaltexte vor der Sprachausgabe durch die gewünschte Aussprache ersetzen'});
  const status = el(panels.get('pronunciation'),'div','live_settings_status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  function refreshSettings() {
   const value = service.settings();
   const text = ({browser:'Browser-TTS',auto:'Server-Audio mit Browser-Fallback',server:'Nur Server-Audio'})[value.mode] + ' · ' + (value.voice === 'hallensprecher' ? 'Hallensprecher' : 'Hallensprecherin');
   if (summary.textContent !== text) summary.textContent = text;
  }
  function show(value) {
   selected = sections.some(([id]) => id === value) ? value : 'preparation';
   const activeButton = buttons.get(selected);
   for (const panel of panels.values()) {
    panel.hidden = panel.id !== activeButton.getAttribute('aria-controls');
    if (!panel.hidden) panel.setAttribute('aria-labelledby',activeButton.id);
   }
   for (const [id,button] of buttons) {
    button.setAttribute('aria-selected',String(id === selected));
    button.tabIndex = id === selected ? 0 : -1;
   }
   page.dataset.speechSection = selected;
   if (!preparation.hidden && !loaded) loadPlan();
   else syncPlan();
   refreshSettings();
  }
  function dispose() {
   if (disposed) return;disposed = true;lifetime.abort();observer.disconnect();frameResize?.disconnect();clearTimeout(frameTimer);
   for (const callback of cleanup) callback();page.remove();onDispose();
  }
  const observer = new MutationObserver(() => {if (!page.isConnected) dispose();});observer.observe(owner,{childList:true});
  if (owner.parentNode) observer.observe(owner.parentNode,{childList:true});
  show(section);doc.getElementById('leitstand-page-title')?.focus({preventScroll:true});
  return {page,tournamentKey,playback,recordings,pronunciation,status,show,refreshSettings,link,dispose,onDispose:callback => cleanup.push(callback)};
 }
 return {create};
})();
