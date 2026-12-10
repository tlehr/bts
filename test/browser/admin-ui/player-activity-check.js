'use strict';

module.exports = async function({c, open, check, metrics, previews}) {
 await open(1424,940);
 await c.evaluate(`(()=>{
  const person=(id,name,extra={})=>({btp_id:id,name,firstname:name.split(' ')[0],lastname:name.split(' ').slice(1).join(' '),checked_in:false,check_in_per_match:true,...extra});
  const match=structuredClone(curt.matches.find(m=>m._id==='match-45'));
  match.setup.teams=[{players:[person(99001,'Aktuell Spielend',{now_playing_on_court:'CH_10'}),person(99002,'Aktuell Tablet',{now_tablet_on_court:'CH_10'})]},
   {players:[person(99003,'Wartet Tablet'),person(99004,'Freier Spieler')]}];
  crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:match._id,match}});
  const active=structuredClone(curt.matches.find(m=>m._id==='match-44'));
  active.setup.court_id='CH_10';
  active.setup.tabletoperators=[person(99002,'Aktuell Tablet')];
  crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:active._id,match:active}});
  crouting.on_change({ctype:'tabletoperator_add',tournament_key:'preview',val:{tabletoperator:{_id:'activity-waiting',court:null,played_on_court:'CH_10',tabletoperator:[person(99003,'Wartet Tablet')]}}});
  window.__activityQA={row:document.querySelector('tr[data-match_id="match-45"]')};
  __activityQA.player=id=>__activityQA.row.querySelector('.player[data-btp_id="'+id+'"]');
 })()`);
 await check('Yellow players use the same court graphic, font and separation as red tablet operators',`(()=>{
  const a=__activityQA.player(99001),b=__activityQA.player(99002),court=a.querySelector('.ls-resource-court'),tablet=b.querySelector('.ls-resource-court');
  if(!a.classList.contains('now_playing')||!b.classList.contains('not_checked_in')||!court||!tablet)return false;
  const x=getComputedStyle(court),y=getComputedStyle(tablet),parent=getComputedStyle(court.parentElement),other=getComputedStyle(tablet.parentElement);
  return court.textContent==='10'&&tablet.textContent==='10'&&['fontSize','fontWeight','width','height','backgroundImage','color','textShadow'].every(key=>x[key]===y[key])&&parent.borderLeftWidth===other.borderLeftWidth&&parent.paddingLeft===other.paddingLeft&&a.querySelector('.court').title==='Spielt auf Feld 10';
 })()`);
 await check('Waiting shows tablet and clock icons without the source court number',`(()=>{
  const player=__activityQA.player(99003),hint=player.querySelector('.tabletoperator_waiting_inline');
  return hint&&hint.querySelectorAll('svg').length===1&&hint.querySelector('svg rect')&&hint.querySelector('svg circle')&&!player.querySelector('.court,.tablet_inline,.ls-resource-court')&&hint.textContent===''&&hint.title==='Wartet auf Tabletbedienung';
 })()`);
 await check('Playing, operating, waiting and free players each have exactly their own activity indicator',`[99001,99002,99003,99004].every((id,index)=>__activityQA.player(id).querySelectorAll('.ls-resource-hint').length===(index===3?0:1))`);
 await c.evaluate(`(()=>{
  const qa=__activityQA;qa.name=qa.player(99001).firstChild;qa.original=qa.player(99001);qa.other=qa.player(99004);
  const match=curt.matches.find(m=>m._id==='match-45'),setup=structuredClone(match.setup);
  setup.teams[0].players[0].now_playing_on_court=false;
  crouting.on_change({ctype:'update_player_status',tournament_key:'preview',val:{match__id:match._id,setup}});
  crouting.on_change({ctype:'tabletoperator_add',tournament_key:'preview',val:{tabletoperator:{_id:'activity-finished',court:null,played_on_court:'CH_10',tabletoperator:[{btp_id:99001}]}}});
 })()`);
 await check('Finishing changes an existing yellow player to waiting without keeping a court badge or replacing the row or name',`(()=>{
  const qa=__activityQA,player=qa.player(99001);
  return player===qa.original&&player.firstChild===qa.name&&qa.row===document.querySelector('tr[data-match_id="match-45"]')&&qa.other===qa.player(99004)&&!player.classList.contains('now_playing')&&!!player.querySelector('.tabletoperator_waiting_inline')&&!player.querySelector('.ls-resource-court,.court,.tablet_inline');
 })()`);
 await c.evaluate(`(()=>{
  const operator={btp_id:99001,name:'Aktuell Spielend'},active=structuredClone(curt.matches.find(m=>m._id==='match-44'));
  crouting.on_change({ctype:'tabletoperator_removed',tournament_key:'preview',val:{tabletoperator:{_id:'activity-finished',court:'CH_10',tabletoperator:[operator]}}});
  active.setup.tabletoperators.push(operator);
  crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:active._id,match:active}});
 })()`);
 await check('Assigning a waiting operator replaces the wait hint with tablet and court only',`(()=>{
  const player=__activityQA.player(99001);
  return player===__activityQA.original&&player.querySelectorAll('.ls-resource-hint').length===1&&player.querySelector('.tablet_inline .ls-resource-court')?.textContent==='10'&&!player.querySelector('.tabletoperator_waiting_inline,.court');
 })()`);
 await c.evaluate(`(()=>{
  const qa=__activityQA;qa.free=qa.player(99004);qa.freeName=qa.free.firstChild;qa.calls=qa.row.querySelector('.call_td');
  qa.patchResource=properties=>{const match=structuredClone(curt.matches.find(m=>m._id==='match-45'));const player=match.setup.teams[1].players[1];delete player.now_playing_on_court;delete player.now_tablet_on_court;Object.assign(player,properties);crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:match._id,match}});};
  qa.patchResource({now_playing_on_court:'CH_7'});
 })()`);
 await check('A full match snapshot patches playing status and attendance locks while retaining names and actions',`(()=>{const qa=__activityQA,p=qa.player(99004);return p===qa.free&&p.firstChild===qa.freeName&&qa.calls===qa.row.querySelector('.call_td')&&p.classList.contains('now_playing')&&p.querySelector('.court .ls-resource-court')?.textContent==='7'&&!p.hasAttribute('data-check-in-action');})()`);
 await c.evaluate('__activityQA.patchResource({now_tablet_on_court:"CH_8"})');
 await check('A stale tablet flag without a current assignment cannot lock attendance or leave a resource badge',`(()=>{const qa=__activityQA,p=qa.player(99004);return p===qa.free&&p.firstChild===qa.freeName&&!p.classList.contains('now_playing')&&!p.querySelector('.ls-resource-hint')&&p.hasAttribute('data-check-in-action');})()`);
 await c.evaluate(`(()=>{const active=structuredClone(curt.matches.find(m=>m._id==='match-44'));active.setup.tabletoperators.push({btp_id:99004,name:'Freier Spieler'});crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:active._id,match:active}});__activityQA.patchResource({now_tablet_on_court:'CH_10'});})()`);
 await check('A full snapshot retains the actual tablet assignment, its court badge and attendance lock',`(()=>{const qa=__activityQA,p=qa.player(99004);return p===qa.free&&p.firstChild===qa.freeName&&!p.querySelector('.court')&&p.querySelector('.tablet_inline .ls-resource-court')?.textContent==='10'&&!p.hasAttribute('data-check-in-action');})()`);
 await c.evaluate(`(()=>{const active=structuredClone(curt.matches.find(m=>m._id==='match-44'));active.setup.tabletoperators=active.setup.tabletoperators.filter(person=>person.btp_id!==99004);crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:active._id,match:active}});__activityQA.patchResource({});})()`);
 await check('Clearing resource flags restores attendance interaction and preserves the player node',`(()=>{const qa=__activityQA,p=qa.player(99004);return p===qa.free&&p.firstChild===qa.freeName&&!p.querySelector('.ls-resource-hint')&&p.hasAttribute('data-check-in-action');})()`);
 await metrics(1050,940);
 await check('Court badges remain legible and identically sized after resizing',`(()=>{
  const hints=[...__activityQA.row.querySelectorAll('.ls-resource-court')];
  return hints.length===2&&hints.every(hint=>{const rect=hint.getBoundingClientRect();return rect.width>=20&&rect.height>=17&&getComputedStyle(hint).fontSize==='12px';});
 })()`);
 await open(390,844);
 await c.evaluate(`curt.matches.push({setup:{state:'scheduled',teams:[{players:[{btp_id:997701,name:'Mara Test'}]}]}})`);
 await c.evaluate(`document.querySelector('tr[data-match_id="match-45"] .ls-match-open').click()`);
 await check('The game opens with the edit tab available', `!!document.querySelector('#ls-match-tab-1')`);
 await c.evaluate(`document.querySelector('#ls-match-tab-1').click()`);
 await c.evaluate(`(()=>{const input=document.querySelector('.match_edit_dialog .tabletoperator_assignment_input');input.scrollIntoView({block:'center'});input.focus();input.click();input.value="Ma";input.dispatchEvent(new Event("input",{bubbles:true}));})()`);
 await check('Search and queue rows align their names beside the combined icon and boxed rank', `(()=>{
  const rank=[...document.querySelectorAll('.tabletoperator_assignment_option .ls-tablet-queue-position')].find(node=>node.textContent==='2');
  if(!rank)return false;
  const icon=rank.parentElement, label=icon.closest('[role=option]').querySelector('.tabletoperator_assignment_label');
  const labels=[...icon.closest('[role=listbox]').querySelectorAll('.tabletoperator_assignment_label')];
  if (!labels.some(node=>node.previousElementSibling.childElementCount===0)) return false;
  if (!labels.every(node=>Math.abs(node.getBoundingClientRect().left-label.getBoundingClientRect().left)<0.1)) return false;
  return !!icon.querySelector('svg:first-child rect') && icon.querySelectorAll('svg').length===1 && !!icon.querySelector('svg circle') && getComputedStyle(rank).borderTopWidth==='1px'
   && icon.getAttribute('aria-label')==='Tabletwarteliste · Platz 2'
   && rank.getBoundingClientRect().right<=label.getBoundingClientRect().left && label.clientWidth>0;
 })()`);
 await c.evaluate(`[...document.querySelectorAll('.tabletoperator_assignment_option')].find(row=>row.querySelector('.ls-tablet-queue-position')?.textContent==='2').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}))`);
 await check('The selected queue rank leaves room for the name on mobile', `(()=>{
  const input=document.querySelector('.tabletoperator_assignment_input'),rank=input.parentElement.querySelector('.ls-tablet-queue-position');
  const box=input.getBoundingClientRect(),start=box.left+parseFloat(getComputedStyle(input).paddingLeft);
  return rank?.textContent==='2' && rank.getBoundingClientRect().right<=start && start<box.right && input.value.length>0;
 })()`);
 console.log(JSON.stringify({checks:13,kind:'player-activity',previews}));
};
