'use strict';
const assert=require('assert');
const matches=require('../static/js/registration_status_identity');
describe('Registration status tournament identity',()=>{
 const tournament={tguid:'current'},entry={stage_entry_id:12,entry_id:5},player={btp_id:7,name:'Aslan Altmisoglu'};
 const status={player_id:'7',player_name:'Aslan Altmisoglu',stage_entry_id:'12',entry_id:'5',event_name:'MX B'};
 it('accepts a matching current or legacy registration',()=>{
  assert(matches(status,tournament,entry,player,'MX B'));
  assert(matches({...status,tournament_guid:'current'},tournament,entry,player,'MX B'));
 });
 it('rejects reused player IDs with a different name or old discipline',()=>{
  assert(!matches({...status,player_name:'Other Player'},tournament,entry,player,'MX B'));
  assert(!matches({...status,event_name:'MX U19'},tournament,entry,player,'MX B'));
  assert(!matches({...status,entry_id:'9'},tournament,entry,player,'MX B'));
 });
 it('rejects a different tournament even when all identifiers and names match',()=>{
  assert(!matches({...status,tournament_guid:'previous'},tournament,entry,player,'MX B'));
 });
 it('does not fall back to a shared name when player IDs differ',()=>{
  assert(!matches({...status,player_id:'9'},tournament,entry,player,'MX B'));
 });
});
