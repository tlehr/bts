'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync(require.resolve('../static/js/ctournament'), 'utf8');
const code = source.slice(source.indexOf('\tfunction finish_accounting_payment('), source.indexOf('\n\tfunction add_registration_payment('));
describe('Payment completion and optional receipt printing', function() {
 function setup() {
  const calls = [], ctx = {current_view:'accounting', document:{body:{}},
   btsDialogActions:{alert:options => calls.push({dialog:options})},
   close_registration_payment_dialog:()=>calls.push('close'), ui_accounting:()=>calls.push('refresh'),
   create_registration_receipt_document:(payer,payment,callback,context)=>{calls.push({payer,payment,context});ctx.complete=callback;},
   print_accounting_document_pdf:async document=>{calls.push({print:document});},
   cerror:{net:error=>calls.push({error:error.message})}};
  vm.runInNewContext(code,ctx);
  return {calls,ctx};
 }
 it('only books without generating or printing a receipt', function() {
  const {calls,ctx}=setup();ctx.finish_accounting_payment({}, {id:'payment'}, false);
  assert.deepEqual(calls,['close','refresh']);
 });
 it('prints the saved receipt once with the correct payment allocation', function() {
  const {calls,ctx}=setup(), payer={name:'Mia'}, payment={id:'payment'}, context={payment_allocations:[{amount:5}]}, document={id:'receipt'};
  ctx.finish_accounting_payment(payer,payment,true,context);
  assert.deepEqual(calls,['close','refresh',{payer,payment,context}]);
  ctx.complete(null,{document});assert.deepEqual(calls[3],{print:document});
 });
 it('reports receipt failure as an already booked payment', function() {
  const {calls,ctx}=setup();ctx.finish_accounting_payment({}, {}, true);ctx.complete({message:'offline'});
  assert.match(calls[3].error,/Zahlung ist bereits gebucht/);assert.equal(calls.length,5);
  assert.strictEqual(calls[4].dialog.title,'Quittung konnte nicht erstellt werden');assert.match(calls[4].dialog.message,/nicht erneut buchen/);assert.match(calls[4].dialog.message,/offline/);
 });
 it('retains the saved receipt on printing failure', async function() {
  const {calls,ctx}=setup();ctx.print_accounting_document_pdf=async()=>{throw new Error('printer');};
  ctx.finish_accounting_payment({}, {}, true);ctx.complete(null,{document:{id:'receipt'}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(calls[3].error,/Zahlung und Quittung sind gespeichert/);assert.equal(calls.length,5);
  assert.strictEqual(calls[4].dialog.title,'Drucken fehlgeschlagen');assert.match(calls[4].dialog.message,/printer/);
 });
});
