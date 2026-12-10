'use strict';

const {cmp_scheduled_match_order} = require('./match_automation');
const qrCode = require('./admin_response/qrcode_cache');
const views = new Set(['upcoming', 'current_matches', 'next_matches', 'self_check_in']);
const subscriptions = new WeakMap();

function pick(source, keys) {
	return Object.fromEntries(keys.filter(key => source?.[key] !== undefined).map(key => [key, source[key]]));
}

function person(source) {
	return pick(source, ['name','btp_id','firstname','lastname','surname','checked_in','nationality','now_playing_on_court','now_tablet_on_court']);
}

/** Select only the fields used by the public scoreboards and check-in tiles. */
function publicMatch(match, showScore) {
	const setup = match.setup;
	const publicSetup = pick(setup, ['is_match','match_num','scheduled_date','scheduled_time_str','court_id','location_id',
		'state','event_name','preparation_call_timestamp','now_on_court','highlight','links','scoring_format']);
	const draws = (match.btp_match_ids || []).map(id => pick(id,['planning','draw']));
	publicSetup.teams = (setup.teams || []).map(team => ({
		...pick(team,['entry_status']),
		players:(team.players || []).map(player => {
			const shown = person(player);
			if (player.entries) shown.entries = pick(player.entries,draws.map(id => id.draw));
			return shown;
		}),
	}));
	for (const role of ['umpire','service_judge']) if (setup[role]) publicSetup[role] = person(setup[role]);
	if (setup.tabletoperators) publicSetup.tabletoperators = setup.tabletoperators.map(person);
	const result = {...pick(match, ['_id','btp_id','match_order']), setup:publicSetup};
	if (draws.length) result.btp_match_ids = draws;
	if (showScore) Object.assign(result,pick(match,['network_score','score_status','score_status_network_score']));
	return result;
}

function visibleAt(locations, selected, id, selectedId) {
	const location = locations.find(location => location._id === id);
	return !location || (selectedId ? location._id === selectedId : !selected || location.name === selected);
}

/** Collect the planning references needed for unresolved teams, including placement draws. */
function dependencies(unresolved, candidates) {
	const sources = new Set(), numbers = new Set(), ids = new Set(), incoming = new Set();
	const pairKey = links => JSON.stringify([links.from1,links.from2]);
	const pairs = new Set();
	for (const match of unresolved) {
		const links = match.setup.links;
		for (const side of ['from1','from2']) {
			if (links[side] != null) sources.add(String(links[side]));
			const number = /#(\d+)/.exec(links[side+'_link'] || '');
			if (number) numbers.add(Number(number[1]));
		}
	}
	for (const match of candidates) {
		const planning = match.btp_match_ids?.[0]?.planning;
		const links = match.setup?.links;
		if (numbers.has(Number(match.setup?.match_num)) || sources.has(String(planning))) {
			ids.add(match._id);
			if (links && !match.setup.is_match) pairs.add(pairKey(links));
		}
		if (links && [links.winner_to,links.loser_to].some(id => id != null && sources.has(String(id)))) {
			ids.add(match._id);
			if (planning != null) incoming.add(String(planning));
		}
	}
	return candidates.filter(match => {
		const links = match.setup?.links;
		return ids.has(match._id) || (links && (pairs.has(pairKey(links)) ||
			[links.from1,links.from2].some(id => id != null && incoming.has(String(id)))));
	}).map(match => ({_id:match._id,setup:match.setup,btp_match_ids:(match.btp_match_ids || []).slice(0,1).map(id => pick(id,['planning']))}));
}

async function snapshot(group) {
	const {app,key,view,location} = group;
	const db = app.db, query = {tournament_key:key};
	const courtFields = {num:1,location_id:1,match_id:1};
	if (view === 'upcoming' || view === 'current_matches') courtFields.is_active = 1;
	const [tournament,locations,courts,matches,queue] = await Promise.all([
		db.tournaments.findOne_async({key}, {key:1,displaysettings_general_tablet:1,language:1,is_nation_competition:1,upcoming_matches_max_count:1,
			upcoming_matches_animation_speed:1,upcoming_matches_animation_pause:1,self_check_in_called_overlay_duration_ms:1,
			ticker_enabled:1,ticker_url:1,'btp_settings.tournament_urn':1,tguid:1}),
		db.locations.find_async(query,{name:1,preparation_addition:1}),
		db.courts.find_async(query,courtFields),
		db.matches.find_async({...query,'setup.is_match':true,'setup.state':{$ne:'finished'},score_status:{$ne:'no_match'}},
			{setup:1,btp_id:1,btp_match_ids:1,match_order:1,network_score:1,score_status:1,score_status_network_score:1,team1_won:1}),
		db.tabletoperators.find_async({...query,court:null}),
	]);
	if (!tournament) throw new Error('Unbekanntes Turnier');
	const upcoming = view === 'upcoming' || view === 'next_matches';
	const profile = view !== 'self_check_in' && group.profile
		? await db.displaysettings.findOne_async({id:group.profile, devicemode:'display', displaymode_style:view}, {hall_options:1})
		: null;
	const options = profile?.hall_options || {};
	const activeCourts = courts.filter(court => visibleAt(locations,location,court.location_id,group.locationId));
	const courtIds = new Set(activeCourts.map(court => court._id));
	const active = [], next = [];
	for (const match of matches) {
		const setup = match.setup;
		if (typeof match.team1_won === 'boolean') continue;
		if (view === 'self_check_in') {
			if (setup.state === 'preparation' && visibleAt(locations,location,setup.location_id)) active.push(match);
		} else if (setup.court_id && setup.now_on_court) {
			if (view !== 'next_matches' && courtIds.has(setup.court_id)) active.push(match);
		} else if (upcoming && visibleAt(locations,location,setup.location_id,group.locationId)) next.push(match);
	}
	const limit = options.max_count ?? (Number(tournament.upcoming_matches_max_count) || 15);
	const selected = active.concat(next.sort(cmp_scheduled_match_order).slice(0,limit));
	const meta = pick(tournament,['language','is_nation_competition']);
	if (view !== 'self_check_in') {
		meta.upcoming_matches_animation_speed = options.scroll_enabled === false ? 0 :
			Number(options.scroll_speed ?? tournament.upcoming_matches_animation_speed ?? 2);
		meta.upcoming_matches_animation_pause = Number(options.scroll_pause ?? tournament.upcoming_matches_animation_pause ?? 4);
	}
	if (upcoming) meta.upcoming_matches_max_count = limit;
	if (view === 'self_check_in') {
		const id = group.profile || tournament.displaysettings_general_tablet;
		const profile = id && await db.displaysettings.findOne_async({id,devicemode:'umpire',tablet_mode:'self_check_in'},
			{self_check_in_called_overlay_duration_ms:1});
		meta.self_check_in_called_overlay_duration_ms = profile?.self_check_in_called_overlay_duration_ms ??
			tournament.self_check_in_called_overlay_duration_ms ?? 12000;
	}
	if (upcoming && options.show_qr !== false) meta.mainQrCode = await qrCode(require('./admin').generate_tournament_web_url(tournament));
	// Empty team slots can refer to an earlier round outside the visible schedule.
	const unresolved = selected.filter(m => m.setup.links && m.setup.teams.some(team => !team.players.length));
	if (view !== 'self_check_in' && unresolved.length) {
		const candidates = await db.matches.find_async(query,{btp_match_ids:1,'setup.links':1,'setup.is_match':1,
			'setup.match_num':1,'setup.scheduled_date':1,'setup.scheduled_time_str':1});
		meta.hallDependencies = dependencies(unresolved,candidates);
	}
	const players = new Set(selected.flatMap(m => m.setup.teams.flatMap(t => t.players.map(p => String(p.btp_id)))));
	const activeOperators = Object.create(null);
	for (const match of matches) if (match.setup.now_on_court && match.setup.court_id) {
		for (const operator of match.setup.tabletoperators || []) if (players.has(String(operator.btp_id))) {
			activeOperators[operator.btp_id] = operator.now_tablet_on_court || match.setup.court_id;
		}
	}
	meta.activeOperators = activeOperators;
	const waiting = queue.flatMap(entry => entry.tabletoperator || []).filter(p => players.has(String(p.btp_id))).map(p => ({btp_id:p.btp_id}));
	return {meta,locations,courts:activeCourts,tabletoperators:waiting.length ? [{tabletoperator:waiting}] : [],
		matches:Object.fromEntries(selected.map(match => [match._id,publicMatch(match,!!match.setup.now_on_court)]))};
}

/** Coalesce bursts per tournament/view/location. A new connection always receives a snapshot. */
async function refresh(group) {
	if (group.running) { group.dirty = true; return; }
	group.running = true;
	try {
		do {
			group.dirty = false;
			const state = await snapshot(group);
			const previous = group.state;
			const delta = {};
			if (previous) {
				for (const key of ['meta','locations','courts','tabletoperators']) {
					if (JSON.stringify(previous[key]) !== JSON.stringify(state[key])) delta[key] = state[key];
				}
				const changes = Object.create(null);
				for (const [id,match] of Object.entries(state.matches)) {
					const old = previous.matches[id];
					if (!old || JSON.stringify(old.setup) !== JSON.stringify(match.setup)) {
						changes[id] = match;
					} else {
						const fields = {};
						for (const key of new Set([...Object.keys(old),...Object.keys(match)])) {
							if (key !== 'setup' && JSON.stringify(old[key]) !== JSON.stringify(match[key])) fields[key] = match[key] ?? null;
						}
						if (Object.keys(fields).length) changes[id] = fields;
					}
				}
				for (const id of Object.keys(previous.matches)) if (!Object.hasOwn(state.matches,id)) changes[id] = null;
				if (Object.keys(changes).length) delta.matches = changes;
			}
			for (const ws of group.clients) {
				if (!ws.hallReady) ws.sendmsg({type:'hall_state',state});
				else if (Object.keys(delta).length) ws.sendmsg({type:'hall_delta',state:delta});
				ws.hallReady = true;
			}
			group.state = state;
		} while (group.dirty && group.clients.size);
	} catch (error) {
		for (const ws of group.clients) ws.close(1011,'Anzeigedaten nicht verfügbar');
	} finally { group.running = false; }
}

function handle_hall_init(app,ws,msg) {
	if (ws.hall || !views.has(msg.view) || typeof msg.key !== 'string' || !/^[\w-]{1,128}$/.test(msg.key) ||
		(msg.profile != null && (typeof msg.profile !== 'string' || msg.profile.length > 256)) ||
		(msg.location_id != null && (typeof msg.location_id !== 'string' || msg.location_id.length > 256)) ||
		(msg.location != null && (typeof msg.location !== 'string' || msg.location.length > 256))) return ws.close(1008,'Ungültige Ansicht');
	if (!subscriptions.has(app)) subscriptions.set(app,new Map());
	const groups = subscriptions.get(app), id = JSON.stringify([msg.key,msg.view,msg.location || '',msg.location_id || '',msg.profile || '']);
	if (!groups.has(id)) groups.set(id,{app,key:msg.key,view:msg.view,profile:msg.profile,location:msg.location,locationId:msg.location_id,clients:new Set()});
	const group = groups.get(id);
	group.clients.add(ws);
	ws.hall = group;
	ws.once('close',() => {
		group.clients.delete(ws);
		if (!group.clients.size) {clearTimeout(group.timer);groups.delete(id);}
	});
	void refresh(group);
}

function changed(app,key,type,val) {
	const groups = subscriptions.get(app);
	if (!groups || !/^(score$|match_|court|location|update_player_status|tabletoperator_|tournament_|update_tournament|update_display_setting|delete_display_setting|prop_changed|props$)/.test(type)) return;
	for (const group of groups.values()) {
		const profileChanged = type === 'update_display_setting' || type === 'delete_display_setting';
		if (profileChanged && group.profile) {
			if (group.profile !== (val?.setting?.id ?? val)) continue;
		} else if (group.key !== key) continue;
		if (type === 'match_called_on_court' && group.view === 'self_check_in' && val?.setup &&
			group.state && visibleAt(group.state.locations,group.location,val.setup.location_id)) {
			const match = publicMatch(val,false);
			for (const ws of group.clients) if (ws.hallReady) ws.sendmsg({type:'hall_called',match});
		}
		if (!group.timer) group.timer = setTimeout(() => {group.timer = null;void refresh(group);},50);
	}
}

function handle_hall_check_in(app,ws,msg) {
	const group = ws.hall;
	const match = group?.state?.matches[msg.match_id];
	const role = msg.role;
	const id = msg.participant_id;
	if (!ws.hallReady || group.view !== 'self_check_in' || match?.setup?.state !== 'preparation' ||
		!['player','umpire','service_judge','tabletoperator'].includes(role) || id == null ||
		typeof msg.checked_in !== 'boolean') return ws.respond(msg,new Error('Ungültige Selbstanmeldung'));
	const participants = role === 'player' ? match.setup.teams.flatMap(team => team.players) :
		role === 'tabletoperator' ? match.setup.tabletoperators || [] : [match.setup[role]];
	if (!participants.some(person => person && String(person.btp_id) === String(id))) return ws.respond(msg,new Error('Teilnehmer nicht gefunden'));
	const request = {tournament_key:group.key,match_id:msg.match_id,role,participant_id:id,player_id:id,
		checked_in:msg.checked_in,require_preparation:true,rid:msg.rid};
	const admin = require('./admin');
	(role === 'player' ? admin.handle_match_player_check_in : admin.handle_match_participant_check_in)(app,ws,request);
}

function canCheckIn(group, match) {
	return match.setup.is_match && match.setup.state === 'preparation' && !match.setup.now_on_court &&
		visibleAt(group.state.locations,group.location,match.setup.location_id);
}

module.exports = {canCheckIn,on_connect() {},on_close() {},handle_hall_init,handle_hall_check_in,changed};
