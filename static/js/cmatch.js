/* global btsSpeechReadiness, cleitstand, btsAdminUpdates, btsTimerUpdates, btsDialogActions, btsMatchEditRules, btsScoresheetRemarks */
'use strict';

var cmatch = (function() {

var has_resize_event = false;
var scroll_timer = setTimeout(auto_scroll, 4000);
var scroll_down = true;
let is_paused = false;
let board_render = false;

const OVERRIDE_COLORS_KEYS = ['', 'bg'];
let tabletoperator_status_index = null;
let player_status_match_index_source = null;
let player_status_match_index = null;
// Keep live bindings between messages. Child/attribute changes update only the
// affected subtree; takeRecords also covers a rebuild and point in one task.
let match_dom_root = null, match_dom_observer = null;
const match_dom_index = new Map(), match_dom_keys = new WeakMap();
const court_dom_index = new Map(), court_dom_keys = new WeakMap();
const player_dom_index = new Map(), player_dom_keys = new WeakMap();
const dom_bindings = [
	{ attribute: 'data-match_id', index: match_dom_index, keys: match_dom_keys },
	{ attribute: 'data-court_id', index: court_dom_index, keys: court_dom_keys },
	{ attribute: 'data-btp_id', index: player_dom_index, keys: player_dom_keys, requires: 'data-match_id' },
];
const match_timer_views = new WeakMap(), timer_views = new WeakMap();
const match_score_states = new WeakMap();
const player_view_states = new WeakMap();
const player_views = new WeakMap();
const participant_views = new WeakMap();
const row_content_views = new WeakMap();
const deferred_player_status = new WeakMap();

function forget_match_element(element) {
	for (const { index, keys } of dom_bindings) {
		const key = keys.get(element);
		if (key === undefined) continue;
		const elements = index.get(key);
		elements?.delete(element);
		if (!elements?.size) index.delete(key);
		keys.delete(element);
	}
}

function remember_match_element(element) {
	forget_match_element(element);
	if (!element.isConnected) return;
	for (const { attribute, index, keys, requires } of dom_bindings) {
		if (requires && !element.hasAttribute(requires)) continue;
		const key = element.getAttribute(attribute);
		if (key == null) continue;
		if (!index.has(key)) index.set(key, new Set());
		index.get(key).add(element);
		keys.set(element, key);
	}
}

function visit_match_subtree(node, callback) {
	if (node.nodeType !== 1) return;
	if (node.hasAttribute('data-match_id') || node.hasAttribute('data-court_id')) callback(node);
	if (node.firstElementChild) node.querySelectorAll('[data-match_id],[data-court_id]').forEach(callback);
}

function update_match_dom_index(records) {
	for (const record of records) {
		if (record.type === 'attributes') remember_match_element(record.target);
		else {
			if (record.target.classList?.contains('match_timer')) match_timer_views.delete(record.target);
			for (const node of record.removedNodes) visit_match_subtree(node, element => {
				if (!element.isConnected) forget_match_element(element);
			});
			for (const node of record.addedNodes) visit_match_subtree(node, remember_match_element);
		}
	}
}

function get_match_dom_index() {
	if (typeof MutationObserver === 'undefined' || !document.body) return null;
	if (match_dom_root !== document.body) {
		match_dom_observer?.disconnect();match_dom_index.clear();court_dom_index.clear();player_dom_index.clear();
		match_dom_root = document.body;
		visit_match_subtree(match_dom_root, remember_match_element);
		match_dom_observer = new MutationObserver(update_match_dom_index);
		match_dom_observer.observe(match_dom_root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-match_id', 'data-court_id', 'data-btp_id'] });
	} else update_match_dom_index(match_dom_observer.takeRecords());
	return match_dom_index;
}

function for_each_court_row(court_id, callback, selector = '.court_row') {
	if (!get_match_dom_index()) {
		uiu.qsEach(selector + '[data-court_id=' + JSON.stringify(String(court_id)) + ']', callback);
		return;
	}
	// Callbacks may update the index while replacing a row's contents.
	for (const row of [...(court_dom_index.get(String(court_id)) || [])]) {
		if (!row.isConnected) forget_match_element(row);
		else if (row.tagName === 'TR' && row.matches(selector)) callback(row);
	}
}

function invalidate_tabletoperator_status_index() {
	tabletoperator_status_index = null;
}

function invalidate_player_status_match_index() {
	player_status_match_index_source = null;
	player_status_match_index = null;
}

function _participant_btp_key(participant) {
	const btp_id = participant && participant.btp_id;
	return btp_id == null ? null : String(btp_id);
}

function _get_tabletoperator_status_index() {
	if (tabletoperator_status_index) {
		return tabletoperator_status_index;
	}
	const waiting_btp_ids = new Set();
	const active_court_by_btp_id = new Map();
	const tabletoperators = Array.isArray(curt && curt.tabletoperators) ? curt.tabletoperators : [];
	for (const entry of tabletoperators) {
		if (!entry || entry.court != null || !Array.isArray(entry.tabletoperator)) {
			continue;
		}
		for (const operator of entry.tabletoperator) {
			const key = _participant_btp_key(operator);
			if (key) {
				waiting_btp_ids.add(key);
			}
		}
	}
	const matches = Array.isArray(curt && curt.matches) ? curt.matches : [];
	for (const match of matches) {
		const setup = match && match.setup;
		if (!setup || setup.now_on_court !== true || !setup.court_id || !Array.isArray(setup.tabletoperators)) {
			continue;
		}
		for (const operator of setup.tabletoperators) {
			const key = _participant_btp_key(operator);
			if (key && operator && !active_court_by_btp_id.has(key)) {
				active_court_by_btp_id.set(key, operator.now_tablet_on_court || setup.court_id);
			}
		}
	}
	tabletoperator_status_index = { waiting_btp_ids, active_court_by_btp_id };
	return tabletoperator_status_index;
}

function _get_player_status_match_index() {
	const matches = Array.isArray(curt && curt.matches) ? curt.matches : null;
	if (player_status_match_index_source === matches && player_status_match_index) {
		return player_status_match_index;
	}
	player_status_match_index_source = matches;
	player_status_match_index = new Map();
	if (!matches) {
		return player_status_match_index;
	}
	matches.forEach((match) => {
		_setup_player_btp_ids(match && match.setup).forEach((id) => {
			let match_set = player_status_match_index.get(id);
			if (!match_set) {
				match_set = new Set();
				player_status_match_index.set(id, match_set);
			}
			match_set.add(match);
		});
	});
	return player_status_match_index;
}

function _matches_for_player_status_ids(player_ids) {
	const index = _get_player_status_match_index();
	const matches = new Set();
	player_ids.forEach((id) => {
		const match_set = index.get(id);
		if (!match_set) {
			return;
		}
		match_set.forEach((match) => matches.add(match));
	});
	return matches;
}

function _network_score_str(netscore) {
	if (!netscore) {
		return '';
	}
	return netscore.map(game => game[0] + ':' + game[1]).join(' ');
}

function calc_score_str(match) {
	if (match && match.score_status === 'no_match') {
		return ci18n('match:edit:result_status:no_match');
	}
	if (match && match.score_status && match.score_status !== 'normal') {
		const score = _network_score_str(match.score_status_network_score || match.network_score);
		const status = ci18n('match:edit:result_status:' + match.score_status);
		return score ? score + ' ' + status : status;
	}
	return _network_score_str(match.network_score);
}

function _network_score_has_started(network_score) {
	if (!Array.isArray(network_score)) {
		return false;
	}
	return network_score.some((game) => (
		Array.isArray(game) &&
		((Number(game[0]) || 0) > 0 || (Number(game[1]) || 0) > 0)
	));
}

function _press_starts_visible_match(match_press) {
	return !!match_press && [
		'pick_side',
		'love-all',
		'score',
		'point',
	].includes(match_press.type);
}

function _should_hide_admin_match_timer(match) {
	if (!match) {
		return false;
	}
	if (_network_score_has_started(match.network_score || match.score_status_network_score)) {
		return true;
	}
	return Array.isArray(match.presses) && match.presses.some(_press_starts_visible_match);
}

function _has_terminal_score_status(match) {
	const score_status = match && (match.score_status || match.btp_score_status);
	return score_status === 'walkover'
		|| score_status === 'retired'
		|| score_status === 'disqualified'
		|| score_status === 'no_match'
		|| score_status === 'no_match_team1'
		|| score_status === 'no_match_team2';
}

function _match_has_finished_result(match) {
	return typeof (match && match.team1_won) === 'boolean'
		|| !!(match && match.btp_winner)
		|| !!(match && match.end_ts)
		|| !!(match && match.setup && match.setup.end_ts)
		|| (match && match.setup && match.setup.state === 'finished')
		|| _has_terminal_score_status(match);
}

function _is_finished_timer_reconstruction_error(err) {
	const message = err && err.message ? err.message : String(err);
	return /Match finished, but game instead of match confirmed/.test(message)
		|| /Invalid status for a finished game/.test(message)
		|| /Match not finished, but match end confirmed/.test(message);
}

function calc_section(m) {
	if (typeof m.team1_won === 'boolean' || m.score_status === 'no_match' || m.setup.state === 'finished') {
		return 'finished';
	}
	if (m.setup.court_id && m.setup.now_on_court) {
		return 'court_' + m.setup.court_id;
	}
	return 'unassigned';
}

function get_effective_test_clock_now_ms() {
	const clock = curt && curt.test_clock;
	if (!clock) {
		return Date.now();
	}
	if (clock.mode === 'fixed' && Number.isFinite(Number(clock.fixed_ts))) {
		return Number(clock.fixed_ts);
	}
	if (clock.mode === 'offset' && Number.isFinite(Number(clock.offset_ms))) {
		return Date.now() + Number(clock.offset_ms);
	}
	return Date.now();
}

function resolve_match_court(match, court) {
	if (court) {
		return court;
	}
	if (!match || !match.setup || !match.setup.court_id || !curt) {
		return null;
	}
	return (curt.courts_by_id && curt.courts_by_id[match.setup.court_id])
		|| utils.find(curt.courts || [], (c) => c._id == match.setup.court_id)
		|| null;
}

function auto_scroll() {
	if (is_paused) {
		return;
	}

	const scroll_speed = parseInt((curt && curt.upcoming_matches_animation_speed) ? curt.upcoming_matches_animation_speed : 2);
	if (scroll_speed == 0) {
		return;
	}

	const scroll_object = document.querySelectorAll('.main_upcoming');
	let new_top = 0;
	let height = 0;
	let child_higth = 0;

	scroll_object.forEach((item) =>{

		let old_top = 0;
		if(item.style.top) {
			old_top = parseInt(item.style.top);
		}

		if(scroll_down) {
			item.style.top = (old_top - scroll_speed)+'px';
		} else {
			item.style.top = (old_top + scroll_speed)+'px';
		}

		new_top = parseInt(item.style.top);

		for (const child of item.children) {
			child_higth += child.offsetHeight;
		}

		height = item.offsetHeight;
	});

	if(new_top >= 0) {
		scroll_down = true;
		pause_scroll();
	} else if (height >= child_higth) {
		scroll_down = false;
		pause_scroll();
	}

	requestAnimationFrame(auto_scroll); // Verwendet eine gleichmäßige Animation
}
function pause_scroll() {
	is_paused = true;
	setTimeout(() => {
		is_paused = false;
		auto_scroll();
	}, Number((curt && curt.upcoming_matches_animation_pause) ? curt.upcoming_matches_animation_pause : 4) * 1000);
}

function resize_table(resizable_rows, table_width_factor) {
	resizable_rows.forEach((row) => {
		row.fixed_width_elements.forEach((item, index) => {
			auto_size(item, row.fixed_width[index]);
		});
	});

	resizable_rows.forEach((row) => {
		let fixed_size = 0;

		for (const child of row.tr.children) {
			if(!row.variable_width_elements.includes(child)) {
				fixed_size += child.offsetWidth;
			}
		}

		let width_factor_sum = 0;
		for(const width_factor of row.variable_width_factor) {
			width_factor_sum += width_factor;
		}

		row.variable_width_elements.forEach((item, index) => {
			resizable_auto_size(item, row.variable_width_factor[index] / width_factor_sum, fixed_size, table_width_factor);
		});

	});
}

function resizable_auto_size(parrent_el, factor, fixed_size, table_width_factor) {
	parrent_el.classList.add("auto_size_parrent");
	parrent_el.style.width = (table_width_factor *  window.innerWidth - fixed_size) * factor + 'px';
	parrent_el.setAttribute('resize_factor', factor);
	parrent_el.setAttribute('fixed_size', fixed_size);
	parrent_el.setAttribute('table_width_factor', table_width_factor);

	auto_size(parrent_el, (table_width_factor * window.innerWidth - fixed_size) * factor);

	if(!has_resize_event) {
		window.addEventListener('resize', (ev) => {
			const resize_parrents = document.querySelectorAll('.auto_size_parrent');
			resize_parrents.forEach((item) => {

				const factor = item.getAttribute('resize_factor');
				const fixed_size = item.getAttribute('fixed_size');
				const table_width_factor = item.getAttribute('table_width_factor');

				item.style.width = (table_width_factor *  window.innerWidth - fixed_size) * factor + 'px';
				auto_size(item, (table_width_factor * window.innerWidth - fixed_size) * factor);
			});
		});

		has_resize_event = true;
	}

}


function auto_size(parrent_el, parrent_width)	{
	if(!parrent_width) {
		parrent_width = parrent_el.clientWidth;
	}

	var child_width = 0;
	for(const child of parrent_el.children) {
		child_width += child.offsetWidth + 10;
	}

	for(const child of parrent_el.children) {
		var style = window.getComputedStyle(child, null).getPropertyValue('font-size');
		var fontSize = parseFloat(style);
		if(!child.hasAttribute('original_font_size')){
			child.setAttribute('original_font_size', fontSize);
		}

		const originalFontSize = child.getAttribute('original_font_size');

		child.style.fontSize = Math.min(((fontSize + 1) * parrent_width/child_width), originalFontSize) + 'px';
	}

	/*
	if(!has_resize_event) {
		window.addEventListener('resize', (ev) => {
			const resize_parrents = document.querySelectorAll('.auto_size_parrent');
			resize_parrents.forEach((item) => {
				auto_size(item);
			});
		});

		has_resize_event = true;
	}
	*/
}


function render_match_table_header(table) {
	const thead = uiu.el(table, 'thead');
	const title_tr = uiu.el(thead, 'tr');
	uiu.el(title_tr, 'th');
	uiu.el(title_tr, 'th', {}, ci18n('Court / Location'));
	uiu.el(title_tr, 'th', 'match_num', '#');
	uiu.el(title_tr, 'th', {}, ci18n('Match'));
	uiu.el(title_tr, 'th', {
		class: ('players'),
		colspan: 3,
	}, ci18n('Players'));
	uiu.el(title_tr, 'th', {}, ci18n('Umpire'));
	uiu.el(title_tr, 'th', {}, '');
	uiu.el(title_tr, 'th', {}, '');
}

function defer_finished_row(tr, match) {
	// Keep only the row identity for ordering, dates and live updates. Names,
	// controls and their observers are built when this result becomes visible.
	if (tr.dataset.lsDeferred !== 'true') tr.dataset.lsDeferred = 'true';
	if (tr.dataset.style !== 'default') tr.dataset.style = 'default';
	const highlight = 'highlight_' + (match.setup.highlight || 0);
	const flags = {'ls-match':true,'ls-history-overflow':true,[highlight]:true};
	for (const name of tr.classList) if (name.startsWith('highlight_') && name !== highlight) flags[name] = false;
	row_classes(tr,flags);
	const location_id = match.setup.location_id || resolve_match_court(match, null)?.location_id;
	if (location_id) {if (tr.getAttribute('data-location_id') !== String(location_id)) tr.setAttribute('data-location_id', location_id);}
	else if (tr.hasAttribute('data-location_id')) tr.removeAttribute('data-location_id');
	row_class(tr,'do_not_show',!!location_id && window.localStorage.getItem('show_location_courts_' + location_id) === 'false');
}

function release_finished_row(tr, match) {
	if (tr.hasAttribute('data-ls-deferred') || typeof cleitstand === 'undefined' || !cleitstand.active(tr)) return false;
	cleitstand.releaseRowContent(tr);
	row_content_views.delete(tr);
	tr.replaceChildren();
	defer_finished_row(tr, match);
	return true;
}

function materialize_finished_row(tr, match) {
	if (!tr.hasAttribute('data-ls-deferred')) return false;
	tr.removeAttribute('data-ls-deferred');
	render_match_row(tr, match, null, 'default', false, curt.tabletoperator_enabled);
	return true;
}

function render_match_row(tr, match, court, style, show_player_status, show_add_tabletoperator) {
	tr.removeAttribute('data-ls-deferred');
	if(tr.hasAttribute('data-ls-startup-deferred')) {tr.removeAttribute('data-ls-startup-deferred');tr.hidden=false;}
	var resizable_elements = {	tr: tr,
								variable_width_elements : [],
								variable_width_factor: [],
								fixed_width_elements: [],
								fixed_width: []};

	if(!match.setup.is_match) {
		return;
	}

	court = resolve_match_court(match, court);

	const completeMatch = (match.setup.teams[0].players.length >= 1 && match.setup.teams[1].players.length >= 1);
	const entry_blocked = btp_entry_status.blocked_players(match).length > 0;

	if (style === 'unasigned') {
		if(completeMatch){
			tr.setAttribute('draggable', 'true');
			tr.addEventListener("dragstart", drag);
			tr.addEventListener("dragend", dragend);
			tr.classList.add('complete');
		}
	}

	//if(! completeMatch) {
	//	tr.classList.add('incomplete');
	//}

	const waitForMatchStart = 	match.setup.called_timestamp &&
							(	match.network_score == undefined ||
								( 	match.network_score[0] &&
									(match.network_score[0][0] + match.network_score[0][1] < 1)
								)
							);
	const activeMatch = court && match.btp_winner != undefined;
	const setup = match.setup;
	const modern_row = typeof cleitstand !== 'undefined' && (board_render || cleitstand.active(tr)) && ['default', 'plain', 'unasigned'].includes(style);
	row_class(tr, 'preparation_call_deferred', setup.preparation_call_deferred === true);

	if (tr.getAttribute('data-match_id') !== String(match._id)) tr.setAttribute('data-match_id', match._id);
	if (tr.getAttribute('data-style') !== style) tr.setAttribute('data-style', style);

	if (style === 'default' || style === 'plain' || style === 'unasigned') {
		const actions_td = uiu.el(tr, 'td', 'actions');
		if (!modern_row) {
			create_match_button(actions_td, 'vlink match_edit_button', 'match:edit', on_edit_button_click, match._id);
			if(completeMatch) {
				create_match_button(actions_td, 'vlink match_scoresheet_button', 'match:scoresheet', on_scoresheet_button_click, match._id);
			}
			uiu.el(actions_td, 'a', {
				'class': 'match_rawinfo',
				'title': ci18n('match:rawinfo'),
				'href': '/h/' + encodeURIComponent(curt.key) + '/m/' + encodeURIComponent(match._id) + '/info',
			});
		}
	}

	if (style === 'default' || style === 'unasigned') {
		const locations = curt.locations || [];
		const location_id = setup.location_id || court?.location_id;
		const location = utils.find(locations, l => l._id === location_id);
		const court_number_td = uiu.el(tr, 'td','court_number');
		if(court) {
			uiu.el(court_number_td, 'span', 'court_history', court.num);
		} else if (location_id){
			uiu.el(court_number_td, 'span', { class: 'location', title: location?.name || location_id },
				'[' + (location?.short_name || location?.name || location_id) + ']');
		}

		if(location_id) {
			tr.setAttribute('data-location_id', location_id);
		} else {
			tr.removeAttribute('data-location_id');
		}

		if (location_id && window.localStorage.getItem('show_location_courts_' + location_id) === 'false') {
			tr.classList.add('do_not_show');
		} else {
			row_class(tr, 'do_not_show', false);
		}
	}


	if (style === 'plain') {
		const court_number_td = uiu.el(tr, "td", 'court_number');
		if(!court)
			console.warn('no court');
		if(court.is_active) {
			create_court_button(court_number_td, 'court_num', 'inactivate_court', on_inactivate_court_button_click, court._id, court.num);
		} else {
			create_court_button(court_number_td, 'court_inactive', 'activate_court', on_activate_court_button_click, court._id, '');
		}
	}

	if(style === 'public') {
		const court_number_td = uiu.el(tr, "td", {'class':'court_number', "data-court_id":court._id});
		if(court.is_active){
			uiu.el(court_number_td, "div", 'court_num', court.num);
		} else {
			uiu.el(court_number_td, "div", 'court_inactive', "");
		}
	}

	if (style === 'default' || style === 'plain' || style === 'unasigned') {
		const match_str = (setup.scheduled_time_str ? (setup.scheduled_time_str + ' ') : '') + (setup.match_name ? (setup.match_name + ' ') : '') + setup.event_name;
		uiu.el(tr, 'td', 'match_num', setup.match_num);
		const match_properties_td = uiu.el(tr, 'td', 'match_properties', modern_row ? '' : match_str);
		if(! completeMatch) {
			match_properties_td.classList.add('incomplete');
		}
	} else if (style === 'upcoming') {
		const court_number_td = uiu.el(tr, 'td','court_number_upcoming');
		if(court) {
			uiu.el(court_number_td, 'span', 'court_upcoming', court.num);
		}
		uiu.el(tr, 'td', 'match_number_upcoming', `#${setup.match_num}`);
		uiu.el(tr, 'td', 'match_scheduled_upcoming', setup.scheduled_time_str || '');
		const event_td = uiu.el(tr, 'td', 'match_event_upcoming');
		uiu.el(event_td, 'span', 'match_event_upcoming', setup.event_name);
	}
	// Build the board's final team structure directly. Public tables retain their native cells.
	const teams_parent = modern_row ? uiu.el(uiu.el(tr, 'td', 'ls-teams'), 'div', 'versus-line') : tr;
	const team_tag = modern_row ? 'span' : 'td';
	const players0 = uiu.el(teams_parent, team_tag, {
		'class': ((match.team1_won === true) ? 'match_team_won' : 'match_team1') + (modern_row ? ' team-one' : ''),
		style: 'text-align: right;',
	});

	if(setup.teams[0].players.length < 1) {
		players0.classList.add('incomplete');
	}

	if (style === 'default' || style === 'plain' || style === 'unasigned') {
		if (style !== 'unasigned' && !show_add_tabletoperator && !entry_blocked) {
			create_match_button(players0, 'vlink match_second_call_button', 'match:secondcallteamone', on_second_call_team_one_button_click, match._id);
		}

		if(style === 'unasigned' && match.setup.highlight >= 1 && !entry_blocked){
			create_match_button(players0, 'vlink match_second_preparation_call_button', 'match:secondcallteamone', on_second_preparation_call_team_one_button_click, match._id);
		}
	}

	render_players_el(players0, setup, 0, match, show_player_status, style);
	uiu.el(teams_parent, team_tag, modern_row ? 'vs' : 'match_vs', 'v');
	const players1 = uiu.el(teams_parent, team_tag, ((match.team1_won === false) ? 'match_team_won ' : '') + 'match_team2' + (modern_row ? ' team-two' : ''));

	if(setup.teams[1].players.length < 1) {
		players1.classList.add('incomplete');
	}

	render_players_el(players1, setup, 1, match, show_player_status, style);
	if (style === 'default' || style === 'plain' || style === 'unasigned') {
		if(style === 'unasigned' && match.setup.highlight >= 1 && !entry_blocked){
			create_match_button(players1, 'vlink match_second_preparation_call_button', 'match:secondcallteamtwo', on_second_preparation_call_team_two_button_click, match._id);
		}

		if (style !== 'unasigned' && !show_add_tabletoperator && !entry_blocked) {
			create_match_button(players1, 'vlink match_second_call_button', 'match:secondcallteamtwo', on_second_call_team_two_button_click, match._id);
		}
	}

	if(style === 'public' || style === 'upcoming') {

		if(style === 'upcoming') {
			players0.classList.add('match_team1_upcoming');
			players1.classList.add('match_team2_upcoming');
		} else {
			players0.classList.add('match_team1_public');
			players1.classList.add('match_team2_public');
		}

		resizable_elements.variable_width_elements.push(players0);
		resizable_elements.variable_width_factor.push(1);

		resizable_elements.variable_width_elements.push(players1);
		resizable_elements.variable_width_factor.push(1);
	}

		if(style != 'public') {
			const to_td = uiu.el(tr, 'td', 'umpire_and_tablet');
			const show_participant_check_in_status = (style === 'unasigned');
			if (style === 'default' || style === 'plain' || style === 'unasigned') {
				if (setup.umpire && setup.umpire.name) {
					const umpire_span = render_match_participant_el(to_td, setup.umpire, match._id, 'umpire', 'umpire', show_participant_check_in_status);

					if (style === 'unasigned' && match.setup.highlight >= 1) {
						create_match_button(umpire_span, 'vlink match_second_preparation_call_button', 'match:secondcallumpire', on_second_preparation_call_umpire_button_click, match._id);
					}
					if (style !== 'unasigned') create_match_button(umpire_span, 'vlink match_second_call_button', 'match:secondcallumpire', on_second_call_umpire_button_click, match._id);

					if (setup.service_judge && setup.service_judge.name) {
						const service_judge_span = render_match_participant_el(to_td, setup.service_judge, match._id, 'service_judge', 'service_judge', show_participant_check_in_status);
						if (style === 'unasigned' && match.setup.highlight >= 1) {
							create_match_button(service_judge_span, 'vlink match_second_preparation_call_button', 'match:secondcallservicejudge', on_second_preparation_call_servicejudge_button_click, match._id);
						}
						if (style !== 'unasigned') create_match_button(service_judge_span, 'vlink match_second_call_button', 'match:secondcallservicejudge', on_second_call_servicejudge_button_click, match._id);
					} else {
						const umpire_icon = umpire_span.querySelector('.umpire');
						if (umpire_icon) {
							umpire_icon.classList.add('can_add_service_judge');
							umpire_icon.setAttribute('title', ci18n('match:add_service_judge'));
							umpire_icon.setAttribute('data-match_id', match._id);
							umpire_icon.addEventListener('click', on_add_service_judge_button);
						}
					}
				}
				if (setup.tabletoperators && setup.tabletoperators.length > 0) {
					const tablet_div = uiu.el(to_td, 'div', 'tablet_operator', '');

					const operators_div = uiu.el(tablet_div, 'div', 'operators');
					setup.tabletoperators.forEach((operator) => {
						render_match_participant_el(operators_div, operator, match._id, 'tabletoperator', 'tablet', show_participant_check_in_status);
					});

					if(style === 'unasigned' && match.setup.highlight >= 1){
						create_match_button(tablet_div, 'vlink match_second_preparation_call_button', 'match:secondcaltabletoperator', on_second_preparation_call_tabletoperator_button_click, match._id);
					}

				if (style === 'default' || style === 'plain') {
					create_match_button(tablet_div, 'vlink match_second_call_button', 'match:secondcaltabletoperator', on_second_call_tabletoperator_button_click, match._id);
				}
			}

			if (!setup.umpire && (!setup.tabletoperators || setup.tabletoperators.length == 0)) {
				const no_umpire_span = uiu.el(to_td, 'span', 'person');
				const no_umpire_button_class = style === 'unasigned' ? 'vlink no_umpire no_umpire_add' : 'vlink no_umpire';
				create_match_button(no_umpire_span, no_umpire_button_class, 'match:add_umpire', on_add_officials_button, match._id);
				uiu.el(no_umpire_span, 'span', 'match_no_umpire', ci18n('No umpire'));

			}
		} else if(style === 'upcoming' && setup.highlight >= 1) {
			var preparation_container = uiu.el(to_td, 'div', 'preparation_container');
			uiu.el(preparation_container, 'span', 'preparation', 'in Vorbereitung' + (setup.location_id ? "" : "!"));

			if(setup.location_id) {
        		const l = utils.find(curt.locations, l => l._id === setup.location_id);
        		if(l) {
					uiu.el(preparation_container, 'span', 'preparation', l.preparation_addition); //TODO: Hie die Halle mit ausgeben!
        		}
    		}

		}
	}


	if(style != 'upcoming') {
		const score_td = uiu.el(tr, 'td', 'score');
		if(style === 'public') {
			score_td.classList.add('score_public');
		}


		const score_span = uiu.el(score_td, 'span', {
			'class': ('match_score' + ((match.setup.now_on_court === true) ? ' match_score_current' : '')),
			'data-match_id': match._id,
		}, calc_score_str(match));

		if(style === 'public' && calc_score_str(match) === '') {
			if (setup.umpire && setup.umpire.firstname && setup.umpire.surname) {
				const umpire_icon = uiu.el(score_span, 'div', 'umpire', '');
				const umpire_name_div = uiu.el(score_span, 'div', 'umpire_name_public');
				uiu.el(umpire_name_div, 'span', {}, short_name(setup.umpire.firstname, setup.umpire.surname));
				if (setup.service_judge && setup.service_judge.firstname && setup.service_judge.surname) {
					uiu.el(umpire_name_div, 'span', {}, ' \u200B+ ');
					uiu.el(umpire_name_div, 'span', {}, short_name(setup.service_judge.firstname, setup.service_judge.surname));
				}

				let parrent_width = score_span.clientWidth;
				parrent_width -= parseFloat(window.getComputedStyle(score_span, null).getPropertyValue('padding-left'));
				parrent_width -= parseFloat(window.getComputedStyle(score_span, null).getPropertyValue('padding-right'));

				//auto_size(umpire_name_div, parrent_width - umpire_icon.offsetWidth - 20);
				resizable_elements.fixed_width_elements.push(umpire_name_div);
				resizable_elements.fixed_width.push(parrent_width - umpire_icon.offsetWidth - 20);

			} else if (setup.tabletoperators && setup.tabletoperators.length > 0){
				const tablet_icon = uiu.el(score_span, 'div', 'tablet', '');
				const operators_div = uiu.el(score_span, 'div', 'operators_public')
				uiu.el(operators_div, 'span', 'match_no_umpire', short_name(setup.tabletoperators[0].firstname, setup.tabletoperators[0].lastname, setup.tabletoperators[0].name));
				if (setup.tabletoperators.length > 1) {
					uiu.el(operators_div, 'span', 'match_no_umpire', ' \u200B/ ');
					uiu.el(operators_div, 'span', 'match_no_umpire', short_name(setup.tabletoperators[1].firstname, setup.tabletoperators[1].lastname, setup.tabletoperators[1].name));
				}

				let parrent_width = score_span.clientWidth;
				parrent_width -= parseFloat(window.getComputedStyle(score_span, null).getPropertyValue('padding-left'));
				parrent_width -= parseFloat(window.getComputedStyle(score_span, null).getPropertyValue('padding-right'));

				//auto_size(operators_div, parrent_width - tablet_icon.offsetWidth - 20);

				resizable_elements.fixed_width_elements.push(operators_div);
				resizable_elements.fixed_width.push(parrent_width - tablet_icon.offsetWidth - 20 - 20);
			}
		}
	}

	if ((style === 'default' || style === 'plain')) {
		const shuttle_td = uiu.el(tr, 'td', {'class': 'match_shuttle_count', 'data-match_id': match._id});
		if(match.shuttle_count) {
			shuttle_td.classList.add('match_shuttle_count_display_active');
		}

		uiu.el(shuttle_td, 'span', {
			'class': (
				'match_shuttle_count_number'
			),
			'data-match_id': match._id,
		}, match.shuttle_count || '');

		const shuttle_image = uiu.el(shuttle_td, 'div', {
			'class' : (
				'match_shuttle_image'
			),
			'data-match_id': match._id});
		if(!match.shuttle_count) {
			shuttle_image.style.display = 'none';
		}
		else {
			shuttle_image.style.display = 'inline-block';
		}
	}

	if ((style === 'default' || style === 'plain' || style === 'unasigned')){
		const timer_td = uiu.el(tr, 'td', {'class': 'match_timer', 'data-match_id': match._id});
		update_match_timer(timer_td, current_match_timer_state(match));

		if(style == 'plain' && match_scoring.is_match_over(match.network_score, match.setup.scoring_format)) {
			create_match_button(timer_td, 'vlink match_confirm_button', 'Confirm_Finish', on_match_confirm_button_click, match._id);
		}
	}

	if (style === 'default' || style === 'plain' || style === 'unasigned') {
		const call_td = uiu.el(tr, 'td', 'call_td');

		if (style === 'unasigned' && completeMatch) {
			if (match?.setup?.preparation_call_deferred === true) {
				uiu.el(call_td, 'span', 'preparation_call_deferred_badge', ci18n('match:status:deferred'));
			}
			const locations = curt.locations;
			locations.forEach((l)=> {
				if(window.localStorage.getItem('show_location_courts_' + l._id) !== 'false'
					&& is_manual_preparation_call_allowed_for_location(match, l)) {
					create_match_prepparation_button(call_td, 'vlink match_preparation_call_button', 'match:preparationcall', on_announce_preparation_matchbutton_click, match._id, l);
				}
			});
		} else if ((style === 'default' || style === 'plain') && court && !entry_blocked) {
			create_match_button(call_td, 'vlink match_manual_call_button', 'match:manualcall', on_announce_match_manually_button_click, match._id);
			create_match_button(call_td, 'vlink match_begin_to_play_button', 'match:begintoplay', on_begin_to_play_button_click, match._id);
		}
	}

	if (!waitForMatchStart) {
		// These controls belong to the row being built. Searching the entire
		// page once per row turns a full refresh into repeated list scans.
		for (const button of tr.querySelectorAll('.match_second_call_button,.match_begin_to_play_button,.match_manual_call_button')) {
			if (match.setup.now_on_court) button.style.visibility = 'hidden';
			else button.style.display = 'none';
		}
	}

	if (typeof cleitstand !== 'undefined') cleitstand.row(tr, match, style);
	row_content_views.set(tr, {previous: JSON.parse(JSON.stringify(match.setup)), match_id: match._id});
	return resizable_elements;
}

const on_add_officials_button = (e) => {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'add_officials_to_match',
			tournament_key: curt.key,
			match_id: match._id,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
};

const on_add_service_judge_button = (e) => {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'add_service_judge_to_match',
			tournament_key: curt.key,
			match_id: match._id,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
};

function short_name (first_names, last_name, name) {
	if(first_names && last_name){
		const split_name = first_names.split(" ");
		return split_name[0][0] + '. ' + last_name;
	}
	return name;
}

function create_match_button(targetEl, cssClass, title, listener, matchId,) {
	const btn = uiu.el(targetEl, 'div', {
		'class': cssClass,
		'title': ci18n(title),
		'data-match_id': matchId,
	});
	btn.draggable = false;
	if (typeof btsSpeechReadiness !== 'undefined') {
		btsSpeechReadiness.trackMatch(btn, matchId, title, cssClass.includes('match_second_preparation_call_button'));
	}
	btn.addEventListener('mousedown', function (ev) {
		ev.stopPropagation();
	});
	btn.addEventListener('dragstart', function (ev) {
		ev.preventDefault();
		ev.stopPropagation();
	});
	btn.addEventListener('click', function (ev) {
		ev.stopPropagation();
		listener(ev);
	});
	return btn;
}

function create_match_prepparation_button(targetEl, cssClass, title, listener, matchId, location){
	const btn = uiu.el(targetEl, 'div', {
		'class': cssClass,
		'title': ci18n(title) + (location.preparation_addition ? ' ' + location.preparation_addition : ''),
		'data-match_id': matchId,
		'data-location_id': location._id,
	});

	if (typeof cleitstand !== 'undefined' && typeof cleitstand.preparationIcon === 'function') {
		cleitstand.preparationIcon(btn, location, curt.key);
	} else uiu.el(btn, 'img', {
		style: 'height: 1.2em; margin-top: 0.2em;',
		src: location.logo_id ? '/h/' + encodeURIComponent(curt.key) + '/logo/' + location.logo_id : '/static/icons/preparation.svg',
		name: 'location_logo_img',
		'data-match_id': matchId,
		'data-location_id': location._id
	});

	btn.addEventListener('click', listener);
	if (typeof btsSpeechReadiness !== 'undefined') {
		btsSpeechReadiness.trackMatch(btn, matchId, title, true, location._id);
	}
	return btn;
}

		function _add_match_dom_id(ids, id) {
			if (id === undefined || id === null || id === '') {
				return;
			}
			const value = String(id);
			ids.add(value);
			if (value.startsWith('bts_btp_')) {
				ids.add(value.substring(4));
			} else if (value.startsWith('btp_')) {
				ids.add('bts_' + value);
			}
		}

		function _match_dom_ids(match_or_id) {
			const ids = new Set();
			if (typeof match_or_id === 'string' || typeof match_or_id === 'number') {
				_add_match_dom_id(ids, match_or_id);
				return ids;
			}
			if (!match_or_id) {
				return ids;
			}
			_add_match_dom_id(ids, match_or_id._id);
			_add_match_dom_id(ids, match_or_id.match_id);
			_add_match_dom_id(ids, match_or_id.btp_match_id);
			if (Array.isArray(match_or_id.btp_match_ids)) {
				match_or_id.btp_match_ids.forEach((entry) => {
					if (!entry) return;
					_add_match_dom_id(ids, entry.planning);
					_add_match_dom_id(ids, entry.match_id);
					_add_match_dom_id(ids, entry.id);
				});
			}
			if (match_or_id.setup) {
				_add_match_dom_id(ids, match_or_id.setup.match_id);
				_add_match_dom_id(ids, match_or_id.setup._match_id);
			}
			return ids;
		}

		function _for_each_match_bound_element(selector, match_or_id, cb) {
			if (get_match_dom_index()) {
				_for_each_match_bound_data_element(match_or_id, element => { if (element.matches(selector)) cb(element); });
				return;
			}
			const ids = _match_dom_ids(match_or_id);
			const seen = new Set();
			ids.forEach((id) => {
				uiu.qsEach(selector + '[data-match_id=' + JSON.stringify(id) + ']', function(el) {
					if (seen.has(el)) {
						return;
					}
					seen.add(el);
					cb(el);
				});
			});
		}

		function _for_each_match_bound_data_element(match_or_id, cb) {
			const ids = _match_dom_ids(match_or_id);
			const seen = new Set();
			const index = get_match_dom_index();
			ids.forEach((id) => {
				const visit = function(el) {
					if (seen.has(el)) {
						return;
					}
					seen.add(el);
					cb(el);
				};
				if (index) for (const element of [...(index.get(id) || [])]) {
					if (element.isConnected) visit(element);else forget_match_element(element);
				}
				else uiu.qsEach('[data-match_id=' + JSON.stringify(id) + ']', visit);
			});
		}

		function count_match_score_targets(match_or_id) {
			let count = 0;
			_for_each_match_bound_data_element(match_or_id, function(el) {
				if (el.classList.contains('match_score')) {
					count += 1;
				}
			});
			return count;
		}

		function count_match_timer_targets(match_or_id) {
			let count = 0;
			_for_each_match_bound_data_element(match_or_id, function(el) {
				if (el.classList.contains('match_timer')) {
					count += 1;
				}
			});
			return count;
		}

		function update_match_score(m) {
			const score_text = calc_score_str(m);
			const action_button_visibility = (
				m.network_score && m.network_score.length > 0 &&
				m.network_score[0].length > 1 &&
				(m.network_score[0][0] > 0 || m.network_score[0][1] > 0)
			) ? 'hidden' : 'visible';
			const match_is_over = match_scoring.is_match_over(m.network_score, m.setup.scoring_format);
			const elements = [];
			_for_each_match_bound_data_element(m, element => elements.push(element));
			const changes = { timer: false, confirmation: false, score: true };
			let timer_state;
			for (const el of elements) {
				if (el.classList.contains('match_score')) {
					if (!(typeof cleitstand !== 'undefined' && typeof cleitstand.score === 'function' && cleitstand.score(el, score_text)) && el.textContent !== score_text) uiu.text(el, score_text);
				}

				if (el.classList.contains('match_timer')) {
					if (timer_state === undefined) timer_state = current_match_timer_state(m);
					changes.timer = update_match_timer(el, timer_state) || changes.timer;
					const view = match_timer_views.get(el);
					if (view.confirmation === undefined) {
						const row = el.closest?.('tr');
						view.confirmation = elements.find(node => node.classList.contains('match_confirm_button') && row?.contains(node)) || null;
					}
					if (match_is_over && m.btp_winner === undefined) {
						if (!view.confirmation?.isConnected) {
							view.confirmation = create_match_button(el, 'vlink match_confirm_button', 'Confirm_Finish', on_match_confirm_button_click, m._id);
							changes.confirmation = true;
						}
					} else if (view.confirmation) {
						view.confirmation.remove();view.confirmation = null;changes.confirmation = true;
					}
				}

				if (
					el.classList.contains('match_second_call_button') ||
					el.classList.contains('match_begin_to_play_button') ||
					el.classList.contains('match_manual_call_button')
				) {
					if (el.style.visibility !== action_button_visibility) el.style.visibility = action_button_visibility;
				}

				if (el.classList.contains('match_shuttle_count')) {
					if (el.classList.contains('match_shuttle_count_display_active') !== !!m.shuttle_count) uiu.setClass(el, 'match_shuttle_count_display_active', !!m.shuttle_count);
				}

				if (el.classList.contains('match_shuttle_count_number')) {
					const text = String(m.shuttle_count || '');
					if (el.textContent !== text && !(text === '' && el.textContent === '—')) uiu.text(el, text);
				}

				if (el.classList.contains('match_shuttle_image')) {
					const display = m.shuttle_count ? 'inline-block' : 'none';
					if (el.style.display !== display) el.style.display = display;
				}
			}
			if (typeof cleitstand !== 'undefined') cleitstand.updateScore(m, elements, changes);
			const previous = match_score_states.get(m);
			const successor = m.setup.needs_preparation_successor;
			if (!previous || previous.over !== match_is_over || previous.successor !== successor) update_preparation_demand_court_markers(m);
			match_score_states.set(m, { over: match_is_over, successor });
		}

function on_match_confirm_button_click(e) {
	const match_id = e.target.getAttribute('data-match_id');
	const match = utils.find(curt.matches, m => m._id === match_id);
	if (match) {
		send({
			type: 'confirm_match_finished',
			match_id: match_id,
			tournament_key: match.tournament_key,
			court_id: match.setup.court_id
		}, function (err) {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}

function _get_match_planning_id(match) {
	return match && match.btp_match_ids && match.btp_match_ids[0] ? match.btp_match_ids[0].planning : null;
}

function _same_dependency_pair(links_a, links_b) {
	if (!links_a || !links_b) {
		return false;
	}
	return links_a.from1 == links_b.from1 && links_a.from2 == links_b.from2;
}

function _get_source_planning_for_team(match, team_id) {
	const links = match && match.setup ? match.setup.links : null;
	if (!links) {
		return null;
	}
	return team_id === 0 ? links.from1 : links.from2;
}

function _find_direct_predecessor_match(match, team_id, matches) {
	const source_planning = _get_source_planning_for_team(match, team_id);
	if (source_planning == null) {
		return null;
	}
	const source_candidates = (matches || []).filter((candidate) => {
		if (!candidate || candidate._id === match._id || !candidate.setup) {
			return false;
		}
		return _get_match_planning_id(candidate) == source_planning;
	});

	const direct_match = utils.find(source_candidates, (candidate) => candidate.setup.is_match);
	if (direct_match) {
		return direct_match;
	}

	const placeholder = source_candidates[0];
	if (!placeholder || !placeholder.setup || !placeholder.setup.links) {
		return null;
	}

	return utils.find(matches || [], (candidate) => {
		if (!candidate || candidate._id === match._id || !candidate.setup || !candidate.setup.is_match) {
			return false;
		}
		return _same_dependency_pair(candidate.setup.links, placeholder.setup.links);
	}) || null;
}

function _find_matches_feeding_planning(source_planning, matches) {
	if (source_planning == null) {
		return [];
	}
	const seen = new Set();
	const incoming = [];
	(matches || []).forEach((candidate) => {
		if (!candidate || !candidate._id || !candidate.setup || !candidate.setup.is_match || !candidate.setup.links) {
			return;
		}
		let relation = null;
		if (candidate.setup.links.winner_to == source_planning) {
			relation = 'Winner';
		} else if (candidate.setup.links.loser_to == source_planning) {
			relation = 'Loser';
		}
		if (!relation || seen.has(candidate._id)) {
			return;
		}
		seen.add(candidate._id);
		incoming.push({ match: candidate, relation });
	});
	return incoming;
}

function _format_dependency_from_incoming_edges(source_planning, matches) {
	const incoming = _find_matches_feeding_planning(source_planning, matches);
	if (incoming.length === 0) {
		return null;
	}
	if (incoming.length > 1) {
		const unique_relations = [...new Set(incoming.map((entry) => entry.relation))];
		const incoming_plannings = incoming
			.map((entry) => _get_match_planning_id(entry.match))
			.filter((planning) => planning != null);
		if (unique_relations.length === 1 && incoming_plannings.length === incoming.length) {
			const consolidation_match = utils.find(matches || [], (candidate) => {
				if (!candidate || !candidate.setup || !candidate.setup.is_match || !candidate.setup.links) {
					return false;
				}
				const candidate_sources = [candidate.setup.links.from1, candidate.setup.links.from2];
				return incoming_plannings.every((planning) => candidate_sources.includes(planning));
			});
			if (consolidation_match) {
				return ci18n(unique_relations[0]) + " #" + consolidation_match.setup.match_num + _format_dependency_match_time_suffix(consolidation_match);
			}
		}
	}
	if (incoming.length === 1) {
		const entry = incoming[0];
		return ci18n(entry.relation) + " #" + entry.match.setup.match_num + _format_dependency_match_time_suffix(entry.match);
	}

	const unique_relations = [...new Set(incoming.map((entry) => entry.relation))];
	const match_refs = incoming
		.map((entry) => "#" + entry.match.setup.match_num)
		.sort((a, b) => cbts_utils.cmp(a, b));
	if (unique_relations.length === 1) {
		return ci18n(unique_relations[0]) + " " + match_refs.join(' / ');
	}
	return match_refs.join(' / ');
}

function _dependency_label_has_time(label) {
	return typeof label === 'string' && /\b\d{1,2}:\d{2}\b/.test(label);
}

function _get_dependency_date_locale() {
	if (typeof ci18n === 'function' && typeof ci18n.get_lang === 'function') {
		const lang = ci18n.get_lang();
		if (lang && lang !== 'auto') {
			return lang;
		}
	}
	if (typeof navigator !== 'undefined' && navigator.language) {
		return navigator.language;
	}
	return 'de-DE';
}

const dependencyDateFormatters = new Map();
function _format_local_dependency_date(date_str) {
	const match = typeof date_str === 'string' ? date_str.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
	if (!match) {
		return date_str || '';
	}
	const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
	try {
		const locale = _get_dependency_date_locale();
		let formatter = dependencyDateFormatters.get(locale);
		if (!formatter) {
			formatter = new Intl.DateTimeFormat(locale);
			if (dependencyDateFormatters.size >= 16) dependencyDateFormatters.delete(dependencyDateFormatters.keys().next().value);
			dependencyDateFormatters.set(locale, formatter);
		}
		return formatter.format(date);
	} catch (err) {
		return match[3] + "." + match[2] + "." + match[1];
	}
}

function _format_dependency_match_time(match) {
	const setup = match && match.setup;
	if (!setup || !setup.scheduled_date || !setup.scheduled_time_str) {
		return null;
	}
	return _format_local_dependency_date(setup.scheduled_date) + " " + setup.scheduled_time_str;
}

function _format_dependency_match_time_suffix(match) {
	const time = _format_dependency_match_time(match);
	return time ? (" - " + time) : "";
}

function _localize_direct_dependency_label(label) {
	const match = typeof label === 'string'
		? label.match(/^(.* #\d+) - (\d{4}-\d{2}-\d{2}) (\d{1,2}:\d{2})$/)
		: null;
	if (!match) {
		return label;
	}
	return match[1] + " - " + _format_local_dependency_date(match[2]) + " " + match[3];
}

function _append_time_to_direct_dependency_label(label, match, team_id, matches) {
	if (!label) {
		return label;
	}
	if (_dependency_label_has_time(label)) {
		return _localize_direct_dependency_label(label);
	}
	const parsed = String(label).match(/^(Gewinner|Verlierer|Winner|Loser) #(\d+)$/);
	if (!parsed) {
		return label;
	}

	const match_num = Number(parsed[2]);
	const predecessor = _find_direct_predecessor_match(match, team_id, matches);
	const candidates = [];
	if (predecessor) {
		candidates.push(predecessor);
	}
	(matches || []).forEach((candidate) => {
		if (candidate && !candidates.includes(candidate)) {
			candidates.push(candidate);
		}
	});
	const timed_match = utils.find(candidates, (candidate) => {
		return candidate
			&& candidate.setup
			&& Number(candidate.setup.match_num) === match_num
		&& _format_dependency_match_time(candidate);
	});
	const time = _format_dependency_match_time(timed_match);
	return time ? (label + " - " + time) : label;
}

function _format_participant_dependency(match, team_id, matches) {
	const links = match && match.setup ? match.setup.links : null;
	if (!links) {
		return '???';
	}

	const direct_link_label = team_id === 0 ? links.from1_link : links.from2_link;
	if (direct_link_label) {
		return _append_time_to_direct_dependency_label(direct_link_label, match, team_id, matches);
	}

	const predecessor = _find_direct_predecessor_match(match, team_id, matches);
	if (predecessor && predecessor.setup && predecessor.setup.links) {
		const current_planning = _get_match_planning_id(match);
		if (current_planning != null && predecessor.setup.links.winner_to == current_planning) {
			return ci18n('Winner') + " #" + predecessor.setup.match_num + _format_dependency_match_time_suffix(predecessor);
		}
		if (current_planning != null && predecessor.setup.links.loser_to == current_planning) {
			return ci18n('Loser') + " #" + predecessor.setup.match_num + _format_dependency_match_time_suffix(predecessor);
		}
	}
	const source_planning = _get_source_planning_for_team(match, team_id);
	const incoming_dependency = _format_dependency_from_incoming_edges(source_planning, matches);
	if (incoming_dependency) {
		return incoming_dependency;
	}
	return '???';
}

function render_players_el(parentNode, setup, team_id, match, show_player_status, style) {
	const team = setup.teams[team_id];

	const nat0 = team.players[0] && team.players[0].nationality;
	if (curt.is_nation_competition && nat0) {
		cflags.render_flag_el(parentNode, nat0);
	}

	if (team.players.length > 0) {
		render_player_el(parentNode, team.players[0], match._id, setup.now_on_court, show_player_status, style, team.players.length > 1 ? true : false, match);
	} else {
		const dependency = _format_participant_dependency(match, team_id, curt.matches);
		uiu.el(parentNode, 'span', 'ls-participant-dependency', dependency);
	}

	if (team.players.length > 1) {
		uiu.el(parentNode, 'span', {}, ' / ');

		const nat1 = team.players[1] && team.players[1].nationality;
		const p1_el = uiu.el(parentNode, 'span', {
			'style': 'white-space: pre',
		});
		if (curt.is_nation_competition && nat1 && (nat1 !== nat0)) {
			cflags.render_flag_el(p1_el, nat1);
		}

		render_player_el(parentNode, team.players[1], match._id, setup.now_on_court, show_player_status, style, true, match);
	}
}

function participant_check_in_locked(role) {
	return (role === 'umpire' || role === 'service_judge') && curt.btp_settings?.check_in_per_match === false;
}

function update_participant_check_in(element, participant, view) {
	const locked = participant_check_in_locked(view.role);
	const checked = locked || !!participant.checked_in;
	const editable = view.show_check_in_status && participant.btp_id != null && participant.btp_id >= 0 && !locked;
	row_classes(element, {checked_in:view.show_check_in_status && checked,
		not_checked_in:view.show_check_in_status && !checked, no_status:!view.show_check_in_status,
		can_check_in:editable && !checked, can_check_out:editable && checked});
	row_class(view.name, 'person_status_target', editable);
	if (typeof cleitstand !== 'undefined') cleitstand.participant?.(element);
}

function render_match_participant_el(parentNode, participant, match_id, role, icon_class, show_check_in_status = true) {
	const technical_official_check_in_locked = participant_check_in_locked(role);
	const participant_checked_in = technical_official_check_in_locked ? true : !!(participant && participant.checked_in);
	const participant_status = show_check_in_status && participant_checked_in ? 'checked_in' : (show_check_in_status ? 'not_checked_in' : 'no_status');
	const participant_el = uiu.el(parentNode, 'span', {
		'class': 'person ' + participant_status,
		'data-btp_id': participant.btp_id,
		'data-match_id': match_id,
	});
	uiu.el(participant_el, 'div', icon_class, '');
	const name_el = uiu.el(participant_el, 'span', 'name', participant.name || short_name(participant.firstname, participant.lastname || participant.surname, participant.name));
	const view = { role, show_check_in_status, name: name_el };
	participant_views.set(participant_el, view);
	update_participant_check_in(participant_el, participant, view);

	if (show_check_in_status && participant.btp_id != null && participant.btp_id >= 0) {
		name_el.addEventListener('click', function(ev) {
			if (participant_check_in_locked(role)) return;
			const match = utils.find(curt.matches || [], match => match._id === match_id);
			const current = role === 'tabletoperator'
				? match?.setup.tabletoperators?.find(person => String(person.btp_id) === String(participant.btp_id))
				: match?.setup[role];
			if (!current) return;
			send({
				type: 'match_participant_check_in',
				match_id,
				role,
				participant_id: participant.btp_id,
				checked_in: !current.checked_in,
				tournament_key: curt.key
			}, function (err) {
				if (err) {
					return cerror.net(err);
				}
			});
			ev.stopPropagation();
			ev.preventDefault();
		}, false);
	}

	return participant_el;
}

function render_player_entry_status_badge(player_el, match, player) {
	const sibling = player_el.previousElementSibling;
	let badge = player_el.querySelector(':scope > .btp_entry_status_badge') || (sibling?.classList.contains('btp_entry_status_badge') ? sibling : null);
	const status = btp_entry_status.player_blocking_status(match, player);
	if (!status) {if (badge) badge.remove();return;}
	const description = ci18n('match:player:entry_blocked', { event_name: match.setup.event_name || '', status });
	if (!badge) {
		badge = uiu.el(null, 'span', {'class':'btp_entry_status_badge','role':'img'});
		uiu.el(badge, 'span', {'class':'btp_entry_status_badge_label','aria-hidden':'true'});
		player_el.parentNode.insertBefore(badge, player_el);
	}
	for (const [name,value] of [['data-entry-status',status],['aria-label',description],['title',description]]) if (badge.getAttribute(name) !== value) badge.setAttribute(name,value);
	row_text(badge.querySelector('.btp_entry_status_badge_label'),status);
}

function render_player_el(parentNode, player, match_id, now_on_court, show_player_status, style, is_doubles, match) {
	let player_status = get_player_status(player, now_on_court, show_player_status, match);
	const player_check_in_locked = is_player_check_in_locked(player, match);
	const tablet_court = active_tabletoperator_court_for_player(player);
	const player_name = (style === 'public' || style === 'upcoming' && is_doubles) ?  short_name(player.firstname, player.lastname) : player.name;
	let player_element = uiu.el(parentNode, 'span', {
		'class' : 'person player ' + player_status + (style === 'public' || style === 'upcoming' ? '_public' : ''),
		'data-btp_id' : player.btp_id,
		'data-match_id': match_id,
	}, player_name.replace(' ', '\xa0'));
	if (player_status === 'entry_blocked') {
		player_element.title = ci18n('match:player:entry_blocked', { event_name: match.setup.event_name || '', status: btp_entry_status.player_blocking_status(match, player) });
	}
	render_player_entry_status_badge(player_element, match, player);

	if(player.check_in_per_match && !player_check_in_locked) {
		if(player_status == "checked_in") {
			player_element.classList.add("can_check_out");
		} else if (player_status == "not_checked_in") {
			player_element.classList.add("can_check_in");
		}
	}


	player_element.addEventListener("click", (ev) => {
		const current_match = utils.find(curt.matches || [], m => m._id === match_id) || match;
		const current_player = (current_match?.setup?.teams || []).flatMap(t => t.players || [])
			.find(p => String(p.btp_id) === String(player.btp_id)) || player;
		const current_status = get_player_status(current_player, current_match?.setup?.now_on_court, show_player_status, current_match);
		const board_locked = typeof cleitstand !== 'undefined' && cleitstand.active(player_element) && !player_element.hasAttribute('data-check-in-action');
		if(curt.btp_settings.check_in_per_match && !board_locked && !is_player_check_in_locked(current_player, current_match)) {
			send({
				type: 'match_player_check_in',
				match_id,
				player_id: player.btp_id,
				checked_in: (current_status == "not_checked_in"),
				tournament_key: curt.key
			}, function (err) {
				if (err) {
					return cerror.net(err);
				}
			});
		}
		ev.stopPropagation();
		ev.preventDefault();
	}, false);


	if ((player.now_playing_on_court && player_status != "now_on_court") && player_status != "no_status") {
		let parts = player.now_playing_on_court.split("_");
		let court_number = parts[parts.length - 1];
		uiu.el(player_element, 'div', 'court', court_number);
	}

	if(tablet_court) {
		let parts = tablet_court.split("_");
		let court_number = parts[parts.length - 1];
		uiu.el(player_element, 'div', 'tablet_inline', court_number);
	}

	if(is_player_waiting_as_tabletoperator(player)) {
		uiu.el(player_element, 'div', 'tabletoperator_waiting_inline', '');
	}

	if(show_player_status && player_status != "now_on_court" && player_status !== 'entry_blocked') {
		var timer_state = _extract_player_timer_state(player);
		var timer = create_timer(timer_state, player_element, "#ffffff", "#ffffff");
	}
	player_view_states.set(player_element, player_view_signature(player, now_on_court, show_player_status, match, player_element));
	player_views.set(player_element, { now_on_court, show_player_status });
	return player_element;
}

function is_player_waiting_as_tabletoperator(player) {
	const player_btp_id = _participant_btp_key(player);
	if (player_btp_id == null) {
		return false;
	}
	return _get_tabletoperator_status_index().waiting_btp_ids.has(player_btp_id);
}

function active_tabletoperator_court_for_player(player) {
	if (!player) {
		return false;
	}
	const player_btp_id = _participant_btp_key(player);
	if (player_btp_id != null) {
		const tablet_court = _get_tabletoperator_status_index().active_court_by_btp_id.get(player_btp_id);
		if (tablet_court) {
			return tablet_court;
		}
	}
	const matches = Array.isArray(curt && curt.matches) ? curt.matches : null;
	if (matches) {
		return false;
	}
	return player.now_tablet_on_court || false;
}

function is_player_check_in_locked(player, match) {
	return btp_entry_status.player_is_blocked(match, player) ||
		!!(player && (active_tabletoperator_court_for_player(player) || is_player_waiting_as_tabletoperator(player)));
}

function get_player_status(player, now_on_court, show_player_status, match) {
	if (btp_entry_status.player_is_blocked(match, player)) return 'entry_blocked';
	let player_status = "";
	if (!show_player_status) {
		player_status = "no_status";
	} else if(now_on_court) {
		player_status = "now_on_court";
	} else if (player.now_playing_on_court) {
		player_status = "now_playing";
	} else if (player.checked_in) {
		player_status = "checked_in";
	} else {
		player_status = "not_checked_in";
	}



	return player_status;
}

function update_players(m, options) {
	if (!options || options.invalidate !== false) {
		invalidate_tabletoperator_status_index();
	}
	if(m.setup.teams) {
		m.setup.teams.forEach((team) => {
			if(team.players) {
				team.players.forEach((player) => {
					update_player(m._id, player, m.setup.now_on_court, m.btp_winner === undefined, m);
				});
			}
		});
	}

}

function _add_setup_player_btp_ids(setup, ids) {
	if (!setup || !Array.isArray(setup.teams)) {
		return ids;
	}
	setup.teams.forEach((team) => {
		(team && Array.isArray(team.players) ? team.players : []).forEach((player) => {
			const key = _participant_btp_key(player);
			if (key) {
				ids.add(key);
			}
		});
	});
	return ids;
}

function _setup_player_btp_ids(setup) {
	return _add_setup_player_btp_ids(setup, new Set());
}

function player_view_signature(player, now_on_court, show_player_status, match, element) {
	const blocking = btp_entry_status.player_blocking_status(match, player);
	// Finished board rows hide court/tablet badges and have no attendance
	// controls. Their live resource changes must not rebuild hidden indicators
	// or invalidate names; entry-blocking information remains visible.
	if (!show_player_status && typeof cleitstand !== 'undefined' && cleitstand.active(element) && element.closest('.finished_container')) {
		return JSON.stringify(['finished', blocking, blocking ? match?.setup?.event_name : null]);
	}
	return JSON.stringify([
		get_player_status(player, now_on_court, show_player_status, match), player.check_in_per_match,
		is_player_check_in_locked(player, match), blocking, blocking ? match?.setup?.event_name : null,
		player.now_playing_on_court, active_tabletoperator_court_for_player(player), is_player_waiting_as_tabletoperator(player),
		show_player_status ? timer_signature(_extract_player_timer_state(player)) : null,
	]);
}

function patch_player_resource_hint(parent, className, value) {
	let hint = parent.querySelector(':scope > .'+className);
	if (value == null) {if (hint) {hint.remove();return true;}return false;}
	if (!hint) {uiu.el(parent,'div',className,value);return true;}
	if (className === 'tabletoperator_waiting_inline') return false;
	const caption = hint.querySelector('.ls-resource-court') || hint;
	if (caption.textContent === value) return false;
	row_text(caption,value);
	if (hint.classList.contains('ls-resource-hint')) {
		const label = (className === 'court' ? 'Spielt auf Feld ' : 'Tabletbedienung auf Feld ')+value;
		if (hint.title !== label) hint.title = label;
		if (hint.getAttribute('aria-label') !== label) hint.setAttribute('aria-label',label);
	}
	return true;
}

function for_each_player_element(match_id, player_id, callback) {
	if (!get_match_dom_index()) return _for_each_match_bound_element(
		'.player[data-btp_id=' + JSON.stringify(String(player_id)) + ']', match_id, callback);
	const ids = _match_dom_ids(match_id);
	// A player has only a few appearances. Score cells, buttons and role nodes
	// in those rows do not need selector tests for every attendance update.
	for (const element of [...(player_dom_index.get(String(player_id)) || [])]) {
		if (!element.isConnected) forget_match_element(element);
		else if (ids.has(match_dom_keys.get(element)) && element.classList.contains('player')) callback(element);
	}
}

function update_player(match_id, player, now_on_court, show_player_status, match) {
	const player_btp_id = player && player.btp_id;
	if (player_btp_id == null) {
		return;
	}
	for_each_player_element(
		match_id, player_btp_id,
		function(player_el) {
			const signature = player_view_signature(player, now_on_court, show_player_status, match, player_el);
			if (player_view_states.get(player_el) === signature) return;
			const tablet_court = active_tabletoperator_court_for_player(player);
			let player_status = get_player_status(player, now_on_court, show_player_status, match);
			const player_check_in_locked = is_player_check_in_locked(player, match);

			if (player_status === 'entry_blocked') {
				const title = ci18n('match:player:entry_blocked', { event_name: match.setup.event_name || '', status: btp_entry_status.player_blocking_status(match, player) });
				if (player_el.title !== title) player_el.title = title;
			} else if (player_el.classList.contains('entry_blocked') || player_el.classList.contains('entry_blocked_public')) {
				player_el.removeAttribute('title');
			}
			const classes = new Set(player_el.classList), states = ['entry_blocked','now_on_court','now_playing','checked_in','not_checked_in','no_status'];
			const publicView = states.some(name => classes.has(name+'_public'));
			for (const name of states) {classes.delete(name);classes.delete(name+'_public');}
			classes.delete('can_check_out');classes.delete('can_check_in');classes.add(player_status+(publicView ? '_public' : ''));
			if (player.check_in_per_match && !player_check_in_locked) {
				if (player_status === 'checked_in') classes.add('can_check_out');
				else if (player_status === 'not_checked_in') classes.add('can_check_in');
			}
			if (classes.size !== player_el.classList.length || [...classes].some(name => !player_el.classList.contains(name))) player_el.className = [...classes].join(' ');
			render_player_entry_status_badge(player_el, match, player);
			const playing = player.now_playing_on_court && player_status !== 'now_on_court' && player_status !== 'no_status';
			let layoutChanged = patch_player_resource_hint(player_el,'court',playing ? String(player.now_playing_on_court).split('_').at(-1) : null);
			layoutChanged = patch_player_resource_hint(player_el,'tablet_inline',tablet_court ? String(tablet_court).split('_').at(-1) : null) || layoutChanged;
			layoutChanged = patch_player_resource_hint(player_el,'tabletoperator_waiting_inline',is_player_waiting_as_tabletoperator(player) ? '' : null) || layoutChanged;
			layoutChanged = update_match_timer(player_el,show_player_status && player_status !== 'now_on_court' && player_status !== 'entry_blocked' ? _extract_player_timer_state(player) : null,'#ffffff','#ffffff') || layoutChanged;
			if (typeof cleitstand !== 'undefined') cleitstand.player(player_el,{layoutChanged});
			player_view_states.set(player_el, signature);
			player_views.set(player_el, { now_on_court, show_player_status });

	});
}

function update_player_status_indicators_for_player_ids(player_ids, options) {
	if (!Array.isArray(curt && curt.matches)) {
		return;
	}
	const wanted_ids = player_ids instanceof Set
		? player_ids
		: new Set((player_ids || []).map(String));
	if (wanted_ids.size === 0) {
		return;
	}
	if (!options?.immediate && typeof cleitstand !== 'undefined' && cleitstand.deferUpdate) {
		const source = curt;
		let pending = deferred_player_status.get(source);
		if (!pending) deferred_player_status.set(source, pending = new Set());
		if (cleitstand.deferUpdate('players.status', () => {
			deferred_player_status.delete(source);
			if (curt === source) update_player_status_indicators_for_player_ids(pending, { immediate: true, invalidate: false });
		})) {
			for (const id of wanted_ids) pending.add(id);
			// Models are already current. Invalidate immediately for row creation
			// during the block, but refresh shared player badges once at its end.
			if (!options || options.invalidate !== false) invalidate_tabletoperator_status_index();
			return;
		}
	}
	if (!options || options.invalidate !== false) {
		invalidate_tabletoperator_status_index();
	}
	_matches_for_player_status_ids(wanted_ids).forEach((match) => {
		const setup = match && match.setup;
		if (!setup || !Array.isArray(setup.teams)) {
			return;
		}
		setup.teams.forEach((team) => {
			(team && Array.isArray(team.players) ? team.players : []).forEach((player) => {
				const key = _participant_btp_key(player);
				if (key && wanted_ids.has(key)) {
					update_player(match._id, player, setup.now_on_court, match.btp_winner === undefined, match);
				}
			});
		});
	});
}

function update_player_status_indicators_for_match_players(match, options) {
	const ids = new Set();
	for (const setup of [match?.setup, options?.previous_setup]) {
		_add_setup_player_btp_ids(setup, ids);
		for (const participant of setup?.tabletoperators || []) {
			const id = _participant_btp_key(participant);
			if (id && Number(id) >= 0) ids.add(id);
		}
	}
	update_player_status_indicators_for_player_ids(ids, options);
}

function update_all_player_status_indicators() {
	if (!Array.isArray(curt && curt.matches)) {
		return;
	}
	invalidate_tabletoperator_status_index();
	curt.matches.forEach((match) => {
		if (match && match.setup) {
			update_players(match, { invalidate: false });
		}
	});
}

function refresh_player_pause_timers() {
	for (const match of curt.matches || []) {
		const players = new Map((match.setup?.teams || []).flatMap(team => team.players || []).filter(Boolean).map(player => [String(player.btp_id), player]));
		_for_each_match_bound_element('.player', match, element => {
			const view = player_views.get(element), player = players.get(element.dataset.btp_id);
			if (!view?.show_player_status || !player) return;
			const status = get_player_status(player, view.now_on_court, view.show_player_status, match);
			const state = status !== 'now_on_court' && status !== 'entry_blocked' ? _extract_player_timer_state(player) : null;
			if (update_match_timer(element, state, '#ffffff', '#ffffff') && typeof cleitstand !== 'undefined') cleitstand.timerVisibilityChanged?.(element);
			player_view_states.set(element, player_view_signature(player, view.now_on_court, view.show_player_status, match, element));
		});
	}
}

function refresh_match_settings(changed_fields) {
	const fields = new Set(changed_fields);
	if (fields.has('pause_duration_ms')) refresh_player_pause_timers();
	if (!fields.has('language') && !fields.has('check_in_per_match')) return;
	for (const match of curt.matches || []) {
		if (fields.has('language')) update_match_score(match);
		if (!fields.has('check_in_per_match')) continue;
		_for_each_match_bound_data_element(match, element => {
			if (element.classList.contains('player') && typeof cleitstand !== 'undefined') cleitstand.player(element);
			const view = participant_views.get(element);
			if (!view) return;
			const participant = view.role === 'tabletoperator'
				? match.setup.tabletoperators?.find(person => String(person.btp_id) === element.dataset.btp_id)
				: match.setup[view.role];
			if (participant) update_participant_check_in(element, participant, view);
		});
	}
}

	function remove_match_from_gui(m, old_section) {
		switch (old_section) {
			case 'finished':
			case 'unassigned':
				_for_each_match_bound_element('.match', m, (match_row_el) => {
					if (match_row_el.dataset?.court_id != null) return;
					const container = old_section === 'unassigned' ? match_row_el.closest('.unassigned_container') : null;
					match_row_el.remove();
					if (container && typeof cleitstand !== 'undefined') cleitstand.refreshDates?.(container);
				});
				if (old_section === 'finished' && typeof cleitstand !== 'undefined') cleitstand.refreshFinished?.();
				break;
			default:
				const old_court_id = old_section.slice(6, old_section.length);
				const old_court = utils.find(curt.courts, c => c._id === old_court_id);
				const main_container = document.getElementsByClassName('main_upcoming');
				if (main_container.length > 0){
					for_each_court_row(old_court_id, (match_row_el) => {
						match_row_el.innerHTML = "";
						render_empty_court_row(match_row_el, old_court, 'public', false);
					});
				} else {
					for_each_court_row(old_court_id, (match_row_el) => {
						match_row_el.innerHTML = "";
						render_empty_court_row(match_row_el, old_court, 'plain', true);
					});
				}
				break;
		}
	}

function add_match(m, section) {
	invalidate_player_status_match_index();
	insert_new_match_row(m, section);
}

function insert_new_match_row(m, section) {
	switch (section) {
		case 'finished':
			uiu.qsEach('.finished_container', (finished_container) => {
				const tbody = finished_container.querySelector('.match_table > tbody');
				const match_row_el = uiu.el(tbody, 'tr', {'class' : 'match highlight_' + m.setup.highlight , 'data-match_id': m._id});
				render_match_row(match_row_el, m, null, 'default', false, curt.tabletoperator_enabled);
				if (typeof cleitstand !== 'undefined' && cleitstand.active(match_row_el)) {cleitstand.refreshFinished();return;}
				for (const child of tbody.children) {
					if (child === match_row_el) {
						continue;
					}
					const child_match = utils.find(curt.matches, m => m._id === child.dataset.match_id);
					if(child_match && cmp_finished_match_order(m, child_match) < 0) {
						tbody.insertBefore(match_row_el, child);
						break;
					}
				}
			});
			break;
		case 'unassigned':
			uiu.qsEach('.unassigned_container', (unassigned_container) => {
				const tbody = unassigned_container.querySelector('.match_table > tbody');
				const match_row_el = uiu.el(tbody, 'tr', {'class' : 'match highlight_' + m.setup.highlight , 'data-match_id': m._id});
				render_match_row(match_row_el, m, null, 'unasigned', true, curt.tabletoperator_enabled);
				if (typeof cleitstand !== 'undefined' && cleitstand.refreshPlanned?.(match_row_el)) return;
				for (const child of tbody.children) {
					const child_btp_id = child.dataset.match_id;
					const child_match = utils.find(curt.matches, m => m._id === child_btp_id);
					if(child_match) {
						if(cmp_scheduled_match_order(m, child_match) < 0) {
							tbody.insertBefore(match_row_el, child);
							break;
						}
					}
				}
			});
			break;
		default:
			const court = utils.find(curt.courts, c => c._id === m.setup.court_id);
			for_each_court_row(m.setup.court_id, (match_row_el) => {
				match_row_el.innerHTML = "";
				const closest = match_row_el.closest('.main_upcoming');
				if(Boolean(closest)) {
					render_match_row(match_row_el, m, court, 'public', );
				} else {
					render_match_row(match_row_el, m, court, 'plain', false, false);
				}
			});
			break;
	}
}

function update_entry_status_labels(match) {
	const players = new Map((match.setup.teams || []).flatMap(team => team.players || []).map(player => [String(player.btp_id), player]));
	_for_each_match_bound_element('.player', match, element => {
		if (!element.classList.contains('entry_blocked') && !element.classList.contains('entry_blocked_public')) return;
		const player = players.get(element.dataset.btp_id);
		const status = player && btp_entry_status.player_blocking_status(match, player);
		if (!status) return;
		const description = ci18n('match:player:entry_blocked', { event_name: match.setup.event_name || '', status });
		if (element.title !== description) element.title = description;
		const badge = element.querySelector('.btp_entry_status_badge') || element.previousElementSibling;
		if (badge?.classList.contains('btp_entry_status_badge')) {if (badge.title !== description) badge.title = description;if (badge.getAttribute('aria-label') !== description) badge.setAttribute('aria-label', description);}
		if (typeof cleitstand !== 'undefined') cleitstand.player(element);
		const view = player_views.get(element);
		if (view) player_view_states.set(element, player_view_signature(player, view.now_on_court, view.show_player_status, match, element));
	});
}

function update_match_metadata(match, fields) {
	if (fields.includes('event_name')) update_entry_status_labels(match);
	const section = calc_section(match);
	_for_each_match_bound_element('tr', match, row => {
		if (row.dataset?.court_id != null && section !== 'court_' + row.dataset.court_id) return;
		if (row.hasAttribute('data-ls-deferred')) {defer_finished_row(row, match);cleitstand.refreshFinished(row,match);return;}
		if (typeof cleitstand !== 'undefined' && cleitstand.updateMatchMetadata?.(row, match, fields)) return;
		const number = row.querySelector('td.match_num');
		if (number && fields.includes('match_num')) uiu.text(number, match.setup.match_num);
		if (fields.some(field => ['scheduled_time_str', 'match_name', 'event_name'].includes(field))) {
			const property = row.querySelector('td.match_properties');
			if (property) {
				const setup = match.setup;
				uiu.text(property, (setup.scheduled_time_str ? setup.scheduled_time_str + ' ' : '') + (setup.match_name ? setup.match_name + ' ' : '') + setup.event_name);
			}
		}
	});
}

function row_text(node, value) {
	const text = String(value ?? '');
	const child = [...node.childNodes].find(child => child.nodeType === 3);
	if (child) {if (child.nodeValue !== text) child.nodeValue = text;}
	else node.prepend(document.createTextNode(text));
}

function update_match_player_names(match) {
	_for_each_match_bound_element('tr', match, row => {
		if (typeof cleitstand === 'undefined' || !cleitstand.active(row)) return;
		if (row.hasAttribute('data-ls-deferred')) {cleitstand.refreshFinished(row,match);return;}
		for (const [index, selector] of ['.team-one', '.team-two'].entries()) {
			const players = [...(row.querySelector(selector)?.querySelectorAll('.player') || [])];
			for (const [number, player] of match.setup.teams[index].players.entries()) {
				const target = players[number];if (!target) continue;
				row_text(target, (player.name || short_name(player.firstname, player.lastname || player.surname)).replace(' ', '\xa0'));
			}
		}
		cleitstand.refreshPlayerNames(row, match);
		const view = row_content_views.get(row);
		if (view) view.previous.teams = JSON.parse(JSON.stringify(match.setup.teams));
	});
}

function row_class(node, name, enabled) {
	if (node.classList.contains(name) !== enabled) node.classList.toggle(name, enabled);
}

function row_classes(node, flags) {
	const classes = new Set(node.classList);let changed = false;
	for (const [name,active] of Object.entries(flags)) {
		if (classes.has(name) === !!active) continue;
		changed = true;if (active) classes.add(name);else classes.delete(name);
	}
	if (changed) node.className = [...classes].join(' ');
}

function row_children(parent, wanted) {
	const keep = new Set(wanted);
	for (const child of [...parent.childNodes]) if (!keep.has(child)) child.remove();
	let next = parent.firstChild;
	for (const child of wanted) {
		if (child !== next) parent.insertBefore(child, next);
		next = child.nextSibling;
	}
}

function row_button(parent, selector, wanted, title, handler, match) {
	let button = parent.querySelector(selector);
	if (!wanted) {button?.remove();return null;}
	if (!button) button = create_match_button(parent, 'vlink '+selector.slice(1), title, handler, match._id);
	return button;
}

function patch_row_team(parent, match, index, previous, show_status, show_add_tabletoperator) {
	const setup = match.setup, team = setup.teams[index], blocked = btp_entry_status.blocked_players(match).length > 0;
	const key = (id, index) => id == null || id === 'undefined' || id === 'null' ? 'index:'+index : String(id);
	const players = new Map([...parent.querySelectorAll('.player')].map((node, index) => [key(node.dataset.btp_id, index), node]));
	const wanted = [], style = parent.closest('tr').dataset.style, planned = style === 'unasigned';
	const second = row_button(parent, '.match_second_call_button', !planned && !show_add_tabletoperator && !blocked,
		index ? 'match:secondcallteamtwo' : 'match:secondcallteamone', index ? on_second_call_team_two_button_click : on_second_call_team_one_button_click, match);
	const preparation = row_button(parent, '.match_second_preparation_call_button', planned && setup.highlight >= 1 && !blocked,
		index ? 'match:secondcallteamtwo' : 'match:secondcallteamone', index ? on_second_preparation_call_team_two_button_click : on_second_preparation_call_team_one_button_click, match);
	if (!index) wanted.push(...[second, preparation].filter(Boolean));
	let separator = [...parent.children].find(node => node.classList.contains('ls-team-separator') || node.textContent.trim() === '/');
	const flags = [...parent.querySelectorAll('img[data-nationality]')];
	for (const [number, person] of (team.players || []).entries()) {
		if (number) {separator ||= document.createElement('span');row_class(separator,'ls-team-separator',true);row_text(separator, ' / ');wanted.push(separator);}
		if (curt.is_nation_competition && person.nationality && (!number || person.nationality !== team.players[0].nationality)) {
			let flag = flags.find(node => node.dataset.nationality === person.nationality && !wanted.includes(node));
			if (!flag) {const holder = document.createElement('span');cflags.render_flag_el(holder, person.nationality);flag = holder.firstElementChild;}
			wanted.push(flag);
		}
		let player = players.get(key(person.btp_id, number));
		players.delete(key(person.btp_id, number));
		if (!player) {
			player = render_player_el(parent, person, match._id, setup.now_on_court, show_status, style, team.players.length > 1, match);
			cleitstand.player(player);
		}
		else {
			const old = previous?.players?.find(item => String(item.btp_id) === String(person.btp_id));
			if (!old || old.name !== person.name || old.firstname !== person.firstname || old.lastname !== person.lastname || old.surname !== person.surname) row_text(player, (person.name || short_name(person.firstname, person.lastname || person.surname)).replace(' ', '\xa0'));
		}
		wanted.push(player);
	}
	if (!team.players?.length) {
		const dependency = parent.querySelector('.ls-participant-dependency') || document.createElement('span');
		row_class(dependency,'ls-participant-dependency',true);row_text(dependency, _format_participant_dependency(match, index, curt.matches));wanted.push(dependency);
	}
	if (index) wanted.push(...[preparation, second].filter(Boolean));
	row_children(parent, wanted);
	row_class(parent, 'incomplete', !team.players?.length);
	row_class(parent, 'match_team_won', match.team1_won === (index === 0));
}

function row_person_content(person) {
	if (!person) return null;
	const {checked_in, ...content} = person;
	return content;
}

function patch_row_officials(cell, match, previous, style) {
	const setup = match.setup, show_status = style === 'unasigned', planned = show_status && setup.highlight >= 1;
	const wanted = [];
	for (const [role, symbol, second_title, second_handler, preparation_handler] of [
		['umpire', 'umpire', 'match:secondcallumpire', on_second_call_umpire_button_click, on_second_preparation_call_umpire_button_click],
		['service_judge', 'service_judge', 'match:secondcallservicejudge', on_second_call_servicejudge_button_click, on_second_preparation_call_servicejudge_button_click],
	]) {
		const person = setup[role], permitted = person?.name && (role !== 'service_judge' || setup.umpire?.name);
		let node = [...cell.querySelectorAll(':scope > .person')].find(node => participant_views.get(node)?.role === role);
		if (!permitted) {node?.remove();continue;}
		if (node && !utils.deep_equal(row_person_content(previous?.[role]), row_person_content(person))) {
			// Keep the role's existing name and handler when the identity survives.
			if (String(node.dataset.btp_id) === String(person.btp_id)) row_text(participant_views.get(node).name, person.name);
			else {node.remove();node = null;}
		}
		node ||= render_match_participant_el(cell, person, match._id, role, symbol, show_status);
		update_participant_check_in(node, person, participant_views.get(node));
		if (role === 'umpire') {
			const icon = node.querySelector('.umpire'), can_add = !setup.service_judge?.name;
			row_class(icon, 'can_add_service_judge', can_add);
			icon.removeEventListener('click', on_add_service_judge_button);
			if (can_add) {
				const title = ci18n('match:add_service_judge');if (icon.title !== title) icon.title = title;
				if (icon.dataset.match_id !== String(match._id)) icon.dataset.match_id = match._id;
				icon.addEventListener('click', on_add_service_judge_button);
			} else if (icon.hasAttribute('title')) icon.removeAttribute('title');
		}
		row_button(node, '.match_second_preparation_call_button', planned, second_title, preparation_handler, match);
		row_button(node, '.match_second_call_button', !show_status, second_title, second_handler, match);
		wanted.push(node);
	}
	let tablet = cell.querySelector(':scope > .tablet_operator');
	if (setup.tabletoperators?.length) {
		if (!tablet) {tablet = uiu.el(cell, 'div', 'tablet_operator');uiu.el(tablet, 'div', 'operators');}
		const people = tablet.querySelector('.operators');
		const pair = people.querySelector('.operator-pair'), members = pair && [...pair.querySelectorAll('.pair-member')];
		if (pair && members.length === setup.tabletoperators.length && !curt.tabletoperator_split_doubles) {
			for (const [index,person] of setup.tabletoperators.entries()) if (!utils.deep_equal(row_person_content(previous?.tabletoperators?.[index]),row_person_content(person))) {
				row_text(members[index],(person.name || short_name(person.firstname,person.lastname || person.surname))+(index < members.length-1 ? ' /' : ''));
			}
		} else {
			const old = new Map([...people.querySelectorAll('.person')].filter(node => participant_views.has(node)).map(node => [node.dataset.btp_id,node]));
			const participants = setup.tabletoperators.map(person => {
				let node = old.get(String(person.btp_id));
				if (!node) node = render_match_participant_el(people, person, match._id, 'tabletoperator', 'tablet', show_status);
				else {
					const before = previous?.tabletoperators?.find(value => String(value.btp_id) === String(person.btp_id));
					if (!utils.deep_equal(row_person_content(before),row_person_content(person))) row_text(participant_views.get(node).name,person.name || short_name(person.firstname,person.lastname || person.surname));
					update_participant_check_in(node, person, participant_views.get(node));
				}
				return node;
			});
			row_children(people,participants);
		}
		row_button(tablet, '.match_second_preparation_call_button', planned, 'match:secondcaltabletoperator', on_second_preparation_call_tabletoperator_button_click, match);
		row_button(tablet, '.match_second_call_button', !show_status, 'match:secondcaltabletoperator', on_second_call_tabletoperator_button_click, match);
		wanted.push(tablet);
	}
	if (!setup.umpire && !setup.tabletoperators?.length) {
		let empty = cell.querySelector('.no_umpire')?.closest('.person');
		if (!empty) {empty = uiu.el(cell, 'span', 'person');create_match_button(empty, 'vlink no_umpire'+(show_status ? ' no_umpire_add' : ''), 'match:add_umpire', on_add_officials_button, match._id);uiu.el(empty, 'span', 'match_no_umpire', ci18n('No umpire'));}
		wanted.push(empty);
	}
	row_children(cell, wanted);
}

function patch_board_match_row(row, match, section) {
	if (typeof cleitstand === 'undefined' || !cleitstand.active(row) || !row.classList.contains('ls-match')) return false;
	// A mounted board owns these cells for the lifetime of this rendering.
	// Compare the last rendered setup and reconcile only changed contents;
	// keep DOM objects, handlers, focus and layout caches for everything else.
	const view = row_content_views.get(row) || {previous: {}, match_id: match._id};
	view.cells ||= {
		teams: [row.querySelector('.team-one'), row.querySelector('.team-two')], officials: row.querySelector('.umpire_and_tablet'),
		calls: row.querySelector('.call_td'), shuttles: row.querySelector('.match_shuttle_count'),
		score: row.querySelector('.match_score'), properties: [...row.querySelectorAll('.match_properties,.match_discipline,.match_round')],
	};
	const before = view.previous, setup = match.setup, planned = section === 'unassigned', style = row.dataset.style;
	const player_fields = ['teams', 'links', 'now_on_court', 'highlight', 'is_doubles'];
	const shared_players_changed = player_fields.filter(field => field !== 'teams').some(field => !utils.deep_equal(before[field], setup[field]));
	const team_changes = [0,1].map(index => shared_players_changed || !utils.deep_equal(before.teams?.[index],setup.teams?.[index]));
	const players = team_changes.some(Boolean);
	const officials = ['umpire', 'service_judge', 'tabletoperators', 'highlight'].some(field => !utils.deep_equal(before[field], setup[field]));
	const place = ['court_id', 'location_id', 'preparation_call_deferred'].some(field => before[field] !== setup[field]);
	if (players) for (const [index, cell] of view.cells.teams.entries()) if (cell && team_changes[index]) patch_row_team(cell, match, index, before.teams?.[index], planned, !!curt.tabletoperator_enabled && (planned || section === 'finished'));
	for (const [index, cell] of view.cells.teams.entries()) if (cell) row_class(cell, 'match_team_won', match.team1_won === (index === 0));
	if (officials && view.cells.officials) patch_row_officials(view.cells.officials, match, before, style);
	for (const name of [...row.classList]) if (name.startsWith('highlight_') && name !== 'highlight_'+(setup.highlight || 0)) row.classList.remove(name);
	row_class(row, 'highlight_'+(setup.highlight || 0), true);
	row_class(row, 'preparation_call_deferred', setup.preparation_call_deferred === true);
	const complete = match_has_complete_teams(match);
	for (const cell of view.cells.properties) row_class(cell, 'incomplete', !complete);
	if (view.cells.score) row_class(view.cells.score, 'match_score_current', setup.now_on_court === true);
	if (planned) {
		if (row.draggable !== complete) row.draggable = complete;row_class(row, 'complete', complete);
		if (complete) {row.addEventListener('dragstart', drag);row.addEventListener('dragend', dragend);}
		else {row.removeEventListener('dragstart', drag);row.removeEventListener('dragend', dragend);}
	}
	if (!planned && section !== 'finished' && view.cells.calls) {
		const allowed = !btp_entry_status.blocked_players(match).length;
		row_button(view.cells.calls, '.match_manual_call_button', allowed, 'match:manualcall', on_announce_match_manually_button_click, match);
		row_button(view.cells.calls, '.match_begin_to_play_button', allowed, 'match:begintoplay', on_begin_to_play_button_click, match);
	}
	if (view.cells.shuttles) {
		row_class(view.cells.shuttles, 'match_shuttle_count_display_active', !!match.shuttle_count);
		const number = view.cells.shuttles.querySelector('.match_shuttle_count_number');if (number) row_text(number, match.shuttle_count || '');
	}
	const metadata = ['scheduled_date', 'scheduled_time_str', 'match_num', 'event_name', 'match_name'].filter(field => before[field] !== setup[field]);
	cleitstand.refreshRow(row, match, {players, officials, place, metadata});
	if (['counting', 'scoring_format'].some(field => !utils.deep_equal(before[field], setup[field]))) cleitstand.refreshScoreLayout();
	view.previous = JSON.parse(JSON.stringify(setup));row_content_views.set(row, view);
	update_match_score(match);
	return true;
}

function update_match_row(m, new_section, {orderChanged = true} = {}) {
	_for_each_match_bound_element('tr', m, (match_row_el) => {
		// A field is a fixed slot, even if an older client left the previous
		// match ID on it. Result/list updates must never repurpose that slot.
		if (match_row_el.dataset?.court_id != null && new_section !== 'court_' + match_row_el.dataset.court_id) return;
		if (new_section === 'finished' && match_row_el.hasAttribute('data-ls-deferred')) {
			defer_finished_row(match_row_el, m);cleitstand.refreshFinished(match_row_el,m);return;
		}
		if (patch_board_match_row(match_row_el, m, new_section)) {
			// The board sorts finished rows when their displayed times or sort
			// fields change. A player/official correction cannot change that order.
			if (new_section !== 'finished' && orderChanged) reorder_match_row(m, new_section);
			return;
		}
		match_row_el.innerHTML = '';

		switch (new_section) {
			case 'finished':
				render_match_row(match_row_el, m, null, 'default', false, curt.tabletoperator_enabled);
				reorder_finished_match_row(m);
				break;
			case 'unassigned':
				match_row_el.setAttribute('class', 'match highlight_' + (m.setup.highlight ? m.setup.highlight : 0));
				render_match_row(match_row_el, m, null, 'unasigned', true, curt.tabletoperator_enabled);
				if (preparation_call_status_enabled()) {
					update_preparation_row_status(match_row_el, m);
					if (typeof cleitstand !== 'undefined') cleitstand.decorateControls(match_row_el);
				}
				if (orderChanged) reorder_match_row(m, new_section);
				break;
			default:
				const court = utils.find(curt.courts, c => c._id === m.setup.court_id);
				const closest = match_row_el.closest('.main_upcoming');
				if(Boolean(closest)) {
					render_match_row(match_row_el, m, court, 'public');
				} else {
					render_match_row(match_row_el, m, court, 'plain', false, false);
				}
				break;
		}
	});
}

function reorder_finished_match_row(m) {
	reorder_match_row(m, 'finished');
}

function reorder_match_row(m, section) {
	if (section !== 'unassigned' && section !== 'finished') return;
	const compare = section === 'finished' ? cmp_finished_match_order : cmp_scheduled_match_order;
	const matches = new Map(curt.matches.map(match => [match._id, match]));
	_for_each_match_bound_element('tr', m, (match_row_el) => {
		if (match_row_el.dataset?.court_id != null) return;
		// The board owns the selected result order. Do not first move every
		// updated row using the legacy order and then sort the same table again.
		if (section === 'finished' && typeof cleitstand !== 'undefined' && cleitstand.active(match_row_el)) return;
		if (section === 'unassigned' && typeof cleitstand !== 'undefined' && cleitstand.refreshPlanned?.(match_row_el)) return;
		const tbody = match_row_el.parentElement;
		if (!tbody || tbody.tagName !== 'TBODY') return;
		let before = null;
		for (const child of tbody.children) {
			if (child === match_row_el) {
				continue;
			}
			const child_match = matches.get(child.dataset.match_id);
			if (child_match && compare(m, child_match) < 0) {
				before = child;
				break;
			}
		}
		if (match_row_el.nextElementSibling !== before) tbody.insertBefore(match_row_el, before);
		if (section === 'unassigned' && typeof cleitstand !== 'undefined') cleitstand.refreshDates?.(match_row_el.closest('.unassigned_container'));
	});
	if (section === 'finished' && typeof cleitstand !== 'undefined') cleitstand.refreshFinished?.();
}

function update_match(m, old_section, new_section, {warningsChanged = true, orderChanged = true} = {}) {
	invalidate_tabletoperator_status_index();
	invalidate_player_status_match_index();
	if(old_section != new_section) {
		remove_match_from_gui(m, old_section);
		insert_new_match_row(m, new_section);
	} else {
		update_match_row(m, new_section, {orderChanged});
	}
	if (warningsChanged) refresh_unassigned_status_context();
	if (new_section === 'unassigned') {
		const authoritative = (curt.locations || []).every(location => Array.isArray(
			curt.location_preparation_selection_by_location_id?.[String(location._id)]?.manual_callable_match_ids));
		refresh_unassigned_preparation_context(false, authoritative
			? {match_ids:new Set([String(m._id)]),boundaries:false,header:false} : null);
	}
	update_preparation_demand_court_markers();
}

var reported_match_timer_errors = {};

function timer_signature(state) {
	return JSON.stringify(state ? [state.timer, state.settings?.negative_timers, state.lang, state.bgColor] : null);
}

function current_match_timer_state(match) {
	const state = _extract_match_timer_state(match);
	return state && timer.calc(state, get_effective_test_clock_now_ms())?.visible ? state : _extract_preparation_timer_state(match);
}

function update_match_timer(parent, state, default_color = '#cccccc', exigent_color = '#ff0000') {
	let view = match_timer_views.get(parent);
	if (!view || (view.handle && view.handle.element.parentNode !== parent)) {
		// The board moves the native timer into a span. Adopt its existing
		// handle instead of starting another clock after that DOM move.
		const element = parent.querySelector?.('.timer'), handle = element && timer_views.get(element);
		view = { handle, element, signature: handle?.signature };match_timer_views.set(parent, view);
	}
	const signature = timer_signature(state);
	if (view.signature === signature) return false;
	if (state && view.handle?.setState) {
		view.handle.setState(state);view.signature = signature;
		return true;
	}
	const previous = view.handle?.element || view.element;
	view.handle?.stop();previous?.remove();
	view.signature = signature;
	view.handle = create_timer(state, parent, default_color, exigent_color);
	view.element = view.handle?.element;
	return !!(previous || view.handle);
}

function create_timer(timer_state, parent, default_color, exigent_color) {

	if (!timer_state) {
		return;
	}

	var tv = timer.calc(timer_state, get_effective_test_clock_now_ms());

	if(!tv || !tv.visible){
		return;
	}


	var bgColor = timer_state.bgColor;
	let el = uiu.el(parent, 'div', { class: 'timer', style: ('background-color:' + bgColor +'; color:' + default_color +';')}, tv.str);

	var tobj = {};
	var has_updated = false;
	let stopped = false, rendered_warning, rendered_overdue, rendered_visible;
	let near_viewport = true, stop_visibility = null;

	var clear_pending_update = function() {
		if (tobj.timeout != null) {
			if(typeof tobj.timeout === 'function')tobj.timeout();else clearTimeout(tobj.timeout);
			tobj.timeout = null;
		}
	};

	const update = function(force = false) {
		if (typeof btsAdminUpdates !== 'undefined' && btsAdminUpdates.hasLocalSubscribers() && !btsAdminUpdates.isDispatching()) {
			return btsAdminUpdates.dispatch({ type: 'local-update', ctype: 'timer_tick', val: { parent_class: parent.className } }, force ? () => update_timer(true) : update_timer);
		}
		return update_timer(force);
	};
	var update_timer = function(force = false) {
		if (stopped) return;
		const is_attached = document.body.contains(el);
		// The first update can precede insertion. Later ticks must stop even
		// when that row was discarded before its timer was ever attached.
		if (!is_attached && has_updated) {
			stopped = true;
			clear_pending_update();
			stop_visibility?.();stop_visibility=null;
			return;
		}
		has_updated = true;
		// Offscreen clocks still use their real state/time when they re-enter
		// the viewport. Repainting hundreds of unseen second counters otherwise
		// lays out the large table up to ten times per second between points.
		if (!near_viewport && !force) {clear_pending_update();return;}

		var tv = timer.calc(timer_state, get_effective_test_clock_now_ms());
		if (!tv) {
			clear_pending_update();
			if (rendered_visible !== false) {
				el.style.display = "none";
				if (typeof cleitstand !== 'undefined') cleitstand.timerVisibilityChanged?.(el);
			}
			rendered_visible = false;
			return;
		}

		var visible = tv.visible;

		if (typeof cleitstand === 'undefined' || !cleitstand.timerDisplay(el, tv.str)) uiu.text(el, tv.str);
		const warning = !!(tv.exigent || (!tv.upwards && tv.ms <= 0));
		const overdue = !tv.upwards && tv.ms < 0;
		if (rendered_warning !== warning) {
			el.classList.toggle('timer_exigent', warning);
			el.style.color = (warning && exigent_color) ? exigent_color : default_color;rendered_warning = warning;
		}
		if (rendered_overdue !== overdue) {el.classList.toggle('timer_overdue', overdue);rendered_overdue = overdue;}

		clear_pending_update();
		if (visible) {
			const requested_delay = Number(tv.next);
			const next_delay = Number.isFinite(requested_delay)
				? Math.max(250, Math.min(1000, requested_delay))
				: 1000;
			if (near_viewport) tobj.timeout = typeof btsTimerUpdates !== 'undefined' ? btsTimerUpdates.schedule(update, next_delay) : setTimeout(update, next_delay);
			if (rendered_visible !== true) el.style.display = "inline-block";
		} else {
			if (rendered_visible !== false) el.style.display = "none";
		}
		if (rendered_visible !== !!visible && typeof cleitstand !== 'undefined') cleitstand.timerVisibilityChanged?.(el);
		rendered_visible = !!visible;
	};

	update();
	tobj.element = el;
	tobj.signature = timer_signature(timer_state);
	tobj.stop = function() { stopped = true;clear_pending_update();stop_visibility?.();stop_visibility=null; };
	tobj.setState = function(state) {
		timer_state = state;
		tobj.signature = timer_signature(state);
		if (bgColor !== state.bgColor) { bgColor = state.bgColor;el.style.backgroundColor = bgColor || ''; }
		// A changed game state is real work even offscreen. Paint that change
		// once, while leaving its periodic second counter suspended.
		update(true);
	};
	if (typeof btsTimerUpdates !== 'undefined' && typeof cleitstand !== 'undefined' && (board_render || cleitstand.active(parent))) {
		// The board replaces the original timer TD with a SPAN during loading.
		// Its row survives that move; observing the discarded TD freezes the clock.
		const visibility_target = parent.closest?.('tr') || parent;
		stop_visibility = btsTimerUpdates.observe?.(visibility_target, visible => {
			if (stopped || near_viewport === visible) return;
			near_viewport = visible;clear_pending_update();
			if (visible) update();
		}, () => tobj.stop(), el);
	}
	timer_views.set(el, tobj);

	return tobj;
}

function _extract_player_timer_state(player) {
	let s = {};
	s.settings = {};
	s.settings.negative_timers = false;
	s.lang = "de";
	s.timer = {};
	s.timer.duration = (curt &&  curt.btp_settings && curt.btp_settings.pause_duration_ms) ? curt.btp_settings.pause_duration_ms : 0;
	s.timer.start = (player.last_time_on_court_ts ? player.last_time_on_court_ts : false);
	s.timer.upwards = false;
	s.timer.exigent = false;

	if (player.tablet_break_active) {
		s.bgColor = "#0000ff";
	} else {
		s.bgColor = "#ff0000";
	}

	return s;
}

function _extract_preparation_timer_state(match) {
	if (!match || !match.setup) {
		return null;
	}
	if (match.setup.state !== 'preparation') {
		return null;
	}
	if (!match.setup.highlight || match.setup.highlight <= 0) {
		return null;
	}
	if (!match.setup.preparation_call_timestamp) {
		return null;
	}

	let s = {};
	s.settings = {};
	s.settings.negative_timers = false;
	s.lang = "de";
	s.timer = {};
	s.timer.start = match.setup.preparation_call_timestamp;
	s.timer.upwards = true;
	s.timer.exigent = false;
	s.bgColor = "#00000033";
	return s;
}

function _extract_match_timer_state(match) {
	if (_match_has_finished_result(match)) {
		return null;
	}
	var presses = match.presses;

	let s = {};
	s.settings = {};
	s.settings.negative_timers = true;
	s.lang = (curt && curt.btp_settings && curt.btp_settings.language && curt.btp_settings.language !== 'auto') ? curt.btp_settings.language : "de";

	try {
		const timer_state = calc.remote_state(s, match.setup, presses);
		if (_should_hide_admin_match_timer(match) && !(timer_state && timer_state.timer && timer_state.timer.start)) {
			return null;
		}
		return timer_state;
	} catch (err) {
		if (_is_finished_timer_reconstruction_error(err)) {
			return null;
		}
		const label = match && match.setup && match.setup.match_num ? `#${match.setup.match_num}` : (match && match._id ? match._id : '<unknown>');
		const error_key = (match && match._id ? match._id : label) + ':' + (err && err.message ? err.message : String(err));
		if (!reported_match_timer_errors[error_key]) {
			reported_match_timer_errors[error_key] = true;
			console.error(`[bts] calc.remote_state failed for ${label}`, err);
		}
		if (!reported_match_timer_errors[error_key + ':ui'] && typeof cerror !== 'undefined' && cerror && cerror.silent) {
			reported_match_timer_errors[error_key + ':ui'] = true;
			cerror.silent(`Timer state for ${label} could not be calculated: ${err.message}`);
		}
		return false;
	}
}

function cmp_scheduled_match_order(m1, m2) {
	const time_str1 = m1.setup.scheduled_time_str;
	const time_str2 = m2.setup.scheduled_time_str;

	if (time_str1 && !time_str2) {
		return -1;
	} else if (time_str2 && !time_str1) {
		return 1;
	}

	const cmp1 = cbts_utils.cmp(m1.setup.scheduled_date, m2.setup.scheduled_date);
	if (cmp1 != 0) return cmp1;

	if (time_str1 === '00:00' && time_str2 === '00:00') {
		return cbts_utils.cmp(m1.setup.match_num, m2.setup.match_num);
	} else if (time_str1 === '00:00' && time_str2 !== '00:00') {
		return 1;
	} else if (time_str2 === '00:00' && time_str1 !== '00:00') {
		return -1;
	}

	const cmp2 = cbts_utils.cmp(time_str1, time_str2);
	if (cmp2 != 0) return cmp2;

	const position1 = Number(m1.match_order), position2 = Number(m2.match_order);
	const order_cmp = cbts_utils.cmp(Number.isFinite(position1) && position1 > 0 ? position1 : Infinity,
		Number.isFinite(position2) && position2 > 0 ? position2 : Infinity);
	if (order_cmp != 0) return order_cmp;

	return cbts_utils.cmp(m1.setup.match_num, m2.setup.match_num);
}

function get_finished_sort_ts(m) {
	const end_ts = Number(m && m.end_ts);
	if (Number.isFinite(end_ts) && end_ts > 0) {
		return end_ts;
	}
	return zoned_time_to_utc_timestamp(m.setup.scheduled_date, m.setup.scheduled_time_str, 'Europe/Berlin');
}

function cmp_finished_match_order(m1, m2) {
	const ts_diff = get_finished_sort_ts(m2) - get_finished_sort_ts(m1);
	if (ts_diff !== 0) {
		return ts_diff;
	}
	return cmp_scheduled_match_order(m2, m1);
}

function prepare_render(t, options = {}) {
	board_render = options.board === true;
	t.matches.sort((m1, m2) => {return cmp_scheduled_match_order(m1, m2)});

	t.courts_by_id = {};
	for (const c of t.courts) {
		t.courts_by_id[c._id] = c;
	}
}

function on_edit_button_click(e) {
	const btn = e.target;
	const match_id = btn.getAttribute('data-match_id');
	ui_edit(match_id);
}

function on_scoresheet_button_click(e) {
	const btn = e.target;
	const match_id = btn.getAttribute('data-match_id');
	ui_scoresheet(match_id);
}
function on_announce_preparation_matchbutton_click(e) {
	const match = fetchMatchFromEvent(e);
	const location = fetchLocationFromEvent(e);

	if (match != null && location != null) {
		send({
			type: 'match_preparation_call',
			match: match,
			location_id : location._id,
			tournament_key: match.tournament_key,
		}, function (err) {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}
function on_second_call_team_one_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'second_call_team_one',
			tournament_key: curt.key,
			match_id: match._id,
			setup: match.setup,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}
function on_second_call_team_two_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'second_call_team_two',
			tournament_key: curt.key,
			match_id: match._id,
			setup: match.setup,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}
function on_second_preparation_call_team_one_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'second_preparation_call_team_one',
			tournament_key: curt.key,
			match_id: match._id,
			setup: match.setup,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}
function on_second_preparation_call_team_two_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'second_preparation_call_team_two',
			tournament_key: curt.key,
			match_id: match._id,
			setup: match.setup,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}
function on_second_call_tabletoperator_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'second_call_tabletoperator',
			tournament_key: curt.key,
			match_id: match._id,
			setup: match.setup,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}
function on_second_preparation_call_tabletoperator_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'second_preparation_call_tabletoperator',
			tournament_key: curt.key,
			match_id: match._id,
			setup: match.setup,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}

function on_second_call_umpire_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'second_call_umpire',
			tournament_key: curt.key,
			match_id: match._id,
			setup: match.setup,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}


function on_second_preparation_call_umpire_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'second_preparation_call_umpire',
			tournament_key: curt.key,
			match_id: match._id,
			setup: match.setup,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}

function on_second_call_servicejudge_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'second_call_servicejudge',
			tournament_key: curt.key,
			match_id: match._id,
			setup: match.setup,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}


function on_second_preparation_call_servicejudge_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'second_preparation_call_servicejudge',
			tournament_key: curt.key,
			match_id: match._id,
			setup: match.setup,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}



function on_begin_to_play_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'begin_to_play_call',
			tournament_key: curt.key,
			match_id: match._id,
			setup: match.setup,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}

function on_announce_match_manually_button_click(e) {
	const match = fetchMatchFromEvent(e);
	if (match != null) {
		send({
			type: 'announce_match_manually',
			tournament_key: curt.key,
			match: match,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}
function fetchMatchFromEvent(e) {
	const btn = (e.currentTarget && e.currentTarget.getAttribute && e.currentTarget.getAttribute('data-match_id'))
		? e.currentTarget
		: (e.target && e.target.closest ? e.target.closest('[data-match_id]') : null);
	const match_id = btn ? btn.getAttribute('data-match_id') : null;
	const match = utils.find(curt.matches, m => m._id === match_id);
	if (!match) {
		cerror.silent('Match ' + match_id + ' konnte nicht gefunden werden');
		return null;
	} else {
		return match;
	}
}
function fetchLocationFromEvent(e) {
	const btn = e.currentTarget?.hasAttribute('data-location_id') ? e.currentTarget : e.target?.closest('[data-location_id]');
	const location_id = btn?.getAttribute('data-location_id');
	const location = utils.find(curt.locations, l => l._id === location_id);
	if (!location) {
		cerror.silent('Location ' + location_id + ' konnte nicht gefunden werden');
		return null;
	} else {
		return location;
	}
}
function _nation_team_name(nat0, nat1) {
	if (nat1 && nat0 && (nat0 != nat1)) {
		return countries.lookup(nat0) + ' / ' + countries.lookup(nat1);
	}
	if (nat0) {
		return countries.lookup(nat0);
	}
	return '';
}

function _pack_official_for_match_setup(official) {
	if (!official) {
		return official;
	}
	return {
		_id: official._id,
		btp_id: official.btp_id,
		name: official.name,
		firstname: official.firstname,
		surname: official.surname,
		country: official.country,
		is_umpire: !!official.is_umpire,
		is_service_judge: !!official.is_service_judge,
		checked_in: false,
	};
}

function _parse_match_status_form_value(d) {
	const raw_status = d.match_status || (d.now_on_court ? 'on_court' : (d.preparation_location_id ? 'preparation' : 'scheduled'));
	if (raw_status === 'no_match_team1' || raw_status === 'no_match_team2') {
		return {
			status: 'scheduled',
			preparation_location_id: null,
		};
	}
	if (typeof raw_status === 'string' && raw_status.startsWith('preparation:')) {
		return {
			status: 'preparation',
			preparation_location_id: raw_status.slice('preparation:'.length),
		};
	}
	return {
		status: raw_status,
		preparation_location_id: d.preparation_location_id,
	};
}

// The combined place selector keeps court IDs intact; location-only choices
// never reach the server as court IDs.
function _parse_match_place_form_value(d) {
	const value = d.court_id || '';
	const location_only = value.startsWith('location:');
	const court_id = location_only ? '' : value;
	const status = _parse_match_status_form_value(d);
	const locations = curt?.locations || [];
	const location_id = location_only ? value.slice('location:'.length)
		: get_court_location_id(court_id) || status.preparation_location_id ||
			(status.status === 'preparation' && locations.length === 1 ? locations[0]._id : null);
	return { court_id, location_id };
}

function _is_dbv_special_result_status(score_status) {
	return score_status === 'retired' || score_status === 'disqualified' || score_status === 'no_match';
}

function _normalize_match_score_status_from_form(score_status) {
	if (score_status === 'no_match_team1' || score_status === 'no_match_team2') {
		return 'no_match';
	}
	return score_status || 'normal';
}

function _no_match_losing_team_from_form(score_status) {
	if (score_status === 'no_match_team1') {
		return 0;
	}
	if (score_status === 'no_match_team2') {
		return 1;
	}
	return null;
}

function _score_status_forwards_loser_from_form(score_status) {
	return _is_dbv_special_result_status(_normalize_match_score_status_from_form(score_status));
}

function _score_status_select_value(match) {
	if ((match.score_status || 'normal') === 'no_match' || (match.score_status || 'normal') === 'walkover') {
		if (match.no_match_losing_team === 0 || match.team1_won === false) {
			return 'no_match_team1';
		}
		if (match.no_match_losing_team === 1 || match.team1_won === true) {
			return 'no_match_team2';
		}
	}
	return match.score_status || 'normal';
}

function _score_status_from_match_status_form(match_status, source_match) {
	if (match_status === 'finished') return source_match?.score_status || 'normal';
	if (match_status === 'no_match_team1' || match_status === 'no_match_team2') {
		return match_status;
	}
	if (match_status === 'on_court') {
		return 'normal';
	}
	const source_score_status = source_match?.score_status || 'normal';
	if (source_score_status === 'no_match' || source_score_status === 'walkover') {
		return 'normal';
	}
	return source_score_status;
}

function _team_status_label(setup, team_index, fallback) {
	const players = Array.isArray(setup?.teams?.[team_index]?.players) ? setup.teams[team_index].players : [];
	const label = players
		.map((player) => [player?.firstname, player?.lastname].filter(Boolean).join(' ').trim())
		.filter(Boolean)
		.join(' / ');
	return label || fallback;
}

function _match_has_played_result_for_manual_btp_stage_status(match) {
	const score_status = match?.score_status || 'normal';
	if (score_status === 'walkover' || score_status === 'no_match') {
		return false;
	}
	if (score_status === 'retired' || score_status === 'disqualified') {
		return Array.isArray(match.score_status_network_score) && match.score_status_network_score.length > 0;
	}
	return !!match?.network_score || !!match?.end_ts || !!match?.setup?.end_ts;
}

function _team_has_prior_played_match_in_event_for_manual_btp_stage_status(source_match, team_index) {
	if (!curt || !Array.isArray(curt.matches)) {
		return false;
	}
	const source_setup = source_match?.setup || {};
	const source_ids = new Set((source_setup.teams?.[team_index]?.players || [])
		.map((player) => player?.btp_id)
		.filter((btp_id) => btp_id != null));
	if (source_ids.size === 0) {
		return false;
	}
	return curt.matches.some((match) => {
		if (!match || match._id === source_match._id || match?.setup?.event_name !== source_setup.event_name) {
			return false;
		}
		const has_team_player = (match.setup?.teams || []).some((team) => (team?.players || [])
			.some((player) => source_ids.has(player?.btp_id)));
		return has_team_player && _match_has_played_result_for_manual_btp_stage_status(match);
	});
}

function _manual_btp_stage_status_target_for_edit(match, raw_status, losing_team_index) {
	if (raw_status !== 'no_match_team1' && raw_status !== 'no_match_team2') {
		return _manual_btp_stage_status_target(match);
	}
	if (_match_has_played_result_for_manual_btp_stage_status(match)) {
		return ci18n('tournament:manual_btp_stage_status:target_wdn');
	}
	return _team_has_prior_played_match_in_event_for_manual_btp_stage_status(match, losing_team_index)
		? ci18n('tournament:manual_btp_stage_status:target_wdn')
		: ci18n('tournament:manual_btp_stage_status:target_dns');
}

function _manual_btp_stage_status_hint(match, raw_status) {
	const losing_team_index = _no_match_losing_team_from_form(raw_status);
	if (losing_team_index == null) {
		return '';
	}
	const setup = match?.setup || {};
	const players = Array.isArray(setup?.teams?.[losing_team_index]?.players)
		? setup.teams[losing_team_index].players
		: [];
	const target_status = _manual_btp_stage_status_target_for_edit(match, raw_status, losing_team_index);
	const all_statuses_done = players.length > 0
		&& players.every((player) => _player_has_done_btp_stage_status_for_match(match, player, target_status));
	if (all_statuses_done) {
		return '';
	}
	const losing_team = _team_status_label(setup, losing_team_index, ci18n(`match:edit:team${losing_team_index + 1}`));
	return ci18n('match:edit:manual_btp_stage_status_entry', {
		name: losing_team,
		event_name: setup.event_name || ci18n('tournament:manual_btp_stage_status:unknown_event'),
		status: target_status,
	});
}

function _btp_stage_status_is_dns(status) {
	return btp_entry_status.blocking_status(status) === 'DNS';
}

function _btp_stage_status_is_wdn(status) {
	return ['WDN', 'FWDN'].includes(btp_entry_status.blocking_status(status));
}

function _btp_stage_status_done(status) {
	return btp_entry_status.blocking_status(status) != null;
}

function _btp_stage_status_matches_target(status, target_status) {
	if (target_status === ci18n('tournament:manual_btp_stage_status:target_dsq')) {
		return btp_entry_status.blocking_status(status) === 'DSQ';
	}
	// Do not ask to downgrade an existing disqualification for older/cascaded results.
	if (btp_entry_status.blocking_status(status) === 'DSQ') return true;
	if (target_status === ci18n('tournament:manual_btp_stage_status:target_dns')) {
		return _btp_stage_status_is_dns(status);
	}
	if (target_status === ci18n('tournament:manual_btp_stage_status:target_wdn')) {
		return _btp_stage_status_is_wdn(status);
	}
	return _btp_stage_status_done(status);
}

function _btp_draw_ids_for_match(match) {
	return (match && Array.isArray(match.btp_match_ids) ? match.btp_match_ids : [])
		.map((entry) => entry && entry.draw)
		.filter((draw_id) => draw_id != null)
		.map(String);
}

function _player_has_done_btp_stage_status_for_match(match, player, target_status) {
	const entries = player && player.entries;
	if (!entries) {
		return false;
	}
	return _btp_draw_ids_for_match(match).some((draw_id) => (
		target_status
			? _btp_stage_status_matches_target(entries[draw_id], target_status)
			: _btp_stage_status_done(entries[draw_id])
	));
}

function _manual_btp_stage_status_target(match) {
	if (match && match.score_status === 'disqualified') {
		return ci18n('tournament:manual_btp_stage_status:target_dsq');
	}
	if (match && match.score_status === 'walkover') {
		return ci18n('tournament:manual_btp_stage_status:target_dns');
	}
	return ci18n('tournament:manual_btp_stage_status:target_wdn');
}

function _match_needs_manual_btp_stage_status(match) {
	return !!match && (
		match.score_status === 'no_match' ||
		match.score_status === 'walkover' ||
		match.score_status === 'retired' ||
		match.score_status === 'disqualified'
	);
}

function _manual_btp_stage_status_losing_team_index(match) {
	if (!match) {
		return null;
	}
	if (match.no_match_losing_team === 0 || match.no_match_losing_team === 1) {
		return match.no_match_losing_team;
	}
	if (['retired', 'disqualified'].includes(match.score_status) && typeof match.team1_won === 'boolean') {
		return match.team1_won ? 1 : 0;
	}
	if (['retired', 'disqualified'].includes(match.score_status) && [1, 2].includes(match.btp_winner)) {
		return match.btp_winner === 1 ? 1 : 0;
	}
	return null;
}

function get_manual_btp_stage_status_warnings() {
	if (!curt || !Array.isArray(curt.matches)) {
		return [];
	}
	const warnings_by_key = new Map();
	curt.matches.forEach((match) => {
		if (!_match_needs_manual_btp_stage_status(match)) {
			return;
		}
		const losing_team_index = _manual_btp_stage_status_losing_team_index(match);
		if (losing_team_index !== 0 && losing_team_index !== 1) {
			return;
		}
		const setup = match.setup;
		const players = Array.isArray(setup?.teams?.[losing_team_index]?.players)
			? setup.teams[losing_team_index].players
			: [];
		if (!players.length) {
			return;
		}
		const target_status = _manual_btp_stage_status_target(match);
		const all_statuses_done = players.every((player) => _player_has_done_btp_stage_status_for_match(match, player, target_status));
		if (all_statuses_done) {
			return;
		}
		const player_ids = players.map((player) => player?.btp_id || player?.name).filter(Boolean).join('/');
		const event_name = setup?.event_name || '';
		const key = [event_name, player_ids].join('|');
		if (!warnings_by_key.has(key) || (match.score_status === 'disqualified' &&
			warnings_by_key.get(key).target_status !== target_status)) {
			warnings_by_key.set(key, {
				name: _team_status_label(setup, losing_team_index, ci18n(`match:edit:team${losing_team_index + 1}`)),
				event_name,
				match_num: setup && setup.match_num,
				target_status,
			});
		}
	});
	return Array.from(warnings_by_key.values());
}

function render_manual_btp_stage_status_warnings(container) {
	const warnings = get_manual_btp_stage_status_warnings();
	const dns_todos = btp_dns_todos.collect(curt?.matches), dsq_todos = btp_dsq_todos.collect(curt?.matches);
	const registration_todos = typeof ctournament !== 'undefined' && ctournament && typeof ctournament.get_registration_main_todos === 'function'
		? ctournament.get_registration_main_todos() : [];
	const entries = [
		...dns_todos.map(todo => ci18n('tournament:manual_btp_stage_status:dns_mismatch', {name:todo.name,event_name:todo.event_name || ci18n('tournament:manual_btp_stage_status:unknown_event'),match_num:todo.match_num != null ? '#'+todo.match_num : '-'})),
		...dsq_todos.map(todo => ci18n('tournament:manual_btp_stage_status:dsq_mismatch', {name:todo.name,event_name:todo.event_name || ci18n('tournament:manual_btp_stage_status:unknown_event')})),
		...warnings.map(todo => ci18n('tournament:manual_btp_stage_status:entry', {name:todo.name,event_name:todo.event_name || ci18n('tournament:manual_btp_stage_status:unknown_event'),match_num:todo.match_num != null ? '#'+todo.match_num : '-',status:todo.target_status})),
		...registration_todos,
	];
	let view = container.querySelector?.(':scope > .manual_btp_stage_status_warning');
	if (!entries.length) {view?.remove();return;}
	const title = registration_todos.length || dns_todos.length || dsq_todos.length ? 'ToDos' : ci18n('tournament:manual_btp_stage_status:title');
	const signature = JSON.stringify([title,entries]);
	if (view?.btsWarningsSignature === signature) return view;
	view ||= uiu.el(container,'div','manual_btp_stage_status_warning');
	if (!view.querySelector) {
		uiu.el(view,'div','manual_btp_stage_status_warning_title',title);
		for (const entry of entries) uiu.el(view,'div','manual_btp_stage_status_warning_entry',entry);
		return view;
	}
	const heading = view.querySelector('.manual_btp_stage_status_warning_title') || uiu.el(null,'div','manual_btp_stage_status_warning_title');
	row_text(heading,title);
	const existing = new Map(), nodes = [...view.querySelectorAll('.manual_btp_stage_status_warning_entry')], free = new Set(nodes), texts = new Set(entries);
	for (const node of nodes) {
		const list = existing.get(node.textContent) || [];list.push(node);existing.set(node.textContent,list);
	}
	const wanted = [heading,...entries.map((entry,index) => {
		let node = existing.get(entry)?.shift();
		if (!node && free.has(nodes[index]) && !texts.has(nodes[index].textContent)) {node = nodes[index];row_text(node,entry);}
		node ||= uiu.el(null,'div','manual_btp_stage_status_warning_entry',entry);free.delete(node);return node;
	})];
	row_children(view,wanted);view.btsWarningsSignature = signature;return view;
}

function refresh_manual_btp_stage_status_warnings() {
	uiu.qsEach('.unassigned_container', container => {
		const warning = render_manual_btp_stage_status_warnings(container);
		if (warning && container.firstChild !== warning) container.insertBefore(warning,container.firstChild);
	});
}

function refresh_unassigned_status_context(immediate = false) {
	if (!immediate && typeof cleitstand !== 'undefined' && cleitstand.deferUpdate?.('matches.warnings', () => refresh_unassigned_status_context(true))) return;
	refresh_manual_btp_stage_status_warnings();
}

function _update_setup(setup, d) {
	if(!setup) {
		return _make_setup(d);
	}

	const result = setup;

	let override_colors = undefined;
	if (d.override_colors_checkbox) {
		override_colors = {};
		for (let team_id = 0;team_id < 2;team_id++) {
			const team_override_colors = {};
			for (const key of OVERRIDE_COLORS_KEYS) {
				override_colors[key + team_id] = d[`override_colors_${team_id}_${key}`];
			}
		}
	}

	const match_status_state = _parse_match_status_form_value(d);
	const match_status = match_status_state.status;
	const place = _parse_match_place_form_value(d);
	const preparation_location_id = place.location_id;
	result.court_id           = place.court_id;
	result.now_on_court       = match_status === 'on_court';
	if (match_status === 'deferred') {
		result.state = 'scheduled';
		result.highlight = 0;
		result.preparation_call_deferred = true;
		delete result.location_id;
		delete result.preparation_call_timestamp;
	} else {
		delete result.preparation_call_deferred;
	}
	if (match_status === 'preparation' && preparation_location_id) {
		result.state = 'preparation';
		result.location_id = preparation_location_id;
		if (!result.preparation_call_timestamp) {
			result.preparation_call_timestamp = get_effective_test_clock_now_ms();
		}
	} else if (result.state === 'preparation') {
		result.state = 'scheduled';
		result.highlight = 0;
		delete result.location_id;
		delete result.preparation_call_timestamp;
	}
	if (place.location_id) result.location_id = place.location_id;
	else delete result.location_id;
	if (match_status === 'finished') {
		result.state = 'finished';
		result.highlight = 0;
		delete result.preparation_call_timestamp;
	}

	if(!d.umpire_name) {
		delete result.umpire;
	}

	if(!d.service_judge_name) {
		delete result.service_judge;
	}

	for (const u of curt.umpires) {
		if (u.name === d.umpire_name) {
			result.umpire = _pack_official_for_match_setup(u);
		}

		if (u.name === d.service_judge_name) {
			result.service_judge = _pack_official_for_match_setup(u);
		}
	}

	result.override_colors    = override_colors;

	return result;
}

function _make_setup(d) {
	const is_doubles = !! d.team0player1lastname;
	const teams = [_make_team(d, 0), _make_team(d, 1)];
	if (d.team0name) {
		teams[0].name = d.team0name;
	} else if (curt.is_nation_competition) {
		teams[0].name = _nation_team_name(d.team0player0nationality, d.team0player1nationality);
	}
	if (d.team1name) {
		teams[1].name = d.team1name;
	} else if (curt.is_nation_competition) {
		teams[1].name = _nation_team_name(d.team1player0nationality, d.team1player1nationality);
	}
	const player_count = is_doubles ? 2 : 1;
	const incomplete = !teams.every(team => (team.players.length === player_count));

	let override_colors = undefined;
	if (d.override_colors_checkbox) {
		override_colors = {};
		for (let team_id = 0;team_id < 2;team_id++) {
			const team_override_colors = {};
			for (const key of OVERRIDE_COLORS_KEYS) {
				override_colors[key + team_id] = d[`override_colors_${team_id}_${key}`];
			}
		}
	}

	const match_status_state = _parse_match_status_form_value(d);
	const match_status = match_status_state.status;
	const place = _parse_match_place_form_value(d);
	const preparation_location_id = place.location_id;
	const setup = {
		court_id: place.court_id,
		location_id: place.location_id || undefined,
		now_on_court: match_status === 'on_court',
		match_num: parseInt(d.match_num),
		match_name: d.match_name,
		scheduled_time_str: d.scheduled_time_str,
		event_name: d.event_name,
		umpire_name: d.umpire_name,
		service_judge_name: d.service_judge_name,
		override_colors,
		teams,
		is_doubles,
		incomplete,
	};
	if (match_status === 'deferred') {
		setup.state = 'scheduled';
		setup.preparation_call_deferred = true;
	}
	if (match_status === 'preparation' && preparation_location_id) {
		setup.state = 'preparation';
		setup.location_id = preparation_location_id;
		setup.preparation_call_timestamp = get_effective_test_clock_now_ms();
	}
	return setup;
}

async function _cancel_ui_edit(force) {
	const dlg = document.querySelector('.match_edit_dialog');
	if (!dlg) {
		return; // Already cancelled
	}
	const actions = typeof btsDialogActions === 'undefined' ? undefined : btsDialogActions.get(dlg.querySelector('form'));
	if (actions && force !== true && !await actions.canClose()) return;
	if (!dlg.isConnected || (force !== true && actions?.state().busy)) return;
	actions?.destroy();
	_remove_tabletoperator_replacement_suggestions();
	cbts_utils.esc_stack_pop();
	uiu.remove(dlg);

	crouting.set('t/:key/', { key: curt.key });
	if (typeof cleitstand !== 'undefined') cleitstand.restoreDialogFocus();
}

function _remove_tabletoperator_replacement_suggestions() {
	if (typeof cleitstand !== 'undefined') cleitstand.clearDialogPickers?.();
	destroy_tabletoperator_pickers(document.querySelector('.match_edit_dialog'));
}

async function _delete_match_btn_click(e) {
	const button = e.currentTarget;
	const match_id = button.getAttribute('data-match_id');
	const match = curt.matches.find(candidate => candidate._id === match_id);
	const actions = typeof btsDialogActions === 'undefined' ? undefined : btsDialogActions.get(button.form);
	if (actions?.state().busy) return;
	const tournament_key = curt.key;
	button.focus({preventScroll: true});
	const approved = await btsDialogActions.confirm({
		owner: button.form,
		title: ci18n('match:delete:really', {match_id: match?.setup.match_num || match_id}),
		message: ci18n('match:delete:consequences'),
		confirmLabel: ci18n('match:delete:confirm'), cancelLabel: ci18n('Cancel'), danger: true,
	});
	if (!approved || !button.isConnected || curt.key !== tournament_key) return;
	if (actions && !actions.begin('delete')) return;

	send({
		type: 'match_delete',
		id: match_id,
		tournament_key,
	}, function (err) {
		if (button.isConnected === false) return;
		actions?.end();
		if (err) {
			return cerror.net(err);
		}
		_cancel_ui_edit(true);
	});
}

async function _reopen_match_btn_click(e) {
	const button = e.currentTarget, form = button.form;
	const actions = btsDialogActions.get(form);
	if (actions?.state().busy || actions?.state().dirty) return;
	const match_id = button.dataset.match_id, tournament_key = curt.key;
	const approved = await btsDialogActions.confirm({owner: form, warning: true, returnFocus: button,
		title: ci18n('match:reopen:title'), message: ci18n('match:reopen:details'),
		confirmLabel: ci18n('match:reopen:confirm'), cancelLabel: ci18n('Cancel')});
	if (!approved || !button.isConnected || curt.key !== tournament_key || actions?.state().dirty) return;
	if (actions && !actions.begin('reopen')) return;
	send({type: 'match_reopen', tournament_key, match_id}, (err, response) => {
		if (!button.isConnected) return;
		actions?.end();
		if (err) return cerror.net(err);
		if (!response?.match || response.match._id !== match_id) return cerror.silent(ci18n('match:reopen:error'));
		crouting.on_change({ctype: 'match_edit', tournament_key, val: {match__id: match_id, match: response.match}});
		if (button.isConnected) ui_edit(match_id);
		document.querySelector('.match_edit_dialog #ls-match-tab-1')?.click();
	});
}
	function _finish_ui_edit(e) {
		const button = e.currentTarget;
		if (button.disabled) return;
		const actions = typeof btsDialogActions === 'undefined' ? undefined : btsDialogActions.get(button.form);
		if (actions && !actions.begin('finish')) return;
		const match_id = button.getAttribute('data-match_id');
		const match = utils.find(curt.matches, m => m._id === match_id);
		if (match) {
			send({
				type: 'confirm_match_finished',
				match_id: match_id,
				tournament_key: match.tournament_key,
				court_id: match.setup.court_id
			}, function (err) {
				if (button.isConnected === false) return;
				actions?.end();
				if (err) {
					return cerror.net(err);
				}
				_cancel_ui_edit(true);
			});
		}
		else actions?.end();
	}

function ui_edit(match_id) {
	const source_match = utils.find(curt.matches, m => m._id === match_id);
	if (!source_match) {
		cerror.silent('Match ' + match_id + ' konnte nicht gefunden werden');
		return;
	}
	if (source_match.presses_deferred === true) {
		cmatch_history.load(source_match, () => ui_edit(match_id));
		return;
	}
	const old_dialog = document.querySelector('.match_edit_dialog');
	if (old_dialog) {
		if (typeof btsDialogActions !== 'undefined') btsDialogActions.get(old_dialog.querySelector('form'))?.destroy();
		_remove_tabletoperator_replacement_suggestions();
		cbts_utils.esc_stack_pop();
		uiu.remove(old_dialog);
	}

	let match = structuredClone(source_match);
	let old_court = structuredClone(match.setup.court_id);

	if(!old_court) {
		old_court = "not_on_court"
	}

	crouting.set('t/' + curt.key + '/m/' + match_id + '/edit', {}, _cancel_ui_edit);

	cbts_utils.esc_stack_push(_cancel_ui_edit);

	const body = uiu.qs('body');
	const dialog_bg = uiu.el(body, 'div', {
		class: 'dialog_bg match_edit_dialog',
		'data-edit-match_id': match_id,
	});
	const dialog = uiu.el(dialog_bg, 'div', 'dialog');

	uiu.el(dialog, 'h3', {}, ci18n('Edit match'));

	const form = uiu.el(dialog, 'form');
	uiu.el(form, 'input', {
		type: 'hidden',
		name: 'match_id',
		value: match_id,
	});
	render_edit(form, match);
	if (source_match.btp_correction_history?.length) {
		const history = uiu.el(form,'details','match_btp_correction_history');
		uiu.el(history,'summary',{},'Spielstände vor BTP-Korrekturen');
		for (const previous of source_match.btp_correction_history) {
			const names = (previous.setup?.teams || []).map(team => (team.players || []).map(player => player.name || [player.firstname,player.lastname].filter(Boolean).join(' ')).join(' / ')).join(' gegen ');
			uiu.el(history,'p',{},new Date(previous.at).toLocaleString('de-DE') + ' · ' + names + ' · ' + ((previous.network_score || []).map(set=>set.join(':')).join(', ') || 'ohne Spielstand'));
		}
	}
	if (source_match.btp_participant_conflict) {
		const notice = uiu.el(form,'section','match_btp_conflict');
		if (source_match.btp_correction_notice) uiu.el(notice,'p',{},source_match.btp_correction_notice);
		uiu.el(notice,'p',{},'BTP meldet andere Teilnehmer. Die Übernahme ist gesperrt, damit ein laufender Spielstand nicht auf andere Spieler übertragen wird.');
		const accept = uiu.el(notice,'button',{type:'button'},'BTP-Korrektur übernehmen');
		accept.addEventListener('click', () => {
			const tournament_key = curt.key;
			const actions = btsDialogActions.get(form);
			if (actions?.state().dirty || actions?.state().busy) return;
			accept.disabled = true;
			send({type:'match_btp_correction',tournament_key,match_id},async (err,preview) => {
				if (err) { accept.disabled = false; return cerror.net(err); }
				const description = 'Spiel ' + preview.match_num + ': ' + preview.current.map(team => team.join(' / ')).join(' gegen ') +
					' → BTP: ' + (preview.received_names || preview.received).map(team => team.join(' / ') || 'noch offen').join(' gegen ') +
					'. Vorhandener Spielstand: ' + (preview.score.map(set => set.join(':')).join(', ') || 'keiner') +
					'. BTP-Spielstand: ' + (preview.remote_result?.score?.map(set=>set.join(':')).join(', ') || 'keiner') + '. Der bisherige Aufruf wird zurückgenommen. Der alte Spielstand wird archiviert und für die neue Paarung entfernt. Das Spiel muss anschließend neu aufgerufen werden.';
				const ok = await btsDialogActions.confirm({owner:form,title:'BTP-Korrektur übernehmen?',message:description,
					confirmLabel:'Korrektur übernehmen',cancelLabel:'Abbrechen',danger:true});
				if (!ok || !accept.isConnected || curt.key !== tournament_key || actions?.state().dirty) { accept.disabled = false; return; }
				if (actions && !actions.begin('btp-correction')) { accept.disabled = false; return; }
				send({type:'match_btp_correction',tournament_key,match_id,token:preview.token},(error) => {
					actions?.end();
					if (!accept.isConnected || curt.key !== tournament_key) return;
					accept.disabled = false;
					if (error) return cerror.net(error);
					uiu.el(notice,'p',{},'Freigabe gespeichert. Die nächste BTP-Synchronisierung übernimmt genau diese Paarung, sofern der Spielstand unverändert bleibt.');
				});
			});
		});
	}


	const buttons = uiu.el(form, 'div', 'match_edit_actions');

	const btn = uiu.el(buttons, 'button', {
		'class': 'match_save_button match_edit_action_button match_edit_action_primary',
		type: 'submit',
	}, ci18n('Change'));

	form_utils.onsubmit(form, function(d) {
		// A disabled selected option is omitted by FormData. Finished is a
		// read-only status, but must survive edits to officials or the place.
		d.match_status = form.elements.match_status.value;
		if (!d.umpire_name && d.service_judge_name) {
			form.dispatchEvent(new Event('bts-dialog-invalid'));
			cerror.silent(ci18n('match:edit:error:service_judge_requires_umpire'));
			return;
		}
		const actions = typeof btsDialogActions === 'undefined' ? undefined : btsDialogActions.get(form);
		if (actions && !actions.begin('save')) return;
		const current_match = curt.matches.find(candidate => candidate._id === match_id);
		if (btsMatchEditRules.finished(current_match)) {
			match = structuredClone(current_match);
			const updated_setup = _update_setup(structuredClone(match.setup), d);
			match.setup.override_colors = updated_setup.override_colors;
		} else {
			match.setup = _update_setup(match.setup, d);
			const raw_score_status = _score_status_from_match_status_form(d.match_status, source_match);
			match.score_status = _normalize_match_score_status_from_form(raw_score_status);
			match.forward_loser = _score_status_forwards_loser_from_form(raw_score_status);
			const no_match_losing_team = d.match_status === 'finished'
				? (source_match.no_match_losing_team ?? _no_match_losing_team_from_form(_score_status_select_value(source_match)))
				: _no_match_losing_team_from_form(raw_score_status);
			if (no_match_losing_team == null) {
				delete match.no_match_losing_team;
				if ((source_match.score_status || 'normal') !== match.score_status) {
					delete match.team1_won;
					delete match.btp_winner;
					delete match.network_score;
					delete match.score_status_network_score;
				}
			} else {
				match.no_match_losing_team = no_match_losing_team;
				match.team1_won = no_match_losing_team === 1;
				match.btp_winner = match.team1_won ? 1 : 2;
				delete match.network_score;
				delete match.score_status_network_score;
			}
		}
		btn.setAttribute('disabled', 'disabled');
		send({
			type: 'match_edit',
			id: d.match_id,
			match,
			old_court,
			tournament_key: curt.key,
			tabletoperator_assignment_id: d.tabletoperator_assignment_id || null,
			tabletoperator_replacement_name: d.tabletoperator_replacement_name || null,
			tabletoperator_replacement_btp_id: d.tabletoperator_replacement_btp_id || null,
			btp_update: !!curt.btp_enabled,
		}, function match_edit_callback(err) {
			if (btn.isConnected === false) return;
			btn.removeAttribute('disabled');
			actions?.end();
			if (err) {
				return cerror.net(err);
			}
			_cancel_ui_edit(true);
		});
	});

	const delete_btn = uiu.el(buttons, 'button', {
		type: 'button',
		class: 'match_edit_delete_button match_edit_action_button match_edit_action_danger',
		'data-match_id': match_id,
	}, ci18n('match:edit:delete'));
	delete_btn.addEventListener('click', _delete_match_btn_click);

	const finish_btn = uiu.el(buttons, 'button', {
		type: 'button',
		'class': 'match_edit_finish_button match_edit_action_button match_edit_action_secondary',
		'data-match_id': match._id
	}, ci18n('Confirm_Finish'));
	finish_btn.addEventListener('click', _finish_ui_edit);
	const reopen_btn = uiu.el(buttons, 'button', {
		type: 'button', class: 'match_edit_reopen_button match_edit_action_button match_edit_action_secondary',
		'data-match_id': match_id,
	}, ci18n('match:reopen:confirm'));
	reopen_btn.addEventListener('click', _reopen_match_btn_click);

	const cancel_btn = uiu.el(buttons, 'button', {
		type: 'button',
		class: 'match_edit_cancel_button match_edit_action_button match_edit_action_secondary',
	}, ci18n('Cancel'));
	cancel_btn.addEventListener('click', _cancel_ui_edit);
	if (typeof cleitstand !== 'undefined') cleitstand.matchDialog(dialog, source_match, (target, options) => ui_scoresheet(match_id, target, options));
}
crouting.register(/t\/([a-z0-9]+)\/m\/([-a-zA-Z0-9_ ]+)\/edit$/, function(m) {
	ctournament.switch_tournament(m[1], function() {
		ui_edit(m[2]);
	});
}, change.default_handler(() => {
	const dlg = uiu.qs('.match_edit_dialog');
	if (!dlg) {
		return;
	}
	const match_id = dlg.getAttribute('data-edit-match_id');
	ui_edit(match_id);
}));


function _cancel_ui_scoresheet() {
	const dlg = document.querySelector('.match_scoresheet_dialog');
	if (!dlg) {
		return; // Already cancelled
	}
	cbts_utils.esc_stack_pop();
	uiu.remove(dlg);
	uiu.show_qs('.main');
	ctournament.ui_show();
}

function ui_scoresheet(match_id, embedded_target, embedded_options = {}) {
	embedded_options.onState?.('loading');
	const match = utils.find(curt.matches, m => m._id === match_id);
	if (!match) {
		cerror.silent('Match ' + match_id + ' konnte nicht gefunden werden');
		return;
	}
	if (match.presses_deferred === true) {
		cmatch_history.load(match, () => ui_scoresheet(match_id, embedded_target, embedded_options));
		return;
	}
	if (!embedded_target) {
		crouting.set('t/' + curt.key + '/m/' + match_id + '/scoresheet', {}, _cancel_ui_scoresheet);
		cbts_utils.esc_stack_push(_cancel_ui_scoresheet);
		uiu.hide_qs('.main');
	}
	const body = uiu.qs('body');
	const dialog = embedded_target || uiu.el(body, 'div', {
		'class': 'match_scoresheet_dialog',
		'data-match_id': match_id,
	});

	const container = uiu.el(dialog, 'div', 'ls-sheet-page');
	const lang = ci18n.get_lang();
	const pseudo_state = {
		settings: {
			shuttle_counter: true,
		},
		lang,
	};
	i18n.update_state(pseudo_state, lang);
	i18n.register_lang(i18n_de);
	i18n.register_lang(i18n_en);
	const setup = utils.deep_copy(match.setup);
	setup.tournament_name = curt.name;
	let s = null;
	try {
		s = calc.remote_state(pseudo_state, setup, match.presses);
	} catch (err) {
		embedded_options.onState?.('error');
		console.error(`[bts] scoresheet remote_state failed for #${setup.match_num || '?'} (${match._id})`, err);
		return cerror.silent(`Scoresheet for #${setup.match_num || '?'} cannot be rendered: ${err.message}`);
	}
	s.ui = {};

	printing.set_orientation('landscape');
	const scoresheet_buttons = embedded_options.controls || uiu.el(dialog, 'div', 'match_scoresheet_buttons');

	if (!embedded_target) {
		const cancel_btn = uiu.el(scoresheet_buttons, 'div', 'vlink', ci18n('Back'));
		cancel_btn.addEventListener('click', _cancel_ui_scoresheet);
	}

	const pdf_btn = uiu.el(scoresheet_buttons, 'button', {type: 'button'}, ci18n('PDF'));
	pdf_btn.addEventListener('click', function() {
		const svg_nodes = dialog.querySelectorAll('.single_scoresheet');
		scoresheet.save_pdf(s, svg_nodes);
	});

	const print_btn = uiu.el(scoresheet_buttons, 'button', {type: 'button'}, ci18n('Print'));
	print_btn.addEventListener('click', function() {
		window.print();
	});
	let sheetSvg;
	const renderRemarks = () => {
		if (!sheetSvg || !dialog.isConnected || embedded_target?.hidden) return;
		const currentSetup = {...utils.deep_copy(match.setup), tournament_name:curt.name};
		s = calc.remote_state(pseudo_state, currentSetup, match.presses);
		s.ui = {};
		scoresheet.sheet_render(btsScoresheetRemarks.stateForReport(s, match), sheetSvg);
	};
	dialog.addEventListener('bts-remarks-preview',renderRemarks);
	embedded_options.onState?.('loading');
	scoresheet.load_sheet(scoresheet.sheet_name(s.setup), function(xml) {
		if (embedded_target && !embedded_target.isConnected) return;
		try {
			const svg = scoresheet.make_sheet_node(s, xml);
			svg.setAttribute('class', 'scoresheet single_scoresheet');
			if (embedded_target) {
				const box = svg.viewBox.baseVal;
				if (box.width > 0 && box.height > 0) container.style.setProperty('--ls-sheet-ratio', box.width / box.height);
			}
			container.appendChild(svg);
			sheetSvg = svg;
			renderRemarks();
			embedded_options.onState?.('ready');
		} catch (err) {
			embedded_options.onState?.('error');
			cerror.silent(`Scoresheet for #${setup.match_num || '?'} cannot be rendered: ${err.message}`);
		}
	}, '/bupdev/');
}
crouting.register(/t\/([a-z0-9]+)\/m\/([-a-zA-Z0-9_ ]+)\/scoresheet$/, function(m) {
	ctournament.switch_tournament(m[1], function() {
		ui_scoresheet(m[2]);
	});
}, change.default_handler(() => {
	const dlg = uiu.qs('.match_scoresheet_dialog');
	const match_id = dlg.getAttribute('data-match_id');
	ui_scoresheet(match_id);
}));

function render_match_table(container, matches, style, show_player_status, show_add_tabletoperator, defer_finished = false) {
	invalidate_tabletoperator_status_index();
	invalidate_player_status_match_index();
	if(!show_player_status)
	{
		show_player_status = false;
	}

	if(! style) {
		style = 'default';
	}

	const table = uiu.el(container, 'table', 'match_table');
	render_match_table_header(table, true);
	const tbody = uiu.el(table, 'tbody');

	for (const m of matches) {
		if(m.setup.is_match) {
			const tr = uiu.el(tbody, 'tr', {'class' : 'match highlight_' + m.setup.highlight , 'data-match_id': m._id});
			if (defer_finished) defer_finished_row(tr, m);
			else render_match_row(tr, m, null, style, show_player_status, show_add_tabletoperator);
		}
	}

}

function get_preparation_callable_match_ids() {
	const result = new Set();
	const selections_by_location_id = (curt && curt.location_preparation_selection_by_location_id) || {};
	for (const selection of Object.values(selections_by_location_id)) {
		const diagnostics_by_match_id = (selection && selection.diagnostics_by_match_id) || {};
		Object.entries(diagnostics_by_match_id).forEach(([match_id, diagnostics]) => {
			if (diagnostics && diagnostics.eligible === true) {
				result.add(String(match_id));
			}
		});
	}
	return result;
}

const MANUAL_PREPARATION_RULE_KEYS = new Set([
	'no_btp_inactive_player',
	'manual_state_callable',
	'score_status_normal',
	'is_match',
	'not_incomplete',
	'participants_complete',
	'not_finished',
	'not_on_court',
	'location',
	'special_result_same_discipline',
	'not_playing_on_court',
]);

function is_manual_preparation_rule(rule) {
	return !!rule && MANUAL_PREPARATION_RULE_KEYS.has(rule.key);
}

function match_has_complete_teams(match) {
	const teams = match?.setup?.teams;
	return Array.isArray(teams)
		&& teams.length >= 2
		&& Array.isArray(teams[0]?.players)
		&& Array.isArray(teams[1]?.players)
		&& teams[0].players.length >= 1
		&& teams[1].players.length >= 1;
}

function get_match_players_for_manual_preparation(match) {
	const teams = match?.setup?.teams;
	if (!Array.isArray(teams)) {
		return [];
	}
	return teams.flatMap((team) => Array.isArray(team?.players) ? team.players : []);
}

function get_match_player_btp_ids_for_manual_preparation(match) {
	return get_match_players_for_manual_preparation(match)
		.map((player) => player?.btp_id)
		.filter((btp_id) => btp_id != null)
		.map((btp_id) => String(btp_id));
}

function normalize_match_discipline_name_for_manual_preparation(match) {
	return String(match?.setup?.event_name || '')
		.replace(/\s*-\s*(?:Gruppe|Position)\s+.+$/i, '')
		.trim();
}

function matches_same_discipline_for_manual_preparation(a, b) {
	const discipline_a = normalize_match_discipline_name_for_manual_preparation(a);
	const discipline_b = normalize_match_discipline_name_for_manual_preparation(b);
	return discipline_a !== '' && discipline_a === discipline_b;
}

function has_inactive_special_result_player_for_manual_preparation(match, context) {
	const player_ids = new Set(get_match_player_btp_ids_for_manual_preparation(match));
	if (player_ids.size === 0 || !curt || !Array.isArray(curt.matches)) {
		return false;
	}
	if (context) {
		const inactive = context.inactive_by_discipline.get(normalize_match_discipline_name_for_manual_preparation(match));
		return !!inactive && [...player_ids].some(id => inactive.has(id));
	}
	for (const candidate of curt.matches) {
		if (!candidate || candidate === match || !candidate.score_status || candidate.score_status === 'normal') {
			continue;
		}
		if (!matches_same_discipline_for_manual_preparation(candidate, match)) {
			continue;
		}
		let affected_team_index = null;
		if (candidate.score_status === 'no_match' && (candidate.no_match_losing_team === 0 || candidate.no_match_losing_team === 1)) {
			affected_team_index = candidate.no_match_losing_team;
		} else if (typeof candidate.team1_won === 'boolean') {
			affected_team_index = candidate.team1_won ? 1 : 0;
		}
		if (affected_team_index == null) {
			continue;
		}
		const affected_players = candidate.setup?.teams?.[affected_team_index]?.players || [];
		if (affected_players.some((player) => player?.btp_id != null && player_ids.has(String(player.btp_id)))) {
			return true;
		}
	}
	return false;
}

// This index belongs to one synchronous refresh, so in-place changes to
// results or players are observed on the very next refresh without a cache TTL.
function manual_preparation_refresh_context() {
	const inactive_by_discipline = new Map();
	for (const match of curt.matches) {
		if (!match || !match.score_status || match.score_status === 'normal') continue;
		const team_index = match.score_status === 'no_match' && (match.no_match_losing_team === 0 || match.no_match_losing_team === 1)
			? match.no_match_losing_team : typeof match.team1_won === 'boolean' ? (match.team1_won ? 1 : 0) : null;
		if (team_index == null) continue;
		const discipline = normalize_match_discipline_name_for_manual_preparation(match);
		if (!discipline) continue;
		let inactive = inactive_by_discipline.get(discipline);
		if (!inactive) {inactive = new Set();inactive_by_discipline.set(discipline,inactive);}
		for (const player of match.setup?.teams?.[team_index]?.players || []) if (player?.btp_id != null) inactive.add(String(player.btp_id));
	}
	return {inactive_by_discipline,blocked_matches:new WeakMap()};
}

function get_court_location_id(court_id) {
	if (court_id == null || !curt || !Array.isArray(curt.courts)) {
		return null;
	}
	const court = curt.courts.find((candidate) => String(candidate?._id) === String(court_id));
	return court ? court.location_id : null;
}

function match_matches_preparation_location(match, location) {
	const location_id = location?._id;
	const setup = match?.setup || {};
	if (setup.location_id != null) {
		return String(setup.location_id) === String(location_id);
	}
	if (setup.court_id != null) {
		const court_location_id = get_court_location_id(setup.court_id);
		return court_location_id == null || String(court_location_id) === String(location_id);
	}
	return true;
}

function get_preparation_debug_diagnostics_for_match_and_location(match, location) {
	if (!match || match._id == null || !location || location._id == null) {
		return null;
	}
	const selection = curt?.location_preparation_selection_by_location_id?.[String(location._id)];
	const diagnostics_by_match_id = (selection && selection.diagnostics_by_match_id) || {};
	return diagnostics_by_match_id[String(match._id)] || null;
}

const manual_call_ids_by_selection = new WeakMap();
function is_manual_preparation_call_allowed_for_location(match, location, context) {
	// A hall reassignment may have arrived before its replacement server status.
	if (!match_matches_preparation_location(match, location)) return false;
	const selection = curt?.location_preparation_selection_by_location_id?.[String(location?._id)];
	if (Array.isArray(selection?.manual_callable_match_ids)) {
		let ids = manual_call_ids_by_selection.get(selection);
		if (!ids) { ids = new Set(selection.manual_callable_match_ids.map(String)); manual_call_ids_by_selection.set(selection, ids); }
		return ids.has(String(match?._id));
	}
	let blocked = context?.blocked_matches.get(match);
	if (blocked === undefined) {blocked = btp_entry_status.blocked_players(match).length > 0;context?.blocked_matches.set(match,blocked);}
	if (blocked) return false;
	const diagnostics = get_preparation_debug_diagnostics_for_match_and_location(match, location);
	if (diagnostics && diagnostics.manual_eligible != null) {
		return diagnostics.manual_eligible === true;
	}

	const setup = match?.setup || {};
	if (!(setup.state === 'scheduled' || setup.state === 'preparation' || setup.state === 'blocked')) return false;
	if (match?.score_status && match.score_status !== 'normal') return false;
	if (setup.is_match !== true) return false;
	if (setup.incomplete === true) return false;
	if (!match_has_complete_teams(match)) return false;
	if (match?.team1_won !== undefined && match?.team1_won !== null) return false;
	if (setup.now_on_court === true) return false;
	if (has_inactive_special_result_player_for_manual_preparation(match,context)) return false;
	if (get_match_players_for_manual_preparation(match).some((player) => player && player.now_playing_on_court)) return false;
	return true;
}

function get_preparation_cutoff_match_ids() {
	const result = new Set();
	const selections_by_location_id = (curt && curt.location_preparation_selection_by_location_id) || {};
	for (const selection of Object.values(selections_by_location_id)) {
		const cutoff_match_id = selection && selection.display_cutoff_match_id;
		if (cutoff_match_id != null) {
			result.add(String(cutoff_match_id));
		}
	}
	return result;
}

function get_preparation_frontier_match_ids() {
	const result = new Set();
	const selections_by_location_id = (curt && curt.location_preparation_selection_by_location_id) || {};
	for (const selection of Object.values(selections_by_location_id)) {
		const frontier_match_id = selection && selection.display_frontier_match_id;
		if (frontier_match_id != null) {
			result.add(String(frontier_match_id));
		}
	}
	return result;
}

function get_preparation_demand_court_ids() {
	const result = new Set();
	const selections_by_location_id = (curt && curt.location_preparation_selection_by_location_id) || {};
	for (const selection of Object.values(selections_by_location_id)) {
		const court_ids = (selection && selection.demand_court_ids) || [];
		for (const court_id of court_ids) {
			if (court_id != null) {
				result.add(String(court_id));
			}
		}
	}
	// Keep the visual successor demand through the final point and confirmation.
	// A new live match replaces it; this does not change the automatic call queue.
	const matches_by_court = new Map();
	for (const match of curt?.matches || []) {
		const setup = match?.setup;
		if (!setup || setup.court_id == null || calc_section(match) !== 'court_' + setup.court_id) continue;
		const court_id = String(setup.court_id);
		if (!matches_by_court.has(court_id)) matches_by_court.set(court_id, []);
		matches_by_court.get(court_id).push(match);
	}
	for (const court of curt?.courts || []) {
		const court_id = String(court._id);
		const matches = matches_by_court.get(court_id) || [];
		if (court.is_active !== true) result.delete(court_id);
		else if (!matches.length || matches.some(match => _match_has_finished_result(match)
			|| match_scoring.is_match_over(match.network_score, match.setup.scoring_format))) result.add(court_id);
		// Prefer the demand committed with these points to a delayed selection
		// response. Missing flags retain compatibility with older score messages.
		else if (matches.some(match => match.setup.needs_preparation_successor === true)) result.add(court_id);
		else if (matches.every(match => match.setup.needs_preparation_successor === false)) result.delete(court_id);
	}
	return result;
}

function update_preparation_demand_court_markers(match, immediate = false, court_ids = null) {
	if (!match && !immediate && typeof cleitstand !== 'undefined' && cleitstand.deferUpdate?.('preparation.courts', () => update_preparation_demand_court_markers(null, true))) return;
	const demand_court_ids = get_preparation_demand_court_ids();
	const update = row => {
		const court_id = row.getAttribute('data-court_id');
		if (demand_court_ids.has(String(court_id))) {
			if (!row.classList.contains('preparation_demand_court')) row.classList.add('preparation_demand_court');
			if (row.getAttribute('data-preparation-demand-court') !== 'true') row.setAttribute('data-preparation-demand-court', 'true');
		} else {
			if (row.classList.contains('preparation_demand_court')) row.classList.remove('preparation_demand_court');
			if (row.hasAttribute ? row.hasAttribute('data-preparation-demand-court') : row.getAttribute('data-preparation-demand-court') != null) row.removeAttribute('data-preparation-demand-court');
		}
	};
	if (court_ids) for (const id of court_ids) for_each_court_row(id, update);
	else if (match?.setup?.court_id != null) for_each_court_row(match.setup.court_id, update);
	else uiu.qsEach('.court_row[data-court_id]', update);
}

const preparation_selection_skip_debug = new Map();
const PREPARATION_SELECTION_SKIP_DEBUG_DURATION_MS = 60 * 1000;

function get_failed_preparation_debug_rule_text(diagnostics) {
	const rules = Array.isArray(diagnostics?.rules) ? diagnostics.rules : [];
	const rule = rules.find((candidate) => candidate && candidate.enabled !== false && candidate.passed !== true);
	if (!rule) {
		return 'kein Detailgrund vorhanden';
	}
	const label = PREPARATION_DEBUG_RULE_LABELS[rule.key] || rule.key || 'Regel';
	return label + (rule.detail ? ' (' + rule.detail + ')' : '');
}

function update_preparation_selection_skip_debug_entries(entries) {
	const now = Date.now();
	entries.forEach((entry) => {
		const key = entry.location_id + ':' + entry.match_id + ':' + entry.selected_match_id;
		preparation_selection_skip_debug.set(key, {
			...entry,
			key,
			expires_ts: now + PREPARATION_SELECTION_SKIP_DEBUG_DURATION_MS,
		});
	});
	for (const [key, entry] of preparation_selection_skip_debug.entries()) {
		if (entry.expires_ts <= now) {
			preparation_selection_skip_debug.delete(key);
		}
	}
}

function get_visible_preparation_selection_skip_debug_entries() {
	const now = Date.now();
	const result = [];
	for (const [key, entry] of preparation_selection_skip_debug.entries()) {
		if (entry.expires_ts <= now) {
			preparation_selection_skip_debug.delete(key);
			continue;
		}
		result.push(entry);
	}
	return result.sort((a, b) => a.location_name.localeCompare(b.location_name, 'de'));
}

function get_preparation_frontier_debug_entries() {
	const selections_by_location_id = (curt && curt.location_preparation_selection_by_location_id) || {};
	const locations_by_id = new Map((curt && curt.locations || []).map((location) => [String(location._id), location]));
	const courts_by_id = new Map((curt && curt.courts || []).map((court) => [String(court._id), court]));
	const pending_skip_entries = [];
	const format_match_nums = (nums) => {
		const values = (Array.isArray(nums) ? nums : []).filter((num) => num != null);
		return values.length ? values.map((num) => '#' + num).join(', ') : '-';
	};
	const format_court_ids = (court_ids) => {
		const values = (Array.isArray(court_ids) ? court_ids : [])
			.map((court_id) => {
				const court = courts_by_id.get(String(court_id));
				return court && court.num != null ? String(court.num) : String(court_id);
			});
		return values.length ? values.join(', ') : '-';
	};
	const format_field_selection_debug = (selection) => {
		const field_selection_debug = selection?.field_selection_debug || {};
		const next_court_ids = Array.isArray(field_selection_debug.next_court_ids)
			? field_selection_debug.next_court_ids
			: [];
		const sorted_free_court_ids = Array.isArray(field_selection_debug.sorted_free_court_ids)
			? field_selection_debug.sorted_free_court_ids
			: [];
		return 'Feldauswahl: naechste Felder ' + format_court_ids(next_court_ids)
			+ ' (freie Reihenfolge ' + format_court_ids(sorted_free_court_ids) + ')';
	};
	const result = Object.entries(selections_by_location_id)
		.map(([location_id, selection]) => {
			const location = locations_by_id.get(String(location_id));
			const location_name = location ? (location.name || location.short_name || ('Standort ' + location_id)) : ('Standort ' + location_id);
			const frontier_match_num = selection && selection.display_frontier_match_num;
			const required = selection && selection.required_preparation_count != null ? selection.required_preparation_count : 0;
			const current = selection && selection.current_preparation_count != null ? selection.current_preparation_count : 0;
			const missing = selection && selection.missing_preparation_count != null ? selection.missing_preparation_count : 0;
			const auto_required = selection && selection.effective_required_preparation_count != null ? selection.effective_required_preparation_count : 0;
			const auto_missing = selection && selection.effective_missing_preparation_count != null ? selection.effective_missing_preparation_count : 0;
			const display_candidate_match_ids = (selection && selection.display_candidate_match_ids) || [];
			const display_candidate_match_nums = (selection && selection.display_candidate_match_nums) || [];
			const selected_match_ids = auto_missing > 0
				? ((selection && selection.auto_selected_match_ids) || [])
				: ((selection && selection.selected_match_ids) || []);
			const selected_match_nums = auto_missing > 0
				? ((selection && selection.auto_selected_match_nums) || [])
				: ((selection && selection.selected_match_nums) || []);
			const first_display_match_id = display_candidate_match_ids[0];
			const first_selected_match_id = selected_match_ids[0];
			if (
				(auto_missing > 0 || missing > 0) &&
				first_display_match_id != null &&
				String(first_display_match_id) !== String(first_selected_match_id)
			) {
				const diagnostics = selection?.diagnostics_by_match_id?.[String(first_display_match_id)];
				pending_skip_entries.push({
					location_id: String(location_id),
					location_name,
					match_id: String(first_display_match_id),
					selected_match_id: first_selected_match_id != null ? String(first_selected_match_id) : '-',
					text: location_name
						+ ': #' + (display_candidate_match_nums[0] != null ? display_candidate_match_nums[0] : first_display_match_id)
						+ ' uebersprungen'
						+ (selected_match_nums[0] != null ? ' zugunsten #' + selected_match_nums[0] : '')
						+ ' - ' + get_failed_preparation_debug_rule_text(diagnostics),
				});
			}
			return {
				location_id: String(location_id),
				location_name,
				text: location_name
					+ ': Bedarf ' + current + '/' + required
					+ ', fehlt ' + missing
					+ ', Auto ' + auto_missing + '/' + auto_required
					+ ', gruen Felder ' + format_court_ids(selection && selection.demand_court_ids)
					+ ' (Nachfolger ' + format_court_ids(selection && selection.successor_court_ids)
					+ ', frei ' + format_court_ids(selection && selection.free_court_ids) + ')'
					+ ', Frontier ' + (frontier_match_num != null ? ('#' + frontier_match_num) : 'keine')
					+ ', Grenze ' + (selection && selection.display_cutoff_match_num != null ? ('#' + selection.display_cutoff_match_num) : '-')
					+ ', Kandidaten ' + format_match_nums(selection && selection.display_candidate_match_nums)
					+ ', Auswahl ' + format_match_nums(selection && selection.selected_match_nums)
					+ ', Auto-Auswahl ' + format_match_nums(selection && selection.auto_selected_match_nums),
				field_selection_text: location_name + ': ' + format_field_selection_debug(selection),
			};
		})
		.sort((a, b) => a.location_name.localeCompare(b.location_name, 'de'));
	update_preparation_selection_skip_debug_entries(pending_skip_entries);
	return result;
}

const PREPARATION_DEBUG_RULE_LABELS = {
	no_btp_inactive_player: 'Kein Spieler ist in BTP als DNS, WDN, FWDN oder DSQ eingetragen',
	manual_state_callable: 'Status erlaubt manuellen Vorbereitungsaufruf',
	state_scheduled: 'Status ist angesetzt',
	not_deferred: 'Vorbereitungsaufruf nicht zurückgestellt',
	score_status_normal: 'Keine Sonderwertung am Spiel',
	is_match: 'Ist ein echtes Spiel',
	not_incomplete: 'Spiel ist nicht unvollständig markiert',
	participants_complete: 'Alle Teilnehmer stehen fest',
	not_finished: 'Spiel ist nicht beendet',
	not_on_court: 'Spiel ist noch nicht auf dem Feld',
	location: 'Spiel passt zum Standort',
	participant_dependencies: 'Keine offenen Vorgänger oder früheren Spielerteilnahmen',
	time_before_scheduled: 'Zeitfenster vor geplanter Startzeit erreicht',
	special_result_same_discipline: 'Keine blockierende Sonderwertung in derselben Disziplin',
	not_playing_on_court: 'Kein Spieler spielt gerade',
	player_pause: 'Spielerpausen sind abgelaufen',
	not_waiting_tabletoperator: 'Kein Spieler wartet als Tabletbediener',
	not_active_tabletoperator: 'Kein Spieler bedient gerade ein Tablet',
	technical_officials_available: 'Schiedsrichterregeln erfüllt',
	frontier_block_limit: 'Blockgrenze ab Frontier eingehalten',
	frontier_time_limit: 'Zeitgrenze ab Frontier eingehalten',
	frontier_match_limit: 'Spielanzahlgrenze ab Frontier eingehalten',
};

const CALL_ON_COURT_DEBUG_RULE_LABELS = {
	...PREPARATION_DEBUG_RULE_LABELS,
	court_active_free: 'Feld ist aktiv und frei',
	state_scheduled_or_preparation: 'Status ist angesetzt oder in Vorbereitung',
	not_on_court: 'Spiel ist noch nicht auf dem Feld',
	call_on_court_preparation_age: 'Mindestzeit in Vorbereitung erreicht',
	call_on_court_time_before_scheduled: 'Zeitfenster vor geplanter Startzeit erreicht',
	players_checked_in: 'Alle Spieler sind eingecheckt',
	participants_available: 'Spieler und Tabletbediener sind frei und haben keine doppelte Aufgabe',
	call_on_court_officials_checked_in: 'Schiedsrichter sind eingecheckt',
	call_on_court_officials_available: 'Schiedsrichter sind verfügbar',
	call_on_court_official_assignment_possible: 'Schiedsrichter können auf diesem Feld eingesetzt werden',
	call_on_court_assigned_official_space: 'Feld hat Platz für zugewiesene Schiedsrichter',
	call_on_court_frontier_block_limit: 'Blockgrenze ab Aufruf-Frontier eingehalten',
	call_on_court_frontier_time_limit: 'Zeitgrenze ab Aufruf-Frontier eingehalten',
	call_on_court_frontier_match_limit: 'Spielanzahlgrenze ab Aufruf-Frontier eingehalten',
};

function get_preparation_debug_location_name(location_id) {
	const location = (curt && Array.isArray(curt.locations))
		? curt.locations.find((candidate) => String(candidate?._id) === String(location_id))
		: null;
	if (location) {
		return location.name || location.short_name || ('Standort ' + location_id);
	}
	return location_id != null ? ('Standort ' + location_id) : 'Standort';
}

function get_preparation_debug_diagnostics_for_match(match) {
	if (!match || match._id == null) {
		return [];
	}
	const match_id = String(match._id);
	const selections_by_location_id = (curt && curt.location_preparation_selection_by_location_id) || {};
	return Object.entries(selections_by_location_id)
		.map(([location_id, selection]) => {
			const diagnostics_by_match_id = (selection && selection.diagnostics_by_match_id) || {};
			const diagnostics = diagnostics_by_match_id[match_id];
			if (!diagnostics) {
				return null;
			}
			return {
				location_id,
				location_name: get_preparation_debug_location_name(location_id),
				diagnostics,
			};
		})
		.filter((entry) => entry != null)
		.sort((a, b) => a.location_name.localeCompare(b.location_name, 'de'));
}

function get_call_on_court_debug_entries_for_match(match) {
	if (!match || match._id == null) {
		return [];
	}
	const match_id = String(match._id);
	const selections_by_location_id = (curt && curt.location_preparation_selection_by_location_id) || {};
	return Object.entries(selections_by_location_id)
		.map(([location_id, selection]) => {
			const diagnostics_by_match_id = (selection && selection.call_on_court_diagnostics_by_match_id) || {};
			const diagnostics = diagnostics_by_match_id[match_id];
			if (!diagnostics) {
				return null;
			}
			return {
				location_id,
				location_name: get_preparation_debug_location_name(location_id),
				diagnostics,
			};
		})
		.filter((entry) => entry != null)
		.sort((a, b) => a.location_name.localeCompare(b.location_name, 'de'));
}

function get_call_on_court_debug_status(match) {
	if (match?._id == null) return null;
	let found = false;
	for (const selection of Object.values(curt?.location_preparation_selection_by_location_id || {})) {
		const diagnostics = selection?.call_on_court_diagnostics_by_match_id?.[String(match._id)];
		if (!diagnostics) continue;
		found = true;
		if (diagnostics.eligible === true) return 'ready';
	}
	return found ? 'blocked' : null;
}

function get_preparation_debug_window_status(match) {
	if (match?._id == null) return null;
	let found = false;
	for (const selection of Object.values(curt?.location_preparation_selection_by_location_id || {})) {
		const diagnostics = selection?.diagnostics_by_match_id?.[String(match._id)];
		if (diagnostics?.within_call_window !== true) continue;
		found = true;
		if (diagnostics.criteria_eligible === true) return 'ok';
	}
	return found ? 'blocked' : null;
}

function format_preparation_debug_rule(rule, labels = PREPARATION_DEBUG_RULE_LABELS) {
	if (rule && rule.enabled === false) {
		const label = labels[rule.key] || rule.key || 'Regel';
		return '- (deaktiviert) ' + label;
	}
	const marker = rule && rule.passed ? '\u2713' : '\u2717';
	const label = labels[rule && rule.key] || (rule && rule.key) || 'Regel';
	return marker + ' ' + label + (rule && rule.detail ? ' (' + rule.detail + ')' : '');
}

function preparation_debug_rules_pass(rules) {
	return rules.every((rule) => rule && (rule.enabled === false || rule.passed === true));
}

function append_preparation_debug_rule_section(lines, title, passed, rules, labels = PREPARATION_DEBUG_RULE_LABELS) {
	lines.push(title + ': ' + (passed ? 'ja' : 'nein'));
	if (rules.length === 0) {
		lines.push('- keine Regeln');
		return;
	}
	rules.forEach((rule) => {
		lines.push(format_preparation_debug_rule(rule, labels));
	});
}

function count_failed_enabled_debug_rules(rules) {
	return rules.filter((rule) => rule && rule.enabled !== false && rule.passed !== true).length;
}

function select_call_on_court_debug_diagnostics(court_diagnostics) {
	if (!Array.isArray(court_diagnostics) || court_diagnostics.length === 0) {
		return null;
	}
	const sorted = [...court_diagnostics].sort((a, b) => {
		if (a?.eligible === true && b?.eligible !== true) return -1;
		if (b?.eligible === true && a?.eligible !== true) return 1;
		const a_rules = Array.isArray(a?.rules) ? a.rules : [];
		const b_rules = Array.isArray(b?.rules) ? b.rules : [];
		return count_failed_enabled_debug_rules(a_rules) - count_failed_enabled_debug_rules(b_rules);
	});
	return sorted[0] || null;
}

// Structured diagnostics for the board dialog; the server remains authoritative.
function get_call_status(match) {
	const setup = match?.setup || {};
	const number = setup.match_num;
	if (!match) return { number, message: 'Dieses Spiel ist nicht mehr vorhanden.', locations: [], summary: [] };
	if (calc_section(match) === 'finished') {
		return { number, message: 'Das Spiel ist beendet.', locations: [], summary: [] };
	}
	if (setup.now_on_court || setup.state === 'oncourt') {
		return { number, message: 'Das Spiel ist bereits auf dem Feld.', locations: [], summary: [] };
	}
	const on_court = setup.state === 'preparation';
	const entries = on_court ? get_call_on_court_debug_entries_for_match(match) : get_preparation_debug_diagnostics_for_match(match);
	const court = (curt.courts || []).find(item => String(item._id) === String(setup.court_id));
	const location_id = setup.location_id == null || setup.location_id === '' ? court?.location_id : setup.location_id;
	const state = (eligible, rules) => {
		if (!rules.some(Boolean)) return 'unknown';
		return eligible !== false && preparation_debug_rules_pass(rules) ? 'ready' : 'blocked';
	};
	const group = (key, title, rules, eligible, preferred = false) => ({
		key, title, state: state(eligible, rules), preferred,
		rules: rules.filter(Boolean).map((rule, index) => ({
			key: (rule.key || 'rule') + ':' + index,
			label: CALL_ON_COURT_DEBUG_RULE_LABELS[rule.key] || rule.key || 'Weitere Voraussetzung',
			detail: rule.detail || '',
			state: rule.enabled === false ? 'disabled' : rule.passed === true ? 'ready' : 'blocked',
		})),
	});
	const locations = entries.filter(entry => location_id == null || String(entry.location_id) === String(location_id)).map(entry => {
		const diagnostics = entry.diagnostics || {};
		let groups;
		if (on_court) {
			// Selection diagnostics omit availability. Show the live court state too.
			const courts = (Array.isArray(diagnostics.court_diagnostics) ? diagnostics.court_diagnostics : []).map(value => {
				const court = (curt.courts || []).find(item => String(item._id) === String(value.court_id));
				const rules = Array.isArray(value.rules) ? [...value.rules] : [];
				if (!rules.length) return {...value, rules};
				const free = court?.is_active === true && !(curt.matches || []).some(item => calc_section(item) === 'court_' + court._id);
				const availability = {key: 'court_active_free', passed: free,
					detail: free ? null : !court ? 'Feld ist nicht mehr vorhanden.' : court.is_active ? 'Feld ist belegt.' : 'Feld ist deaktiviert.'};
				const index = rules.findIndex(rule => rule?.key === 'court_active_free');
				if (index < 0) rules.unshift(availability); else rules[index] = availability;
				return {...value, court_num: court?.num ?? value.court_num, rules, eligible: free && (value.eligible ?? preparation_debug_rules_pass(rules))};
			});
			const preferred = select_call_on_court_debug_diagnostics(courts);
			groups = [...courts].sort((a, b) => String(a.court_num ?? a.court_id).localeCompare(String(b.court_num ?? b.court_id), 'de', {numeric: true})).map(value =>
				group(String(value.court_id), 'Feld ' + (value.court_num ?? value.court_id),
					Array.isArray(value.rules) ? value.rules : [], value.eligible, value === preferred));
			if (!groups.length) groups = [group('unknown', 'Aufruf aufs Feld', [], undefined, true)];
		} else {
			const rules = Array.isArray(diagnostics.rules) ? diagnostics.rules : [];
			groups = [
				group('manual', 'Manueller Vorbereitungsaufruf', rules.filter(is_manual_preparation_rule), diagnostics.manual_eligible),
				group('automatic', 'Automatischer Vorbereitungsaufruf', rules,
					diagnostics.eligible ?? (diagnostics.criteria_eligible != null && diagnostics.within_call_window != null
						? diagnostics.criteria_eligible && diagnostics.within_call_window : undefined)),
			];
		}
		return {key: String(entry.location_id), title: entry.location_name, groups};
	});
	const combined = groups => groups.some(value => value.state === 'ready') ? 'ready' :
		!groups.length || groups.some(value => value.state === 'unknown') ? 'unknown' : 'blocked';
	const summary = on_court
		? [{key: 'court', title: 'Automatischer Aufruf aufs Feld', state: combined(locations.flatMap(location => location.groups))}]
		: ['manual', 'automatic'].map(key => ({key, title: key === 'manual' ? 'Manueller Vorbereitungsaufruf' : 'Automatischer Vorbereitungsaufruf',
			state: combined(locations.flatMap(location => location.groups.filter(value => value.key === key)))}));
	const automatic = summary.find(item => item.key !== 'manual');
	if (curt.automation_enabled === false || (on_court ? curt.call_next_possible_scheduled_match_in_preparation : curt.call_preparation_matches_automatically_enabled) !== true) {
		automatic.state = 'disabled';automatic.note = curt.automation_enabled === false ? 'Die Automatik ist pausiert.' : 'Diese Aufrufautomatik ist ausgeschaltet.';
	}
	return {number, on_court, locations, summary, message: locations.length ? '' : 'Für dieses Spiel liegen noch keine Aufrufdetails vor.'};
}

function format_preparation_debug_tooltip(match, entries) {
	const match_num = match?.setup?.match_num != null ? ('#' + match.setup.match_num) : 'Spiel';
	const lines = [match_num + ' Vorbereitungsauswahl'];
	entries.forEach((entry, index) => {
		if (index > 0) {
			lines.push('');
		}
		lines.push(entry.location_name);
		const rules = Array.isArray(entry.diagnostics?.rules) ? entry.diagnostics.rules : [];
		if (rules.length === 0) {
			lines.push('\u2717 Keine Detailregeln empfangen');
			return;
		}
		const criteria_rules = rules.filter((rule) => !rule || rule.group !== 'window');
		const manual_rules = rules.filter(is_manual_preparation_rule);
		const automatic_criteria_rules = criteria_rules.filter((rule) => !is_manual_preparation_rule(rule));
		const window_rules = rules.filter((rule) => rule && rule.group === 'window');
		const manual_eligible = entry.diagnostics?.manual_eligible ?? preparation_debug_rules_pass(manual_rules);
		const automatic_criteria_eligible = preparation_debug_rules_pass(automatic_criteria_rules);
		const within_call_window = entry.diagnostics?.within_call_window ?? preparation_debug_rules_pass(window_rules);
		append_preparation_debug_rule_section(lines, 'Haendisch aufrufbar', manual_eligible, manual_rules, PREPARATION_DEBUG_RULE_LABELS);
		lines.push('');
		append_preparation_debug_rule_section(lines, 'Weitere Automatik-Regeln', automatic_criteria_eligible, automatic_criteria_rules, PREPARATION_DEBUG_RULE_LABELS);
		lines.push('');
		append_preparation_debug_rule_section(lines, 'Innerhalb Automatik-Aufrufgrenze', within_call_window, window_rules, PREPARATION_DEBUG_RULE_LABELS);
	});
	return lines.join('\n');
}

function format_call_on_court_debug_tooltip(match, entries) {
	const match_num = match?.setup?.match_num != null ? ('#' + match.setup.match_num) : 'Spiel';
	const lines = [match_num + ' Aufruf aufs Feld'];
	entries.forEach((entry, index) => {
		if (index > 0) {
			lines.push('');
		}
		const diagnostics = entry.diagnostics || {};
		lines.push(entry.location_name);
		const court_diagnostics = Array.isArray(diagnostics.court_diagnostics) ? diagnostics.court_diagnostics : [];
		const selected_diagnostics = select_call_on_court_debug_diagnostics(court_diagnostics);
		lines.push('Aufrufkriterien erfuellt: ' + (diagnostics.eligible ? 'ja' : 'nein'));
		if (court_diagnostics.length === 0) {
			lines.push('\u2717 Keine Detaildaten fuer diesen Standort');
			return;
		}
		const rules = Array.isArray(selected_diagnostics?.rules) ? selected_diagnostics.rules : [];
		const criteria_rules = rules.filter((rule) => !rule || rule.group !== 'window');
		const window_rules = rules.filter((rule) => rule && rule.group === 'window');
		append_preparation_debug_rule_section(
			lines,
			'Kriterien',
			selected_diagnostics?.criteria_eligible ?? preparation_debug_rules_pass(criteria_rules),
			criteria_rules,
			CALL_ON_COURT_DEBUG_RULE_LABELS
		);
		lines.push('');
		append_preparation_debug_rule_section(
			lines,
			'Innerhalb Aufrufgrenze',
			selected_diagnostics?.within_call_window ?? preparation_debug_rules_pass(window_rules),
			window_rules,
			CALL_ON_COURT_DEBUG_RULE_LABELS
		);
	});
	return lines.join('\n');
}

const debug_icon_titles = new WeakMap(), debug_icon_bound = new WeakSet();
let hovered_debug_icon = null, focused_debug_icon = null;
function refresh_debug_icon_title(event) {
	const node = event.currentTarget, resolve = debug_icon_titles.get(node);
	if (event.type === 'mouseenter') hovered_debug_icon = node;
	if (event.type === 'focus') focused_debug_icon = node;
	if (!resolve) return;
	const title = resolve();
	if (node.title !== title) node.title = title;
}
function leave_debug_icon(event) {
	if (event.type === 'mouseleave' && hovered_debug_icon === event.currentTarget) hovered_debug_icon = null;
	if (event.type === 'blur' && focused_debug_icon === event.currentTarget) focused_debug_icon = null;
}
function refresh_call_status_details(match_ids) {
	for (const node of new Set([hovered_debug_icon, focused_debug_icon])) {
		if (!node?.isConnected || !match_ids.has(node.closest('tr')?.dataset.match_id)) continue;
		refresh_debug_icon_title({currentTarget:node});
	}
	if (!hovered_debug_icon?.isConnected) hovered_debug_icon = null;
	if (!focused_debug_icon?.isConnected) focused_debug_icon = null;
}

function render_debug_icon(td, css_class, title) {
	const existing = td.querySelector('.preparation_debug_icon');
	let node = existing;
	if (existing) {
		if (existing.className !== 'preparation_debug_icon ' + css_class) existing.className = 'preparation_debug_icon ' + css_class;
	} else {
		node = uiu.el(td, 'span', { class: 'preparation_debug_icon ' + css_class }, 'i');
	}
	if (!debug_icon_bound.has(node)) {
		debug_icon_bound.add(node);
		node.addEventListener('mouseenter', refresh_debug_icon_title);
		node.addEventListener('focus', refresh_debug_icon_title);
		node.addEventListener('mouseleave', leave_debug_icon);
		node.addEventListener('blur', leave_debug_icon);
	}
	// Rule details can change for hundreds of future games at once. Their
	// text is needed only for a hovered/focused tooltip; the status colour and
	// the information dialog still use the latest authoritative diagnosis.
	if (typeof title === 'function') {
		debug_icon_titles.set(node, title);
		if (!node.title) node.title = 'Aufrufstatus anzeigen';
		if (node === hovered_debug_icon || node === focused_debug_icon) refresh_debug_icon_title({currentTarget:node});
	} else {
		debug_icon_titles.delete(node);
		if (node.title !== title) node.title = title;
	}
}

function render_call_on_court_debug_cell(tr, match) {
	const td = tr && tr.querySelector('td.call_td');
	if (!td) {
		return;
	}
	if (!td.classList.contains('preparation_debug_call_td')) td.classList.add('preparation_debug_call_td');
	const entries = get_call_on_court_debug_entries_for_match(match);
	if (entries.length === 0) {
		render_debug_icon(td, 'preparation_debug_icon_unknown', 'Keine Aufruf-Detaildaten fuer dieses Spiel vorhanden.');
		return;
	}
	const is_ready = entries.some((entry) => entry.diagnostics?.eligible === true);
	render_debug_icon(
		td,
		is_ready ? 'preparation_debug_icon_ok' : 'preparation_debug_icon_fail',
		() => format_call_on_court_debug_tooltip(match, get_call_on_court_debug_entries_for_match(match))
	);
}

function render_preparation_debug_cell(tr, match) {
	if (match?.setup?.state === 'preparation') {
		render_call_on_court_debug_cell(tr, match);
		return;
	}
	const td = tr && tr.querySelector('td.call_td');
	if (!td) {
		return;
	}
	if (!td.classList.contains('preparation_debug_call_td')) td.classList.add('preparation_debug_call_td');
	const entries = get_preparation_debug_diagnostics_for_match(match);
	if (entries.length === 0) {
		render_debug_icon(td, 'preparation_debug_icon_unknown', 'Keine Detaildaten fuer dieses Spiel vorhanden.');
		return;
	}
	const has_failed_rule = entries.some((entry) => {
		if (entry.diagnostics?.manual_eligible != null) return entry.diagnostics.manual_eligible !== true;
		const rules = Array.isArray(entry.diagnostics?.rules) ? entry.diagnostics.rules : [];
		const manual_rules = rules.filter(is_manual_preparation_rule);
		return manual_rules.some((rule) => !rule || (rule.enabled !== false && rule.passed !== true));
	});
	render_debug_icon(
		td,
		has_failed_rule ? 'preparation_debug_icon_fail' : 'preparation_debug_icon_ok',
		() => format_preparation_debug_tooltip(match, get_preparation_debug_diagnostics_for_match(match))
	);
}

function preparation_call_debug_text_enabled() {
	return !!(curt && curt.preparation_call_debug_output_enabled);
}

function preparation_call_debug_icons_enabled() {
	return !!(curt && curt.preparation_call_debug_icons_enabled);
}

function preparation_call_status_enabled() {
	// The board still needs call limits and status colours when its optional
	// diagnostic icons are hidden.
	return preparation_call_debug_icons_enabled() || (typeof document !== 'undefined' && typeof document.querySelector === 'function' && !!document.querySelector('.leitstand'));
}

function preparation_call_debug_data_enabled() {
	return preparation_call_debug_text_enabled() || preparation_call_status_enabled();
}

function render_preparation_debug_header(container) {
	const frontier_debug_entries = preparation_call_debug_text_enabled() ? get_preparation_frontier_debug_entries() : [];
	const skip_debug_entries = preparation_call_debug_text_enabled() ? get_visible_preparation_selection_skip_debug_entries() : [];
	if (preparation_call_debug_text_enabled()) {
		const signature = JSON.stringify([frontier_debug_entries, skip_debug_entries, !!curt.locations?.length]);
		let debug_container = container.querySelector('.preparation_frontier_debug');
		if (debug_container?.dataset.signature === signature) return;
		if (!debug_container) debug_container = uiu.el(container, 'div', 'preparation_frontier_debug');
		else uiu.empty(debug_container);
		debug_container.dataset.signature = signature;
		uiu.el(debug_container, 'span', 'preparation_frontier_debug_label', 'Vorbereitungs-Debug:');
		if (frontier_debug_entries.length) {
			frontier_debug_entries.forEach((entry) => {
				uiu.el(debug_container, 'span', 'preparation_frontier_debug_entry', entry.text);
			});
			uiu.el(debug_container, 'span', 'preparation_frontier_debug_label', 'Feldauswahl-Debug:');
			frontier_debug_entries.forEach((entry) => {
				uiu.el(debug_container, 'span', 'preparation_frontier_debug_entry', entry.field_selection_text);
			});
			if (skip_debug_entries.length) {
				uiu.el(debug_container, 'span', 'preparation_frontier_debug_label', 'Auswahl-Skip-Debug (1 min):');
				skip_debug_entries.forEach((entry) => {
					uiu.el(debug_container, 'span', 'preparation_frontier_debug_entry', entry.text);
				});
			}
		} else {
			const has_locations = curt && Array.isArray(curt.locations) && curt.locations.length > 0;
			uiu.el(
				debug_container,
				'span',
				'preparation_frontier_debug_entry',
				has_locations
					? 'Keine Debugdaten verfügbar.'
					: 'Keine Austragungsorte geladen. Debugdaten werden nach dem nächsten Sync verfügbar.',
			);
		}
	}
}

function update_preparation_row_status(row, match, {
	callable = get_preparation_callable_match_ids(), cutoff = get_preparation_cutoff_match_ids(), frontier = get_preparation_frontier_match_ids(),
	status = preparation_call_status_enabled(), icons = preparation_call_debug_icons_enabled(),
} = {}) {
	const window_status = status ? get_preparation_debug_window_status(match) : null;
	const call_status = status && match.setup.state === 'preparation' ? get_call_on_court_debug_status(match) : null;
	for (const [name, active] of Object.entries({
		preparation_callable: callable.has(String(match._id)),
		preparation_frontier: frontier.has(String(match._id)),
		preparation_call_cutoff: cutoff.has(String(match._id)),
		preparation_debug_window_ok: window_status === 'ok',
		preparation_debug_window_blocked: window_status === 'blocked',
		call_on_court_debug_ready: call_status === 'ready',
		call_on_court_debug_blocked: call_status === 'blocked',
	})) if (row.classList.contains(name) !== active) row.classList.toggle(name, active);
	if (callable.has(String(match._id))) {if (row.getAttribute('data-preparation-callable') !== 'true') row.setAttribute('data-preparation-callable', 'true');}
	else if (row.hasAttribute('data-preparation-callable')) row.removeAttribute('data-preparation-callable');
	const td = row.querySelector('td.call_td');
	const previous_icon = td?.querySelector('.preparation_debug_icon');
	if (icons) {
		render_preparation_debug_cell(row, match);
		return !previous_icon && !!td?.querySelector('.preparation_debug_icon');
	}
	if (previous_icon) previous_icon.remove();
	if (td?.classList.contains('preparation_debug_call_td')) td.classList.remove('preparation_debug_call_td');
	return !!previous_icon;
}

let pending_preparation_context = null;
function merge_preparation_context_changes(before, after) {
	if (!before || !after) return null;
	return {match_ids:before.match_ids === null || after.match_ids === null ? null : new Set([...before.match_ids, ...after.match_ids]),
		boundaries:before.boundaries || after.boundaries, header:before.header || after.header};
}
function refresh_unassigned_preparation_context(immediate = false, changes = null) {
	if (pending_preparation_context?.tournament === curt) changes = merge_preparation_context_changes(pending_preparation_context.changes, changes);
	pending_preparation_context = null;
	if (!immediate && typeof cleitstand !== 'undefined') {
		pending_preparation_context = {tournament:curt, changes};
		if (cleitstand.deferUpdate?.('preparation.controls', () => {
			const pending = pending_preparation_context;pending_preparation_context = null;
			if (pending?.tournament === curt) refresh_unassigned_preparation_context(true, pending.changes);
		})) return;
		pending_preparation_context = null;
	}
	const matches = new Map(curt.matches.map(match => [String(match._id), match]));
	const status = preparation_call_status_enabled();
	const callable = status ? get_preparation_callable_match_ids() : new Set();
	const cutoff = status ? get_preparation_cutoff_match_ids() : new Set();
	const frontier = status ? get_preparation_frontier_match_ids() : new Set();
	const icons = preparation_call_debug_icons_enabled();
	const visible_locations = (curt.locations || []).filter(location => window.localStorage.getItem('show_location_courts_' + location._id) !== 'false');
	const context = visible_locations.some(location => !Array.isArray(curt.location_preparation_selection_by_location_id?.[String(location._id)]?.manual_callable_match_ids))
		? manual_preparation_refresh_context() : null;
	uiu.qsEach('.unassigned_container', container => {
		let controls_changed = false;
		if (!changes || changes.header) render_preparation_debug_header(container);
		const rows = [];
		if (changes?.match_ids) {
			for (const id of changes.match_ids) _for_each_match_bound_element('.unassigned_container tbody > tr', id, row => {
				if (row.closest('.unassigned_container') === container) rows.push(row);
			});
		} else rows.push(...container.querySelectorAll('tbody > tr[data-match_id]'));
		for (const row of rows) {
			const match = matches.get(row.dataset.match_id);
			const td = row.querySelector('td.call_td');
			if (!match || !td) continue;
			const wanted = new Map();
			if (match_has_complete_teams(match)) for (const location of visible_locations) {
				if (is_manual_preparation_call_allowed_for_location(match,location,context)) wanted.set(String(location._id),location);
			}
			const buttons = td.querySelectorAll('.match_preparation_call_button');
			for (const button of buttons) {
				const id = button.dataset.location_id;
				if (wanted.has(id)) wanted.delete(id);
				else {button.remove();controls_changed=true;}
			}
			for (const location of wanted.values()) {
				controls_changed=true;
				// Finish new controls off the live row. Only their final insertion
				// should invalidate layout or notify observers of this game's cell.
				const holder = document.createElement('span');
				const button = create_match_prepparation_button(holder, 'vlink match_preparation_call_button',
					'match:preparationcall', on_announce_preparation_matchbutton_click, match._id, location);
				if (typeof cleitstand !== 'undefined' && cleitstand.active?.(row)) {
					cleitstand.decorateControls(holder,{preparationOnly:true});
					let group = td.querySelector('.ls-preparation-calls');
					if (!group) {group = document.createElement('span');group.className = 'ls-preparation-calls';group.append(button);td.insertBefore(group,td.querySelector('.preparation_debug_icon'));}
					else group.append(button);
				} else td.insertBefore(button, td.querySelector('.preparation_debug_icon'));
			}
			if (update_preparation_row_status(row, match, {callable, cutoff, frontier, status, icons})) controls_changed = true;
			if (typeof cleitstand !== 'undefined') {
				const preparationOnly = cleitstand.active?.(row);
				// The board's narrow decorator has nothing to do on an empty
				// call cell. Incomplete future games commonly make up most rows.
				if ((!preparationOnly || icons || buttons.length || wanted.size) && cleitstand.decorateControls(row, {preparationOnly})) controls_changed = true;
			}
		}
		if (typeof cleitstand !== 'undefined' && (!changes || controls_changed || changes.boundaries || changes.header)) {
			cleitstand.refreshUnassigned(container,{controlsChanged:controls_changed, boundariesChanged:!changes || changes.boundaries, structureChanged:!changes, changedRows:rows});
		}
	});
	if (typeof cleitstand !== 'undefined') cleitstand.refreshCallStatus?.(changes?.match_ids);
}

function render_unassigned(container, {initialRows = Infinity} = {}) {
	invalidate_tabletoperator_status_index();
	invalidate_player_status_match_index();
	uiu.empty(container);
	render_manual_btp_stage_status_warnings(container);
	uiu.el(container, 'h3', 'section', ci18n('Unassigned Matches'));

	if (preparation_call_debug_data_enabled()
		&& curt
		&& !curt.location_preparation_selection_by_location_id
		&& ctournament
		&& typeof ctournament.request_location_preparation_selections === 'function') {
		ctournament.request_location_preparation_selections();
	}

	render_preparation_debug_header(container);

	const unassigned_matches = curt.matches.filter(m => calc_section(m) === 'unassigned');
	const show_preparation_debug_icons = preparation_call_debug_icons_enabled();
	const show_preparation_status = preparation_call_status_enabled();
	const callable_match_ids = show_preparation_status ? get_preparation_callable_match_ids() : new Set();
	const cutoff_match_ids = show_preparation_status ? get_preparation_cutoff_match_ids() : new Set();
	const frontier_match_ids = show_preparation_status ? get_preparation_frontier_match_ids() : new Set();

	const table = uiu.el(container, 'table', 'match_table');
	render_match_table_header(table, true);
	const tbody = uiu.el(table, 'tbody');

	if (Number.isFinite(initialRows)) unassigned_matches.sort(cmp_scheduled_match_order);
	let rendered = 0, deferred = false;
	unassigned_matches.forEach((match) => {
		if (!match.setup.is_match) {
			return;
		}
		const is_callable_for_preparation = callable_match_ids.has(String(match._id));
		const is_cutoff_for_preparation = cutoff_match_ids.has(String(match._id));
		const is_frontier_for_preparation = frontier_match_ids.has(String(match._id));
		const preparation_window_status = show_preparation_status ? get_preparation_debug_window_status(match) : null;
		const call_on_court_status = show_preparation_status && match?.setup?.state === 'preparation'
			? get_call_on_court_debug_status(match)
			: null;
		const tr = uiu.el(tbody, 'tr', {
			'class': 'match highlight_' + match.setup.highlight
				+ (is_frontier_for_preparation ? ' preparation_frontier' : '')
				+ (is_callable_for_preparation ? ' preparation_callable' : '')
				+ (preparation_window_status === 'ok' ? ' preparation_debug_window_ok' : '')
				+ (preparation_window_status === 'blocked' ? ' preparation_debug_window_blocked' : '')
				+ (call_on_court_status === 'ready' ? ' call_on_court_debug_ready' : '')
				+ (call_on_court_status === 'blocked' ? ' call_on_court_debug_blocked' : '')
				+ (is_cutoff_for_preparation ? ' preparation_call_cutoff' : ''),
			'data-match_id': match._id,
		});
		if (is_callable_for_preparation) {
			tr.setAttribute('data-preparation-callable', 'true');
		}
		if (Number.isFinite(initialRows)) {
			const location_id = match.setup.location_id || resolve_match_court(match, null)?.location_id;
			const hidden_location = location_id && window.localStorage.getItem('show_location_courts_' + location_id) === 'false';
			if (hidden_location || rendered++ >= initialRows) {
				deferred = true;tr.dataset.lsStartupDeferred = 'true';tr.hidden = true;
				if (location_id) tr.dataset.location_id = location_id;
				tr.classList.toggle('do_not_show', !!hidden_location);return;
			}
		}
		render_match_row(tr, match, null, 'unasigned', true, curt.tabletoperator_enabled);
		if (show_preparation_debug_icons) {
			render_preparation_debug_cell(tr, match);
		}
	});
	if (typeof cleitstand !== 'undefined') cleitstand.refreshUnassigned(container);
	if (deferred) return () => {
		const byId = new Map(curt.matches.map(match => [String(match._id), match]));
		for(const tr of container.querySelectorAll('[data-ls-startup-deferred]')) {
			const match = byId.get(tr.dataset.match_id);
			if(!match || calc_section(match) !== 'unassigned') {tr.remove();continue;}
			render_match_row(tr, match, null, 'unasigned', true, curt.tabletoperator_enabled);
			if (preparation_call_debug_icons_enabled()) render_preparation_debug_cell(tr, match);
		}
		refresh_unassigned_preparation_context();
		if (typeof cleitstand !== 'undefined') cleitstand.refreshUnassigned(container);
	};
}

function render_upcoming_matches(container) {
	const UPCOMING_MATCH_COUNT = parseInt(curt.upcoming_matches_max_count ? curt.upcoming_matches_max_count : 15);
	uiu.empty(container);

	uiu.el(container, 'h2', {
		style: 'text-align: center;',
	}, ci18n('Next Matches'));

	const upcoming_table = uiu.el(container, 'table', 'upcoming_table');
	const upcoming_tbody = uiu.el(upcoming_table, 'tbody', 'upcoming_tbody');

	const locationById = Object.fromEntries(
		curt.locations.map(l => [l._id, l])
	);

	const params = new URLSearchParams(window.location.search);
	const param_location = params.get("location");

	const unassigned_matches = curt.matches.filter(m => {
		if (calc_section(m) !== 'unassigned') return false;
		if (!param_location) return true;

		const loc = locationById[m.setup.location_id];

		// KEINE Location → trotzdem anzeigen
		if (!loc) return true;

		// Location vorhanden → muss matchen
		return loc.name === param_location;
	});

	var resizable_rows = [];
	for (const match of unassigned_matches.slice(0, UPCOMING_MATCH_COUNT)) {
		const tr = uiu.el(upcoming_tbody, 'tr', {
			style: 'padding-top: 1em;',
		});
		resizable_rows.push(render_match_row(tr, match, null, 'upcoming'));
	}
	resize_table(resizable_rows, 0.98);
	const qr = uiu.el(container, 'img', {
		type: 'img',
		id: 'main_q_code_upcoming',
		src: curt.mainQrCode,
		style: 'position: absolute; right: 20px; bottom: 20px;'
	});
}


const scheduledTimeFormatters = new Map(), scheduledTimestamps = new Map();
function zoned_time_to_utc_timestamp(dateStr, timeStr, timeZone) {
    if (!dateStr) {
		return 0;
	}

	if (!timeStr) {
		return 0;
	}

	const cacheKey = JSON.stringify([dateStr, timeStr, timeZone]);
	if (scheduledTimestamps.has(cacheKey)) return scheduledTimestamps.get(cacheKey);
	const [year, month, day] = dateStr.split('-').map(Number);
    const [hour, minute] = timeStr.split(':').map(Number);

    // "Guess": als ob die eingegebene Zeit UTC wäre
    const utcGuessMs = Date.UTC(year, month - 1, day, hour, minute, 0);

    let formatter = scheduledTimeFormatters.get(timeZone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      if (scheduledTimeFormatters.size >= 16) scheduledTimeFormatters.delete(scheduledTimeFormatters.keys().next().value);
      scheduledTimeFormatters.set(timeZone, formatter);
    }

    // Wie sieht dieser utcGuess in der Ziel-Zeitzone aus?
    const parts = Object.fromEntries(
        formatter.formatToParts(new Date(utcGuessMs)).map(p => [p.type, p.value])
    );

    // Diese "Zonen-Zeit" interpretieren wir als UTC, um den Offset zu bekommen
    const asIfUtcMs = Date.UTC(
        Number(parts.year),
        Number(parts.month) - 1,
        Number(parts.day),
        Number(parts.hour),
        Number(parts.minute),
        Number(parts.second)
    );

    // Offset = (Zonen-Darstellung als UTC) - (echte UTC)
    const offsetMs = asIfUtcMs - utcGuessMs;

    // Gesucht: Zeitpunkt, der in der Zone die gewünschte lokale Zeit ergibt
    const timestamp = utcGuessMs - offsetMs;
    if (scheduledTimestamps.size >= 2048) scheduledTimestamps.delete(scheduledTimestamps.keys().next().value);
    scheduledTimestamps.set(cacheKey, timestamp);
    return timestamp;
}


function render_finished(container) {
	uiu.empty(container);
	uiu.el(container, 'h3', 'section', ci18n('Finished Matches'));

	const matches = curt.matches.filter(m => calc_section(m) === 'finished').sort(cmp_finished_match_order);
	render_match_table(container, matches, 'default', false, curt.tabletoperator_enabled, matches.length > 50 && typeof cleitstand !== 'undefined');
	if (typeof cleitstand !== 'undefined') cleitstand.refreshFinished?.();
}

function render_courts(container, style) {
	invalidate_tabletoperator_status_index();
	invalidate_player_status_match_index();
	style = style || 'plain';
	uiu.empty(container);
	if(style === 'public') {
		uiu.el(container, 'h2', {}, 'Aktuelle Spiele');
	}
	const table = uiu.el(container, 'table', 'match_table');
	const tbody = uiu.el(table, 'tbody');
	var resizable_rows = [];

	const locationById = Object.fromEntries(
		curt.locations.map(l => [l._id, l])
	);

	const params = new URLSearchParams(window.location.search);
	const param_location = params.get("location");


	const courts = curt.courts.filter(c => {
		if (!param_location) return true;

		const loc = locationById[c.location_id];

		// KEINE Location → trotzdem anzeigen
		if (!loc) return true;

		// Location vorhanden → muss matchen
		return loc.name === param_location;
	}).sort((a, b) => cbts_utils.natcmp(String(a.num), String(b.num)));

	for (const c of courts) {
		const expected_section = 'court_' + c._id;
		const court_matches = curt.matches.filter(m => calc_section(m) === expected_section);

		const tr = uiu.el(tbody, 'tr', {class:"court_row", "data-court_id":c._id, "data-location_id":c.location_id} );
		if (get_preparation_demand_court_ids().has(String(c._id))) {
			tr.classList.add('preparation_demand_court');
			tr.setAttribute('data-preparation-demand-court', 'true');
		}
		const rowspan = Math.max(1, court_matches.length);
		//uiu.el(tr, 'th', {
		//	'class': 'court_num',
		//	rowspan,
		//	title: c._id,
		//}, c.num);

		//const court_number_td = uiu.el(tr, "td", 'court_number');
		//uiu.el(court_number_td, "div", "court_num", c.num);


		if (court_matches.length === 0) {
			render_empty_court_row(tr, c, style, true);
		} else {
			let i = 0;
			for (const cm of court_matches) {
				const my_tr = (i > 0) ? uiu.el(tbody, 'tr') : tr;
				resizable_rows.push(render_match_row(my_tr, cm, c, style));
				i++;
			}
		}

		if(!(window.localStorage.getItem('show_location_courts_' + c.location_id) !== 'false')) {
			tr.classList.add('do_not_show');
		}
	}

	if(style === 'public') {
		resize_table(resizable_rows, 0.98);
	}
	update_preparation_demand_court_markers();
}

function update_tables(location_id, enabled) {
	// Alle Elemente mit dem passenden data-location_id Attribut finden
	const elements = document.querySelectorAll(`[data-location_id="${location_id}"]`);

	elements.forEach(el => {
		if (enabled === true) {
			el.classList.remove('do_not_show');
		} else {
			el.classList.add('do_not_show');
		}
	});
}

function render_empty_court_row(tr, court, style, is_droppable) {
	tr.removeAttribute('data-match_id');
	tr.removeAttribute('draggable');
	tr.classList.remove('preparation_call_deferred');
	tr.setAttribute("data-style", style);

	if (!court) {
		console.warn('court is not set!');

	}

	const is_active = court.is_active;

	if(style != 'public') {
		const lead_target_td = uiu.el(tr, 'td', {class: (is_active ? "droppable " : "inactive " ) + "actions", colspan: 1, "data-court_id":court._id, "data-state" : (is_active ? "droppable" : "inactive" )}, '');

		if(is_active){
			lead_target_td.addEventListener("drop", drop);
    		lead_target_td.addEventListener("dragover", allowDrop);
		}

		const court_number_td = uiu.el(tr, "td", {'class':'court_number', "data-court_id":court._id, "data-state" : (is_active ? "droppable" : "inactive")});
		if(is_active) {
			create_court_button(court_number_td, 'court_num', 'inactivate_court', on_inactivate_court_button_click, court._id, court.num);
		} else {
			create_court_button(court_number_td, 'court_inactive', 'activate_court', on_activate_court_button_click, court._id, '');
		}

		const target_td = uiu.el(tr, 'td', {class: 'empty_element', colspan: 11, "data-court_id":court._id}, '');
		if(is_active) {
			court_number_td.classList.add('droppable');
			target_td.classList.add('droppable');
			target_td.setAttribute('data-state', 'droppable')

			court_number_td.addEventListener("drop", drop);
			court_number_td.addEventListener("dragover", allowDrop);
			target_td.addEventListener("drop", drop);
    		target_td.addEventListener("dragover", allowDrop);
		} else {
			court_number_td.classList.add('inactive');
			target_td.classList.add('inactive');

			target_td.setAttribute('data-state', 'inactive')
		}
	} else {
		const court_number_td = uiu.el(tr, "td", {'class':'court_number', "data-court_id":court._id});
		if(is_active){
			uiu.el(court_number_td, "div", 'court_num', court.num);
		} else {
			uiu.el(court_number_td, "div", 'court_inactive', "");
		}

		const target_td = uiu.el(tr, 'td', {class: 'empty_element', colspan: 11, "data-court_id":court._id}, '');
	}
	if (typeof cleitstand !== 'undefined') cleitstand.emptyRow(tr, court, style);
}

function update_court(court) {
	// A filtered or different admin view may have no row for this field.
	for_each_court_row(court._id, tr => {
		const match_id = tr.getAttribute('data-match_id');
		const style = tr.getAttribute('data-style');
		const match = utils.find(curt.matches, match => match._id === match_id);
		if (match && calc_section(match) === 'court_'+court._id && patch_board_match_row(tr, match, 'court_'+court._id)) {
			const graphic = tr.querySelector('.court_number .court_num,.court_number .court_inactive');
			if (graphic) {
				row_class(graphic,'court_num',!!court.is_active);row_class(graphic,'court_inactive',!court.is_active);
				row_text(graphic, court.is_active ? court.num : '');const title = ci18n(court.is_active ? 'inactivate_court' : 'activate_court');if (graphic.title !== title) graphic.title = title;
				graphic.removeEventListener('click', on_inactivate_court_button_click);graphic.removeEventListener('click', on_activate_court_button_click);
				graphic.addEventListener('click', court.is_active ? on_inactivate_court_button_click : on_activate_court_button_click);
			}
			return;
		}
		tr.innerHTML = '';
		if (!match || calc_section(match) !== 'court_' + court._id) {
			render_empty_court_row(tr, court, style, true);
		} else render_match_row(tr, match, court, style);
	}, 'tr');
	update_preparation_demand_court_markers();
}


function on_inactivate_court_button_click(e) {
	const btn = e.target;
	const court_id = btn.getAttribute('data-court_id');
	send({
		type: 'court_edit',
		tournament_key: curt.key,
		is_active: false,
		court_id: court_id,
	}, err => {
		if (err) {
			return cerror.net(err);
		}
	});
}

function on_activate_court_button_click(e) {
	const btn = e.target;
	const court_id = btn.getAttribute('data-court_id');
	send({
		type: 'court_edit',
		tournament_key: curt.key,
		is_active: true,
		court_id: court_id,
	}, err => {
		if (err) {
			return cerror.net(err);
		}
	});
}


function create_court_button(targetEl, cssClass, title, listener, court_id, text) {
	const btn = uiu.el(targetEl, 'div', {
		'class': cssClass,
		'title': ci18n(title),
		'data-court_id': court_id,
		'data-state': cssClass,
	}, text);
	btn.addEventListener('click', listener);
}


function allowDrop(ev) {
  	ev.preventDefault();
	ev.stopPropagation();
}

function validate_match_complete(match_id) {
	const m = utils.find(curt.matches, m => m._id === match_id);
	if (!m) {
		cerror.silent('Cannot find match to call on court. ID: ' + JSON.stringify(match_id));
		return false;
	}

	if (m.setup.teams[0].players.length == 0 || m.setup.teams[1].players.length == 0) {
		cerror.silent("Match cannot be called one or more Teams are not set.")
		return false;
	}
	return true;
}

function drag(ev) {
	const drag_source = ev.currentTarget || ev.target;
	let match_id = drag_source && drag_source.getAttribute ? drag_source.getAttribute("data-match_id") : null;
	const match = utils.find(curt.matches, item => item._id === match_id);
	if (match && btp_entry_status.blocked_players(match).length) { ev.preventDefault(); return; }
	if (validate_match_complete(match_id)) {
		ev.dataTransfer.setData('text', match_id);
		if (typeof cleitstand !== 'undefined') cleitstand.matchDrag(match_id);

		for (const dropp_row of document.getElementsByClassName ("droppable")) {
			dropp_row.classList.add("droppable_active");
		}
	}
}

function dragend(ev) {
	if (typeof cleitstand !== 'undefined') cleitstand.clearMatchDrag();
	for (const dropp_row of document.getElementsByClassName ("droppable")) {
		dropp_row.classList.remove("droppable_active");
	}
}

function drop(ev) {
	ev.preventDefault();
	ev.stopPropagation();
	let match_id = ev.dataTransfer.getData('text');
	const drop_target = ev.currentTarget || ev.target;
	const court_target = drop_target && drop_target.closest ? drop_target.closest('[data-court_id]') : drop_target;
	const court_id = court_target && court_target.getAttribute ? court_target.getAttribute('data-court_id') : null;
	if (validate_match_complete(match_id)) {
		send({
			type: 'match_call_on_court',
			court_id: court_id,
			match_id: match_id,
			tournament_key: curt.key,
		}, function (err) {
			if (err) {
				return cerror.net(err);
			}
		});

		for (const dropp_row of document.getElementsByClassName("droppable")) {
			dropp_row.classList.remove('droppable_active', 'droppable_hover');
		}
	}
}

function _make_player(d, team_idx, player_idx) {
	const firstname = d['team' + team_idx + 'player' + player_idx + 'firstname'];
	const lastname = d['team' + team_idx + 'player' + player_idx + 'lastname'];
	const nationality = d['team' + team_idx + 'player' + player_idx + 'nationality'];

	if (!lastname) return null;

	return {
		firstname,
		lastname,
		nationality,
		name: firstname + ' ' + lastname,
	};
}

function _make_team(d, team_idx) {
	const players = [];
	const p1 = _make_player(d, team_idx, 0);
	if (p1) {
		players.push(p1);
	}
	const p2 = _make_player(d, team_idx, 1);
	if (p2) {
		players.push(p2);
	}
	return {players};
}

function _extract_players(setup) {
	const res = {
		team0player0: {name: '', nationality: '', firstname: '', lastname: ''},
		team0player1: {name: '', nationality: '', firstname: '', lastname: ''},
		team1player0: {name: '', nationality: '', firstname: '', lastname: ''},
		team1player1: {name: '', nationality: '', firstname: '', lastname: ''},
	};
	const teams = setup.teams || [];
	teams.forEach(function(team, team_idx) {
		if (!team) return;
		if (!team.players) return;

		team.players.forEach(function(player, player_idx) {
			if (!player) return;
			utils.annotate_lastname(player);

			res['team' + team_idx + 'player' + player_idx] = player;
		});
	});
	return res;
}

function render_edit(form, match) {
	const setup = match.setup || {};
	const player_names = _extract_players(setup);

	const edit_match_container = uiu.el(form, 'div', 'edit_match_container');
	const details_card = uiu.el(edit_match_container, 'section', 'match_edit_card match_edit_overview_card');
	uiu.el(details_card, 'h4', 'match_edit_card_title', ci18n('match:edit:section:match'));
	const details_grid = uiu.el(details_card, 'div', 'match_edit_details_grid');

	const render_detail = (label, input_options) => {
		const item = uiu.el(details_grid, 'label', 'match_edit_field');
		uiu.el(item, 'span', 'match_edit_field_label', label);
		uiu.el(item, 'input', Object.assign({
			type: 'text',
			disabled: 'disabled',
		}, input_options));
	};

	render_detail(ci18n('Number:'), {
		name: 'match_num',
		pattern: '^[0-9]+$',
		required: 'required',
		value: setup.match_num || '',
		tabindex: 1,
	});
	render_detail('Event:', {
		name: 'event_name',
		placeholder: ci18n('e.g. MX O55'),
		value: setup.event_name || '',
	});
	render_detail('Match:', {
		name: 'match_name',
		placeholder: ci18n('e.g. semi-finals'),
		value: setup.match_name || '',
	});
	render_detail(ci18n('match:edit:scheduled_date'), {
		name: 'scheduled_date',
		pattern: '^[0-9]{4,}-(?:0[0-9]|10|11|12)-(?:[012][0-9]|30|31)$',
		title: 'Date in ISO8601 format, e.g. 2020-05-30',
		value: setup.scheduled_date || '',
	});
	render_detail(ci18n('Time:'), {
		name: 'scheduled_time_str',
		pattern: '^[0-9]{2}:[0-9]{2}$',
		title: 'Time in 24 hour format, e.g. 09:23',
		value: setup.scheduled_time_str || '',
	});

	const teams_grid = uiu.el(edit_match_container, 'div', 'match_edit_teams_grid');
	const render_player_line = (card, player, team_index, player_index, required, tabindex) => {
		const line = uiu.el(card, 'div', 'match_edit_player_line');
		uiu.el(line, 'input', {
			maxlength: 3,
			size: 3,
			name: `team${team_index}player${player_index}nationality`,
			value: player.nationality || '',
			disabled: 'disabled',
		});
		uiu.el(line, 'input', {
			type: 'text',
			name: `team${team_index}player${player_index}firstname`,
			required: required ? 'required' : undefined,
			value: player.firstname,
			tabindex,
			disabled: 'disabled',
		});
		uiu.el(line, 'input', {
			type: 'text',
			name: `team${team_index}player${player_index}lastname`,
			required: required ? 'required' : undefined,
			placeholder: required ? undefined : ci18n('(Singles)'),
			value: player.lastname,
			tabindex,
			disabled: 'disabled',
		});
	};
	const render_team_card = (team_index, title, p0, p1, first_tabindex) => {
		const card = uiu.el(teams_grid, 'section', 'match_edit_card match_edit_team_card');
		uiu.el(card, 'h4', {}, title);
		render_player_line(card, p0, team_index, 0, true, first_tabindex);
		render_player_line(card, p1, team_index, 1, false, first_tabindex + 1);
		if (curt.is_team) {
			const team_line = uiu.el(card, 'label', 'match_edit_team_name');
			uiu.el(team_line, 'span', 'match_edit_field_label', 'Team');
			uiu.el(team_line, 'input', {
				type: 'text',
				name: `team${team_index}name`,
				required: 'required',
				value: (setup.teams && setup.teams[team_index] && setup.teams[team_index].name) ? setup.teams[team_index].name : '',
				tabindex: first_tabindex + 2,
			});
		}
	};
	render_team_card(0, ci18n('match:edit:team1'), player_names.team0player0, player_names.team0player1, 20);
	render_team_card(1, ci18n('match:edit:team2'), player_names.team1player0, player_names.team1player1, 30);

	const assigned = uiu.el(edit_match_container, 'section', 'match_edit_card match_edit_form_grid');
	uiu.el(assigned, 'h4', 'match_edit_card_title', ci18n('match:edit:section:status'));
	const locations = Array.isArray(curt && curt.locations) ? curt.locations : [];
	const finished = btsMatchEditRules.finished(match);
	const current_match_status = finished ? 'finished' : setup.preparation_call_deferred
		? 'deferred'
		: (setup.now_on_court ? 'on_court' : (setup.state === 'preparation' ? 'preparation' : 'scheduled'));
	const current_score_status = _score_status_select_value(match);
	const current_status_value = current_match_status === 'finished' ? 'finished' : ((match.score_status || 'normal') === 'no_match' || (match.score_status || 'normal') === 'walkover')
		? current_score_status
		: current_match_status;
	const status_field = uiu.el(assigned, 'label', 'match_edit_field');
	uiu.el(status_field, 'span', 'match_edit_field_label', ci18n('match:edit:status'));
	const status_select = uiu.el(status_field, 'select', {
		name: 'match_status',
		size: 1,
	});
	const status_options = [
		['scheduled', ci18n('match:edit:status:scheduled')],
		['preparation', ci18n('match:edit:status:preparation')],
	];
	status_options.push(
		['on_court', ci18n('match:edit:status:on_court')],
		['deferred', ci18n('match:edit:status:deferred')],
		[
			'no_match_team1',
			ci18n('match:edit:result_status:no_match_team1', {
				name: _team_status_label(setup, 0, ci18n('match:edit:team1')),
			}),
		],
		[
			'no_match_team2',
			ci18n('match:edit:result_status:no_match_team2', {
				name: _team_status_label(setup, 1, ci18n('match:edit:team2')),
			}),
		],
	);
	if (current_match_status === 'finished') status_options.push(['finished', ci18n('match:edit:status:finished')]);
	status_options.forEach(([value, label]) => {
		const attrs = { value, 'data-icon': ({scheduled: 'info', preparation: 'mic', on_court: 'play', deferred: 'pause', finished: 'check'})[value] || 'close' };
		if (value === 'finished') attrs.disabled = 'disabled';
		if (value === current_status_value) {
			attrs.selected = 'selected';
		}
		uiu.el(status_select, 'option', attrs, label);
	});
	const manual_btp_status_hint = uiu.el(assigned, 'div', 'match_edit_manual_btp_hint');
	const update_manual_btp_status_hint = () => {
		const hint = _manual_btp_stage_status_hint(match, status_select.value);
		manual_btp_status_hint.textContent = '';
		if (hint) {
			uiu.el(manual_btp_status_hint, 'div', 'manual_btp_stage_status_warning_title', ci18n('tournament:manual_btp_stage_status:title'));
			uiu.el(manual_btp_status_hint, 'div', 'manual_btp_stage_status_warning_entry', hint);
		}
		manual_btp_status_hint.style.display = hint ? 'block' : 'none';
	};
	status_select.addEventListener('change', update_manual_btp_status_hint);
	update_manual_btp_status_hint();
	const court_field = uiu.el(assigned, 'label', 'match_edit_field');
	uiu.el(court_field, 'span', 'match_edit_field_label', ci18n('match:edit:place'));
	const court_select = uiu.el(court_field, 'select', {
		'class': 'court_selector',
		name: 'court_id',
		size: 1,
	});
	uiu.el(court_select, 'option', {
		value: '',
		'data-icon': 'close',
	}, ci18n('Not assigned'));
	const add_court = (court, location) => uiu.el(court_select, 'option', {
		value: court._id,
		'data-kind': 'court',
		'data-court-number': court.num,
		'data-level': location ? '1' : '0',
		'data-context': location ? String(location.short_name || '').trim() || location.name || location._id : '',
		title: [ci18n('match:edit:court', {number: court.num}), location?.name].filter(Boolean).join(' – '),
		...(String(court._id) === String(setup.court_id) ? {selected: 'selected'} : {}),
	}, ci18n('match:edit:court', {number: court.num}));
	const courts = curt?.courts || [];
	if (locations.length > 1) {
		for (const location of locations) {
			const name = location.name || location._id;
			uiu.el(court_select, 'option', {
				value: 'location:' + location._id,
				'data-kind': 'location',
				'data-icon': 'home',
				...(!setup.court_id && String(location._id) === String(setup.location_id) ? {selected: 'selected'} : {}),
			}, name);
			courts.filter(court => String(court.location_id) === String(location._id)).forEach(court => add_court(court, location));
		}
		courts.filter(court => !locations.some(location => String(location._id) === String(court.location_id))).forEach(court => add_court(court));
	} else courts.forEach(court => add_court(court));
	let court_picker;
	const validate_place = () => {
		const place = _parse_match_place_form_value({match_status: status_select.value, court_id: court_select.value});
		const has_location = locations.some(location => String(location._id) === String(place.location_id));
		const has_court = courts.some(court => String(court._id) === String(place.court_id));
		const error = status_select.value === 'preparation' && !has_location ? 'preparation_requires_location'
			: status_select.value === 'on_court' && !has_court ? 'on_court_requires_court' : null;
		court_select.setCustomValidity(error ? ci18n('match:edit:error:' + error) : '');
		court_select.setAttribute('aria-required', String(['preparation', 'on_court'].includes(status_select.value)));
		court_picker?.refresh();
	};
	status_select.addEventListener('change', validate_place);
	court_select.addEventListener('change', validate_place);
	validate_place();
	let status_picker;
	if (typeof cleitstand !== 'undefined') {
		status_picker = cleitstand.choicePicker?.(status_select);
		court_picker = cleitstand.choicePicker?.(court_select);
	}
	assigned.append(manual_btp_status_hint);
	// TO stuff
	const tos_container = uiu.el(edit_match_container, 'section', 'match_edit_card match_edit_form_grid');
	uiu.el(tos_container, 'h4', 'match_edit_card_title', ci18n('match:edit:section:officials'));

	// Umpire
	const umpire_field = uiu.el(tos_container, 'label', 'match_edit_field');
	uiu.el(umpire_field, 'span', 'match_edit_field_label', ci18n('Umpire:'));
	const umpire_select = uiu.el(umpire_field, 'select', {
		name: 'umpire_name',
		size: 1,
	});

	// Service judge
	const service_judge_field = uiu.el(tos_container, 'label', 'match_edit_field');
	uiu.el(service_judge_field, 'span', 'match_edit_field_label', ci18n('Service judge:'));
	const service_judge_select = uiu.el(service_judge_field, 'select', {
		name: 'service_judge_name',
		size: 1,
	});
	const show_all_officials_label = uiu.el(tos_container, 'label', {
		class: 'match_edit_checkbox_field',
	});
	const show_all_officials_checkbox = uiu.el(show_all_officials_label, 'input', {
		type: 'checkbox',
		name: 'show_all_officials',
	});
	show_all_officials_label.appendChild(document.createTextNode(' ' + ci18n('match:edit:show_all_officials')));
	const umpire_picker = typeof cleitstand !== 'undefined' ? cleitstand.officialPicker?.(umpire_select, false, () => rerender_official_selects()) : null;
	const service_judge_picker = typeof cleitstand !== 'undefined' ? cleitstand.officialPicker?.(service_judge_select, true, () => rerender_official_selects()) : null;
	if (umpire_picker) {show_all_officials_checkbox.checked = true;show_all_officials_label.hidden = true;}
	let current_umpire_value = (setup.umpire && setup.umpire.name) ? setup.umpire.name : '';
	let current_service_judge_value = (setup.service_judge && setup.service_judge.name) ? setup.service_judge.name : '';
	const rerender_official_selects = () => {
		const umpire_value = current_umpire_value;
		if (!umpire_value) {
			current_service_judge_value = '';
		}
		const service_judge_value = current_service_judge_value;
		render_umpire_options(
			umpire_select,
			umpire_value,
			false,
			!!show_all_officials_checkbox.checked,
			service_judge_value,
			service_judge_value
		);
		render_umpire_options(
			service_judge_select,
			service_judge_value,
			true,
			!!show_all_officials_checkbox.checked,
			umpire_value,
			umpire_value
		);
		service_judge_select.disabled = !umpire_value;
		umpire_picker?.refresh();service_judge_picker?.refresh();
	};
	show_all_officials_checkbox.addEventListener('change', rerender_official_selects);
	umpire_select.addEventListener('change', () => {
		const previous_umpire_value = current_umpire_value;
		const previous_service_judge_value = current_service_judge_value;
		current_umpire_value = umpire_select.value;
		if (current_umpire_value && current_umpire_value === previous_service_judge_value) {
			current_service_judge_value = previous_umpire_value;
		} else if (current_umpire_value && current_umpire_value === current_service_judge_value) {
			current_service_judge_value = '';
		}
		rerender_official_selects();
	});
	service_judge_select.addEventListener('change', () => {
		const previous_umpire_value = current_umpire_value;
		const previous_service_judge_value = current_service_judge_value;
		current_service_judge_value = service_judge_select.value;
		if (current_service_judge_value && current_service_judge_value === previous_umpire_value) {
			current_umpire_value = previous_service_judge_value;
		} else if (current_service_judge_value && current_service_judge_value === current_umpire_value) {
			current_umpire_value = '';
		}
		rerender_official_selects();
	});
	rerender_official_selects();

	if (curt && curt.tabletoperator_enabled) {
		const tabletoperator_container = uiu.el(edit_match_container, 'section', 'match_edit_card match_edit_form_grid match_edit_tabletoperator_card');
		uiu.el(tabletoperator_container, 'h4', 'match_edit_card_title', ci18n('match:edit:section:tabletoperator'));
		const tabletoperator_field = uiu.el(tabletoperator_container, 'label', 'match_edit_field');
		uiu.el(tabletoperator_field, 'span', 'match_edit_field_label', ci18n('match:edit:tabletoperator_assignment'));
		const current_tabletoperators = Array.isArray(setup.tabletoperators)
			? setup.tabletoperators
			: [];
		const unassigned_tabletoperators = (curt.tabletoperators || [])
			.filter((entry) => entry && entry.court == null)
			.sort((a, b) => (a.start_ts || 0) - (b.start_ts || 0));
		_render_tabletoperator_assignment_picker(tabletoperator_field, {
			current_tabletoperators,
			unassigned_tabletoperators,
			court_id: setup.court_id,
		});
		uiu.el(tabletoperator_container, 'span', {
			class: 'match_edit_hint match_edit_wide_field',
		}, ci18n('tabletoperator:assignment_hint'));
	}

	const appearance_container = uiu.el(edit_match_container, 'section', 'match_edit_card');
	uiu.el(appearance_container, 'h4', 'match_edit_card_title', ci18n('match:edit:section:appearance'));
	render_override_colors(appearance_container, setup);
	form.lockFinishedMatch = current => {
		if (form.dataset.finishedLocked) return;
		form.dataset.finishedLocked = 'true';
		const current_setup = current.setup || {};
		if (![...status_select.options].some(option => option.value === 'finished')) uiu.el(status_select, 'option', {value: 'finished', disabled: 'disabled', 'data-icon': 'check'}, ci18n('match:edit:status:finished'));
		status_select.value = 'finished';
		court_select.value = current_setup.court_id || (locations.length > 1 && current_setup.location_id ? 'location:' + current_setup.location_id : '');
		court_select.setCustomValidity('');
		court_select.setAttribute('aria-required', 'false');
		for (const [select, official] of [[umpire_select, current_setup.umpire], [service_judge_select, current_setup.service_judge]]) {
			const name = official?.name || '';
			if (![...select.options].some(option => option.value === name)) uiu.el(select, 'option', {value: name}, name);
			select.value = name;
		}
		for (const name of btsMatchEditRules.controls) {const input = form.elements[name];if (input) input.disabled = true;}
		const tablet = form.querySelector('.tabletoperator_assignment_input');
		if (tablet) {tablet.value = _tabletoperator_participants_label(current_setup.tabletoperators || []);tablet.disabled = true;}
		for (const picker of [status_picker, court_picker, umpire_picker, service_judge_picker]) picker?.refresh();
		if (typeof cleitstand !== 'undefined') cleitstand.closeDialogPickers?.();
		hide_tabletoperator_pickers(form);
	};
	if (finished) form.lockFinishedMatch(match);
}

function _tabletoperator_status_court_number(court_id) {
	if (!court_id || typeof court_id !== 'string') {
		return '';
	}
	const parts = court_id.split('_');
	return parts[parts.length - 1] || '';
}

function _normalize_tabletoperator_suggestion_text(value) {
	return String(value || '')
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.toLocaleLowerCase();
}

function _render_tabletoperator_replacement_picker(tabletoperator_container) {
	const replacement_row = uiu.el(tabletoperator_container, 'label', 'match_edit_field match_edit_wide_field');
	uiu.el(replacement_row, 'span', 'match_edit_field_label', ci18n('tabletoperator:replacement_label'));
	render_tabletoperator_player_picker(replacement_row, {
		input_name: 'tabletoperator_replacement_name',
		btp_id_name: 'tabletoperator_replacement_btp_id',
		placeholder: ci18n('tabletoperator:replacement_placeholder'),
		input_class: 'match_edit_search_input',
	});
	uiu.el(replacement_row, 'span', {
		class: 'match_edit_hint',
	}, ci18n('tabletoperator:replacement_hint'));
}

function _tabletoperator_participant_name(participant, fallback) {
	return (participant && (participant.name || short_name(participant.firstname, participant.lastname, participant.name))) || fallback || '';
}

function _tabletoperator_participants_label(participants) {
	return (participants || [])
		.map((participant) => _tabletoperator_participant_name(participant))
		.filter(Boolean)
		.join(' / ');
}

function _tabletoperator_participant_key(participant) {
	if (!participant) {
		return '';
	}
	const btp_id = Number(participant.btp_id);
	if (participant.btp_id != null && participant.btp_id !== '' && Number.isFinite(btp_id) && btp_id >= 0) {
		return 'btp:' + btp_id;
	}
	return 'name:' + _normalize_tabletoperator_suggestion_text(_tabletoperator_participant_name(participant));
}

function _tabletoperator_icon(parent, kind, text) {
	const icon = uiu.el(parent, 'span', 'tabletoperator_assignment_icon');
	if (typeof cleitstand !== 'undefined' && cleitstand.tabletAssignmentIcon?.(icon, kind, text)) return icon;
	if (kind === 'current') {
		uiu.el(icon, 'span', 'tablet_inline', text || '');
	} else if (kind === 'waitlist') {
		uiu.el(icon, 'span', 'tabletoperator_waitlist_badge', text || '');
	} else if (kind === 'clear') {
		uiu.el(icon, 'span', 'tabletoperator_clear_icon');
	} else if (kind === 'playing') {
		uiu.el(icon, 'span', 'court', text || '');
	} else if (kind === 'preparation') {
		uiu.el(icon, 'span', 'tabletoperator_preparation_icon');
	}
	return icon;
}

function _tabletoperator_suggestion_icons(parent, participant) {
	if (participant.now_playing_on_court) _tabletoperator_icon(parent, 'playing', _tabletoperator_status_court_number(participant.now_playing_on_court));
	if (participant.now_tablet_on_court) _tabletoperator_icon(parent, 'current', _tabletoperator_status_court_number(participant.now_tablet_on_court));
	if (participant.now_preparing) _tabletoperator_icon(parent, 'preparation');
}

function _tabletoperator_upcoming_match_info(match) {
	const setup = match && match.setup ? match.setup : {};
	if (!setup || setup.now_on_court || _match_has_finished_result(match)) {
		return null;
	}
	if (['done', 'finished', 'completed'].includes(setup.state)) {
		return null;
	}
	const ts = zoned_time_to_utc_timestamp(setup.scheduled_date, setup.scheduled_time_str, 'Europe/Berlin');
	return {
		ts: Number.isFinite(ts) && ts > 0 ? ts : null,
		label: [
			setup.scheduled_time_str || '',
			setup.match_num != null ? ('#' + setup.match_num) : '',
		].filter(Boolean).join(' '),
	};
}

function _tabletoperator_better_next_match(current_info, next_info) {
	if (!next_info) {
		return current_info || null;
	}
	if (!current_info) {
		return next_info;
	}
	if (next_info.ts == null) return current_info;
	if (current_info.ts == null) return next_info;
	if (next_info.ts !== current_info.ts) {
		return next_info.ts < current_info.ts ? next_info : current_info;
	}
	return String(next_info.label).localeCompare(String(current_info.label)) < 0 ? next_info : current_info;
}

function _tabletoperator_search_option_label(participant) {
	const next_match_label = participant && participant.next_match && participant.next_match.label;
	return next_match_label ? participant.name + ' (' + next_match_label + ')' : participant.name;
}

const tabletoperator_pickers = new Set();
let tabletoperator_picker_sequence = 0;

function destroy_tabletoperator_pickers(container) {
	if (!container) return;
	for (const picker of tabletoperator_pickers) if (container.contains(picker.input)) picker.destroy();
}

function hide_tabletoperator_pickers(container) {
	for (const picker of tabletoperator_pickers) if (!container || container.contains(picker.input)) picker.close();
}

function _render_tabletoperator_assignment_picker(container, options) {
	options = options || {};
	const participant_only = !!options.participant_only;
	const current_tabletoperators = options.current_tabletoperators || [];
	const current_assignment = _tabletoperator_participants_label(current_tabletoperators);
	const input_wrap = uiu.el(container, 'span', 'tabletoperator_picker ' + (participant_only ? 'tabletoperator_player_picker' : 'tabletoperator_assignment_picker'));
	const selected_icon = uiu.el(input_wrap, 'span', 'tabletoperator_selected_icon ' + (participant_only ? 'tabletoperator_player_selected_icon' : 'tabletoperator_assignment_selected_icon'));
	const visible_input = uiu.el(input_wrap, 'input', {
		type: 'text',
		class: (options.input_class || 'match_edit_search_input') + ' tabletoperator_search_input' + (participant_only ? '' : ' tabletoperator_assignment_input'),
		...(participant_only ? {name: options.input_name || 'tabletoperator_player_name'} : {}),
		placeholder: options.placeholder || ci18n(participant_only ? 'tabletoperator:replacement_placeholder' : 'match:edit:tabletoperator_assignment_clear_option'),
		autocomplete: 'off',
		value: current_assignment || '',
		...(options.input_style ? {style: options.input_style} : {}),
	});
	const initial_visible_value = visible_input.value;
	const assignment_input = participant_only ? null : uiu.el(input_wrap, 'input', {
		type: 'hidden',
		name: 'tabletoperator_assignment_id',
		value: '',
	});
	const replacement_input = participant_only ? visible_input : uiu.el(input_wrap, 'input', {
		type: 'hidden',
		name: 'tabletoperator_replacement_name',
		value: '',
	});
	const replacement_btp_id_input = uiu.el(input_wrap, 'input', {
		type: 'hidden',
		name: participant_only ? options.btp_id_name || 'tabletoperator_player_btp_id' : 'tabletoperator_replacement_btp_id',
		value: '',
	});
	const suggestion_list = uiu.el(uiu.qs('body'), 'div', {
		class: 'tabletoperator_suggestions ' + (participant_only ? 'tabletoperator_replacement_suggestions' : 'tabletoperator_assignment_suggestions'),
		id: 'tabletoperator-suggestions-' + (++tabletoperator_picker_sequence),
		role: 'listbox',
		style: 'display: none; position: fixed; width: 420px; max-height: 18em; overflow: auto; background: white; border: 1px solid #999; box-shadow: 0 2px 6px rgba(0,0,0,0.25); z-index: 20000; text-align: left;',
	});
	visible_input.setAttribute('role', 'combobox');
	visible_input.setAttribute('aria-autocomplete', 'list');
	visible_input.setAttribute('aria-controls', suggestion_list.id);
	visible_input.setAttribute('aria-expanded', 'false');
	const lifetime = new AbortController();
	const {signal} = lifetime;
	let rows = [], active = -1, blur_timer, select_timer;
	const activate = (index, scroll = false) => {
		if (active !== index) {
			if (rows[active]) {rows[active].node.classList.remove('is-active');rows[active].node.setAttribute('aria-selected', 'false');}
			active = index;
			if (rows[active]) {rows[active].node.classList.add('is-active');rows[active].node.setAttribute('aria-selected', 'true');}
		}
		if (rows[active]) {
			visible_input.setAttribute('aria-activedescendant', rows[active].node.id);
			if (scroll) rows[active].node.scrollIntoView({block: 'nearest'});
		} else visible_input.removeAttribute('aria-activedescendant');
	};
	const current_participant_keys = new Set();
	const unavailable_participant_keys = new Set();
	current_tabletoperators.forEach((participant) => {
		const key = _tabletoperator_participant_key(participant);
		if (key) {
			current_participant_keys.add(key);
			unavailable_participant_keys.add(key);
		}
	});
	(options.unassigned_tabletoperators || []).forEach((entry) => {
		(entry.tabletoperator || []).forEach((participant) => {
			const key = _tabletoperator_participant_key(participant);
			if (key) {
				unavailable_participant_keys.add(key);
			}
		});
	});
	const set_selected_icon = (kind, text) => {
		uiu.empty(selected_icon);
		_tabletoperator_icon(selected_icon, kind, text);
	};
	const select_option = (option) => {
		visible_input.value = option.assignment_id === '__release_tabletoperators__' ? '' : option.selected_label || option.replacement_name || option.label;
		if (assignment_input) assignment_input.value = option.assignment_id || '';
		replacement_input.value = option.replacement_name || '';
		replacement_btp_id_input.value = option.btp_id || '';
		set_selected_icon(option.icon_kind || 'search', option.icon_text);
		hide_suggestions();
		(assignment_input || visible_input).dispatchEvent(new Event('change', {bubbles: true}));
	};
	const action_options = () => {
		if (participant_only) return [];
		const result = [];
		if (current_assignment) {
			result.push({
				type: 'current',
				label: ci18n('match:edit:tabletoperator_assignment_current_option', { name: current_assignment }),
				selected_label: current_assignment,
				icon_kind: 'current',
				icon_text: _tabletoperator_status_court_number((current_tabletoperators[0] && current_tabletoperators[0].now_tablet_on_court) || options.court_id),
				assignment_id: '',
			});
		}
		if (current_tabletoperators.length > 1) {
			current_tabletoperators.forEach((participant, index) => {
				const participant_name = _tabletoperator_participant_name(participant, '#' + (index + 1));
				result.push({
					type: 'clear',
					label: ci18n('tabletoperator:release_participant_from_match', { name: participant_name }),
					icon_kind: 'clear',
					assignment_id: '__release_tabletoperator__:' + index,
				});
			});
		}
	(options.unassigned_tabletoperators || []).forEach((entry, index) => {
		if ((entry.tabletoperator || []).some((participant) => current_participant_keys.has(_tabletoperator_participant_key(participant)))) {
			return;
		}
		const names = _tabletoperator_participants_label(entry.tabletoperator);
		if (!names) {
			return;
		}
			result.push({
				type: 'waitlist',
				label: names,
				icon_kind: 'waitlist',
				icon_text: String(index + 1),
				assignment_id: entry._id,
			});
		});
		result.push({
			type: 'clear',
			label: ci18n('match:edit:tabletoperator_assignment_clear_option'),
			icon_kind: 'clear',
			assignment_id: '__release_tabletoperators__',
		});
		return result;
	};
	const hide_suggestions = () => {
		clearTimeout(blur_timer);
		suggestion_list.style.display = 'none';
		visible_input.setAttribute('aria-expanded', 'false');
		activate(-1);
	};
	const view = {input: visible_input, btp_id_input: replacement_btp_id_input, close: hide_suggestions, destroy: () => {
		lifetime.abort();clearTimeout(blur_timer);clearTimeout(select_timer);suggestion_list.remove();tabletoperator_pickers.delete(view);
	}};
	for (const picker of tabletoperator_pickers) if (!picker.input.isConnected) picker.destroy();
	tabletoperator_pickers.add(view);
	const position_suggestions = () => {
		if (!visible_input.isConnected) {view.destroy();return;}
		if (suggestion_list.style.display === 'none') return;
		const input_rect = visible_input.getBoundingClientRect();
		const panel = visible_input.closest('.edit_match_container,.card-content')?.getBoundingClientRect();
		if (!visible_input.getClientRects().length || input_rect.bottom < Math.max(0, panel?.top || 0) || input_rect.top > Math.min(innerHeight, panel?.bottom ?? innerHeight)) {hide_suggestions();return;}
		const below_space = window.innerHeight - input_rect.bottom;
		const above_space = input_rect.top;
		const open_up = below_space < 290 && above_space > below_space;
		const max_height = Math.max(130, Math.min(290, (open_up ? above_space : below_space) - 20));
		if (document.body.classList.contains('leitstand-view')) suggestion_list.style.width = input_rect.width + 'px';
		suggestion_list.style.left = input_rect.left + 'px';
		suggestion_list.style.top = (open_up ? input_rect.top - max_height : input_rect.bottom) + 'px';
		suggestion_list.style.maxHeight = max_height + 'px';
	};
	const render_option_row = (option) => {
		const row = uiu.el(suggestion_list, 'div', 'tabletoperator_option ' + (participant_only ? 'tabletoperator_player_option' : 'tabletoperator_assignment_option'));
		row.id = suggestion_list.id + '-option-' + rows.length;
		row.setAttribute('role', 'option');row.setAttribute('aria-selected', 'false');
		const index = rows.length;rows.push({node: row, option});
		row.addEventListener('mouseenter', () => activate(index));
		row.addEventListener('mousedown', (ev) => {
			ev.preventDefault();
			select_option(option);
		});
		if (option.icon_kind) {
			_tabletoperator_icon(row, option.icon_kind, option.icon_text);
		} else {
			_tabletoperator_suggestion_icons(row, option.participant);
			if (!option.participant.now_playing_on_court && !option.participant.now_tablet_on_court && !option.participant.now_preparing) uiu.el(row, 'span', 'tabletoperator_assignment_icon');
		}
		uiu.el(row, 'span', 'tabletoperator_assignment_label', option.label);
	};
	const render_suggestions = () => {
		if (typeof cleitstand !== 'undefined') cleitstand.closeDialogPickers?.();
		if (!visible_input.isConnected) {view.destroy();return;}
		clearTimeout(blur_timer);
		for (const picker of tabletoperator_pickers) if (picker !== view) picker.close();
		activate(-1);rows = [];
		uiu.empty(suggestion_list);
		const actions = action_options();
		const clear_actions = actions.filter((option) => option.type === 'clear' && option.assignment_id === '__release_tabletoperators__');
		actions
			.filter((option) => !(option.type === 'clear' && option.assignment_id === '__release_tabletoperators__'))
			.forEach(render_option_row);
		const needle = _normalize_tabletoperator_suggestion_text(visible_input.value);
		if (needle.length >= 2) {
			const available = options.available_participants?.() || (() => true);
			_tabletoperator_player_suggestions()
				.filter((participant) => _normalize_tabletoperator_suggestion_text(participant.name).includes(needle))
				.filter((participant) => !unavailable_participant_keys.has(_tabletoperator_participant_key(participant)))
				.filter(available)
				.forEach((participant) => {
					const btp_id = Number(participant.btp_id);
					render_option_row({
						type: 'player',
						label: _tabletoperator_search_option_label(participant),
						selected_label: participant.name,
						icon_kind: '',
						replacement_name: participant.name,
						btp_id: Number.isFinite(btp_id) && btp_id !== -1 ? String(btp_id) : '',
						participant,
					});
				});
		}
		clear_actions.forEach(render_option_row);
		suggestion_list.style.display = suggestion_list.children.length ? '' : 'none';
		visible_input.setAttribute('aria-expanded', String(!!rows.length));
		const first_player = rows.findIndex(row => row.option.type === 'player');
		activate(first_player >= 0 ? first_player : rows.length ? 0 : -1);
		position_suggestions();
	};

	set_selected_icon(current_assignment ? 'current' : participant_only ? 'search' : 'clear', current_assignment ? _tabletoperator_status_court_number((current_tabletoperators[0] && current_tabletoperators[0].now_tablet_on_court) || options.court_id) : '');
	visible_input.addEventListener('input', () => {
		if (assignment_input) assignment_input.value = '';
		replacement_btp_id_input.value = '';
		replacement_input.value = visible_input.value;
		uiu.empty(selected_icon);
		render_suggestions();
	}, {signal});
	visible_input.addEventListener('focus', () => {
		render_suggestions();
		const value = visible_input.value;
		select_timer = window.setTimeout(() => {if (document.activeElement === visible_input && visible_input.value === value) visible_input.select();}, 0);
	}, {signal});
	visible_input.addEventListener('click', () => {if (suggestion_list.style.display === 'none') render_suggestions();}, {signal});
	visible_input.addEventListener('blur', () => {
		if (!assignment_input?.value && !replacement_input.value && !replacement_btp_id_input.value) {
			visible_input.value = initial_visible_value;
			set_selected_icon(current_assignment ? 'current' : participant_only ? 'search' : 'clear', current_assignment ? _tabletoperator_status_court_number((current_tabletoperators[0] && current_tabletoperators[0].now_tablet_on_court) || options.court_id) : '');
		}
		blur_timer = setTimeout(hide_suggestions, 150);
	}, {signal});
	visible_input.addEventListener('keydown', event => {
		const open = suggestion_list.style.display !== 'none';
		if (event.key === 'Escape' && open) {event.preventDefault();event.stopPropagation();hide_suggestions();return;}
		if (event.key === 'Enter' && open && rows[active]) {event.preventDefault();event.stopPropagation();select_option(rows[active].option);return;}
		if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !open && !event.key.startsWith('Arrow')) return;
		event.preventDefault();event.stopPropagation();
		if (!open) render_suggestions();
		if (!rows.length) return;
		activate(event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : !open ? event.key === 'ArrowUp' ? rows.length - 1 : 0 : (active + (event.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length, true);
	}, {signal});
	window.addEventListener('resize', position_suggestions, {signal});
	document.addEventListener('scroll', position_suggestions, {capture: true, signal});
	return view;
}

function render_tabletoperator_player_picker(container, options) {
	return _render_tabletoperator_assignment_picker(container, {...options, participant_only: true});
}

function _tabletoperator_player_suggestions() {
	const by_key = new Map();
	const add_participant = (participant, status) => {
		status = status || {};
		if (!participant) {
			return;
		}
		const name = participant.name || short_name(participant.firstname, participant.lastname, participant.name);
		if (!name) {
			return;
		}
		const key = _tabletoperator_participant_key(participant);
		// Historical participant snapshots retain old role flags. Only the match
		// that currently occupies a court can establish a playing/tablet role.
		const next_playing_court = status.now_playing_on_court || false;
		const next_tablet_court = status.now_tablet_on_court || false;
		const next_match = status.next_match || null;
		const existing = by_key.get(key);
		if (existing) {
			existing.now_playing_on_court = existing.now_playing_on_court || next_playing_court;
			existing.now_tablet_on_court = existing.now_tablet_on_court || next_tablet_court;
			existing.now_preparing = existing.now_preparing || !!status.now_preparing;
			existing.preparation_call_timestamp = Math.max(existing.preparation_call_timestamp, status.preparation_call_timestamp || 0);
			existing.next_match = _tabletoperator_better_next_match(existing.next_match, next_match);
			return;
		}
		by_key.set(key, {
			name,
			firstname: participant.firstname,
			lastname: participant.lastname,
			state: participant.state,
			btp_id: participant.btp_id,
			now_playing_on_court: next_playing_court,
			now_tablet_on_court: next_tablet_court,
			now_preparing: !!status.now_preparing,
			preparation_call_timestamp: status.preparation_call_timestamp || 0,
			next_match,
		});
	};
	(curt.matches || []).forEach((candidate_match) => {
		const setup = candidate_match.setup || {};
		const playing_court = !_match_has_finished_result(candidate_match) && setup.now_on_court && setup.court_id ? setup.court_id : false;
		const preparing = !_match_has_finished_result(candidate_match) && !setup.now_on_court && setup.state === 'preparation' && !setup.preparation_call_deferred;
		const next_match = _tabletoperator_upcoming_match_info(candidate_match);
		((candidate_match.setup && candidate_match.setup.teams) || []).forEach((team) => {
			(team.players || []).forEach((player) => {
				add_participant(player, {
					now_playing_on_court: playing_court,
					now_preparing: preparing,
					preparation_call_timestamp: preparing ? Number(setup.preparation_call_timestamp) || 0 : 0,
					next_match,
				});
			});
		});
		(setup.tabletoperators || []).forEach((participant) => {
			add_participant(participant, {
				now_tablet_on_court: playing_court,
			});
		});
	});
	const compare = new Intl.Collator('de', { numeric: true, sensitivity: 'base' }).compare;
	const courts = new Map((curt.courts || []).map(court => [String(court._id), court]));
	const activity_court = person => person.now_playing_on_court || person.now_tablet_on_court;
	const group = person => activity_court(person) ? 3 : person.now_preparing ? 2 : person.next_match ? 1 : 0;
	return [...by_key.values()].sort((a, b) => {
		const category = group(a), difference = category - group(b);
		if (difference) return difference;
		if (category === 1) {
			const left = a.next_match.ts, right = b.next_match.ts;
			// A missing plan time stays in the scheduled group, behind known times.
			if (left == null && right != null) return 1;
			if (right == null && left != null) return -1;
			if (left !== right) return right - left;
		} else if (category === 2) {
			const called = b.preparation_call_timestamp - a.preparation_call_timestamp;
			if (called) return called;
		} else if (category === 3) {
			const left = String(activity_court(a)), right = String(activity_court(b));
			const field = compare(String(courts.get(left)?.num ?? _tabletoperator_status_court_number(left)), String(courts.get(right)?.num ?? _tabletoperator_status_court_number(right))) || compare(left, right);
			if (field) return field;
		}
		return compare(a.name, b.name) || compare(_tabletoperator_participant_key(a), _tabletoperator_participant_key(b));
	});
}

function render_override_colors(outer_container, setup) {
	let colors = setup.override_colors;
	const container = uiu.el(outer_container, 'div', {
		style: 'margin-top: 1em; margin-bottom: 1em;',
	});

	const checkbox_label = uiu.el(container, 'label');
	const cb_attrs = {
		type: 'checkbox',
		name: 'override_colors_checkbox',
	};
	if (colors) {
		cb_attrs.checked = 'checked';
	}
	const checkbox = uiu.el(checkbox_label, 'input', cb_attrs);
	checkbox.addEventListener('change', update_override_color_checkbox);
	uiu.el(checkbox_label, 'span', {
		'class': 'match_label',
		'style': 'user-select: none;',
	}, ci18n('match:override_colors'));

	if (! colors) {
		const {default_settings} = settings;
		colors = {
			'0': default_settings.d_c0,
			'bg0': default_settings.c_bg0,
			'1': default_settings.d_c1,
			'bg1': default_settings.c_bg1,
		};
	}

	const color_container = uiu.el(container, 'div', {style: 'display: inline-block; padding-left: 1em;'});
	for (let team_id = 0; team_id < 2;team_id++) {
		if (team_id === 1) {
			uiu.el(color_container, 'div', {style: 'display: inline-block; width: 1.5em'});
		}

		for (const key of OVERRIDE_COLORS_KEYS) {
			const options = {
				type: 'color',
				value: colors[key + team_id],
				name: `override_colors_${team_id}_${key}`,
				title: `${key}${team_id}`,
			};
			if (!setup.override_colors) {
				options.disabled = 'disabled';
			}

			uiu.el(color_container, 'input', options);
		}
	}
}

function update_override_color_checkbox(e) {
	const checkbox = e.target;
	for (const el of checkbox.parentNode.parentNode.querySelectorAll('input[type="color"]')) {
		el.disabled = !checkbox.checked;
	}
}

function build_official_select_entries(tournament, is_service_judge, show_all_officials) {
	const primary_role = is_service_judge ? 'service_judge' : 'umpire';
	const secondary_role = is_service_judge ? 'umpire' : 'service_judge';
	const role_label = (role) => role === 'umpire' ? ci18n('Umpire') : ci18n('Service judge');
	const with_role_label = (official, role) => `${official.name} (${role_label(role)})`;
	const entries = [];
	const append_separator = (label) => {
		entries.push({
			type: 'separator',
			label: `--- ${label} ---`
		});
	};
	const is_waiting_list_label = (label) =>
		label === ci18n('Waiting list umpire') || label === ci18n('Waiting list service judge');
	const append_options = (items, role, secondary_mode = false) => {
		for (const official of items) {
			entries.push({
				type: 'option',
				value: official.name,
				label: secondary_mode ? with_role_label(official, role) : official.name,
				role,
			});
		}
	};
	if (show_all_officials) {
		const visible_official_ids = new Set();
		const mark_visible = (official) => {
			if (official && official._id) {
				visible_official_ids.add(official._id);
			}
		};
		const sort_by_name = (items) => [...items].sort((a, b) => cbts_utils.natcmp(a.name || '', b.name || ''));
		const sort_by_wait = (items, field) => [...items].sort((a, b) => {
			const ts_a = a[field] || 0;
			const ts_b = b[field] || 0;
			if (ts_a !== ts_b) return ts_a - ts_b;
			return cbts_utils.natcmp(a.name || '', b.name || '');
		});
		const all_officials = tournament.umpires || [];
		const should_render_in_lower_lists = (official) => !visible_official_ids.has(official._id);
		const primary_wait_field = `${primary_role}_wait`;
		const secondary_wait_field = `${secondary_role}_wait`;
		const primary_pause_field = `${primary_role}_pause`;
		const secondary_pause_field = `${secondary_role}_pause`;
		const primary_manual_pause_field = `${primary_role}_manual_pause`;
		const secondary_manual_pause_field = `${secondary_role}_manual_pause`;
		const preparation_matches = [...(curt.matches || [])]
			.filter((match) => (match.setup || {}).state === 'preparation')
			.sort((a, b) => (a.setup?.preparation_call_timestamp || 0) - (b.setup?.preparation_call_timestamp || 0));
		const assigned_matches = [...(curt.matches || [])]
			.filter((match) => {
				const setup = match.setup || {};
				return setup.state !== 'preparation'
					&& !['oncourt', 'blocked', 'finished'].includes(setup.state)
					&& ((setup.umpire && setup.umpire._id) || (setup.service_judge && setup.service_judge._id));
			})
			.sort((a, b) => cbts_utils.natcmp(String(a.setup?.match_num || ''), String(b.setup?.match_num || '')));
		preparation_matches.forEach((match) => {
			mark_visible(match.setup && match.setup.umpire);
			mark_visible(match.setup && match.setup.service_judge);
		});
		assigned_matches.forEach((match) => {
			mark_visible(match.setup && match.setup.umpire);
			mark_visible(match.setup && match.setup.service_judge);
		});
		for (const official of all_officials) {
			if (official.umpire_on_court != null || official.service_judge_on_court != null) {
				mark_visible(official);
			}
		}
		const primary_wait_items = sort_by_wait(
			all_officials.filter((u) => u[primary_wait_field] != null && should_render_in_lower_lists(u)),
			primary_wait_field
		);
		const secondary_wait_items = sort_by_wait(
			all_officials.filter((u) => u[secondary_wait_field] != null && should_render_in_lower_lists(u)),
			secondary_wait_field
		);
		const primary_pause_items = sort_by_wait(
			all_officials.filter((u) => (u[primary_pause_field] != null || u[primary_manual_pause_field] != null) && should_render_in_lower_lists(u)),
			primary_pause_field
		);
		const secondary_pause_items = sort_by_wait(
			all_officials.filter((u) => (u[secondary_pause_field] != null || u[secondary_manual_pause_field] != null) && should_render_in_lower_lists(u)),
			secondary_pause_field
		);
		const preparation_primary = sort_by_name(preparation_matches.map((match) => match.setup && match.setup[primary_role]).filter(Boolean));
		const preparation_secondary = sort_by_name(preparation_matches.map((match) => match.setup && match.setup[secondary_role]).filter(Boolean));
		const assigned_primary = sort_by_name(assigned_matches.map((match) => match.setup && match.setup[primary_role]).filter(Boolean));
		const assigned_secondary = sort_by_name(assigned_matches.map((match) => match.setup && match.setup[secondary_role]).filter(Boolean));
		const inactive_primary = sort_by_wait(
			all_officials.filter((u) => u.inactive_list != null && should_render_in_lower_lists(u) && !(u.is_service_judge && !u.is_umpire)),
			'inactive_list'
		);
		const inactive_secondary = sort_by_wait(
			all_officials.filter((u) => u.inactive_list != null && should_render_in_lower_lists(u) && u.is_service_judge && !u.is_umpire),
			'inactive_list'
		);
		const fallback_inactive_officials = all_officials
			.filter((u) => !visible_official_ids.has(u._id))
			.filter((u) => u.umpire_wait == null && u.service_judge_wait == null && u.umpire_pause == null && u.service_judge_pause == null && u.umpire_manual_pause == null && u.service_judge_manual_pause == null && u.inactive_list == null)
			.sort((a, b) => cbts_utils.natcmp(a.name || '', b.name || ''));
		fallback_inactive_officials.forEach((official) => {
			if (official.is_umpire && !official.is_service_judge) {
				inactive_primary.push(official);
				return;
			}
			if (official.is_service_judge && !official.is_umpire) {
				inactive_secondary.push(official);
				return;
			}
			inactive_primary.push(official);
		});
		const on_court_primary = sort_by_name(all_officials.filter((u) => u[`${primary_role}_on_court`] != null));
		const on_court_secondary = sort_by_name(all_officials.filter((u) => u[`${secondary_role}_on_court`] != null));
		const sections = [
			{ label: primary_role === 'umpire' ? ci18n('Waiting list umpire') : ci18n('Waiting list service judge'), items: primary_wait_items, role: primary_role, secondary_mode: false },
			{ label: secondary_role === 'umpire' ? ci18n('Waiting list umpire') : ci18n('Waiting list service judge'), items: secondary_wait_items, role: secondary_role, secondary_mode: true },
			{ label: ci18n('Currently on break:') + ' ' + role_label(primary_role), items: primary_pause_items, role: primary_role, secondary_mode: false },
			{ label: ci18n('Currently on break:') + ' ' + role_label(secondary_role), items: secondary_pause_items, role: secondary_role, secondary_mode: true },
			{ label: ci18n('Assigned to a match:'), items: assigned_primary, role: primary_role, secondary_mode: false },
			{ label: ci18n('Assigned to a match:'), items: assigned_secondary, role: secondary_role, secondary_mode: true },
			{ label: ci18n('Not available:'), items: inactive_primary, role: primary_role, secondary_mode: false },
			{ label: ci18n('Not available:'), items: inactive_secondary, role: secondary_role, secondary_mode: true },
			{ label: ci18n('In preparation:'), items: preparation_primary, role: primary_role, secondary_mode: false },
			{ label: ci18n('In preparation:'), items: preparation_secondary, role: secondary_role, secondary_mode: true },
			{ label: ci18n('On court:'), items: on_court_primary, role: primary_role, secondary_mode: false },
			{ label: ci18n('On court:'), items: on_court_secondary, role: secondary_role, secondary_mode: true },
		];
		let rendered_any = false;
		sections.forEach((section) => {
			if (!section.items.length) return;
			if (rendered_any || !is_waiting_list_label(section.label)) {
				append_separator(section.label.replace(/:$/, ''));
			}
			append_options(section.items, section.role, section.secondary_mode);
			rendered_any = true;
		});
		return entries;
	}
	const primary_wait_field = is_service_judge ? 'service_judge_wait' : 'umpire_wait';
	const secondary_wait_field = is_service_judge ? 'umpire_wait' : 'service_judge_wait';
	const sort_wait_list = (wait_field) => [...(tournament.umpires || [])]
		.filter((u) => u[wait_field] != null)
		.sort((a, b) => {
			const ts_a = a[wait_field] || 0;
			const ts_b = b[wait_field] || 0;
			if (ts_a !== ts_b) return ts_a - ts_b;
			return cbts_utils.natcmp(a.name || '', b.name || '');
		});
	const officials = [
		...sort_wait_list(primary_wait_field).map((u) => ({ official: u, label: u.name, role: primary_role })),
		...sort_wait_list(secondary_wait_field).map((u) => ({ official: u, label: with_role_label(u, secondary_role), role: secondary_role }))
	];
	const primary_count = sort_wait_list(primary_wait_field).length;
	const secondary_label = secondary_wait_field === 'umpire_wait'
		? '--- ' + ci18n('Waiting list umpire') + ' ---'
		: '--- ' + ci18n('Waiting list service judge') + ' ---';
	for (const [index, entry] of officials.entries()) {
		if (index === primary_count && officials.length > primary_count) {
			entries.push({
				type: 'separator',
				label: secondary_label
			});
		}
		entries.push({
			type: 'option',
			value: entry.official.name,
			label: entry.label,
			role: entry.role,
		});
	}
	return entries;
}

function render_umpire_options(select, curval, is_service_judge, show_all_officials, disabled_value, swap_value) {
	uiu.empty(select);
	uiu.el(select, 'option', {
		value: '',
		style: 'font-style: italic;',
	}, is_service_judge ? ci18n('No service judge') : ci18n('No umpire'));
	const entries = build_official_select_entries(curt, is_service_judge, show_all_officials);
	const has_option = (value) => !!value && entries.some((entry) => entry.type === 'option' && entry.value === value);
	const has_current_option = has_option(curval);
	if (!!curval && !has_current_option) {
		uiu.el(select, 'option', {
			value: curval,
			selected: 'selected',
		}, curval);
	}
	if (!!swap_value && swap_value !== curval && !has_option(swap_value)) {
		uiu.el(select, 'option', {
			value: swap_value,
		}, `${swap_value} (${ci18n('match:edit:swap_hint')})`);
	}
	for (const entry of entries) {
		if (entry.type === 'separator') {
			uiu.el(select, 'option', {
				value: '',
				disabled: 'disabled',
				style: 'font-style: italic;',
			}, entry.label);
			continue;
		}
		const attrs = {
			value: entry.value,
			'data-official-role': entry.role,
		};
		if (disabled_value && entry.value === disabled_value && entry.value !== curval && entry.value !== swap_value) {
			attrs.disabled = 'disabled';
		}
		if (entry.value === curval) {
			attrs.selected = 'selected';
		}
		uiu.el(select, 'option', attrs, entry.label);
	}
}

function render_create(container) {
	/*
	uiu.empty(container);
	const form = uiu.el(container, 'form');

	render_edit(form, {});

	const btn_container = uiu.el(form, 'div', {rowspan: 2});
	const btn = uiu.el(btn_container, 'button', {
		'class': 'match_save_button',
		role: 'submit',
	}, ci18n('Add Match'));

	form_utils.onsubmit(form, function(d) {
		const setup = _make_setup(d);
		btn.setAttribute('disabled', 'disabled');
		send({
			type: 'match_add',
			setup,
			tournament_key: curt.key,
		}, function(err) {
			btn.removeAttribute('disabled');
			if (err) {
				return cerror.net(err);
			}
			uiu.empty(container);
			render_create(container);
		});
	});
	*/
}

return {
	add_match,
	edit: ui_edit,
	calc_section,
	cmp_match_order: cmp_scheduled_match_order,
	prepare_render,
	render_create,
	render_finished,
	materialize_finished_row,
	release_finished_row,
	render_unassigned,
	refresh_unassigned_preparation_context,
	refresh_call_status_details,
	get_call_status,
	render_courts,
	_get_preparation_callable_match_ids: get_preparation_callable_match_ids,
	_is_manual_preparation_call_allowed_for_location: is_manual_preparation_call_allowed_for_location,
	update_preparation_demand_court_markers,
	render_umpire_options,
	render_upcoming_matches,
	update_court,
	update_match_score,
	update_match_metadata,
	update_match_player_names,
	calc_score_str,
	count_match_score_targets,
	count_match_timer_targets,
	update_match,
	reorder_match_row,
	remove_match_from_gui,
	update_players,
	update_player_status_indicators_for_match_players,
	update_player_status_indicators_for_player_ids,
	update_all_player_status_indicators,
	refresh_match_settings,
	refresh_player_pause_timers,
	create_timer,
	update_tables,
	_build_official_select_entries: build_official_select_entries,
	_format_participant_dependency,
	_extract_match_timer_state,
	_should_hide_admin_match_timer,
	_active_tabletoperator_court_for_player: active_tabletoperator_court_for_player,
	_tabletoperator_player_suggestions,
	render_tabletoperator_player_picker,
	destroy_tabletoperator_pickers,
	hide_tabletoperator_pickers,
	refresh_unassigned_status_context,
};

})();


/*@DEV*/
if ((typeof module !== 'undefined') && (typeof require !== 'undefined')) {
	var cbts_utils = require('./cbts_utils');
	var cerror = require('../bup/js/cerror');
	var cflags = require('./cflags');
	var cmatch_history = require('./cmatch_history');
	var btp_dns_todos = require('./btp_dns_todos');
	var btp_entry_status = require('./btp_entry_status');
	var btp_dsq_todos = require('./btp_dsq_todos');
	var change = require('./change');
	var ci18n = require('./ci18n');
	var countries = require('./countries');
	var crouting = require('./crouting');
	var ctournament = require('./ctournament');
	var form_utils = require('../bup/js/form_utils');
	var uiu = require('../bup/js/uiu');
	var utils = require('../bup/js/utils');
	var scoresheet = require('../bup/js/scoresheet');
	var calc = require('../bup/js/calc');
	var i18n = require('../bup/js/i18n');
	var i18n_de = require('../bup/js/i18n_de');
	var i18n_en = require('../bup/js/i18n_en');
	var match_scoring = require('./match_scoring');
	var printing = require('../bup/js/printing');
	var settings = require('../bup/js/settings');
	var timer = require('../bup/js/timer');

    module.exports = cmatch;
}
/*/@DEV*/
