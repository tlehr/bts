/* eslint-env browser */
/* global btsUIText, btsUINative, btsUIButton, uiu */
/* exported btsAdminHighlight */
'use strict';

(() => {
 function start() {
  btsUIText.observe(document.body,{native:btsUINative});
 }
 if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',start,{once:true});
 else start();
})();

// Shared by the tournament workspace and its standalone admin documents.
// eslint-disable-next-line no-unused-vars -- Public classic-script API.
var btsAdminHighlight = (() => {
 const key = 'bts-admin-ui-highlight';
 function apply(enabled) {
  document.documentElement.toggleAttribute('data-bts-ui-highlight',enabled);
  document.dispatchEvent(new Event('bts-ui-highlight-change'));
 }
 function restore() {
  try {apply(localStorage.getItem(key) === 'true');} catch (_) { /* Storage is optional. */ }
 }
 restore();
 window.addEventListener('storage',event => {if (event.key === key || event.key === null) restore();});
 return {set(enabled) {
  apply(enabled);
  try {localStorage.setItem(key,String(enabled));} catch (_) { /* Keep the current document setting. */ }
 }};
})();

// Existing tournament forms use uiu.el to install attributes and event handlers.
// eslint-disable-next-line no-unused-vars -- Used by the classic admin scripts.
function btsAdminButton(parent,attributes,label) {
 const node = uiu.el(parent,'button',attributes,label);
 return btsUIButton.enhance(node,node.dataset.variant || (node.getAttribute('role') === 'tab' ? 'tab' : undefined));
}
