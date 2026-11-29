'use strict';
const assert = require('assert');
const csv = require('../static/js/ccsvexport');
const schema = require('../static/js/certificate_placements');
const database = require('../bts/database');
const admin = require('../bts/admin');
const team = name => ({players:[{name,btp_id:name}]});
const fixture = (event_name='HE O40+45') => [
 {team1_won:true, setup:{event_name,match_name:'Finale',teams:[team('Anton'),team('Bert')]}},
 {team1_won:true, setup:{event_name,match_name:'3/4',teams:[team('Claus'),team('Dirk')]}},
];
function edits(matches, order) {
 const event_name=matches[0].setup.event_name, entries=csv.get_certificate_placement_entries(matches,event_name);
 return order.map((name,index)=>({event_name,key:entries.find(entry=>entry.name===name).key,place:index+1}));
}
describe('Independent certificate placement corrections and age assignments',function() {
 it('corrects only certificate ranks and can restore the automatic ordering',function() {
  const matches=fixture(), before=JSON.stringify(matches), value=edits(matches,['Claus','Anton','Bert','Dirk']);
  const tournament={certificate_placement_overrides:value};
  assert.strictEqual(schema.validate(value),'');
  assert.deepStrictEqual(csv.build_certificate_rows(matches,tournament).sort((a,b)=>a.place-b.place).map(row=>[row.spieler_1,row.place,row.ak]),[
   ['Claus',1,'O40+45'],['Anton',2,'O40+45'],['Bert',3,'O40+45'],['Dirk',4,'O40+45'],
  ]);
  assert.strictEqual(JSON.stringify(matches),before);
  assert.deepStrictEqual(csv.build_certificate_rows(matches,{certificate_placement_overrides:[]}),csv.build_certificate_rows(matches,{}));
 });
 it('assigns age classes without changing the overall ranking, and combines both when requested',function() {
  const matches=fixture(), before=JSON.stringify(matches), corrected=edits(matches,['Claus','Anton','Bert','Dirk']);
  const manual=csv.get_manual_certificate_entries(matches,{}).map(entry=>({key:entry.key,ak:['Bert','Claus'].includes(entry.name)?'O45':'O40'}));
  const options={certificate_manual_entries:manual};
  const ageOnly=csv.get_manual_certificate_entries(matches,{},options);
  assert.deepStrictEqual(ageOnly.map(entry=>[entry.name,entry.overall_from,entry.place]),[['Anton',1,'1'],['Bert',2,'1'],['Claus',3,'2'],['Dirk',4,'2']]);
  const combined=csv.get_manual_certificate_entries(matches,{certificate_placement_overrides:corrected},options);
  assert.deepStrictEqual(combined.map(entry=>[entry.name,entry.overall_from,entry.ak,entry.place]),[['Claus',1,'O45','1'],['Anton',2,'O40','1'],['Bert',3,'O45','2'],['Dirk',4,'O40','2']]);
  assert(combined.every(entry=>entry.overall_corrected));
  const rows=csv.build_certificate_rows(matches,{certificate_placement_overrides:corrected},{...options,manual_certificates:true,selected_certificate_keys:new Set(combined.map(entry=>entry.key))});
  assert.deepStrictEqual(rows.find(row=>row.spieler_1==='Claus').place,1);assert.deepStrictEqual(rows.find(row=>row.spieler_1==='Bert').place,2);
  assert.strictEqual(JSON.stringify(matches),before);assert.deepStrictEqual(options.certificate_manual_entries,manual);
 });
 it('combines automatic age splits with corrected overall ranks before renumbering the age classes',function() {
  const matches=fixture(), years={Anton:1984,Bert:1976,Claus:1978,Dirk:1983};
  matches.forEach(match=>{match.setup.scheduled_date='2026-11-28';match.setup.teams.forEach(team=>{team.players[0].birth_year=years[team.players[0].name];});});
  const tournament={certificate_age_class_splits:{'HE O40+45':['O45']}};
  const options={max_place:2,selected_certificate_keys:new Set(['HE O40+45::age:O45'])};
  const ranks=value=>csv.build_certificate_rows(matches,value,options).sort((a,b)=>a.place-b.place).map(row=>[row.spieler_1,row.place,row.ak]);
  assert.deepStrictEqual(ranks(tournament),[['Bert',1,'O45'],['Claus',2,'O45']]);
  tournament.certificate_placement_overrides=edits(matches,['Claus','Anton','Bert','Dirk']);
  assert.deepStrictEqual(ranks(tournament),[['Claus',1,'O45'],['Bert',2,'O45']]);
  const child=csv.get_certificate_event_options(matches,{tournament,include_age_class_splits:true,max_place:2}).find(entry=>entry.is_age_class_split);
  assert(child.corrected_places.length);assert(csv.event_is_complete_for_max_place(child,2));
 });
 it('requires explicit corrections for uncertain places and keeps later places blocked',function() {
  const matches=fixture('HE');
  for(let place=5;place<18;place+=2)matches.push({team1_won:true,setup:{event_name:'HE',match_name:place+'/'+(place+1),teams:[team('Spieler '+place),team('Spieler '+(place+1))]}});
  matches.push({_id:'open',setup:{event_name:'HE',match_name:'13/16',match_num:68,state:'finished',stage_name:'Hauptfeld',teams:[team('Spieler 13'),team('Spieler 16')]}});
  const names=csv.get_certificate_placement_entries(matches,'HE').filter(entry=>entry.place<=13).sort((a,b)=>a.place-b.place).map(entry=>entry.name);
  const value=edits(matches,names), [uncorrected]=csv.get_certificate_event_options(matches);
  const [corrected]=csv.get_certificate_event_options(matches,{tournament:{certificate_placement_overrides:value}});
  assert.strictEqual(csv.event_is_complete_for_max_place(uncorrected,13),false);
  assert.strictEqual(csv.event_is_complete_for_max_place(corrected,13),true);assert.strictEqual(csv.event_is_complete_for_max_place(corrected,14),false);
  assert.deepStrictEqual(corrected.pending_place_ranges,[{place_from:14,place_to:16,label:'13/16'}]);
  const issues=csv.get_certificate_placement_issues(matches,uncorrected,13);
  assert.strictEqual(issues.length,1);assert.strictEqual(issues[0].match_num,68);assert.deepStrictEqual(issues[0].teams,['Spieler 13','Spieler 16']);assert.match(issues[0].reason,/beendet.*kein Sieger/);
  assert.deepStrictEqual(csv.get_certificate_placement_issues(matches,corrected,13),[]);
 });
 it('does not accept removed participants or apply corrections to another discipline',function() {
  const matches=fixture('HE'), foreign=edits(fixture('DE'),['Bert']);
  const [event]=csv.get_certificate_event_options(matches,{tournament:{certificate_placement_overrides:foreign}});
  assert(!event.corrected_places);
  const stale=edits(matches,['Claus']);matches[1].setup.teams[0]=team('Neu');
  assert(!csv.get_certificate_placement_entries(matches,'HE',{certificate_placement_overrides:stale}).some(entry=>entry.corrected));
 });
 it('deduplicates reversed doubles and preserves both partners in corrected certificates',function() {
  const matches=fixture('HD O40');matches.forEach(match=>match.setup.teams.forEach(value=>value.players.push({name:value.players[0].name+' Partner'})));
  matches.push({...matches[0],setup:{...matches[0].setup,event_name:'HD O40 - Gruppe A',teams:matches[0].setup.teams.map(value=>({players:[...value.players].reverse()}))}});
  const entries=csv.get_certificate_placement_entries(matches,'HD O40');assert.strictEqual(entries.length,4);
  const value=[{event_name:'HD O40',key:entries[1].key,place:1},{event_name:'HD O40',key:entries[0].key,place:2}];
  const rows=csv.build_certificate_rows(matches,{certificate_placement_overrides:value});
  assert.strictEqual(rows.find(row=>row.place===1).spieler_1,'Bert');assert.strictEqual(rows.find(row=>row.place===1).spieler_2,'Bert Partner');
 });
 it('rejects invalid, duplicate and inconsistent assignments',function() {
  const valid=edits(fixture(),['Anton','Bert']);
  for(const value of [null,{},[{...valid[0],place:0}],[{...valid[0],place:1.5}],[{...valid[0],place:'1'}],[{...valid[0],key:'manual:invalid'}],[valid[0],valid[0]],[valid[0],{...valid[1],place:1}],[{...valid[0],event_name:'DE'}]])assert(schema.validate(value));
 });
 for(const handler of ['handle_tournament_edit_props','handle_tournament_edit_prop']) {
  it('persists only ranking corrections independently of age assignments through '+handler,async function() {
   const db=await database.init_test();await new Promise((resolve,reject)=>db.tournaments.insert({key:'test',certificate_manual_entries:[{key:'manual:old',ak:'O45'}]},error=>error?reject(error):resolve()));
   const value=edits(fixture(),['Claus','Anton','Bert','Dirk']);
   const msg={key:'test',...(handler.endsWith('_props')?{props:{certificate_placement_overrides:value}}:{field:'certificate_placement_overrides',value})};
   await new Promise((resolve,reject)=>admin[handler]({db},{respond(_msg,error){error?reject(error):resolve();}},msg));
   const tournament=await db.tournaments.findOne_async({key:'test'});assert.deepStrictEqual(tournament.certificate_placement_overrides,value);assert.deepStrictEqual(tournament.certificate_manual_entries,[{key:'manual:old',ak:'O45'}]);
  });
  it('rejects bad ranking corrections before accessing the database through '+handler,function() {
   const value=[{event_name:'HE',key:'manual:bad',place:1}];let error;
   admin[handler]({db:{tournaments:{findOne(){throw Error('Unexpected database access');}}}},{respond(_msg,err){error=err;}},{key:'test',...(handler.endsWith('_props')?{props:{certificate_placement_overrides:value}}:{field:'certificate_placement_overrides',value})});
   assert(error);
  });
 }
});
