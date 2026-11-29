'use strict';

var cumpires = (function() {

	function rotation_lists(tournament) {
		const waiting = { umpire: [], service_judge: [] }, unavailable = [];
		const assigned = new Set();
		for (const match of tournament.matches || []) {
			const setup = match.setup || {};
			if (setup.state === 'finished' || match.btp_winner !== undefined) continue;
			for (const role of ['umpire', 'service_judge']) {
				if (setup[role]?._id) assigned.add(setup[role]._id);
			}
		}
		const present = value => value !== null && value !== undefined;
		const order = (official, role) => Number(official[`${role}_wait`] ?? official[`${role}_pause`] ?? official.last_time_on_court_ts) || 0;
		for (const official of tournament.umpires || []) {
			if (!official?._id || assigned.has(official._id) || present(official.umpire_on_court) || present(official.service_judge_on_court) || official.is_planed_as_umpire || official.is_planed_as_service_judge) continue;
			// Older snapshots have only the legacy status instead of the assignment fields.
			if (official.umpire_on_court === undefined && official.service_judge_on_court === undefined && ['oncourt', 'standby'].includes(official.status)) continue;
			// BTP also uses inactive_list for newly imported people without a role.
			// Those have not been manually paused and remain visible in waiting.
			if ((present(official.inactive_list) && (official.is_umpire || official.is_service_judge)) || present(official.umpire_manual_pause) || present(official.service_judge_manual_pause)) {
				unavailable.push(official);
				continue;
			}
			let included = false;
			for (const role of ['umpire', 'service_judge']) {
				if (present(official[`${role}_wait`]) || present(official[`${role}_pause`])) {
					waiting[role].push(official);
					included = true;
				}
			}
			if (!included) waiting[official.is_service_judge && !official.is_umpire ? 'service_judge' : 'umpire'].push(official);
		}
		const rotation_mode = tournament.official_rotation_mode && tournament.official_rotation_mode !== 'disabled'
			? tournament.official_rotation_mode : tournament.official_rotation_selected_mode || 'umpire_and_service_judge';
		if (rotation_mode === 'umpire_only') {
			waiting.umpire.push(...waiting.service_judge);
			waiting.umpire = [...new Map(waiting.umpire.map(official => [official._id, official])).values()];
			waiting.service_judge = [];
		}
		for (const role of ['umpire', 'service_judge']) waiting[role].sort((a, b) => order(a, role) - order(b, role) || String(a._id).localeCompare(String(b._id)));
		unavailable.sort((a, b) => Number(a.inactive_list ?? a.umpire_manual_pause ?? a.service_judge_manual_pause) - Number(b.inactive_list ?? b.umpire_manual_pause ?? b.service_judge_manual_pause));
		return { waiting, unavailable };
	}

	function _ui_render_table(container, umpires) {
		const table = uiu.el(container, 'table');
		const tbody = uiu.el(table, 'tbody');
		for (const u of umpires) {
		
			const tr = uiu.el(tbody, 'tr');
			const flag_td = uiu.el(tr, 'td');
			if (u.country) {
				cflags.render_flag_el(flag_td, u.country);
			}
			uiu.el(tr, 'td', {
				class: 'umpires_firstname',
				title: ci18n('umpires:btp_id', { btp_id: u.btp_id }),
			}, u.firstname);
			uiu.el(tr, 'td', {
				class: 'umpires_name',
				title: ci18n('umpires:btp_id', {btp_id: u.btp_id}),
			}, u.surname);
			if (u.status === 'oncourt') {
				const td = uiu.el(tr, 'td', 'umpires_since', '');
				let parts = u.court_id.split("_");
				let court_number = parts[parts.length - 1];
				uiu.el(td, 'div', 'court', court_number)
			} else if (u.status === 'standby') {
				uiu.el(tr, 'td', 'umpires_since', 'In Vorbereitung');
			} else { 
				var timer_state = _extract_umpire_timer_state(u);
				var timer = cmatch.create_timer(timer_state, uiu.el(tr, 'td', 'umpires_since', ''), "#ffffff", "#ffffff");
			}
		}
	}


	function ui_status(container) {
		if (!container) return;
		if (typeof ctournament.render_official_rotation === 'function') {
			ctournament.render_official_rotation(container);
			return;
		}
		uiu.empty(container);
		var umpires = curt.umpires;
		if (umpires.length > 0) {
			container.style.display = "block";
			umpires = umpires.sort((a, b) => {


				if (a.status === b.status) {

					if (!b.last_time_on_court_ts) {
						return 1;
					} else if (!a.last_time_on_court_ts) {
						return -1;
					} else {
						return a.last_time_on_court_ts - b.last_time_on_court_ts;
					}
				} else {
					if (a.status === "oncourt") {
						return 1;
					}
					if (a.status === "ready") {
						return -1;
					}
					return 0;
				}
			});
			uiu.el(container, 'h3', {}, ci18n('Umpire:'));
			const tableoperator_content = uiu.el(container, 'div', 'umpire_container_content');
			_ui_render_table(tableoperator_content, umpires, 'ready');
		} else {
			container.style.display = "none";
		}

	}

	function _extract_umpire_timer_state(umpire) {
		let s = {};
		s.settings = {};
		s.settings.negative_timers = false;
		s.lang = "de";
		s.timer = {};
		s.timer.duration = curt.btp_settings.pause_duration_ms;
		s.timer.start = (umpire.last_time_on_court_ts ? umpire.last_time_on_court_ts : false);
		s.timer.upwards = false;
		s.timer.exigent = false;
		s.bgColor = "#FF0000";
		return s;
	}


	return {
		ui_status,
		rotation_lists,
	};

})();

/*@DEV*/
if ((typeof module !== 'undefined') && (typeof require !== 'undefined')) {
	var cflags = require('./cflags');
	var ci18n = require('./ci18n.js');
	var change = require('./change.js');
	var cmatch = require('./cmatch.js');
	var crouting = require('./crouting.js');
	var ctournament = require('./ctournament.js');
	var toprow = require('./toprow.js');
	var uiu = require('../bup/js/uiu.js');
	var utils = require('../bup/js/utils.js');

	module.exports = cumpires;
}
/*/@DEV*/
