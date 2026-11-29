'use strict';
const assert=require('assert');
module.exports=async function({c,open,check,nativeDrag,delay,arrangement,rotationColumnsFit}) {
  await open();
  await c.evaluate(`window.__rotationModeBefore={mode:curt.official_rotation_mode,selected:curt.official_rotation_selected_mode};
    window.__rotationModeEmit=(field,value)=>crouting.on_change({ctype:'prop_changed',tournament_key:curt.key,val:{field,value}});`);
  for (const mode of ['umpire_only', 'disabled']) {
    await c.evaluate(`__rotationModeEmit('official_rotation_selected_mode','umpire_only');__rotationModeEmit('official_rotation_mode',${JSON.stringify(mode)});`);
    await check('Nur Schiedsrichter: eine Spalte ohne Rollenwechsel, Modus '+mode,`(()=>{
      const host=document.querySelector('.official_rotation_compact');
      const columns=host.querySelectorAll('.official_queue_column');
      const trails=[...host.querySelectorAll('.official_card_trail')];
      const lists=cumpires.rotation_lists(curt);
      return columns.length===1&&columns[0].dataset.nextRole==='umpire'&&
        !host.querySelector('[data-official-list="service_judge_wait"]')&&
        trails.length>0&&trails.every(node=>getComputedStyle(node).display==='none')&&
        lists.waiting.service_judge.length===0&&lists.waiting.umpire.every(person=>host.querySelector('[data-official-id="'+person._id+'"]'));
    })()`);
    await c.evaluate(`__rotationModeEmit('official_rotation_selected_mode','umpire_and_service_judge');__rotationModeEmit('official_rotation_mode',${JSON.stringify(mode === 'disabled' ? 'disabled' : 'umpire_and_service_judge')});`);
    await check('Beide Rollen: zwei Spalten mit Rollenwechsel, Modus '+mode,`${rotationColumnsFit}&&[...document.querySelectorAll('.official_rotation_compact .official_card_trail')].every(node=>getComputedStyle(node).display!=='none')`);
  }
  await c.evaluate(`__rotationModeEmit('official_rotation_selected_mode',__rotationModeBefore.selected);__rotationModeEmit('official_rotation_mode',__rotationModeBefore.mode);`);
  await c.evaluate(`localStorage.setItem('bts-admin-card-layout-v1',JSON.stringify({top:['operators','announcement','device','automation'],sidebar:[]}))`);
  await open();
  assert.deepEqual(await arrangement(),{top:['operators','announcement','device','automation','rotation','tablets','logs'],sidebar:[]});
  await check('Gespeicherte Anordnung der vier bisherigen Kacheln bleibt erhalten und ergänzt Rotation einmal',`document.querySelectorAll('[data-board-card="rotation"]').length===1`);
  await c.evaluate(`window.__rotationOfficials=structuredClone(curt.umpires);window.__rotationContainer=document.querySelector('.umpire_container');crouting.on_change({ctype:'umpires_changed',tournament_key:'preview',val:{all_umpires:[]}})`);
  await check('Leere Rotation zeigt nur Warteliste und manuelle Pause mit erreichbaren Ablageflächen',`document.querySelectorAll('.official_rotation_compact>.official_section_body').length===2&&!document.querySelector('.official_rotation_compact .official_card_skin')&&document.querySelectorAll('.official_rotation_compact .official_card_drop:only-child').length===3&&document.querySelector('.umpire_container')===window.__rotationContainer`);
  await c.evaluate(`crouting.on_change({ctype:'umpires_changed',tournament_key:'preview',val:{all_umpires:structuredClone(window.__rotationOfficials)}});window.__rotationHadTimer=!!document.querySelector('[data-rotation-section="waiting"] [data-official-id="official-1"] .timer');crouting.on_change({ctype:'umpire_updated',tournament_key:'preview',val:{...window.__rotationOfficials[0],status:'oncourt',umpire_on_court:'CH_4',court_id:'CH_4'}})`);
  await check('Native Offiziellenänderungen entfernen Feld- und Vorbereitungszuordnungen aus der kompakten Rotation',`(()=>{const container=document.querySelector('[data-board-card="rotation"] .umpire_container');return container===window.__rotationContainer&&window.__rotationHadTimer&&container.querySelectorAll('.official_card_skin').length===3&&!container.querySelector('[data-official-id="official-1"],[data-official-id="official-2"],[data-official-id="official-3"]')&&!container.querySelector('.court')&&container.querySelectorAll('.official_section_body').length===2})()`);
  await c.evaluate(`crouting.on_change({ctype:'umpires_changed',tournament_key:'preview',val:{all_umpires:structuredClone(window.__rotationOfficials)}})`);
  await check('Automatische Ruhezeit steht mit laufender Uhr in der Warteliste, manuelle Pause im gemeinsamen Bereich',`!!document.querySelector('[data-rotation-section="waiting"] [data-official-id="official-1"] .timer')&&!document.querySelector('[data-rotation-section="unavailable"] [data-official-id="official-1"]')&&!!document.querySelector('[data-rotation-section="unavailable"] [data-official-id="official-6"]')`);
  await check('Rotationskarten verwenden dieselben Schiedsrichter- und Höhenmessgerät-Symbole wie die Spiele',`['umpire','service_judge'].every(role=>document.querySelector('.official_rotation_compact .official_card_icon.'+role+' .ico')?.innerHTML===document.querySelector('tr[data-match_id="match-45"] .'+role+'.ls-role-icon .ico')?.innerHTML)`);
  await check('Nächste Rollen stehen in getrennten beschrifteten Spalten nebeneinander',`${rotationColumnsFit}&&!!document.querySelector('[data-next-role="umpire"] [data-official-id="official-4"]')&&!!document.querySelector('[data-next-role="service_judge"] [data-official-id="official-5"]')`);
  await c.evaluate(`window.__rotationDropRest=document.querySelector('[data-official-list="service_judge_wait"]>.official_card_drop_terminal').getBoundingClientRect().height`);
  await nativeDrag('[data-official-id="official-4"] .official_card_name','[data-official-list="service_judge_wait"]>.official_card_drop_terminal',{
   settle:160,
   beforeHover:()=>check('Gültige Rotations-Dropzonen wachsen beim Ziehen und halten den sichtbaren Drag-Ursprung in Kartengröße',`(()=>{const target=document.querySelector('[data-official-list="service_judge_wait"]>.official_card_drop_terminal'),source=document.querySelector('[data-official-id="official-4"]');window.__rotationDropActive=target.getBoundingClientRect().height;return target.classList.contains('official_card_drop_active')&&window.__rotationDropActive>window.__rotationDropRest&&source.getBoundingClientRect().height===24&&getComputedStyle(source.querySelector('.official_card_name')).visibility==='visible'})()`),
   verify:point=>check('Beim Hover wächst die Rotations-Dropzone weiter und bleibt unter dem Mauszeiger',`(()=>{const target=document.querySelector('[data-official-list="service_judge_wait"]>.official_card_drop_terminal');return target.classList.contains('official_card_drop_hover_expand')&&target.getBoundingClientRect().height>window.__rotationDropActive&&target.contains(document.elementFromPoint(${point.x},${point.y}))})()`),
  });
  await delay(160);
  await check('Nach dem Ablegen kehren Rotations-Dropzonen zur kompakten Größe zurück',`!document.querySelector('.official_rotation_compact.officials_drag_active,.official_rotation_compact .official_card_placeholder,.official_rotation_compact .official_card_drop_hover_expand')&&document.querySelector('[data-official-list="service_judge_wait"]>.official_card_drop_terminal').getBoundingClientRect().height===window.__rotationDropRest`);
  await c.evaluate(`crouting.on_change({ctype:'umpire_updated',tournament_key:'preview',val:{...window.__rotationOfficials.find(official=>official._id==='official-4'),umpire_wait:null,service_judge_wait:Date.now()}})`);
  await check('Verschieben zwischen den Rollenspalten setzt die nächste Rolle über die bestehende Wartelistenzuordnung',`window.__writes.some(message=>message.type==='official_list_move'&&message.official_id==='official-4'&&message.to_list==='service_judge_wait')&&!!document.querySelector('[data-next-role="service_judge"] [data-official-id="official-4"]')&&!document.querySelector('[data-next-role="umpire"] [data-official-id="official-4"]')`);
  await c.evaluate(`crouting.on_change({ctype:'umpires_changed',tournament_key:'preview',val:{all_umpires:structuredClone(window.__rotationOfficials)}})`);
  await c.evaluate(`window.__rotationMoveCount=window.__writes.filter(message=>message.type==='official_list_move').length`);
  await nativeDrag('[data-official-id="official-1"] .official_card_name','[data-official-list="umpire_wait"]>.official_card_drop_terminal',{
   settle:160,
   verify:()=>check('Eine automatische Ruhezeit vergrößert keine gesperrten Wartelisten-Dropzonen',`!document.querySelector('[data-rotation-section="waiting"] .official_card_drop_active,[data-rotation-section="waiting"] .official_card_drop_hover_expand')&&!!document.querySelector('[data-rotation-section="unavailable"] .official_card_drop_active')`),
  });
  await check('Ziehen innerhalb der Warteliste hebt eine laufende automatische Ruhezeit nicht auf',`window.__writes.filter(message=>message.type==='official_list_move').length===window.__rotationMoveCount&&curt.umpires.find(official=>official._id==='official-1').umpire_pause===window.__rotationOfficials[0].umpire_pause`);
  await nativeDrag('[data-official-id="official-4"] .official_card_name','[data-rotation-section="unavailable"] .official_card_drop_terminal',{settle:160});
  await check('Manuelles Ablegen in Pause verwendet die vorhandene serverseitige Listenzuordnung',`window.__writes.some(message=>message.type==='official_list_move'&&message.official_id==='official-4'&&message.to_list==='umpire_pause'&&message.ordered_official_ids.includes('official-6'))`);
  await c.evaluate(`crouting.on_change({ctype:'umpire_updated',tournament_key:'preview',val:{...window.__rotationOfficials.find(official=>official._id==='official-4'),umpire_wait:null,umpire_manual_pause:Date.now()}})`);
  await check('Bestätigte manuelle Pause wechselt den Bereich und lässt die automatische Ruhezeit unverändert',`!!document.querySelector('[data-rotation-section="unavailable"] [data-official-id="official-4"]')&&!document.querySelector('[data-rotation-section="waiting"] [data-official-id="official-4"]')&&curt.umpires.find(official=>official._id==='official-1').umpire_pause===window.__rotationOfficials[0].umpire_pause`);
  await nativeDrag('[data-official-id="official-4"] .official_card_name','[data-official-list="umpire_wait"]>.official_card_drop_terminal',{settle:160});
  await check('Rückkehr aus manueller Pause verwendet die passende Warteliste und verändert keine wartenden Pausentimer',`(()=>{const move=window.__writes.filter(message=>message.type==='official_list_move'&&message.official_id==='official-4').at(-1);return move.to_list==='umpire_wait'&&!move.ordered_official_ids.includes('official-1')})()`);
  await c.evaluate(`window.__rotationWriteCount=window.__writes.length;crouting.on_change({ctype:'umpire_updated',tournament_key:'preview',val:{...window.__rotationOfficials[0],umpire_pause:null,umpire_wait:Date.now(),status:'ready'}})`);
  await check('Serverseitiger Ablauf entfernt die Ruhezeituhr und behält den Offiziellen ohne eigenen Aufruf in der Warteliste',`!!document.querySelector('[data-rotation-section="waiting"] [data-official-id="official-1"]')&&!document.querySelector('[data-official-id="official-1"] .timer')&&window.__writes.length===window.__rotationWriteCount`);
  await c.evaluate(`crouting.on_change({ctype:'umpires_changed',tournament_key:'preview',val:{all_umpires:structuredClone(window.__rotationOfficials).filter(official=>official._id==='official-6')}})`);
  await nativeDrag('[data-official-id="official-6"] .official_card_name','[data-official-list="umpire_wait"]>.official_card_drop_terminal',{
   settle:160,
   verify:point=>check('Auch eine leere Rollenwarteliste vergrößert ihr Ablageziel beim Hover und bleibt erreichbar',`(()=>{const target=document.querySelector('[data-official-list="umpire_wait"]>.official_card_drop_terminal');return target.matches(':only-child')&&target.classList.contains('official_card_drop_hover_expand')&&target.getBoundingClientRect().height===32&&target.contains(document.elementFromPoint(${point.x},${point.y}))})()`),
  });
  await check('Ablegen in die gewachsene leere Warteliste sendet die richtige Zuordnung',`(()=>{const move=window.__writes.filter(message=>message.type==='official_list_move'&&message.official_id==='official-6').at(-1);return move.to_list==='umpire_wait'&&JSON.stringify(move.ordered_official_ids)===JSON.stringify(['official-6'])})()`);
  await c.evaluate(`crouting.on_change({ctype:'umpires_changed',tournament_key:'preview',val:{all_umpires:structuredClone(window.__rotationOfficials).filter(official=>official._id!=='official-1').map(official=>official._id==='official-5'?{...official,service_judge_wait:null,umpire_wait:Date.now()}:official)}})`);
  await nativeDrag('[data-official-id="official-5"] .official_card_name','[data-official-list="umpire_wait"]>.official_card_drop:first-child',{
   settle:160,
   verify:point=>check('Eine innere Einfügezone wächst auf Kartengröße, während die Endzone wieder kleiner wird',`(()=>{const stack=document.querySelector('[data-official-list="umpire_wait"]'),target=stack.firstElementChild,terminal=stack.lastElementChild;return target.classList.contains('official_card_drop_hover_expand')&&target.getBoundingClientRect().height===24&&terminal.getBoundingClientRect().height===8&&target.contains(document.elementFromPoint(${point.x},${point.y}))})()`),
  });
  await check('Die gewachsene Einfügezone sendet die tatsächliche neue Reihenfolge',`(()=>{const move=window.__writes.filter(message=>message.type==='official_list_move'&&message.official_id==='official-5').at(-1);return move.to_list==='umpire_wait'&&JSON.stringify(move.ordered_official_ids)===JSON.stringify(['official-5','official-4'])})()`);
  await c.evaluate(`window.__rotationCancelWrites=window.__writes.length`);
  await nativeDrag('[data-official-id="official-4"] .official_card_name','[data-official-list="umpire_wait"]>.official_card_drop_terminal',{settle:160,cancel:true});
  await delay(160);
  await check('Abbruch stellt die kompakten Dropzonen ohne Schreibaktion wieder her',`window.__writes.length===window.__rotationCancelWrites&&!document.querySelector('.official_rotation_compact.officials_drag_active,.official_rotation_compact .official_card_placeholder,.official_rotation_compact .official_card_drop_hover_expand')&&document.querySelector('[data-official-list="umpire_wait"]>.official_card_drop_terminal').getBoundingClientRect().height===4`);
  await c.evaluate(`crouting.on_change({ctype:'umpires_changed',tournament_key:'preview',val:{all_umpires:structuredClone(window.__rotationOfficials)}})`);
};
