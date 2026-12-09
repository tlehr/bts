'use strict';

const {createHash} = require('crypto');
const createTablet = require('../static/js/registration_tablet');
const identity = require('../static/js/registration_status_identity');
const subscriptions = new WeakMap();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const buckets = {meta:1, events:1, statuses:1, otherPresent:1, players:3, disciplines:3};

function project(t, discipline) {
	const view = createTablet(() => t, null, null, identity);
	const state = Object.fromEntries(Object.keys(buckets).map(key => [key,Object.create(null)]));
	const members = new Map(), stages = new Map();
	const options = {include_reserve:true};
	// Index once per snapshot. Only names that can pass the shared identity check need comparing.
	const presentByName = new Map();
	for (const item of Object.entries(t.registration_player_statuses || {})) {
		if (item[1]?.status !== 'present') continue;
		const name = identity.normalize(item[1].player_name);
		if (!presentByName.has(name)) presentByName.set(name,[]);
		presentByName.get(name).push(item);
	}
	state.meta.hasLists = view.get_registration_events(options).length > 0;
	state.meta.btp = !!t.btp_enabled;
	state.meta.order = [];
	function comments(target, key, store) {
		for (const [slot,msg] of view.registration_comment_history(store,key)) {
			(target[key] ||= Object.create(null))[slot] = {comment:msg.comment, updated_at:msg.updated_at || '', read:!!msg.read};
		}
	}
	function compactPlayer(event, stage, entry, player, index) {
		const key = view.registration_player_status_key(entry, player, index);
		members.set(key, [event, stage, entry, player, index]);
		const status = view.get_registration_player_status(entry, player, index);
		if (status) state.statuses[key] = status;
		const name = view.person_display_name(player);
		const candidates = presentByName.get(identity.normalize(name)) || [];
		const other = view.registration_other_present_events(event, entry, player, index, candidates);
		if (other.length) state.otherPresent[key] = other;
		comments(state.players, key, t.registration_player_comments);
		return {btp_id:player.btp_id, name, club:player.club, state:player.state};
	}

	for (const event of view.get_registration_events({...options, only_open:true})) {
		const id = view.registration_event_key(event);
		if (discipline && discipline !== id) continue;
		state.meta.order.push(id);
		const stageKey = view.registration_stage_comment_key(event, null);
		stages.set(stageKey, event);
		comments(state.disciplines, stageKey, t.registration_stage_comments);

		const roster = {id:event.id ?? event.key ?? event.name, name:event.name, stages:[]};
		for (const stage of event.stages) {
			const entries = (stage.entries || []).map(entry => ({
				stage_entry_id:entry.stage_entry_id,
				entry_id:entry.entry_id,
				team:{players:(entry.team?.players || []).map((p,i) => compactPlayer(event, stage, entry, p, i))},
			}));
			roster.stages.push({
				id:stage.id, name:stage.name || stage.stage_name,
				stage_type:view.is_registration_stage_main(stage) ? 1 : stage.stage_type,
				display_order:stage.display_order, entries,
			});
		}
		state.events[id] = roster;
	}
	return {state,members,stages,view};
}

async function read(app,key,discipline) {
	const t = await app.db.tournaments.findOne_async({key},{key:1,tguid:1,events:1,btp_enabled:1,registration_open_events:1,
		registration_stage_comments:1,registration_player_comments:1,registration_player_statuses:1});
	if (!t) throw new Error('Turnier nicht gefunden.');
	const inferDraw = t.events?.events?.some(e => typeof e.is_drawn !== 'boolean' && !e.match_count);
	if (inferDraw) {
		t.matches = await new Promise((resolve,reject) => app.db.matches.find({tournament_key:key},{'setup.event_name':1})
			.exec((err,rows) => err ? reject(err) : resolve(rows)));
	}
	return {...project(t,discipline),inferDraw};
}

// A roster is replaced per discipline. Receipts change just one field of a message.
function changes(previous,next) {
	const patch = [];
	function compare(a,b,path,depth) {
		if (depth && a && b) {
			for (const key of new Set([...Object.keys(a),...Object.keys(b)])) compare(a[key],b[key],[...path,key],depth-1);
		} else if (JSON.stringify(a) !== JSON.stringify(b)) patch.push(b === undefined ? [path] : [path,b]);
	}
	for (const [bucket,depth] of Object.entries(buckets)) compare(previous[bucket],next[bucket],[bucket],depth);
	return patch;
}

async function refresh(group) {
	group.dirty = true;
	if (group.running) return;
	group.running = true;
	try {
		do {
			group.dirty = false;
			const {state,inferDraw} = await read(group.app,group.key,group.discipline);
			group.inferDraw = inferDraw;
			const version = createHash('sha256').update(JSON.stringify(state)).digest('hex').slice(0,24);
			for (const ws of group.clients) {
				if (ws.readyState !== 1 || (ws.version === version && ws.synced)) continue;
				const prior = group.history.get(ws.version);
				const msg = {type:'registration_state',version};
				if (ws.version !== version) {
					if (prior) msg.patch = changes(prior,state);
					else msg.state = state;
				}
				ws.sendmsg(msg);
				ws.version = version;
				ws.synced = true;
			}
			group.history.set(version,state);
			if (group.history.size > 4) group.history.delete(group.history.keys().next().value);
		} while (group.dirty && group.clients.size);
	} catch (err) {
		for (const ws of group.clients) ws.close(1011,'Anmeldedaten nicht verfügbar');
	} finally { group.running = false; }
}

function handle_registration_init(app,ws,msg) {
	if (ws.registrationGroup || typeof msg.key !== 'string' || !/^[\w-]{1,128}$/.test(msg.key) ||
		(msg.discipline != null && (typeof msg.discipline !== 'string' || !/^[\w:-]{1,120}$/.test(msg.discipline)))) return ws.close(1008,'Ungültige Anmeldung');
	if (!subscriptions.has(app)) subscriptions.set(app,new Map());
	const groups = subscriptions.get(app), id = JSON.stringify([msg.key,msg.discipline || '']);
	let group = groups.get(id);
	if (!group) {
		group = {app,key:msg.key,discipline:msg.discipline,clients:new Set(),history:new Map()};
		groups.set(id,group);
	}
	ws.registrationGroup = group;
	ws.version = msg.version;
	group.clients.add(ws);
	ws.once('close',() => {
		group.clients.delete(ws);
		if (!group.clients.size) groups.delete(id);
	});
	void refresh(group);
}

function changed(app,key,type) {
	const groups = subscriptions.get(app);
	if (!groups?.size || !/^(registration_(open_events|player_status(_reset)?|(player|stage)_comment(_read)?)|update_btp_events|btp_enabled|match_(add|remove|delete|edit))$/.test(type)) return;
	for (const group of groups.values()) if (group.key === key && (!type.startsWith('match_') || group.inferDraw)) void refresh(group);
}

async function handle_registration_action(app,ws,msg) {
	try {
		const group = ws.registrationGroup;
		if (!group || !ws.synced) throw new Error('Anmeldung noch nicht verbunden.');
		const {members,stages,view,state} = await read(app,group.key,group.discipline);
		const stage = msg.action === 'stage_comment' || msg.action === 'stage_comment_read';
		const member = members.get(msg.key), event = stages.get(msg.key);
		if (!(stage ? event : member)) throw new Error('Diese Meldung ist nicht mehr freigegeben.');
		const request = {key:msg.key,tournament_key:group.key};
		switch (msg.action) {
		case 'player_status':
			request.status = msg.status;
			request.registration_status = view.registration_player_status_payload(...member,msg.status);
			break;
		case 'player_comment':
		case 'stage_comment':
			if (typeof msg.rid !== 'string' || !uuid.test(msg.rid) || typeof msg.text !== 'string') throw new Error('Ungültiger Kommentar.');
			Object.assign(request,{append:true,message_id:msg.rid,direction:'check_to_control',comment:msg.text,
				registration_comment:stage ? view.registration_stage_comment_payload(event,null,msg.text) : view.registration_player_comment_payload(...member,msg.text)});
			break;
		case 'player_comment_read':
		case 'stage_comment_read':
			if (typeof msg.slot !== 'string' || msg.slot.split(':')[0] !== 'control_to_check' ||
				!(stage ? state.disciplines : state.players)[msg.key]?.[msg.slot]) throw new Error('Unbekannte Nachricht.');
			Object.assign(request,{direction:'control_to_check',slot:msg.slot});
			break;
		default: throw new Error('Unbekannte Aktion.');
		}
		require('./admin')['handle_registration_'+msg.action](app,{registrationEvent:view.registration_event_key(stage ? event : member[0]),respond:(_request,err,result) => {
			ws.respond(msg,err,err ? undefined : {slot:result.slot,updated_at:result.comment?.updated_at});
		}},request);
	} catch (error) { ws.respond(msg,error); }
}

module.exports = {on_connect() {},on_close() {},handle_registration_init,handle_registration_action,changed};
