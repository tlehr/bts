'use strict';
/* eslint no-undef: off -- Evaluated callbacks run in the isolated browser page. */

// Requires a graphical session (DISPLAY). Opens and cancels Chrome's real print
// preview without replacing window.print or submitting a print job.
const assert = require('assert');
const http = require('http');
const path = require('path');
const express = require('express');
const puppeteer = require('../../static/bup/dev/node_modules/puppeteer');
const {PDFDocument, StandardFonts} = require('../../static/vendor/pdf-lib.min.js');

(async () => {
 const app = express();
 const receipts = new Map();
 for (const pages of [1, 2]) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let number = 1; number <= pages; number++) {
   pdf.addPage([595.28, 841.89]).drawText('QU-PRINT-TEST Seite ' + number + ' Betrag 12,50 EUR', {x:40, y:780, size:18, font});
  }
  receipts.set(String(pages), Buffer.from(await pdf.save()));
 }
 app.use('/static', express.static(path.resolve(__dirname, '../../static')));
 app.get('/receipt.pdf', (req, res) => res.type('pdf').send(receipts.get(req.query.pages)));
 app.get('/', (_req, res) => res.type('html').send('<!doctype html><title>Accounting source page</title><script src="/static/js/pdf_print.js"></script><button>Quittung drucken</button>'));
 const server = http.createServer(app);
 let browser;
 try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await puppeteer.launch({executablePath:process.env.CHROME_BIN || '/usr/bin/google-chrome', headless:false,
   args:['--no-sandbox', '--disable-dev-shm-usage', '--window-position=-10000,0', '--window-size=1200,900', '--disable-background-networking']});
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.evaluate(() => {
   window.completed = 0;window.printSnapshots = [];window.printError = null;
   window.addEventListener('beforeprint', () => {
    printSnapshots.push([...document.querySelectorAll('.accounting-pdf-print-content canvas')].map(canvas => {
     const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
     let ink = 0;
     for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 240 && pixels[i + 3] > 0) ink++;
     return {width:canvas.width, height:canvas.height, ink};
    }));
   });
   document.querySelector('button').onclick = async () => {
    try {
     const bytes = new Uint8Array(await (await fetch('/receipt.pdf?pages=' + window.testPages)).arrayBuffer());
     await btsPdfPrint.print(bytes, {title:'Quittung QU-PRINT-TEST'});
     completed++;
    } catch (error) {printError = error.message;}
   };
  });
  // Reopen after cancelling to catch premature cleanup and stale-frame failures.
  for (const [index, count] of [2, 1].entries()) {
   await page.evaluate(count => {window.testPages = count;}, count);
   await page.click('button');
   const target = await browser.waitForTarget(target => target.url() === 'chrome://print/', {timeout:20000});
   const preview = await target.asPage();
   await preview.waitForFunction(count => {
    const root = document.querySelector('print-preview-app')?.shadowRoot;
    return root?.querySelector('#sidebar')?.getAttribute('page-count') === String(count)
     && root.querySelector('#previewArea')?.previewLoaded();
   }, {timeout:20000}, count);
   if (index === 0 && process.env.BTS_PRINT_PREVIEW_SCREENSHOT) await preview.screenshot({path:process.env.BTS_PRINT_PREVIEW_SCREENSHOT});
   assert(await preview.evaluate(() => {
    const button = document.querySelector('print-preview-app').shadowRoot.querySelector('#sidebar').shadowRoot
     .querySelector('print-preview-button-strip').shadowRoot.querySelector('.cancel-button');
    if (!button) return false;
    setTimeout(() => button.click(), 100);
    return true;
   }));
   await page.waitForFunction(index => window.completed === index + 1 && !document.querySelector('.accounting-pdf-print-content'), {timeout:10000}, index);
   const snapshots = await page.evaluate(() => printSnapshots);
   assert.strictEqual(snapshots.length, index + 1);
   assert.strictEqual(snapshots[index].length, count);
   assert(snapshots[index].every(canvas => canvas.width > 0 && canvas.height > 0 && canvas.ink > 100));
   assert.strictEqual(await page.evaluate(() => printError), null);
   assert.strictEqual(await page.$('.accounting-pdf-print-content'), null);
   console.log('PASS: native Chrome preview shows ' + count + ' rendered receipt page(s) from the main document and can be closed and reopened');
  }
 } finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
 }
})().catch(error => {console.error(error);process.exitCode = 1;});
