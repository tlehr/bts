'use strict';
/* eslint no-undef: off -- Callbacks execute inside the isolated browser page. */
/* eslint quotes: ["error", "single", {"allowTemplateLiterals": true}] */
module.exports = async function({c,check}) {
 const native = process.env.BTS_NATIVE_PRINT_CHECK === '1';
 let browser;
 if (native) browser = await require('../../../../static/bup/dev/node_modules/puppeteer').connect({browserWSEndpoint:c.browserEndpoint});
 async function verifyNativePreview() {
  const target = await browser.waitForTarget(target => target.url() === 'chrome://print/', {timeout:20000});
  const preview = await target.asPage();
  try {
   await preview.waitForFunction(() => {
    const root = document.querySelector('print-preview-app')?.shadowRoot;
    return root?.querySelector('#sidebar')?.getAttribute('page-count') === '1'
     && root.querySelector('#previewArea')?.previewLoaded();
   }, {timeout:20000});
   if (process.env.BTS_PRINT_PREVIEW_SCREENSHOT) await preview.screenshot({path:process.env.BTS_PRINT_PREVIEW_SCREENSHOT});
  } finally {
   await preview.evaluate(() => {
    const button = document.querySelector('print-preview-app').shadowRoot.querySelector('#sidebar').shadowRoot
     .querySelector('print-preview-button-strip').shadowRoot.querySelector('.cancel-button');
    setTimeout(() => button.click(), 100);
   });
  }
 }
 await c.evaluate(`(() => {
  window.__receiptPrintTargets=[];
  window.__receiptParentPrint=window.print;window.__receiptPdfPrint=btsPdfPrint.print;
  btsPdfPrint.print=(bytes,options)=>__receiptPdfPrint(Promise.resolve(bytes).then(value=>{window.__receiptPrintedBytes=value.slice();window.__receiptPreparedHidden=getComputedStyle(document.querySelector('.accounting-pdf-print-content')).display==='none';return value;}),options);
  window.__receiptPrintListener=()=>__receiptPrintTargets.push({title:document.title,canvases:[...document.querySelectorAll('.accounting-pdf-print-content canvas')].map(canvas=>{
   const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
   let ink=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i]<240&&pixels[i+3]>0)ink++;
   return {width:canvas.width,height:canvas.height,ink};
  })});
  if (${native}) window.addEventListener('beforeprint',__receiptPrintListener);
  window.__receiptSimulatedPrint=()=>{window.dispatchEvent(new Event('beforeprint'));__receiptPrintListener();window.dispatchEvent(new Event('afterprint'));};
  if (!${native}) window.print=__receiptSimulatedPrint;
  __finishReceiptPrint();
 })()`);
 try {
  if (native) await verifyNativePreview();
  await c.evaluate(`(async()=>{for(let i=0;i<100&&!__receiptPrintTargets.length;i++)await new Promise(resolve=>setTimeout(resolve,50));})()`);
  await check('Book and print renders the saved receipt before printing the main document exactly once', `__receiptPrintTargets.length===1&&__receiptPrintTargets[0].title.includes('QU-PRINT-TEST')&&__receiptPrintTargets[0].canvases.length===1&&__receiptPrintTargets[0].canvases.every(canvas=>canvas.width>0&&canvas.height>0&&canvas.ink>100)&&__receiptPreparedHidden&&!document.querySelector('.accounting-pdf-print-content')&&!document.querySelector('iframe.accounting-pdf-print-frame')`);
  await check('The printed PDF contains the saved receipt and its paid position', `(async()=>{
   const lib=await import('/static/vendor/pdfjs/pdf.min.mjs');lib.GlobalWorkerOptions.workerSrc='/static/vendor/pdfjs/pdf.worker.min.mjs';
   const pdf=await lib.getDocument({data:__receiptPrintedBytes.slice(),isEvalSupported:false}).promise;
   const text=(await (await pdf.getPage(1)).getTextContent()).items.map(item=>item.str).join(' ');
   await pdf.loadingTask.destroy();
   return text.includes('QU-PRINT-TEST')&&text.includes('Spende mit Quittung')&&text.includes('12,50 EUR')&&curt.accounting_documents.some(document=>document.id==='printed-receipt');
  })()`);
  await c.evaluate(`window.print=()=>{};btsPdfPrint.print(__receiptPrintedBytes.slice(),{title:'QU-PRINT-TEST'});`);
  await c.evaluate(`(async()=>{for(let i=0;i<80&&!document.querySelector('.accounting-pdf-print-notice');i++)await new Promise(resolve=>setTimeout(resolve,50));})()`);
  await check('A suppressed print shows only a retry notice while keeping the receipt page hidden', `!!document.querySelector('.accounting-pdf-print-notice')&&getComputedStyle(document.querySelector('.accounting-pdf-print-pages')).display==='none'&&__receiptPrintTargets.length===1`);
  await c.evaluate(`window.print=${native ? '__receiptParentPrint' : '__receiptSimulatedPrint'};`);
  const retried = c.evaluate(`document.querySelector('.accounting-pdf-print-retry').click()`);
  if (native) await verifyNativePreview();
  await retried;
  await check('A suppressed print can be retried without booking the payment or creating the receipt again', `__receiptPrintTargets.length===2&&__receiptRequests.length===1&&__freeIncomeMessages.length===2&&!document.querySelector('.accounting-pdf-print-content')`);
 } finally {
  await c.evaluate(`window.print=__receiptParentPrint;window.removeEventListener('beforeprint',__receiptPrintListener);btsPdfPrint.print=__receiptPdfPrint;document.querySelector('.accounting-pdf-print-close')?.click();`);
  browser?.disconnect();
 }
};
