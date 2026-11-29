'use strict';
const assert = require('assert');
const create = require('../static/js/pdf_print');
function fixture(numPages = 2) {
 const roots = [], renders = [], prints = [], events = new Map(), timers = new Map();
 let timerId = 0;
 const emit = type => events.get(type)?.();
 let destroyed = 0;
 function node(tag) {
  const handlers = {}, classes = new Set();
  return {tag, style:{}, children:[], disabled:false, textContent:'',
   classList:{add:name => classes.add(name), remove:name => classes.delete(name), contains:name => classes.has(name)},
   setAttribute() {}, focus() {}, addEventListener(type, fn) {handlers[type] = fn;},
   click() {if (!this.disabled) handlers.click?.();},
   appendChild(child) {this.children.push(child);}, getContext:() => ({}),
   remove() {const i = roots.indexOf(this);if (i >= 0) roots.splice(i, 1);},
  };
 }
 const doc = {title:'BTS', createElement:node, body:{appendChild:root => roots.push(root)}};
 const pdf = {numPages, getPage:async number => ({getViewport:({scale}) => ({width:600 * scale, height:800 * scale}), render:() => {
  let done, fail;const promise = new Promise((resolve, reject) => {done = resolve;fail = reject;});
  renders.push({number, done, fail});return {promise};
 }})};
 const task = {promise:Promise.resolve(pdf), destroy() {destroyed++;return Promise.resolve();}};
 const env = {loadPdfRenderer:async () => ({GlobalWorkerOptions:{}, getDocument:options => {assert(options.data instanceof Uint8Array);return task;}}),
  document:doc, focus() {}, print() {emit('beforeprint');prints.push({title:doc.title, pages:roots[0].children.at(-1).children});emit('afterprint');},
  addEventListener:(type, callback) => events.set(type, callback), removeEventListener:(type, callback) => {if (events.get(type) === callback) events.delete(type);},
  setTimeout:(callback, delay) => {timers.set(++timerId, {callback, delay});return timerId;}, clearTimeout:id => timers.delete(id),
  requestAnimationFrame:callback => callback()};
 const toolbar = () => roots[0].children[1];
 return {env, api:create(env), roots, renders, prints, doc, task, timers, status:() => toolbar().children[0], retry:() => toolbar().children[1], close:() => toolbar().children[2], destroyed:() => destroyed};
}
const tick = () => new Promise(resolve => setImmediate(resolve));
describe('Accounting PDF printing', function() {
 it('prepares the receipt without a visible view and prints only after every page is rendered', async function() {
  const h = fixture(), bytes = new Uint8Array([37,80,68,70]);
  const pending = h.api.print(bytes, {title:'Quittung TEST'});
  assert.strictEqual(h.roots.length, 1);assert(h.retry().disabled);
  await tick();assert.strictEqual(h.renders.length, 1);assert.deepStrictEqual(h.prints, []);
  h.renders[0].done();await tick();assert.strictEqual(h.renders.length, 2);assert.deepStrictEqual(h.prints, []);
  h.renders[1].done();await pending;
  assert.strictEqual(h.prints.length, 1);assert.strictEqual(h.prints[0].pages.length, 2);assert.strictEqual(h.prints[0].title, 'Quittung TEST');
  assert(h.prints[0].pages.every(section => section.children[0].width > 0));assert.strictEqual(bytes.length, 4);
  assert.strictEqual(h.doc.title, 'BTS');assert.strictEqual(h.destroyed(), 1);
  assert.strictEqual(h.roots.length, 0); // afterprint restores the accounting page.
 });
 it('keeps a render failure visible without printing a partial receipt', async function() {
  const h = fixture(), pending = h.api.print(new Uint8Array([1]));await tick();h.renders[0].fail(Error('render failed'));
  await assert.rejects(pending, /render failed/);assert.deepStrictEqual(h.prints, []);
  assert(h.roots[0].classList.contains('accounting-pdf-print-notice'));
  assert.match(h.status().textContent, /render failed/);assert(h.retry().disabled);assert.strictEqual(h.destroyed(), 1);
  h.close().click();assert.strictEqual(h.roots.length, 0);
 });
 it('keeps a print failure visible and allows a direct retry without preparing or booking again', async function() {
  const h = fixture(1), nativePrint = h.env.print;
  h.env.print = () => {throw Error('print failed');};
  const pending = h.api.print(new Uint8Array([1]));await tick();h.renders[0].done();
  await assert.rejects(pending, /print failed/);assert.strictEqual(h.doc.title, 'BTS');
  assert.match(h.status().textContent, /print failed/);assert(!h.retry().disabled);
  h.env.print = nativePrint;h.retry().click();assert.strictEqual(h.prints.length, 1);assert.strictEqual(h.renders.length, 1);
 });
 it('rejects an empty PDF visibly instead of opening an empty print dialog', async function() {
  const h = fixture(0);await assert.rejects(h.api.print(new Uint8Array([1])), /keine Seiten/);
  assert.deepStrictEqual(h.prints, []);assert.match(h.status().textContent, /keine Seiten/);assert.strictEqual(h.destroyed(), 1);
 });
 it('reports PDF generation failure in the visible print view', async function() {
  const h = fixture();await assert.rejects(h.api.print(Promise.reject(Error('generation failed'))), /generation failed/);
  assert.match(h.status().textContent, /generation failed/);assert.deepStrictEqual(h.prints, []);
 });
 it('does not print a receipt whose pending operation was cancelled', async function() {
  const h = fixture(), pending = h.api.print(new Uint8Array([1]));await tick();h.close().click();h.renders[0].done();await pending;
  assert.deepStrictEqual(h.prints, []);assert.strictEqual(h.roots.length, 0);assert.strictEqual(h.destroyed(), 1);
 });
 it('shows a retry notice only when Chrome suppresses the automatic print, without rendering again', async function() {
  const h = fixture(1), nativePrint = h.env.print;
  h.env.print = () => {};
  const pending = h.api.print(new Uint8Array([1]));await tick();h.renders[0].done();await pending;
  assert(!h.roots[0].classList.contains('accounting-pdf-print-notice'));
  [...h.timers.values()].find(timer => timer.delay === 1000).callback();
  assert(h.roots[0].classList.contains('accounting-pdf-print-notice'));assert.match(h.status().textContent, /nicht geöffnet/);
  h.env.print = nativePrint;h.retry().click();
  assert.strictEqual(h.prints.length, 1);assert.strictEqual(h.renders.length, 1);assert.strictEqual(h.destroyed(), 1);assert.strictEqual(h.roots.length, 0);
 });

});
