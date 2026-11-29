'use strict';
// Prepare the PDF invisibly in the main document and expose it only to print
// media. A failed or suppressed print gets a small notice with a retry action.
// eslint-disable-next-line no-unused-vars -- Used by ctournament.
var btsPdfPrint = (function createPdfPrint(env) {
 let rendererPromise, activeClose;
 function renderer() {
  if (!rendererPromise) rendererPromise = (env.loadPdfRenderer
   ? env.loadPdfRenderer() : import('/static/vendor/pdfjs/pdf.min.mjs')).then(lib => {
   lib.GlobalWorkerOptions.workerSrc = '/static/vendor/pdfjs/pdf.worker.min.mjs';
   return lib;
  }).catch(error => {rendererPromise = null;throw error;});
  return rendererPromise;
 }
 async function print(data, {title = 'Beleg'} = {}) {
  activeClose?.();
  const doc = env.document, previousFocus = doc.activeElement;
  const root = doc.createElement('section');
  root.className = 'accounting-pdf-print-content';
  const style = doc.createElement('style');
  style.textContent = '.accounting-pdf-print-content{display:none}' +
   '.accounting-pdf-print-content.accounting-pdf-print-notice{display:block;position:fixed;bottom:16px;left:16px;right:16px;z-index:100000;background:white;color:#24353b;font:16px Arial,sans-serif;box-shadow:0 1px 6px #0005}' +
   '.accounting-pdf-print-toolbar{padding:16px;display:flex;gap:16px;align-items:center;flex-wrap:wrap}' +
   '.accounting-pdf-print-toolbar p{margin:0;flex:1}.accounting-pdf-print-toolbar button{font:inherit;padding:8px 16px}' +
   '.accounting-pdf-print-pages{display:none;margin:0;width:max-content}.accounting-pdf-print-page{background:white;margin:0;overflow:hidden}' +
   '.accounting-pdf-print-page canvas{display:block;width:100%;height:100%}' +
   '@media print{html,body{margin:0!important;padding:0!important;height:auto!important;min-height:0!important;background:white!important}' +
   'body>:not(.accounting-pdf-print-content){display:none!important}' +
   '.accounting-pdf-print-content{display:block!important;position:static!important;overflow:visible!important;background:white!important;box-shadow:none!important}' +
   '.accounting-pdf-print-toolbar{display:none!important}.accounting-pdf-print-pages{display:block}' +
   '.accounting-pdf-print-page{break-after:page;page-break-after:always;break-inside:avoid}' +
   '.accounting-pdf-print-page:last-child{break-after:auto;page-break-after:auto}}';
  root.appendChild(style);
  const toolbar = doc.createElement('div');toolbar.className = 'accounting-pdf-print-toolbar';root.appendChild(toolbar);
  const status = doc.createElement('p');status.setAttribute('role', 'status');status.textContent = 'Beleg wird zum Drucken vorbereitet …';toolbar.appendChild(status);
  const retry = doc.createElement('button');retry.type = 'button';retry.className = 'accounting-pdf-print-retry';retry.textContent = 'Drucken';retry.disabled = true;toolbar.appendChild(retry);
  const close = doc.createElement('button');close.type = 'button';close.className = 'accounting-pdf-print-close';close.textContent = 'Schließen';toolbar.appendChild(close);
  const pages = doc.createElement('main');pages.className = 'accounting-pdf-print-pages';root.appendChild(pages);
  let task, printTimer, cleanupTimer, closed = false, ready = false;
  const cleanup = () => {
   if (closed) return;
   closed = true;root.remove();
   env.clearTimeout(printTimer);env.clearTimeout(cleanupTimer);
   env.removeEventListener('beforeprint', beforePrint);env.removeEventListener('afterprint', afterPrint);
   if (activeClose === cleanup) activeClose = null;
   if (task) Promise.resolve(task.destroy()).catch(() => {});
   previousFocus?.focus({preventScroll:true});
  };
  let started = false;
  const beforePrint = () => {started = true;env.clearTimeout(printTimer);};
  const afterPrint = () => cleanup();
  const notice = message => {
   if (closed) return;
   status.textContent = message;root.classList.add('accounting-pdf-print-notice');
   (ready ? retry : close).focus();
  };
  activeClose = cleanup;
  close.addEventListener('click', cleanup);
  const openPrint = () => {
   if (closed || !ready) return;
   env.clearTimeout(printTimer);env.clearTimeout(cleanupTimer);
   root.classList.remove('accounting-pdf-print-notice');started = false;
   env.addEventListener('beforeprint', beforePrint);
   env.addEventListener('afterprint', afterPrint);
   const previousTitle = doc.title;
   try {
    doc.title = title;
    env.focus();env.print();
    if (!closed) {
     printTimer = env.setTimeout(() => {
      if (!started) notice('Der Druckdialog wurde nicht geöffnet. Bitte „Drucken“ wählen.');
     }, 1000);
     cleanupTimer = env.setTimeout(cleanup, 300000);
    }
   } catch (error) {
    notice('Der Druckdialog konnte nicht geöffnet werden: ' + error.message + ' Bitte erneut „Drucken“ wählen.');
    throw error;
   } finally {doc.title = previousTitle;}
  };
  retry.addEventListener('click', () => {try {openPrint();} catch (_) { /* The error is visible next to the button. */ }});
  doc.body.appendChild(root);
  try {
   // Consume a rejected PDF-generation promise even if loading the renderer fails.
   const [lib, bytes] = await Promise.all([renderer(), data]);
   if (closed) return;
   task = lib.getDocument({data:bytes.slice(),isEvalSupported:false,cMapUrl:'/static/vendor/pdfjs/cmaps/',cMapPacked:true,
    standardFontDataUrl:'/static/vendor/pdfjs/standard_fonts/',wasmUrl:'/static/vendor/pdfjs/wasm/'});
   const pdf = await task.promise;
   if (closed) return;
   if (!pdf.numPages) throw new Error('Das PDF enthält keine Seiten.');
   for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number);
    if (closed) return;
    const size = page.getViewport({scale:1}), view = page.getViewport({scale:150/72});
    if (number === 1) style.textContent += '@page{size:' + size.width + 'pt ' + size.height + 'pt;margin:0}';
    const section = doc.createElement('section');section.className = 'accounting-pdf-print-page';
    // Leave room for print-layout rounding without adding a blank trailing page.
    section.style.width = size.width + 'pt';section.style.height = (size.height - .5) + 'pt';
    const canvas = doc.createElement('canvas');canvas.width = Math.ceil(view.width);canvas.height = Math.ceil(view.height);
    canvas.setAttribute('aria-label', 'Seite ' + number);section.appendChild(canvas);pages.appendChild(section);
    await page.render({canvasContext:canvas.getContext('2d'),viewport:view,intent:'print',background:'#ffffff'}).promise;
    if (closed) return;
   }
   await new Promise(resolve => env.requestAnimationFrame(() => env.requestAnimationFrame(resolve)));
   if (closed) return;
   ready = true;retry.disabled = false;
   await task.destroy();task = null;
   openPrint();
  } catch (error) {
   if (closed) return;
   notice('Beleg konnte nicht gedruckt werden: ' + error.message + ' Bitte den Beleg erneut öffnen.');
   if (task) {Promise.resolve(task.destroy()).catch(() => {});task = null;}
   throw error;
  }
 }
 if (typeof module !== 'undefined' && module.exports) module.exports = createPdfPrint;
 return {print};
})(typeof window === 'undefined' ? globalThis : window);
