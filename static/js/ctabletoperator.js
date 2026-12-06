/* global btsUI */
/* global cleitstand, btsAdminButton */
'use strict';

var ctabletoperator = (function() {

let resize_handler_bound = false;
let fit_resize_observer = null;
let fit_request_pending = false;
let fit_second_pass_pending = false;
const pending_additions = new Set();
const unassigned_views = new WeakMap();

function waiting_index() {
	return tabletoperator_waiting.index([
		...(curt.tabletoperators || []),
		...[...pending_additions].filter(entry => entry.tournament_key === curt.key),
	], curt.tabletoperator_with_state_enabled);
}

function render_unassigned(container) {
	if (!container) {
		return;
	}
	const view = unassigned_views.get(container);
	if (view?.key === curt.key && container.contains(view.body) && container.closest('.leitstand')) {
		const waiting = (curt.tabletoperators || []).filter(entry => entry && entry.court == null).sort((a,b) => (a.start_ts || 0) - (b.start_ts || 0));
		const old = new Map([...view.body.rows].map(row => [row.dataset.tabletoperatorId,row])), rows = [];
		for (const [index,entry] of waiting.entries()) {
			const id = String(entry._id), row = old.get(id) || document.createElement('tr');old.delete(id);
			if (!row.firstChild) render_tabletoperator_row(row,entry,index === 0,index === waiting.length - 1);
			else patch_tabletoperator_row(row,entry,index === 0,index === waiting.length - 1);
			rows.push(row);
		}
		for (const row of old.values()) row.remove();
		cleitstand.reorderChildren(view.body,rows);
		view.validate();cleitstand.operatorQueue(container);
		return;
	}
	remove_tabletoperator_suggestions(container);
	uiu.empty(container);
	uiu.el(container, 'h3', {}, ci18n('tabletoperator:unassigned'));
	const tabletoperators = Array.isArray(curt && curt.tabletoperators) ? curt.tabletoperators : [];
	const unassigned_tabletoperators = tabletoperators.filter(m => m && m.court == null);

	unassigned_tabletoperators.sort((a, b) => {
		return (a.start_ts || 0) - (b.start_ts || 0);
	});

	const tableoperator_content = uiu.el(container, 'div', 'unassigned_tableoperators_content');
	render_tabletoperator_table(tableoperator_content, unassigned_tabletoperators);
	const validate = render_tabletoperator_formular(container);
	unassigned_views.set(container,{key:curt.key,body:tableoperator_content.querySelector('tbody'),validate});
	if (typeof cleitstand !== 'undefined') cleitstand.operatorQueue(container);
	schedule_fit_unassigned_tableoperators(container);
	bind_resize_handler_once();
	observe_unassigned_tableoperator_layout(container);
}

function render_tabletoperator_table(container, tabletoperators) {
	
	const table = btsUI.table(container,'tabletoperators_table',{variant:'queue',fixed:true});
	//render_tabletoperator_table_header(table);
	const tbody = uiu.el(table, 'tbody');

	tabletoperators.forEach((t, index) => {

		const tr = uiu.el(tbody, 'tr');
		render_tabletoperator_row(tr, t, index === 0, index >= (tabletoperators.length - 1));
	});
}

function render_tabletoperator_table_header(table) {
	const thead = uiu.el(table, 'thead');
	const title_tr = uiu.el(thead, 'tr');
	uiu.el(title_tr, 'th', {}, ci18n('tabletoperator:name'));
}

function source_court(entry, tournament = curt) {
	const court_by_id = id => tournament?.courts_by_id?.[id] ||
		(tournament?.courts || []).find(court => String(court._id) === String(id)) || null;
	if (entry?.played_on_court) {
		return court_by_id(entry.played_on_court);
	}
	const participant_key = player => {
		const id = player?.btp_id;
		if (id != null && id !== '' && Number.isFinite(Number(id)) && Number(id) >= 0) {
			return 'id:' + Number(id);
		}
		const name = String(player?.name || [player?.firstname, player?.lastname].filter(Boolean).join(' '))
			.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
		return name ? 'name:' + name : null;
	};
	const participants = record => Array.isArray(record?.tabletoperator) ? record.tabletoperator : [];
	const people = participants(entry).map(participant_key);
	if (!people.length || people.some(key => !key)) {
		return null;
	}
	const last_played = record => Math.max(0, ...participants(record).map(player => Number(player?.last_time_on_court_ts) || 0));
	const limit = Number(entry.source_match_end_ts) || last_played(entry);
	const assignments = new Map();
	for (const record of tournament?.tabletoperators || []) {
		if (!record?.assigned_match_id) continue;
		const members = new Set(participants(record).map(participant_key));
		if (!people.every(key => members.has(key))) continue;
		const previous = assignments.get(record.assigned_match_id) || [];
		previous.push(record);assignments.set(record.assigned_match_id, previous);
	}
	// Withdrawal creates a fresh queue entry for the recalled match. Follow its
	// previous assignment back to the original finish, including repeated recalls.
	const pending = [entry], seen = new Set(), sources = [];
	while (pending.length) {
		const record = pending.pop();
		if (seen.has(record)) continue;
		seen.add(record);
		if (record.played_on_court) {
			const timestamp = Number(record.source_match_end_ts) || last_played(record);
			if (!limit || timestamp <= limit) sources.push({ id: record.played_on_court, timestamp });
		} else {
			pending.push(...(assignments.get(record.match_id) || []));
		}
	}
	const latest = Math.max(0, ...sources.map(source => source.timestamp));
	const ids = new Set(sources.filter(source => source.timestamp === latest).map(source => String(source.id)));
	return ids.size === 1 ? court_by_id([...ids][0]) : null;
}

function render_tabletoperator_row(tr, tabletoperator, is_fist_entry, is_last_entry) {
	if (!tabletoperator) {
		return;
	}
	tr.dataset.tabletoperatorId = String(tabletoperator._id);
	const to = Array.isArray(tabletoperator.tabletoperator) ? tabletoperator.tabletoperator : [];
	const to_td = uiu.el(tr, 'td');
	const tablet_div = uiu.el(to_td, 'div', 'tablet_operator', '');
	uiu.el(tablet_div, 'div', 'tablet', '');
	const operators_div = uiu.el(tablet_div, 'div', 'operators');
	const person_div = uiu.el(operators_div, 'div', 'person');
	uiu.el(person_div, 'span', 'match_no_umpire', to[0] && to[0].name ? to[0].name : '-');
	if (to.length > 1) {
		
		uiu.el(person_div, 'span', 'match_no_umpire', ' \u200B/ ');
		const person2_div = uiu.el(operators_div, 'div', 'person');
		uiu.el(person2_div, 'span', 'match_no_umpire', to[1] && to[1].name ? to[1].name : '-');

	}

	const court = source_court(tabletoperator);
	const court_td = uiu.el(tr, 'td', 'court_played');
	
	
	uiu.el(court_td, 'div', court ? 'court_history' : '', court ? court.num : '');

	if (tabletoperator.court == null) {
		const buttonbar = uiu.el(tr, 'td');
		if(!is_fist_entry) {
			create_tabletoperator_button(buttonbar, 'vlink tabletoperator_move_up_button', 'tabletoperator:move_up', on_move_up_button_click, tabletoperator._id);
		}
	}

	if (tabletoperator.court == null) {
		const buttonbar = uiu.el(tr, 'td');
		if(! is_last_entry) {
			create_tabletoperator_button(buttonbar, 'vlink tabletoperator_move_down_button', 'tabletoperator:move_down', on_move_down_button_click, tabletoperator._id);
		}
	}

	if (tabletoperator.court == null) {
		const buttonbar = uiu.el(tr, 'td');
		create_tabletoperator_button(buttonbar, 'vlink tabletoperator_remove_button', 'tabletoperator:remove', on_remove_from_list_button_click, tabletoperator._id);
	}
}

function patch_tabletoperator_row(row, entry, first, last) {
	const names = row.querySelector('.operators'), people = [...names.children], wanted = (entry.tabletoperator || []).slice(0,2);
	if (!wanted.length) wanted.push({name:'-'});
	for (const [index,person] of wanted.entries()) {
		const parent = people[index] || uiu.el(names,'div','person');
		const label = parent.firstElementChild || uiu.el(parent,'span','match_no_umpire');
		const text = person.name || '-';if (label.textContent !== text) label.textContent = text;
		if (index === 0) {
			const separator = label.nextElementSibling;
			if (wanted.length > 1 && !separator) uiu.el(parent,'span','match_no_umpire',' \u200B/ ');
			else if (wanted.length === 1) separator?.remove();
		}
	}
	for (const person of people.slice(wanted.length)) person.remove();
	const court = source_court(entry), graphic = row.querySelector('.court_played>div'), classes = court ? 'court_history' : '', text = court ? String(court.num) : '';
	if (graphic.className !== classes) graphic.className = classes;if (graphic.textContent !== text) graphic.textContent = text;
	for (const [index,selector,shown,title,listener] of [
		[2,'.tabletoperator_move_up_button',!first,'tabletoperator:move_up',on_move_up_button_click],
		[3,'.tabletoperator_move_down_button',!last,'tabletoperator:move_down',on_move_down_button_click],
	]) {
		const control = row.cells[index].querySelector(selector);
		if (control && !shown) control.remove();
		else if (!control && shown) create_tabletoperator_button(row.cells[index],'vlink '+selector.slice(1),title,listener,entry._id);
	}
}

function on_move_up_button_click(e) {
	const to = fetchTabletOperatorFromEvent(e);
	if (to != null) {
		send({
			type: 'tabletoperator_move_up',
			tournament_key: curt.key,
			tabletoperator: to,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}

function on_move_down_button_click(e) {
	const to = fetchTabletOperatorFromEvent(e);
	if (to != null) {
		send({
			type: 'tabletoperator_move_down',
			tournament_key: curt.key,
			tabletoperator: to,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}

function on_remove_from_list_button_click(e) {
	const to = fetchTabletOperatorFromEvent(e);
	if (to != null) {
		send({
			type: 'tabletoperator_remove',
			tournament_key: curt.key,
			tabletoperator: to,
		}, err => {
			if (err) {
				return cerror.net(err);
			}
		});
	}
}

function fetchTabletOperatorFromEvent(e) {
	const btn = e.target;
	const to_id = btn.getAttribute('data-tabletoperator_id');
	const to = utils.find(Array.isArray(curt && curt.tabletoperators) ? curt.tabletoperators : [], to => to._id === to_id);
	if (!to) {
		cerror.silent('Tabletoperator ' + to_id + ' konnte nicht gefunden werden');
		return null;
	} else {
		return to;
	}
}
function create_tabletoperator_button(targetEl, cssClass, title, listener, tabletoperatorID) {
	const btn = uiu.el(targetEl, 'div', {
		'class': cssClass,
		'title': ci18n(title),
		'data-tabletoperator_id': tabletoperatorID,
	});
	btn.addEventListener('click', listener);
}

function render_tabletoperator_formular(target) {
		const announcements = uiu.el(target, 'div', '_tabletoperator_container');
		const form = uiu.el(announcements, 'form');
		const picker = cmatch.render_tabletoperator_player_picker(form, {
			input_name: 'tabletoperator_name',
			btp_id_name: 'tabletoperator_btp_id',
			placeholder: ci18n('tabletoperator:replacement_placeholder'),
			input_class: 'tabletoperator_add_custom_input',
			available_participants: () => {
				const waiting = waiting_index();
				const activity = tabletoperator_waiting.activity_index(curt.matches);
				return participant => !waiting.has(participant) && !activity.playing.has(participant) && !activity.preparing.has(participant);
			},
		});
		const btp_fetch_btn = btsAdminButton(form, {
			class: 'vlink tabletoperator_add_custom_button',
			type: 'submit',
			'aria-label': ci18n('tabletoperator:add'),
		});
		const validate = () => {
			const player = { name: picker.input.value, btp_id: picker.btp_id_input.value };
			const activity = tabletoperator_waiting.activity_index(curt.matches);
			const reason = waiting_index().has(player) ? ci18n('tabletoperator:already_waiting')
				: activity.playing.has(player) ? ci18n('tabletoperator:already_playing')
				: activity.preparing.has(player) ? ci18n('tabletoperator:already_preparing') : '';
			picker.input.setCustomValidity(reason);
			const disabled = !picker.input.value.trim() || !!reason, title = reason || ci18n('tabletoperator:add');
			if (btp_fetch_btn.disabled !== disabled) btp_fetch_btn.disabled = disabled;
			if (btp_fetch_btn.title !== title) btp_fetch_btn.title = title;
		};
		form.addEventListener('input', validate);
		form.addEventListener('change', validate);
		form_utils.onsubmit(form, function (d) {
			add_to_tabletoperator(null, null, d.tabletoperator_name, d.tabletoperator_btp_id, validate);
			validate();
		});
		validate();
		return validate;
}

function add_to_tabletoperator(match, team_num, tabletoperator_name, tabletoperator_btp_id, complete) {
	if (match != null || tabletoperator_name) {
		const waiting = waiting_index();
		const players = match?.setup?.teams?.[team_num]?.players || [{ name: tabletoperator_name, btp_id: tabletoperator_btp_id }];
		if (players.every(player => waiting.has(player))) return;
		const activity = tabletoperator_waiting.activity_index(curt.matches);
		if (players.some(player => activity.playing.has(player) || activity.preparing.has(player))) return;
		const pending = { tournament_key: curt.key, court: null,
			tabletoperator: players.map(player => tabletoperator_waiting.participant(player, curt.tabletoperator_with_state_enabled)) };
		pending_additions.add(pending);
		send({
			type: 'tabletoperator_add',
			tournament_key: curt.key,
			team_id: team_num,
			tabletoperator_name: tabletoperator_name,
			tabletoperator_btp_id: tabletoperator_btp_id || null,
			match: match,
		}, err => {
			pending_additions.delete(pending);
			if (complete) complete();
			if (err) {
				return cerror.net(err);
			}
		});
	}
}

function remove_tabletoperator_suggestions(container) {
	cmatch.destroy_tabletoperator_pickers(container);
}

function bind_resize_handler_once() {
	if (resize_handler_bound) {
		return;
	}
	resize_handler_bound = true;
	window.addEventListener('resize', () => {
		schedule_fit_unassigned_tableoperators(document.querySelector('.unassigned_tableoperators_container'));
	});
}

function observe_unassigned_tableoperator_layout(container) {
	if (typeof ResizeObserver === 'undefined' || !container || !container.parentNode) {
		return;
	}
	if (fit_resize_observer) {
		fit_resize_observer.disconnect();
	}
	fit_resize_observer = new ResizeObserver(() => {
		schedule_fit_unassigned_tableoperators(document.querySelector('.unassigned_tableoperators_container'));
	});
	const parent = container.parentNode;
	fit_resize_observer.observe(parent);
	Array.prototype.forEach.call(parent.children, (child) => {
		if (child !== container) {
			fit_resize_observer.observe(child);
		}
	});
}

function schedule_fit_unassigned_tableoperators(container) {
	if (!container) {
		return;
	}
	if (fit_request_pending) {
		return;
	}
	fit_request_pending = true;
	window.requestAnimationFrame(() => {
		fit_request_pending = false;
		fit_unassigned_tableoperators(container, true);
	});
}

function fit_unassigned_tableoperators(container, allow_second_pass) {
	const parent = container.parentNode;
	const content = container.querySelector('.unassigned_tableoperators_content');
	const heading = container.querySelector('h3');
	const form_container = container.querySelector('._tabletoperator_container');
	if (!parent || !content || !heading || !form_container) {
		return;
	}
	if (container.closest('.leitstand')) {
		for (const node of [container,content]) for (const property of ['height','max-height']) if (node.style.getPropertyValue(property)) node.style.removeProperty(property);
		return;
	}
	const previous_container_height = container.style.height;
	const previous_container_max_height = container.style.maxHeight;
	const previous_container_position = container.style.position;
	const previous_container_visibility = container.style.visibility;
	const previous_container_overflow = container.style.overflow;
	const previous_content_height = content.style.height;
	const previous_content_max_height = content.style.maxHeight;
	container.style.position = 'absolute';
	container.style.visibility = 'hidden';
	container.style.overflow = 'hidden';
	container.style.height = '0px';
	container.style.maxHeight = '0px';
	content.style.height = '0px';
	content.style.maxHeight = '0px';

	let sibling_height = 0;
	Array.prototype.forEach.call(parent.children, (child) => {
		if (child === container) {
			return;
		}
		sibling_height = Math.max(sibling_height, child.getBoundingClientRect().height);
	});
	const target_height = Math.max(90, Math.round(sibling_height || 130));

	container.style.height = previous_container_height;
	container.style.maxHeight = previous_container_max_height;
	container.style.position = previous_container_position;
	container.style.visibility = previous_container_visibility;
	container.style.overflow = previous_container_overflow;
	content.style.height = previous_content_height;
	content.style.maxHeight = previous_content_max_height;

	const heading_height = heading.getBoundingClientRect().height;
	const form_height = form_container.getBoundingClientRect().height;
	const content_height = Math.max(35, target_height - heading_height - form_height - 8);
	container.style.height = target_height + 'px';
	container.style.maxHeight = target_height + 'px';
	content.style.height = content_height + 'px';
	content.style.maxHeight = content_height + 'px';

	if (allow_second_pass && !fit_second_pass_pending) {
		fit_second_pass_pending = true;
		window.requestAnimationFrame(() => {
			fit_second_pass_pending = false;
			fit_unassigned_tableoperators(container, false);
		});
	}
}

return {
	render_unassigned,
	add_to_tabletoperator,
	source_court,
};

})();

/*@DEV*/
if ((typeof module !== 'undefined') && (typeof require !== 'undefined')) {
	var cflags = require('./cflags');
	var ci18n = require('./ci18n.js');
	var change = require('./change.js');
	var cmatch = require('./cmatch.js');
	var tabletoperator_waiting = require('./tabletoperator_waiting');
	var crouting = require('./crouting.js');
	var ctournament = require('./ctournament.js');
	var toprow = require('./toprow.js');
	var uiu = require('../bup/js/uiu.js');
	var utils = require('../bup/js/utils.js');

	module.exports = ctabletoperator;
}
/*/@DEV*/
