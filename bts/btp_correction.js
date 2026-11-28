'use strict';
const crypto = require('crypto');
const {deepCopy} = require('nedb/lib/model');
const fields = ['setup','network_score','presses','team1_won','btp_winner','score_status','btp_needsync','btp_participant_conflict'];
function revision(match) {
 return crypto.createHash('sha256').update(JSON.stringify(fields.map(field => match[field] ?? null))).digest('hex');
}
function preview(match) {
 if (!match?.btp_participant_conflict) throw new Error('Kein offener BTP-Teilnehmerkonflikt. Bitte zuerst BTP synchronisieren.');
 return {token: revision(match), match_id: match._id, match_num: match.setup.match_num,
  current: (match.setup.teams || []).map(team => (team.players || []).map(p => p.name || [p.firstname,p.lastname].filter(Boolean).join(' ') || String(p.btp_id))),
  received: match.btp_participant_conflict.received, received_names: match.btp_participant_conflict.received_names, remote_result: match.btp_participant_conflict.remote_result, score: match.network_score || [],
  on_court: match.setup.now_on_court === true, preparation: match.setup.state === 'preparation'};
}
async function request(app,key,id,token) {
 const current = await app.db.matches.findOne_async({_id:id,tournament_key:key});
 const view = preview(current);
 if (!token) return view;
 if (token !== view.token) throw new Error('Das Spiel wurde inzwischen geändert. Bitte die Korrektur erneut prüfen.');
 const approval = {token,received: view.received,at: new Date(app.clock?.now_ms?.() ?? Date.now()).toISOString()};
 const query = require('./btp_result_sync').version_query(current,key);
 const version = query.$where; query.$where = function() { return version.call(this) && revision(this) === token; };
 const [count] = await app.db.matches.update_async(query,
  {$set:{btp_correction_approval:approval}},{});
 if (count !== 1) throw new Error('Das Spiel wurde inzwischen geändert. Bitte erneut prüfen.');
 return {pending:true};
}
function reset(current) {
 const next = deepCopy(current);
 const archived = Object.fromEntries(fields.map(field => [field,deepCopy(current[field])]));
 next.btp_correction_history = [...(current.btp_correction_history || []),{...archived,at:current.btp_correction_approval.at}];
 next.btp_correction_hold = true;
 next.btp_needsync = false;
 next.btp_call_pending = false;
 next.presses = [];
 next.score_status = 'normal';
 next.btp_score_status = 0;
 next.forward_loser = false;
 for (const key of ['network_score','team1_won','btp_winner','score_status_network_score','end_ts','duration_ms',
  'tabletoperator_finish_ts','no_match_losing_team','btp_participant_conflict','btp_correction_approval','btp_correction_notice',
  'network_team1_left','network_team1_serving','network_teams_player1_even','shuttle_count']) delete next[key];
 Object.assign(next.setup,{state:'scheduled',now_on_court:false,highlight:0,preparation_call_deferred:true});
 for (const key of ['court_id','called_timestamp','preparation_call_timestamp','end_ts','tabletoperators',
  'warmup','warmup_start','warmup_ready','needs_preparation_successor','needs_preparation_successor_ts']) delete next.setup[key];
 return next;
}
async function release(app,key,previous) {
 const admin = require('./admin');
 const courts = await app.db.courts.find_async({tournament_key:key,match_id:previous._id});
 const released_courts = new Set();
 for (const court of courts) {
  const [count] = await app.db.courts.update_async({_id:court._id,match_id:previous._id},{$set:{match_id:null}},{});
  if (count !== 1) continue;
  released_courts.add(court._id);
  admin.notify_change(app,key,'court_changed',{...court,court_id:court._id,match_id:null});
  if (court.btp_id) require('./btp_manager').update_courts(app,key,[{...court,btp_match_id:0}]);
  const effects = require('./btp_sync_effects');
  if (!effects.capture(app, real => require('./bupws').handle_score_change(real,key,court._id),{matches:[previous._id]},
   {target:'bupws',method:'handle_score_change',args:[key,court._id]})) require('./bupws').handle_score_change(app,key,court._id);
 }
 const assignments = await app.db.tabletoperators.find_async({tournament_key:key,court:previous.setup.court_id || '__none__'});
 for (const entry of assignments) {
  if (entry.assigned_match_id && entry.assigned_match_id !== previous._id) continue;
  if (!entry.assigned_match_id && !released_courts.has(entry.court)) continue;
  const [,updated] = await app.db.tabletoperators.update_async({_id:entry._id,court:entry.court,$where:function(){return require('util').isDeepStrictEqual(this,entry);}},
   {$set:{court:null,end_ts:null},$unset:{assigned_match_id:true}},{returnUpdatedDocs:true});
  if (updated) admin.notify_change(app,key,'tabletoperator_add',{tabletoperator:updated});
 }
 require('./match_utils').queue_reconcile_player_court_flags(app,key);
}
module.exports = {revision,preview,request,reset,release};
