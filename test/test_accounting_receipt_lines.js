'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync(require.resolve('../static/js/ctournament'), 'utf8');
const copy = value => JSON.parse(JSON.stringify(value));
function fixture() {
 const accounts = new Map(), entries = [];
 const fees = [[10,20],[10],[10,10],[10],[10]];
 const names = ['Yasmin','Julia','Patrick','Anisha','Bayram'];
 for (const [index, amounts] of fees.entries()) {
  const fee_items = amounts.map((amount, n) => ({position_id:'fee:'+index+':'+n,amount,
   caused_by:{label:names[index],detail:'Disziplin '+n,amount}}));
  accounts.set(index,{player_name:names[index],fee_items});
  entries.push({id:'payment-'+index,kind:'payment',description:'Zahlung',amount:amounts.reduce((a,b)=>a+b,0),
   payment_allocations:[{target_type:'open',position_ids:fee_items.map(item=>item.position_id),amount:amounts.reduce((a,b)=>a+b,0)}]});
 }
 accounts.set('club',{buyer_name:'OT Bremen',account_type:'club',local_entries:[{
  id:'shirts',kind:'charge',description:'Turniershirt',quantity:2,unit_price:19,amount:38,item_sale_unit:'Stk.',buyer_name:'OT Bremen',
 }]});
 entries.push({id:'club-payment',kind:'payment',description:'Zahlung',amount:38,
  payment_allocations:[{target_type:'open',position_ids:['local:shirts'],amount:38}]});
 const curt = {key:'test',name:'Testturnier',events:{events:[]},matches:[],accounting_entries:entries,accounting_documents:[]};
 const context = {curt,crouting:{register() {}},change:{default_handler() {}},window:{addEventListener() {}},document:{},
  setTimeout,clearTimeout,setInterval() {},clearInterval() {},requestAnimationFrame() {}};
 const exposed = source.replace('\treturn {\n\t\tinit,', '\treturn {\n receiptLines: accounting_receipt_display_lines,\n visibleCauses: accounting_document_visible_causes,\n summaries: accounting_position_summaries,\n setAccounts: value => {collect_registration_accounting_accounts = () => value;},\n\t\tinit,');
 assert.notStrictEqual(exposed,source);
 vm.runInNewContext(exposed,context);context.ctournament.setAccounts(accounts);
 const receipt = {document_type:'receipt',total:118,lines:[{description:'Zahlung',quantity:6,unit_price:19.67,amount:118,
  position_ids:entries.map(entry=>'local:'+entry.id)}]};
 return {curt,accounts,receipt,lines:document=>copy(context.ctournament.receiptLines(document || receipt)),summaries:context.ctournament.summaries,
  causes:(document,caused_by)=>copy(context.ctournament.visibleCauses(document,{description:'Artikel',caused_by}))};
}
describe('Itemized payment receipts',function() {
 it('shows the paid items and distinct fee rates instead of averaging six payments over 118 EUR',function() {
  const h=fixture(),before=copy(h.receipt),lines=h.lines();
  assert.deepStrictEqual(lines.map(line=>[line.description,line.quantity,line.unit_price,line.amount]),[
   ['Meldegeld',6,10,60],['Meldegeld',1,20,20],['Turniershirt',2,19,38],
  ]);
  assert.strictEqual(lines.reduce((sum,line)=>sum+line.amount,0),118);
  assert(lines[0].caused_by.some(cause=>cause.label==='Julia'&&cause.amount===10));
  assert.deepStrictEqual(h.receipt,before,'reading an existing receipt must not change the saved document');
 });
 it('does not include unpaid positions or unrelated payments',function() {
  const h=fixture();h.accounts.get('club').local_entries.push({id:'unpaid',kind:'charge',description:'Unbezahlt',quantity:1,amount:99});
  const line={description:'Zahlung',quantity:1,amount:38,unit_price:38,position_ids:['local:club-payment']};
  assert.deepStrictEqual(h.lines({...h.receipt,total:38,lines:[line]}).map(line=>[line.description,line.amount]),[['Turniershirt',38]]);
 });
 it('preserves issued item quantities and prices when the original charge later changes',function() {
  const h=fixture();h.accounts.get('club').local_entries[0].quantity=1;
  const line={description:'Turniershirt',itemized:true,quantity:2,unit_price:19,amount:38,position_ids:['local:club-payment']};
  assert.deepStrictEqual(h.lines({...h.receipt,total:38,lines:[line]}).map(line=>[line.description,line.quantity,line.unit_price]),[['Turniershirt',2,19]]);
 });
 it('keeps different fee rates separate when preparing a receipt immediately after payment',function() {
  const h=fixture(),summaries=copy(h.summaries(h.accounts.get(0),false,'direct'));
  assert.deepStrictEqual(summaries.map(summary=>[summary.quantity,summary.amount]),[[1,10],[1,20]]);
 });
 it('preserves a selected share rather than substituting a complete shared payment',function() {
  const h=fixture(),line={description:'Zahlung',quantity:1,unit_price:10,amount:10,position_ids:['local:payment-0']};
  assert.strictEqual(h.lines({...h.receipt,total:10,lines:[line]})[0].amount,10);
 });
 it('uses the issued invoice positions for an exactly allocated invoice payment',function() {
  const h=fixture();h.curt.accounting_documents.push({id:'invoice',document_type:'invoice',total:118,lines:[{
   description:'Historischer Artikel',quantity:2,unit_price:59,amount:118,position_ids:['local:old-charge'],
  }]});
  h.curt.accounting_entries=[{id:'invoice-payment',kind:'payment',amount:118,payment_allocations:[{target_type:'invoice',invoice_id:'invoice',amount:118}]}];
  h.receipt.lines[0].position_ids=['local:invoice-payment'];
  assert.deepStrictEqual(h.lines().map(line=>[line.description,line.quantity,line.unit_price,line.amount]),[['Historischer Artikel',2,59,118]]);
 });
 it('keeps the original payment evidence if allocations or positions are missing',function() {
  for (const remove of ['allocation','position']) {
   const h=fixture();
   if(remove==='allocation')delete h.curt.accounting_entries[0].payment_allocations;
   else h.accounts.get(0).fee_items=[];
   assert.deepStrictEqual(h.lines().map(line=>[line.description,line.amount]),[['Zahlung',118]]);
  }
 });
 it('keeps both invoice and open items when one payment covers both',function() {
  const h=fixture();
  h.curt.accounting_documents=[{id:'invoice',document_type:'invoice',total:10,lines:[{
   description:'Meldegeld aus Rechnung',quantity:1,unit_price:10,amount:10,position_ids:['fee:0:0'],
  }]}];
  const allocations=[{target_type:'invoice',invoice_id:'invoice',position_ids:['fee:0:0'],amount:10},
   {target_type:'open',position_ids:['fee:0:1'],amount:20}];
  h.curt.accounting_entries[0].payment_allocations=allocations;
  const receipt={...h.receipt,total:30,payment_allocations:allocations,lines:[{
   description:'Zahlung',quantity:1,unit_price:30,amount:30,position_ids:['local:payment-0'],
  }]};
  assert.deepStrictEqual(h.lines(receipt).map(line=>[line.description,line.amount]),[['Meldegeld aus Rechnung',10],['Meldegeld',20]]);
 });
 it('does not describe a partial payment as the full purchased quantity',function() {
  const h=fixture();h.curt.accounting_entries[0].amount=15;h.curt.accounting_entries[0].payment_allocations[0].amount=15;
  h.receipt.lines=[{description:'Teilzahlung',quantity:1,unit_price:15,amount:15,position_ids:['local:payment-0']}];
  assert.deepStrictEqual(h.lines().map(line=>[line.description,line.quantity,line.amount]),[['Teilzahlung',1,15]]);
 });
});

describe('Receipt position account details',function() {
 const document={buyer_type:'club',buyer_name:'OT Bremen'};
 it('omits the club when it is the only account responsible for a position',function() {
  assert.deepStrictEqual(fixture().causes(document,[{label:'OT Bremen',amount:38}]),[]);
 });
 it('omits repeated details for the same club after grouping',function() {
  assert.deepStrictEqual(fixture().causes(document,[{label:'OT Bremen',detail:'Buchung 1',amount:19},{label:'OT Bremen',detail:'Buchung 2',amount:19}]),[]);
 });
 it('keeps the club and the other subaccounts when costs are shared',function() {
  const causes=fixture().causes(document,[{label:'OT Bremen',amount:19},{label:'Julia',amount:19}]);
  assert.deepStrictEqual(causes.map(cause=>[cause.label,cause.amount]),[['OT Bremen',19],['Julia',19]]);
 });
 it('keeps a single player or another club as a distinct subaccount',function() {
  for(const label of ['Julia','Anderer Verein'])assert.strictEqual(fixture().causes(document,[{label,amount:38}])[0].label,label);
 });
 it('uses the club name even when the receipt has a different buyer display name',function() {
  assert.deepStrictEqual(fixture().causes({...document,buyer_name:'Vertretung',club:'OT Bremen'},[{label:'OT Bremen',amount:38}]),[]);
 });
 it('keeps a club breakdown on a state account',function() {
  assert.strictEqual(fixture().causes({buyer_type:'state',buyer_name:'Bremen'},[{label:'OT Bremen',amount:38}])[0].label,'OT Bremen');
 });
});
