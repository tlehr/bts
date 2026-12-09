/* global btsUI, cbts_utils */
'use strict';

// eslint-disable-next-line no-unused-vars -- Used by the advertisement settings.
var btsAdvertisementPicker = (() => {
 function open({owner, tournament, load, select}) {
  const doc = owner.ownerDocument;if (doc.querySelector('.settings-advertisement-dialog')) return;
  const key = tournament().key, opener = doc.activeElement;
  function el(parent, tag, className, text) {
   const node = doc.createElement(tag);node.className = className || '';
   if (text != null) node.textContent = text;parent.append(node);return node;
  }
  const {dialog,close,form,content,footer} = btsUI.dialog.frame(owner,{title:'Vorhandene Werbung auswählen',id:'settings-advertisement-dialog-title',
   className:'leitstand-dialog settings-advertisement-dialog',contentClass:'settings-advertisement-dialog-content',size:'large'});
  btsUI.notice(content, {className:'settings-advertisement-dialog-hint', inline:true, role:null, text:'Wähle eine bereits hochgeladene Datei aus. Dateien, die schon in der Werbeliste stehen, sind markiert.'});
  const status = btsUI.notice(content, {className:'settings-advertisement-dialog-status', inline:true, role:null});status.setAttribute('role','status');
  const retry = btsUI.button.create({document:doc,label:'Erneut laden'});retry.hidden = true;content.append(retry);
  const grid = btsUI.mediaGallery(content,{className:'settings-advertisement-gallery',label:'Gespeicherte Werbedateien',variant:'media'});
  const cancel = btsUI.button.create({document:doc,label:'Abbrechen'});
  const save = btsUI.button.create({document:doc,label:'Datei übernehmen',variant:'primary',type:'submit',disabled:true});
  footer.append(cancel, save);
  let disposed = false, busy = false, loading = false, selected = '', items = [], abortLoad;
  const videos = new IntersectionObserver(entries => {
   for (const entry of entries) if (entry.isIntersecting) {entry.target.preload = 'metadata';videos.unobserve(entry.target);}
  }, {root:content, rootMargin:'100px'});
  function stop() {
   for (const video of grid.querySelectorAll('video')) {video.pause();video.removeAttribute('src');video.load();}
   for (const image of grid.querySelectorAll('img')) image.removeAttribute('src');
  }
  function refresh() {
   save.disabled = busy || loading || !selected;
   close.disabled = cancel.disabled = busy;grid.inert = busy;retry.disabled = loading;
   btsUI.button.setLabel(save, busy ? 'Wird übernommen …' : 'Datei übernehmen');form.setAttribute('aria-busy',String(busy || loading));
  }
  function finish(force = false) {
   if (disposed || busy && !force) return;
   disposed = true;abortLoad?.();observer.disconnect();videos.disconnect();stop();cbts_utils.esc_stack_pop();
   if (dialog.open) dialog.close();dialog.remove();if (opener?.isConnected) opener.focus({preventScroll:true});
  }
  const observer = new MutationObserver(() => {if (!owner.isConnected || owner.hidden || !dialog.isConnected) finish(true);});
  function request() {
   if (loading || busy || disposed) return;
   loading = true;selected = '';status.textContent = 'Werbedateien werden geladen …';status.dataset.tone = 'info';retry.hidden = true;
   videos.disconnect();stop();grid.replaceChildren();refresh();
   abortLoad = load(key, (error, response) => {
    if (disposed) return;loading = false;
    if (error) {status.textContent = 'Die Werbedateien konnten nicht geladen werden. Bitte erneut versuchen.';status.dataset.tone = 'error';retry.hidden = false;refresh();return;}
    items = [...(response.assets || [])].sort((a,b) => Number(!!a.advertisement_id)-Number(!!b.advertisement_id));
    status.textContent = items.length ? '' : 'Noch keine gespeicherten Werbedateien vorhanden. Du kannst eine neue Datei hochladen.';
    for (const item of items) {
     const date = new Date(item.uploaded_at), dateText = Number.isFinite(date.getTime()) ? date.toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'}) : '';
     const name = item.name || (dateText ? 'Datei vom ' + dateText : 'Gespeicherte Werbedatei');
     const video = item.type === 'video_file_url';
     const {input,preview} = btsUI.mediaChoice(grid,{className:'settings-advertisement-choice',name:'saved_advertisement',
      value:item.id,title:name,detail:(video ? 'Video' : 'Bild') + (dateText ? ' · ' + dateText : ''),
      status:item.advertisement_id && 'Bereits in der Liste',disabled:!!item.advertisement_id});
     const media = el(preview,video ? 'video' : 'img');
     if (video) {media.controls = true;media.muted = true;media.playsInline = true;media.preload = 'none';media.setAttribute('aria-label','Videovorschau: ' + name);videos.observe(media);}
     else {media.alt = '';media.loading = 'lazy';}
     media.src = item.url;
     const missing = el(preview, 'span', '', 'Vorschau nicht verfügbar');missing.hidden = true;
     media.addEventListener('error', () => {media.hidden = true;missing.hidden = false;});
     input.addEventListener('change', () => {selected = input.value;status.textContent = '';status.dataset.tone = 'info';refresh();});
    }
    refresh();(grid.querySelector('input:not(:disabled)') || cancel).focus({preventScroll:true});
   });
  }
  form.addEventListener('submit', event => {
   event.preventDefault();if (busy || loading || save.disabled || !items.some(item => item.id === selected && !item.advertisement_id)) return;
   busy = true;status.textContent = '';for (const video of grid.querySelectorAll('video')) video.pause();refresh();
   select(key,selected,error => {
    if (disposed) return;busy = false;
    if (error) {status.textContent = error.message || 'Die Werbedatei konnte nicht übernommen werden. Bitte erneut versuchen.';status.dataset.tone = 'error';refresh();return;}
    finish();
   });
  });
  for (const button of [close,cancel]) button.addEventListener('click', () => finish());
  retry.addEventListener('click',request);
  dialog.addEventListener('cancel',event => {event.preventDefault();finish();});
  dialog.addEventListener('close', () => finish(true));
  dialog.addEventListener('keydown',event => {if (event.key === 'Escape') {event.preventDefault();event.stopPropagation();finish();}});
  dialog.addEventListener('click',event => {if (event.target === dialog) finish();});
  observer.observe(doc.body,{childList:true,subtree:true});cbts_utils.esc_stack_push(() => finish());
  observer.observe(owner,{attributes:true,attributeFilter:['hidden']});
  dialog.showModal();cancel.focus({preventScroll:true});request();
 }
 return {open};
})();
