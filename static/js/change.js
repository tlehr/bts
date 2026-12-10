/* global btsSettingsWorkspace, btsSpeechService, cleitstand, current_view */
var change = (function() {

	function default_handler(rerender, special_funcs) {
		return function(c) {
			if (c) {
				c._bts_default_handler_seen = true;
			}
			default_handler_func(rerender, special_funcs, c);
			if (typeof cleitstand !== 'undefined' && ['match_edit','match_add','match_delete','match_preparation_call','court_current_match','courts_changed','court_changed',
				'tabletoperator_add','tabletoperator_removed','update_player_status','umpires_changed','umpire_updated','official_edit','update_btp_settings','score'].includes(c.ctype)) {
				cleitstand.refreshCourtAssignment?.();
			}
			if (typeof cleitstand !== 'undefined' && !['call_status_changed','display_status_changed','display_render_stats','display_wait_for_done','display_is_done','speech_cache_changed','match_protocol_event','btp_status','ticker_status','bts_status'].includes(c.ctype)) {
				const scoped = ['score','match_edit','match_add','match_delete','match_preparation_call','match_called_on_court','court_current_match','update_player_status'].includes(c.ctype);
				const id = c.val?.match__id ?? c.val?.match_id ?? c.val?.match?._id;
				cleitstand.refreshCallStatus?.(scoped && id != null ? new Set([String(id)]) : undefined);
			}
		};
	}

	// Match the battery card's actual membership, including profile precedence.
	function visible_tablet(display) {
		if (!display?.online || display.client_id == null || String(display.client_id) === 'deleted') return false;
		const profiles = curt.displaysettings || [];let profile;
		for (let index = profiles.length - 1; index >= 0; index--) if (String(profiles[index].id) === String(display.displaysetting_id)) { profile = profiles[index];break; }
		return (profile?.devicemode || display.panel_devicemode) === 'umpire';
	}

	function apply_score_patch(c) {
		const score_match = change_score(c.val);
		const debug_enabled = typeof window !== 'undefined' && window.curt && window.curt.bts_debug_output_enabled === true;
		if (score_match && typeof cmatch !== 'undefined' && cmatch && typeof cmatch.update_match_score === 'function') {
			c._bts_score_patch_applied = true;
			cmatch.update_match_score(score_match);
		} else if (debug_enabled) {
			console.log('[bts admin] score change direct patch skipped', {
				event_match_id: c && c.val && c.val.match_id,
				has_match: !!score_match,
				has_cmatch: typeof cmatch !== 'undefined' && !!cmatch,
				has_update_match_score: typeof cmatch !== 'undefined' && cmatch && typeof cmatch.update_match_score === 'function',
			});
		}
	}

	function _announcement_claim_key(change_obj, fallback_kind) {
		if (!change_obj || !change_obj.val) {
			return `${fallback_kind}:na`;
		}
		if (change_obj.val._announcement_claim_key) {
			return change_obj.val._announcement_claim_key;
		}
		const ts = change_obj.val._announcement_ts || 'na';
		const match_id =
			change_obj.val.match__id ||
			change_obj.val._id ||
			change_obj.val.btp_id ||
			(change_obj.val.match && change_obj.val.match._id) ||
			(change_obj.val.setup && (change_obj.val.setup._match_id || change_obj.val.setup.btp_id)) ||
			'unknown';
		return `${fallback_kind}:${match_id}:${ts}`;
	}

	function _attach_setup_announcement_claim(change_obj, fallback_kind) {
		if (!change_obj || !change_obj.val || !change_obj.val.setup) {
			return;
		}
		change_obj.val.setup._announcement_claim_key = _announcement_claim_key(change_obj, fallback_kind);
		change_obj.val.setup._match_id =
			change_obj.val.match__id ||
			change_obj.val._id ||
			change_obj.val.btp_id ||
			change_obj.val.setup._match_id;
	}

	function _handle_announcement_event(kind, payload, announce_fn) {
		if (ctournament && typeof ctournament.handle_view_announcement === 'function') {
			const handled = ctournament.handle_view_announcement(kind, payload);
			if (handled) {
				return;
			}
		}
		announce_fn();
	}

	function _apply_tournament_field_change(field, value) {
		curt[field] = value;

		if (field === 'name') {
			uiu.qsEach('.ct_name', function(el) {
				if (el.tagName.toUpperCase() === 'INPUT') {
					el.value = value || '';
				} else {
					uiu.text(el, value || '');
				}
			});
		}

		uiu.qsEach('input[name="' + field + '"]', function(el) {
			if (el.type === 'checkbox') {
				el.checked = !!value;
			} else if (el.btsDuration) {
				if (el !== document.activeElement) el.btsDuration.restore(value);
			} else {
				el.value = value ?? '';
			}
		});
		uiu.qsEach('select[name="' + field + '"]', function(el) {
			el.value = value ?? (field === 'btp_timezone' ? 'system' : '');
			if (typeof btsSettingsWorkspace !== 'undefined') btsSettingsWorkspace.refreshDropdown(el);
		});
	}

	function _after_tournament_field_change(field, value, change_obj) {
		if (['announcement_speech_mode', 'announcement_speech_voice'].includes(field) && typeof btsSpeechService !== 'undefined') {
			btsSpeechService.settingsChanged();
		}
		const preparation_selection_live_fields = new Set([
				'call_preparation_matches_automatically_enabled',
				'preparation_successor_rally_count',
				'preparation_call_min_gap_seconds',
				'preparation_call_player_pause_expired_enabled',
			'preparation_call_debug_output_enabled',
			'preparation_call_debug_icons_enabled',
			'preparation_call_technical_officials_available_enabled',
			'preparation_call_no_player_waiting_as_tabletoperator_enabled',
			'preparation_call_no_player_active_as_tabletoperator_enabled',
			'preparation_call_time_limit_before_scheduled_enabled',
			'preparation_call_time_limit_before_scheduled_minutes',
			'preparation_call_block_ahead_limit_enabled',
			'preparation_call_block_ahead_limit',
			'preparation_call_time_ahead_of_frontier_enabled',
			'preparation_call_time_ahead_of_frontier_minutes',
			'preparation_call_matches_ahead_of_frontier_enabled',
			'preparation_call_matches_ahead_of_frontier_limit',
		]);

		if (current_view === 'edit') {
			ctournament.update_edit_dependencies();
		}
		if (field === 'displaysettings_general' || field === 'displaysettings_general_tablet') {
			ctournament.update_general_displaysettings(change_obj);
		}
		if (field === 'language') {
			if (value && value !== 'auto') {
				ci18n.switch_language(value);
			}
			ctournament.refresh_current_view();
		}
		if (field === 'tabletoperator_enabled' && current_view !== 'edit') {
			ctournament.refresh_current_view();
		}
		if (
			[
				'accounting_entry_fee_mode',
				'accounting_invoice_treatment',
				'accounting_letterhead_first_pdf',
				'accounting_letterhead_follow_pdf',
				'accounting_letterhead_first_page_number_enabled',
				'accounting_letterhead_layout',
			].includes(field) &&
			current_view === 'accounting'
		) {
			ctournament.refresh_current_view();
		}
		if (field === 'preparation_call_debug_icons_enabled' && current_view === 'show') {
			cmatch.refresh_unassigned_preparation_context();
		}
		if (field === 'preparation_call_debug_output_enabled' && current_view === 'show') {
			uiu.qsEach('.unassigned_container', function(unassigned_container) {
				cmatch.render_unassigned(unassigned_container);
			});
		}
		if (['official_rotation_mode', 'official_rotation_selected_mode'].includes(field) && ['edit', 'show'].includes(current_view)) {
			ctournament.update_officials();
		}
		if (['btp_enabled', 'ticker_enabled'].includes(field)) {
			if (current_view === 'show') {
				ctournament.update_metadata_settings();
			}
		}
		if ([
			'automation_enabled',
			'official_rotation_mode',
			'call_preparation_matches_automatically_enabled',
			'call_next_possible_scheduled_match_in_preparation',
			'tabletoperator_enabled',
		].includes(field) && current_view === 'show') {
			ctournament.update_show_automation_controls();
		}
		if (preparation_selection_live_fields.has(field)
			&& ctournament
			&& typeof ctournament.request_location_preparation_selections === 'function') {
			ctournament.request_location_preparation_selections();
		}
	}

	function _official_pause_target_field(list_name) {
		if (list_name === 'umpire_pause') {
			return 'umpire_manual_pause';
		}
		if (list_name === 'service_judge_pause') {
			return 'service_judge_manual_pause';
		}
		return list_name;
	}

	function _add_match_id_alias(ids, id) {
		if (id === undefined || id === null || id === '') {
			return;
		}
		const value = String(id);
		ids.add(value);
		if (value.startsWith('bts_btp_')) {
			ids.add(value.substring(4));
		}
		else if (value.startsWith('btp_')) {
			ids.add('bts_' + value);
		}
	}

	function _match_id_aliases(match_id) {
		const ids = new Set();
		_add_match_id_alias(ids, match_id);
		return ids;
	}

	function _match_matches_id(match, match_id) {
		if (!match) {
			return false;
		}
		const target_ids = _match_id_aliases(match_id);
		const match_ids = new Set();
		_add_match_id_alias(match_ids, match._id);
		_add_match_id_alias(match_ids, match.match_id);
		_add_match_id_alias(match_ids, match.btp_match_id);
		if (match && Array.isArray(match.btp_match_ids)) {
			match.btp_match_ids.forEach((entry) => {
				if (!entry) return;
				_add_match_id_alias(match_ids, entry.planning);
				_add_match_id_alias(match_ids, entry.match_id);
				_add_match_id_alias(match_ids, entry.id);
			});
		}
		for (const id of match_ids) {
			if (target_ids.has(id)) {
				return true;
			}
		}
		return false;
	}

	function change_score(cval) {
		const match_id = cval.match_id;

		// Find the match
		const m = utils.find(curt.matches, m => _match_matches_id(m, match_id));
		if (!m) {
			cerror.silent('Cannot find match to update score, ID: ' + JSON.stringify(match_id));
			return null;
		}

		m.network_score = cval.network_score;
		m.presses = cval.presses;
		delete m.presses_deferred;
		m.team1_won = cval.team1_won;
		if (cval.shuttle_count !== undefined) {
			m.shuttle_count = cval.shuttle_count;
		}
		if ('score_status' in cval) {
			m.score_status = cval.score_status;
		}
		if ('forward_loser' in cval) {
			m.forward_loser = cval.forward_loser;
		}
		if ('score_status_network_score' in cval) {
			m.score_status_network_score = cval.score_status_network_score;
		}
		if (cval.end_ts !== undefined) {
			m.end_ts = cval.end_ts;
		}
		if ('duration_ms' in cval) m.duration_ms = cval.duration_ms;
		if (!m.setup) {
			m.setup = {};
		}
		if (cval.state !== undefined) m.setup.state = cval.state;
		if (cval.btp_winner !== undefined) m.btp_winner = cval.btp_winner;
		if (cval.court_id !== undefined) {
			m.setup.court_id = cval.court_id;
		}
		if (cval.now_on_court !== undefined) {
			m.setup.now_on_court = cval.now_on_court;
		}
		for (const field of ['needs_preparation_successor', 'needs_preparation_successor_ts']) {
			if (field in cval) m.setup[field] = cval[field];
			else delete m.setup[field];
		}
		return m;
	}

	function apply_umpires_changed(update, deps) {
		const helper = (typeof change_helpers !== 'undefined' && change_helpers && change_helpers.apply_umpires_changed)
			? change_helpers.apply_umpires_changed
			: null;
		const resolved_deps = deps || {
			curt_ref: curt,
			uiu_ref: uiu,
			cmatch_ref: cmatch,
			current_view_ref: current_view,
			cumpires_ref: cumpires,
			ctournament_ref: ctournament
		};
		if (helper) {
			helper(update, resolved_deps);
			return;
		}
		resolved_deps.curt_ref.umpires = (update.all_umpires || []).map((official) => {
			if (resolved_deps.ctournament_ref && typeof resolved_deps.ctournament_ref.apply_pending_official_role_override === 'function') {
				return resolved_deps.ctournament_ref.apply_pending_official_role_override(official);
			}
			return official;
		});
		resolved_deps.uiu_ref.qsEach('select[name="umpire_name"]', function(select) {
			resolved_deps.cmatch_ref.render_umpire_options(select, select.value);
		});
		if(resolved_deps.current_view_ref === 'show') {
			resolved_deps.cumpires_ref.ui_status(resolved_deps.uiu_ref.qs('.umpire_container'));
		}
		resolved_deps.ctournament_ref.update_officials();
	}

	function default_handler_func(rerender, special_funcs, c) {
		if (special_funcs && special_funcs[c.ctype]) {
			special_funcs[c.ctype](c);
			return;
		}

		switch (c.ctype) {
		case 'call_status_changed':
			ctournament.apply_call_status(c.val, c.tournament_key);
			break;
		case 'speech_cache_changed':
			window.dispatchEvent(new CustomEvent('bts-speech-cache-changed'));
			break;
		case 'free_announce':
			_handle_announcement_event('free_announce', c.val, () => {
				if (!(window.localStorage.getItem('enable_free_announcements') === 'true')) {
					return;
				}
				announce([c.val.text], false, _announcement_claim_key(c, 'free_announce'), { speechMode: c.val.speech_mode });
			});
			break;
		case 'emergency_announce': {
			const changed = !!curt.enable_emergency !== c.val;
			curt.enable_emergency = c.val;
			// Playback starts only on the server-selected page for this host.
			// Always stop, including in registration and self-check-in views.
			if (!c.val) emergency_announce(false);
			if (current_view === 'show'){
				ctournament.update_emergency_btn()
			}
			if (changed && curt.enable_emergency) {
				cerror.silent('Evakuierungsdurchsage wird gestartet!');
			} else if (changed) {
				cerror.silent('Evakuierungsdurchsage wurde gestoppt');
			}
			break;
		}
			case 'props': {
				for (const [field, value] of Object.entries(c.val)) {
					_apply_tournament_field_change(field, value);
				}

				if (c.val.scoring_formats) {
					ctournament.close_scoring_format_dialog_if_open(undefined, 'tournament:edit:scoring_formats:dialog_closed_external_change');
					ctournament.update_scoring_formats();
					ctournament.update_stages_scoring_formats();
				}
				for (const [field, value] of Object.entries(c.val)) {
					_after_tournament_field_change(field, value, c);
				}
				break;
			}
			case 'prop_changed': {
				const field = c.val.field;
				_apply_tournament_field_change(field, c.val.value);
				_after_tournament_field_change(field, c.val.value, c);
				break;
			}
			case 'clock_changed':
				curt.test_clock = c.val.clock;
				if (ctournament && typeof ctournament.update_test_clock_controls === 'function') {
					ctournament.update_test_clock_controls();
				}
				break;
			case 'logo_changed':
			if(c.val.logo_background_color != undefined) {
				curt.logo_background_color = c.val.logo_background_color;
			}
			if(c.val.logo_foreground_color != undefined) {
				curt.logo_foreground_color = c.val.logo_foreground_color;
			}
			if(c.val.logo_id != undefined) {
				curt.logo_id = c.val.logo_id;
			}
			if(c.val.logo_name != undefined) {
				curt.logo_name = c.val.logo_name;
			}
			ctournament.update_logo();
			break;
		case 'court_current_match':
			if (current_view === 'show' && ctournament && typeof ctournament.update_location_preparation_need_labels === 'function') {
				ctournament.update_location_preparation_need_labels();
			}
			break;
		case 'tabletoperator_add':
			//nothing to do here
			break;
		case 'tabletoperator_moved_up':
			//nothing todo here
			break;
		case 'tabletoperator_moved_down':
			//nothing todo here
			break;
		case 'tabletoperator_removed':
			//nothing todo here
			break;
		case 'match_edit':
			ctournament.update_match(c);
			ctournament.update_officials();
			if (current_view === 'show' && ctournament && typeof ctournament.update_location_preparation_need_labels === 'function') {
				ctournament.update_location_preparation_need_labels();
			}
			break;
		case 'match_add':
			const match_id = c.val.match__id;
			// Find the match
			const m = utils.find(curt.matches, m => m._id === match_id);
			if (!m) {
				ctournament.add_match(c);
				curt.matches.push(c.val.match);
				curt.matches = curt.matches.sort( (a, b) => cmatch.cmp_match_order(a, b));
			} else {
				ctournament.add_match(c);
			}
			if (current_view === 'show' && ctournament && typeof ctournament.update_location_preparation_need_labels === 'function') {
				ctournament.update_location_preparation_need_labels();
			}
			break;
		case 'match_delete':
			{
			const match_id = c.val.match__id;
			const deleted = utils.remove_cb(curt.matches, m => m._id === match_id);
			if (!deleted) {
				cerror.silent('Cannot find deleted match ' + match_id);
			}
			rerender();
			if (current_view === 'show' && ctournament && typeof ctournament.update_location_preparation_need_labels === 'function') {
				ctournament.update_location_preparation_need_labels();
			}
			}
			break;
		case 'courts_changed':
			curt.courts = c.val.all_courts;
			if (current_view === 'show' && ctournament && typeof ctournament.update_show_location_controls === 'function') {
				ctournament.update_show_location_controls();
			}
			if (current_view === 'edit' && ctournament && typeof ctournament.update_edit_locations_and_courts === 'function') {
				ctournament.update_edit_locations_and_courts();
			}
			rerender();
			if (current_view === 'show' && ctournament && typeof ctournament.update_location_preparation_need_labels === 'function') {
				ctournament.update_location_preparation_need_labels();
			}
			break;
		case 'court_changed': {
			const court = utils.find(curt.courts, court => court._id === c.val.court_id);
			if (!court) break;
			const fields = ['is_active','has_umpire','has_service_judge','match_id'].filter(field => Object.prototype.hasOwnProperty.call(c.val,field));
			if (fields.every(field => court[field] === c.val[field])) break;
			for (const field of fields) court[field] = c.val[field];
			ctournament.update_court(court);
			if (ctournament && typeof ctournament.update_officials === 'function') ctournament.update_officials();
			if (current_view === 'show' && ctournament && typeof ctournament.update_location_preparation_need_labels === 'function') ctournament.update_location_preparation_need_labels();
			break;
		}
		case 'locations_changed':
			curt.locations = c.val.all_locations;
			if (current_view === 'show' && ctournament && typeof ctournament.update_show_location_controls === 'function') {
				ctournament.update_show_location_controls();
			}
			if (current_view === 'edit' && ctournament && typeof ctournament.update_edit_locations_and_courts === 'function') {
				ctournament.update_edit_locations_and_courts();
			}
			rerender();
			break; 
		case 'location_changed':
			if (Array.isArray(c.val.all_locations)) {
				curt.locations = c.val.all_locations;
				if (current_view === 'show' && ctournament && typeof ctournament.update_show_location_controls === 'function') {
					ctournament.update_show_location_controls();
				}
				if (current_view === 'edit' && ctournament && typeof ctournament.update_edit_locations_and_courts === 'function') {
					ctournament.update_edit_locations_and_courts();
				}
				rerender();
				break;
			}
			const l = utils.find(curt.locations, l => l._id === c.val.location_id);
			if(l) {
				l.highlight = c.val.highlight;
				l.preparation_addition = c.val.preparation_addition;
				l.meetingpoint_announcement = c.val.meetingpoint_announcement;
			}
			ctournament.update_location(c.val.location_id, c.val.highlight, c.val.preparation_addition, c.val.meetingpoint_announcement);
			break;
		case 'location_highlight_changed':
			const old_location_highlight = c.val.old_location_highlight;
			const new_location_highlight = c.val.new_location_highlight;

			curt.matches.forEach((match) => {
				if(match.setup.highlight == old_location_highlight && match.setup.state === 'preparation'){
					match.setup.highlight = new_location_highlight;
					c.val = { match__id: match._id, match}
					ctournament.update_match(c);
					ctournament.update_upcoming_match(c);
				}
			});
			break;
		case 'location_logo_changed':
			const loc = utils.find(curt.locations, loc => loc._id === c.val.location_id);
			if(loc) {
				loc.logo_name = c.val.logo_name;
				loc.logo_id = c.val.logo_id;
			}
			if (loc) ctournament.update_location_logo(c.val.location_id, loc.logo_id, loc.logo_name);
			break;
		case 'match_preparation_call':
			if (c.val && c.val.match && c.val.match.setup) {
				c.val.match.setup._announcement_claim_key = _announcement_claim_key(c, 'match_preparation_call');
				c.val.match.setup._match_id = c.val.match__id;
			}
			if (current_view === 'show') {
				ctournament.update_match(c);
			} else {
				ctournament.update_upcoming_match(c);
			}
			if (current_view === 'show' && ctournament && typeof ctournament.update_location_preparation_need_labels === 'function') {
				ctournament.update_location_preparation_need_labels();
			}
			try {
				_handle_announcement_event('match_preparation_call', c.val, () => announcePreparationMatch(c.val.match.setup));
			} catch (err) {
				console.error('[bts admin] preparation announcement failed', {
					match_id: c.val && (c.val.match__id || (c.val.match && c.val.match._id)),
					err,
				});
				if (typeof cerror !== 'undefined' && cerror && typeof cerror.silent === 'function') {
					cerror.silent('Vorbereitungsdurchsage konnte nicht abgespielt werden: ' + (err && err.message ? err.message : err));
				}
			}
			break;
		case 'match_called_on_court':
			_attach_setup_announcement_claim(c, 'match_called_on_court');
			_handle_announcement_event('match_called_on_court', c.val, () => announceNewMatch(c.val.setup));
			break;
		case 'match_no_match_announcement':
			if (c.val && c.val.match && c.val.match.setup) {
				c.val.match.setup._announcement_claim_key = _announcement_claim_key(c, 'match_no_match_announcement');
				c.val.match.setup._match_id = c.val.match__id;
			}
			_handle_announcement_event('match_no_match_announcement', c.val, () => {
				announceNoMatchWin(c.val.match.setup, c.val.winning_team_index);
			});
			break;
		case 'begin_to_play_call':
			_attach_setup_announcement_claim(c, 'begin_to_play_call');
			_handle_announcement_event('begin_to_play_call', c.val, () => announceBeginnToPlay(c.val.setup));
			break;
		case 'second_call_tabletoperator':
			_attach_setup_announcement_claim(c, 'second_call_tabletoperator');
			_handle_announcement_event('second_call_tabletoperator', c.val, () => announceSecondCallTabletoperator(c.val.setup));
			break;
		case 'second_call_umpire':
			_attach_setup_announcement_claim(c, 'second_call_umpire');
			_handle_announcement_event('second_call_umpire', c.val, () => announceSecondCallUmpire(c.val.setup));
			break;
		case 'second_call_servicejudge':
			_attach_setup_announcement_claim(c, 'second_call_servicejudge');
			_handle_announcement_event('second_call_servicejudge', c.val, () => announceSecondCallServiceJudge(c.val.setup));
			break;
		case 'second_call_team_one':
			_attach_setup_announcement_claim(c, 'second_call_team_one');
			_handle_announcement_event('second_call_team_one', c.val, () => announceSecondCallTeamOne(c.val.setup));
			break;
		case 'second_call_team_two':
			_attach_setup_announcement_claim(c, 'second_call_team_two');
			_handle_announcement_event('second_call_team_two', c.val, () => announceSecondCallTeamTwo(c.val.setup));
			break;		
		case 'second_preparation_call_tabletoperator':
			_attach_setup_announcement_claim(c, 'second_preparation_call_tabletoperator');
			_handle_announcement_event('second_preparation_call_tabletoperator', c.val, () => announceSecondPreparationCallTabletoperator(c.val.setup));
			break;
		case 'second_preparation_call_umpire':
			_attach_setup_announcement_claim(c, 'second_preparation_call_umpire');
			_handle_announcement_event('second_preparation_call_umpire', c.val, () => announceSecondPreparationCallUmpire(c.val.setup));
			break;
		case 'second_preparation_call_servicejudge':
			_attach_setup_announcement_claim(c, 'second_preparation_call_servicejudge');
			_handle_announcement_event('second_preparation_call_servicejudge', c.val, () => announceSecondPreparationCallServiceJudge(c.val.setup));
			break;
		case 'second_preparation_call_team_one':
			_attach_setup_announcement_claim(c, 'second_preparation_call_team_one');
			_handle_announcement_event('second_preparation_call_team_one', c.val, () => announceSecondPreparationCallTeamOne(c.val.setup));
			break;
		case 'second_preparation_call_team_two':
			_attach_setup_announcement_claim(c, 'second_preparation_call_team_two');
			_handle_announcement_event('second_preparation_call_team_two', c.val, () => announceSecondPreparationCallTeamTwo(c.val.setup));
			break;
		case 'btp_status':
			ctournament.btp_status_changed(c);
			break;
		case 'ticker_status':
			ctournament.ticker_status_changed(c);
			break;
		case 'bts_status':
			ctournament.bts_status_changed(c);
			break;
		case 'queue_hang_warning':
			cerror.silent('BTS hängt in Aufgabe "' + c.val.task + '" seit ' + Math.round((c.val.runtime_ms || 0) / 1000) + 's.');
			break;
		case 'tournament_reset':
			if (c.val && c.val.tournament) {
				Object.assign(curt, c.val.tournament);
			}
			curt.matches = [];
			curt.tabletoperators = [];
			curt.logs = [];
			curt.courts = [];
			curt.locations = [];
			curt.umpires = [];
			curt.courts_by_id = {};
			curt.locations_by_id = {};
			delete curt.btp_payments;
			delete curt.accounting_entries;
			delete curt.accounting_items;
			delete curt.accounting_documents;
			if (ctournament && typeof ctournament.refresh_current_view === 'function') {
				ctournament.refresh_current_view();
			} else {
				rerender();
			}
			break;
		case 'court_assignments_reset': {
			const setups = new Map(c.val.matches.map(match => [match._id, match.setup]));
			for (const match of curt.matches) {
				if (setups.has(match._id)) match.setup = setups.get(match._id);
			}
			const courts = new Map(c.val.courts.map(court => [court._id, court]));
			curt.courts = curt.courts.map(court => courts.get(court._id) || court);
			curt.courts_by_id = Object.fromEntries(curt.courts.map(court => [court._id, court]));
			// Keep the settings form and its pending action/status intact.
			if (current_view !== 'edit') ctournament.refresh_current_view({matchListsOnly:true});
			break;
		}
		case 'player_checkin_reset':
			// Per-match status patches have already updated the local data. These
			// views own separate attendance cards; refresh them once per bulk reset.
			if (current_view === 'self_check_in' || current_view === 'registration_check') ctournament.refresh_current_view({matchListsOnly:true});
			break;
		case 'player_pause_reset':
			// The notification contains counts, not refreshed match snapshots.
			// Apply the same pause-field reset to the existing local participants.
			for (const match of curt.matches || []) for (const team of match.setup?.teams || []) for (const player of team.players || []) {
				if (!player) continue;
				delete player.last_time_on_court_ts;
				delete player.tablet_last_time_on_court_ts;
				delete player.tablet_break_until_ts;
				if (player.tablet_break_active !== undefined) player.tablet_break_active = false;
			}
			ctournament.refresh_player_pauses();
			break;
		case 'normalization_add':
			ctournament.add_normalization(c);
			break;
		case 'normalization_removed':
			ctournament.remove_normalization(c);
			break;
		case 'advertisement_add':
			ctournament.add_advertisement(c);
			break;
		case 'advertisement_removed':
			ctournament.remove_advertisement(c);
			break;
		case 'update_player_status':  {
			const cval = c.val;
			const id = cval.match__id;

			const m = utils.find(curt.matches, m => m._id === id);
			if (!m) {
				cerror.silent('Cannot find match to update player status, ID: ' + JSON.stringify(id));
				return;
			}

			const before = m.setup, after = cval.setup;
			const tablet_activity_changed = before.now_on_court !== after.now_on_court
				|| before.court_id !== after.court_id
				|| !utils.deep_equal(before.tabletoperators, after.tabletoperators);
			m.btp_winner = cval.btp_winner;
			m.setup = after;
			// Check-ins and pauses do not change the shared tablet allocation.
			cmatch.update_players(m, {invalidate:tablet_activity_changed});
			break;
		}
		case 'umpires_changed':
			apply_umpires_changed(c.val);
			break;
		case 'umpire_updated':
			const umpire = c.val;
			if (ctournament && typeof ctournament.apply_pending_official_role_override === 'function') {
				ctournament.apply_pending_official_role_override(umpire);
			}
			const u = utils.find(curt.umpires, m => m._id === umpire._id);
			if (u) {
				u.last_time_on_court_ts = umpire.last_time_on_court_ts;
				u.firstname = umpire.firstname;
				u.surname = umpire.surname;
				u.name = umpire.name;
				u.country = umpire.country;
				u.status = umpire.status;
				u.court_id = umpire.court_id;
				u.is_umpire = umpire.is_umpire;
				u.is_service_judge = umpire.is_service_judge;
				u.is_planed_as_umpire = umpire.is_planed_as_umpire;
				u.is_planed_as_service_judge = umpire.is_planed_as_service_judge;
				u.umpire_on_court = umpire.umpire_on_court;
				u.service_judge_on_court = umpire.service_judge_on_court;
				u.umpire_wait = umpire.umpire_wait;
				u.service_judge_wait = umpire.service_judge_wait;
				u.umpire_pause = umpire.umpire_pause;
				u.service_judge_pause = umpire.service_judge_pause;
				u.umpire_manual_pause = umpire.umpire_manual_pause;
				u.service_judge_manual_pause = umpire.service_judge_manual_pause;
				u.inactive_list = umpire.inactive_list;
				u.checked_in = umpire.checked_in;
			} else {
				curt.umpires.push(umpire);
			}
			if(current_view === 'show') {
				cumpires.ui_status(uiu.qs('.umpire_container'));
			}
			ctournament.update_officials();
			break;
		case 'umpire_add':
			const added_umpire = c.val.umpire;
			curt.umpires.push(added_umpire);
			if(current_view === 'show') {
				cumpires.ui_status(uiu.qs('.umpire_container'));
			}
			ctournament.update_officials();
				break;
		case 'umpire_removed':
			const removed_umpire = c.val.umpire;
			const ru = utils.find(curt.umpires, m => m._id === removed_umpire._id);
			curt.umpires.splice(curt.umpires.indexOf(ru), 1);
			if(current_view === 'show') {
				cumpires.ui_status(uiu.qs('.umpire_container'));
			}
			ctournament.update_officials();
			break;
		case 'official_list_move':
			const official = utils.find(curt.umpires, u => u._id === c.val.official_id);
			if (!official) {
				break;
			}
			official.inactive_list = null;
			official.service_judge_pause = null;
			official.umpire_pause = null;
			official.service_judge_manual_pause = null;
			official.umpire_manual_pause = null;
			official.service_judge_wait = null;
			official.umpire_wait = null;
			official.service_judge_on_court = null;
			official.umpire_on_court = null;
			official.is_planed_as_service_judge = false;
			official.is_planed_as_umpire = false;
			official[_official_pause_target_field(c.val.to_list)] = c.val.new_ts;
			ctournament.update_officials();
			break;
		case 'official_edit':
			const official_edit = utils.find(curt.umpires, u => u._id === c.val.official_id);
			official_edit[c.val.field] = c.val.value;
			ctournament.update_officials();
			break;
			case 'score':
				const score_match = change_score(c.val);
				if (score_match && cmatch && typeof cmatch.update_match_score === 'function') {
					c._bts_score_patch_applied = true;
					if (window.curt && window.curt.bts_debug_output_enabled === true) {
						console.log('[bts admin] score change generic patch', {
							event_match_id: c && c.val && c.val.match_id,
							match_id: score_match._id,
							score: score_match.network_score,
					});
				}
				cmatch.update_match_score(score_match);
			}
			if (current_view === 'show' && ctournament && typeof ctournament.update_location_preparation_need_labels === 'function') {
				ctournament.update_location_preparation_need_labels();
			}
			// Most dialogs don't show any matches, so do not rerender
			break;
			case 'update_btp_settings':
				if(!curt.btp_settings) {
					curt.btp_settings = {};
				}
				const btp_settings = c.val.btp_settings;
				const changed_fields = [];
				for (const [key, value] of Object.entries(btp_settings)) {
					if (!utils.deep_equal(curt.btp_settings[key], value)) changed_fields.push(key);
					curt.btp_settings[key] = value;
				}
				if (changed_fields.length) ctournament.update_btp_settings_ui(changed_fields);
				break;
			case 'update_btp_scoring_formats':
				if(!curt.scoring_formats) {
					curt.scoring_formats = {};
				}
				const scoring_formats = c.val.scoring_formats;
				for (const [key, value] of Object.entries(scoring_formats)) {
					curt.scoring_formats[key] = value;
				}
				ctournament.close_scoring_format_dialog_if_open(undefined, 'tournament:edit:scoring_formats:dialog_closed_btp_sync');
				ctournament.update_scoring_formats();
				break;
			case 'scoring_format_changed':
				if (!curt.scoring_formats) {
					curt.scoring_formats = { formats: [], default_id: null };
				}
				if (!Array.isArray(curt.scoring_formats.formats)) {
					curt.scoring_formats.formats = [];
				}
				const changed_scoring_format = c.val.scoring_format;
				const changed_index = curt.scoring_formats.formats.findIndex(f => Number(f.id) === Number(changed_scoring_format.id));
				if (changed_index === -1) {
					curt.scoring_formats.formats.push(changed_scoring_format);
				} else {
					curt.scoring_formats.formats[changed_index] = changed_scoring_format;
				}
				ctournament.close_scoring_format_dialog_if_open(changed_scoring_format.id, 'tournament:edit:scoring_formats:dialog_closed_external_change');
				ctournament.update_scoring_formats();
				ctournament.update_stages_scoring_formats();
				break;
		case 'update_btp_events':
			if(!curt.events) {
				curt.events = {};
			}
			const events = c.val.events;
			for (const [key, value] of Object.entries(events)) {
				curt.events[key] = value;
			}
			ctournament.update_stages_scoring_formats();
			break;
		case 'registration_player_status':
			if (!curt.registration_player_statuses) {
				curt.registration_player_statuses = {};
			}
			if (c.val.status) {
				curt.registration_player_statuses[c.val.key] = c.val.status;
			} else {
				delete curt.registration_player_statuses[c.val.key];
			}
			break;
		case 'registration_player_status_reset':
			curt.registration_player_statuses = {};
			break;
		case 'registration_open_events':
			curt.registration_open_events = c.val.open_events || {};
			break;
		case 'registration_accounting_entry':
			if (!Array.isArray(curt.accounting_entries)) {
				curt.accounting_entries = [];
			}
			if (c.val.entry) {
				const existing_index = curt.accounting_entries.findIndex((entry) => entry && entry.id === c.val.entry.id);
				if (existing_index >= 0) {
					curt.accounting_entries[existing_index] = c.val.entry;
				} else {
					curt.accounting_entries.push(c.val.entry);
				}
			}
			if (current_view === 'accounting' && ctournament && typeof ctournament.refresh_current_view === 'function') {
				ctournament.refresh_current_view();
			}
			break;
		case 'registration_accounting_entry_remove':
			if (Array.isArray(curt.accounting_entries)) {
				curt.accounting_entries = curt.accounting_entries.filter((entry) => entry && entry.id !== c.val.entry_id);
			}
			if (current_view === 'accounting' && ctournament && typeof ctournament.refresh_current_view === 'function') {
				ctournament.refresh_current_view();
			}
			break;
		case 'registration_accounting_document':
			if (!Array.isArray(curt.accounting_documents)) {
				curt.accounting_documents = [];
			}
			if (c.val.document) {
				const existing_index = curt.accounting_documents.findIndex((document) => document && document.id === c.val.document.id);
				if (existing_index >= 0) {
					curt.accounting_documents[existing_index] = c.val.document;
				} else {
					curt.accounting_documents.push(c.val.document);
				}
			}
			if (current_view === 'accounting' && ctournament && typeof ctournament.refresh_current_view === 'function') {
				ctournament.refresh_current_view();
			}
			break;
		case 'registration_accounting_item':
			if (!Array.isArray(curt.accounting_items)) {
				curt.accounting_items = [];
			}
			if (c.val.item) {
				const existing_index = curt.accounting_items.findIndex((item) => item && item.id === c.val.item.id);
				if (existing_index >= 0) {
					curt.accounting_items[existing_index] = c.val.item;
				} else {
					curt.accounting_items.push(c.val.item);
				}
			}
			if (current_view === 'accounting' && ctournament && typeof ctournament.refresh_current_view === 'function') {
				ctournament.refresh_current_view();
			}
			break;
		case 'registration_accounting_item_remove':
			if (Array.isArray(curt.accounting_items)) {
				curt.accounting_items = curt.accounting_items.filter((item) => item && item.id !== c.val.item_id);
			}
			if (current_view === 'accounting' && ctournament && typeof ctournament.refresh_current_view === 'function') {
				ctournament.refresh_current_view();
			}
			break;
		case 'update_btp_payments':
			curt.btp_payments = c.val.btp_payments || { payments: [] };
			if (current_view === 'accounting' && ctournament && typeof ctournament.refresh_current_view === 'function') {
				ctournament.refresh_current_view();
			}
			break;
		case 'registration_xlsx_metadata':
			curt.registration_xlsx_metadata = c.val.metadata || null;
			break;
		case 'registration_player_comment':
			if (!curt.registration_player_comments) {
				curt.registration_player_comments = {};
			}
			if (!curt.registration_player_comments[c.val.key]) {
				curt.registration_player_comments[c.val.key] = {};
			}
			if (c.val.comment) {
				curt.registration_player_comments[c.val.key][c.val.slot || c.val.direction] = c.val.comment;
			} else {
				delete curt.registration_player_comments[c.val.key][c.val.slot || c.val.direction];
				if (Object.keys(curt.registration_player_comments[c.val.key]).length === 0) {
					delete curt.registration_player_comments[c.val.key];
				}
			}
			break;
		case 'registration_player_comment_read':
			if (curt.registration_player_comments?.[c.val.key]?.[c.val.slot || c.val.direction]) {
				curt.registration_player_comments[c.val.key][c.val.slot || c.val.direction].read = true;
				curt.registration_player_comments[c.val.key][c.val.slot || c.val.direction].read_at = c.val.read_at || null;
			}
			break;
		case 'registration_stage_comment':
			if (!curt.registration_stage_comments) {
				curt.registration_stage_comments = {};
			}
			if (!curt.registration_stage_comments[c.val.key]) {
				curt.registration_stage_comments[c.val.key] = {};
			}
			if (c.val.comment) {
				curt.registration_stage_comments[c.val.key][c.val.slot || c.val.direction] = c.val.comment;
			} else {
				delete curt.registration_stage_comments[c.val.key][c.val.slot || c.val.direction];
				if (Object.keys(curt.registration_stage_comments[c.val.key]).length === 0) {
					delete curt.registration_stage_comments[c.val.key];
				}
			}
			break;
		case 'registration_stage_comment_read':
			if (curt.registration_stage_comments?.[c.val.key]?.[c.val.slot || c.val.direction]) {
				curt.registration_stage_comments[c.val.key][c.val.slot || c.val.direction].read = true;
				curt.registration_stage_comments[c.val.key][c.val.slot || c.val.direction].read_at = c.val.read_at || null;
			}
			break;
		case 'update_display_setting':
			const updated_setting = c.val.setting;
			const index = curt.displaysettings.findIndex(m => m.id === updated_setting.id);
			if (index === -1) {
				curt.displaysettings.push(updated_setting);
				curt.displaysettings.sort(utils.cmp_key('id'));
			} else {
				curt.displaysettings[index] = updated_setting;
			}
			ctournament.update_general_displaysettings(c);
			break;
		case 'delete_display_setting':
			const removed_setting_id = typeof c.val === 'string' ? c.val : c.val.setting_id;
			const removed_setting_index = curt.displaysettings.findIndex(setting => setting.id === removed_setting_id);
			if (removed_setting_index >= 0) curt.displaysettings.splice(removed_setting_index, 1);
			ctournament.update_general_displaysettings(c);
			break;
		case 'display_status_changed':
			const display_setting = c.val.display_court_displaysetting;
			let display_seen = false;
			curt.displays = curt.displays.filter((m) => {
				if (m.client_id !== display_setting.client_id) {
					return true;
				}
				if (!display_seen) {
					display_seen = true;
					return true;
				}
				return false;
			});
			var d = utils.find(curt.displays, m => m.client_id === display_setting.client_id);
			const last_d = {...d};
			let profile_changed = false;
			if (!d) {
				curt.displays[curt.displays.length] = display_setting;
				curt.displays.sort(utils.cmp_key('client_id'));
				ctournament.update_display(display_setting, {tablets:visible_tablet(display_setting), profiles:true});
				return;
			} else {
				for (const field of ['court_id', 'hall_location_id', 'displaysetting_id', 'online', 'hostname', 'panel_devicemode', 'client_ip', 'ip', 'battery', 'display_render_stats']) {
					if (Object.prototype.hasOwnProperty.call(display_setting, field)) d[field] = display_setting[field];
				}
				
				profile_changed = d.displaysetting_id != last_d.displaysetting_id;
				if(profile_changed){
					ctournament.update_general_displaysettings(c);
				}
			}
			if (last_d.online != d.online) {
				cerror.silent('Display ' + display_setting.client_id + ' is ' + (display_setting.online ? 'online' : 'offline'));
			}
			if(!utils.deep_equal(d, last_d)){		
				const tablet_fields = ['court_id', 'displaysetting_id', 'online', 'hostname', 'panel_devicemode', 'client_ip', 'ip', 'battery'];
				const changed_fields = tablet_fields.filter(field => !utils.deep_equal(d[field], last_d[field]));
				ctournament.update_display(d, {tablets: changed_fields.length > 0 && !profile_changed &&
					(visible_tablet(last_d) || visible_tablet(d)), tablet_fields:changed_fields});
			}
			break;
		case 'delete_display':
			const client_id = c.val && c.val.client_id != null ? c.val.client_id : c.val;
			const display = utils.find(curt.displays, m => m.client_id === client_id);
			if (display) {
				utils.remove(curt.displays, display);
			}
			ctournament.delete_display(c);
			break;
		case 'match_protocol_event':
			if (typeof cleitstand !== 'undefined') cleitstand.matchProtocolEvent(c);
			break;
		case 'match_remarks': {
			const match = curt.matches.find(match => match._id === c.val.match_id);
			if (match) {
				if (match.presses_deferred || !Array.isArray(match.presses)) {
					match.presses = c.val.presses;
				} else {
					// A delayed save receipt must not replace points or notes received meanwhile.
					const known = new Set(match.presses.filter(press => press.note_id).map(press => press.note_id));
					for (const press of c.val.presses) if (press.type === 'note' && press.note_id && !known.has(press.note_id)) {
						match.presses.push(press);known.add(press.note_id);
					}
				}
				delete match.presses_deferred;
				delete match.scoresheet_notes;
				if (typeof cleitstand !== 'undefined') cleitstand.updateMatchRemarks(match);
			}
			break;
		}
		case 'display_render_stats':
			var d = utils.find(curt.displays, m => m.client_id === c.val.client_id);
			if (!d) {
				break;
			}
			const became_online = d.online !== true;
			d.online = true;
			d.display_render_stats = c.val.display_render_stats;
			ctournament.update_display(d, {tablets: became_online && visible_tablet(d)});
			break;
		case 'display_wait_for_done':
			var d = utils.find(curt.displays, m => m.client_id === c.val.client_id);
			if (!d) {
				break;
			}
			d.wait_for_ctype = c.val.ctype;
			d.wait_for_message_id = c.val.message_id || null;
			if(!d.wait_for_done) {
				d.wait_for_done = true;
				ctournament.update_display(d, {tablets: false});
			}
			break;
		case 'display_is_done':
			var d = utils.find(curt.displays, m => m.client_id === c.val.client_id);
			if (!d) {
				break;
			}
			const message_id_matches = !d.wait_for_message_id || d.wait_for_message_id === c.val.message_id;
			if(d.wait_for_done && d.wait_for_ctype == c.val.ctype && message_id_matches) {
				d.wait_for_done = false;
				d.wait_for_message_id = null;
				ctournament.update_display(d, {tablets: false});
			}
			break;
		default:
			cerror.silent('Unsupported change type ' + c.ctype);
		}
	}

	return {
		default_handler,
		apply_score_patch,
		_apply_umpires_changed: apply_umpires_changed
	};

})();

/*@DEV*/
if ((typeof module !== 'undefined') && (typeof require !== 'undefined')) {
	var cerror = require('./cerror');
	var cmatch = require('./cmatch');
	var ctournament = require('./ctournament');
	var uiu = require('../bup/js/uiu');
	var utils = require('./utils');
	var cumpires = require('./cumpires');
	var change_helpers = require('./change_helpers');
    module.exports = change;
}
/*/@DEV*/
