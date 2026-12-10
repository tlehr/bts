'use strict';

const SetupChanges = require('./match_updates/setup_changes');

const async = require('async');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const uuidv4 = require('uuid/v4');
const {promisify} = require('util');
const registration_xlsx = require('./registration_xlsx');
const { text: _registration_xlsx_text, norm: _registration_xlsx_norm } = require('./registration_xlsx/parse');
const dbv_ranking = require('./dbv_ranking');
const { collect_candidates: collect_dbv_candidates, event_family: dbv_event_family, event_key: dbv_event_key } = require('./dbv_ranking/parse');

const btp_manager = require('./btp_manager');
const update_queue = require('./update_queue');
const serror = require('./serror');
const stournament = require('./stournament');
const ticker_manager = require('./ticker_manager');
const utils = require('./utils');
const match_automation = require('./match_automation');
const debug_flags = require('./debug_flags');
const displaysettings_defaults = require('./displaysettings_defaults');
const logo_library = require('./logo_library');
const tabletoperator_waiting = require('../static/js/tabletoperator_waiting');

const TABLETOPERATOR_RELEASE_SELECTION = '__release_tabletoperators__';
const TABLETOPERATOR_RELEASE_PARTICIPANT_PREFIX = '__release_tabletoperator__:';

function now_ms(app) {
	return app?.clock ? app.clock.now_ms() : Date.now();
}

function now_iso(app) {
	return new Date(now_ms(app)).toISOString();
}


/**
* Returns true iff everything is ok.
*/
function _require_msg(ws, msg, fields) {
	for (const f of fields) {
		if (typeof msg[f] === 'undefined') {
			ws.respond(msg, {message: 'Missing required field ' + f + ' in message ' + msg.type});
			return false;
		}
	}
	return true;
}

function _annotate_tournament(tournament) {
	const tz = utils.get_system_timezone();
	tournament.system_timezone = tz;
	tournament.debug_offloading = require('./offload/profile').snapshot();
	debug_flags.set_from_tournament(tournament);
}

function _get_default_displaysetting_requirements(tournament, displaysetting_id) {
	const requirements = [];
	if (displaysetting_id && tournament && displaysetting_id === tournament.displaysettings_general) {
		requirements.push('display');
	}
	if (displaysetting_id && tournament && displaysetting_id === tournament.displaysettings_general_tablet) {
		requirements.push('umpire');
	}
	return requirements;
}

async function _validate_default_displaysetting_field(app, field, displaysetting_id) {
	if (field !== 'displaysettings_general' && field !== 'displaysettings_general_tablet') {
		return null;
	}
	if (!displaysetting_id) {
		return { message: `Field ${field} requires a display setting` };
	}
	const expected_devicemode = field === 'displaysettings_general_tablet' ? 'umpire' : 'display';
	const displaysetting = await app.db.displaysettings.findOne_async({ id: displaysetting_id });
	if (!displaysetting) {
		return { message: `Display setting ${displaysetting_id} not found` };
	}
	if (displaysetting.devicemode !== expected_devicemode) {
		return { message: `Display setting ${displaysetting_id} must use devicemode ${expected_devicemode}` };
	}
	return null;
}

function _ensure_tournament_displaysetting_defaults(tournament) {
	const displaysettings = Array.isArray(tournament.displaysettings) ? tournament.displaysettings : [];
	const first_display = displaysettings.find((setting) => setting.devicemode === 'display');
	const first_umpire = displaysettings.find((setting) => setting.devicemode === 'umpire');
	const selected_display = displaysettings.find((setting) => setting.id === tournament.displaysettings_general);
	const selected_tablet = displaysettings.find((setting) => setting.id === tournament.displaysettings_general_tablet);
	const patch = {};
	if (!selected_display || selected_display.devicemode !== 'display') {
		patch.displaysettings_general = first_display ? first_display.id : tournament.displaysettings_general;
	}
	if (!selected_tablet || selected_tablet.devicemode !== 'umpire') {
		patch.displaysettings_general_tablet = first_umpire ? first_umpire.id : tournament.displaysettings_general_tablet;
	}
	return patch;
}


function handle_tournament_list(app, ws, msg) {
	app.db.tournaments.find({}, function(err, tournaments) {
		for (const t of tournaments) {
			_annotate_tournament(t);
		}
		ws.respond(msg, err, {tournaments});
	});
}

function handle_confirm_match_finished(app, ws, msg) {
	if (!msg.tournament_key) {
		return ws.respond(msg, { message: 'Missing tournament' });
	}
	if (!msg.court_id) {
		return ws.respond(msg, { message: 'Missing court' });
	}
	if (!msg.match_id) {
		return ws.respond(msg, { message: 'Missing match' });
	}
	const bupws = require('./bupws');
	bupws.confirm_match_finished_from_admin(app, msg.tournament_key, msg.match_id, msg.court_id)
		.then(() => {
			ws.respond(msg, null);
		})
		.catch((err) => {
			ws.respond(msg, err);
		});
}

async function handle_match_btp_correction(app, ws, msg) {
	if (!_require_msg(ws,msg,['tournament_key','match_id'])) return;
	try {
		const result = await require('./btp_correction').request(app,msg.tournament_key,msg.match_id,msg.token);
		ws.respond(msg,null,result);
		if (result.pending) btp_manager.fetch(msg.tournament_key);
	} catch (error) { ws.respond(msg,{message:error.message}); }
}

async function handle_match_reopen(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'match_id'])) return;
	try {
		const match = await require('./match_reopen')(app, msg.tournament_key, msg.match_id);
		ws.respond(msg, null, {match});
	} catch (err) { ws.respond(msg, err); }
}

// Keep the effective engine mode compatible with existing clients, while retaining
// the selected mode when rotation is switched off or configured during a pause.
function normalize_official_rotation_props(tournament, props) {
	const mode_field = 'official_rotation_mode';
	const selected_field = 'official_rotation_selected_mode';
	const has_mode = Object.prototype.hasOwnProperty.call(props, mode_field);
	const has_selected = Object.prototype.hasOwnProperty.call(props, selected_field);
	if (!has_mode && !has_selected) return null;
	const modes = ['umpire_only', 'umpire_and_service_judge'];
	if ((has_mode && !['disabled', ...modes].includes(props[mode_field])) ||
		(has_selected && !modes.includes(props[selected_field]))) {
		return {message: 'Invalid official rotation mode'};
	}
	let mode = has_mode ? props[mode_field] : tournament[mode_field] || 'umpire_and_service_judge';
	if (has_selected && !has_mode && mode !== 'disabled') mode = props[selected_field];
	const previous_selection = modes.includes(tournament[mode_field]) ? tournament[mode_field] :
		tournament[selected_field] || 'umpire_and_service_judge';
	props[mode_field] = mode;
	props[selected_field] = mode === 'disabled' ? (has_selected ? props[selected_field] : previous_selection) : mode;
	return null;
}

function handle_tournament_edit_props(app, ws, msg) {
	if (! msg.key) {
		return ws.respond(msg, {message: 'Missing key'});
	}
	if (! msg.props) {
		return ws.respond(msg, {message: 'Missing props'});
	}

	const key = msg.key;
	const props = utils.pluck(msg.props, [
		'name','tguid',
		'automation_enabled',
		'btp_enabled', 'btp_autofetch_enabled', 'btp_readonly',
		'btp_ip', 'btp_password', 'btp_autofetch_timeout_intervall',
		'is_team', 'is_nation_competition',
		'warmup', 'warmup_ready', 'warmup_start',
		'upcoming_matches_animation_speed', 'upcoming_matches_max_count','upcoming_matches_animation_pause',
		'self_check_in_called_overlay_duration_ms',
		'ticker_enabled', 'ticker_url', 'ticker_password',
		'language', 'dm_style', 'displaysettings_general', 'displaysettings_general_tablet',
		'bup_v2_admin_wait_for_score_updates', 'bts_debug_output_enabled', 'bts_server_diagnostics_enabled', 'bts_client_performance_debug_enabled', 'bts_auto_call_trace_enabled', 'bts_score_press_timing_enabled',
		'tabletoperator_enabled', 'tabletoperator_break_seconds',
		'announcement_speed','announcement_pause_time_ms', 'announcement_speech_mode', 'announcement_speech_voice', 'announcement_speech_warm_other_voice',
		'tabletoperator_set_break_after_tabletservice','tabletoperator_with_state_enabled',
		'tabletoperator_with_state_from_match_enabled',
		'tabletoperator_winner_of_quaterfinals_enabled','tabletoperator_split_doubles',
		'tabletoperator_use_manual_counting_boards_enabled', 'tabletoperator_with_umpire_enabled',
		'tabletoperator_release_on_umpire_enabled',
		'annoncement_include_event', 'annoncement_include_round','annoncement_include_matchnumber',
		'no_match_cascade_announcements_enabled',
		'preparation_meetingpoint_enabled', 'preparation_tabletoperator_setup_enabled',
		'call_preparation_matches_automatically_enabled', 'call_next_possible_scheduled_match_in_preparation',
		'preparation_successor_rally_count',
		'preparation_call_min_gap_seconds',
		'preparation_call_time_limit_before_scheduled_enabled',
		'preparation_call_time_limit_before_scheduled_minutes',
		'preparation_call_block_ahead_limit_enabled',
		'preparation_call_block_ahead_limit',
		'preparation_call_time_ahead_of_frontier_enabled',
		'preparation_call_time_ahead_of_frontier_minutes',
		'preparation_call_matches_ahead_of_frontier_enabled',
		'preparation_call_matches_ahead_of_frontier_limit',
		'preparation_call_player_pause_expired_enabled',
		'preparation_call_debug_output_enabled',
		'preparation_call_debug_icons_enabled',
		'preparation_call_technical_officials_available_enabled',
		'preparation_call_no_player_waiting_as_tabletoperator_enabled',
		'preparation_call_no_player_active_as_tabletoperator_enabled',
		'call_on_court_time_limit_before_scheduled_enabled',
		'call_on_court_time_limit_before_scheduled_minutes',
		'call_on_court_only_preparation_enabled',
		'call_on_court_only_preparation_minutes',
		'call_on_court_block_ahead_limit_enabled',
		'call_on_court_block_ahead_limit',
		'call_on_court_time_ahead_of_frontier_enabled',
		'call_on_court_time_ahead_of_frontier_minutes',
		'call_on_court_matches_ahead_of_frontier_enabled',
		'call_on_court_matches_ahead_of_frontier_limit',
		'call_on_court_participant_readiness_mode',
		'call_on_court_player_pause_expired_enabled',
		'call_on_court_technical_officials_mode',
		'call_on_court_require_official_space_enabled',
		'official_rotation_mode', 'official_rotation_selected_mode',
		'technical_official_auto_assignment_mode',
		'technical_official_break_after_assignment_seconds',
		'logo_background_color', 'logo_foreground_color', 'scoring_formats',
		'certificate_design',
		'certificate_title_line_1', 'certificate_title_line_2',
		'certificate_export_location',
		'certificate_export_max_place', 'certificate_export_date',
		'certificate_export_last_scheduled_date_filter',
		'certificate_export_double_swapped_entries_enabled',
		'certificate_age_class_splits',
		'certificate_senior_age_basis',
		'certificate_manual_entries',
		'certificate_placement_overrides',
		'certificate_discipline_replacements',
		'accounting_entry_fee_mode',
		'accounting_document_code',
		'accounting_invoice_treatment',
		'accounting_payment_recipient',
		'accounting_payment_bank',
		'accounting_payment_iban',
		'accounting_payment_bic',
		'accounting_invoice_due_days',
		'accounting_document_stamp_enabled',
		'accounting_document_signature_mode',
		'accounting_event_period_enabled',
		'accounting_event_period_text',
		'accounting_letterhead_first_pdf',
		'accounting_letterhead_follow_pdf',
		'accounting_letterhead_first_page_number_enabled',
		'accounting_letterhead_layout']);

	if (Object.prototype.hasOwnProperty.call(props, 'certificate_design')) {
		const error = require('../static/js/certificate_design').validate(props.certificate_design);
		if (error) return ws.respond(msg, {message: error});
	}
	if (Object.prototype.hasOwnProperty.call(props, 'certificate_senior_age_basis') && !['calendar', 'season', 'previous_calendar', 'previous_season'].includes(props.certificate_senior_age_basis)) {
		return ws.respond(msg, {message: 'Bitte Kalenderjahr, Saison, letztes Kalenderjahr oder letzte Saison für die O-Altersklassen auswählen.'});
	}
	if (Object.prototype.hasOwnProperty.call(props, 'certificate_placement_overrides')) {
		const error = require('../static/js/certificate_placements').validate(props.certificate_placement_overrides);
		if (error) return ws.respond(msg, {message:error});
		props.certificate_placement_overrides = props.certificate_placement_overrides.map(({event_name,key,place}) => ({event_name,key,place}));
	}
	if (Object.prototype.hasOwnProperty.call(props, 'certificate_manual_entries')) {
		const error = require('../static/js/certificate_manual').validate(props.certificate_manual_entries);
		if (error) return ws.respond(msg, {message: error});
		props.certificate_manual_entries = props.certificate_manual_entries.map(({key, ak}) => ({key, ak}));
	}
	if (msg.props.btp_timezone) {
		props.btp_timezone = msg.props.btp_timezone === 'system' ? undefined : msg.props.btp_timezone;
	}
	if (!require('../static/js/speech_settings').valid(props)) {
		return ws.respond(msg, { message: 'Invalid speech settings' });
	}
	if (
		Object.prototype.hasOwnProperty.call(props, 'accounting_entry_fee_mode') &&
		!['registered', 'main_draw', 'main_draw_with_excluded', 'drawn'].includes(String(props.accounting_entry_fee_mode || ''))
	) {
		return ws.respond(msg, { message: 'Unsupported accounting_entry_fee_mode ' + props.accounting_entry_fee_mode });
	}
	if (
		Object.prototype.hasOwnProperty.call(props, 'accounting_invoice_treatment') &&
		!['paid', 'unpaid'].includes(String(props.accounting_invoice_treatment || ''))
	) {
		return ws.respond(msg, { message: 'Unsupported accounting_invoice_treatment ' + props.accounting_invoice_treatment });
	}
	if (Object.prototype.hasOwnProperty.call(props, 'accounting_document_code')) {
		const code = _registration_accounting_document_code_override(props.accounting_document_code);
		if (props.accounting_document_code && !code) {
			return ws.respond(msg, { message: 'Invalid accounting_document_code' });
		}
		props.accounting_document_code = code;
	}
	if (Object.prototype.hasOwnProperty.call(props, 'accounting_letterhead_first_page_number_enabled')) {
		props.accounting_letterhead_first_page_number_enabled = props.accounting_letterhead_first_page_number_enabled !== false;
	}
	if (Object.prototype.hasOwnProperty.call(props, 'accounting_document_stamp_enabled')) {
		props.accounting_document_stamp_enabled = props.accounting_document_stamp_enabled === true;
	}
	if (
		Object.prototype.hasOwnProperty.call(props, 'accounting_document_signature_mode') &&
		!['stamp', 'signature', 'none'].includes(String(props.accounting_document_signature_mode || ''))
	) {
		return ws.respond(msg, { message: 'Unsupported accounting_document_signature_mode ' + props.accounting_document_signature_mode });
	}
	if (Object.prototype.hasOwnProperty.call(props, 'accounting_event_period_enabled')) {
		props.accounting_event_period_enabled = props.accounting_event_period_enabled === true;
	}
	const accounting_payment_error = _normalize_registration_accounting_payment_props(props);
	if (accounting_payment_error) {
		return ws.respond(msg, accounting_payment_error);
	}
	for (const field of ['accounting_letterhead_first_pdf', 'accounting_letterhead_follow_pdf']) {
		if (!Object.prototype.hasOwnProperty.call(props, field)) {
			continue;
		}
		const pdf = _registration_accounting_letterhead_pdf(props[field]);
		if (pdf === null) {
			return ws.respond(msg, { message: 'Invalid ' + field });
		}
		props[field] = pdf;
	}
	if (Object.prototype.hasOwnProperty.call(props, 'accounting_letterhead_layout')) {
		const layout = _registration_accounting_letterhead_layout(props.accounting_letterhead_layout);
		if (layout === null) {
			return ws.respond(msg, { message: 'Invalid accounting_letterhead_layout' });
		}
		props.accounting_letterhead_layout = layout;
	}
	app.db.tournaments.findOne({ key }, async (err, tournament) => {
		if (err || !tournament) {
			ws.respond(msg, err);
			return;
		}
		const rotation_error = normalize_official_rotation_props(tournament, props);
		if (rotation_error) return ws.respond(msg, rotation_error);
		for (const field_name of ['displaysettings_general', 'displaysettings_general_tablet']) {
			if (!Object.prototype.hasOwnProperty.call(props, field_name)) {
				continue;
			}
			const validation_error = await _validate_default_displaysetting_field(app, field_name, props[field_name]);
			if (validation_error) {
				return ws.respond(msg, validation_error);
			}
		}
		app.db.tournaments.update({ key }, { $set: props }, { returnUpdatedDocs: true }, function (err, num, t) {
			if (err) {
				ws.respond(msg, err);
				return;
			}
			if (utils.has_key(props, k => /^btp_/.test(k))) {
				btp_manager.reconfigure(app, t);
			}
			if (utils.has_key(props, k => /^ticker_/.test(k))) {
				ticker_manager.reconfigure(app, t);
			}
			app.speech?.configure?.(t);
			debug_flags.set_from_tournament(t);
			notify_change(app, key, 'props', t);
			if (utils.has_key(props, (k) => k === 'technical_official_auto_assignment_mode' || k === 'official_rotation_mode')) {
				const match_utils = require('./match_utils');
				match_utils.queue_auto_assign_technical_officials_when_available(app, key);
			}
			if (utils.has_key(props, (k) => k === 'technical_official_break_after_assignment_seconds')) {
				const match_utils = require('./match_utils');
				match_utils.queue_process_expired_technical_official_breaks(app, key);
			}
			if (props.automation_enabled === true) {
				const match_utils = require('./match_utils');
				match_utils.queue_auto_assign_technical_officials_when_available(app, key);
				match_utils.queue_auto_execute_preparation_selections(app, key, (selectionErr) => {
					if (selectionErr) {
						console.warn('[bts] failed to resume preparation automation', selectionErr && (selectionErr.stack || selectionErr.message || String(selectionErr)));
						return;
					}
					match_utils.auto_call_matches_on_free_courts(app, key, (callErr) => {
						if (callErr) {
							console.warn('[bts] failed to resume on-court automation', callErr && (callErr.stack || callErr.message || String(callErr)));
						}
					});
				});
			}

			if (!tournament.displaysettings_general || (tournament.displaysettings_general != t.displaysettings_general)){
				const bupws = require('./bupws');
				bupws.change_default_display_mode(app, t, tournament.displaysettings_general, t.displaysettings_general);
			}
			if (!tournament.displaysettings_general_tablet || (tournament.displaysettings_general_tablet != t.displaysettings_general_tablet)){
				const bupws = require('./bupws');
				bupws.change_default_display_mode(app, t, tournament.displaysettings_general_tablet, t.displaysettings_general_tablet);
			}

			ws.respond(msg, err);
		});
	});
}

function handle_tournament_edit_prop(app, ws, msg) {
	if (! msg.key) {
		return ws.respond(msg, {message: 'Missing key'});
	}
	if (typeof msg.field === 'undefined') {
		return ws.respond(msg, {message: 'Missing field'});
	}

	const allowed_fields = new Set([
		'name', 'tguid',
		'automation_enabled',
		'btp_enabled', 'btp_autofetch_enabled', 'btp_readonly',
		'btp_ip', 'btp_password', 'btp_autofetch_timeout_intervall', 'btp_timezone',
		'is_team', 'is_nation_competition',
		'warmup', 'warmup_ready', 'warmup_start',
		'upcoming_matches_animation_speed', 'upcoming_matches_max_count', 'upcoming_matches_animation_pause',
		'self_check_in_called_overlay_duration_ms',
		'ticker_enabled', 'ticker_url', 'ticker_password',
		'language', 'dm_style', 'displaysettings_general', 'displaysettings_general_tablet',
		'bup_v2_admin_wait_for_score_updates', 'bts_debug_output_enabled', 'bts_server_diagnostics_enabled', 'bts_client_performance_debug_enabled', 'bts_auto_call_trace_enabled', 'bts_score_press_timing_enabled',
		'tabletoperator_enabled', 'tabletoperator_break_seconds',
		'announcement_speed', 'announcement_pause_time_ms', 'announcement_speech_mode', 'announcement_speech_voice', 'announcement_speech_warm_other_voice',
		'tabletoperator_set_break_after_tabletservice', 'tabletoperator_with_state_enabled',
		'tabletoperator_with_state_from_match_enabled',
		'tabletoperator_winner_of_quaterfinals_enabled', 'tabletoperator_split_doubles',
		'tabletoperator_assignment_scope',
		'tabletoperator_use_manual_counting_boards_enabled', 'tabletoperator_with_umpire_enabled',
		'tabletoperator_release_on_umpire_enabled',
		'annoncement_include_event', 'annoncement_include_round', 'annoncement_include_matchnumber',
		'no_match_cascade_announcements_enabled',
		'preparation_meetingpoint_enabled', 'preparation_tabletoperator_setup_enabled',
		'call_preparation_matches_automatically_enabled', 'call_next_possible_scheduled_match_in_preparation',
		'preparation_successor_rally_count',
		'preparation_call_min_gap_seconds',
		'preparation_call_time_limit_before_scheduled_enabled',
		'preparation_call_time_limit_before_scheduled_minutes',
		'preparation_call_block_ahead_limit_enabled',
		'preparation_call_block_ahead_limit',
		'preparation_call_time_ahead_of_frontier_enabled',
		'preparation_call_time_ahead_of_frontier_minutes',
		'preparation_call_matches_ahead_of_frontier_enabled',
		'preparation_call_matches_ahead_of_frontier_limit',
		'preparation_call_player_pause_expired_enabled',
		'preparation_call_debug_output_enabled',
		'preparation_call_debug_icons_enabled',
		'preparation_call_technical_officials_available_enabled',
		'preparation_call_no_player_waiting_as_tabletoperator_enabled',
		'preparation_call_no_player_active_as_tabletoperator_enabled',
		'call_on_court_time_limit_before_scheduled_enabled',
		'call_on_court_time_limit_before_scheduled_minutes',
		'call_on_court_only_preparation_enabled',
		'call_on_court_only_preparation_minutes',
		'call_on_court_block_ahead_limit_enabled',
		'call_on_court_block_ahead_limit',
		'call_on_court_time_ahead_of_frontier_enabled',
		'call_on_court_time_ahead_of_frontier_minutes',
		'call_on_court_matches_ahead_of_frontier_enabled',
		'call_on_court_matches_ahead_of_frontier_limit',
		'call_on_court_participant_readiness_mode',
		'call_on_court_player_pause_expired_enabled',
		'call_on_court_technical_officials_mode',
		'call_on_court_require_official_space_enabled',
		'official_rotation_mode', 'official_rotation_selected_mode',
		'technical_official_auto_assignment_mode',
		'technical_official_break_after_assignment_seconds',
		'logo_background_color', 'logo_foreground_color',
		'certificate_title_line_1', 'certificate_title_line_2',
		'certificate_export_location',
		'certificate_export_max_place', 'certificate_export_date',
		'certificate_export_last_scheduled_date_filter',
		'certificate_export_double_swapped_entries_enabled',
		'certificate_age_class_splits',
		'certificate_senior_age_basis',
		'certificate_manual_entries',
		'certificate_placement_overrides',
		'certificate_discipline_replacements',
		'accounting_entry_fee_mode',
		'accounting_document_code',
		'accounting_invoice_treatment',
		'accounting_payment_recipient',
		'accounting_payment_bank',
		'accounting_payment_iban',
		'accounting_payment_bic',
		'accounting_invoice_due_days',
		'accounting_document_stamp_enabled',
		'accounting_document_signature_mode',
		'accounting_event_period_enabled',
		'accounting_event_period_text',
		'accounting_letterhead_first_pdf',
		'accounting_letterhead_follow_pdf',
		'accounting_letterhead_first_page_number_enabled',
		'accounting_letterhead_layout',
	]);

	const field = msg.field;
	if (!allowed_fields.has(field)) {
		return ws.respond(msg, {message: 'Unsupported field ' + field});
	}

	const key = msg.key;
	let value = msg.value;
	if (field === 'certificate_senior_age_basis' && !['calendar', 'season', 'previous_calendar', 'previous_season'].includes(value)) {
		return ws.respond(msg, {message: 'Bitte Kalenderjahr, Saison, letztes Kalenderjahr oder letzte Saison für die O-Altersklassen auswählen.'});
	}
	if (field === 'certificate_placement_overrides') {
		const error = require('../static/js/certificate_placements').validate(value);
		if (error) return ws.respond(msg, {message:error});
		value = value.map(({event_name,key,place}) => ({event_name,key,place}));
	}
	if (field === 'certificate_manual_entries') {
		const error = require('../static/js/certificate_manual').validate(value);
		if (error) return ws.respond(msg, {message: error});
		value = value.map(({key, ak}) => ({key, ak}));
	}
	if (field === 'btp_timezone') {
		value = value === 'system' ? undefined : value;
	}
	if (field === 'accounting_entry_fee_mode' && !['registered', 'main_draw', 'main_draw_with_excluded', 'drawn'].includes(String(value || ''))) {
		return ws.respond(msg, { message: 'Unsupported accounting_entry_fee_mode ' + value });
	}
	if (field === 'accounting_invoice_treatment' && !['paid', 'unpaid'].includes(String(value || ''))) {
		return ws.respond(msg, { message: 'Unsupported accounting_invoice_treatment ' + value });
	}
	if (field === 'accounting_document_code') {
		const code = _registration_accounting_document_code_override(value);
		if (value && !code) {
			return ws.respond(msg, { message: 'Invalid accounting_document_code' });
		}
		value = code;
	}
	if (field === 'accounting_letterhead_first_page_number_enabled') {
		value = value !== false;
	}
	if (field === 'accounting_document_stamp_enabled') {
		value = value === true;
	}
	if (field === 'accounting_document_signature_mode' && !['stamp', 'signature', 'none'].includes(String(value || ''))) {
		return ws.respond(msg, { message: 'Unsupported accounting_document_signature_mode ' + value });
	}
	if (field === 'accounting_event_period_enabled') {
		value = value === true;
	}
	const accounting_payment_props = {};
	accounting_payment_props[field] = value;
	const accounting_payment_error = _normalize_registration_accounting_payment_props(accounting_payment_props);
	if (accounting_payment_error) {
		return ws.respond(msg, accounting_payment_error);
	}
	value = accounting_payment_props[field];
	if (field === 'accounting_letterhead_first_pdf' || field === 'accounting_letterhead_follow_pdf') {
		const pdf = _registration_accounting_letterhead_pdf(value);
		if (pdf === null) {
			return ws.respond(msg, { message: 'Invalid ' + field });
		}
		value = pdf;
	}
	if (field === 'accounting_letterhead_layout') {
		const layout = _registration_accounting_letterhead_layout(value);
		if (layout === null) {
			return ws.respond(msg, { message: 'Invalid accounting_letterhead_layout' });
		}
		value = layout;
	}
	const props = {};
	props[field] = value;
	if (!require('../static/js/speech_settings').valid(props)) {
		return ws.respond(msg, { message: 'Invalid speech settings' });
	}

	app.db.tournaments.findOne({ key }, async (err, tournament) => {
		if (err || !tournament) {
			ws.respond(msg, err);
			return;
		}
		const validation_error = await _validate_default_displaysetting_field(app, field, value);
		if (validation_error) {
			return ws.respond(msg, validation_error);
		}
		const rotation_error = normalize_official_rotation_props(tournament, props);
		if (rotation_error) return ws.respond(msg, rotation_error);
		app.db.tournaments.update({ key }, { $set: props }, { returnUpdatedDocs: true }, function (err, num, t) {
			if (err) {
				ws.respond(msg, err);
				return;
			}
			if (/^btp_/.test(field)) {
				btp_manager.reconfigure(app, t);
			}
			if (/^ticker_/.test(field)) {
				ticker_manager.reconfigure(app, t);
			}
			app.speech?.configure?.(t);
			debug_flags.set_from_tournament(t);
			if (field === 'automation_enabled' && t[field] === true) {
				const match_utils = require('./match_utils');
				match_utils.queue_auto_assign_technical_officials_when_available(app, key);
				match_utils.queue_auto_execute_preparation_selections(app, key, (selectionErr) => {
					if (selectionErr) {
						console.warn('[bts] failed to resume preparation automation', selectionErr && (selectionErr.stack || selectionErr.message || String(selectionErr)));
						return;
					}
					match_utils.auto_call_matches_on_free_courts(app, key, (callErr) => {
						if (callErr) {
							console.warn('[bts] failed to resume on-court automation', callErr && (callErr.stack || callErr.message || String(callErr)));
						}
					});
				});
			}
			for (const changed_field of Object.keys(props)) {
				notify_change(app, key, 'prop_changed', {field: changed_field, value: t[changed_field]});
			}
			if (Object.prototype.hasOwnProperty.call(props, 'technical_official_break_after_assignment_seconds')) {
				const match_utils = require('./match_utils');
				match_utils.queue_process_expired_technical_official_breaks(app, key);
			}

			if (!tournament.displaysettings_general || (field === 'displaysettings_general' && tournament.displaysettings_general != t.displaysettings_general)){
				const bupws = require('./bupws');
				bupws.change_default_display_mode(app, t, tournament.displaysettings_general, t.displaysettings_general);
			}
			if (!tournament.displaysettings_general_tablet || (field === 'displaysettings_general_tablet' && tournament.displaysettings_general_tablet != t.displaysettings_general_tablet)){
				const bupws = require('./bupws');
				bupws.change_default_display_mode(app, t, tournament.displaysettings_general_tablet, t.displaysettings_general_tablet);
			}

			ws.respond(msg, err);
		});
	});
}

function handle_tournament_edit_scoring_format(app, ws, msg) {
	if (! msg.key) {
		return ws.respond(msg, {message: 'Missing key'});
	}
	if (! msg.scoring_format) {
		return ws.respond(msg, {message: 'Missing scoring_format'});
	}

	const key = msg.key;
	const scoring_format = msg.scoring_format;
	app.db.tournaments.findOne({ key }, async (err, tournament) => {
		if (err || !tournament) {
			ws.respond(msg, err);
			return;
		}

		const btp_sync = require('./btp_sync');
		const scoring_formats = tournament.scoring_formats || { formats: [], default_id: null };
		const formats = Array.isArray(scoring_formats.formats) ? scoring_formats.formats.slice() : [];
		const index = formats.findIndex(f => Number(f.id) === Number(scoring_format.id));
		if (index === -1) {
			return ws.respond(msg, {message: 'Unknown scoring format ' + scoring_format.id});
		}

		formats[index] = btp_sync._sanitize_scoring_format(scoring_format);
		const updated_scoring_formats = {
			...scoring_formats,
			formats,
		};

		app.db.tournaments.update(
			{ key },
			{ $set: { scoring_formats: updated_scoring_formats } },
			{ returnUpdatedDocs: true },
			function (err) {
				if (err) {
					ws.respond(msg, err);
					return;
				}
				notify_change(app, key, 'scoring_format_changed', {
					scoring_format: formats[index],
				});
				notify_change(app, key, 'props', {
					scoring_formats: updated_scoring_formats,
				});
				ws.respond(msg, err);
			}
		);
	});
}


function handle_tournament_edit_logo(app, ws, msg) {
	if (! msg.key) {
		return ws.respond(msg, {message: 'Missing key'});
	}
	if (! msg.props) {
		return ws.respond(msg, {message: 'Missing props'});
	}

	const key = msg.key;
	const props = utils.pluck(msg.props, [
		'logo_background_color', 'logo_foreground_color']);

	app.db.tournaments.findOne({ key }, async (err, tournament) => {
		if (err || !tournament) {
			ws.respond(msg, err);
			return;
		}
		app.db.tournaments.update({ key }, { $set: props }, { returnUpdatedDocs: true }, function (err) {
			if (err) {
				ws.respond(msg, err);
				return;
			}

			notify_change(app, key, 'logo_changed', {logo_foreground_color : props.logo_foreground_color, logo_background_color: props.logo_background_color});
			require('./bupws_v2').refresh_tournament(app, key).catch((refresh_err) => {
				console.error('[bup v2] logo color refresh failed', refresh_err);
			});

			ws.respond(msg, err);
		});
	});
}

function handle_certificate_export_mark(app, ws, msg) {
	if (!msg.tournament_key) {
		return ws.respond(msg, { message: 'Missing tournament_key' });
	}
	const event_names = Array.isArray(msg.event_names) ? msg.event_names : [];
	const normalized_event_names = event_names
		.map((event_name) => String(event_name || '').trim())
		.filter(Boolean);

	app.db.tournaments.findOne({ key: msg.tournament_key }, function(err, tournament) {
		if (err || !tournament) {
			return ws.respond(msg, err || { message: 'Tournament not found' });
		}

		const certificate_exports = {
			...(tournament.certificate_exports || {}),
		};
		const exported_at = now_iso(app);
		normalized_event_names.forEach((event_name) => {
			certificate_exports[event_name] = exported_at;
		});

		app.db.tournaments.update(
			{ key: msg.tournament_key },
			{ $set: { certificate_exports } },
			{ returnUpdatedDocs: true },
			function(updateErr) {
				if (updateErr) {
					return ws.respond(msg, updateErr);
				}
				notify_change(app, msg.tournament_key, 'prop_changed', {
					field: 'certificate_exports',
					value: certificate_exports,
				});
				ws.respond(msg, null, { certificate_exports });
			}
		);
	});
}

function handle_certificate_export_reset(app, ws, msg) {
	if (!msg.tournament_key) {
		return ws.respond(msg, { message: 'Missing tournament_key' });
	}
	const event_name = typeof msg.event_name === 'string' ? msg.event_name.trim() : '';
	const reset_all = !!msg.all;

	app.db.tournaments.findOne({ key: msg.tournament_key }, function(err, tournament) {
		if (err || !tournament) {
			return ws.respond(msg, err || { message: 'Tournament not found' });
		}

		let certificate_exports = {
			...(tournament.certificate_exports || {}),
		};
		if (reset_all) {
			certificate_exports = {};
		} else if (event_name) {
			delete certificate_exports[event_name];
		}

		app.db.tournaments.update(
			{ key: msg.tournament_key },
			{ $set: { certificate_exports } },
			{ returnUpdatedDocs: true },
			function(updateErr) {
				if (updateErr) {
					return ws.respond(msg, updateErr);
				}
				notify_change(app, msg.tournament_key, 'prop_changed', {
					field: 'certificate_exports',
					value: certificate_exports,
				});
				ws.respond(msg, null, { certificate_exports });
			}
		);
	});
}

function handle_courts_add(app, ws, msg) {
	if (! msg.tournament_key) {
		return ws.respond(msg, {message: 'Missing tournament_key'});
	}
	const tournament_key = msg.tournament_key;
	if (! msg.nums) {
		return ws.respond(msg, {message: 'Missing nums'});
	}

	const added_courts = msg.nums.map(num => {
		return {
			_id: tournament_key + '_' + num,
			tournament_key,
			num,
			is_active: true,
			has_umpire: true,
			has_service_judge: true,
		};
	});
	app.db.courts.insert(added_courts, function(err) {
		if (err) {
			ws.respond(msg, err);
			return;
		}

		stournament.get_courts(app.db, tournament_key, function(err, all_courts) {
			notify_change(app, tournament_key, 'courts_changed', {all_courts});
			ws.respond(msg, err, {});
		});
	});
}

function handle_court_edit(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'court_id'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const court_id = msg.court_id;

	const query = {
		tournament_key,
		_id: court_id,
	};

	app.db.courts.findOne(query, async (err, court) => {
		if (err || !court) {
			ws.respond(msg, err);
			return;
		}
		const is_active = (msg.is_active != undefined ? msg.is_active : court.is_active);
		const has_umpire = (msg.has_umpire != undefined ? msg.has_umpire : (court.has_umpire != undefined ? court.has_umpire : true));
		const has_service_judge = (msg.has_service_judge != undefined ? msg.has_service_judge : (court.has_service_judge != undefined ? court.has_service_judge : true));
		app.db.courts.update(query, { $set: {is_active, has_umpire, has_service_judge} }, {}, (err) => {
			if(err) {
				ws.respond(msg, err);
				return;
			}
			notify_change(app, msg.tournament_key, 'court_changed', {court_id, is_active, has_umpire, has_service_judge, match_id: court.match_id ?? null});
			ws.respond(msg);
			return;
		});
	});
}

function handle_location_changed(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'location_id', 'highlight', 'preparation_addition', 'meetingpoint_announcement'])) {
		return;
	}
	const location_id = msg.location_id;
	const preparation_addition = msg.preparation_addition;
	const meetingpoint_announcement = msg.meetingpoint_announcement;
	const highlight = msg.highlight;

	const query = {
		tournament_key: msg.tournament_key,
		_id: msg.location_id,
	};

	app.db.locations.findOne(query, async (err, old_location) => {
		if(err) {
			ws.respond(msg, err);
			return;
		}

		app.db.locations.update(query, { $set: {highlight, preparation_addition, meetingpoint_announcement} }, {}, (err) => {
			if(err) {
				ws.respond(msg, err);
				return;
			}

			notify_change(app, msg.tournament_key, 'location_changed', {location_id, highlight, preparation_addition, meetingpoint_announcement});
			notify_change(app, msg.tournament_key, 'location_highlight_changed', {old_location_highlight: old_location.highlight, new_location_highlight: highlight});
			

			const match_querry = {
				tournament_key: msg.tournament_key,
				'setup.highlight': old_location.highlight,
			};
			app.db.matches.update(
				match_querry,
				{ $set: { 'setup.highlight': highlight } },
				{ multi: true, returnUpdatedDocs: true },
				(err, numAffected, affectedDocs) => {
					if (err) {
						ws.respond(msg, err);
						return;
					}
			
					const btp_manager = require('./btp_manager');
			
					// Wenn mehrere Matches aktualisiert wurden:
					if (Array.isArray(affectedDocs)) {
						for (const match of affectedDocs) {
							btp_manager.update_highlight(app, match);
						}
					} else if (affectedDocs) {
						// Falls nur ein Match betroffen war
						btp_manager.update_highlight(app, affectedDocs);
					}
			
					ws.respond(msg);
					return;
				}
			);
		});
	});
}

function generate_tournament_web_url(tournament) {
	var url = "";
	if (tournament.ticker_enabled) {
		url = "https://" + tournament.ticker_url.split("/")[2];
	} else {
		url = "https://" + ((tournament.btp_settings && tournament.btp_settings.tournament_urn) ? tournament.btp_settings.tournament_urn : "www.turnier.de") + "/tournament" + (tournament.tguid ? "/" + tournament.tguid + "/matches" : "s/");
	}
	return url;
}

function _clock_state_response(app) {
	return app.clock ? app.clock.get_state() : null;
}

async function handle_clock_get(app, ws, msg) {
	return ws.respond(msg, null, { clock: _clock_state_response(app) });
}

async function handle_clock_set(app, ws, msg) {
	if (!app.clock) {
		return ws.respond(msg, { message: 'Clock not initialized' });
	}

	let clock_state = null;
	if (msg.mode === 'real') {
		clock_state = await app.clock.set_real();
	} else if (msg.mode === 'fixed') {
		const fixed_ts = Number(msg.fixed_ts);
		if (!Number.isFinite(fixed_ts)) {
			return ws.respond(msg, { message: 'Invalid fixed_ts' });
		}
		clock_state = await app.clock.set_fixed(fixed_ts);
	} else if (msg.mode === 'offset') {
		if (typeof msg.offset_target_ts !== 'undefined' && msg.offset_target_ts !== null && msg.offset_target_ts !== '') {
			const offset_target_ts = Number(msg.offset_target_ts);
			if (!Number.isFinite(offset_target_ts)) {
				return ws.respond(msg, { message: 'Invalid offset_target_ts' });
			}
			clock_state = await app.clock.set_offset_target(offset_target_ts);
		} else {
		const offset_ms = Number(msg.offset_ms);
		if (!Number.isFinite(offset_ms)) {
			return ws.respond(msg, { message: 'Invalid offset_ms' });
		}
		clock_state = await app.clock.set_offset(offset_ms);
		}
	} else {
		return ws.respond(msg, { message: 'Unsupported clock mode ' + msg.mode });
	}

	notify_change(app, msg.tournament_key || null, 'clock_changed', { clock: clock_state });
	return ws.respond(msg, null, { clock: clock_state });
}

function handle_tournament_get(app, ws, msg, trace_done) {
	if (! msg.key) {
		return ws.respond(msg, {message: 'Missing key'});
	}
	const traces = require('./performance/traces');
	if (!traces.capture() && traces.enabled()) return traces.operation('admin_tournament_get', { tournament_key: msg.key, type: 'admin' },
		() => new Promise((resolve, reject) => handle_tournament_get(app, ws, msg, error => error ? reject(error) : resolve()))).catch(() => {});
	const snapshot_span = traces.begin('admin_tournament_snapshot', 'phase');
	const events_ticket = require('./admin_response/event_updates').begin(ws, msg.key, msg.events_delta === 2 ? 2 : msg.events_delta === true);
	// Hold later live updates on this connection from the start of the read.
	// Copying/encoding yields, so updates can commit before the reply is ready.
	const respond_to_client = require('./offload/profile').enabled('admin_response_background') && ws.reserve_response
		? ws.reserve_response(msg) : (error, response) => ws.respond(msg, error, response);
	const respond = (error, response) => {
		require('./admin_response/event_updates').finish(events_ticket, response?.tournament);
		traces.end(snapshot_span, error);
		try { return respond_to_client(error, response); }
		finally { if (trace_done) trace_done(error); }
	};

	require('./admin_response/tournament_read')(app.db, msg.key, !!ws.reserve_response, function (err, tournament) {
		if (!err && !tournament) {
			err = { message: 'No tournament ' + msg.key };
		}
		if (err) {
			respond(err);
			return;
		}
		tournament.certificate_exports = tournament.certificate_exports || {};
		displaysettings_defaults.ensure_default_displaysettings(app, tournament)
			.then(({ tournament: ensured_tournament, displaysettings }) => {
				tournament = ensured_tournament;
				tournament.displaysettings = displaysettings;
				async.parallel([
					function (cb) {
						try {
							const url = generate_tournament_web_url(tournament);
							require('./admin_response/qrcode_cache')(url).then(data => {
								tournament.mainQrCode = data; cb(null);
							}, cb);
						} catch (error) {
							cb(error);
						}
					},
					function(cb) {
						stournament.get_locations(app.db, tournament.key, function(err, locations) {
							tournament.locations = locations;
							cb(err);
						});
					}, function(cb) {
						stournament.get_courts(app.db, tournament.key, function(err, courts) {
							tournament.courts = courts;
							cb(err);
						});
					}, function(cb) {
						stournament.get_umpires(app.db, tournament.key, function(err, umpires) {
							tournament.umpires = umpires;
							cb(err);
						});
					}, function (cb) {
						stournament.get_tabletoperators(app.db, tournament.key, function (err, tabletoperators) {
							tournament.tabletoperators = tabletoperators;
							cb(err);
						});
					}, function(cb) {
						require('./admin_match_data').read_matches(app.db, tournament.key, msg.defer_finished_history === true, function(err, matches) {
							tournament.matches = matches;
							cb(err);
						}, { immutable: !!ws.reserve_response });
					}, function (cb) {
						stournament.get_displays(app, tournament, function (err, displays) {
							tournament.displays = displays;
							cb(err);
						});
					}, function (cb) {
						stournament.get_normalizations(app.db, tournament.key, function (err, normalizations) {
							tournament.normalizations = normalizations;
							cb(err);
						});
					}, function (cb) {
						stournament.get_advertisements(app.db, tournament.key, function (err, advertisements) {
							tournament.advertisements = advertisements;
							cb(err);
						});
					}
				], function(err) {
					if (tournament.scoring_formats && Array.isArray(tournament.scoring_formats.formats)) {
						const btp_sync = require('./btp_sync');
						tournament.scoring_formats = {
							...tournament.scoring_formats,
							formats: tournament.scoring_formats.formats.map(f => btp_sync._sanitize_scoring_format(f)),
						};
					}
					tournament.btp_status = btp_manager.get_status(tournament.key);
					tournament.ticker_status = ticker_manager.get_status(tournament.key);
					tournament.test_clock = _clock_state_response(app);
					_annotate_tournament(tournament);
					if (!err && app.speech) app.speech.loaded(tournament, ws);
					respond(err, {tournament});
				});
			})
			.catch((ensureErr) => respond(ensureErr));
	});
}

async function async_handle_preparation_selection_get(app, ws, msg) {
	return require('./performance/traces').operation('admin_preparation_selection', { type: 'admin', tournament_key: msg.tournament_key },
		() => preparation_selection_response(app, ws, msg));
}

async function preparation_selection_response(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key'])) {
		return;
	}

	const service = require('./call_status')(app);
	const delivery = require('./admin_response/call_status');
	const streaming = !!(ws.sendmsg && ws.respond_background);
	const ticket = streaming ? delivery.begin(ws, msg.tournament_key, msg.call_status_delta) : null;
	let value;
	try { value = await service.snapshot(msg.tournament_key, {
		cache: typeof ws.respond_background === 'function',
	}); } catch (error) { return ws.respond(msg,error); }
	if (ws.sendmsg && ws.respond_background) { service.unwatch(ws); service.watch(msg.tournament_key, ws); }
	if (ticket) delivery.finish(ticket, value);
	// Each response adapter adds its own type/rid to the envelope. Only the
	// immutable selection data and revision are shared between connections.
	return (ws.respond_background || ws.respond).call(ws, msg, null, { ...value, call_status_subscribed:streaming });
}

async function async_handle_preparation_selection_execute(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'location_id'])) {
		return;
	}

	const match_utils = require('./match_utils');
	try {
		const task = update_queue.locks(
			preparation_selection_execute_locks(msg.tournament_key),
			update_queue.named('preparation_selection_execute', async () => {
			const tournament = await app.db.tournaments.findOne_async({ key: msg.tournament_key });
			if (!tournament) {
				throw new Error('Cannot find tournament ' + msg.tournament_key);
			}

			const selection = await match_automation.fetch_location_preparation_selection(app, msg.tournament_key, msg.location_id, {
				now_ts: now_ms(app),
			});
			const called_matches = [];

			for (const match of selection.selected_matches) {
				await new Promise((resolve, reject) => {
					match_utils.call_match_in_preparation(app, tournament, match, msg.location_id, (err) => {
						if (err) return reject(err);
						called_matches.push({
							_id: match._id,
							match_num: match?.setup?.match_num,
						});
						resolve(null);
					});
				});
			}

			return called_matches;
		}));
		const called_matches = await update_queue.instance().execute(task);

		return ws.respond(msg, null, {
			location_id: msg.location_id,
			called_matches,
		});
	} catch (err) {
		return ws.respond(msg, err);
	}
}

function handle_create_tournament(app, ws, msg) {
	if (! msg.key) {
		return ws.respond(msg, {message: 'Missing key'});
	}

	const t = {
		key: msg.key,
	};

	app.db.tournaments.insert(t, function(err) {
		ws.respond(msg, err);
	});
}

function compact_datastore(datastore) {
	return new Promise((resolve) => {
		if (!datastore || !datastore.filename || !datastore.persistence || typeof datastore.persistence.compactDatafile !== 'function' || typeof datastore.once !== 'function') {
			resolve();
			return;
		}
		datastore.once('compaction.done', resolve);
		datastore.persistence.compactDatafile();
	});
}

async function reset_tournament_to_empty_default(app, tournament_key) {
	const tournament = await app.db.tournaments.findOne_async({ key: tournament_key });
	if (!tournament) {
		throw new Error('No tournament ' + tournament_key);
	}

	const reset_ts = now_ms(app);
	const tournament_patch = {
		name: 'Default',
		events: { events: [] },
		certificate_exports: {},
		registration_dbv_rankings: {},
		btp_enabled: false,
		btp_autofetch_enabled: false,
		last_reset_ts: reset_ts,
	};

	await app.db.matches.remove_async({ tournament_key }, { multi: true });
	await app.db.tabletoperators.remove_async({ tournament_key }, { multi: true });
	await app.db.logs.remove_async({ tournament_key }, { multi: true });
	await app.db.courts.remove_async({ tournament_key }, { multi: true });
	await app.db.locations.remove_async({ tournament_key }, { multi: true });
	await app.db.umpires.remove_async({ tournament_key }, { multi: true });
	await app.db.display_court_displaysettings.update_async(
		{},
		{ $unset: { court_id: true } },
		{ multi: true }
	);
	await Promise.all([
		compact_datastore(app.db.matches),
		compact_datastore(app.db.tabletoperators),
		compact_datastore(app.db.logs),
		compact_datastore(app.db.courts),
		compact_datastore(app.db.locations),
		compact_datastore(app.db.umpires),
		compact_datastore(app.db.display_court_displaysettings),
	]);

	const [, updated_tournament] = await app.db.tournaments.update_async(
		{ key: tournament_key },
		{ $set: tournament_patch, $unset: { tguid: true, registration_player_statuses: true, btp_payments: true, accounting_entries: true, accounting_items: true, accounting_documents: true, accounting_expenses: true, accounting_cash_deposits: true, accounting_cash: true, accounting_payment_recipient: true, accounting_payment_bank: true, accounting_payment_iban: true, accounting_payment_bic: true, accounting_invoice_due_days: true, accounting_document_stamp_enabled: true, accounting_document_signature_mode: true, accounting_event_period_enabled: true, accounting_event_period_text: true, accounting_letterhead_first_pdf: true, accounting_letterhead_follow_pdf: true, accounting_letterhead_first_page_number_enabled: true, accounting_letterhead_layout: true } },
		{ returnUpdatedDocs: true },
	);

	await displaysettings_defaults.ensure_default_displaysettings(app, updated_tournament || { ...tournament, ...tournament_patch });
	btp_manager.reconfigure(app, updated_tournament || { ...tournament, ...tournament_patch });
	return {
		tournament_key,
		tournament: updated_tournament || { ...tournament, ...tournament_patch },
		reset_ts,
	};
}

async function handle_tournament_reset(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key'])) {
		return;
	}
	if (msg.target != null && msg.target !== 'bts') return ws.respond(msg, {message:'Das vollständige Leeren des Turnierbestands wird nur für BTS unterstützt.'});
	if (typeof msg.tournament_key !== 'string' || !msg.tournament_key) return ws.respond(msg,{message:'Ungültiges Turnier.'});

	try {
		const result = await reset_tournament_to_empty_default(app, msg.tournament_key);
		notify_change(app, msg.tournament_key, 'tournament_reset', {
			tournament: result.tournament,
			reset_ts: result.reset_ts,
		});
		const bupws = require('./bupws');
		bupws.refresh_protocol_mode(app, msg.tournament_key).catch((refreshErr) => {
			console.warn('[bts] failed to refresh BUP clients after tournament reset', refreshErr && (refreshErr.stack || refreshErr.message || String(refreshErr)));
		});
		return ws.respond(msg, null, result);
	} catch (err) {
		return ws.respond(msg, err);
	}
}

const PLAYER_PAUSE_RESET_TS = Date.UTC(2000, 0, 1, 0, 0, 0, 0);

function collect_players_for_pause_reset(matches) {
	const players_by_btp_id = new Map();
	for (const match of matches || []) {
		for (const team of match?.setup?.teams || []) {
			for (const player of team?.players || []) {
				if (!player || !player.btp_id) {
					continue;
				}
				const reset_player = players_by_btp_id.get(player.btp_id) || {
					btp_id: player.btp_id,
					last_time_on_court_ts: PLAYER_PAUSE_RESET_TS,
				};
				if (player.checked_in !== undefined) {
					reset_player.checked_in = player.checked_in;
				}
				players_by_btp_id.set(player.btp_id, reset_player);
			}
		}
	}
	return Array.from(players_by_btp_id.values());
}

function clear_player_pause_fields_in_match(match) {
	let changed = false;
	for (const team of match?.setup?.teams || []) {
		for (const player of team?.players || []) {
			if (!player) {
				continue;
			}
			for (const field of [
				'last_time_on_court_ts',
				'tablet_last_time_on_court_ts',
				'tablet_break_until_ts',
			]) {
				if (player[field] !== undefined) {
					delete player[field];
					changed = true;
				}
			}
			if (player.tablet_break_active !== undefined && player.tablet_break_active !== false) {
				player.tablet_break_active = false;
				changed = true;
			}
		}
	}
	return changed;
}

async function reset_player_pause_times(app, tournament_key, {target = 'both'} = {}) {
	if (!['bts', 'both'].includes(target)) throw new Error('Ungültiges Ziel für das Zurücksetzen.');
	const tournament = await app.db.tournaments.findOne_async({ key: tournament_key });
	if (!tournament) {
		throw new Error('No tournament ' + tournament_key);
	}
	if (target === 'both' && !tournament.btp_enabled) {
		throw new Error('BTP-Anbindung ist nicht aktiviert. Pausenzeiten können nicht sicher in BTP zurückgesetzt werden.');
	}
	if (target === 'both' && tournament.btp_readonly) {
		throw new Error('BTP ist im Nur-Lesen-Modus. Pausenzeiten können nicht in BTP zurückgesetzt werden.');
	}

	const matches = await app.db.matches.find_async({ tournament_key });
	const players_to_update = collect_players_for_pause_reset(matches);
	if (target === 'both' && players_to_update.length > 0) {
		const btp_update_queued = btp_manager.update_players(app, tournament_key, players_to_update);
		if (!btp_update_queued) {
			throw new Error('BTP-Verbindung ist nicht bereit. Bitte BTP verbinden und erneut versuchen.');
		}
	}

	let changed_matches = 0;
	for (const match of matches) {
		const setup_changes = new SetupChanges(match.setup);
		if (!clear_player_pause_fields_in_match(match)) {
			continue;
		}
		changed_matches++;
		await app.db.matches.update_async(
			{ _id: match._id, tournament_key },
			setup_changes.update(match.setup),
			{},
		);
	}

	return {
		tournament_key,
		reset_ts: now_ms(app),
		player_count: players_to_update.length,
		changed_matches,
	};
}

async function handle_court_assignments_reset(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key'])) return;
	try {
		const result = await require('./court_assignments_reset').reset(app, msg.tournament_key,
			value => notify_change(app, msg.tournament_key, 'court_assignments_reset', value));
		return ws.respond(msg, null, result);
	} catch (err) {
		return ws.respond(msg, err);
	}
}

async function handle_player_pause_reset(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key'])) {
		return;
	}

	try {
		const result = await reset_player_pause_times(app, msg.tournament_key);
		notify_change(app, msg.tournament_key, 'player_pause_reset', result);
		return ws.respond(msg, null, result);
	} catch (err) {
		return ws.respond(msg, err);
	}
}

async function handle_debug_random_results(app, ws, msg) {
	if (!_require_msg(ws,msg,['tournament_key','action'])) return;
	try {
		const random = require('./random_results');
		if (!['preview','execute'].includes(msg.action)) throw new Error('Ungültige Aktion für Zufallsergebnisse.');
		const result = msg.action === 'preview' ? await random.preview(app,msg.tournament_key,msg.limit) :
			await random.execute(app,msg.tournament_key,msg.token);
		return ws.respond(msg,null,result);
	} catch (error) {return ws.respond(msg,error);}
}

async function handle_maintenance_reset(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'target', 'actions'])) return;
	if (typeof msg.tournament_key !== 'string' || !msg.tournament_key) return ws.respond(msg,{message:'Ungültiges Turnier.'});
	try {
		const maintenance = require('./maintenance_reset'), plan = maintenance.validate(msg);
		const tournament = await app.db.tournaments.findOne_async({key:msg.tournament_key});
		if (!tournament) throw new Error('Turnier nicht gefunden.');
		if (plan.target === 'both' && (!tournament.btp_enabled || tournament.btp_readonly || btp_manager.get_status(msg.tournament_key)?.status !== 'connected')) {
			throw new Error('Für BTS und BTP muss BTP schreibend verbunden sein. Es wurde nichts zurückgesetzt.');
		}
		const result = await maintenance.execute(plan, {
			match_results:(target,match_ids) => require('./match_results_reset').reset(app,msg.tournament_key,{target,match_ids},
				(type,value) => notify_change(app,msg.tournament_key,type,value)),
			court_assignments:target => require('./court_assignments_reset').reset(app,msg.tournament_key,
				value => notify_change(app,msg.tournament_key,'court_assignments_reset',value),{target}),
			player_pauses:async target => {
				const result = await reset_player_pause_times(app,msg.tournament_key,{target});
				notify_change(app,msg.tournament_key,'player_pause_reset',result);return result;
			},
			player_checkins:target => require('./player_checkin_reset').reset(app,msg.tournament_key,{target},
				(type,value) => notify_change(app,msg.tournament_key,type,value)),
		});
		if (plan.target === 'both' && plan.actions.includes('match_results')) btp_manager.fetch(msg.tournament_key);
		return ws.respond(msg,null,result);
	} catch (error) {
		return ws.respond(msg,{message:error.message,completed:error.completed || [],failed:error.failed}, {results:error.results || {}});
	}
}

function _extract_setup(msg_setup) {
	const setup = utils.pluck(msg_setup, [
		'court_id',
		'event_name',
		'match_name',
		'match_num',
		'now_on_court',
		'umpire',
		'service_judge_name',
		'service_judge',
		'highlight',
		'is_doubles',
		'is_match',
		'incomplete',
		'links',
		'scheduled_time_str',
		'scheduled_date',
		'scoring_format',
		'called_timestamp',
		'preparation_call_timestamp',
		'location_id',
		'teams',
		'team_competition',
		'tabletoperators',
		'override_colors',
		'warmup',
		'warmup_ready',
		'warmup_start',
	]);
	if (!setup.match_name && setup.match_num) {
		setup.match_name = '# ' + setup.match_num;
	}

	return setup;
}

function handle_match_add(app, ws, msg) {
	if (! msg.tournament_key) {
		return ws.respond(msg, {message: 'Missing tournament_key'});
	}
	if (! msg.setup) {
		return ws.respond(msg, {message: 'Missing setup'});
	}
	const tournament_key = msg.tournament_key;

	const match = {
		tournament_key,
		setup: _extract_setup(msg.setup),
		presses: [],
	};
	app.db.matches.insert(match, function(err, inserted_m) {
		if (err) {
			ws.respond(msg, err);
			return;
		}
		notify_change(app, tournament_key, 'match_add', {match: inserted_m});
		ws.respond(msg, err);
	});
}

function handle_normalization_add(app, ws, msg) {
	if (!msg.tournament_key) {
		return ws.respond(msg, { message: 'Missing tournament_key' });
	}

	if (!msg.normalization) {
		return ws.respond(msg, { message: 'Missing required normalization' });
	}

	app.db.normalizations.insert(msg.normalization, function (err, inserted_normalization) {
		if (err) {
			ws.respond(msg, err);
			return;
		}
		notify_change(app, msg.tournament_key, 'normalization_add', { normalization: inserted_normalization });
		ws.respond(msg, null, {normalization: inserted_normalization});
	});
}
function handle_normalization_remove(app, ws, msg) {
	if (!msg.tournament_key) {
		return ws.respond(msg, { message: 'Missing tournament_key' });
	}

	if (!msg.normalization_id) {
		return ws.respond(msg, { message: 'Missing required normalization' });
	}

	const query = { _id: msg.normalization_id };
	app.db.normalizations.remove(query, {}, (err) => {
		if (err) return ws.respond(msg, err);
		notify_change(app, msg.tournament_key, 'normalization_removed', {normalization_id: msg.normalization_id});
		ws.respond(msg, null, {});
	});
}
function handle_advertisement_add(app, ws, msg) {
	if (!msg.tournament_key) {
		return ws.respond(msg, { message: 'Missing tournament_key' });
	}

	if (!msg.advertisement) {
		return ws.respond(msg, { message: 'Missing required advertisement' });
	}

	app.db.advertisements.insert(msg.advertisement, function (err, inserted_advertisement) {
		if (err) {
			ws.respond(msg, err);
			return;
		}
		notify_change(app, msg.tournament_key, 'advertisement_add', { advertisement: inserted_advertisement });
		const bupws = require('./bupws');
		bupws.send_advertisement_add(app, msg.tournament_key,inserted_advertisement);
		ws.respond(msg, null, {advertisement: inserted_advertisement});
	});
}

function handle_advertisement_remove(app, ws, msg) {
	if (!msg.tournament_key) {
		return ws.respond(msg, { message: 'Missing tournament_key' });
	}

	if (!msg.advertisement_id) {
		return ws.respond(msg, { message: 'Missing required advertisement' });
	}

	const query = { _id: msg.advertisement_id };
	app.db.advertisements.remove(query, {}, (err) => {
		if (err) return ws.respond(msg, err);
		notify_change(app, msg.tournament_key, 'advertisement_removed', { advertisement_id: msg.advertisement_id });
		const bupws = require('./bupws');
		bupws.send_advertisement_remove(app, msg.tournament_key,msg.advertisement_id);
		ws.respond(msg, null, {});
	});
}

function handle_tabletoperator_move_up(app, ws, msg) {
	if (!msg.tournament_key) {
		return ws.respond(msg, { message: 'Missing tournament_key' });
	}
	if (!msg.tabletoperator) {
		return ws.respond(msg, { message: 'Missing tabletoperator' });
	}
	const tournament_key = msg.tournament_key;
	const tabletoperator = msg.tabletoperator

	const tabletoperator_querry = { 'tournament_key': msg.tournament_key, court: null };

	
	app.db.tabletoperators.find(tabletoperator_querry).sort({ 'start_ts': 1 }).exec((err, tabletoperators) => {
		if (err) {
			ws.respond(msg, err);
			return;
		}
		
		let start_ts_1 = 0;
		let start_ts_2 = 0;
		let index = 0;

		while (index <  tabletoperators.length && tabletoperators[index]._id != tabletoperator._id) {
			start_ts_2 = start_ts_1;
			start_ts_1 = tabletoperators[index].start_ts;
			index++;
		}
		app.db.tabletoperators.update({ _id: tabletoperator._id, tournament_key: tournament_key }, { $set: { start_ts: (start_ts_1 + start_ts_2)/2 } }, { returnUpdatedDocs: true}, function (err, numAffected, changed_tabletoperator) {
			if (err) {
				ws.respond(msg, err);
				return;
			}
			notify_change(app, tournament_key, 'tabletoperator_moved_up', { tabletoperator: changed_tabletoperator });
		});
	});
}

function handle_tabletoperator_move_down(app, ws, msg) {
	if (!msg.tournament_key) {
		return ws.respond(msg, { message: 'Missing tournament_key' });
	}
	if (!msg.tabletoperator) {
		return ws.respond(msg, { message: 'Missing tabletoperator' });
	}
	const tournament_key = msg.tournament_key;
	const tabletoperator = msg.tabletoperator

	const tabletoperator_querry = { 'tournament_key': msg.tournament_key, court: null };

	
	app.db.tabletoperators.find(tabletoperator_querry).sort({ 'start_ts': -1 }).exec((err, tabletoperators) => {
		if (err) {
			ws.respond(msg, err);
			return;
		}
		
		let start_ts_1 = now_ms(app);
		let start_ts_2 = now_ms(app);
		let index = 0;

		while (index <  tabletoperators.length && tabletoperators[index]._id != tabletoperator._id) {
			start_ts_2 = start_ts_1;
			start_ts_1 = tabletoperators[index].start_ts;
			index++;
		}
		app.db.tabletoperators.update({ _id: tabletoperator._id, tournament_key: tournament_key }, { $set: { start_ts: (start_ts_1 + start_ts_2)/2 } }, { returnUpdatedDocs: true}, function (err, numAffected, changed_tabletoperator) {
			if (err) {
				ws.respond(msg, err);
				return;
			}
			notify_change(app, tournament_key, 'tabletoperator_moved_up', { tabletoperator: changed_tabletoperator });
		});
	});
}
function handle_tabletoperator_remove(app, ws, msg) {
	if (!msg.tournament_key) {
		return ws.respond(msg, { message: 'Missing tournament_key' });
	}
	if (!msg.tabletoperator) {
		return ws.respond(msg, { message: 'Missing tabletoperator' });
	}
	const tournament_key = msg.tournament_key;
	const tabletoperator = msg.tabletoperator
	app.db.tabletoperators.update({ _id: tabletoperator._id, tournament_key: tournament_key }, { $set: { court: -1 } }, { returnUpdatedDocs: true}, function (err, numAffected, changed_tabletoperator) {
		if (err) {
			ws.respond(msg, err);
			return;
		}
		const released_ids = [...new Set((Array.isArray(tabletoperator.tabletoperator) ? tabletoperator.tabletoperator : [])
			.map((participant) => Number(participant && participant.btp_id))
			.filter((btp_id) => Number.isFinite(btp_id) && btp_id !== -1))];
		_release_tabletoperator_player_flags(app, tournament_key, released_ids, (release_err) => {
			if (release_err) {
				ws.respond(msg, release_err);
				return;
			}
			notify_change(app, tournament_key, 'tabletoperator_removed', { tabletoperator: changed_tabletoperator });
			ws.respond(msg);
		});
	});
}

function handle_tabletoperator_add(app, ws, msg) {
	if (!msg.tournament_key) return ws.respond(msg, { message: 'Missing tournament_key' });
	const tournament_key = msg.tournament_key;
	// Check and insert under the same resource lock, including requests from
	// different browsers. Court assignments use this lock as well.
	return update_queue.execute_locked([update_queue.lock_keys.tabletoperators(tournament_key)],
		update_queue.named('handle_tabletoperator_add', async () => {
			const tournament = await promisify(app.db.tournaments.findOne.bind(app.db.tournaments))({ key: tournament_key });
			if (!tournament) throw new Error('Tournament not found');
			let players = msg.match?.setup?.teams?.[msg.team_id]?.players;
			if (!players && msg.tabletoperator_name) {
				const player = await new Promise((resolve, reject) => {
					_find_tabletoperator_replacement_participant(app, tournament_key, msg.tabletoperator_name,
						msg.tabletoperator_btp_id, (error, participant) => error ? reject(error) : resolve(participant));
				});
				players = [{
					asian_name: !!player?.asian_name,
					name: _tabletoperator_display_name(player) || msg.tabletoperator_name,
					firstname: player?.firstname || '', lastname: player?.lastname || '',
					btp_id: tabletoperator_waiting.id(player) ?? -1, state: player?.state || null,
				}];
			}
			if (!players?.length) throw new Error('Not enough information to add a tablet operator to the list');
			// This restriction applies to manual additions only. The finish path
			// must enqueue the losing team even before old court flags are cleared.
			const matches = await require('./preparation_selection/model_reads').read(app, tournament_key, 'matches', true);
			const activity = tabletoperator_waiting.activity_index(matches);
			if (players.some(player => activity.playing.has(player))) throw new Error('Player is already playing or operating a tablet on a court');
			if (players.some(player => activity.preparing.has(player))) throw new Error('Player is already called in preparation');
			const entries = await promisify(app.db.tabletoperators.find.bind(app.db.tabletoperators))({ tournament_key, court: null });
			const waiting = tabletoperator_waiting.index(entries, tournament.tabletoperator_with_state_enabled);
			const additions = [];
			for (const player of players) {
				if (waiting.has(player)) continue;
				const participant = tabletoperator_waiting.participant(player, tournament.tabletoperator_with_state_enabled);
				waiting.add(participant);
				additions.push({
					tournament_key, tabletoperator: [participant], match_id: 'manually_added',
					start_ts: now_ms(app), end_ts: null, court: null, played_on_court: null,
				});
			}
			if (!additions.length) throw new Error('This person is already on the waiting list');
			return promisify(app.db.tabletoperators.insert.bind(app.db.tabletoperators))(additions);
		})).then(inserted => {
		for (const tabletoperator of inserted) notify_change(app, tournament_key, 'tabletoperator_add', { tabletoperator });
		trigger_auto_call_after_readiness_change(app, tournament_key);
		ws.respond(msg);
	}, error => ws.respond(msg, error));
}

function _clone_match_tabletoperators(tabletoperators) {
	if (!Array.isArray(tabletoperators)) {
		return [];
	}
	return tabletoperators.map((participant) => ({ ...participant }));
}

function _normalize_tabletoperator_participants_for_assignment(tabletoperators, court_id) {
	return _clone_match_tabletoperators(tabletoperators).map((participant) => ({
		...participant,
		now_tablet_on_court: court_id || false,
		now_playing_on_court: false,
		tablet_break_active: false,
	}));
}

function _normalize_tabletoperator_participants_for_waiting_list(tabletoperators) {
	return _clone_match_tabletoperators(tabletoperators).map((participant) => ({
		...participant,
		now_tablet_on_court: false,
		now_playing_on_court: false,
		tablet_break_active: false,
	}));
}

function _tabletoperator_release_participant_index(value) {
	if (typeof value !== 'string' || !value.startsWith(TABLETOPERATOR_RELEASE_PARTICIPANT_PREFIX)) {
		return null;
	}
	const index = Number(value.slice(TABLETOPERATOR_RELEASE_PARTICIPANT_PREFIX.length));
	return Number.isInteger(index) && index >= 0 ? index : null;
}

function _tabletoperator_display_name(participant) {
	if (!participant) {
		return '';
	}
	return participant.name || [participant.firstname, participant.lastname].filter(Boolean).join(' ').trim();
}

function _normalize_tabletoperator_lookup_name(name) {
	return String(name || '')
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.toLocaleLowerCase();
}

function _tabletoperator_participant_match_keys(tabletoperators) {
	const ids = new Set();
	const names = new Set();
	_clone_match_tabletoperators(tabletoperators).forEach((participant) => {
		const btp_id = Number(participant && participant.btp_id);
		if (Number.isFinite(btp_id) && btp_id !== -1) {
			ids.add(btp_id);
		}
		const name = _normalize_tabletoperator_lookup_name(_tabletoperator_display_name(participant));
		if (name) {
			names.add(name);
		}
	});
	return { ids, names };
}

function _tabletoperator_participant_matches(player, match_keys) {
	if (!player) {
		return false;
	}
	const player_btp_id = Number(player.btp_id);
	if (Number.isFinite(player_btp_id) && player_btp_id !== -1) {
		return match_keys.ids.has(player_btp_id);
	}
	const player_name = _normalize_tabletoperator_lookup_name(_tabletoperator_display_name(player));
	return !!player_name && match_keys.names.has(player_name);
}

function _parse_tabletoperator_replacement_name(value, btp_id_value) {
	const raw = typeof value === 'string' ? value.trim() : '';
	if (!raw) {
		return null;
	}
	const provided_btp_id = tabletoperator_waiting.id({ btp_id: btp_id_value });
	if (provided_btp_id != null) {
		return {
			name: raw,
			btp_id: provided_btp_id,
		};
	}
	const btp_id_match = raw.match(/^(.*?)\s*\[#(-?\d+)\]\s*$/);
	if (!btp_id_match) {
		return {
			name: raw,
			btp_id: null,
		};
	}
	return {
		name: btp_id_match[1].trim(),
		btp_id: Number(btp_id_match[2]),
	};
}

function _find_tabletoperator_replacement_participant(app, tournament_key, value, btp_id_value, callback) {
	const parsed = _parse_tabletoperator_replacement_name(value, btp_id_value);
	if (!parsed) {
		return callback(null, null);
	}

	app.db.matches.find({ tournament_key }, (find_err, matches) => {
		if (find_err) {
			return callback(find_err);
		}

		const normalized_name = _normalize_tabletoperator_lookup_name(parsed.name);
		let fallback_by_name = null;
		for (const match of matches || []) {
			for (const team of (match?.setup?.teams || [])) {
				for (const player of (team?.players || [])) {
					if (!player) {
						continue;
					}
					const player_btp_id = Number(player.btp_id);
					if (parsed.btp_id !== null && Number.isFinite(parsed.btp_id) && player_btp_id === parsed.btp_id) {
						const participant = { ...player };
						participant.name = _tabletoperator_display_name(participant) || parsed.name;
						return callback(null, participant);
					}
					if (!fallback_by_name && _normalize_tabletoperator_lookup_name(_tabletoperator_display_name(player)) === normalized_name) {
						fallback_by_name = { ...player };
					}
				}
			}
		}

		if (fallback_by_name) {
			fallback_by_name.name = _tabletoperator_display_name(fallback_by_name) || parsed.name;
			return callback(null, fallback_by_name);
		}

		return callback(null, {
			name: parsed.name,
			btp_id: -1,
		});
	});
}

function _release_tabletoperator_player_flags(app, tournament_key, released_ids, callback) {
	if (!released_ids.length) {
		return callback(null);
	}
	const released_id_set = new Set(released_ids);
	const match_utils = require('./match_utils');

	app.db.tournaments.findOne({ key: tournament_key }, (tournament_err, tournament) => {
		if (tournament_err) {
			return callback(tournament_err);
		}
		const check_in_per_match = !!(tournament?.btp_settings?.check_in_per_match);

		app.db.matches.find({ tournament_key }, (find_err, matches) => {
			if (find_err) {
				return callback(find_err);
			}

			const players_to_update = [];
			async.each(matches || [], (match, cb) => {
				if (!match?.setup) {
					return cb(null);
				}

				const setup_changes = new SetupChanges(match.setup);
				let changed = false;
				if (Array.isArray(match.setup.tabletoperators)) {
					const next_tabletoperators = match.setup.tabletoperators.filter((participant) => {
						const participant_btp_id = participant && Number(participant.btp_id);
						return !Number.isFinite(participant_btp_id) || !released_id_set.has(participant_btp_id);
					});
					if (next_tabletoperators.length !== match.setup.tabletoperators.length) {
						if (next_tabletoperators.length > 0) {
							match.setup.tabletoperators = next_tabletoperators;
						} else {
							delete match.setup.tabletoperators;
						}
						changed = true;
					}
				}
				(match.setup.teams || []).forEach((team) => {
					(team?.players || []).forEach((player) => {
						const player_btp_id = player && Number(player.btp_id);
						if (!player || !Number.isFinite(player_btp_id) || !released_id_set.has(player_btp_id)) {
							return;
						}
						const should_mark_globally_checked_in = !check_in_per_match && player.checked_in === false;
						if (player.now_tablet_on_court || player.tablet_break_active || should_mark_globally_checked_in) {
							player.now_tablet_on_court = false;
							player.tablet_break_active = false;
							if (should_mark_globally_checked_in) {
								player.checked_in = true;
								players_to_update.push(player);
							}
							changed = true;
						}
					});
				});

				if (!changed) {
					return cb(null);
				}
				app.db.matches.update({ _id: match._id, tournament_key }, setup_changes.update(match.setup), { returnUpdatedDocs: true }, (update_err, _count, updated) => {
					if (update_err) {
						return cb(update_err);
					}
					const current = updated || match;
					notify_change(app, tournament_key, 'update_player_status', {
						match__id: current._id,
						btp_winner: current.btp_winner,
						setup: current.setup,
					});
					notify_change(app, tournament_key, 'match_edit', {
						match__id: current._id,
						match: current,
					});
					return cb(null);
				});
			}, (each_err) => {
				if (each_err) {
					return callback(each_err);
				}
				if (players_to_update.length > 0) {
					btp_manager.update_players(app, tournament_key, players_to_update);
				}
				match_utils.queue_reconcile_player_court_flags(app, tournament_key);
				return callback(null);
			});
		});
	});
}

function _set_tabletoperator_player_flags(app, tournament_key, assigned_tabletoperators, court_id, callback) {
	const assigned_match_keys = _tabletoperator_participant_match_keys(assigned_tabletoperators);
	if (!assigned_match_keys.ids.size && !assigned_match_keys.names.size) {
		return callback(null);
	}

	app.db.matches.find({ tournament_key }, (find_err, matches) => {
		if (find_err) {
			return callback(find_err);
		}

		const players_to_update = [];
		async.each(matches || [], (match, cb) => {
			if (!match?.setup) {
				return cb(null);
			}

			const setup_changes = new SetupChanges(match.setup);
			let changed = false;
			(match.setup.teams || []).forEach((team) => {
				(team?.players || []).forEach((player) => {
					if (!_tabletoperator_participant_matches(player, assigned_match_keys)) {
						return;
					}
					if (player.now_tablet_on_court !== court_id || player.now_playing_on_court || player.checked_in !== false || player.tablet_break_active !== false) {
						player.now_tablet_on_court = court_id;
						player.now_playing_on_court = false;
						player.checked_in = false;
						player.tablet_break_active = false;
						players_to_update.push(player);
						changed = true;
					}
				});
			});

			if (!changed) {
				return cb(null);
			}
			app.db.matches.update({ _id: match._id, tournament_key }, setup_changes.update(match.setup), { returnUpdatedDocs: true }, (update_err, numAffected, changed_match) => {
				if (update_err) {
					return cb(update_err);
				}
				const update_match = changed_match || match;
				notify_change(app, tournament_key, 'update_player_status', {
					match__id: update_match._id,
					btp_winner: update_match.btp_winner,
					setup: update_match.setup,
				});
				notify_change(app, tournament_key, 'match_edit', {
					match__id: update_match._id,
					match: update_match,
				});
				return cb(null);
			});
		}, (each_err) => {
			if (each_err) {
				return callback(each_err);
			}
			if (players_to_update.length > 0) {
				btp_manager.update_players(app, tournament_key, players_to_update);
			}
			const match_utils = require('./match_utils');
			match_utils.queue_reconcile_player_court_flags(app, tournament_key);
			require('./match_reconciliation/tablet_queue').remove_waiting(app, tournament_key, assigned_tabletoperators)
				.then(() => callback(null), callback);
		});
	});
}

function _replace_match_edit_tabletoperator(app, tournament_key, old_match, setup, tabletoperator_assignment_id, replacement_name, replacement_btp_id, callback) {
	const current_tabletoperators = Array.isArray(old_match?.setup?.tabletoperators)
		? old_match.setup.tabletoperators
		: [];
	const release_participant_index = _tabletoperator_release_participant_index(tabletoperator_assignment_id);
	const assignment_court_id = setup?.court_id || old_match?.setup?.court_id || false;

	_find_tabletoperator_replacement_participant(app, tournament_key, replacement_name, replacement_btp_id, async (find_err, replacement_participant) => {
		if (find_err) {
			return callback(find_err);
		}
		if (!replacement_participant) {
			return callback(null);
		}

		const replace_single = release_participant_index !== null;
		const released_tabletoperators = replace_single
			? current_tabletoperators.filter((participant, index) => index === release_participant_index)
			: current_tabletoperators;
		if (replace_single && released_tabletoperators.length === 0) {
			return callback(new Error('Tabletoperator for replacement not found in match'));
		}
		const released_ids = [...new Set(released_tabletoperators
			.map((participant) => Number(participant && participant.btp_id))
			.filter((btp_id) => Number.isFinite(btp_id) && btp_id !== -1))];

		const next_tabletoperators = replace_single
			? current_tabletoperators.map((participant, index) => index === release_participant_index ? replacement_participant : participant)
			: [replacement_participant];
		try {
			await require('./match_reconciliation/tablet_queue').validate_match(app, tournament_key,
				{ _id: old_match._id, setup: { ...setup, tabletoperators: next_tabletoperators } });
		} catch (activity_error) { return callback(activity_error); }

		setup.tabletoperators = _normalize_tabletoperator_participants_for_assignment(next_tabletoperators, assignment_court_id);
		if (!assignment_court_id) {
			return callback(null);
		}

		_release_tabletoperator_player_flags(app, tournament_key, released_ids, (release_err) => {
			if (release_err) {
				return callback(release_err);
			}
			_set_tabletoperator_player_flags(app, tournament_key, setup.tabletoperators, assignment_court_id, callback);
		});
	});
}

function _apply_match_edit_tabletoperator_assignment(app, tournament_key, old_match, setup, tabletoperator_assignment_id, replacement_name, replacement_btp_id, callback) {
	if (replacement_name && String(replacement_name).trim()) {
		return _replace_match_edit_tabletoperator(app, tournament_key, old_match, setup, tabletoperator_assignment_id, replacement_name, replacement_btp_id, callback);
	}
	if (!tabletoperator_assignment_id) {
		return callback(null);
	}
	const release_participant_index = _tabletoperator_release_participant_index(tabletoperator_assignment_id);

	if (tabletoperator_assignment_id === TABLETOPERATOR_RELEASE_SELECTION || release_participant_index !== null) {
		const current_tabletoperators = Array.isArray(old_match?.setup?.tabletoperators)
			? old_match.setup.tabletoperators
			: [];
		const released_tabletoperators = tabletoperator_assignment_id === TABLETOPERATOR_RELEASE_SELECTION
			? current_tabletoperators
			: current_tabletoperators.filter((participant, index) => index === release_participant_index);
		if (released_tabletoperators.length === 0) {
			return callback(new Error('Tabletoperator for release not found in match'));
		}
		const released_ids = [...new Set(released_tabletoperators
			.map((participant) => Number(participant && participant.btp_id))
			.filter((btp_id) => Number.isFinite(btp_id) && btp_id !== -1))];
		const remaining_tabletoperators = tabletoperator_assignment_id === TABLETOPERATOR_RELEASE_SELECTION
			? []
			: current_tabletoperators.filter((participant, index) => index !== release_participant_index);
		if (remaining_tabletoperators.length > 0) {
			setup.tabletoperators = _normalize_tabletoperator_participants_for_assignment(remaining_tabletoperators, setup.court_id);
		} else {
			delete setup.tabletoperators;
		}
		return _release_tabletoperator_player_flags(app, tournament_key, released_ids, callback);
	}

	app.db.tabletoperators.findOne({
		_id: tabletoperator_assignment_id,
		tournament_key,
		court: null,
	}, async (find_err, queued_entry) => {
		if (find_err) {
			return callback(find_err);
		}
		if (!queued_entry) {
			return callback(new Error('Tabletoperator for assignment not found in waiting list'));
		}

		const selected_tabletoperators = _normalize_tabletoperator_participants_for_assignment(queued_entry.tabletoperator, setup.court_id);
		try {
			await require('./match_reconciliation/tablet_queue').validate_match(app, tournament_key,
				{ _id: old_match._id, setup: { ...setup, tabletoperators: selected_tabletoperators } });
		} catch (activity_error) { return callback(activity_error); }
		const previous_tabletoperators = _normalize_tabletoperator_participants_for_waiting_list(old_match?.setup?.tabletoperators);
		setup.tabletoperators = selected_tabletoperators;
		const previous_tabletoperator_ids = [...new Set(previous_tabletoperators
			.map((participant) => Number(participant && participant.btp_id))
			.filter((btp_id) => Number.isFinite(btp_id) && btp_id !== -1))];

		const finalize_assignment = (swap_err) => {
			if (swap_err) {
				return callback(swap_err);
			}
			const assigned_court_marker = setup.court_id || '__match_edit_assigned__';
			app.db.tabletoperators.update(
				{ _id: queued_entry._id, tournament_key },
				{ $set: { court: assigned_court_marker } },
				{ returnUpdatedDocs: true },
				(update_err, numAffected, changed_tabletoperator) => {
					if (update_err) {
						return callback(update_err);
					}
					if (numAffected > 0 && changed_tabletoperator) {
						notify_change(app, tournament_key, 'tabletoperator_removed', { tabletoperator: changed_tabletoperator });
					}
					if (!setup.court_id) {
						return callback(null);
					}
					_release_tabletoperator_player_flags(app, tournament_key, previous_tabletoperator_ids, (remove_err) => {
						if (remove_err) {
							return callback(remove_err);
						}
						_set_tabletoperator_player_flags(app, tournament_key, setup.tabletoperators, setup.court_id, callback);
					});
				}
			);
		};

		if (!previous_tabletoperators.length) {
			return finalize_assignment(null);
		}

		const swapped_tabletoperator = {
			tournament_key,
			tabletoperator: previous_tabletoperators,
			match_id: old_match?._id || 'manual_swap',
			start_ts: queued_entry.start_ts || now_ms(app),
			end_ts: null,
			court: null,
			played_on_court: null,
		};
		app.db.tabletoperators.insert(swapped_tabletoperator, (insert_err, inserted_tabletoperator) => {
			if (insert_err) {
				return callback(insert_err);
			}
			notify_change(app, tournament_key, 'tabletoperator_add', { tabletoperator: inserted_tabletoperator });
			finalize_assignment(null);
		});
	});
}

function handle_match_call_on_court(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'court_id', 'match_id'])) {
		return;
	}
	app.db.tournaments.findOne({ key: msg.tournament_key }, async (err, tournament) => {
		if (err) {
			return ws.respond(msg, err);
		}

		const task = update_queue.locks(
			match_call_on_court_locks(msg.tournament_key, msg.match_id, msg.court_id),
			update_queue.named('handle_match_call_on_court', () => process_match(app, msg, tournament))
		);
		update_queue.instance().execute(task).then(res => {
			ws.respond(msg);
		}).catch(err => {
			ws.respond(msg, err);
		});
	});

}


function process_match(app, msg, tournament) {
	return new Promise((resolve, reject) => {
		const match_utils = require('./match_utils');
		app.db.matches.findOne({ tournament_key: msg.tournament_key, _id: msg.match_id }, async (err, match) => {
			if (err) {
				reject(err);
				return;
			}
			if (match != null) {
				match.setup.court_id = msg.court_id;
				match.setup.now_on_court = true;
				match_utils.call_match(app, tournament, match, undefined, (err, updated_match) => {
					if (err) {
						reject(err);
					} else {
						resolve(updated_match);
					}
				});
			} else {
				reject(new Error("Match cannot be fetched from DB 222 " + msg.match_id));
			}
		});
	});
}

function normalize_match_score_status(score_status) {
	if (score_status === 'no_match_team1' || score_status === 'no_match_team2') {
		return 'no_match';
	}
	const allowed = new Set(['normal', 'walkover', 'retired', 'disqualified', 'no_match']);
	return allowed.has(score_status) ? score_status : 'normal';
}

function match_score_status_forwards_loser(score_status) {
	return score_status === 'retired' || score_status === 'disqualified' || score_status === 'no_match';
}

function match_score_status_cascades_no_match(score_status) {
	return score_status === 'retired' || score_status === 'disqualified' || score_status === 'no_match';
}

function match_score_status_is_special_result(score_status) {
	return score_status === 'walkover' || match_score_status_cascades_no_match(score_status);
}

function plain_deep_copy(value) {
	return value == null ? value : JSON.parse(JSON.stringify(value));
}

function match_has_played_result(match) {
	const score_status = normalize_match_score_status(match?.score_status);
	if (score_status === 'walkover' || score_status === 'no_match') {
		return false;
	}
	return typeof match?.team1_won === 'boolean' ||
		(Array.isArray(match?.network_score) && match.network_score.length > 0) ||
		(Array.isArray(match?.presses) && match.presses.length > 0);
}

function match_event_name(match) {
	return String(match?.setup?.event_name || '').trim();
}

function normalize_match_discipline_name(match) {
	return match_event_name(match)
		.replace(/\s*-\s*(?:Gruppe|Position)\s+.+$/i, '')
		.trim();
}

function match_same_event(a, b) {
	const discipline_a = normalize_match_discipline_name(a);
	const discipline_b = normalize_match_discipline_name(b);
	return discipline_a !== '' && discipline_a === discipline_b;
}

function match_team_players(setup, team_index) {
	const teams = Array.isArray(setup?.teams) ? setup.teams : [];
	const team = teams[team_index];
	return Array.isArray(team?.players) ? team.players : [];
}

function match_team_btp_ids(setup, team_index) {
	return match_team_players(setup, team_index)
		.map((player) => player?.btp_id)
		.filter((btp_id) => btp_id != null && btp_id !== -1)
		.map((btp_id) => String(btp_id));
}

function match_team_has_known_players(setup, team_index) {
	const players = match_team_players(setup, team_index);
	return players.length > 0 && players.every((player) => player?.btp_id != null && player.btp_id !== -1);
}

function match_no_match_opponent_is_known(match, affected_team_index) {
	if (affected_team_index !== 0 && affected_team_index !== 1) {
		return false;
	}
	return match_team_has_known_players(match?.setup, affected_team_index === 0 ? 1 : 0);
}

function match_contains_any_btp_id(match, btp_ids) {
	if (!match?.setup || !btp_ids || btp_ids.size === 0) {
		return false;
	}
	for (let team_index = 0; team_index < 2; team_index++) {
		for (const btp_id of match_team_btp_ids(match.setup, team_index)) {
			if (btp_ids.has(btp_id)) {
				return true;
			}
		}
	}
	return false;
}

function match_contains_all_btp_ids(match, btp_ids) {
	if (!match?.setup || !btp_ids || btp_ids.size === 0) {
		return false;
	}
	const match_btp_ids = new Set();
	for (let team_index = 0; team_index < 2; team_index++) {
		for (const btp_id of match_team_btp_ids(match.setup, team_index)) {
			match_btp_ids.add(btp_id);
		}
	}
	for (const btp_id of btp_ids) {
		if (!match_btp_ids.has(btp_id)) {
			return false;
		}
	}
	return true;
}

function match_is_before(a, b) {
	const setup_a = a?.setup || {};
	const setup_b = b?.setup || {};
	const date_a = setup_a.scheduled_date || '';
	const date_b = setup_b.scheduled_date || '';
	if (date_a && date_b && date_a !== date_b) {
		return date_a < date_b;
	}
	const time_a = setup_a.scheduled_time_str || '';
	const time_b = setup_b.scheduled_time_str || '';
	if (time_a && time_b && time_a !== time_b) {
		return time_a < time_b;
	}
	const match_num_a = Number(setup_a.match_num);
	const match_num_b = Number(setup_b.match_num);
	if (Number.isFinite(match_num_a) && Number.isFinite(match_num_b) && match_num_a !== match_num_b) {
		return match_num_a < match_num_b;
	}
	return false;
}

function team_has_prior_played_match_in_event(matches, source_match, team_index) {
	const affected_btp_ids = new Set(match_team_btp_ids(source_match?.setup, team_index));
	if (affected_btp_ids.size === 0) {
		return true;
	}
	return (matches || []).some((match) =>
		match &&
		match._id !== source_match._id &&
		match_same_event(source_match, match) &&
		match_is_before(match, source_match) &&
		match_contains_all_btp_ids(match, affected_btp_ids) &&
		match_has_played_result(match)
	);
}

function resolve_admin_match_score_status(app, tournament_key, old_match, edited_match, callback) {
	const raw_score_status = edited_match?.score_status;
	const score_status = normalize_match_score_status(raw_score_status);
	const no_match_losing_team = no_match_losing_team_from_message(edited_match);
	if (score_status !== 'no_match' || no_match_losing_team == null || match_has_played_result(old_match)) {
		return callback(null, { score_status, no_match_losing_team });
	}
	const source_match = {
		...old_match,
		setup: edited_match?.setup || old_match?.setup,
	};
	app.db.matches.find({ tournament_key }, (err, matches) => {
		if (err) {
			return callback(err);
		}
		const has_prior_played_match = team_has_prior_played_match_in_event(matches, source_match, no_match_losing_team);
		callback(null, {
			score_status: has_prior_played_match ? 'no_match' : 'walkover',
			no_match_losing_team,
		});
	});
}

function affected_team_index_for_score_status(match) {
	if (!match) {
		return null;
	}
	if (match.score_status === 'no_match' && (match.no_match_losing_team === 0 || match.no_match_losing_team === 1)) {
		return match.no_match_losing_team;
	}
	if (typeof match.team1_won !== 'boolean') {
		return null;
	}
	return match.team1_won ? 1 : 0;
}

function no_match_losing_team_from_message(match) {
	if (!match) {
		return null;
	}
	if (match.no_match_losing_team === 0 || match.no_match_losing_team === 1) {
		return match.no_match_losing_team;
	}
	if (match.score_status === 'no_match_team1') {
		return 0;
	}
	if (match.score_status === 'no_match_team2') {
		return 1;
	}
	return null;
}

function team_affected_by_btp_ids(match, team_index, affected_btp_ids) {
	return match_team_btp_ids(match?.setup, team_index).some((btp_id) => affected_btp_ids.has(btp_id));
}

function affected_team_state_from_btp_ids(match, affected_btp_ids) {
	const team0_affected = team_affected_by_btp_ids(match, 0, affected_btp_ids);
	const team1_affected = team_affected_by_btp_ids(match, 1, affected_btp_ids);
	if (team0_affected && team1_affected) {
		return 'both';
	}
	if (team0_affected) {
		return 0;
	}
	if (team1_affected) {
		return 1;
	}
	return null;
}

function collect_cascade_inactive_btp_ids(matches, source_match) {
	const result = new Set();
	for (const match of matches || []) {
		if (!match || !match_same_event(source_match, match) || !match_score_status_cascades_no_match(match.score_status)) {
			continue;
		}
		const affected_team_index = affected_team_index_for_score_status(match);
		if (affected_team_index == null) {
			continue;
		}
		for (const btp_id of match_team_btp_ids(match.setup, affected_team_index)) {
			result.add(btp_id);
		}
	}
	return result;
}

function unfinished_match_can_be_auto_no_match(match) {
	return !!match?._id &&
		typeof match.team1_won !== 'boolean' &&
		!match.btp_winner &&
		match.score_status !== 'no_match';
}

function match_can_be_auto_no_winner_no_match(match) {
	if (!match?._id) {
		return false;
	}
	if (Array.isArray(match.presses) && match.presses.length > 0) {
		return false;
	}
	if (Array.isArray(match.network_score) && match.network_score.length > 0) {
		return false;
	}
	const score_status = normalize_match_score_status(match.score_status);
	if (score_status !== 'normal' && score_status !== 'no_match') {
		return false;
	}
	return typeof match.team1_won !== 'boolean' || score_status === 'no_match';
}

function match_is_time_scheduled(match) {
	const setup = match?.setup || {};
	return String(setup.scheduled_date || '').trim() !== '' &&
		String(setup.scheduled_time_str || '').trim() !== '';
}

function reset_cascaded_match_setup(setup) {
	const next_setup = plain_deep_copy(setup || {});
	next_setup.now_on_court = false;
	next_setup.state = 'scheduled';
	next_setup.highlight = 0;
	delete next_setup.preparation_call_timestamp;
	delete next_setup.preparation_call_deferred;
	return next_setup;
}

function remove_affected_teams_from_setup(setup, affected_btp_ids) {
	const original_setup = setup || {};
	const next_setup = plain_deep_copy(original_setup);
	if (!Array.isArray(next_setup.teams)) {
		return next_setup;
	}
	let changed = false;
	next_setup.teams = next_setup.teams.map((team, team_index) => {
		const team_ids = match_team_btp_ids(original_setup, team_index);
		if (!team_ids.some((btp_id) => affected_btp_ids.has(btp_id))) {
			return team;
		}
		changed = true;
		return { ...(team || {}), players: [] };
	});
	if (changed) {
		next_setup.incomplete = true;
	}
	return next_setup;
}

function cascade_no_match_for_future_player_matches(app, tournament_key, source_match, callback) {
	if (!source_match || !match_score_status_cascades_no_match(source_match.score_status)) {
		return callback(null, []);
	}
	const affected_team_index = affected_team_index_for_score_status(source_match);
	if (affected_team_index == null) {
		return callback(null, []);
	}
	const affected_btp_ids = new Set(match_team_btp_ids(source_match.setup, affected_team_index));

	app.db.matches.find({ tournament_key }, (find_err, matches) => {
		if (find_err) {
			return callback(find_err);
		}
		const cascade_inactive_btp_ids = collect_cascade_inactive_btp_ids(matches, source_match);
		const candidate_by_id = new Map();
		const no_winner_candidate_by_id = new Map();
		function add_no_winner_candidate(match) {
			if (
				!match ||
				match._id === source_match._id ||
				!match_same_event(source_match, match) ||
				!match_team_has_known_players(match.setup, 0) ||
				!match_team_has_known_players(match.setup, 1) ||
				!match_is_time_scheduled(match) ||
				!match_can_be_auto_no_winner_no_match(match) ||
				no_winner_candidate_by_id.has(match._id)
			) {
				return;
			}
			no_winner_candidate_by_id.set(match._id, { match });
		}
		function add_candidate(match, affected_team_index) {
			if (
				!match ||
				match._id === source_match._id ||
				!match_same_event(source_match, match) ||
				!match_is_time_scheduled(match) ||
				!unfinished_match_can_be_auto_no_match(match) ||
				affected_team_index == null ||
				!match_no_match_opponent_is_known(match, affected_team_index) ||
				candidate_by_id.has(match._id)
			) {
				return;
			}
			candidate_by_id.set(match._id, { match, affected_team_index });
		}

		for (const match of matches || []) {
			if (affected_btp_ids.size === 0) {
				continue;
			}
			const global_affected_team_state = affected_team_state_from_btp_ids(match, cascade_inactive_btp_ids);
			if (global_affected_team_state === 'both') {
				add_no_winner_candidate(match);
				continue;
			}
			if (!match_contains_any_btp_id(match, affected_btp_ids)) {
				continue;
			}
			add_candidate(match, global_affected_team_state);
		}

			const candidates = [...candidate_by_id.values()];
			const no_winner_candidates = [...no_winner_candidate_by_id.values()];
			const changed_matches = [];
			async.eachSeries(no_winner_candidates, (candidate, next) => {
				const { match } = candidate;
			const setup = { ...(match.setup || {}) };
			setup.now_on_court = false;
			setup.state = 'finished';
				setup.highlight = 0;
				delete setup.preparation_call_timestamp;
				delete setup.preparation_call_deferred;
				const set_update = {
					setup,
					score_status: 'no_match',
					forward_loser: false,
					btp_needsync: true,
					no_match_cascade_source_match_id: source_match._id,
					no_match_cascade_affected_btp_ids: [...affected_btp_ids],
					no_match_cascade_original_setup: match.no_match_cascade_original_setup || plain_deep_copy(match.setup),
				};
				app.db.matches.update(
					{ _id: match._id, tournament_key },
					{
						$set: set_update,
					$unset: {
						network_score: true,
						score_status_network_score: true,
						no_match_losing_team: true,
						team1_won: true,
						btp_winner: true,
					},
				},
				{ returnUpdatedDocs: true },
				(update_err, numAffected, changed_match) => {
					if (update_err) {
						return next(update_err);
					}
					if (numAffected === 1 && changed_match) {
						changed_matches.push(changed_match);
					}
					return next(null);
				}
			);
		}, (no_winner_err) => {
			if (no_winner_err) {
				return callback(no_winner_err);
			}
			async.eachSeries(candidates, (candidate, next) => {
				const { match, affected_team_index: no_match_losing_team } = candidate;
				const team1_won = no_match_losing_team === 1;
				const setup = { ...(match.setup || {}) };
				setup.now_on_court = false;
				setup.state = 'finished';
				setup.highlight = 0;
				delete setup.preparation_call_timestamp;
					delete setup.preparation_call_deferred;
					// DBV cascade rule: the source can be retired/disqualified/no_match,
					// but every future affected match is written as "kein Spiel".
					const set_update = {
						setup,
						score_status: 'no_match',
						forward_loser: true,
						btp_needsync: true,
						no_match_cascade_source_match_id: source_match._id,
						no_match_cascade_affected_btp_ids: [...affected_btp_ids],
						no_match_cascade_original_setup: match.no_match_cascade_original_setup || plain_deep_copy(match.setup),
					};
				set_update.no_match_losing_team = no_match_losing_team;
				set_update.team1_won = team1_won;
				set_update.btp_winner = team1_won ? 1 : 2;
				app.db.matches.update(
					{ _id: match._id, tournament_key },
					{ $set: set_update, $unset: { network_score: true, score_status_network_score: true } },
					{ returnUpdatedDocs: true },
					(update_err, numAffected, changed_match) => {
						if (update_err) {
							return next(update_err);
						}
						if (numAffected === 1 && changed_match) {
							changed_matches.push(changed_match);
						}
						return next(null);
					}
				);
			}, (update_err) => callback(update_err, changed_matches));
		});
	});
}

function cascade_no_match_from_prior_sources_for_scheduled_match(app, tournament_key, target_match, callback) {
	if (!target_match || !match_is_time_scheduled(target_match)) {
		return callback(null, []);
	}
	app.db.matches.find({ tournament_key }, (find_err, matches) => {
		if (find_err) {
			return callback(find_err);
		}
		const sources = (matches || []).filter((source_match) => {
			if (
				!source_match ||
				source_match._id === target_match._id ||
				!match_score_status_cascades_no_match(source_match.score_status) ||
				!match_same_event(source_match, target_match) ||
				!match_is_before(source_match, target_match)
			) {
				return false;
			}
			const affected_team_index = affected_team_index_for_score_status(source_match);
			if (affected_team_index == null) {
				return false;
			}
			const affected_btp_ids = new Set(match_team_btp_ids(source_match.setup, affected_team_index));
			return match_contains_any_btp_id(target_match, affected_btp_ids);
		});
		const changed_by_id = new Map();
		async.eachSeries(sources, (source_match, next) => {
			cascade_no_match_for_future_player_matches(app, tournament_key, source_match, (cascade_err, cascade_matches) => {
				if (cascade_err) {
					return next(cascade_err);
				}
				for (const changed_match of cascade_matches || []) {
					changed_by_id.set(changed_match._id, changed_match);
				}
				return next(null);
			});
		}, (cascade_err) => callback(cascade_err, [...changed_by_id.values()]));
	});
}

function clear_no_match_cascade_for_source_match(app, tournament_key, source_match, callback) {
	if (!source_match || !match_score_status_is_special_result(source_match.score_status)) {
		return callback(null, []);
	}
	const affected_team_index = affected_team_index_for_score_status(source_match);
	if (affected_team_index == null) {
		return callback(null, []);
	}
	const affected_btp_ids = new Set(match_team_btp_ids(source_match.setup, affected_team_index));
	if (affected_btp_ids.size === 0) {
		return callback(null, []);
	}

	app.db.matches.find({ tournament_key }, (find_err, matches) => {
		if (find_err) {
			return callback(find_err);
		}
		const changed_matches = [];
		const candidates = (matches || []).filter((match) => {
			if (
				!match ||
				match._id === source_match._id ||
				!match_same_event(source_match, match) ||
				!match_contains_any_btp_id(match, affected_btp_ids)
			) {
				return false;
			}
				if (match.no_match_cascade_source_match_id === source_match._id) {
					return true;
				}
				const affected_team_state = affected_team_state_from_btp_ids(match, affected_btp_ids);
				return normalize_match_score_status(match.score_status) === 'no_match' &&
					affected_team_state != null &&
					(match.no_match_losing_team === affected_team_state || affected_team_state === 'both' || match.forward_loser === true) &&
					!match_has_played_result(match);
			});

		async.eachSeries(candidates, (match, next) => {
			const restored_setup = match.no_match_cascade_original_setup
				? plain_deep_copy(match.no_match_cascade_original_setup)
				: remove_affected_teams_from_setup(match.setup, affected_btp_ids);
			const setup = reset_cascaded_match_setup(restored_setup);
			app.db.matches.update(
				{ _id: match._id, tournament_key },
				{
					$set: {
						setup,
						score_status: 'normal',
						forward_loser: false,
						btp_needsync: true,
					},
					$unset: {
						network_score: true,
						score_status_network_score: true,
						no_match_losing_team: true,
						team1_won: true,
						btp_winner: true,
						no_match_cascade_source_match_id: true,
						no_match_cascade_affected_btp_ids: true,
						no_match_cascade_original_setup: true,
					},
				},
				{ returnUpdatedDocs: true },
				(update_err, numAffected, changed_match) => {
					if (update_err) {
						return next(update_err);
					}
					if (numAffected === 1 && changed_match) {
						changed_matches.push(changed_match);
					}
					return next(null);
				}
			);
		}, (update_err) => callback(update_err, changed_matches));
	});
}

function get_no_match_winning_team_index(match) {
	if (!match || match.score_status !== 'no_match') {
		return null;
	}
	if (match.no_match_losing_team === 0) {
		return 1;
	}
	if (match.no_match_losing_team === 1) {
		return 0;
	}
	return null;
}

function notify_no_match_win_announcement(app, tournament_key, match) {
	const winning_team_index = get_no_match_winning_team_index(match);
	if (winning_team_index == null) {
		return false;
	}
	notify_change(app, tournament_key, 'match_no_match_announcement', {
		match__id: match._id,
		match,
		winning_team_index,
	});
	return true;
}

function notify_cascaded_no_match_announcements(app, tournament_key, tournament, cascade_matches) {
	if (!tournament?.no_match_cascade_announcements_enabled) {
		return 0;
	}
	let count = 0;
	for (const match of cascade_matches || []) {
		if (match?.no_match_cascade_source_match_id) {
			count += notify_no_match_win_announcement(app, tournament_key, match) ? 1 : 0;
		}
	}
	return count;
}

function handle_match_edit(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'id', 'match', 'old_court'])) return;
	update_queue.execute_locked([update_queue.lock_keys.match(msg.tournament_key, msg.id)], async () => {
		const remarks = require('./match_remarks');
		if (msg.remark !== undefined) await remarks.check(app, msg.tournament_key, msg.id, msg.remark, msg.remark_id, msg.remark_target, msg.remark_previous, {role:msg.remark_role,deleted:msg.remark_delete});
		const response = await new Promise((resolve, reject) => process_match_edit(app, {respond: (_msg, err, result) => err ? reject(err) : resolve(result)}, msg));
		if (msg.remark !== undefined) await remarks.save(app, msg.tournament_key, msg.id, msg.remark, msg.remark_id, msg.remark_target, msg.remark_previous, {role:msg.remark_role,deleted:msg.remark_delete});
		return response;
	})
		.then(response => ws.respond(msg, null, response), err => ws.respond(msg, err));
}

function process_match_edit(app, ws, msg) {
	const match_utils = require('./match_utils');
	
	if (!_require_msg(ws, msg, ['tournament_key', 'id', 'match', 'old_court'])) {
		return;
	}
	const tournament_key = msg.tournament_key;
	const setup = msg.match.setup;
	const tabletoperator_assignment_id = msg.tabletoperator_assignment_id || null;
	const tabletoperator_replacement_name = msg.tabletoperator_replacement_name || null;
	const tabletoperator_replacement_btp_id = msg.tabletoperator_replacement_btp_id != null
		? msg.tabletoperator_replacement_btp_id
		: null;

	app.db.tournaments.findOne({ key: tournament_key }, async (err, tournament) => {
		if (err) {
			return ws.respond(msg, err);
		}

		app.db.matches.findOne({_id: msg.id, tournament_key}, async function(old_err, old_match) {
			if (old_err) {
				ws.respond(msg, old_err);
				return;
			}
			if (!old_match) {
				ws.respond(msg, new Error('Cannot find match ' + msg.id + ' of tournament ' + tournament_key + ' in database'));
				return;
			}

			const old_setup = old_match.setup || {};
			try {
				await require('./match_edit_place')(app, tournament_key, old_match, msg.match, msg);
			} catch (place_error) { return ws.respond(msg, place_error); }
			if (require('../static/js/match_edit_rules').finished(old_match)) {
				const update = setup.override_colors == null ? {$unset: {'setup.override_colors': true}}
					: {$set: {'setup.override_colors': setup.override_colors}};
				return app.db.matches.update({_id: msg.id, tournament_key}, update, {returnUpdatedDocs: true}, (save_err, count, saved) => {
					if (save_err) return ws.respond(msg, save_err);
					if (count !== 1) return ws.respond(msg, new Error('Spiel nicht gefunden.'));
					notify_change(app, tournament_key, 'match_edit', {match__id: msg.id, match: saved});
					if (msg.btp_update) btp_manager.update_score(app, saved);
					ws.respond(msg);
				});
			}
			require('./match_entry_status').preserve(old_match, msg.match);
			const is_no_match_result = normalize_match_score_status(msg.match.score_status) === 'no_match' &&
				(setup.state === 'finished' || setup.now_on_court !== true);
			const no_winner_result = is_no_match_result && no_match_losing_team_from_message(msg.match) == null &&
				typeof msg.match.team1_won !== 'boolean' && !msg.match.btp_winner;
			if (is_no_match_result) {
				setup.state = 'finished';
				setup.now_on_court = false;
				setup.highlight = 0;
				delete setup.called_timestamp;
				delete setup.preparation_call_timestamp;
				delete setup.preparation_call_deferred;
			}
			const was_called = !!old_setup.called_timestamp;
			const will_be_on_court = !!setup.now_on_court && !!setup.court_id;
			const will_be_in_preparation = !will_be_on_court && setup.state === 'preparation' && !!setup.location_id;
			if (will_be_on_court || will_be_in_preparation) {
				const entry_error = require('../static/js/btp_entry_status').call_error(old_match) ||
					require('../static/js/btp_entry_status').call_error(msg.match);
				if (entry_error) return ws.respond(msg, entry_error);
			}
			const was_in_same_preparation =
				old_setup.state === 'preparation' &&
				old_setup.location_id === setup.location_id &&
				Number(old_setup.highlight) > 0 &&
				!!old_setup.preparation_call_timestamp;
			const court_changed = (old_setup.court_id || null) !== (setup.court_id || null);
			const dependent_releases = _collect_dependent_official_releases(setup);
			const official_sync_meta = _build_match_edit_official_sync_meta(old_setup, setup || {});
			resolve_admin_match_score_status(app, tournament_key, old_match, msg.match, function(score_status_err, resolved_status) {
				if (score_status_err) {
					ws.respond(msg, score_status_err);
					return;
				}
				const resolved_score_status = resolved_status.score_status;
				const no_match_losing_team = resolved_status.no_match_losing_team;
				const old_score_status = normalize_match_score_status(old_match.score_status);
				const reactivates_finished_match_for_counting =
					will_be_on_court &&
					old_setup.now_on_court !== true &&
					no_match_losing_team == null &&
					(
						old_setup.state === 'finished' ||
						typeof old_match.team1_won === 'boolean' ||
						old_match.btp_winner != null ||
						match_score_status_is_special_result(old_score_status)
					);
				const score_status = reactivates_finished_match_for_counting ? 'normal' : resolved_score_status;
				const forward_loser = !no_winner_result && match_score_status_forwards_loser(score_status);
				const clears_special_result = match_score_status_is_special_result(old_score_status) &&
					!match_score_status_is_special_result(score_status);
				const clears_finished_result_for_reactivation = reactivates_finished_match_for_counting;
				if (no_match_losing_team != null) {
					msg.match.no_match_losing_team = no_match_losing_team;
					msg.match.team1_won = no_match_losing_team === 1;
					msg.match.btp_winner = msg.match.team1_won ? 1 : 2;
					delete msg.match.network_score;
					delete msg.match.score_status_network_score;
				} else {
					delete msg.match.no_match_losing_team;
					if (clears_finished_result_for_reactivation) {
						delete msg.match.team1_won;
						delete msg.match.btp_winner;
						delete msg.match.score_status_network_score;
					} else if (clears_special_result) {
						delete msg.match.team1_won;
						delete msg.match.btp_winner;
						delete msg.match.network_score;
						delete msg.match.score_status_network_score;
					}
				}
					const has_result_status_change =
						old_score_status !== score_status ||
						(old_match.no_match_losing_team == null ? null : old_match.no_match_losing_team) !== no_match_losing_team ||
						(old_match.team1_won == null ? null : old_match.team1_won) !== (msg.match.team1_won == null ? null : msg.match.team1_won) ||
						(old_match.forward_loser === true) !== forward_loser;
					const should_announce_no_match =
						(score_status === 'no_match' || score_status === 'walkover') &&
						no_match_losing_team != null &&
						has_result_status_change;

			_apply_match_edit_tabletoperator_assignment(app, tournament_key, old_match, setup, tabletoperator_assignment_id, tabletoperator_replacement_name, tabletoperator_replacement_btp_id, function(tabletoperator_err) {
				if (tabletoperator_err) {
					ws.respond(msg, tabletoperator_err);
					return;
				}

				if (will_be_on_court && (!was_called || clears_finished_result_for_reactivation)) {
					if (!clears_finished_result_for_reactivation) {
						return match_utils.call_match(app, tournament, msg.match, msg.old_court, (call_err) => {
							ws.respond(msg, call_err);
						});
					}
					const reactivation_match = { ...old_match, setup };
					return match_utils.call_match(app, tournament, reactivation_match, msg.old_court, (call_err, called_match) => {
						if (!call_err && msg.btp_update) {
							btp_manager.update_score(app, called_match);
						}
						ws.respond(msg, call_err);
					}, { reactivate: true });
				}

				if (will_be_on_court && was_called && court_changed) {
					return match_utils.switch_court(app, tournament, msg.match, msg.old_court, (switch_err) => {
						ws.respond(msg, switch_err);
					});
				}

				if (!will_be_on_court && old_setup.now_on_court === true && !is_no_match_result) {
					const preparation_setup = will_be_in_preparation ? {...setup} : null;
					if (preparation_setup) delete preparation_setup.called_timestamp;
					return match_utils.uncall_match(app, tournament, msg.match, msg.old_court, (uncall_err) => {
						if (!uncall_err && preparation_setup) {
							return match_utils.call_match_in_preparation(app, tournament, msg.match, preparation_setup.location_id,
								preparation_err => ws.respond(msg, preparation_err), {force: true, edited_setup: preparation_setup});
						}
						ws.respond(msg, uncall_err);
					});
				}

				if (will_be_in_preparation && !was_in_same_preparation) {
					return match_utils.call_match_in_preparation(app, tournament, msg.match, setup.location_id, (preparation_err) => {
						ws.respond(msg, preparation_err);
					}, { force: true, edited_setup: setup });
				}

					const update_set = { setup, score_status, forward_loser };
					const update_unset = {};
					if (no_match_losing_team != null) {
						update_set.no_match_losing_team = no_match_losing_team;
						update_set.team1_won = msg.match.team1_won;
						update_set.btp_winner = msg.match.btp_winner;
						update_unset.network_score = true;
						update_unset.score_status_network_score = true;
					} else {
						update_unset.no_match_losing_team = true;
						if (clears_special_result || no_winner_result) {
							update_unset.team1_won = true;
							update_unset.btp_winner = true;
							update_unset.network_score = true;
							update_unset.score_status_network_score = true;
						}
					}
				if (official_sync_meta.has_official_change || has_result_status_change) {
					update_set.btp_needsync = true;
				}
				const update_doc = { $set: update_set };
				if (Object.keys(update_unset).length > 0) {
					update_doc.$unset = update_unset;
				}
				app.db.matches.update({_id: msg.id, tournament_key}, update_doc, {returnUpdatedDocs: true}, async function(err, numAffected, changed_match) {
					if (err) {
						ws.respond(msg, err);
						return;
					}
					if (numAffected !== 1) {
						ws.respond(msg, new Error('Cannot find match ' + msg.id + ' of tournament ' + tournament_key + ' in database'));
						return;
					}
					if (changed_match._id !== msg.id) {
						const errmsg = 'Match ' + changed_match._id + ' changed by accident, intended to change ' + msg.id + ' (old nedb version?)';
						serror.silent(errmsg);
						ws.respond(msg, new Error(errmsg));
						return;
					}
					if (is_no_match_result) {
						try {
							const courts = await app.db.courts.find_async({ tournament_key, match_id: msg.id });
							for (const court of courts) {
								const [affected, updated] = await app.db.courts.update_async({ _id: court._id, tournament_key, match_id: msg.id },
									{ $set: { match_id: null } }, { returnUpdatedDocs: true });
								if (affected) notify_change(app, tournament_key, 'court_changed', { ...updated, court_id: court._id });
							}
							if (old_setup.now_on_court === true && old_setup.court_id) {
								await new Promise((resolve, reject) => match_utils._close_tabletoperator_assignment_on_court(
									app, tournament_key, old_setup.court_id, null, error => error ? reject(error) : resolve()));
							}
						} catch (result_error) { return ws.respond(msg, result_error); }
					}

					_apply_match_edit_official_state_changes(app, tournament_key, old_setup, changed_match.setup || {}, function(official_err) {
						if (official_err) {
							ws.respond(msg, official_err);
							return;
						}
							_apply_wait_releases(app, tournament_key, dependent_releases, now_ms(app) / 10, function(release_err) {
								if (release_err) {
									ws.respond(msg, release_err);
									return;
								}
								clear_no_match_cascade_for_source_match(app, tournament_key, old_match, function(clear_err, cleared_matches) {
									if (clear_err) {
										ws.respond(msg, clear_err);
										return;
									}
									cascade_no_match_for_future_player_matches(app, tournament_key, changed_match, function(cascade_err, cascade_matches) {
										if (cascade_err) {
											ws.respond(msg, cascade_err);
											return;
										}
										const finish_match_edit = (schedule_cascade_matches) => {
											const related_matches_by_id = new Map();
											for (const related_match of [
												...(cleared_matches || []),
												...(cascade_matches || []),
												...(schedule_cascade_matches || []),
											]) {
												related_matches_by_id.set(related_match._id, related_match);
											}
											const related_matches = [...related_matches_by_id.values()];
											notify_change(app, tournament_key, 'match_edit', {match__id: msg.id, match: changed_match});
											if (should_announce_no_match) {
												notify_change(app, tournament_key, 'match_no_match_announcement', {
													match__id: changed_match._id,
													match: changed_match,
													winning_team_index: no_match_losing_team === 1 ? 0 : 1,
												});
											}
											for (const related_match of related_matches) {
												notify_change(app, tournament_key, 'match_edit', {match__id: related_match._id, match: related_match});
											}
											notify_cascaded_no_match_announcements(app, tournament_key, tournament, [
												...(cascade_matches || []),
												...(schedule_cascade_matches || []),
											]);
											match_utils.queue_reconcile_player_court_flags(app, tournament_key);
											if (msg.btp_update) {
												btp_manager.update_score(app, court_changed && !changed_match.setup.court_id
													? { ...changed_match, btp_clear_court: true } : changed_match);
												for (const related_match of related_matches) {
													btp_manager.update_score(app, related_match);
												}
											}
											app.db.umpires.find({ tournament_key }, function (umpire_err, all_umpires) {
												if (umpire_err) {
													ws.respond(msg, umpire_err);
													return;
												}
												notify_change(app, tournament_key, 'umpires_changed', { all_umpires });
												ws.respond(msg, err);
											});
										};
										if (match_is_time_scheduled(changed_match)) {
											cascade_no_match_from_prior_sources_for_scheduled_match(app, tournament_key, changed_match, function(schedule_cascade_err, schedule_cascade_matches) {
												if (schedule_cascade_err) {
													ws.respond(msg, schedule_cascade_err);
													return;
												}
												finish_match_edit(schedule_cascade_matches);
											});
											return;
										}
										finish_match_edit([]);
									});
								});
							});
						});
					});
			});
			});
		});
	});
}

function _roles_by_official_id_from_setup(setup) {
	const map = new Map();
	['umpire', 'service_judge'].forEach((role) => {
		const official = setup && setup[role];
		if (official && official._id) {
			if (!map.has(official._id)) {
				map.set(official._id, { official, roles: new Set() });
			}
			map.get(official._id).roles.add(role);
		}
	});
	return map;
}

function _build_match_edit_official_sync_meta(old_setup, new_setup) {
	const result = {
		has_official_change: false
	};
	['umpire', 'service_judge'].forEach((role) => {
		const suppressed_key = role === 'umpire' ? 'suppressed_umpire_btp_id' : 'suppressed_service_judge_btp_id';
		const old_official = old_setup && old_setup[role];
		const new_official = new_setup && new_setup[role];
		const old_btp_id = old_official && old_official.btp_id != null ? String(old_official.btp_id) : null;
		const new_btp_id = new_official && new_official.btp_id != null ? String(new_official.btp_id) : null;
		if (old_btp_id !== new_btp_id) {
			result.has_official_change = true;
			if (old_official && old_official.btp_id != null) {
				new_setup[suppressed_key] = old_official.btp_id;
			}
		}
		if (new_official && new_official.btp_id != null) {
			delete new_setup[suppressed_key];
		}
	});
	return result;
}

function _collect_dependent_official_releases(setup) {
	const releases = [];
	if (!setup.umpire && setup.service_judge) {
		const dependent = setup.service_judge;
		if (dependent && dependent.btp_id != null) {
			setup.suppressed_service_judge_btp_id = dependent.btp_id;
		}
		delete setup.service_judge;
		if (dependent && dependent._id) {
			releases.push({
				official_id: dependent._id,
				wait_field: 'service_judge_wait',
				target_position: 'front'
			});
		}
	}
	return releases;
}

function _remove_official_from_setup(setup, role) {
	const current_btp_id = setup[role] && setup[role].btp_id != null ? setup[role].btp_id : null;
	delete setup[role];
	if (current_btp_id != null) {
		setup[role === 'umpire' ? 'suppressed_umpire_btp_id' : 'suppressed_service_judge_btp_id'] = current_btp_id;
	}
	return _collect_dependent_official_releases(setup);
}

function _official_wait_set_obj(wait_field, ts) {
	const setObj = {
		inactive_list: null,
		service_judge_pause: null,
		umpire_pause: null,
		service_judge_manual_pause: null,
		umpire_manual_pause: null,
		service_judge_wait: null,
		umpire_wait: null,
		service_judge_on_court: null,
		umpire_on_court: null,
		is_planed_as_service_judge: false,
		is_planed_as_umpire: false
	};
	setObj[wait_field] = ts;
	return setObj;
}

function _official_list_target_ts(to_list, base_ts, tournament) {
	return base_ts;
}

function _official_list_target_field(to_list) {
	if (to_list === 'umpire_pause') {
		return 'umpire_manual_pause';
	}
	if (to_list === 'service_judge_pause') {
		return 'service_judge_manual_pause';
	}
	return to_list;
}

function _apply_wait_releases(app, tournament_key, releases, start_ts, cb) {
	if (!releases.length) {
		cb(null, []);
		return;
	}
	let index = 0;
	const updated_ids = [];
	const next = () => {
		if (index >= releases.length) {
			cb(null, updated_ids);
			return;
		}
		const release = releases[index++];
		updated_ids.push(release.official_id);
		const release_ts = release.target_position === 'front'
			? index
			: (start_ts + index - 1);
		app.db.umpires.update(
			{ _id: release.official_id, tournament_key },
			{ $set: _official_wait_set_obj(release.wait_field, release_ts) },
			{},
			function (err) {
				if (err) {
					cb(err);
					return;
				}
				next();
			}
		);
	};
	next();
}

function _preferred_wait_field_from_roles(official_doc, old_roles) {
	if (old_roles.has('service_judge') && !old_roles.has('umpire')) {
		return 'service_judge_wait';
	}
	if (old_roles.has('umpire') && !old_roles.has('service_judge')) {
		return 'umpire_wait';
	}
	if (official_doc && official_doc.is_umpire && !official_doc.is_service_judge) {
		return 'umpire_wait';
	}
	if (official_doc && official_doc.is_service_judge && !official_doc.is_umpire) {
		return 'service_judge_wait';
	}
	return 'umpire_wait';
}

function _apply_match_edit_official_state_changes(app, tournament_key, old_setup, new_setup, cb) {
	const old_roles_by_id = _roles_by_official_id_from_setup(old_setup);
	const new_roles_by_id = _roles_by_official_id_from_setup(new_setup);
	const affected_ids = [...new Set([...old_roles_by_id.keys(), ...new_roles_by_id.keys()])];
	if (!affected_ids.length) {
		cb();
		return;
	}

	app.db.umpires.find({ tournament_key, _id: { $in: affected_ids } }, function (err, officials) {
		if (err) {
			cb(err);
			return;
		}
		const official_by_id = new Map((officials || []).map((official) => [official._id, official]));
		const updates = affected_ids.map((official_id) => {
			const official_doc = official_by_id.get(official_id);
			if (!official_doc) {
				return null;
			}
			const old_roles = old_roles_by_id.get(official_id)?.roles || new Set();
			const new_roles = new_roles_by_id.get(official_id)?.roles || new Set();
			const same_roles = old_roles.size === new_roles.size && [...old_roles].every((role) => new_roles.has(role));
			if (same_roles) {
				return null;
			}
			const setObj = {
				inactive_list: null,
				service_judge_pause: null,
				umpire_pause: null,
				service_judge_manual_pause: null,
				umpire_manual_pause: null,
				service_judge_wait: null,
				umpire_wait: null,
				service_judge_on_court: null,
				umpire_on_court: null,
				is_planed_as_service_judge: new_roles.has('service_judge'),
				is_planed_as_umpire: new_roles.has('umpire')
			};
			if (new_roles.size === 0) {
				setObj[_preferred_wait_field_from_roles(official_doc, old_roles)] = now_ms(app) / 10;
			}
			return { official_id, setObj };
		}).filter(Boolean);

		if (!updates.length) {
			cb();
			return;
		}

		let index = 0;
		const next = () => {
			if (index >= updates.length) {
				cb();
				return;
			}
			const update = updates[index++];
			app.db.umpires.update(
				{ _id: update.official_id, tournament_key },
				{ $set: update.setObj },
				{},
				function (update_err) {
					if (update_err) {
						cb(update_err);
						return;
					}
					next();
				}
			);
		};
		next();
	});
}




function handle_match_preparation_call(app, ws, msg) {

	const match_utils = require('./match_utils');

	if (!_require_msg(ws, msg, ['tournament_key', 'match', 'location_id'])) {
		return;
	}
	if (match_utils.match_completly_initialized(msg.match.setup) == false) {
		return ws.respond("Match cannot be called one or more Teams are not set.");
	}

	const tournament_key = msg.tournament_key;
	app.db.tournaments.findOne({ key: tournament_key }, async (err, tournament) => {
		if (err) {
			return ws.respond(err);
		}

		const locks = [...preparation_selection_execute_locks(tournament_key),
			update_queue.lock_keys.match(tournament_key, msg.match._id), update_queue.lock_keys.btp(tournament_key)];
		update_queue.execute_locked(locks, () => new Promise((resolve, reject) => {
			match_utils.call_match_in_preparation(app, tournament, msg.match, msg.location_id, (error) => {
				if (error) reject(error); else resolve();
			}, { force: true });
		})).then(() => ws.respond(msg), error => ws.respond(msg, error));
	});
}

function handle_match_player_check_in (app, ws, msg) {
	const match_utils = require('./match_utils');

	if (!_require_msg(ws, msg, ['tournament_key', 'player_id', 'match_id', 'checked_in'])) {
		return;
	}

	const task = update_queue.locks(
		check_in_locks(msg.tournament_key, msg.match_id),
		update_queue.named('handle_match_player_check_in', () => new Promise((resolve, reject) => {
		app.db.tournaments.findOne({ key: msg.tournament_key }, async (err, tournament) => {
			if (err) {
				return reject(err);
			}

			app.db.matches.findOne({tournament_key: msg.tournament_key, _id: msg.match_id}, async (err, match) => {
				if (err) {
					return reject(err);
				}
				if (!match || !match.setup) {
					return reject(new Error('Match not found'));
				}

				if (ws.hall && !require('./hall_feed').canCheckIn(ws.hall,match)) return reject(new Error('Spiel nicht mehr in der Selbstanmeldung'));
				if (msg.checked_in && msg.require_preparation === true &&
					(match.setup.state !== 'preparation' || match.setup.now_on_court === true)) {
					return reject(new Error('Match is no longer in preparation'));
				}

				let player_found = false;
				for (const team of match.setup.teams) {
					for (const player of team.players) {
						if (player.btp_id == msg.player_id) {
							const entry_status = require('../static/js/btp_entry_status').player_blocking_status(match, player, team);
							if (msg.checked_in && entry_status) {
								return reject(new Error('Player is marked ' + entry_status + ' in BTP for this discipline and cannot be checked in'));
							}
							if (msg.checked_in && player.now_tablet_on_court) {
								return reject(new Error('Player is currently assigned as tablet operator and cannot be checked in'));
							}
							if (msg.checked_in) {
								const waiting_as_tabletoperator = await is_player_waiting_as_tabletoperator(app, msg.tournament_key, msg.player_id);
								if (waiting_as_tabletoperator) {
									return reject(new Error('Player is waiting as tablet operator and cannot be checked in'));
								}
							}
							player.checked_in = msg.checked_in;
							player_found = true;
						}
					}
				}

				if (!player_found) {
					return reject(new Error('Player not found in match'));
				}

				match.btp_needsync = true;
				match_utils.match_update(app, match, undefined, (err) => {
					if (err) {
						return reject(err);
					}
					debug_flags.log(app, msg.tournament_key, '[bts] auto_call_trace:player_check_in_updated', {
						ts: now_ms(app),
						tournament_key: msg.tournament_key,
						match_id: msg.match_id,
						player_id: msg.player_id,
						checked_in: !!msg.checked_in,
					});
					trigger_auto_call_after_readiness_change(app, msg.tournament_key);
					resolve();
				});
			});
		});
	})));
	update_queue.instance().execute(task).then(() => ws.respond(msg)).catch((err) => ws.respond(msg, err));
}

function is_player_waiting_as_tabletoperator(app, tournament_key, player_id) {
	return new Promise((resolve, reject) => {
		app.db.tabletoperators.find({ tournament_key, court: null }, (err, tabletoperators) => {
			if (err) {
				return reject(err);
			}

			resolve((tabletoperators || []).some((entry) => {
				if (!entry || !Array.isArray(entry.tabletoperator)) {
					return false;
				}

				return entry.tabletoperator.some((operator) => operator && operator.btp_id == player_id);
			}));
		});
	});
}

function trigger_auto_call_after_readiness_change(app, tournament_key) {
	const match_utils = require('./match_utils');
	debug_flags.log(app, tournament_key, '[bts] auto_call_trace:readiness_trigger_start', {
		ts: now_ms(app),
		tournament_key,
	});
	match_utils.queue_auto_execute_preparation_selections(app, tournament_key, (selectionErr) => {
		if (selectionErr) {
			console.warn('[bts] failed to auto select preparation matches after readiness change', selectionErr && (selectionErr.stack || selectionErr.message || String(selectionErr)));
			return;
		}
		debug_flags.log(app, tournament_key, '[bts] auto_call_trace:readiness_trigger_after_preparation_selection', {
			ts: now_ms(app),
			tournament_key,
		});
		match_utils.auto_call_matches_on_free_courts(app, tournament_key, (callErr) => {
			if (callErr) {
				console.warn('[bts] failed to auto call matches on free courts after readiness change', callErr && (callErr.stack || callErr.message || String(callErr)));
				return;
			}
			debug_flags.log(app, tournament_key, '[bts] auto_call_trace:readiness_trigger_after_auto_call', {
				ts: now_ms(app),
				tournament_key,
			});
		});
	});
}

function check_in_locks(tournament_key, match_id, role) {
	const locks = [
		update_queue.lock_keys.match(tournament_key, match_id),
	];
	if (!role || role === 'tabletoperator') {
		locks.push(update_queue.lock_keys.tabletoperators(tournament_key));
	}
	if (role === 'umpire' || role === 'service_judge') {
		locks.push(update_queue.lock_keys.umpires(tournament_key));
	}
	return locks;
}

function preparation_selection_execute_locks(tournament_key) {
	return [
		update_queue.lock_keys.selection(tournament_key),
		update_queue.lock_keys.preparation(tournament_key),
		update_queue.lock_keys.tabletoperators(tournament_key),
		update_queue.lock_keys.umpires(tournament_key),
	];
}

function match_call_on_court_locks(tournament_key, match_id, court_id) {
	return [
		update_queue.lock_keys.match(tournament_key, match_id),
		update_queue.lock_keys.court(tournament_key, court_id),
		update_queue.lock_keys.preparation(tournament_key),
		update_queue.lock_keys.auto_call(tournament_key),
		update_queue.lock_keys.tabletoperators(tournament_key),
		update_queue.lock_keys.umpires(tournament_key),
		update_queue.lock_keys.btp(tournament_key),
	];
}

function official_assignment_locks(tournament_key, match_id, source_match_id, options = {}) {
	const locks = [
		update_queue.lock_keys.match(tournament_key, match_id),
		update_queue.lock_keys.umpires(tournament_key),
		update_queue.lock_keys.btp(tournament_key),
	];
	if (source_match_id && source_match_id !== match_id) {
		locks.push(update_queue.lock_keys.match(tournament_key, source_match_id));
	}
	if (options.include_preparation) {
		locks.push(update_queue.lock_keys.preparation(tournament_key));
	}
	return locks;
}

function handle_match_participant_check_in(app, ws, msg) {
	const match_utils = require('./match_utils');

	if (!_require_msg(ws, msg, ['tournament_key', 'match_id', 'role', 'checked_in'])) {
		return;
	}

	const task = update_queue.locks(
		check_in_locks(msg.tournament_key, msg.match_id, msg.role),
		update_queue.named('handle_match_participant_check_in', () => new Promise((resolve, reject) => {
		app.db.tournaments.findOne({ key: msg.tournament_key }, (tournament_err, tournament) => {
			if (tournament_err) {
				return reject(tournament_err);
			}
			app.db.matches.findOne({ tournament_key: msg.tournament_key, _id: msg.match_id }, async (err, match) => {
				if (err) {
					return reject(err);
				}
				if (!match || !match.setup) {
					return reject(new Error('Match not found'));
				}

				if (ws.hall && !require('./hall_feed').canCheckIn(ws.hall,match)) return reject(new Error('Spiel nicht mehr in der Selbstanmeldung'));
				let participant_found = false;
				const checked_in = !!msg.checked_in;

				if (msg.role === 'umpire' || msg.role === 'service_judge') {
					if (tournament?.btp_settings?.check_in_per_match === false) {
						return resolve();
					}
					const participant = match.setup[msg.role];
					if (participant && participant.btp_id == msg.participant_id) {
						participant.checked_in = checked_in;
						participant_found = true;
					}
				} else if (msg.role === 'tabletoperator' && Array.isArray(match.setup.tabletoperators)) {
					if (msg.participant_ids !== undefined) {
						const participants = match.setup.tabletoperators;
						const ids = Array.isArray(msg.participant_ids) ? msg.participant_ids.map(String) : [];
						const expected = participants.map(person => String(person.btp_id));
						if (tournament?.tabletoperator_split_doubles || participants.length < 2 ||
							ids.length !== expected.length || new Set(ids).size !== ids.length ||
							participants.some(person => person.btp_id == null || Number(person.btp_id) < 0) ||
							!expected.every(id => ids.includes(id))) {
							return reject(new Error('Tablet operator pairing has changed or is called individually'));
						}
						participants.forEach(participant => { participant.checked_in = checked_in; });
						participant_found = true;
					} else {
						match.setup.tabletoperators.forEach((participant) => {
							if (participant.btp_id == msg.participant_id) {
								participant.checked_in = checked_in;
								participant_found = true;
							}
						});
					}
				}

				if (!participant_found) {
					return reject(new Error('Participant not found in match'));
				}

				match.btp_needsync = true;
				match_utils.match_update(app, match, undefined, (update_err) => {
					if (update_err) {
						return reject(update_err);
					}
					debug_flags.log(app, msg.tournament_key, '[bts] auto_call_trace:participant_check_in_updated', {
						ts: now_ms(app),
						tournament_key: msg.tournament_key,
						match_id: msg.match_id,
						role: msg.role,
						participant_id: msg.participant_id,
						checked_in,
					});
					if ((msg.role === 'umpire' || msg.role === 'service_judge') && tournament?.btp_settings?.check_in_per_match !== false) {
						const participant = match.setup[msg.role];
						if (!participant) {
							trigger_auto_call_after_readiness_change(app, msg.tournament_key);
							return resolve();
						}
						const official_query = participant._id
							? { tournament_key: msg.tournament_key, _id: participant._id }
							: { tournament_key: msg.tournament_key, btp_id: msg.participant_id };
						return app.db.umpires.update(
							official_query,
							{ $set: { checked_in } },
							{ returnUpdatedDocs: true },
							(official_err, numAffected, updated_official) => {
								if (official_err) {
									return reject(official_err);
								}
								if (numAffected > 0 && updated_official) {
									notify_change(app, msg.tournament_key, 'umpire_updated', updated_official);
								}
								trigger_auto_call_after_readiness_change(app, msg.tournament_key);
								resolve();
							}
						);
					}
					trigger_auto_call_after_readiness_change(app, msg.tournament_key);
					resolve();
				});
			});
		});
	})));
	update_queue.instance().execute(task).then(() => ws.respond(msg)).catch((err) => ws.respond(msg, err));
}


function handle_begin_to_play_call(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'setup'])) {
		return;
	}


	return require('./match_entry_guard').announce(app, ws, msg, 'begin_to_play_call', true, _extract_setup);
}

function handle_announce_match_manually(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'match'])) {
		return;
	}
	return require('./match_entry_guard').announce(app, ws, msg, 'match_called_on_court', false);
}


function handle_free_announce(app, ws, msg) {
	if (!_require_msg(ws, msg, ['text'])) {
		return;
	}
	const tournament_key = msg.tournament_key;
	const text = msg.text;
	const announcement_claim_key = typeof msg.announcement_claim_key === 'string'
		? msg.announcement_claim_key.trim().slice(0, 160)
		: '';

	notify_change(app, tournament_key, 'free_announce', {
		text,
		...(['server', 'browser'].includes(msg.speech_mode) ? {speech_mode: msg.speech_mode} : {}),
		...(announcement_claim_key ? {_announcement_claim_key: announcement_claim_key} : {}),
	});

	ws.respond(msg);
}

function handle_emergency_announce(app, ws, msg) {

	if (!_require_msg(ws, msg, ['tournament_key', 'enable'])) {
		return;
	}
	const tournament_key = msg.tournament_key;
	const enable = msg.enable;
	if (typeof enable !== 'boolean') return ws.respond(msg, { message: 'enable must be a boolean' });

	require('./emergency_audio')(app).set_enabled(tournament_key, enable);
	notify_change(app, tournament_key, 'emergency_announce', enable);

	ws.respond(msg);
}

function handle_emergency_audio_subscribe(app, ws, msg) {
	if (typeof msg.tournament_key !== 'string' || !msg.tournament_key) return ws.respond(msg, { message: 'Missing tournament_key' });
	require('./emergency_audio')(app).subscribe(ws, msg.tournament_key);
	ws.respond(msg);
}

function handle_emergency_audio_release(app, ws, msg) {
	require('./emergency_audio')(app).release(ws);
	ws.respond(msg);
}

function handle_second_call_tabletoperator(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'setup'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const setup = _extract_setup(msg.setup);

	notify_change(app, tournament_key, 'second_call_tabletoperator', { match__id: msg.match_id || msg.setup._match_id, setup });
	
	ws.respond(msg);
}

function handle_second_preparation_call_tabletoperator(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'setup'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const setup = _extract_setup(msg.setup);

	notify_change(app, tournament_key, 'second_preparation_call_tabletoperator', { match__id: msg.match_id || msg.setup._match_id, setup });
	
	ws.respond(msg);
}

function handle_second_call_umpire(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'setup'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const setup = _extract_setup(msg.setup);

	notify_change(app, tournament_key, 'second_call_umpire', { match__id: msg.match_id || msg.setup._match_id, setup });

	ws.respond(msg);
}

function handle_second_preparation_call_umpire(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'setup'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const setup = _extract_setup(msg.setup);

	notify_change(app, tournament_key, 'second_preparation_call_umpire', { match__id: msg.match_id || msg.setup._match_id, setup });

	ws.respond(msg);
}

function handle_second_call_servicejudge(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'setup'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const setup = _extract_setup(msg.setup);

	notify_change(app, tournament_key, 'second_call_servicejudge', { match__id: msg.match_id || msg.setup._match_id, setup });

	ws.respond(msg);
}

function handle_second_preparation_call_servicejudge(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'setup'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const setup = _extract_setup(msg.setup);

	notify_change(app, tournament_key, 'second_preparation_call_servicejudge', { match__id: msg.match_id || msg.setup._match_id, setup });

	ws.respond(msg);
}


function handle_second_call_team_one(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'setup'])) {
		return;
	}


	return require('./match_entry_guard').announce(app, ws, msg, 'second_call_team_one', true, _extract_setup);
}


function handle_second_preparation_call_team_one(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'setup'])) {
		return;
	}


	return require('./match_entry_guard').announce(app, ws, msg, 'second_preparation_call_team_one', true, _extract_setup);
}

function handle_official_list_move(app, ws, msg) {
  const match_utils = require('./match_utils');
  if (!_require_msg(ws, msg, [
    'tournament_key',
    'official_id',
    'from_list',
    'to_list'
  ])) {
    return;
  }

  const {
    tournament_key,
    official_id,
    prev_btp_id,
    next_btp_id,
    prev_official_id,
    next_official_id,
    ordered_official_ids,
    from_list,
    to_list
  } = msg;

  app.db.tournaments.findOne({ key: tournament_key }, function (tournament_err, tournament) {
    if (tournament_err) return cerror.ws(ws, tournament_err);
    if (!tournament) return cerror.ws(ws, new Error('tournament not found'));

    if (Array.isArray(ordered_official_ids) && ordered_official_ids.length > 0) {
      const unique_ordered_ids = [...new Set(ordered_official_ids.filter(Boolean))];
      if (!unique_ordered_ids.includes(official_id)) {
        unique_ordered_ids.push(official_id);
      }
      return app.db.umpires.find({
        tournament_key,
        _id: { $in: unique_ordered_ids }
      }, function(err, docs) {
      if (err) return cerror.ws(ws, err);
      const currentUmpire = docs.find((u) => u._id === official_id);
      if (!currentUmpire) {
        return cerror.ws(ws, new Error('current umpire not found'));
      }

      const now = now_ms(app);
      const updates = unique_ordered_ids.map((id, index) => {
        const setObj = {};
        if (id === official_id) {
          setObj[from_list] = null;
          setObj['inactive_list'] = null;
          setObj['service_judge_pause'] = null;
          setObj['umpire_pause'] = null;
          setObj['service_judge_manual_pause'] = null;
          setObj['umpire_manual_pause'] = null;
          setObj['service_judge_wait'] = null;
          setObj['umpire_wait'] = null;
          setObj['service_judge_on_court'] = null;
          setObj['umpire_on_court'] = null;
          setObj['is_planed_as_service_judge'] = false;
          setObj['is_planed_as_umpire'] = false;
        }
        setObj[_official_list_target_field(to_list)] = _official_list_target_ts(to_list, now + index, tournament);
        const updated_official = { ...(docs.find((u) => u._id === id) || {}), ...setObj };
        setObj.checked_in = match_utils.get_effective_technical_official_checked_in(updated_official, tournament);
        return { _id: id, setObj };
      });

      return async.eachSeries(updates, function(entry, next) {
        app.db.umpires.update(
          { _id: entry._id, tournament_key },
          { $set: entry.setObj },
          {},
          next
        );
      }, function(err2) {
        if (err2) return cerror.ws(ws, err2);
        app.db.umpires.find(
          { tournament_key, _id: { $in: unique_ordered_ids } },
          function(err3, updatedOfficials) {
            if (err3) return cerror.ws(ws, err3);
            app.db.umpires.find({ tournament_key }, function(err4, all_umpires) {
              if (err4) return cerror.ws(ws, err4);
              updatedOfficials.forEach((updated) => {
                notify_change(app, tournament_key, 'umpire_updated', updated);
              });
              notify_change(app, tournament_key, 'umpires_changed', { all_umpires });
              notify_change(app, tournament_key, 'official_list_move', {
                official_id,
                from_list,
                to_list,
                new_ts: _official_list_target_ts(to_list, now + unique_ordered_ids.indexOf(official_id), tournament),
              });
              ws.respond(msg);
            });
          }
        );
      });
      });
    }

    // btp_id sicher normalisieren
    const prevId = (prev_btp_id == null) ? null : Number(prev_btp_id);
    const nextId = (next_btp_id == null) ? null : Number(next_btp_id);

    const neighborOfficialIds = [];
    if (prev_official_id) neighborOfficialIds.push(prev_official_id);
    if (next_official_id) neighborOfficialIds.push(next_official_id);

    const neighborBtpIds = [];
    if (Number.isFinite(prevId)) neighborBtpIds.push(prevId);
    if (Number.isFinite(nextId)) neighborBtpIds.push(nextId);

    // Query: current über _id, prev/next primär über _id, fallback über btp_id
    const query = {
      tournament_key,
      $or: [{ _id: official_id }]
    };
    if (neighborOfficialIds.length > 0) {
      query.$or.push({ _id: { $in: neighborOfficialIds } });
    }
    if (neighborBtpIds.length > 0) {
      query.$or.push({ btp_id: { $in: neighborBtpIds } });
    }

    app.db.umpires.find(query, function (err, docs) {
    if (err) return cerror.ws(ws, err);

    let currentUmpire = null;
    let prevUmpire = null;
    let nextUmpire = null;

    for (const u of docs) {
      if (u._id === official_id) {
        currentUmpire = u;
        continue;
      }
      if (prev_official_id && u._id === prev_official_id) {
        prevUmpire = u;
        continue;
      }
      if (next_official_id && u._id === next_official_id) {
        nextUmpire = u;
        continue;
      }
      if (Number.isFinite(prevId) && Number(u.btp_id) === prevId) {
        prevUmpire = u;
        continue;
      }
      if (Number.isFinite(nextId) && Number(u.btp_id) === nextId) {
        nextUmpire = u;
      }
    }

    if (!currentUmpire) {
      return cerror.ws(ws, new Error('current umpire not found'));
    }

    // --- Timestamp für to_list berechnen gemäß deiner Regeln (robust gegen null) ---
    const now = now_ms(app);

    const prevTS = (prevUmpire && prevUmpire[to_list] != null) ? Number(prevUmpire[to_list]) : null;
    const nextTS = (nextUmpire && nextUmpire[to_list] != null) ? Number(nextUmpire[to_list]) : null;

    const prevOk = (prevTS != null) && Number.isFinite(prevTS);
    const nextOk = (nextTS != null) && Number.isFinite(nextTS);

    let newTS;

    // Ende der Liste: wenn es keinen Nachfolger gibt -> aktueller Timestamp
    if (!nextUmpire || !nextOk) {
      newTS = now;

    // Anfang der Liste: kein Vorgänger, aber Nachfolger -> zwischen 0 und next
    } else if (!prevUmpire || !prevOk) {
      newTS = nextTS / 2;

    // Zwischen zwei Elementen -> Mittelwert
    } else {
      newTS = (prevTS + nextTS) / 2;
    }
    newTS = _official_list_target_ts(to_list, newTS, tournament);

    // --- Update vorbereiten ---
    // Spezifikation:
    // - currentUmpire[from_list] = null
    // - currentUmpire[to_list] = newTS
	    const setObj = {};
		
		    setObj[from_list] = null;
		    setObj['inactive_list'] = null;
		    setObj['service_judge_pause'] = null;
		    setObj['umpire_pause'] = null;
		    setObj['service_judge_manual_pause'] = null;
		    setObj['umpire_manual_pause'] = null;
		    setObj['service_judge_wait'] = null;
		    setObj['umpire_wait'] = null;
		    setObj['service_judge_on_court'] = null;
		    setObj['umpire_on_court'] = null;
		    setObj['is_planed_as_service_judge'] = false;
		    setObj['is_planed_as_umpire'] = false;
    setObj[_official_list_target_field(to_list)] = newTS;
    setObj.checked_in = match_utils.get_effective_technical_official_checked_in({ ...currentUmpire, ...setObj }, tournament);

    app.db.umpires.update(
      { _id: currentUmpire._id, tournament_key },
      { $set: setObj },
      {},
      function (err2) {
        if (err2) return cerror.ws(ws, err2);

        // Optional: aktualisiertes Objekt laden (für Broadcast/Clients)
        app.db.umpires.findOne(
          { _id: currentUmpire._id, tournament_key },
          function (err3, updated) {
            if (err3) return cerror.ws(ws, err3);

            notify_change(app, tournament_key, 'official_list_move', {
              official_id: currentUmpire._id,
              from_list,
              to_list,
              new_ts: newTS,
            });
            notify_change(app, tournament_key, 'umpire_updated', updated);

			ws.respond(msg);	
          }
        );
      }
    );
    });
  });
}

function handle_official_edit(app, ws, msg) {
  // Pflichtfelder prüfen
  if (!_require_msg(ws, msg, ['tournament_key', 'official_id', 'field', 'value'])) {
    return;
  }

  const { tournament_key, official_id, field, value } = msg;

  // Nur diese Felder dürfen vom Client geändert werden
  if (field !== 'is_umpire' && field !== 'is_service_judge') {
    return ws.respond(
      msg,
      new Error('Field not allowed for official_edit: ' + field)
    );
  }

  // Checkbox-Wert normalisieren
  const newVal = !!value;

  // Offiziellen suchen
  app.db.umpires.findOne(
    { _id: official_id, tournament_key },
    function (err, umpire) {
      if (err) {
        return ws.respond(msg, err);
      }

      if (!umpire) {
        return ws.respond(
          msg,
          new Error(
            'Cannot find official ' +
              official_id +
              ' of tournament ' +
              tournament_key +
              ' in database'
          )
        );
      }

      // Update vorbereiten
      const setObj = {};
      setObj[field] = newVal;
      setObj.updated_at = now_ms(app); // optional

      // DB-Update
      app.db.umpires.update(
        { _id: official_id, tournament_key },
        { $set: setObj },
        {},
        function (err2) {
          if (err2) {
            return ws.respond(msg, err2);
          }

          // Aktualisiertes Dokument laden (für Broadcast)
          app.db.umpires.findOne(
            { _id: official_id, tournament_key },
            function (err3, updated) {
              if (err3) {
                return ws.respond(msg, err3);
              }

              // Broadcast an alle Clients
              notify_change(app, tournament_key, 'official_edit', {
                official_id,
                field,
                value: newVal
              });

              ws.respond(msg);
            }
          );
        }
      );
    }
  );
}

function handle_official_roles_edit(app, ws, msg) {
  if (!_require_msg(ws, msg, ['tournament_key', 'official_id', 'is_umpire', 'is_service_judge'])) {
    return;
  }

  const { tournament_key, official_id } = msg;
  const setObj = {
    is_umpire: !!msg.is_umpire,
    is_service_judge: !!msg.is_service_judge,
    updated_at: now_ms(app)
  };

  app.db.umpires.findOne({ _id: official_id, tournament_key }, function (err, umpire) {
    if (err) {
      return ws.respond(msg, err);
    }
    if (!umpire) {
      return ws.respond(
        msg,
        new Error(
          'Cannot find official ' +
            official_id +
            ' of tournament ' +
            tournament_key +
            ' in database'
        )
      );
    }

    app.db.umpires.update(
      { _id: official_id, tournament_key },
      { $set: setObj },
      {},
      function (err2) {
        if (err2) {
          return ws.respond(msg, err2);
        }

        app.db.umpires.findOne(
          { _id: official_id, tournament_key },
          function (err3, updated) {
            if (err3) {
              return ws.respond(msg, err3);
            }

            notify_change(app, tournament_key, 'umpire_updated', updated);
            ws.respond(msg);
          }
        );
      }
    );
  });
}

function _assign_next_umpire_to_match(app, tournament_key, match_id, options = {}) {
  const skip_btp_push = options && options.skip_btp_push === true;
  return new Promise((resolve, reject) => {
    app.db.tournaments.findOne({ key: tournament_key }, function (tournament_err, tournament) {
      if (tournament_err) return reject(tournament_err);
    app.db.matches.findOne({ _id: match_id, tournament_key }, function (err, match) {
      if (err) return reject(err);
      if (!match) {
        return reject(
          new Error('Cannot find match ' + match_id + ' of tournament ' + tournament_key + ' in database')
        );
      }

      if (match.setup?.umpire) {
        return reject(
          new Error('Match already has assigned umpire')
        );
      }

	  const setup = match.setup;
	  if (setup.court_id) {
		return app.db.courts.findOne({ tournament_key, _id: setup.court_id }, function(courtErr, court) {
			if (courtErr) return reject(courtErr);
			if (court && court.has_umpire === false) {
				return reject(new Error('Court has no space for an umpire'));
			}
			return continue_assign();
		});
	  }

	  return continue_assign();

	  function continue_assign() {

      app.db.umpires
        .find({ tournament_key, umpire_wait: { $ne: null } })
        .sort({ umpire_wait: 1 })
        .limit(1)
        .exec(function (err2, umps) {
          if (err2) return reject(err2);
          if (!umps || umps.length === 0) {
            return reject(new Error('No umpire available'));
          }

          const umpire = umps[0];

          app.db.umpires.update(
            { _id: umpire._id, tournament_key, umpire_wait: { $ne: null } },
            { $set: { umpire_wait: null,
					      service_judge_wait: null,
					      is_planed_as_umpire: true,
					      is_planed_as_service_judge: false } },
            {},
            function (err3, affected1) {
              if (err3) return reject(err3);
              if (affected1 === 0) {
                return reject(new Error('Umpire was already taken by another assignment'));
              }

              setup.umpire = _pack_official_for_match(umpire, options.tournament || tournament || null);

              app.db.matches.update(
                { _id: match_id, tournament_key, 'setup.umpire': { $exists: false } },
                { $set: { setup, btp_needsync: true } },
                {},
                function (err4, affectedMatch) {
                  if (err4 || affectedMatch === 0) {
                    app.db.umpires.update(
                      { _id: umpire._id, tournament_key },
                      { $set: { umpire_wait: umpire.is_umpire ? now_ms(app)/10 : null,
							    service_judge_wait: umpire.is_service_judge ? now_ms(app)/10 : null,
							    is_planed_as_umpire: false,
							    is_planed_as_service_judge: false
						   } }
                    );
                    return reject(err4 || new Error('Match changed during official assignment'));
                  }

                  app.db.matches.findOne(
                    { _id: match_id, tournament_key },
                    function (err5, updatedMatch) {
                      if (err5) return reject(err5);

                      notify_change(app, tournament_key, 'match_edit', {match__id: match_id, match: updatedMatch});
					  if (!skip_btp_push) {
					  	btp_manager.update_score(app, updatedMatch);
					  }

                      app.db.umpires.find(
                        { tournament_key, _id: umpire._id },
                        function (err6, updatedOfficials) {
                          if (err6) {
                            return reject(err6);
                          }
                          if (updatedOfficials) {
                            for (const u of updatedOfficials) {
                              notify_change(app, tournament_key, 'umpire_updated', u);
                            }
                          }
                          app.db.umpires.find({ tournament_key }, function (err7, all_umpires) {
                            if (err7) {
                              return reject(err7);
                            }
                            notify_change(app, tournament_key, 'umpires_changed', { all_umpires });
                            resolve();
                          });
                        }
                      );
                    }
                  );
                }
              );
            }
          );
        });
	  }
    });
    });
  });
}

function assign_next_umpire_to_match(app, tournament_key, match_id) {
  const task = update_queue.locks(
    official_assignment_locks(tournament_key, match_id, null, { include_preparation: true }),
    update_queue.named('handle_add_officials_to_match', () => _assign_next_umpire_to_match(app, tournament_key, match_id))
  );
  return update_queue.instance().execute(task);
}

function handle_add_officials_to_match(app, ws, msg) {
  if (!_require_msg(ws, msg, ['tournament_key', 'match_id'])) {
    return;
  }

  const { tournament_key, match_id } = msg;
  assign_next_umpire_to_match(app, tournament_key, match_id)
    .then(() => ws.respond(msg))
    .catch((err) => ws.respond(msg, err));
}

function _assign_next_service_judge_to_match(app, tournament_key, match_id, options = {}) {
  const skip_btp_push = options && options.skip_btp_push === true;
  return new Promise((resolve, reject) => {
    app.db.tournaments.findOne({ key: tournament_key }, function (tournament_err, tournament) {
      if (tournament_err) return reject(tournament_err);
    app.db.matches.findOne({ _id: match_id, tournament_key }, function (err, match) {
      if (err) return reject(err);
      if (!match) {
        return reject(
          new Error('Cannot find match ' + match_id + ' of tournament ' + tournament_key + ' in database')
        );
      }

      if (!match.setup?.umpire) {
        return reject(new Error('Match has no assigned umpire'));
      }
      if (match.setup?.service_judge) {
        return reject(new Error('Match already has assigned service judge'));
      }

      const setup = match.setup;
      if (setup.court_id) {
		return app.db.courts.findOne({ tournament_key, _id: setup.court_id }, function(courtErr, court) {
			if (courtErr) return reject(courtErr);
			if (court && court.has_service_judge === false) {
				return reject(new Error('Court has no space for a service judge'));
			}
			return continue_assign();
		});
      }

      return continue_assign();

      function continue_assign() {

      app.db.umpires
        .find({ tournament_key, service_judge_wait: { $ne: null } })
        .sort({ service_judge_wait: 1 })
        .limit(1)
        .exec(function (err2, sjs) {
          if (err2) return reject(err2);
          if (!sjs || sjs.length === 0) {
            return reject(new Error('No service judge available'));
          }

          const service_judge = sjs[0];

          app.db.umpires.update(
            { _id: service_judge._id, tournament_key, service_judge_wait: { $ne: null } },
            { $set: { service_judge_wait: null, umpire_wait: null, is_planed_as_service_judge: true, is_planed_as_umpire: false } },
            {},
            function (err3, affected) {
              if (err3) return reject(err3);
              if (affected === 0) {
                return reject(new Error('Service judge was already taken'));
              }

              setup.service_judge = _pack_official_for_match(service_judge, options.tournament || tournament || null);

              app.db.matches.update(
                { _id: match_id, tournament_key, 'setup.umpire': { $exists: true }, 'setup.service_judge': { $exists: false } },
                { $set: { setup, btp_needsync: true } },
                {},
                function (err4, affectedMatch) {
                  if (err4 || affectedMatch === 0) {
                    app.db.umpires.update(
                      { _id: service_judge._id, tournament_key },
                      { $set: {
						  service_judge_wait: service_judge.is_service_judge ? now_ms(app) / 10 : null,
						  umpire_wait: service_judge.is_umpire ? now_ms(app) / 10 : null,
						  is_planed_as_service_judge: false,
						  is_planed_as_umpire: false
					  } }
                    );
                    return reject(err4 || new Error('Match changed during service judge assignment'));
                  }

                  app.db.matches.findOne(
                    { _id: match_id, tournament_key },
                    function (err5, updatedMatch) {
                      if (err5) return reject(err5);

                      notify_change(app, tournament_key, 'match_edit', { match__id: match_id, match: updatedMatch });
                      if (!skip_btp_push) {
                      	btp_manager.update_score(app, updatedMatch);
                      }

                      app.db.umpires.findOne(
                        { tournament_key, _id: service_judge._id },
                        function (err6, updatedOfficial) {
                          if (err6) {
                            return reject(err6);
                          }
                          if (updatedOfficial) {
                            notify_change(app, tournament_key, 'umpire_updated', updatedOfficial);
                          }
                          app.db.umpires.find({ tournament_key }, function (err7, all_umpires) {
                            if (err7) {
                              return reject(err7);
                            }
                            notify_change(app, tournament_key, 'umpires_changed', { all_umpires });
                            resolve();
                          });
                        }
                      );
                    }
                  );
                }
              );
            }
          );
        });
	  }
    });
    });
  });
}

function assign_next_service_judge_to_match(app, tournament_key, match_id) {
  const task = update_queue.locks(
    official_assignment_locks(tournament_key, match_id, null, { include_preparation: true }),
    update_queue.named('handle_add_service_judge_to_match', () => _assign_next_service_judge_to_match(app, tournament_key, match_id))
  );
  return update_queue.instance().execute(task);
}

function handle_add_service_judge_to_match(app, ws, msg) {
  if (!_require_msg(ws, msg, ['tournament_key', 'match_id'])) {
    return;
  }

  const { tournament_key, match_id } = msg;
  assign_next_service_judge_to_match(app, tournament_key, match_id)
    .then(() => ws.respond(msg))
    .catch((err) => ws.respond(msg, err));
}

function _pack_official_for_match(u, tournament = null) {
  const match_utils = require('./match_utils');
  return {
    _id: u._id,
    btp_id: u.btp_id,
    name: u.name,
    firstname: u.firstname,
    surname: u.surname,
    country: u.country,
    is_umpire: !!u.is_umpire,
    is_service_judge: !!u.is_service_judge,
    umpire_wait: u.umpire_wait ?? null,
    service_judge_wait: u.service_judge_wait ?? null,
    checked_in: match_utils.get_effective_technical_official_checked_in(u, tournament)
  };
}

function handle_assign_official_to_preparation_match(app, ws, msg) {
  if (!_require_msg(ws, msg, ['tournament_key', 'official_id', 'match_id', 'role'])) {
    return;
  }

  const { tournament_key, official_id, match_id, role, source_match_id, source_type, source_role } = msg;
  if (role !== 'umpire' && role !== 'service_judge') {
    return cerror.ws(ws, new Error('Invalid role for assign_official_to_preparation_match: ' + role));
  }
  if (source_type != null && source_type !== 'preparation' && source_type !== 'assigned') {
    return cerror.ws(ws, new Error('Invalid source_type for assign_official_to_preparation_match: ' + source_type));
  }
  if (source_role != null && source_role !== 'umpire' && source_role !== 'service_judge') {
    return cerror.ws(ws, new Error('Invalid source_role for assign_official_to_preparation_match: ' + source_role));
  }

  const role_flag = role === 'umpire' ? 'is_planed_as_umpire' : 'is_planed_as_service_judge';

  const task = update_queue.locks(
    official_assignment_locks(tournament_key, match_id, source_match_id, { include_preparation: true }),
    update_queue.named('handle_assign_official_to_preparation_match', () => new Promise((resolve, reject) => {
    app.db.tournaments.findOne({ key: tournament_key }, function (tournament_err, tournament) {
      if (tournament_err) return reject(tournament_err);
    app.db.matches.find({ tournament_key, _id: { $in: [...new Set([match_id, source_match_id].filter(Boolean))] } }, function (err, matches) {
      if (err) return reject(err);
      const match = matches.find((m) => m._id === match_id);
      if (!match) return reject(new Error('Cannot find match ' + match_id));
      if ((match.setup || {}).state !== 'preparation') {
        return reject(new Error('Match is not in preparation'));
      }
      const source_match = source_match_id ? matches.find((m) => m._id === source_match_id) : null;
      if (source_match_id && !source_match) {
        return reject(new Error('Cannot find source match ' + source_match_id));
      }
      const same_match_move = !!source_match && source_match._id === match_id;
      if (match.setup && match.setup[role] && (!same_match_move || source_role !== role || match.setup[role]._id !== official_id)) {
        return reject(new Error('Match already has assigned ' + role));
      }
      if (source_match) {
        const source_setup = source_match.setup || {};
        const source_official = source_setup[source_role];
        if (!source_official || source_official._id !== official_id) {
          return reject(new Error('Official is not assigned to the source match/role'));
        }
      }

      app.db.umpires.findOne({ _id: official_id, tournament_key }, function (err2, official) {
        if (err2) return reject(err2);
        if (!official) return reject(new Error('Cannot find official ' + official_id));

        const target_setup = structuredClone(match.setup || {});
        const source_setup = source_match ? structuredClone(source_match.setup || {}) : null;
        if (source_setup && source_role) {
          const current_btp_id = source_setup[source_role] && source_setup[source_role].btp_id != null ? source_setup[source_role].btp_id : null;
          delete source_setup[source_role];
          if (current_btp_id != null) {
            source_setup[source_role === 'umpire' ? 'suppressed_umpire_btp_id' : 'suppressed_service_judge_btp_id'] = current_btp_id;
          }
          if (same_match_move) {
            delete target_setup[source_role];
            if (current_btp_id != null) {
              target_setup[source_role === 'umpire' ? 'suppressed_umpire_btp_id' : 'suppressed_service_judge_btp_id'] = current_btp_id;
            }
          }
        }
        target_setup[role] = _pack_official_for_match(official, tournament || null);
        delete target_setup[role === 'umpire' ? 'suppressed_umpire_btp_id' : 'suppressed_service_judge_btp_id'];

	        const officialSetObj = {
	          inactive_list: null,
	          service_judge_pause: null,
	          umpire_pause: null,
	          service_judge_manual_pause: null,
	          umpire_manual_pause: null,
	          service_judge_wait: null,
          umpire_wait: null,
          service_judge_on_court: null,
          umpire_on_court: null,
          is_planed_as_service_judge: false,
          is_planed_as_umpire: false
        };
        officialSetObj[role_flag] = true;

        app.db.umpires.update(
          { _id: official_id, tournament_key },
          { $set: officialSetObj },
          {},
          function (err3) {
            if (err3) return reject(err3);

            const finish = () => {
              app.db.umpires.findOne({ _id: official_id, tournament_key }, function (err6, updatedOfficial) {
                if (err6) return reject(err6);
                const match_ids = [...new Set([match_id, source_match_id].filter(Boolean))];
                app.db.matches.find({ tournament_key, _id: { $in: match_ids } }, function (err7, updatedMatches) {
                  if (err7) return reject(err7);
                  updatedMatches.forEach((updatedMatch) => {
                    notify_change(app, tournament_key, 'match_edit', { match__id: updatedMatch._id, match: updatedMatch });
                    btp_manager.update_score(app, updatedMatch);
                  });
                  notify_change(app, tournament_key, 'umpire_updated', updatedOfficial);
                  resolve();
                });
              });
            };

            if (same_match_move) {
              const same_guard = { _id: match_id, tournament_key, [`setup.${source_role}._id`]: official_id };
              if (source_role !== role) {
                same_guard[`setup.${role}`] = { $exists: false };
              }
              app.db.matches.update(
                same_guard,
                { $set: { setup: target_setup, btp_needsync: true } },
                {},
                function (err4, affected) {
                  if (err4) return reject(err4);
                  if (!affected) return reject(new Error('Match changed during official reassignment'));
                  finish();
                }
              );
              return;
            }

            const update_source = (cb) => {
              if (!source_match) return cb();
              const source_guard = { _id: source_match_id, tournament_key, [`setup.${source_role}._id`]: official_id };
              app.db.matches.update(
                source_guard,
                { $set: { setup: source_setup, btp_needsync: true } },
                {},
                function (err4, affected) {
                  if (err4) return cb(err4);
                  if (!affected) return cb(new Error('Source match changed during official move'));
                  cb();
                }
              );
            };

            update_source(function (err4) {
              if (err4) return reject(err4);
              const guard = { _id: match_id, tournament_key };
              guard[`setup.${role}`] = { $exists: false };
              app.db.matches.update(
                guard,
                { $set: { setup: target_setup, btp_needsync: true } },
                {},
                function (err5, affected) {
                  if (err5) return reject(err5);
                  if (!affected) return reject(new Error('Match changed during official assignment'));
                  finish();
                }
              );
            });
          }
        );
      });
    });
    });
  })));
  update_queue.instance().execute(task).then(() => ws.respond(msg)).catch((err) => cerror.ws(ws, err));
}

function handle_assign_official_to_match(app, ws, msg) {
  if (!_require_msg(ws, msg, ['tournament_key', 'official_id', 'match_id', 'role'])) {
    return;
  }

  const { tournament_key, official_id, match_id, role, source_match_id, source_type, source_role } = msg;
  if (role !== 'umpire' && role !== 'service_judge') {
    return cerror.ws(ws, new Error('Invalid role for assign_official_to_match: ' + role));
  }
  if (source_type != null && source_type !== 'preparation' && source_type !== 'assigned') {
    return cerror.ws(ws, new Error('Invalid source_type for assign_official_to_match: ' + source_type));
  }
  if (source_role != null && source_role !== 'umpire' && source_role !== 'service_judge') {
    return cerror.ws(ws, new Error('Invalid source_role for assign_official_to_match: ' + source_role));
  }

  const role_flag = role === 'umpire' ? 'is_planed_as_umpire' : 'is_planed_as_service_judge';

  const task = update_queue.locks(
    official_assignment_locks(tournament_key, match_id, source_match_id, { include_preparation: true }),
    update_queue.named('handle_assign_official_to_match', () => new Promise((resolve, reject) => {
    app.db.tournaments.findOne({ key: tournament_key }, function (tournament_err, tournament) {
      if (tournament_err) return reject(tournament_err);
    app.db.matches.find({ tournament_key, _id: { $in: [...new Set([match_id, source_match_id].filter(Boolean))] } }, function (err, matches) {
      if (err) return reject(err);
      const match = matches.find((m) => m._id === match_id);
      if (!match) return reject(new Error('Cannot find match ' + match_id));
      const state = (match.setup || {}).state;
      if (state === 'preparation' || ['oncourt', 'blocked', 'finished'].includes(state)) {
        return reject(new Error('Match cannot be assigned in state ' + state));
      }
      const source_match = source_match_id ? matches.find((m) => m._id === source_match_id) : null;
      if (source_match_id && !source_match) {
        return reject(new Error('Cannot find source match ' + source_match_id));
      }
      const same_match_move = !!source_match && source_match._id === match_id;
      if (match.setup && match.setup[role] && (!same_match_move || source_role !== role || match.setup[role]._id !== official_id)) {
        return reject(new Error('Match already has assigned ' + role));
      }
      if (source_match) {
        const source_setup = source_match.setup || {};
        const source_official = source_setup[source_role];
        if (!source_official || source_official._id !== official_id) {
          return reject(new Error('Official is not assigned to the source match/role'));
        }
      }

      app.db.umpires.findOne({ _id: official_id, tournament_key }, function (err2, official) {
        if (err2) return reject(err2);
        if (!official) return reject(new Error('Cannot find official ' + official_id));

        const target_setup = structuredClone(match.setup || {});
        const source_setup = source_match ? structuredClone(source_match.setup || {}) : null;
        if (source_setup && source_role) {
          const current_btp_id = source_setup[source_role] && source_setup[source_role].btp_id != null ? source_setup[source_role].btp_id : null;
          delete source_setup[source_role];
          if (current_btp_id != null) {
            source_setup[source_role === 'umpire' ? 'suppressed_umpire_btp_id' : 'suppressed_service_judge_btp_id'] = current_btp_id;
          }
          if (same_match_move) {
            delete target_setup[source_role];
            if (current_btp_id != null) {
              target_setup[source_role === 'umpire' ? 'suppressed_umpire_btp_id' : 'suppressed_service_judge_btp_id'] = current_btp_id;
            }
          }
        }
        target_setup[role] = _pack_official_for_match(official, tournament || null);
        delete target_setup[role === 'umpire' ? 'suppressed_umpire_btp_id' : 'suppressed_service_judge_btp_id'];

	        const officialSetObj = {
	          inactive_list: null,
	          service_judge_pause: null,
	          umpire_pause: null,
	          service_judge_manual_pause: null,
	          umpire_manual_pause: null,
	          service_judge_wait: null,
          umpire_wait: null,
          service_judge_on_court: null,
          umpire_on_court: null,
          is_planed_as_service_judge: false,
          is_planed_as_umpire: false
        };
        officialSetObj[role_flag] = true;

        app.db.umpires.update(
          { _id: official_id, tournament_key },
          { $set: officialSetObj },
          {},
          function (err3) {
            if (err3) return reject(err3);

            const finish = () => {
              app.db.umpires.findOne({ _id: official_id, tournament_key }, function (err6, updatedOfficial) {
                if (err6) return reject(err6);
                const match_ids = [...new Set([match_id, source_match_id].filter(Boolean))];
                app.db.matches.find({ tournament_key, _id: { $in: match_ids } }, function (err7, updatedMatches) {
                  if (err7) return reject(err7);
                  updatedMatches.forEach((updatedMatch) => {
                    notify_change(app, tournament_key, 'match_edit', { match__id: updatedMatch._id, match: updatedMatch });
                    btp_manager.update_score(app, updatedMatch);
                  });
                  notify_change(app, tournament_key, 'umpire_updated', updatedOfficial);
                  resolve();
                });
              });
            };

            if (same_match_move) {
              const same_guard = { _id: match_id, tournament_key, [`setup.${source_role}._id`]: official_id };
              if (source_role !== role) {
                same_guard[`setup.${role}`] = { $exists: false };
              }
              app.db.matches.update(
                same_guard,
                { $set: { setup: target_setup, btp_needsync: true } },
                {},
                function (err4, affected) {
                  if (err4) return reject(err4);
                  if (!affected) return reject(new Error('Match changed during official reassignment'));
                  finish();
                }
              );
              return;
            }

            const update_source = (cb) => {
              if (!source_match) return cb();
              const source_guard = { _id: source_match_id, tournament_key, [`setup.${source_role}._id`]: official_id };
              app.db.matches.update(
                source_guard,
                { $set: { setup: source_setup, btp_needsync: true } },
                {},
                function (err4, affected) {
                  if (err4) return cb(err4);
                  if (!affected) return cb(new Error('Source match changed during official move'));
                  cb();
                }
              );
            };

            update_source(function (err4) {
              if (err4) return reject(err4);
              const guard = { _id: match_id, tournament_key };
              guard[`setup.${role}`] = { $exists: false };
              app.db.matches.update(
                guard,
                { $set: { setup: target_setup, btp_needsync: true } },
                {},
                function (err5, affected) {
                  if (err5) return reject(err5);
                  if (!affected) return reject(new Error('Match changed during official assignment'));
                  finish();
                }
              );
            });
          }
        );
      });
    });
    });
  })));
  update_queue.instance().execute(task).then(() => ws.respond(msg)).catch((err) => cerror.ws(ws, err));
}

function handle_remove_official_from_preparation_match(app, ws, msg) {
  if (!_require_msg(ws, msg, ['tournament_key', 'official_id', 'match_id', 'role', 'to_list'])) {
    return;
  }

  const { tournament_key, official_id, match_id, role, to_list, ordered_official_ids } = msg;
  if (role !== 'umpire' && role !== 'service_judge') {
    return cerror.ws(ws, new Error('Invalid role for remove_official_from_preparation_match: ' + role));
  }

  const task = update_queue.locks(
    official_assignment_locks(tournament_key, match_id, null, { include_preparation: true }),
    update_queue.named('handle_remove_official_from_preparation_match', () => new Promise((resolve, reject) => {
    app.db.matches.findOne({ _id: match_id, tournament_key }, function (err, match) {
      if (err) return reject(err);
      if (!match) return reject(new Error('Cannot find match ' + match_id));
      const currentOfficial = match.setup && match.setup[role];
      if (!currentOfficial || currentOfficial._id !== official_id) {
        return reject(new Error('Official is not assigned to this preparation role'));
      }

      app.db.umpires.findOne({ _id: official_id, tournament_key }, function (err2, official) {
        if (err2) return reject(err2);
        if (!official) return reject(new Error('Cannot find official ' + official_id));

        const setup = structuredClone(match.setup || {});
        const dependent_releases = _remove_official_from_setup(setup, role);

	        const baseSetObj = {
	          inactive_list: null,
	          service_judge_pause: null,
	          umpire_pause: null,
	          service_judge_manual_pause: null,
	          umpire_manual_pause: null,
	          service_judge_wait: null,
          umpire_wait: null,
          service_judge_on_court: null,
          umpire_on_court: null,
          is_planed_as_service_judge: false,
          is_planed_as_umpire: false
        };

        app.db.matches.update(
          { _id: match_id, tournament_key, [`setup.${role}._id`]: official_id },
          { $set: { setup, btp_needsync: true } },
          {},
          function (err3, affected) {
            if (err3) return reject(err3);
            if (!affected) return reject(new Error('Match changed during official removal'));

            const applyOfficialUpdates = (cb) => {
              if (Array.isArray(ordered_official_ids) && ordered_official_ids.length > 0) {
                const unique_ordered_ids = [...new Set(ordered_official_ids.filter(Boolean))];
                if (!unique_ordered_ids.includes(official_id)) {
                  unique_ordered_ids.push(official_id);
                }
                const now = now_ms(app);
                return async.eachSeries(unique_ordered_ids, (id, next) => {
                  const setObj = (id === official_id) ? { ...baseSetObj } : {};
                  setObj[_official_list_target_field(to_list)] = _official_list_target_ts(to_list, now + unique_ordered_ids.indexOf(id), null);
                  app.db.umpires.update(
                    { _id: id, tournament_key },
                    { $set: setObj },
                    {},
                    next
                  );
                }, function(series_err) {
                  if (series_err) return cb(series_err);
                  _apply_wait_releases(app, tournament_key, dependent_releases, now + unique_ordered_ids.length, cb);
                });
              }
              const setObj = { ...baseSetObj };
              const now = now_ms(app);
              setObj[_official_list_target_field(to_list)] = _official_list_target_ts(to_list, now, null);
              app.db.umpires.update(
                { _id: official_id, tournament_key },
                { $set: setObj },
                {},
                function(update_err) {
                  if (update_err) return cb(update_err);
                  _apply_wait_releases(app, tournament_key, dependent_releases, now + 1, cb);
                }
              );
            };

            applyOfficialUpdates(function (err4) {
              if (err4) return reject(err4);

              app.db.matches.findOne({ _id: match_id, tournament_key }, function (err5, updatedMatch) {
                if (err5) return reject(err5);
                const affected_official_ids = [...new Set(
                  (Array.isArray(ordered_official_ids) ? ordered_official_ids.filter(Boolean) : [])
                    .concat([official_id], dependent_releases.map((release) => release.official_id))
                )];
                const officialQuery = { tournament_key, _id: { $in: affected_official_ids } };
                app.db.umpires.find(officialQuery, function (err6, updatedOfficials) {
                  if (err6) return reject(err6);
                  app.db.umpires.find({ tournament_key }, function (err7, all_umpires) {
                    if (err7) return reject(err7);
                    notify_change(app, tournament_key, 'match_edit', { match__id: match_id, match: updatedMatch });
                    btp_manager.update_score(app, updatedMatch);
                    (updatedOfficials || []).forEach((updatedOfficial) => {
                      notify_change(app, tournament_key, 'umpire_updated', updatedOfficial);
                    });
                    notify_change(app, tournament_key, 'umpires_changed', { all_umpires });
                    resolve();
                  });
                });
              });
            });
          }
        );
      });
    });
  })));
  update_queue.instance().execute(task).then(() => ws.respond(msg)).catch((err) => cerror.ws(ws, err));
}

function handle_remove_official_from_match(app, ws, msg) {
  if (!_require_msg(ws, msg, ['tournament_key', 'official_id', 'match_id', 'role', 'to_list'])) {
    return;
  }

  const { tournament_key, official_id, match_id, role, to_list, ordered_official_ids } = msg;
  if (role !== 'umpire' && role !== 'service_judge') {
    return cerror.ws(ws, new Error('Invalid role for remove_official_from_match: ' + role));
  }

  const task = update_queue.locks(
    official_assignment_locks(tournament_key, match_id, null),
    update_queue.named('handle_remove_official_from_match', () => new Promise((resolve, reject) => {
    app.db.matches.findOne({ _id: match_id, tournament_key }, function (err, match) {
      if (err) return reject(err);
      if (!match) return reject(new Error('Cannot find match ' + match_id));
      const currentOfficial = match.setup && match.setup[role];
      if (!currentOfficial || currentOfficial._id !== official_id) {
        return reject(new Error('Official is not assigned to this role'));
      }

      app.db.umpires.findOne({ _id: official_id, tournament_key }, function (err2, official) {
        if (err2) return reject(err2);
        if (!official) return reject(new Error('Cannot find official ' + official_id));

        const setup = structuredClone(match.setup || {});
        const dependent_releases = _remove_official_from_setup(setup, role);

	        const baseSetObj = {
	          inactive_list: null,
	          service_judge_pause: null,
	          umpire_pause: null,
	          service_judge_manual_pause: null,
	          umpire_manual_pause: null,
	          service_judge_wait: null,
          umpire_wait: null,
          service_judge_on_court: null,
          umpire_on_court: null,
          is_planed_as_service_judge: false,
          is_planed_as_umpire: false
        };

        app.db.matches.update(
          { _id: match_id, tournament_key, [`setup.${role}._id`]: official_id },
          { $set: { setup, btp_needsync: true } },
          {},
          function (err3, affected) {
            if (err3) return reject(err3);
            if (!affected) return reject(new Error('Match changed during official removal'));

            const applyOfficialUpdates = (cb) => {
              if (Array.isArray(ordered_official_ids) && ordered_official_ids.length > 0) {
                const unique_ordered_ids = [...new Set(ordered_official_ids.filter(Boolean))];
                if (!unique_ordered_ids.includes(official_id)) {
                  unique_ordered_ids.push(official_id);
                }
                const now = now_ms(app);
                return async.eachSeries(unique_ordered_ids, (id, next) => {
                  const setObj = (id === official_id) ? { ...baseSetObj } : {};
                  setObj[_official_list_target_field(to_list)] = _official_list_target_ts(to_list, now + unique_ordered_ids.indexOf(id), null);
                  app.db.umpires.update(
                    { _id: id, tournament_key },
                    { $set: setObj },
                    {},
                    next
                  );
                }, function(series_err) {
                  if (series_err) return cb(series_err);
                  _apply_wait_releases(app, tournament_key, dependent_releases, now + unique_ordered_ids.length, cb);
                });
              }
              const setObj = { ...baseSetObj };
              const now = now_ms(app);
              setObj[_official_list_target_field(to_list)] = _official_list_target_ts(to_list, now, null);
              app.db.umpires.update(
                { _id: official_id, tournament_key },
                { $set: setObj },
                {},
                function(update_err) {
                  if (update_err) return cb(update_err);
                  _apply_wait_releases(app, tournament_key, dependent_releases, now + 1, cb);
                }
              );
            };

            applyOfficialUpdates(function (err4) {
              if (err4) return reject(err4);

              app.db.matches.findOne({ _id: match_id, tournament_key }, function (err5, updatedMatch) {
                if (err5) return reject(err5);
                const affected_official_ids = [...new Set(
                  (Array.isArray(ordered_official_ids) ? ordered_official_ids.filter(Boolean) : [])
                    .concat([official_id], dependent_releases.map((release) => release.official_id))
                )];
                const officialQuery = { tournament_key, _id: { $in: affected_official_ids } };
                app.db.umpires.find(officialQuery, function (err6, updatedOfficials) {
                  if (err6) return reject(err6);
                  app.db.umpires.find({ tournament_key }, function (err7, all_umpires) {
                    if (err7) return reject(err7);
                    notify_change(app, tournament_key, 'match_edit', { match__id: match_id, match: updatedMatch });
                    btp_manager.update_score(app, updatedMatch);
                    (updatedOfficials || []).forEach((updatedOfficial) => {
                      notify_change(app, tournament_key, 'umpire_updated', updatedOfficial);
                    });
                    notify_change(app, tournament_key, 'umpires_changed', { all_umpires });
                    resolve();
                  });
                });
              });
            });
          }
        );
      });
    });
  })));
  update_queue.instance().execute(task).then(() => ws.respond(msg)).catch((err) => cerror.ws(ws, err));
}



function handle_display_delete(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'display_client_id'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const client_id = msg.display_client_id;

	const query_remove = {client_id: client_id};
	app.db.display_court_displaysettings.remove(query_remove, {}, (err) => {
		notify_change(app, tournament_key, 'delete_display', client_id);
	});

	ws.respond(msg);
}

function handle_display_reset(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'display_client_id'])) {
		return;
	}
	const tournament_key = msg.tournament_key;
	const client_id = msg.display_client_id;
	const bupws = require('./bupws');

	bupws.restart_panel(app, tournament_key, client_id);
	ws.respond(msg);
}

/**
 * Check the optional profile override, in whole seconds stored as milliseconds.
 * @param {Object} setting - Submitted display or tablet profile.
 * @returns {boolean} Whether the duration is absent or within the supported range.
 */
function valid_check_in_duration(setting) {
	const value = setting.self_check_in_called_overlay_duration_ms;
	return value === undefined || (Number.isInteger(value) && value >= 1000 && value <= 60000 && value % 1000 === 0);
}

function valid_hall_options(options) {
	if (options === undefined) return true;
	const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
	return options != null && typeof options.scroll_enabled === 'boolean' &&
		integer(options.scroll_speed, 1, 10) && integer(options.scroll_pause, 1, 20) &&
		(options.max_count === undefined || integer(options.max_count, 1, 50)) &&
		(options.show_qr === undefined || typeof options.show_qr === 'boolean');
}

function handle_edit_display_setting(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'displaysetting'])) {
		return;
	}
	const displaysetting = msg.displaysetting;
	if (!valid_hall_options(displaysetting.hall_options)) return ws.respond(msg, {message:'Ungültige Einstellungen für die Hallenanzeige.'});
	if (!valid_check_in_duration(displaysetting)) {
		return ws.respond(msg, {message:'Die Einblenddauer muss zwischen 1 und 60 ganzen Sekunden liegen.'});
	}
	const tournament_key = msg.tournament_key;
	app.db.tournaments.findOne({ key: tournament_key }, async (tournamentErr, tournament) => {
		if (tournamentErr || !tournament) {
			return ws.respond(msg, tournamentErr || { message: 'Tournament not found' });
		}
		const required_modes = _get_default_displaysetting_requirements(tournament, displaysetting.id);
		if (required_modes.length > 0 && !required_modes.includes(displaysetting.devicemode)) {
			return ws.respond(msg, {
				message: `Default display setting ${displaysetting.id} must stay in mode ${required_modes.join(' or ')}`,
			});
		}

		const bupws = require('./bupws');
		const querry = {id : msg.displaysetting.id};
		try {
			await app.db.displaysettings.update_async(querry, {$set: displaysetting});
		} catch (error) {
			return ws.respond(msg, error);
		}

		notify_change(app, msg.tournament_key, 'update_display_setting', {setting: displaysetting});

		app.db.display_court_displaysettings.find({}, function(err, all_displays) {
		if (err) {
			return ws.respond(msg, err);
		}

		const updated_displays = all_displays.filter(
			m => (m.displaysetting_id  == displaysetting.id)
		);

		updated_displays.forEach((display) => {
			bupws.change_display_mode(app, tournament_key, display.client_id, displaysetting.id);
		});

		ws.respond(msg);	
		});
	});
}

async function async_handle_delete_display_setting(app, ws, msg) {
	const tournament_key = msg.tournament_key;
	const setting_id = msg.setting_id;
	const tournament = await app.db.tournaments.findOne_async({ key: tournament_key });
	if (tournament && (setting_id === tournament.displaysettings_general || setting_id === tournament.displaysettings_general_tablet)) {
		ws.respond(msg, {message: `Could not delete default displaysetting ${msg.setting_id}`});
		return;
	}
	const display = await app.db.display_court_displaysettings.findOne_async({displaysetting_id:setting_id});
	
	if(display) {
		ws.respond(msg, {message: `Could not delete displaysetting ${msg.setting_id} while in use`});
		return;
	}
	const query_remove = {id: setting_id};
	app.db.displaysettings.remove(query_remove, {}, (err) => {
		notify_change(app, tournament_key, 'delete_display_setting', setting_id);
	});
	
	ws.respond(msg);
}

function handle_create_display_setting(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'displaysetting'])) {
		return;
	}
	const tournament_key = msg.tournament_key;
	const displaysetting = msg.displaysetting;
	if (!valid_hall_options(displaysetting.hall_options)) return ws.respond(msg, {message:'Ungültige Einstellungen für die Hallenanzeige.'});
	if (!valid_check_in_duration(displaysetting)) {
		return ws.respond(msg, {message:'Die Einblenddauer muss zwischen 1 und 60 ganzen Sekunden liegen.'});
	}
	app.db.tournaments.findOne({ key: tournament_key }, async (tournamentErr, tournament) => {
		if (tournamentErr || !tournament) {
			return ws.respond(msg, tournamentErr || { message: 'Tournament not found' });
		}
		const required_modes = _get_default_displaysetting_requirements(tournament, displaysetting.id);
		if (required_modes.length > 0 && !required_modes.includes(displaysetting.devicemode)) {
			return ws.respond(msg, {
				message: `Default display setting ${displaysetting.id} must stay in mode ${required_modes.join(' or ')}`,
			});
		}
		app.db.displaysettings.findOne({ id: displaysetting.id }, (findErr, existingSetting) => {
			if (findErr) {
				return ws.respond(msg, findErr);
			}
			if (existingSetting) {
				return ws.respond(msg, { message: `Display setting ${displaysetting.id} already exists` });
			}
			app.db.displaysettings.insert(displaysetting, (insertErr, insertedSetting) => {
				if (insertErr) {
					return ws.respond(msg, insertErr);
				}
				notify_change(app, tournament_key, 'update_display_setting', { setting: insertedSetting });
				ws.respond(msg, null, { setting: insertedSetting });
			});
		});
	});
}


async function async_handle_set_display_location(app, ws, msg) {
	const {tournament_key, display_setting_id:client_id, location_id} = msg;
	if (typeof tournament_key !== 'string' || typeof client_id !== 'string' || typeof location_id !== 'string') {
		return ws.respond(msg, {message:'Ungültige Gerätezuordnung.'});
	}
	try {
		if (location_id && !await app.db.locations.findOne_async({_id:location_id, tournament_key})) {
			return ws.respond(msg, {message:'Der Spielort gehört nicht zu diesem Turnier.'});
		}
		const collection = app.db.display_court_displaysettings;
		const [count] = await collection.update_async({client_id}, {$set:{hall_location_id:location_id}});
		if (!count) return ws.respond(msg, {message:'Unbekanntes Gerät.'});
		await require('./bupws_v2').refresh_client(app, tournament_key, client_id);
		const device = await collection.findOne_async({client_id});
		if (device) await require('./bupws').add_display_status(app, {key:tournament_key}, [device], () => {
			notify_change(app, tournament_key, 'display_status_changed', {display_court_displaysetting:device});
		});
	} catch (error) {
		return ws.respond(msg, error);
	}
	ws.respond(msg);
}

function handle_relocate_display(app, ws, msg) {
	const tournament_key = msg.tournament_key;
	const client_id = msg.display_setting_id;
	const new_court_id = msg.new_court_id;
	const bupws = require('./bupws');
	bupws.restart_panel(app, tournament_key, client_id, new_court_id)
		.then(() => ws.respond(msg))
		.catch((err) => ws.respond(msg, err));
}

function handle_change_display_mode(app, ws, msg) {
	const tournament_key = msg.tournament_key;
	const client_id = msg.display_setting_id;
	const new_displaysettings_id = msg.new_displaysettings_id;
	const bupws = require('./bupws');
	bupws.change_display_mode(app, tournament_key, client_id, new_displaysettings_id)
		.then(() => ws.respond(msg))
		.catch((err) => ws.respond(msg, err));
}


function handle_second_call_team_two(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'setup'])) {
		return;
	}


	return require('./match_entry_guard').announce(app, ws, msg, 'second_call_team_two', true, _extract_setup);
}


function handle_second_preparation_call_team_two(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'setup'])) {
		return;
	}


	return require('./match_entry_guard').announce(app, ws, msg, 'second_preparation_call_team_two', true, _extract_setup);
}


async function async_handle_match_delete(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'id'])) {
		return;
	}
	const tournament_key = msg.tournament_key;
	let num_removed;
	try {
		num_removed = await app.db.matches.remove_async({_id: msg.id, tournament_key}, {});
	} catch (err) {
		ws.respond(msg, err);
		return;
	}
	if (num_removed !== 1) {
		ws.respond(msg, new Error('Cannot find match ' + msg.id + ' of tournament ' + tournament_key + ' to remove in database'));
		return;
	}

	await app.db.courts.update_async({match_id: msg.id}, {$unset: {match_id: true}}, {});

	notify_change(app, tournament_key, 'match_delete', {match__id: msg.id});
	ws.respond(msg);
}

function handle_btp_fetch(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key'])) {
		return;
	}

	btp_manager.fetch(msg.tournament_key);
	ws.respond(msg);
}

function handle_ticker_pushall(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key'])) {
		return;
	}

	ticker_manager.pushall(app, msg.tournament_key);
	ws.respond(msg);
}

function handle_ticker_reset(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key'])) {
		return;
	}

	ticker_manager.reset(app, msg.tournament_key);
	ws.respond(msg);
}

function _registration_player_status_payload(app, key, status, raw_payload) {
	const payload = raw_payload && typeof raw_payload === 'object' ? raw_payload : {};
	const player_index = Number(payload.player_index);
	const stage_type = Number(payload.stage_type);
	return {
		key,
		status,
		stage_entry_id: payload.stage_entry_id == null ? null : String(payload.stage_entry_id),
		entry_id: payload.entry_id == null ? null : String(payload.entry_id),
		entry_name: payload.entry_name == null ? '' : String(payload.entry_name),
		player_id: payload.player_id == null ? null : String(payload.player_id),
		player_index: Number.isFinite(player_index) ? player_index : null,
		player_name: payload.player_name == null ? '' : String(payload.player_name),
		event_name: payload.event_name == null ? '' : String(payload.event_name),
		stage_id: payload.stage_id == null ? null : String(payload.stage_id),
		stage_name: payload.stage_name == null ? '' : String(payload.stage_name),
		stage_type: Number.isFinite(stage_type) ? stage_type : null,
		club: payload.club == null ? '' : String(payload.club),
		state: payload.state == null ? '' : String(payload.state),
		partner: payload.partner == null ? '' : String(payload.partner),
		updated_at: now_iso(app),
	};
}

/**
 * Restrict tablet writes to a discipline that is still open when the write commits.
 * @param {Object} ws - Connection or server-created registration action context.
 * @param {string} key - Tournament key.
 * @returns {Object} Database selector for the update.
 */
function registration_write_query(ws, key) {
	const query = {key};
	if (ws.registrationEvent) query['registration_open_events.' + ws.registrationEvent] = true;
	return query;
}

function handle_registration_player_status(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'key', 'status'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const key = String(msg.key || '').trim();
	const status = msg.status === null ? '' : String(msg.status || '');
	if (!key) {
		return ws.respond(msg, { message: 'Missing registration player status key' });
	}
	if (!/^[A-Za-z0-9:_-]+$/.test(key)) {
		return ws.respond(msg, { message: 'Invalid registration player status key ' + key });
	}
	if (!['', 'present', 'absent'].includes(status)) {
		return ws.respond(msg, { message: 'Unsupported registration player status ' + status });
	}

	app.db.tournaments.findOne({key:tournament_key}, function(find_err,tournament) {
		if(find_err || !tournament) return ws.respond(msg,find_err || {message:'No tournament '+tournament_key});
	const saved_status = status
		? _registration_player_status_payload(app, key, status, msg.registration_status)
		: null;
	if(saved_status) saved_status.tournament_guid=tournament.tguid || null;
	const field = 'registration_player_statuses.' + key;
	const update = saved_status
		? { $set: { [field]: saved_status } }
		: { $unset: { [field]: true } };
	app.db.tournaments.update(
		registration_write_query(ws,tournament_key),
		update,
		{ returnUpdatedDocs: true },
		function(update_err, num) {
			if (update_err) {
				return ws.respond(msg, update_err);
			}
			if (num !== 1) {
				return ws.respond(msg, { message: ws.registrationEvent ? 'Meldung nicht mehr freigegeben.' : 'No tournament ' + tournament_key });
			}
			notify_change(app, tournament_key, 'registration_player_status', { key, status: saved_status });
			return ws.respond(msg, null, { key, status: saved_status });
		}
	);
	});
}

function handle_registration_player_status_reset(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	app.db.tournaments.update(
		{ key: tournament_key },
		{ $set: { registration_player_statuses: {} } },
		{ returnUpdatedDocs: true },
		function(update_err, num) {
			if (update_err) {
				return ws.respond(msg, update_err);
			}
			if (num !== 1) {
				return ws.respond(msg, { message: 'No tournament ' + tournament_key });
			}
			notify_change(app, tournament_key, 'registration_player_status_reset', {});
			return ws.respond(msg, null, {});
		}
	);
}

function _registration_validate_player_key(ws, msg, key) {
	if (!key) {
		ws.respond(msg, { message: 'Missing registration player key' });
		return false;
	}
	if (!/^[A-Za-z0-9:_-]+$/.test(key)) {
		ws.respond(msg, { message: 'Invalid registration player key ' + key });
		return false;
	}
	return true;
}

function _registration_player_comment_payload(app, key, comment, raw_payload) {
	const payload = raw_payload && typeof raw_payload === 'object' ? raw_payload : {};
	const player_index = Number(payload.player_index);
	const stage_type = Number(payload.stage_type);
	return {
		key,
		comment,
		read: false,
		read_at: null,
		stage_entry_id: payload.stage_entry_id == null ? null : String(payload.stage_entry_id),
		entry_id: payload.entry_id == null ? null : String(payload.entry_id),
		entry_name: payload.entry_name == null ? '' : String(payload.entry_name),
		player_id: payload.player_id == null ? null : String(payload.player_id),
		player_index: Number.isFinite(player_index) ? player_index : null,
		player_name: payload.player_name == null ? '' : String(payload.player_name),
		event_name: payload.event_name == null ? '' : String(payload.event_name),
		stage_id: payload.stage_id == null ? null : String(payload.stage_id),
		stage_name: payload.stage_name == null ? '' : String(payload.stage_name),
		stage_type: Number.isFinite(stage_type) ? stage_type : null,
		club: payload.club == null ? '' : String(payload.club),
		state: payload.state == null ? '' : String(payload.state),
		partner: payload.partner == null ? '' : String(payload.partner),
		updated_at: now_iso(app),
	};
}

function _registration_stage_comment_payload(app, key, comment, raw_payload) {
	const payload = raw_payload && typeof raw_payload === 'object' ? raw_payload : {};
	const stage_type = Number(payload.stage_type);
	return {
		key,
		comment,
		read: false,
		read_at: null,
		event_id: payload.event_id == null ? null : String(payload.event_id),
		event_name: payload.event_name == null ? '' : String(payload.event_name),
		stage_id: payload.stage_id == null ? null : String(payload.stage_id),
		stage_name: payload.stage_name == null ? '' : String(payload.stage_name),
		stage_type: Number.isFinite(stage_type) ? stage_type : null,
		stage_label: payload.stage_label == null ? '' : String(payload.stage_label),
		updated_at: now_iso(app),
	};
}

function _registration_comment_direction(direction) {
	if (direction === 'control_to_check' || direction === 'check_to_control') {
		return direction;
	}
	return null;
}

function _registration_comment_request(app, ws, msg, options) {
	if (!_require_msg(ws, msg, ['tournament_key', 'key', 'direction', 'comment'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const key = String(msg.key || '').trim();
	if (!options.validate_key(ws, msg, key)) {
		return;
	}
	const direction = _registration_comment_direction(msg.direction);
	if (!direction) {
		return ws.respond(msg, { message: 'Invalid registration ' + options.label + ' comment direction ' + msg.direction });
	}

	const comment = String(msg.comment || '').trim();
	if (comment.length > 2000) {
		return ws.respond(msg, { message: 'Registration ' + options.label + ' comment is too long' });
	}

	const saved_comment = comment
		? options.payload(app, key, comment, msg.registration_comment)
		: null;
	const append = msg.append === true;
	if (append && !saved_comment) return ws.respond(msg, {message:'Empty registration comment'});
	const messageId = append && msg.message_id;
	if (messageId && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(messageId)) {
		return ws.respond(msg, {message:'Invalid registration message ID'});
	}
	const slot = append ? direction + ':' + (messageId || uuidv4()) : direction;
	const field = options.field + '.' + key + '.' + slot;
	const update = saved_comment
		? { $set: { [field]: saved_comment } }
		: { $unset: { [field]: true } };
	const query = registration_write_query(ws,tournament_key);
	if (messageId) query[field] = {$exists:false};
	app.db.tournaments.update(
		query,
		update,
		{ returnUpdatedDocs: true },
		function(update_err, num) {
			if (update_err) {
				return ws.respond(msg, update_err);
			}
			if (num === 0 && messageId) {
				return app.db.tournaments.findOne({key:tournament_key}, (err,tournament) => {
					const existing = tournament?.[options.field]?.[key]?.[slot];
					if (err || existing?.comment !== comment) return ws.respond(msg, err || {message:'Registration message conflict'});
					ws.respond(msg,null,{key,direction,slot,comment:existing});
				});
			}
			if (num !== 1) {
				return ws.respond(msg, { message: 'No tournament ' + tournament_key });
			}
			notify_change(app, tournament_key, options.change_type, { key, direction, slot, comment: saved_comment });
			return ws.respond(msg, null, { key, direction, slot, comment: saved_comment });
		}
	);
}

function handle_registration_player_comment(app, ws, msg) {
	return _registration_comment_request(app, ws, msg, {
		label: 'player',
		field: 'registration_player_comments',
		change_type: 'registration_player_comment',
		validate_key: _registration_validate_player_key,
		payload: _registration_player_comment_payload,
	});
}

function _registration_comment_read_request(app, ws, msg, options) {
	if (!_require_msg(ws, msg, ['tournament_key', 'key', 'direction'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const key = String(msg.key || '').trim();
	if (!options.validate_key(ws, msg, key)) {
		return;
	}
	const direction = _registration_comment_direction(msg.direction);
	if (!direction) {
		return ws.respond(msg, { message: 'Invalid registration ' + options.label + ' comment direction ' + msg.direction });
	}

	const read_at = now_iso(app);
	const slot = msg.slot ?? direction;
	if (slot !== direction && !(typeof slot === 'string' &&
		slot.startsWith(direction + ':') && /^[0-9a-f-]{36}$/.test(slot.slice(direction.length + 1)))) {
		return ws.respond(msg, {message:'Invalid registration comment reference'});
	}
	const field = options.field + '.' + key + '.' + slot;
	app.db.tournaments.update(
		{ ...registration_write_query(ws,tournament_key), [field]: { $exists: true } },
		{ $set: { [field + '.read']: true, [field + '.read_at']: read_at } },
		{ returnUpdatedDocs: true },
		function(update_err,num) {
			if (update_err) {
				return ws.respond(msg, update_err);
			}
			if (ws.registrationEvent && !num) return ws.respond(msg,{message:'Nachricht nicht mehr freigegeben.'});
			notify_change(app, tournament_key, options.change_type, { key, direction, slot, read: true, read_at });
			return ws.respond(msg, null, { key, direction, slot, read: true, read_at });
		}
	);
}

function handle_registration_player_comment_read(app, ws, msg) {
	return _registration_comment_read_request(app, ws, msg, {
		label: 'player',
		field: 'registration_player_comments',
		change_type: 'registration_player_comment_read',
		validate_key: _registration_validate_player_key,
	});
}

function _registration_validate_stage_key(ws, msg, key) {
	if (!key) {
		ws.respond(msg, { message: 'Missing registration stage key' });
		return false;
	}
	if (!/^[A-Za-z0-9:_-]+$/.test(key)) {
		ws.respond(msg, { message: 'Invalid registration stage key ' + key });
		return false;
	}
	return true;
}

function handle_registration_stage_comment(app, ws, msg) {
	return _registration_comment_request(app, ws, msg, {
		label: 'stage',
		field: 'registration_stage_comments',
		change_type: 'registration_stage_comment',
		validate_key: _registration_validate_stage_key,
		payload: _registration_stage_comment_payload,
	});
}

function handle_registration_stage_comment_read(app, ws, msg) {
	return _registration_comment_read_request(app, ws, msg, {
		label: 'stage',
		field: 'registration_stage_comments',
		change_type: 'registration_stage_comment_read',
		validate_key: _registration_validate_stage_key,
	});
}

function _registration_event_key_part(value) {
	return String(value == null ? '' : value)
		.trim()
		.replace(/[^A-Za-z0-9:_-]/g, '_')
		.slice(0, 120);
}

function _registration_current_event_open_map(tournament) {
	if (tournament.registration_open_events && typeof tournament.registration_open_events === 'object') {
		const open_events = {};
		for (const [key, value] of Object.entries(tournament.registration_open_events)) {
			if (value === true) {
				open_events[key] = true;
			}
		}
		return open_events;
	}

	return {};
}

function handle_registration_open_event(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'event_key', 'is_open'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	const event_key = String(msg.event_key || '').trim();
	if (!event_key) {
		return ws.respond(msg, { message: 'Missing registration event key' });
	}
	if (!/^[A-Za-z0-9:_-]+$/.test(event_key)) {
		return ws.respond(msg, { message: 'Invalid registration event key ' + event_key });
	}
	if (typeof msg.is_open !== 'boolean') {
		return ws.respond(msg, { message: 'registration_open_event requires boolean is_open' });
	}

	app.db.tournaments.findOne({ key: tournament_key }, function(find_err, tournament) {
		if (find_err || !tournament) {
			return ws.respond(msg, find_err || { message: 'No tournament ' + tournament_key });
		}
		const registration_open_events = _registration_current_event_open_map(tournament);
		if (msg.is_open) {
			registration_open_events[event_key] = true;
		} else {
			delete registration_open_events[event_key];
		}
		app.db.tournaments.update(
			{ key: tournament_key },
			{ $set: { registration_open_events } },
			{ returnUpdatedDocs: true },
			function(update_err, num) {
				if (update_err) {
					return ws.respond(msg, update_err);
				}
				if (num !== 1) {
					return ws.respond(msg, { message: 'No tournament ' + tournament_key });
				}
				const payload = { event_key, is_open: msg.is_open, open_events: registration_open_events };
				notify_change(app, tournament_key, 'registration_open_events', payload);
				return ws.respond(msg, null, payload);
			}
		);
	});
}

function _registration_accounting_text(value, max_len) {
	return String(value == null ? '' : value).trim().slice(0, max_len || 200);
}

function _normalize_registration_accounting_payment_props(props) {
	for (const [field, max_len] of [
		['accounting_payment_recipient', 200],
		['accounting_payment_bank', 200],
		['accounting_payment_iban', 80],
		['accounting_payment_bic', 40],
		['accounting_event_period_text', 120],
	]) {
		if (Object.prototype.hasOwnProperty.call(props, field)) {
			props[field] = _registration_accounting_text(props[field], max_len);
		}
	}
	if (Object.prototype.hasOwnProperty.call(props, 'accounting_invoice_due_days')) {
		const value = Number(String(props.accounting_invoice_due_days ?? '').replace(',', '.'));
		if (!Number.isFinite(value) || value < 0 || value > 365) {
			return { message: 'Invalid accounting_invoice_due_days' };
		}
		props.accounting_invoice_due_days = Math.round(value);
	}
	return null;
}

function _registration_accounting_letterhead_pdf(value) {
	const raw = String(value == null ? '' : value).trim();
	if (!raw) {
		return '';
	}
	if (!/^data:application\/pdf;base64,[A-Za-z0-9+/=\s]+$/.test(raw)) {
		return null;
	}
	return raw.replace(/\s/g, '');
}

const REGISTRATION_ACCOUNTING_LETTERHEAD_DEFAULT_LAYOUT = {
	first: {
		address: { x: 20, y: 64, width: 95, height: 25 },
		header: { x: 130, y: 44, width: 60, height: 28 },
		document_title: { x: 20, y: 94, width: 95, height: 9 },
		document_number: { x: 20, y: 105, width: 70, height: 5 },
		document_date: { x: 20, y: 111, width: 70, height: 5 },
		event_title: { x: 20, y: 116, width: 168, height: 7 },
		content: { x: 20, y: 126, width: 168, height: 129 },
		footer: { x: 155, y: 278, width: 35, height: 8 },
	},
	follow: {
		content: { x: 20, y: 55, width: 168, height: 205 },
		footer: { x: 155, y: 278, width: 35, height: 8 },
	},
};

function _registration_accounting_letterhead_layout(value) {
	if (value == null || value === '') {
		return {};
	}
	if (typeof value !== 'object' || Array.isArray(value)) {
		return null;
	}
	const page_names = ['first', 'follow'];
	const area_names = ['address', 'header', 'document_title', 'document_number', 'document_date', 'event_title', 'content', 'footer'];
	const out = {};
	for (const page_name of page_names) {
		const page = value[page_name];
		if (page == null) {
			continue;
		}
		if (typeof page !== 'object' || Array.isArray(page)) {
			return null;
		}
		out[page_name] = {};
		for (const area_name of area_names) {
			const area = page[area_name];
			if (area == null) {
				continue;
			}
			if (typeof area !== 'object' || Array.isArray(area)) {
				return null;
			}
			const clean_area = {};
			const default_area = REGISTRATION_ACCOUNTING_LETTERHEAD_DEFAULT_LAYOUT[page_name]?.[area_name] || { x: 0, y: 0, width: 1, height: 1 };
			for (const prop of ['x', 'y', 'width', 'height']) {
				const raw_value = area[prop] == null || area[prop] === '' ? default_area[prop] : area[prop];
				const number = _registration_accounting_number(raw_value);
				if (number === null || number < 0 || number > 300) {
					return null;
				}
				clean_area[prop] = number;
			}
			if (clean_area.width <= 0 || clean_area.height <= 0) {
				return null;
			}
			out[page_name][area_name] = clean_area;
		}
	}
	return out;
}

function _registration_accounting_number(value) {
	const normalized = Number(String(value == null ? '' : value).replace(',', '.'));
	return Number.isFinite(normalized) ? Math.round(normalized * 100) / 100 : null;
}

function _registration_accounting_ids(value) {
	return (Array.isArray(value) ? value : [value])
		.map((id) => _registration_accounting_text(id, 180))
		.filter(Boolean)
		.filter((id, index, ids) => ids.indexOf(id) === index);
}

function _registration_accounting_payment_allocations(value) {
	return (Array.isArray(value) ? value : [])
		.map((raw) => {
			if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
				return null;
			}
			const target_type = _registration_accounting_text(raw.target_type || raw.payment_target_type, 40);
			if (!['invoice', 'open'].includes(target_type)) {
				return null;
			}
			const amount = _registration_accounting_number(raw.amount);
			if (amount === null || amount <= 0) {
				return null;
			}
			return {
				target_type,
				amount,
				invoice_id: _registration_accounting_text(raw.invoice_id, 160),
				invoice_number: _registration_accounting_text(raw.invoice_number, 80),
				position_ids: _registration_accounting_ids(raw.position_ids || raw.paid_position_ids),
			};
		})
		.filter(Boolean);
}

function _registration_accounting_btp_payment_type(value) {
	const method = _registration_accounting_text(value, 40);
	const types = {
		cash: 1,
		transfer: 2,
		card: 3,
		other: 0,
	};
	return Object.prototype.hasOwnProperty.call(types, method) ? types[method] : 0;
}

function _registration_accounting_btp_guid(value, fallback_parts) {
	const raw = _registration_accounting_text(value, 160);
	if (/^\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}$/i.test(raw)) {
		return raw.toUpperCase();
	}
	const hash = crypto.createHash('sha1')
		.update((fallback_parts || []).map((part) => String(part || '')).join('|'))
		.digest('hex')
		.slice(0, 32);
	return ('{' + [
		hash.slice(0, 8),
		hash.slice(8, 12),
		hash.slice(12, 16),
		hash.slice(16, 20),
		hash.slice(20, 32),
	].join('-') + '}').toUpperCase();
}

function _registration_accounting_btp_payment_transfers(tournament, value, entry_id, payment_method, purchase_at) {
	return (Array.isArray(value) ? value : [])
		.map((raw, index) => {
			if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
				return null;
			}
			const player_id = _registration_accounting_text(raw.player_id || raw.PlayerID, 80);
			if (!/^\d+$/.test(player_id)) {
				return null;
			}
			const amount = _registration_accounting_number(raw.amount || raw.Amount);
			if (amount === null || amount <= 0) {
				return null;
			}
			const guid = _registration_accounting_btp_guid(raw.guid || raw.GUID, ['bts-payment', tournament?.tguid || '', entry_id, player_id, index]);
			return {
				guid,
				player_id,
				player_name: _registration_accounting_text(raw.player_name, 200),
				amount,
				position_ids: _registration_accounting_ids(raw.position_ids || raw.paid_position_ids),
				payment_type: _registration_accounting_btp_payment_type(raw.payment_method || payment_method),
				payment_date: _registration_accounting_text(raw.payment_date || raw.PaymentDate || purchase_at, 80),
			};
		})
		.filter(Boolean);
}

function _registration_accounting_filter_text(value) {
	return String(value || '').toLocaleLowerCase('de-DE');
}

function _registration_accounting_stage_name_text(stage) {
	return _registration_accounting_filter_text([stage?.name, stage?.stage_name].filter(Boolean).join(' '));
}

function _registration_accounting_is_stage_main(stage) {
	const type = Number(stage?.stage_type);
	const name = _registration_accounting_stage_name_text(stage);
	return type === 1 || name.includes('hauptfeld') || name.includes('main');
}

function _registration_accounting_is_stage_excluded(stage) {
	const type = Number(stage?.stage_type);
	const name = _registration_accounting_stage_name_text(stage);
	return type === 9999 || name.includes('aussch') || name.includes('exclud');
}

function _registration_accounting_is_event_drawn(event) {
	return event?.is_drawn === true || Number(event?.match_count || 0) > 0;
}

function _registration_accounting_entry_counts_for_fee(event, stage, mode) {
	if (mode === 'registered') {
		return true;
	}
	if (mode === 'main_draw_with_excluded') {
		return _registration_accounting_is_stage_main(stage) || _registration_accounting_is_stage_excluded(stage);
	}
	if (mode === 'drawn') {
		return _registration_accounting_is_stage_main(stage) && _registration_accounting_is_event_drawn(event);
	}
	return _registration_accounting_is_stage_main(stage);
}

function _registration_accounting_player_display_name(player) {
	return _registration_accounting_text(player?.name || [player?.firstname, player?.lastname].filter(Boolean).join(' '), 200);
}

function _registration_accounting_position_targets(tournament) {
	const mode = ['registered', 'main_draw', 'main_draw_with_excluded', 'drawn']
		.includes(String(tournament?.accounting_entry_fee_mode || ''))
		? String(tournament.accounting_entry_fee_mode)
		: 'main_draw';
	const targets = new Map();
	const remember = (position_id, player_id, player_name, amount) => {
		const id = _registration_accounting_text(position_id, 180);
		const btp_player_id = _registration_accounting_text(player_id, 80);
		const value = _registration_accounting_number(amount || 0);
		if (!id || !/^\d+$/.test(btp_player_id) || value === null || value <= 0) {
			return;
		}
		if (!targets.has(id)) {
			targets.set(id, []);
		}
		targets.get(id).push({
			player_id: btp_player_id,
			player_name: _registration_accounting_text(player_name, 200),
			amount: value,
		});
	};

	const fee_keys = new Set();
	(tournament?.events?.events || []).forEach((event) => {
		const fee = _registration_accounting_number(event?.fee);
		if (fee === null || fee <= 0) {
			return;
		}
		(event?.stages || []).forEach((stage) => {
			if (!_registration_accounting_entry_counts_for_fee(event, stage, mode)) {
				return;
			}
			(stage?.entries || []).forEach((entry) => {
				(entry?.team?.players || []).forEach((player) => {
					const player_id = _registration_accounting_text(player?.btp_id, 80);
					if (!/^\d+$/.test(player_id)) {
						return;
					}
					const event_id = String(event?.id || event?.name || '');
					const key = player_id + ':' + event_id;
					if (fee_keys.has(key)) {
						return;
					}
					fee_keys.add(key);
					remember(['fee', player_id, event_id, mode].join(':'), player_id, _registration_accounting_player_display_name(player), fee);
				});
			});
		});
	});

	(tournament?.accounting_entries || [])
		.filter((entry) => entry && entry.kind === 'charge')
		.forEach((entry) => {
			remember('local:' + String(entry.id || ''), entry.player_id, entry.player_name, entry.amount);
		});

	return targets;
}

function _registration_accounting_reconstruct_btp_payment_transfers(tournament, entry) {
	const position_targets = _registration_accounting_position_targets(tournament);
	const shares_by_player = new Map();
	(entry.payment_allocations || []).forEach((allocation) => {
		const allocation_amount = _registration_accounting_number(allocation.amount);
		if (allocation_amount === null || allocation_amount <= 0) {
			return;
		}
		const targets = [];
		const seen = new Set();
		(allocation.position_ids || []).forEach((position_id) => {
			(position_targets.get(position_id) || []).forEach((target) => {
				const key = [position_id, target.player_id].join('|');
				if (seen.has(key)) {
					return;
				}
				seen.add(key);
				targets.push({...target, position_id});
			});
		});
		const target_total = _registration_accounting_number(targets.reduce((sum, target) => sum + (_registration_accounting_number(target.amount) || 0), 0));
		if (target_total === null || target_total <= 0 || targets.length === 0) {
			return;
		}
		let assigned = 0;
		targets.forEach((target, index) => {
			const share = index === targets.length - 1
				? _registration_accounting_number(allocation_amount - assigned)
				: _registration_accounting_number(allocation_amount * (_registration_accounting_number(target.amount) || 0) / target_total);
			assigned = _registration_accounting_number(assigned + (share || 0)) || 0;
			if (share === null || share <= 0) {
				return;
			}
			if (!shares_by_player.has(target.player_id)) {
				shares_by_player.set(target.player_id, {
					player_id: target.player_id,
					player_name: target.player_name,
					amount: 0,
					position_ids: [],
				});
			}
			const player_share = shares_by_player.get(target.player_id);
			player_share.amount = _registration_accounting_number(player_share.amount + share) || 0;
			if (!player_share.position_ids.includes(target.position_id)) {
				player_share.position_ids.push(target.position_id);
			}
		});
	});

	return [...shares_by_player.values()]
		.filter((transfer) => transfer.amount > 0)
		.map((transfer, index) => ({
			guid: _registration_accounting_btp_guid('', ['bts-payment', tournament?.tguid || '', entry.id, transfer.player_id, index]),
			player_id: transfer.player_id,
			player_name: transfer.player_name,
			amount: transfer.amount,
			position_ids: transfer.position_ids,
			payment_type: _registration_accounting_btp_payment_type(entry.payment_method),
			payment_date: entry.purchase_at || entry.created_at,
		}));
}

function _registration_accounting_catalog_item(tournament, item_id) {
	const id = _registration_accounting_text(item_id, 160);
	if (!id) {
		return null;
	}
	return (Array.isArray(tournament?.accounting_items) ? tournament.accounting_items : [])
		.find((item) => item && item.id === id) || null;
}

function _registration_accounting_entry_payload(app, msg, tournament, options) {
	options = options || {};
	const existing_entry = options.existing_entry || null;
	const raw = msg.entry && typeof msg.entry === 'object' ? msg.entry : {};
	const kind = _registration_accounting_text(raw.kind, 40);
	const type = _registration_accounting_text(raw.type, 40);
	const is_cancellation = raw.is_cancellation === true || raw.cancellation === true;
	if (!['charge', 'payment'].includes(kind)) {
		return { error: { message: 'Unsupported accounting entry kind ' + kind } };
	}
	if (is_cancellation && kind !== 'charge') {
		return { error: { message: 'Accounting cancellation entries must be charges' } };
	}
	if (!['entry_fee', 'shuttles', 'item', 'other'].includes(type)) {
		return { error: { message: 'Unsupported accounting entry type ' + type } };
	}
	const buyer_type = _registration_accounting_text(raw.buyer_type || 'player', 40);
	if (!['player', 'club', 'state', 'none'].includes(buyer_type)) {
		return { error: { message: 'Unsupported accounting entry buyer_type ' + buyer_type } };
	}
	let player_id = _registration_accounting_text(raw.player_id, 120);
	let buyer_id = _registration_accounting_text(raw.buyer_id || player_id, 120);
	if (buyer_type === 'none') {
		buyer_id = 'none';
		player_id = player_id || 'none';
	}
	if (buyer_type === 'player' && !player_id) {
		return { error: { message: 'Missing accounting entry player_id' } };
	}
	if (buyer_type !== 'player' && !buyer_id) {
		return { error: { message: 'Missing accounting entry buyer_id' } };
	}
	if (player_id && !/^[A-Za-z0-9:_-]+$/.test(player_id)) {
		return { error: { message: 'Invalid accounting entry player_id ' + player_id } };
	}
	if (!/^[A-Za-z0-9:_-]+$/.test(buyer_id)) {
		return { error: { message: 'Invalid accounting entry buyer_id ' + buyer_id } };
	}
	const item_id = _registration_accounting_text(raw.item_id, 160);
	const catalog_item = kind === 'charge' && type === 'item' && !is_cancellation
		? _registration_accounting_catalog_item(tournament, item_id)
		: null;
	const same_existing_item = kind === 'charge' &&
		type === 'item' &&
		!is_cancellation &&
		existing_entry &&
		item_id &&
		item_id === _registration_accounting_text(existing_entry.item_id, 160);
	const quantity = _registration_accounting_number(raw.quantity == null ? 1 : raw.quantity);
	const raw_unit_price = same_existing_item ? existing_entry.unit_price : raw.unit_price;
	const unit_price = catalog_item && !same_existing_item
		? _registration_accounting_number(catalog_item.unit_price)
		: _registration_accounting_number(raw_unit_price == null ? raw.amount : raw_unit_price);
	const amount = kind === 'charge' && type === 'item' && quantity !== null && unit_price !== null
		? _registration_accounting_number(quantity * unit_price)
		: _registration_accounting_number(raw.amount == null && quantity !== null && unit_price !== null
			? quantity * unit_price
			: raw.amount);
	if (quantity === null || quantity === 0 || (!is_cancellation && quantity <= 0) || (is_cancellation && quantity >= 0)) {
		return { error: { message: 'Invalid accounting entry quantity' } };
	}
	if (unit_price === null || unit_price < 0) {
		return { error: { message: 'Invalid accounting entry unit_price' } };
	}
	if (amount === null || amount === 0 || (!is_cancellation && amount <= 0) || (is_cancellation && amount >= 0)) {
		return { error: { message: 'Invalid accounting entry amount' } };
	}

	const player_name = _registration_accounting_text(raw.player_name, 200);
	const buyer_name = _registration_accounting_text(raw.buyer_name || player_name || (buyer_type === 'none' ? 'Ohne Käufer' : ''), 200);
	const event_name = _registration_accounting_text(raw.event_name, 120);
	const purchase_at = _registration_accounting_text(raw.purchase_at || raw.purchased_at || raw.created_at || now_iso(app), 40);
	const description = _registration_accounting_text(same_existing_item
		? existing_entry.description
		: (catalog_item ? catalog_item.name : raw.description), 240) ||
		(type === 'shuttles' ? 'Ballrolle' : kind === 'payment' ? 'Zahlung' : is_cancellation ? 'Storno' : 'Position');
	const raw_item_overview_category = _registration_accounting_text(same_existing_item
		? existing_entry.item_overview_category
		: (catalog_item ? catalog_item.overview_category : raw.item_overview_category), 40);
	const item_overview_category = ['item', 'fee'].includes(raw_item_overview_category)
		? raw_item_overview_category
		: 'item';
	const id = now_ms(app) + '_' + uuidv4();
	const sale_id = _registration_accounting_text(raw.sale_id, 160) || id;
	const payment_method = _registration_accounting_text(raw.payment_method || 'cash', 40);
	const payment_allocations = _registration_accounting_payment_allocations(raw.payment_allocations);
	const paid_position_ids = _registration_accounting_ids(raw.paid_position_ids || raw.position_ids);
	let btp_payment_transfers = kind === 'payment'
		? _registration_accounting_btp_payment_transfers(tournament, raw.btp_payment_transfers, id, payment_method, purchase_at)
		: [];
	if (kind === 'payment' && btp_payment_transfers.length === 0) {
		btp_payment_transfers = _registration_accounting_reconstruct_btp_payment_transfers(tournament, {
			id,
			amount,
			payment_method,
			purchase_at,
			paid_position_ids,
			payment_allocations,
		});
	}
		const btp_payment_needsync = btp_payment_transfers.length > 0;
		const btp_payment_sync_status = btp_payment_needsync ? 'pending' : '';
	return {
		entry: {
			id,
			sale_id,
			tournament_key: _registration_accounting_text(msg.tournament_key, 120),
			player_id,
			player_name,
			buyer_type,
			buyer_id,
			buyer_name,
			club: _registration_accounting_text(raw.club || (buyer_type === 'club' ? buyer_name : ''), 200),
			state: _registration_accounting_text(raw.state || (buyer_type === 'state' ? buyer_name : ''), 120),
			event_name,
			kind,
			type,
			description,
			quantity,
			unit_price,
			amount,
			item_id,
			item_input_type: _registration_accounting_text(same_existing_item
				? existing_entry.item_input_type
				: (catalog_item ? catalog_item.input_type : raw.item_input_type), 40),
			item_sale_unit: _registration_accounting_text(same_existing_item
				? existing_entry.item_sale_unit
				: (catalog_item ? catalog_item.sale_unit : raw.item_sale_unit), 80),
			item_overview_category,
			payment_method,
			payment_target_type: ['invoice', 'open', 'mixed'].includes(_registration_accounting_text(raw.payment_target_type, 40))
				? _registration_accounting_text(raw.payment_target_type, 40)
				: '',
			invoice_id: _registration_accounting_text(raw.invoice_id, 160),
			invoice_number: _registration_accounting_text(raw.invoice_number, 80),
			paid_position_ids,
			payment_allocations,
			btp_payment_transfers,
				btp_payment_needsync,
				btp_payment_sync_status,
			note: _registration_accounting_text(raw.note, 500),
			purchase_at,
			is_cancellation,
			voids_entry_id: _registration_accounting_text(raw.voids_entry_id, 160),
			created_at: now_iso(app),
		},
	};
}

function handle_registration_accounting_entry(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'entry'])) {
		return;
	}
	const tournament_key = String(msg.tournament_key || '');
	app.db.tournaments.findOne({ key: tournament_key }, function(find_err, tournament) {
		if (find_err || !tournament) {
			return ws.respond(msg, find_err || { message: 'No tournament ' + tournament_key });
		}
		const payload = _registration_accounting_entry_payload(app, msg, tournament);
		if (payload.error) {
			return ws.respond(msg, payload.error);
		}
		app.db.tournaments.update(
			{ key: tournament_key },
			{ $push: { accounting_entries: payload.entry } },
			{ returnUpdatedDocs: true },
			function(update_err, num) {
				if (update_err) {
					return ws.respond(msg, update_err);
				}
				if (num !== 1) {
					return ws.respond(msg, { message: 'No tournament ' + tournament_key });
				}
				const btp_update_queued = payload.entry.kind === 'payment'
					? btp_manager.update_payments(app, tournament_key, payload.entry.btp_payment_transfers || [], payload.entry.id)
					: false;
				notify_change(app, tournament_key, 'registration_accounting_entry', { entry: payload.entry });
				return ws.respond(msg, null, { entry: payload.entry, btp_update_queued });
			}
		);
	});
}

// Store the unplanned charge and its settlement together: a failed write must
// never leave either an unpaid charge or a payment without its position.
async function handle_registration_accounting_income(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'request_id', 'entry'])) return;
	try {
		if (!/^[a-zA-Z0-9_-]{16,100}$/.test(String(msg.request_id))) throw new Error('Ungültige Buchungskennung.');
		const raw = msg.entry || {};
		const description = String(raw.description || '').trim();
		if (!description || description.length > 240) throw new Error('Bitte eine Beschreibung mit höchstens 240 Zeichen eingeben.');
		if (!['cash', 'transfer', 'card', 'other'].includes(raw.payment_method)) throw new Error('Bitte eine gültige Zahlungsart wählen.');
		if (!/^\d+(?:[.,]\d{1,2})?$/.test(String(raw.amount ?? '').trim())) throw new Error('Bitte einen Betrag mit höchstens zwei Nachkommastellen eingeben.');
		const amount = _registration_accounting_number(raw.amount);
		if (!Number.isSafeInteger(Math.round(amount * 100)) || amount <= 0) throw new Error('Bitte einen gültigen Betrag größer als null eingeben.');
		const tournament = await app.db.tournaments.findOne_async({key: msg.tournament_key});
		if (!tournament) throw new Error('Turnier nicht gefunden.');
		const payload = _registration_accounting_entry_payload(app, {
			tournament_key: msg.tournament_key,
			entry: {
				buyer_type: raw.buyer_type || 'none', buyer_id: raw.buyer_id,
				buyer_name: raw.buyer_name, player_id: raw.player_id, player_name: raw.player_name,
				club: raw.club, state: raw.state,
				kind: 'charge', type: 'other', description, amount, quantity: 1, unit_price: amount,
				payment_method: raw.payment_method, note: raw.note,
			},
		}, tournament);
		if (payload.error) throw new Error(payload.error.message);
		const charge = payload.entry;
		charge.id = 'income_' + msg.request_id;
		charge.sale_id = charge.id;
		const existing_allocations = _registration_accounting_payment_allocations(msg.payment?.payment_allocations);
		const existing_amount = _registration_accounting_number(existing_allocations.reduce((sum, allocation) => sum + allocation.amount, 0));
		const position_ids = ['local:' + charge.id];
		const allocations = [...existing_allocations, {target_type: 'open', position_ids, amount}];
		const total = _registration_accounting_number(existing_amount + amount);
		if (!Number.isSafeInteger(Math.round(total * 100))) throw new Error('Ungültiger Gesamtbetrag.');
		const payment_payload = _registration_accounting_entry_payload(app, {tournament_key: msg.tournament_key, entry: {
			...charge, kind: 'payment', amount: total, unit_price: total,
			description: existing_amount ? 'Zahlung mit freier Einnahme' : description,
			payment_target_type: allocations.length > 1 ? 'mixed' : 'open',
			paid_position_ids: allocations.flatMap(allocation => allocation.position_ids), payment_allocations: allocations,
			btp_payment_transfers: existing_amount ? msg.payment?.btp_payment_transfers : [],
		}}, tournament);
		if (payment_payload.error) throw new Error(payment_payload.error.message);
		const payment = {...payment_payload.entry, id: charge.id + '_payment', sale_id: charge.id};
		const signature = JSON.stringify([charge.buyer_type, charge.buyer_id, charge.buyer_name,
			charge.player_id, charge.player_name, charge.club, charge.state, description, amount, charge.payment_method, charge.note, existing_allocations]);
		charge.income_signature = payment.income_signature = signature;
		const [updated] = await app.db.tournaments.update_async(
			{key: msg.tournament_key, $where: function() {
				return !(this.accounting_entries || []).some(entry => entry.id === charge.id);
			}},
			{$push: {accounting_entries: {$each: [charge, payment]}}});
		if (!updated) {
			const current = await app.db.tournaments.findOne_async({key: msg.tournament_key});
			const entries = (current?.accounting_entries || []).filter(entry => entry.id === charge.id || entry.id === payment.id);
			if (entries.length !== 2 || entries.some(entry => entry.income_signature !== signature)) {
				throw new Error('Diese Buchungskennung wurde bereits anders verwendet. Bitte die Buchhaltung neu öffnen.');
			}
			return ws.respond(msg, null, {entries});
		}
		if (payment.btp_payment_transfers.length) btp_manager.update_payments(app, msg.tournament_key, payment.btp_payment_transfers, payment.id);
		for (const entry of [charge, payment]) notify_change(app, msg.tournament_key, 'registration_accounting_entry', {entry});
		ws.respond(msg, null, {entries: [charge, payment]});
	} catch (error) {
		ws.respond(msg, {message: error.message});
	}
}

async function handle_registration_payment_cancel(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'entry_id', 'reason', 'expected_amount'])) return;
	try { ws.respond(msg, null, await require('./payment_cancel')(app, msg.tournament_key, msg.entry_id, msg.reason, msg.expected_amount)); }
	catch (error) { ws.respond(msg, {message: error.message}); }
}

async function handle_registration_accounting_checkout_prepare(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key'])) return;
	try {
		if (typeof msg.tournament_key !== 'string' || msg.tournament_key.length > 120) throw new Error('Ungültiges Turnier.');
		const tournament = await app.db.tournaments.findOne_async({key:msg.tournament_key});
		if (!tournament) throw new Error('Turnier nicht gefunden.');
		ws.respond(msg,null,require('./accounting_checkout').snapshot(tournament));
	} catch(error) { ws.respond(msg,{message:error.message}); }
}

async function handle_registration_accounting_checkout(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key','request_id','revision'])) return;
	try { ws.respond(msg,null,await require('./accounting_checkout').book(app,msg)); }
	catch(error) { ws.respond(msg,{message:error.message,code:error.code||'CHECKOUT_UNKNOWN'}); }
}

async function handle_registration_accounting_checkout_preview(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key','request_id','revision'])) return;
	try { ws.respond(msg,null,await require('./accounting_checkout').preview(app,msg)); }
	catch(error) { ws.respond(msg,{message:error.message,code:error.code||'CHECKOUT_UNKNOWN'}); }
}

async function handle_registration_payment_adjust(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'entry_id'])) return;
	try { ws.respond(msg, null, await require('./payment_adjust')(app, msg.tournament_key, msg.entry_id, msg)); }
	catch (error) { ws.respond(msg, {message:error.message}); }
}

async function handle_registration_payment_buyer(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'entry_id', 'buyer', 'expected', 'reason'])) return;
	try { ws.respond(msg, null, await require('./payment_buyer')(app, msg.tournament_key, msg.entry_id, msg.buyer, msg.expected, msg.reason)); }
	catch (error) { ws.respond(msg, {message:error.message}); }
}

function handle_registration_accounting_entry_remove(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'entry_id'])) {
		return;
	}
	const tournament_key = String(msg.tournament_key || '');
	const entry_id = _registration_accounting_text(msg.entry_id, 160);
	if (!entry_id) {
		return ws.respond(msg, { message: 'Missing accounting entry_id' });
	}
	app.db.tournaments.findOne({ key: tournament_key }, function(find_err, tournament) {
		if (find_err || !tournament) {
			return ws.respond(msg, find_err || { message: 'No tournament ' + tournament_key });
		}
		const entries = Array.isArray(tournament.accounting_entries)
			? tournament.accounting_entries
			: [];
		if (entries.some(entry => entry.id === entry_id && entry.kind === 'payment')) return ws.respond(msg,{message:'Zahlungen bitte stornieren statt entfernen.'});
		const next_entries = entries.filter((entry) => entry && entry.id !== entry_id);
		if (next_entries.length === entries.length) {
			return ws.respond(msg, { message: 'No accounting entry ' + entry_id });
		}
		app.db.tournaments.update(
			{ key: tournament_key, $where: function() { return require('util').isDeepStrictEqual(this.accounting_entries || [],entries); } },
			{ $set: { accounting_entries: next_entries } },
			{ returnUpdatedDocs: true },
			function(update_err, num) {
				if (update_err) {
					return ws.respond(msg, update_err);
				}
				if (num !== 1) {
					return ws.respond(msg, { message: 'Buchungen wurden inzwischen geändert. Bitte erneut versuchen.' });
				}
				notify_change(app, tournament_key, 'registration_accounting_entry_remove', { entry_id });
				return ws.respond(msg, null, { entry_id });
			}
		);
	});
}

function handle_registration_accounting_entry_update(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'entry_id', 'entry'])) {
		return;
	}
	const tournament_key = String(msg.tournament_key || '');
	const entry_id = _registration_accounting_text(msg.entry_id, 160);
	if (!entry_id) {
		return ws.respond(msg, { message: 'Missing accounting entry_id' });
	}
	app.db.tournaments.findOne({ key: tournament_key }, function(find_err, tournament) {
		if (find_err || !tournament) {
			return ws.respond(msg, find_err || { message: 'No tournament ' + tournament_key });
		}
		const entries = Array.isArray(tournament.accounting_entries)
			? tournament.accounting_entries
			: [];
		const entry_index = entries.findIndex((entry) => entry && entry.id === entry_id);
		if (entry_index < 0) {
			return ws.respond(msg, { message: 'No accounting entry ' + entry_id });
		}
		const existing_entry = entries[entry_index];
		if (existing_entry.kind === 'payment') return ws.respond(msg,{message:'Zahlungen bitte stornieren und neu buchen statt ändern.'});
		const payload = _registration_accounting_entry_payload(app, {
			tournament_key,
			entry: {
				...existing_entry,
				...(msg.entry || {}),
			},
		}, tournament, { existing_entry });
		if (payload.error) {
			return ws.respond(msg, payload.error);
		}
		const updated_entry = {
			...payload.entry,
			id: existing_entry.id,
			tournament_key,
			purchase_at: existing_entry.purchase_at || payload.entry.purchase_at,
			created_at: existing_entry.created_at || payload.entry.created_at,
			updated_at: now_iso(app),
		};
		if (existing_entry.kind === 'charge' && ['item', 'shuttles', 'other'].includes(String(existing_entry.type || ''))) {
			updated_entry.sale_id = existing_entry.sale_id || updated_entry.sale_id;
			updated_entry.description = existing_entry.description;
			updated_entry.item_id = existing_entry.item_id || '';
			updated_entry.item_input_type = existing_entry.item_input_type || '';
			updated_entry.item_sale_unit = existing_entry.item_sale_unit || '';
			updated_entry.quantity = existing_entry.quantity;
			updated_entry.unit_price = existing_entry.unit_price;
			updated_entry.amount = existing_entry.amount;
			updated_entry.is_cancellation = existing_entry.is_cancellation === true;
			updated_entry.voids_entry_id = existing_entry.voids_entry_id || '';
		}
		const next_entries = entries.slice();
		next_entries[entry_index] = updated_entry;
		app.db.tournaments.update(
			{ key: tournament_key, $where: function() { return require('util').isDeepStrictEqual(this.accounting_entries || [],entries); } },
			{ $set: { accounting_entries: next_entries } },
			{ returnUpdatedDocs: true },
			function(update_err, num) {
				if (update_err) {
					return ws.respond(msg, update_err);
				}
				if (num !== 1) {
					return ws.respond(msg, { message: 'Buchungen wurden inzwischen geändert. Bitte erneut versuchen.' });
				}
				notify_change(app, tournament_key, 'registration_accounting_entry', { entry: updated_entry });
				return ws.respond(msg, null, { entry: updated_entry });
			}
		);
	});
}

function _registration_accounting_document_line(raw) {
	raw = raw && typeof raw === 'object' ? raw : {};
	const description = _registration_accounting_text(raw.description || raw.label, 240);
	const quantity = _registration_accounting_number(raw.quantity == null ? 1 : raw.quantity);
	const unit_price = _registration_accounting_number(raw.unit_price == null ? raw.amount : raw.unit_price);
	const amount = _registration_accounting_number(raw.amount == null && quantity !== null && unit_price !== null
		? quantity * unit_price
		: raw.amount);
	if (!description) {
		return null;
	}
	if (quantity === null || unit_price === null || amount === null) {
		return null;
	}
	const position_ids = (Array.isArray(raw.position_ids) ? raw.position_ids : [raw.position_id || raw.entry_id])
		.map((id) => _registration_accounting_text(id, 180))
		.filter(Boolean);
	const caused_by = (Array.isArray(raw.caused_by) ? raw.caused_by : [])
		.map((cause) => {
			if (cause && typeof cause === 'object' && !Array.isArray(cause)) {
				const label = _registration_accounting_text(cause.label || cause.name || cause.player_name || cause.buyer_name, 240);
				if (!label) {
					return null;
				}
				const detail = _registration_accounting_text(cause.detail || cause.event_name, 500);
				const amount = cause.amount == null || cause.amount === ''
					? null
					: _registration_accounting_number(cause.amount);
				const out = { label };
				if (detail) {
					out.detail = detail;
				}
				if (amount !== null) {
					out.amount = amount;
				}
				return out;
			}
			const label = _registration_accounting_text(cause, 240);
			return label ? { label } : null;
		})
		.filter(Boolean);
	const caused_by_keys = new Set();
	return {
		description,
		quantity,
		unit_price,
		amount,
		sale_unit: _registration_accounting_text(raw.sale_unit || raw.item_sale_unit, 80),
		entry_id: _registration_accounting_text(raw.entry_id, 160),
		position_id: position_ids[0] || '',
		position_ids: [...new Set(position_ids)],
		...(raw.itemized === true ? {itemized:true} : {}),
		caused_by: caused_by.filter((cause) => {
			const key = cause.label + ':' + (cause.detail || '') + ':' + (cause.amount == null ? '' : cause.amount);
			if (caused_by_keys.has(key)) {
				return false;
			}
			caused_by_keys.add(key);
			return true;
		}),
	};
}

function _registration_accounting_document_position_ids(document) {
	const ids = [];
	(Array.isArray(document?.lines) ? document.lines : []).forEach((line) => {
		if (!line) {
			return;
		}
		if (Array.isArray(line.position_ids)) {
			ids.push(...line.position_ids);
		} else if (line.position_id) {
			ids.push(line.position_id);
		} else if (line.entry_id) {
			ids.push(line.entry_id);
		}
	});
	return ids.map((id) => _registration_accounting_text(id, 180)).filter(Boolean);
}

function _registration_accounting_document_code(tournament) {
	const override = _registration_accounting_document_code_override(tournament?.accounting_document_code);
	if (override) {
		return override;
	}
	const raw = _registration_accounting_text(tournament?.name || tournament?.key || 'TURNIER', 80);
	const normalized = raw.normalize ? raw.normalize('NFKD').replace(/[\u0300-\u036f]/g, '') : raw;
	const upper = normalized.toUpperCase()
		.replace(/\b([A-Z])\s*-\s*(RLT)\b/g, '$1$2');
	const age_matches = [...upper.matchAll(/\bU\s*(\d{1,2})\b/g)]
		.map((match) => Number(match[1]))
		.filter(Number.isFinite);
	const age_code = age_matches.length ? 'U' + Math.max(...age_matches) : '';
	const token_map = {
		BREMEN: 'BRE',
		BREMER: 'BRE',
		NIEDERSACHSEN: 'NDS',
		HAMBURG: 'HH',
		SCHLESWIGHOLSTEIN: 'SH',
		MECKLENBURGVORPOMMERN: 'MV',
		LANDESMEISTERSCHAFT: 'LM',
		LANDESMEISTERSCHAFTEN: 'LM',
		MEISTERSCHAFT: 'M',
		MEISTERSCHAFTEN: 'M',
		MASTER: 'MAS',
		MASTERS: 'MAS',
		RANGLISTENTURNIER: 'RLT',
		TURNIER: '',
	};
	const work = upper
		.replace(/\bU\s*\d{1,2}\b/g, ' ')
		.replace(/\b(?:19|20)\d{2}\b/g, ' ');
	const core = (work.match(/[A-Z0-9]+/g) || [])
		.map((token) => {
			if (Object.prototype.hasOwnProperty.call(token_map, token)) {
				return token_map[token];
			}
			if (/^\d+$/.test(token)) {
				return token;
			}
			if (token.length <= 5) {
				return token;
			}
			return (token[0] + token.slice(1).replace(/[AEIOU]/g, '')).slice(0, 6);
		})
		.join('');
	const suffix = age_code;
	const max_len = 16;
	const code = suffix.length >= max_len
		? suffix.slice(-max_len)
		: core.slice(0, max_len - suffix.length) + suffix;
	return code || 'TURNIER';
}

function _registration_accounting_document_code_override(value) {
	const raw = _registration_accounting_text(value, 32);
	if (!raw) {
		return '';
	}
	const normalized = raw.normalize ? raw.normalize('NFKD').replace(/[\u0300-\u036f]/g, '') : raw;
	return normalized.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 16);
}

function _registration_accounting_document_year(tournament, issued_at) {
	const raw = _registration_accounting_text(tournament?.name || '', 80);
	const year_match = raw.match(/\b(?:19|20)\d{2}\b/);
	if (year_match) {
		return year_match[0];
	}
	const issued_date = issued_at ? new Date(issued_at) : new Date();
	const issued_year = issued_date.getFullYear();
	return Number.isFinite(issued_year) ? String(issued_year) : '0000';
}

function _registration_accounting_document_number(tournament, document_type, issued_at) {
	const prefix = document_type === 'invoice' ? 'RE' : 'QU';
	const next = (Array.isArray(tournament?.accounting_documents) ? tournament.accounting_documents : [])
		.filter((document) => document && document.document_type === document_type)
		.length + 1;
	return prefix + '-' + _registration_accounting_document_year(tournament, issued_at) + '-' +
		_registration_accounting_document_code(tournament) + '-' + utils.pad(next, 4, '0');
}

function _registration_accounting_document_payload(app, msg, tournament) {
	const raw = msg.document && typeof msg.document === 'object' ? msg.document : {};
	const document_type = _registration_accounting_text(raw.document_type, 40);
	if (!['invoice', 'receipt'].includes(document_type)) {
		return { error: { message: 'Unsupported accounting document_type ' + document_type } };
	}
	const buyer_type = _registration_accounting_text(raw.buyer_type || 'player', 40);
	if (!['player', 'club', 'state', 'none'].includes(buyer_type)) {
		return { error: { message: 'Unsupported accounting document buyer_type ' + buyer_type } };
	}
	const buyer_id = _registration_accounting_text(raw.buyer_id || raw.player_id || (buyer_type === 'none' ? 'none' : ''), 120);
	if (!buyer_id) {
		return { error: { message: 'Missing accounting document buyer_id' } };
	}
	if (!/^[A-Za-z0-9:_-]+$/.test(buyer_id)) {
		return { error: { message: 'Invalid accounting document buyer_id ' + buyer_id } };
	}
	const lines = (Array.isArray(raw.lines) ? raw.lines : [])
		.map(_registration_accounting_document_line)
		.filter(Boolean);
	if (lines.length === 0) {
		return { error: { message: 'Accounting document requires lines' } };
	}
	if (document_type === 'receipt') {
		const cancelled = new Set((tournament.accounting_entries || []).filter(entry => entry.kind === 'payment' && entry.is_cancellation && entry.voids_entry_id).map(entry => entry.voids_entry_id));
		if (cancelled.has(raw.payment_entry_id) || lines.some(line => line.position_ids.some(id => id.startsWith('local:') && cancelled.has(id.slice(6))))) {
			return {error:{message:'Die Zahlung wurde inzwischen storniert. Bitte die Buchhaltung neu öffnen.'}};
		}
	}
	const used_position_ids = new Set();
	(Array.isArray(tournament?.accounting_documents) ? tournament.accounting_documents : [])
		.filter((document) => document && document.document_type === document_type && document.status !== 'cancelled')
		.forEach((document) => {
			_registration_accounting_document_position_ids(document).forEach((id) => used_position_ids.add(id));
		});
	const duplicate_position_id = lines
		.flatMap((line) => _registration_accounting_document_position_ids({ lines: [line] }))
		.find((id) => used_position_ids.has(id));
	if (duplicate_position_id) {
		return { error: { message: 'Accounting document position already used ' + duplicate_position_id } };
	}
	const total = _registration_accounting_number(raw.total == null
		? lines.reduce((sum, line) => sum + line.amount, 0)
		: raw.total);
	if (total === null || total <= 0) {
		return { error: { message: 'Invalid accounting document total' } };
	}
	const id = now_ms(app) + '_' + uuidv4();
	const issued_at = _registration_accounting_text(raw.issued_at || now_iso(app), 40);
	return {
		document: {
			id,
			tournament_key: _registration_accounting_text(msg.tournament_key, 120),
			document_type,
			document_number: _registration_accounting_document_number(tournament, document_type, issued_at),
			buyer_type,
			buyer_id,
			buyer_name: _registration_accounting_text(raw.buyer_name, 200),
			player_id: _registration_accounting_text(raw.player_id, 120),
			player_name: _registration_accounting_text(raw.player_name, 200),
			club: _registration_accounting_text(raw.club, 200),
			state: _registration_accounting_text(raw.state, 120),
			lines,
			total,
			paid_total: _registration_accounting_number(raw.paid_total == null ? 0 : raw.paid_total) || 0,
			open_total: _registration_accounting_number(raw.open_total == null ? total : raw.open_total) || 0,
			payment_entry_id: _registration_accounting_text(raw.payment_entry_id, 160),
			payment_target_type: ['invoice', 'open', 'mixed'].includes(_registration_accounting_text(raw.payment_target_type, 40))
				? _registration_accounting_text(raw.payment_target_type, 40)
				: '',
			linked_invoice_id: _registration_accounting_text(raw.linked_invoice_id || raw.invoice_id, 160),
			linked_invoice_number: _registration_accounting_text(raw.linked_invoice_number || raw.invoice_number, 80),
			paid_position_ids: _registration_accounting_ids(raw.paid_position_ids),
			payment_allocations: _registration_accounting_payment_allocations(raw.payment_allocations),
			sale_id: _registration_accounting_text(raw.sale_id, 160),
			status: _registration_accounting_text(raw.status || 'issued', 40),
			payment_recipient: _registration_accounting_text(raw.payment_recipient, 200),
			payment_bank: _registration_accounting_text(raw.payment_bank, 200),
			payment_iban: _registration_accounting_text(raw.payment_iban, 80),
			payment_bic: _registration_accounting_text(raw.payment_bic, 40),
			note: _registration_accounting_text(raw.note, 500),
			issued_at,
			due_at: _registration_accounting_text(raw.due_at, 40),
			created_at: now_iso(app),
		},
	};
}

async function handle_registration_accounting_document_cancel(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'document_id', 'reason'])) return;
	try { ws.respond(msg, null, await require('./document_cancel')(app, msg.tournament_key, msg.document_id, msg.reason)); }
	catch (error) { ws.respond(msg, {message:error.message}); }
}

function handle_registration_accounting_document(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'document'])) {
		return;
	}
	const tournament_key = String(msg.tournament_key || '');
	app.db.tournaments.findOne({ key: tournament_key }, function(find_err, tournament) {
		if (find_err || !tournament) {
			return ws.respond(msg, find_err || { message: 'No tournament ' + tournament_key });
		}
		let repairs, payload;
		try {
			// Repair receipts left active by older payment cancellations only when
			// they concern the same buyer or positions. Keep the repair and new
			// receipt together so a failed creation cannot partially change history.
			repairs = msg.document?.document_type === 'receipt'
				? require('./accounting_receipt_cancellations')(tournament, {date:now_iso(app), positionIds:_registration_accounting_document_position_ids(msg.document),
					buyer:{type:_registration_accounting_text(msg.document.buyer_type || 'player',40), id:_registration_accounting_text(msg.document.buyer_id || msg.document.player_id || (msg.document.buyer_type === 'none' ? 'none' : ''),120)}})
				: {documents:tournament.accounting_documents || [], changed:[]};
			payload = _registration_accounting_document_payload(app, msg, {...tournament, accounting_documents:repairs.documents});
		} catch (error) {return ws.respond(msg, {message:error.message});}
		if (payload.error) {
			return ws.respond(msg, payload.error);
		}
		app.db.tournaments.update(
			{ key: tournament_key, $where: function() { return require('util').isDeepStrictEqual(this.accounting_documents || [], tournament.accounting_documents || []) && require('util').isDeepStrictEqual(this.accounting_entries || [], tournament.accounting_entries || []); } },
			{ $set: { accounting_documents: repairs.documents.concat(payload.document) } },
			{ returnUpdatedDocs: true },
			function(update_err, num) {
				if (update_err) {
					return ws.respond(msg, update_err);
				}
				if (num !== 1) {
					return ws.respond(msg, { message: 'Belege wurden gleichzeitig geändert. Bitte erneut versuchen.' });
				}
				for (const document of repairs.changed) notify_change(app, tournament_key, 'registration_accounting_document', {document});
				notify_change(app, tournament_key, 'registration_accounting_document', { document: payload.document });
				return ws.respond(msg, null, { document: payload.document, documents:repairs.changed });
			}
		);
	});
}

function _registration_accounting_item_payload(app, msg, existing_item) {
	const raw = msg.item && typeof msg.item === 'object' ? msg.item : {};
	const name = _registration_accounting_text(raw.name, 160);
	if (!name) {
		return { error: { message: 'Missing accounting item name' } };
	}
	const raw_billing_type = _registration_accounting_text(raw.billing_type || (raw.required === true ? 'required_player' : 'optional'), 40);
	const billing_type = raw_billing_type === 'required' ? 'required_player' : raw_billing_type;
	if (!['optional', 'required_player', 'required_discipline'].includes(billing_type)) {
		return { error: { message: 'Unsupported accounting item billing_type ' + raw_billing_type } };
	}
	const overview_category = _registration_accounting_text(raw.overview_category || existing_item?.overview_category || 'item', 40);
	if (!['item', 'fee'].includes(overview_category)) {
		return { error: { message: 'Unsupported accounting item overview_category ' + overview_category } };
	}
	const unit_price = _registration_accounting_number(raw.unit_price == null ? 0 : raw.unit_price);
	if (unit_price === null || unit_price < 0) {
		return { error: { message: 'Invalid accounting item unit_price' } };
	}
	const stock_raw = raw.initial_stock === undefined ? existing_item?.initial_stock : raw.initial_stock;
	const stock_text = stock_raw == null ? '' : String(stock_raw).trim().replace(',', '.');
	const initial_stock = stock_text === '' ? null : Number(stock_text);
	if (initial_stock !== null && (!/^\d+(\.\d+)?$/.test(stock_text) || !Number.isFinite(initial_stock) || initial_stock > Number.MAX_SAFE_INTEGER)) {
		return { error: { message: 'Bitte einen gültigen, nicht negativen Anfangsbestand angeben.' } };
	}
	const sale_unit = _registration_accounting_text(raw.sale_unit || raw.unit || 'Stk.', 80) || 'Stk.';
	const id = existing_item ? existing_item.id : now_ms(app) + '_' + uuidv4();
	const item = {
		id,
		name,
		billing_type,
		input_type: 'quantity',
		overview_category,
		unit_price,
		sale_unit,
		initial_stock,
		default_quantity: 1,
		note: _registration_accounting_text(raw.note, 500),
		required: billing_type !== 'optional',
		active: raw.active === false ? false : true,
		created_at: existing_item?.created_at || now_iso(app),
	};
	if (existing_item) {
		item.updated_at = now_iso(app);
	}
	return {
		item,
	};
}

function handle_registration_accounting_item(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'item'])) {
		return;
	}
	const payload = _registration_accounting_item_payload(app, msg);
	if (payload.error) {
		return ws.respond(msg, payload.error);
	}
	const tournament_key = String(msg.tournament_key || '');
	app.db.tournaments.update(
		{ key: tournament_key },
		{ $push: { accounting_items: payload.item } },
		{ returnUpdatedDocs: true },
		function(update_err, num) {
			if (update_err) {
				return ws.respond(msg, update_err);
			}
			if (num !== 1) {
				return ws.respond(msg, { message: 'No tournament ' + tournament_key });
			}
			notify_change(app, tournament_key, 'registration_accounting_item', { item: payload.item });
			return ws.respond(msg, null, { item: payload.item });
		}
	);
}

function handle_registration_accounting_item_update(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'item_id', 'item'])) {
		return;
	}
	const tournament_key = String(msg.tournament_key || '');
	const item_id = _registration_accounting_text(msg.item_id, 160);
	if (!item_id) {
		return ws.respond(msg, { message: 'Missing accounting item_id' });
	}
	app.db.tournaments.findOne({ key: tournament_key }, function(find_err, tournament) {
		if (find_err || !tournament) {
			return ws.respond(msg, find_err || { message: 'No tournament ' + tournament_key });
		}
		const items = Array.isArray(tournament.accounting_items)
			? tournament.accounting_items
			: [];
		const existing_index = items.findIndex((item) => item && item.id === item_id);
		if (existing_index < 0) {
			return ws.respond(msg, { message: 'No accounting item ' + item_id });
		}
		const payload = _registration_accounting_item_payload(app, msg, items[existing_index]);
		if (payload.error) {
			return ws.respond(msg, payload.error);
		}
		const next_items = items.slice();
		next_items[existing_index] = payload.item;
		app.db.tournaments.update(
			{ key: tournament_key },
			{ $set: { accounting_items: next_items } },
			{ returnUpdatedDocs: true },
			function(update_err, num) {
				if (update_err) {
					return ws.respond(msg, update_err);
				}
				if (num !== 1) {
					return ws.respond(msg, { message: 'No tournament ' + tournament_key });
				}
				notify_change(app, tournament_key, 'registration_accounting_item', { item: payload.item });
				return ws.respond(msg, null, { item: payload.item });
			}
		);
	});
}

function handle_registration_accounting_item_remove(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'item_id'])) {
		return;
	}
	const tournament_key = String(msg.tournament_key || '');
	const item_id = _registration_accounting_text(msg.item_id, 160);
	if (!item_id) {
		return ws.respond(msg, { message: 'Missing accounting item_id' });
	}
	app.db.tournaments.findOne({ key: tournament_key }, function(find_err, tournament) {
		if (find_err || !tournament) {
			return ws.respond(msg, find_err || { message: 'No tournament ' + tournament_key });
		}
		const items = Array.isArray(tournament.accounting_items)
			? tournament.accounting_items
			: [];
		const next_items = items.filter((item) => item && item.id !== item_id);
		if (next_items.length === items.length) {
			return ws.respond(msg, { message: 'No accounting item ' + item_id });
		}
		app.db.tournaments.update(
			{ key: tournament_key },
			{ $set: { accounting_items: next_items } },
			{ returnUpdatedDocs: true },
			function(update_err, num) {
				if (update_err) {
					return ws.respond(msg, update_err);
				}
				if (num !== 1) {
					return ws.respond(msg, { message: 'No tournament ' + tournament_key });
				}
				notify_change(app, tournament_key, 'registration_accounting_item_remove', { item_id });
				return ws.respond(msg, null, { item_id });
			}
		);
	});
}

function _registration_xlsx_stage_label(stage) {
	const type = Number(stage?.stage_type);
	const name = _registration_xlsx_norm(stage?.name || stage?.stage_name);
	if (type === 1 || name.includes('hauptfeld') || name.includes('main')) return 'Hauptfeld';
	if (type === 9998 || name.includes('reserve')) return 'Reserve';
	if (type === 9999 || name.includes('aussch') || name.includes('exclud')) return 'Ausschließen';
	return stage?.name || stage?.stage_name || 'Liste';
}

function _registration_xlsx_player_key(entry, player, player_index) {
	const player_id = player?.btp_id != null ? player.btp_id : player_index;
	return String(entry?.stage_entry_id || entry?.entry_id || 'entry') + ':' + String(player_id);
}

function _registration_xlsx_collect_candidates(tournament) {
	const candidates = [];
	for (const event of tournament.events?.events || []) {
		const event_norm = _registration_xlsx_norm(event.name);
		for (const stage of event.stages || []) {
			const stage_label = _registration_xlsx_stage_label(stage);
			const stage_norms = new Set([
				_registration_xlsx_norm(stage.name),
				_registration_xlsx_norm(stage.stage_name),
				_registration_xlsx_norm(stage_label),
			]);
			for (const entry of stage.entries || []) {
				for (const [player_index, player] of (entry?.team?.players || []).entries()) {
					candidates.push({
						key: _registration_xlsx_player_key(entry, player, player_index),
						event_norm,
						stage_norms,
						name_norm: _registration_xlsx_norm(player?.name || [player?.firstname, player?.lastname].filter(Boolean).join(' ')),
						date_of_birth: _registration_xlsx_text(player?.date_of_birth),
						club_norm: _registration_xlsx_norm(player?.club),
						member_id_norm: _registration_xlsx_norm(player?.member_id),
					});
				}
			}
		}
	}
	return candidates;
}

function _registration_xlsx_match_rows(tournament, rows) {
	const candidates = _registration_xlsx_collect_candidates(tournament);
	const by_registration_key = {};
	const unmatched = [];
	for (const row of rows) {
		const event_norm = _registration_xlsx_norm(row.event_name);
		const stage_norm = _registration_xlsx_norm(row.stage_name);
		const name_norm = _registration_xlsx_norm(row.player_name);
		const club_norm = _registration_xlsx_norm(row.club);
		const member_id_norm = _registration_xlsx_norm(row.member_id);
		const matching = candidates.filter((candidate) => {
			if (candidate.event_norm !== event_norm) return false;
			if (stage_norm && !candidate.stage_norms.has(stage_norm)) return false;
			if (member_id_norm && candidate.member_id_norm && candidate.member_id_norm === member_id_norm) return true;
			if (candidate.name_norm !== name_norm) return false;
			if (row.date_of_birth && candidate.date_of_birth && candidate.date_of_birth !== row.date_of_birth) return false;
			if (club_norm && candidate.club_norm && candidate.club_norm !== club_norm) return false;
			return true;
		});
		if (matching.length === 1) {
			by_registration_key[matching[0].key] = row;
		} else {
			unmatched.push({
				event_name: row.event_name,
				stage_name: row.stage_name,
				player_name: row.player_name,
				matches: matching.length,
			});
		}
	}
	return { by_registration_key, unmatched };
}

async function async_handle_registration_xlsx_upload(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'data_url', 'name'])) {
		return;
	}

	let tournament = await app.db.tournaments.findOne_async({ key: msg.tournament_key });
	if (!tournament) {
		return ws.respond(msg, { message: 'No tournament ' + msg.tournament_key });
	}
	const reset_ts = tournament.last_reset_ts;
	const m = /^data:([^;,]+)?(?:;base64)?,([A-Za-z0-9+/=]+)$/.exec(msg.data_url);
	if (!m) {
		return ws.respond(msg, { message: 'Invalid XLSX data URL' });
	}
	const buffer = Buffer.from(m[2], 'base64');
	let rows;
	try {
		rows = await registration_xlsx.parse(buffer, { tournament_key: msg.tournament_key });
	} catch (err) {
		return ws.respond(msg, { message: 'Could not read XLSX file: ' + err.message });
	}
	tournament = await app.db.tournaments.findOne_async({ key: msg.tournament_key });
	if (!tournament || tournament.last_reset_ts !== reset_ts) {
		return ws.respond(msg, { message: 'Tournament reset while reading XLSX; retry upload.' });
	}
	const matched = _registration_xlsx_match_rows(tournament, rows);
	const metadata = {
		file_name: String(msg.name || ''),
		uploaded_at: now_iso(app),
		row_count: rows.length,
		matched_count: Object.keys(matched.by_registration_key).length,
		unmatched_count: matched.unmatched.length,
		unmatched: matched.unmatched.slice(0, 25),
		by_registration_key: matched.by_registration_key,
	};

	await app.db.tournaments.update_async(
		{ key: msg.tournament_key },
		{ $set: { registration_xlsx_metadata: metadata } },
		{ returnUpdatedDocs: true }
	);
	notify_change(app, msg.tournament_key, 'registration_xlsx_metadata', { metadata });
	return ws.respond(msg, null, { metadata });
}

async function async_handle_registration_dbv_catalog(app, ws, msg) {
	try {
		const versions = await dbv_ranking.catalog(msg.family);
		return ws.respond(msg, null, { versions });
	} catch (err) {
		return ws.respond(msg, { message: err.message });
	}
}

async function async_handle_registration_dbv_import(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key', 'family', 'version'])) return;
	try {
		dbv_ranking.download_path(msg.family, msg.version);
		const tournament = await app.db.tournaments.findOne_async({ key: msg.tournament_key });
		if (!tournament) throw new Error('Turnier wurde nicht gefunden.');
		const events = tournament.events?.events || [];
		const event_keys = msg.event_keys === undefined ? events.filter(event => dbv_event_family(event) === msg.family).map(dbv_event_key) : msg.event_keys;
		if (!Array.isArray(event_keys) || !event_keys.length || event_keys.some(key =>
			typeof key !== 'string' || !/^[a-z0-9_-]+$/i.test(key) || !events.some(event => dbv_event_key(event) === key))) {
			throw new Error('Bitte gültige Konkurrenzen für den Import auswählen.');
		}
		const candidates = collect_dbv_candidates(tournament, msg.family, event_keys);
		if (!candidates.length) throw new Error('Keine passenden ' + msg.family.toUpperCase() + '-Meldungen vorhanden.');
		const metadata = await dbv_ranking.load(msg.family, msg.version, candidates);
		const current = await app.db.tournaments.findOne_async({ key: msg.tournament_key });
		if (!current || current.last_reset_ts !== tournament.last_reset_ts ||
			JSON.stringify(collect_dbv_candidates(current, msg.family, event_keys)) !== JSON.stringify(candidates)) {
			throw new Error('Die Meldungen wurden während des Imports geändert. Bitte den Import erneut starten.');
		}
		metadata.imported_at = now_iso(app);
		const rankings = {}, patch = {};
		for (const key of new Set(event_keys)) {
			const keys = candidates.filter(candidate => candidate.event_key === key).map(candidate => candidate.key);
			const by_registration_key = Object.fromEntries(Object.entries(metadata.by_registration_key).filter(([key]) => keys.includes(key)));
			const unmatched = metadata.unmatched.filter(item => item.event_key === key);
			const source = {
				...metadata,
				event_key: key,
				event_name: events.find(event => dbv_event_key(event) === key).name,
				by_registration_key, unmatched,
				candidate_count: keys.length,
				matched_count: keys.length - unmatched.length,
				unmatched_count: unmatched.length,
			};
			rankings['event_' + key] = source;
			patch['registration_dbv_rankings.event_' + key] = source;
		}
		const [count] = await app.db.tournaments.update_async({
			key: msg.tournament_key,
			last_reset_ts: tournament.last_reset_ts === undefined ? { $exists: false } : tournament.last_reset_ts,
		}, { $set: patch }, {});
		if (!count) throw new Error('Das Turnier wurde während des Imports zurückgesetzt. Bitte erneut importieren.');
		notify_change(app, msg.tournament_key, 'registration_dbv_rankings', { rankings });
		return ws.respond(msg, null, { rankings });
	} catch (err) {
		return ws.respond(msg, { message: err.message });
	}
}

const all_admins = [];
function _notify_queue_hang(payload) {
	for (const admin_ws of all_admins) {
		if (admin_ws.performance_probe) continue;
		admin_ws.sendmsg({
			type: 'change',
			tournament_key: admin_ws.last_tournament_key || 'default',
			ctype: 'queue_hang_warning',
			val: payload,
		});
	}
}
const notification_announcement_types = new Set([
	'match_preparation_call',
	'match_called_on_court',
	'begin_to_play_call',
	'second_call_tabletoperator',
	'second_preparation_call_tabletoperator',
	'second_call_umpire',
	'second_preparation_call_umpire',
	'second_call_servicejudge',
	'second_preparation_call_servicejudge',
	'second_call_team_one',
	'second_preparation_call_team_one',
	'second_call_team_two',
	'second_preparation_call_team_two',
	'match_no_match_announcement',
	'free_announce',
]);
function prepare_event_notification(tournament_key, value) {
	return require('./admin_response/event_updates').precompute(value, all_admins, tournament_key);
}

let notification_dependencies;
function notify_change(app, tournament_key, ctype, val) {
	const dependencies = notification_dependencies ||= { effects:require('./btp_sync_effects'), protocol:require('./match_protocol'), profile:require('./offload/profile'), outbox:require('./admin_response/outbox') };

	const effects = dependencies.effects;
	if (app?._btp_sync_effects) {
		const value = effects.copy(val);
		effects.capture(app, real_app => notify_change(real_app, tournament_key, ctype, value), {
			notification: { tournament_key, ctype, value },
		});
		return;
	}
	if (ctype === 'display_status_changed' || ctype === 'delete_display' || ctype === 'display_render_stats') {
		require('./monitor_feed').changed(app, tournament_key);
	}
	let payload = val;
	app.speech?.changed(tournament_key, ctype, val);
	require('./registration_feed').changed(app,tournament_key,ctype);
	require('./hall_feed').changed(app,tournament_key,ctype,val);

	if (payload && typeof payload === 'object' && notification_announcement_types.has(ctype) && payload._announcement_ts == null) {
		payload = {
			...payload,
			_announcement_ts: now_ms(app),
		};
	}
	payload = dependencies.protocol.identify_announcement(ctype, payload);
	if (ctype === 'match_preparation_call' && payload && typeof payload === 'object') {
		debug_flags.log(app, payload.match?.tournament_key || payload.match?.setup?.tournament_key || null, '[bts] debug:match_preparation_call_sent', {
			match_id: payload.match__id || payload.match?._id || null,
			match_num: payload.match?.setup?.match_num ?? null,
			admin_count: all_admins.length,
			announcement_ts: payload._announcement_ts || null,
			state: payload.match?.setup?.state || null,
			highlight: payload.match?.setup?.highlight || 0,
			location_id: payload.match?.setup?.location_id || null,
		});
	}
	if ((ctype === 'match_called_on_court' || ctype === 'court_current_match') && payload && typeof payload === 'object') {
		const match = payload.match || payload;
		debug_flags.log(app, tournament_key, '[bts] debug:admin_notify_call_state', {
			tournament_key,
			ctype,
			admin_count: all_admins.length,
			match_id: payload.match__id || match?._id || null,
			match_num: match?.setup?.match_num ?? null,
			court_id: match?.setup?.court_id || payload.court_id || null,
			state: match?.setup?.state || null,
			now_on_court: match?.setup?.now_on_court ?? null,
		});
	}
	if (ctype === 'score') {
		debug_flags.log(app, tournament_key, '[bts] debug:admin_notify_score', {
			tournament_key,
			admin_count: all_admins.length,
			match_id: payload?.match_id || null,
			court_id: payload?.court_id || null,
			score: payload?.network_score || null,
			now_on_court: payload?.now_on_court,
		});
	}
	const message = { type: 'change', tournament_key, ctype, val: payload };
	const event_delivery = ctype === 'update_btp_events' ? require('./admin_response/event_updates').prepare(payload)
		: ctype === 'call_status_changed' ? require('./admin_response/call_status').prepare(payload) : null;
	const event_packets = event_delivery ? new Map() : null;
	const shared_enabled = dependencies.profile.enabled('admin_broadcast_shared');
	let packet;
	for (const admin_ws of all_admins) {
		if (admin_ws.performance_probe) continue;
		const client_value = event_delivery ? event_delivery(admin_ws, tournament_key) : payload;
		if (client_value === null) continue;
		const outbound = client_value === payload ? message : { ...message, val: client_value };
		if (shared_enabled && admin_ws.send_broadcast) {
			if (event_packets) {
				if (!event_packets.has(client_value)) event_packets.set(client_value, dependencies.outbox.prepare_broadcast(outbound));
				admin_ws.send_broadcast(event_packets.get(client_value));
			} else {
				packet ||= dependencies.outbox.prepare_broadcast(outbound);
				admin_ws.send_broadcast(packet);
			}
		} else admin_ws.sendmsg({ ...outbound });
	}
}

function handle_fetch_allscoresheets_data(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key'])) {
		return;
	}

	const tournament_key = msg.tournament_key;
	app.db.matches.find({
		tournament_key,
	}, function(err, all_matches) {
		if (err) {
			return ws.respond(msg, err);
		}
		const interesting_matches = all_matches.filter(
			m => (m.presses && (m.presses.length > 0)) || !!m.scoresheet_notes,
		);

		return ws.respond(msg, null, {
			matches: interesting_matches,
		});
	});
}

function handle_debug_queue_stats(app, ws, msg) {
	ws.respond(msg, null, {
		queue: update_queue.stats(),
		connection_id: require('./admin_response/outbox').connection_id(ws),
		server_time: Date.now(),
	});
}

function handle_debug_performance_stats(app, ws, msg) {
	if (msg.probe === true) ws.performance_probe = true;
	if (msg.trace === true) require('./performance/traces').enable();
	(ws.respond_background || ws.respond).call(ws, msg, null, {
		performance: require('./performance/monitor').snapshot(app, all_admins, msg.tournament_key, msg.trace_cursor),
	});
}

function on_connect(app, ws) {
	all_admins.push(ws);
	update_queue.instance().set_hang_reporter(_notify_queue_hang);
}

function handle_speech_health_subscribe(app, ws, msg) {
	ws.speech_health_subscribed = true;
	app.speech?.health?.send(ws);
	ws.respond(msg, null, { speech_health_supported: !!app.speech?.health });
}

function handle_service_status(app, ws, msg) {
	if (!_require_msg(ws, msg, ['tournament_key'])) return;
	const selected = app.speech?.prefetch?.settings?.(msg.tournament_key);
	ws.respond(msg, null, { services: {
		btp: btp_manager.get_status(msg.tournament_key),
		ticker: ticker_manager.get_status(msg.tournament_key),
		speech: {enabled:false, ...app.speech?.broker?.public_config?.(selected?.voice), ...selected},
		speech_health: app.speech?.health?.snapshot() || {state:'ok', issues:[]},
	} });
}

function handle_audio_device_register(app, ws, msg) {
	require('./audio_devices')(app).register(ws, msg).then(value => ws.respond(msg, null, value), error => ws.respond(msg, error));
}

function handle_audio_device_edit(app, ws, msg) {
	require('./audio_devices')(app).edit(msg).then(value => ws.respond(msg, null, value), error => ws.respond(msg, error));
}

function on_close(app, ws) {
	require('./call_status').release(app, ws);
	require('./audio_devices').release(app, ws);
	require('./emergency_audio').release(app, ws);
	if (! utils.remove(all_admins, ws)) {
		serror.silent('Removing admin ws, but it was not connected!?');
	}
}

async function async_handle_tournament_logo_list(app, ws, msg) {
	try {
		if (typeof msg.tournament_key !== 'string' || !msg.tournament_key || !await app.db.tournaments.findOne_async({key:msg.tournament_key})) throw new Error('Das Turnier wurde nicht gefunden.');
		ws.respond(msg, null, {logos:await logo_library.list(app.db)});
	} catch (error) {ws.respond(msg, {message:error.message});}
}

async function async_handle_tournament_select_logo(app, ws, msg) {
	try {
		const props = await logo_library.select(app.db, msg.tournament_key, msg.logo_id);
		notify_change(app, msg.tournament_key, 'logo_changed', props);
		require('./bupws_v2').refresh_tournament(app, msg.tournament_key).catch(error => console.error('[bup v2] logo refresh failed', error));
		ws.respond(msg, null, props);
	} catch (error) {ws.respond(msg, {message:error.message});}
}

async function async_handle_tournament_upload_logo(app, ws, msg) {
	try {
		if (!_require_msg(ws, msg, ['tournament_key', 'data_url', 'name'])) {
			return;
		}

		const tournament = await app.db.tournaments.findOne_async({
			key: msg.tournament_key,
		});
		if (!tournament) {
			ws.respond(msg, {message: `Could not find tournament ${msg.tournament_key}`});
			return;
		}

		const m = /^data:(image\/[a-z+]+)(?:;base64)?,([A-Za-z0-9+/=]+)$/.exec(msg.data_url);
		if (!m) {
			ws.respond(msg, {message: `Invalid base64 URI, starts with ${msg.data_url.slice(0, 80)}`});
			return;
		}
		const mime_type = m[1];
		const logo_b64 = m[2];

		const ext = {
			'image/gif': 'gif',
			'image/png': 'png',
			'image/jpeg': 'jpg',
			'image/svg+xml': 'svg',
			'image/webp': 'webp',
		}[mime_type];
		if (!ext) {
			ws.respond(msg, {message: `Unsupported mime type ${mime_type}`});
			return;
		}

		const buf = Buffer.from(logo_b64, 'base64');
		const logo_id = await logo_library.save(buf, ext, msg.name);
		const logo_name = msg.name;

		const [_, updated_tournament] = await app.db.tournaments.update_async( // eslint-disable-line no-unused-vars
			{key: msg.tournament_key},
			{$set: {logo_id, logo_name}},
			{returnUpdatedDocs: true});
		notify_change(app, msg.tournament_key, 'logo_changed', {logo_id, logo_name});
		require('./bupws_v2').refresh_tournament(app, msg.tournament_key).catch((refresh_err) => {
			console.error('[bup v2] logo refresh failed', refresh_err);
		});

		return ws.respond(msg, null, {});
	} catch (error) {ws.respond(msg, {message:'Das Logo konnte nicht hochgeladen werden. Bitte erneut versuchen.'});}
}

async function async_handle_tournament_upload_location_logo(app, ws, msg) {
	try {
		if (!_require_msg(ws, msg, ['tournament_key', 'data_url', 'name', 'location_id'])) {
			return;
		}

		const tournament = await app.db.tournaments.findOne_async({
			key: msg.tournament_key,
		});
		if (!tournament) {
			ws.respond(msg, {message: `Could not find tournament ${msg.tournament_key}`});
			return;
		}

		const m = /^data:(image\/[a-z+]+)(?:;base64)?,([A-Za-z0-9+/=]+)$/.exec(msg.data_url);
		if (!m) {
			ws.respond(msg, {message: `Invalid base64 URI, starts with ${msg.data_url.slice(0, 80)}`});
			return;
		}
		const mime_type = m[1];
		const logo_b64 = m[2];

		const ext = {
			'image/gif': 'gif',
			'image/png': 'png',
			'image/jpeg': 'jpg',
			'image/svg+xml': 'svg',
			'image/webp': 'webp',
		}[mime_type];
		if (!ext) {
			ws.respond(msg, {message: `Unsupported mime type ${mime_type}`});
			return;
		}

		const buf = Buffer.from(logo_b64, 'base64');
		const logo_id = await logo_library.save(buf, ext, msg.name);
		const logo_name = msg.name;
		const location_id = msg.location_id;
		const tournament_key = msg.tournament_key

		const [_, updated_tournament] = await app.db.locations.update_async( // eslint-disable-line no-unused-vars
			{tournament_key, _id: location_id},
			{$set: {logo_id, logo_name}},
			{returnUpdatedDocs: true});
		notify_change(app, msg.tournament_key, 'location_logo_changed', {location_id, logo_id, logo_name});

		return ws.respond(msg, null, {});
	} catch (error) {ws.respond(msg, {message:'Das Logo konnte nicht hochgeladen werden. Bitte erneut versuchen.'});}
}

module.exports = {
	registration_accounting_document_number: _registration_accounting_document_number,
	handle_notebook_battery: require('./monitor_feed').reportBattery,
	handle_diagnostics_snapshot: require('./diagnostics').handle,
	handle_diagnostics_logs: require('./diagnostics').handle,
	handle_diagnostics_reload: require('./diagnostics').handle,
	handle_diagnostics_cancel: require('./diagnostics').handle,
	handle_diagnostics_verbose: require('./diagnostics').handle,
	handle_speech_connection_get: require('./speech/connection_settings').handle,
	handle_speech_connection_save: require('./speech/connection_settings').handle,
	handle_speech_connection_test: require('./speech/connection_settings').handle,
	handle_speech_prepare: require('./speech').handle,
	handle_speech_resolve: require('./speech').handle,
	handle_speech_status: require('./speech').handle,
	handle_speech_queue: require('./speech').handle,
	handle_speech_inventory: require('./speech').handle,
	handle_speech_planning: require('./speech').handle,
	handle_speech_games: require('./speech').handle,
	handle_speech_helpers: require('./speech').handle,
	handle_speech_helper_bundle: require('./speech').handle,
	handle_speech_helper_test: require('./speech').handle,
	handle_speech_helper_control: require('./speech').handle,
	handle_speech_health_subscribe,
	handle_service_status,
	handle_edit_display_setting,
	handle_create_display_setting,
	async_handle_delete_display_setting,
	async_handle_match_delete,
	async_handle_tournament_upload_logo,
	async_handle_tournament_logo_list,
	async_handle_tournament_select_logo,
	async_handle_tournament_upload_location_logo,
	handle_begin_to_play_call,
	handle_certificate_export_mark,
	handle_certificate_export_reset,
	handle_announce_match_manually,
	handle_btp_fetch,
	handle_confirm_match_finished,
	handle_match_reopen,
	handle_match_btp_correction,
	handle_normalization_add,
	handle_normalization_remove,
	handle_advertisement_add,
	handle_advertisement_remove,
	handle_tabletoperator_add,
	handle_tabletoperator_move_up,
	handle_tabletoperator_move_down,
	handle_tabletoperator_remove,
	handle_debug_queue_stats,
	handle_debug_performance_stats,
	handle_fetch_allscoresheets_data,
	handle_clock_get,
	handle_clock_set,
	handle_create_tournament,
	handle_tournament_reset,
	handle_maintenance_reset,
	handle_debug_random_results,
	handle_player_pause_reset,
	handle_court_assignments_reset,
	handle_courts_add,
	handle_court_edit,
	handle_location_changed,
	handle_match_add,
	handle_match_edit,
	handle_match_remarks_save: require('./match_remarks').handle_save,
	handle_match_call_on_court,
	handle_match_preparation_call,
	async_handle_preparation_selection_get,
	async_handle_preparation_selection_execute,
	handle_match_player_check_in,
	handle_match_participant_check_in,
	handle_registration_player_status,
	handle_registration_player_status_reset,
	handle_registration_player_comment,
	handle_registration_player_comment_read,
	handle_registration_stage_comment,
	handle_registration_stage_comment_read,
	handle_registration_open_event,
	handle_registration_accounting_entry,
	handle_registration_accounting_income,
	handle_registration_accounting_checkout_prepare,
	handle_registration_accounting_checkout_preview,
	handle_registration_accounting_checkout,
	registration_accounting_checkout_entry: _registration_accounting_entry_payload,
	registration_accounting_checkout_document: _registration_accounting_document_payload,
	handle_registration_accounting_entry_update,
	handle_registration_accounting_entry_remove,
	handle_registration_payment_cancel,
	handle_registration_payment_buyer,
	handle_registration_payment_adjust,
	handle_registration_accounting_document,
	handle_registration_accounting_document_cancel,
	handle_registration_accounting_item,
	handle_registration_accounting_item_update,
	handle_registration_accounting_item_remove,
	async_handle_registration_xlsx_upload,
	async_handle_registration_dbv_catalog,
	async_handle_registration_dbv_import,
	handle_ticker_pushall,
	handle_ticker_reset,
	handle_free_announce,
	handle_emergency_announce,
	handle_emergency_audio_subscribe,
	handle_emergency_audio_release,
	handle_audio_device_register,
	handle_audio_device_edit,
	handle_official_list_move,
	handle_official_edit,
	handle_official_roles_edit,
	handle_add_officials_to_match,
	handle_add_service_judge_to_match,
	assign_next_umpire_to_match,
	assign_next_service_judge_to_match,
	_assign_next_umpire_to_match,
	_assign_next_service_judge_to_match,
	handle_assign_official_to_match,
	handle_assign_official_to_preparation_match,
	handle_remove_official_from_match,
	handle_remove_official_from_preparation_match,
	handle_second_call_umpire,
	handle_second_preparation_call_umpire,
	handle_second_call_servicejudge,
	handle_second_preparation_call_servicejudge,
	handle_second_call_tabletoperator,
	handle_second_preparation_call_tabletoperator,
	handle_second_call_team_one,
	handle_second_call_team_two,
	handle_second_preparation_call_team_one,
	handle_second_preparation_call_team_two,
	handle_tournament_get,
	handle_match_history_get: require('./admin_match_data').handle_match_history_get,
	handle_match_protocol_get: require('./match_protocol').handle_get,
	handle_match_protocol_playback: require('./match_protocol').handle_playback,
	handle_tournament_list,
	handle_tournament_edit_prop,
	handle_tournament_edit_scoring_format,
	handle_tournament_edit_props,
	handle_tournament_edit_logo,
	handle_display_delete,
	handle_display_reset,
	async_handle_set_display_location,
	handle_relocate_display,
	handle_change_display_mode,
	cascade_no_match_for_future_player_matches,
	clear_no_match_cascade_for_source_match,
	notify_cascaded_no_match_announcements,
	prepare_event_notification,
	notify_change,
	generate_tournament_web_url,
	on_close,
	on_connect,
	_build_match_edit_official_sync_meta,
	_collect_dependent_official_releases,
	_remove_official_from_setup,
	_release_tabletoperator_player_flags,
	reset_tournament_to_empty_default,
};
