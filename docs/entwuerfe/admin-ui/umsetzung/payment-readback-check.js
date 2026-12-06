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
 await check('GUID-less BTP readback does not restore the cancelled 60 EUR payment','__balance("Gezahlt").includes("38,00")&&__balance("Offen").includes("60,00")');
 await c.evaluate('curt.btp_payments.payments.push({id:8,player_id:"99001",amount:12,payment_type:2,payment_date:"2026-11-28 05:00.100",guid:""})');
 await click('.leitstand-nav a[href$="/edit"]');await click('.leitstand-nav a[href$="/accounting"]');
 await check('Independent external payment remains counted alongside the remaining local payment','__balance("Gezahlt").includes("50,00")&&__balance("Offen").includes("48,00")');
 await c.evaluate(`curt.btp_payments.payments.push(...${JSON.stringify(inverse)}.map((t,i)=>({...t,id:10+i,guid:'',payment_date:'2026-11-28 03:15.631'})))`);
 await click('.leitstand-nav a[href$="/edit"]');await click('.leitstand-nav a[href$="/accounting"]');
 await check('Later GUID-less reversal readback does not subtract the cancellation twice','__balance("Gezahlt").includes("50,00")&&__balance("Offen").includes("48,00")');
 await c.evaluate('curt.btp_payments.payments.push(...curt.btp_payments.payments.filter(p=>p.id===10).flatMap(p=>[{...p,id:40},{...p,id:41}]))');
 await click('.leitstand-nav a[href$="/edit"]');await click('.leitstand-nav a[href$="/accounting"]');
 await check('Repeated GUID-less reversal readbacks belong to their logged cancellation','__balance("Gezahlt").includes("50,00")&&__balance("Offen").includes("48,00")');
 await c.evaluate('curt.accounting_entries.find(e=>e.id==="ball-payment").btp_payment_acknowledged_guids=["BALL-GUID"];curt.btp_payments.payments.push({...curt.btp_payments.payments.find(p=>p.id===7),id:50})');
 await click('.leitstand-nav a[href$="/edit"]');await click('.leitstand-nav a[href$="/accounting"]');
 await check('Repeated acknowledged card readback does not increase the paid total','__balance("Gezahlt").includes("50,00")&&__balance("Offen").includes("48,00")');

 // A cash payment is cancelled and booked again as card. Older senders saved
 // only the final synced state, and BTP returned retry copies without GUIDs.
 const amounts=[30,10,20,20,20,30];
 const original=amounts.map((amount,i)=>({guid:'cash-'+i,player_id:String(99001+i),amount,payment_type:1,payment_date:'2026-11-28T12:19:56.737Z',position_ids:['local:fee-'+(i+1)]}));
 const reversal=original.map((t,i)=>({...t,guid:'cancel-'+i,amount:-t.amount,payment_date:'2026-12-01T00:37:29.864Z',is_cancellation:true}));
 const card=original.map((t,i)=>({...t,guid:'card-'+i,payment_type:3}));
 const correctionEntries=amounts.map((amount,i)=>({...entries[i],amount}));
 correctionEntries.push({...entries[1],id:'extra-fee',amount:10});
 const base={kind:'payment',buyer_type:'club',buyer_id:'club_Stornoverein',buyer_name:'Stornoverein',club:'Stornoverein',btp_payment_sync_status:'synced'};
 const allocation={target_type:'open',amount:130,position_ids:original.flatMap(t=>t.position_ids)};
 correctionEntries.push({...base,id:'cash',amount:130,payment_method:'cash',btp_payment_transfers:original,payment_allocations:[allocation]},
  {...base,id:'cancel',amount:-130,payment_method:'cash',is_cancellation:true,voids_entry_id:'cash',btp_payment_transfers:reversal,original_btp_payment_transfers:original},
  {...base,id:'card',amount:130,payment_method:'card',btp_payment_transfers:card,payment_allocations:[allocation]},
  {...base,id:'extra-card',amount:10,payment_method:'card',btp_payment_transfers:[{...card[1],guid:'extra-card-guid',amount:10,payment_date:'2026-11-29T09:25:17.191Z',position_ids:['local:extra-fee']}],payment_allocations:[{target_type:'open',amount:10,position_ids:['local:extra-fee']}]});
 let nextId=100;
 const imported=correctionEntries.flatMap(e=>e.kind==='payment'?(e.btp_payment_transfers||[]):[]).map(t=>({...t,id:nextId++,guid:'',payment_date:t.is_cancellation?'2026-12-01 01:37:29.864':t.guid==='extra-card-guid'?'2026-11-29 10:25:17.191':'2026-11-28 13:19:56.737'}));
 // Extra positive readbacks: 30 + 10 + 30 + 30 = 100 EUR; extra inverse
 // readbacks must also stay attached to their single logged cancellation.
 imported.push(...[card[0],card[1],card[5],card[5]].map(t=>({...t,id:nextId++,guid:'',payment_date:'2026-11-28 13:19:56.737'})),
  ...[reversal[1],reversal[5],reversal[5]].map(t=>({...t,id:nextId++,guid:'',payment_date:'2026-12-01 01:37:29.864'})));
 await c.evaluate(`curt.accounting_entries=${JSON.stringify(correctionEntries)};curt.btp_payments={payments:${JSON.stringify(imported)}}`);
 await click('.leitstand-nav a[href$="/edit"]');await click('.leitstand-nav a[href$="/accounting"]');
 await check('Cash cancellation and card rebooking count 140 EUR, not 240 EUR with duplicate card readbacks','__balance("Soll").includes("140,00")&&__balance("Gezahlt").includes("140,00")&&__balance("Offen").includes("0,00")');
 await c.evaluate('curt.btp_payments.payments.reverse()');
 await click('.leitstand-nav a[href$="/edit"]');await click('.leitstand-nav a[href$="/accounting"]');
 await check('Reordered BTP readbacks do not change the corrected balance','__balance("Gezahlt").includes("140,00")&&__balance("Offen").includes("0,00")');
 await c.evaluate('curt.btp_payments.payments=[]');
 await click('.leitstand-nav a[href$="/edit"]');await click('.leitstand-nav a[href$="/accounting"]');
 await check('Payments and cancellation stay correct before any BTP readback','__balance("Gezahlt").includes("140,00")&&__balance("Offen").includes("0,00")');
 await c.evaluate('curt.btp_payments.payments=[{id:500,player_id:"99001",amount:10,payment_type:3,payment_date:"2026-11-29 10:30:00.123",guid:""}]');
 await click('.leitstand-nav a[href$="/edit"]');await click('.leitstand-nav a[href$="/accounting"]');
 await check('Independent payment for the same player is counted before local readbacks arrive','__balance("Gezahlt").includes("150,00")&&__balance("Offen").includes("-10,00")');
 await c.evaluate('curt.accounting_entries.find(e=>e.id==="card").btp_payment_sync_status="uncertain"');
 await click('.leitstand-nav a[href$="/edit"]');await click('.leitstand-nav a[href$="/accounting"]');
 await c.evaluate('[...document.querySelectorAll(".accounting_tree_row")].find(row=>row.textContent.includes("Stornoverein")).querySelector(".registration_accounting_button").click()');
 await check('Uncertain BTP delivery is visible in payment history','document.querySelector(".registration_payment_sync_notice")?.textContent.includes("kein automatischer Neuversand")');
};
