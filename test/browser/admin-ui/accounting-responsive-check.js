'use strict';
const assert=require('assert');
module.exports=async function({c,open,check,click,metrics,key}) {
 await open(1366,768);
 await c.evaluate(`
  curt.accounting_entries=Array.from({length:4},(_,i)=>({id:'charge-'+i,kind:'charge',buyer_type:'player',buyer_id:String(i+1),player_id:String(i+1),player_name:i?'Maximilian Alexander Mustermann-Schneider':'Mia Becker',buyer_name:i?'Maximilian Alexander Mustermann-Schneider':'Mia Becker',club:'Badminton-Sportgemeinschaft Musterstadt und Umgebung',state:'Nordrhein-Westfalen',description:'Meldegeld Jugend-Doppel und weitere Turniergebühren',amount:1234.56+i,created_at:'2026-11-07T10:00:00Z'}));
  curt.accounting_items=[{id:'qa-item',name:'Turnierverpflegung und zusätzliche Trainingsbälle',unit_price:12.5,sale_unit:'Teilnehmer',billing_type:'optional',note:'Ausgabe am Infostand nach Vorlage der Buchungsbestätigung'}];
  window.__accountingResponsiveSend=send;
  window.send=(message,callback)=>message.type==='tournament_get'?setTimeout(()=>callback(null,{tournament:structuredClone(curt)}),0):__accountingResponsiveSend(message,callback);
 `);
 await click('.leitstand-nav a[href$="/accounting"]');
 await c.evaluate(`for(let pass=0;pass<3;pass++)document.querySelectorAll('.accounting_tree_toggle[aria-expanded="false"]').forEach(button=>button.click())`);
 for(const width of [1920,1366,1280,1100,1080,1024,768,390,320]) {
  await metrics(width,768);
  await click('#accounting-tab-income');
  await check('Accounting fits the page at '+width,`document.documentElement.scrollWidth<=innerWidth`);
  await check('Accounting table has no horizontal scrollbar at '+width,`document.querySelector('.accounting_table_wrap').scrollWidth<=document.querySelector('.accounting_table_wrap').clientWidth+1`);
  await check('Accounting labels and forms do not overflow at '+width,`[...document.querySelectorAll('.page-accounting *')].filter(node=>node.getClientRects().length&&node.clientWidth>0&&!node.matches('input,select,textarea')&&getComputedStyle(node).overflowX==='visible').every(node=>node.scrollWidth<=node.clientWidth+2)`);
  await click('#accounting-tab-overview');
  await check('Summary amounts and currency stay on one line at '+width,`[...document.querySelectorAll('.accounting_summary_value')].every(node=>{const range=document.createRange();range.selectNodeContents(node);return range.getClientRects().length===1&&node.scrollWidth<=node.clientWidth+1})`);
  await click('#accounting-tab-items');
  await check('Full article notes remain visible at '+width,`getComputedStyle(document.querySelector('.accounting_item_note')).whiteSpace==='normal'&&getComputedStyle(document.querySelector('.accounting_item_note')).overflowX==='visible'`);
 }
 for(const [width,height] of [[1366,600],[1024,600],[390,560],[320,560]]) {
  await metrics(width,height);
  for(const action of ['Postenliste','Zahlung','Artikel','Beleg','Layout bearbeiten']) {
   await click('#accounting-tab-'+(action==='Postenliste'?'overview':action==='Layout bearbeiten'?'layout':'income'));
   await c.evaluate(`(()=>{const button=[...document.querySelectorAll('.page-accounting button:not([role=tab])')].find(node=>node.textContent===${JSON.stringify(action)});if(!button)throw new Error('Missing accounting action');button.click()})()`);
   await check(action+' stays accessible at '+width+'x'+height,`(()=>{const dialog=document.querySelector('.dialog_bg .dialog');if(!dialog)return false;const r=dialog.getBoundingClientRect(),style=getComputedStyle(dialog);return r.left>=0&&r.right<=innerWidth+.5&&r.top>=0&&r.bottom<=innerHeight+.5&&dialog.scrollWidth<=dialog.clientWidth+1&&(dialog.scrollHeight<=dialog.clientHeight+1||['auto','scroll'].includes(style.overflowY))})()`);
   if(['Beleg','Artikel','Layout bearbeiten','Postenliste'].includes(action)) {
    await check(action+' uses a fixed library heading and scrollable body at '+width+'x'+height,`(()=>{
     const panel=document.querySelector('[data-bts-ui=dialog-panel][data-variant=centered]');
     const header=panel?.querySelector(':scope > .bts-ui-dialog-heading');
     const body=panel?.querySelector(':scope > .bts-ui-document-body');
     return header?.querySelector('button[aria-label="Schließen"]')&&body&&getComputedStyle(body).overflowY==='auto'&&body.clientWidth>0;
    })()`);
   }
   if(action==='Beleg'&&width===1366) {
    await c.call('Emulation.setEmulatedMedia',{media:'print'});
    try {
     await check('Printing a receipt hides modal controls and releases the scroll container',`(()=>{
      const body=document.querySelector('.registration_receipt_box .bts-ui-document-body');
      return getComputedStyle(body.previousElementSibling).display==='none'&&getComputedStyle(body).overflowY==='visible';
     })()`);
    } finally {await c.call('Emulation.setEmulatedMedia',{media:'screen'});}
   }
   if(action==='Zahlung') {
    await check('Payment is centered with petrol heading at '+width+'x'+height,`(()=>{const dialog=document.querySelector('.registration_payment_box'),r=dialog.getBoundingClientRect();return Math.abs(r.left+r.width/2-innerWidth/2)<1&&Math.abs(r.top+r.height/2-innerHeight/2)<1&&getComputedStyle(dialog.querySelector('.registration-payment-heading')).backgroundColor==='rgb(14, 90, 99)'})()`);
    await click('.accounting_free_income_toggle');
    await check('Free income is centered at '+width+'x'+height,`(()=>{const r=document.querySelector('.registration_payment_box').getBoundingClientRect();return Math.abs(r.left+r.width/2-innerWidth/2)<1&&Math.abs(r.top+r.height/2-innerHeight/2)<1})()`);
    await check('Free income fits at '+width+'x'+height,`(()=>{const dialog=document.querySelector('.accounting_free_income_form')?.closest('.dialog');if(!dialog)return false;const r=dialog.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+.5&&r.top>=0&&r.bottom<=innerHeight+.5&&dialog.scrollWidth<=dialog.clientWidth+1})()`);
   }
   await key('Escape','Escape',27);
   await check(action+' closes with Escape',`!document.querySelector('.dialog_bg')`);
  }
 }
 assert(!c.events.some(event=>event.method==='Runtime.exceptionThrown'),'No browser exceptions');
};
