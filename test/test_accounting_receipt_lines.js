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
   caused_by:[{label:names[index],detail:'Disziplin '+n,amount}]}));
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
 const context = {createRegistrationTablet:require('../static/js/registration_tablet'),btsAccountingDefaults:require('../static/js/accounting_defaults'),curt,crouting:{register() {}},change:{default_handler() {}},window:{addEventListener() {}},document:{},
  setTimeout,clearTimeout,setInterval() {},clearInterval() {},requestAnimationFrame() {}};
 const exposed = source.replace('\treturn {\n\t\tinit,', '\treturn {\n receiptLines: accounting_receipt_display_lines,\n visibleCauses: accounting_document_visible_causes,\n summaries: accounting_position_summaries,\n setAccounts: value => {collect_registration_accounting_accounts = () => value;},\n\t\tinit,');
 assert.notStrictEqual(exposed,source);
 vm.runInNewContext(exposed,context);context.ctournament.setAccounts(accounts);
 const receipt = {document_type:'receipt',total:118,lines:[{description:'Zahlung',quantity:6,unit_price:19.67,amount:118,
  position_ids:entries.map(entry=>'local:'+entry.id)}]};
 return {curt,accounts,receipt,lines:document=>copy(context.ctournament.receiptLines(document || receipt)),summaries:context.ctournament.summaries,
  causes:(document,caused_by,line={})=>copy(context.ctournament.visibleCauses(document,{description:'Artikel',...line,caused_by}))};
}
describe('Itemized payment receipts',function() {
 it('recovers per-person disciplines from a generic receipt fee line and keeps them visible on a personal receipt',function() {
  const h=fixture();
  const player={btp_id:11,name:'Ada',club:'Verein A',state:'Bremen'};
  h.curt.events={events:[{id:1,name:'HE',stages:[{entries:[{team:{players:[player]}}]}]},
   {id:2,name:'HD',stages:[{entries:[{team:{players:[player]}}]}]}]};
  const receipt={document_type:'receipt',buyer_type:'player',buyer_name:'Ada',total:20,lines:[{
   description:'Meldegeld',quantity:2,unit_price:10,amount:20,sale_unit:'Meldung',
   position_ids:['fee:11:1:main_draw','fee:11:2:main_draw'],caused_by:[{label:'Ada',amount:20}],
  }]};
  const before=copy(receipt),line=h.lines(receipt)[0];
  assert.deepStrictEqual(h.causes(receipt,line.caused_by,line).map(c=>[c.label,c.detail,c.amount]),[['Ada','HE, HD',20]]);
  assert.deepStrictEqual(receipt,before);
 });
 for(const document_type of ['invoice','receipt']) it('renders club and state '+document_type+'s with consolidated fees and per-person disciplines',function() {
  const h=fixture();
  h.curt.events={events:[{id:1,name:'HE',stages:[{entries:[{team:{players:[{btp_id:1,name:'Ada',club:'Verein A',state:'Bremen'},{btp_id:2,name:'Ben',club:'Verein A',state:'Bremen'}]}}]}]},
   {id:2,name:'HD',stages:[{entries:[{team:{players:[{btp_id:1,name:'Ada',club:'Verein A',state:'Bremen'}]}}]}]}]};
  const lines=[{description:'Meldegeld HE',quantity:2,unit_price:10,amount:20,sale_unit:'Meldung',position_ids:['fee:1:1:main_draw','fee:2:1:main_draw'],caused_by:[{label:'Ada',amount:10},{label:'Ben',amount:10}]},
   {description:'Meldegeld HD',quantity:1,unit_price:10,amount:10,sale_unit:'Meldung',position_ids:['fee:1:2:main_draw'],caused_by:[{label:'Ada',amount:10}]}];
  const club={document_type,buyer_type:'club',buyer_name:'Verein A',club:'Verein A',status:'cancelled',total:30,lines},state={...club,buyer_type:'state',buyer_name:'Bremen',status:'issued'};
  const before=copy(club),clubLines=h.lines(club),stateLines=h.lines(state);
  assert.deepStrictEqual(clubLines,stateLines);assert.equal(clubLines.length,1);
  assert.deepStrictEqual([clubLines[0].description,clubLines[0].quantity,clubLines[0].unit_price,clubLines[0].amount],['Meldegeld',3,10,30]);
  assert.deepStrictEqual(clubLines[0].caused_by.map(c=>[c.label,c.detail,c.amount]),[['Ada','HE, HD',20],['Ben','HE',10]]);
  assert.deepStrictEqual(h.causes(club,clubLines[0].caused_by,clubLines[0]).map(c=>c.label),['Ada','Ben']);
  assert(h.causes(state,stateLines[0].caused_by,stateLines[0]).every(c=>c.label.includes('(Verein A)')));
  assert.deepStrictEqual(club,before,'rendering must not rewrite the saved invoice');
 });
 it('keeps distinct fee prices separate on invoices and receipts',function() {
  const h=fixture(),lines=[{description:'Meldegeld HE',quantity:1,unit_price:10,amount:10,sale_unit:'Meldung',caused_by:[{label:'Ada',amount:10}]},
   {description:'Meldegeld DE',quantity:1,unit_price:20,amount:20,sale_unit:'Meldung',caused_by:[{label:'Ben',amount:20}]}];
  const document={document_type:'invoice',buyer_type:'club',lines,total:30};
  assert.deepStrictEqual(h.lines(document).map(l=>[l.description,l.quantity,l.unit_price,l.amount]),[['Meldegeld',1,10,10],['Meldegeld',1,20,20]]);
  assert.deepStrictEqual(h.lines({...document,document_type:'receipt'}),h.lines(document));
  const remainder={description:'Restbetrag: Meldegeld HE',quantity:1,unit_price:5,amount:5,position_ids:['fee:0:1:main_draw'],caused_by:[{label:'Ada',amount:5}]};
  assert.deepStrictEqual(h.lines({...document,lines:[remainder]}).map(l=>[l.description,l.quantity,l.unit_price,l.amount]),[['Restbetrag: Meldegeld',1,5,5]]);
 });
 it('keeps article issue dates and quantities while hiding the matching invoice recipient',function() {
  const h=fixture(),line={description:'28.11.2026, 12:16: Turniershirt',quantity:1,unit_price:19,amount:19,sale_unit:'Stk.',caused_by:[{label:'OT Bremen',amount:19}]};
  const document={document_type:'invoice',buyer_type:'club',buyer_name:'OT Bremen',club:'OT Bremen',lines:[line,{...line,description:'29.11.2026, 10:00: Turniershirt'}],total:38};
  const before=copy(document),lines=h.lines(document);
  assert.equal(lines.length,1);assert.equal(lines[0].quantity,2);assert.equal(lines[0].amount,38);
  const own=h.causes(document,lines[0].caused_by);assert.equal(own.length,1);assert.equal(own[0].label,'');
  assert.equal(own[0].amount,undefined);assert(own[0].detail.includes('28.11.2026, 12:16'));assert(own[0].detail.includes('29.11.2026, 10:00'));assert(own[0].detail.includes('1 Stk.'));
  const causes=h.causes({...document,buyer_type:'state',buyer_name:'Bremen'},lines[0].caused_by);
  assert.equal(causes.length,1);assert.equal(causes[0].label,'OT Bremen');
  assert(causes[0].detail.includes('28.11.2026'));assert(causes[0].detail.includes('29.11.2026'));
  assert.deepStrictEqual(h.causes({...document,document_type:'receipt'},lines[0].caused_by),own);
  assert.deepStrictEqual(document,before);
 });
 it('adds only stored article issue times to receipts, without repeating the recipient club',function() {
  const h=fixture(),entry={...h.accounts.get('club').local_entries[0]};h.curt.accounting_entries.push(entry);
  const receipt={document_type:'receipt',buyer_type:'club',buyer_name:'OT Bremen',total:38,lines:[{
   description:'Turniershirt',quantity:2,unit_price:19,amount:38,sale_unit:'Stk.',position_ids:['local:shirts'],caused_by:[{label:'OT Bremen',amount:38}],
  }]};
  let line=h.lines(receipt)[0];assert.deepStrictEqual(h.causes(receipt,line.caused_by,line),[]);
  entry.purchase_at='2026-11-28T12:16:00';line=h.lines(receipt)[0];
  const causes=h.causes(receipt,line.caused_by,line);
  assert.equal(causes.length,1);assert.equal(causes[0].label,'');assert.equal(causes[0].amount,undefined);
  assert(causes[0].detail.includes('28.11.2026, 12:16'));assert(causes[0].detail.includes('2 Stk.'));
 });
 it('hides the recipient club suffix but retains different clubs and shared allocations',function() {
  const h=fixture(),invoice={document_type:'invoice',buyer_type:'club',buyer_name:'OT Bremen',club:'OT Bremen'};
  assert.deepStrictEqual(h.causes(invoice,[{label:'Julia (OT Bremen)',club:'OT Bremen',amount:10}]).map(c=>c.label),['Julia']);
  assert.deepStrictEqual(h.causes(invoice,[{label:'Ada',club:'Anderer Verein',amount:10}]).map(c=>c.label),['Ada (Anderer Verein)']);
  assert.deepStrictEqual(h.causes(invoice,[{label:'OT Bremen',amount:19},{label:'Julia',amount:19}]).map(c=>c.label),['OT Bremen','Julia']);
  assert.equal(h.causes({...invoice,buyer_name:'Anderer Empfänger'},[{label:'OT Bremen',amount:38}])[0].label,'OT Bremen');
  h.curt.events={events:[{id:1,stages:[{entries:[{team:{players:[{btp_id:55,name:'Julia',club:'OT Bremen',state:'Bremen'}]}}]}]}]};
  const mixed=h.causes(invoice,[{label:'Julia',amount:10},{label:'Julia (OT Bremen)',club:'OT Bremen',amount:10}],{position_ids:['fee:55:1:main_draw']});
  assert.equal(mixed.length,1);assert.equal(mixed[0].label,'Julia');assert.equal(mixed[0].amount,20);
 });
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
  assert.deepStrictEqual(h.lines(receipt).map(line=>[line.description,line.amount]),[['Meldegeld',10],['Meldegeld',20]]);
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
