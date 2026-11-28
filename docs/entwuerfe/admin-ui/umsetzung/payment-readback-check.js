'use strict';
module.exports=async function({c,open,check,click}) {
 await open(1366,900);
 const entries=[],transfers=[],inverse=[],payments=[];
 for(let i=1;i<=6;i++) {
  const player_id=String(99000+i);
  entries.push({id:'fee-'+i,kind:'charge',type:'item',buyer_type:'player',buyer_id:player_id,player_id,buyer_name:'Spieler '+i,club:'Stornoverein',amount:10,description:'Meldegeld'});
  transfers.push({guid:'original-'+i,player_id,amount:10,payment_type:2,payment_date:'2026-11-28T00:58:30.514Z',position_ids:['local:fee-'+i]});
  inverse.push({guid:'inverse-'+i,player_id,amount:-10,payment_type:2,payment_date:'2026-11-28T02:15:05.631Z'});
  payments.push({id:i,player_id,amount:10,payment_type:2,payment_date:'2026-11-28 01:58.514',guid:''});
 }
 entries.push({id:'shuttles',kind:'charge',type:'item',buyer_type:'player',buyer_id:'99001',player_id:'99001',buyer_name:'Spieler 1',club:'Stornoverein',amount:38,description:'Bälle'});
 entries.push({id:'payment',kind:'payment',buyer_type:'club',buyer_id:'club_Stornoverein',buyer_name:'Stornoverein',club:'Stornoverein',amount:60,btp_payment_transfers:transfers,payment_allocations:[{target_type:'open',amount:60,position_ids:transfers.flatMap(t=>t.position_ids)}]});
 entries.push({id:'cancel',kind:'payment',is_cancellation:true,voids_entry_id:'payment',amount:-60,btp_payment_transfers:inverse,original_btp_payment_transfers:transfers});
 entries.push({id:'ball-payment',kind:'payment',buyer_type:'club',buyer_id:'club_Stornoverein',buyer_name:'Stornoverein',club:'Stornoverein',amount:38,btp_payment_transfers:[{guid:'ball-guid',player_id:'99001',amount:38,payment_type:3,payment_date:'2026-11-28T02:06:50.043Z',position_ids:['local:shuttles']}],payment_allocations:[{target_type:'open',amount:38,position_ids:['local:shuttles']}]});
 payments.push({id:7,player_id:'99001',amount:38,payment_type:3,payment_date:'2026-11-28 03:06.043',guid:''});
 await c.evaluate(`curt.accounting_entries=${JSON.stringify(entries)};curt.btp_payments={payments:${JSON.stringify(payments)}};curt.accounting_documents=[];window.__readbackSend=send;window.send=(msg,callback)=>msg.type==='tournament_get'?callback(null,{tournament:structuredClone(curt)}):__readbackSend(msg,callback);window.__balance=(label)=>{const row=[...document.querySelectorAll('.accounting_tree_row')].find(row=>row.textContent.includes('Stornoverein'));return [...row.querySelectorAll('.accounting_balance_line')].find(line=>line.textContent.includes(label)).querySelector('strong').textContent;};`);
 await click('.leitstand-nav a[href$="/accounting"]');
 await check('GUID-less BTP readback does not restore the cancelled 60 EUR payment',`__balance('Gezahlt').includes('38,00')&&__balance('Offen').includes('60,00')`);
 await c.evaluate(`curt.btp_payments.payments.push({id:8,player_id:'99001',amount:12,payment_type:2,payment_date:'2026-11-28 05:00.100',guid:''})`);
 await click('.leitstand-nav a[href$="/edit"]');await click('.leitstand-nav a[href$="/accounting"]');
 await check('Independent external payment remains counted alongside the remaining local payment',`__balance('Gezahlt').includes('50,00')&&__balance('Offen').includes('48,00')`);
 await c.evaluate(`curt.btp_payments.payments.push(...${JSON.stringify(inverse)}.map((t,i)=>({...t,id:10+i,guid:'',payment_date:'2026-11-28 03:15.631'})))`);
 await click('.leitstand-nav a[href$="/edit"]');await click('.leitstand-nav a[href$="/accounting"]');
 await check('Later GUID-less reversal readback does not subtract the cancellation twice',`__balance('Gezahlt').includes('50,00')&&__balance('Offen').includes('48,00')`);
};
