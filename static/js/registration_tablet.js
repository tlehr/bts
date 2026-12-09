/* global uiu, btsUI, btsAdminButton */
/* exported createRegistrationTablet */
'use strict';

/**
 * Create the shared registration view and its roster helpers.
 * @param {Function} tournament - Read the current registration model.
 * @param {Function} send - Submit a registration command and invoke its callback.
 * @param {Function} onError - Report an unsuccessful action.
 * @param {Function} identity - Match a saved attendance record to an entrant.
 * @returns {Object} Registration rendering, lookup and update functions.
 */
function createRegistrationTablet(tournament, send, onError, identity) {
	let registration_status_events_source, registration_status_members = new Map();

	function get_registration_events(options = {}) {
		const curt = tournament();
		return (curt?.events?.events || [])
			.filter((event) => !options.exclude_drawn || !is_registration_event_drawn(event))
			.filter((event) => !options.only_open || (is_registration_event_open(event) && !is_registration_event_drawn(event)))
			.map((event) => ({
				...event,
				stages: registration_visible_stages(event, options),
			}))
			.filter((event) => event.stages.some((stage) => (stage.entries || []).length > 0));
	}

	function registration_visible_stages(event, options) {
		const stages = event.stages || [];
		const main_stages = stages.filter(is_registration_stage_main);
		if (!options.include_reserve) {
			return main_stages;
		}

		const main_entry_signatures = new Set();
		main_stages.forEach((stage) => {
			(stage.entries || []).forEach((entry) => {
				main_entry_signatures.add(registration_entry_signature(entry));
			});
		});

		const reserve_entries = [];
		const reserve_entry_signatures = new Set();
		stages
			.filter((stage) => is_registration_stage_reserve(stage) || is_registration_stage_secondary_reserve(stage))
			.forEach((stage) => {
				(stage.entries || []).forEach((entry) => {
					const signature = registration_entry_signature(entry);
					if (!signature || main_entry_signatures.has(signature) || reserve_entry_signatures.has(signature)) {
						return;
					}
					reserve_entry_signatures.add(signature);
					reserve_entries.push(entry);
				});
			});

		if (reserve_entries.length === 0) {
			return main_stages;
		}
		return [
			...main_stages,
			{
				id: 900000000 + Number(event.id || 0),
				name: 'Reserve',
				event_id: event.id,
				stage_type: 9998,
				display_order: 9998,
				entry_count: reserve_entries.length,
				entries: reserve_entries,
			},
		];
	}

	function registration_event_key(event) {
		return registration_key_part(event?.id ?? event?.key ?? event?.name);
	}

	function registration_key_part(value) {
		return String(value ?? '')
			.trim()
			.replace(/[^A-Za-z0-9:_-]/g, '_')
			.slice(0, 120);
	}

	function is_registration_event_open(event) {
		const curt = tournament();
		const open_events = curt?.registration_open_events;
		if (!open_events || typeof open_events !== 'object') {
			return false;
		}
		return open_events[registration_event_key(event)] === true;
	}

	function registration_stage_rank(stage) {
		if (is_registration_stage_main(stage)) return 1;
		if (is_registration_stage_reserve(stage)) return 2;
		return 9;
	}

	function sorted_registration_stages(event) {
		return [...(event.stages || [])].sort((a, b) =>
			registration_stage_rank(a) - registration_stage_rank(b) ||
			Number(a.display_order || 0) - Number(b.display_order || 0) ||
			Number(a.id || 0) - Number(b.id || 0),
		);
	}

	function registration_stage_kind(stage) {
		if (is_registration_stage_main(stage)) return 'main';
		if (is_registration_stage_reserve(stage)) return 'reserve';
		return 'other';
	}

	function registration_entry_name(entry) {
		const players = entry?.team?.players || [];
		const name = players.map(person_display_name).filter(Boolean).join(' / ');
		return name || ('Meldung ' + (entry?.entry_id || '?'));
	}

	function registration_entry_detail(entry) {
		const players = entry?.team?.players || [];
		const details = players
			.map((player) => [player.club, player.state].filter(Boolean).join(', '))
			.filter(Boolean);
		return [...new Set(details)].join(' / ');
	}

	function registration_entry_signature(entry) {
		const players = entry?.team?.players || [];
		return players
			.map((player, index) =>
				player?.btp_id != null
					? 'id:' + String(player.btp_id)
					: 'name:' + registration_filter_text(person_display_name(player) || index),
			)
			.sort()
			.join('|');
	}

	function registration_player_values(events, field) {
		const values = [];
		events.forEach((event) => {
			sorted_registration_stages(event).forEach((stage) => {
				(stage.entries || []).forEach((entry) => {
					(entry?.team?.players || []).forEach((player) => {
						if (player && player[field]) {
							values.push(player[field]);
						}
					});
				});
			});
		});
		return values;
	}

	function registration_filter_text(value) {
		return String(value || '')
			.toLowerCase()
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '');
	}

	function registration_player_search_text(event, stage, entry, player) {
		const curt = tournament();
		const player_index = (entry?.team?.players || []).indexOf(player);
		const comments = registration_comment_history(curt?.registration_player_comments, registration_player_status_key(entry, player, player_index));
		return registration_filter_text([
			event.name,
			registration_stage_label(stage),
			person_display_name(player),
			registration_entry_name(entry),
			registration_partner_label(entry, player_index),
			player?.club,
			player?.state,
			...comments.map(([, comment]) => comment.comment),
		].join(' '));
	}

	function collect_registration_filter_counts(events, field) {
		const counts = new Map();
		registration_player_values(events, field).forEach((value) => {
			counts.set(value, (counts.get(value) || 0) + 1);
		});
		return [...counts.entries()]
			.sort((a, b) => a[0].localeCompare(b[0], 'de', { sensitivity: 'base' }))
			.slice(0, 12);
	}

	function collect_registration_event_filter_counts(events) {
		return events
			.map((event) => [
				event.name || registration_event_key(event),
				sorted_registration_stages(event).reduce((sum, stage) =>
					sum + (stage.entries || []).reduce((entry_sum, entry) =>
						entry_sum + (entry?.team?.players || []).length, 0), 0),
			])
			.filter(([label]) => !!label)
			.sort((a, b) => a[0].localeCompare(b[0], 'de', { sensitivity: 'base' }));
	}

	function registration_stage_label(stage) {
		if (is_registration_stage_main(stage)) return 'Hauptfeld';
		if (is_registration_stage_reserve(stage)) return 'Reserve';
		return stage.name || 'Liste';
	}

	function is_registration_event_drawn(event) {
		const curt = tournament();
		// The imported status refers to the first competition stage. Existing
		// playoff games must not override an explicitly undrawn first stage.
		if (typeof event?.is_drawn === 'boolean') {
			return event.is_drawn;
		}
		if (Number(event?.match_count || 0) > 0) {
			return true;
		}
		const event_name = String(event?.name || '');
		if (!event_name || !Array.isArray(curt?.matches)) {
			return false;
		}
		return curt.matches.some((match) => {
			const match_event_name = String(match?.setup?.event_name || '');
			return match_event_name === event_name || match_event_name.startsWith(event_name + ' - ');
		});
	}

	function registration_stage_name_text(stage) {
		return registration_filter_text([stage?.name, stage?.stage_name].filter(Boolean).join(' '));
	}

	function is_registration_stage_main(stage) {
		const type = Number(stage?.stage_type);
		const name = registration_stage_name_text(stage);
		return type === 1 || name.includes('hauptfeld') || name.includes('main');
	}

	function is_registration_stage_reserve(stage) {
		const type = Number(stage?.stage_type);
		const name = registration_stage_name_text(stage);
		return type === 9998 || name.includes('reserve');
	}

	function is_registration_stage_excluded(stage) {
		const type = Number(stage?.stage_type);
		const name = registration_stage_name_text(stage);
		return type === 9999 || name.includes('aussch') || name.includes('exclud');
	}

	function is_registration_stage_secondary_reserve(stage) {
		return !is_registration_stage_main(stage) &&
			!is_registration_stage_excluded(stage) &&
			!is_registration_stage_reserve(stage);
	}

	function registration_player_status_key(entry, player, player_index) {
		const player_id = player?.btp_id != null ? player.btp_id : player_index;
		return String(entry?.stage_entry_id || entry?.entry_id || 'entry') + ':' + String(player_id);
	}

	function current_registration_status_member(key) {
		const curt = tournament();
		const source=curt?.events?.events;
		if(source!==registration_status_events_source) {
			registration_status_events_source=source;registration_status_members=new Map();
			for(const event of source || []) for(const stage of event.stages || []) for(const entry of stage.entries || []) {
				(entry.team?.players || []).forEach((player,index)=>registration_status_members.set(registration_player_status_key(entry,player,index),{event,entry,player}));
			}
		}
		return registration_status_members.get(key);
	}

	function registration_other_present_events(event, entry, player, player_index, candidates) {
		const curt = tournament();
		const current_key = registration_player_status_key(entry, player, player_index);
		if (curt.tabletOtherPresent) return curt.tabletOtherPresent[current_key] || [];
		const current_event_name = String(event?.name || '');
		const labels = new Set();
		(candidates || Object.entries(curt?.registration_player_statuses || {})).forEach(([key, status]) => {
			if (!status || status.status !== 'present' || key === current_key) {
				return;
			}
			const member=current_registration_status_member(key);
			if (!member || !identity(status,curt,member.entry,member.player,member.event.name) || !identity(status,curt,member.entry,player,member.event.name)) {
				return;
			}
			const event_name = String(status.event_name || '');
			if (!event_name || event_name === current_event_name) {
				return;
			}
			labels.add(event_name);
		});
		return [...labels].sort((a, b) => a.localeCompare(b, 'de'));
	}

	function update_registration_other_present_badge(row) {
		const badge = row.querySelector('.registration_entry_other_present');
		if (!badge || !row._registration_event || !row._registration_entry || !row._registration_player) {
			return;
		}
		const labels = registration_other_present_events(
			row._registration_event,
			row._registration_entry,
			row._registration_player,
			Number(row.getAttribute('data-player-index') || 0),
		);
		badge.hidden = labels.length === 0;
		uiu.text(badge, labels.length === 0 ? '' : 'Bereits angemeldet: ' + labels.join(', '));
	}

	function update_registration_other_present_badges(scope) {
		(scope || document).querySelectorAll('.registration_player_check').forEach(update_registration_other_present_badge);
	}

	function registration_stage_comment_key(event, stage) {
		const event_key = registration_event_key(event);
		if (!stage) {
			return (event_key || 'event') + ':discipline';
		}
		const stage_key = registration_key_part(stage?.id ?? stage?.stage_id ?? stage?.name ?? stage?.stage_name ?? stage?.stage_type);
		return (event_key || 'event') + ':stage_' + (stage_key || 'stage');
	}

	function get_registration_player_status(entry, player, player_index) {
		const curt = tournament();
		const key = registration_player_status_key(entry, player, player_index);
		if (curt.tabletStatuses) return curt.tabletStatuses[key] || '';
		const saved = curt?.registration_player_statuses?.[key];
		const member=current_registration_status_member(key);
		const status = member && identity(saved,curt,entry,player,member.event.name) ? saved.status : '';
		return ['present', 'absent'].includes(status) ? status : '';
	}

	function registration_player_status_payload(event, stage, entry, player, player_index, status) {
		const curt = tournament();
		const player_id = player?.btp_id != null ? player.btp_id : player_index;
		return {
			tournament_guid: curt?.tguid || null,
			stage_entry_id: entry?.stage_entry_id || null,
			entry_id: entry?.entry_id || null,
			entry_name: registration_entry_name(entry),
			player_id,
			player_index,
			player_name: person_display_name(player),
			event_name: event?.name || '',
			stage_id: stage?.id || null,
			stage_name: stage?.name || '',
			stage_type: Number(stage?.stage_type),
			club: player?.club || '',
			state: player?.state || '',
			partner: registration_partner_label(entry, player_index),
			status,
		};
	}

	/**
	 * List stored messages, including the original single comment per sender.
	 * @param {Object} store - Player or discipline comments indexed by registration key.
	 * @param {string} key - Registration key.
	 * @returns {Array} Storage keys and messages ordered by creation time.
	 */
	function registration_comment_history(store, key) {
		return Object.entries(store?.[key] || {})
			.filter(([, message]) => message?.comment)
			.sort(([, a], [, b]) => String(a.updated_at || '').localeCompare(String(b.updated_at || '')));
	}

	function registration_player_comment_payload(event, stage, entry, player, player_index, comment) {
		const player_id = player?.btp_id != null ? player.btp_id : player_index;
		return {
			stage_entry_id: entry?.stage_entry_id || null,
			entry_id: entry?.entry_id || null,
			entry_name: registration_entry_name(entry),
			player_id,
			player_index,
			player_name: person_display_name(player),
			event_name: event?.name || '',
			stage_id: stage?.id || null,
			stage_name: stage?.name || '',
			stage_type: Number(stage?.stage_type),
			club: player?.club || '',
			state: player?.state || '',
			partner: registration_partner_label(entry, player_index),
			comment,
		};
	}

	function registration_stage_comment_payload(event, stage, comment) {
		return {
			event_id: event?.id || null,
			event_name: event?.name || '',
			stage_id: stage?.id || null,
			stage_name: stage?.name || '',
			stage_type: Number(stage?.stage_type),
			stage_label: stage ? registration_stage_label(stage) : 'Disziplin',
			comment,
		};
	}

	function set_registration_player_comment(event, stage, entry, player, player_index, direction, comment, callback) {
		const curt = tournament();
		const key = registration_player_status_key(entry, player, player_index);
		const normalized_comment = comment.trim();
		send({
			type: 'registration_player_comment',
			append: true,
			tournament_key: curt.key,
			key,
			direction,
			comment: normalized_comment,
			registration_comment: registration_player_comment_payload(event, stage, entry, player, player_index, normalized_comment),
		}, callback);
	}

	function mark_registration_player_comment_read(key, slot, done) {
		const curt = tournament();
		send({
			type: 'registration_player_comment_read',
			tournament_key: curt.key,
			key,
			direction:slot.split(':')[0], slot,
		}, done);
	}

	function set_registration_stage_comment(event, stage, direction, comment, done) {
		const curt = tournament();
		send({
			type: 'registration_stage_comment',
			append: true,
			tournament_key: curt.key,
			key: registration_stage_comment_key(event, stage),
			direction,
			comment,
			registration_comment: registration_stage_comment_payload(event, stage, comment),
		}, done);
	}

	function mark_registration_stage_comment_read(key, slot, done) {
		const curt = tournament();
		send({
			type: 'registration_stage_comment_read',
			tournament_key: curt.key,
			key,
			direction: slot.split(':')[0],
			slot,
		}, done);
	}

	function set_registration_player_status(event, stage, entry, player, player_index, status) {
		const curt = tournament();
		const key = registration_player_status_key(entry, player, player_index);
		if (curt.tabletStatuses) curt.tabletStatuses[key] = status;
		if (!curt.registration_player_statuses) {
			curt.registration_player_statuses = {};
		}
		if (status) {
			curt.registration_player_statuses[key] = {
				key,
				status,
				...registration_player_status_payload(event, stage, entry, player, player_index, status),
			};
		} else {
			delete curt.registration_player_statuses[key];
		}
		send({
			type: 'registration_player_status',
			tournament_key: curt.key,
			key,
			status,
			registration_status: registration_player_status_payload(event, stage, entry, player, player_index, status),
		}, function(err) {
			if (err) {
				onError(err);
			}
		});
	}

	function registration_player_detail(player) {
		return [player?.club, player?.state].filter(Boolean).join(', ');
	}

	function registration_partner_label(entry, player_index) {
		const players = entry?.team?.players || [];
		if (players.length < 2) {
			return '';
		}
		return 'Doppel: ' + players
			.map((player, index) => index === player_index ? null : person_display_name(player))
			.filter(Boolean)
			.join(' / ');
	}

	function render_registration_comment_notice(parent, key, direction, comment, label, mark_read) {
		if (!comment || !comment.comment) {
			return;
		}

		parent.hidden = false;
		const {node:wrap, markRead} = btsUI.comment(parent, {author:label, text:comment.comment, read:comment.read});
		if (!comment.read && mark_read) {
			const read_btn = btsAdminButton(wrap, {
				type: 'button',
				'class': 'registration_comment_read_button',
			}, 'Als gelesen markieren');
			read_btn.addEventListener('click', () => {
				read_btn.disabled = true;
				mark_read(key, direction, err => {
					if (err) {
						read_btn.disabled = false;
						return onError(err);
					}
					comment.read = true;
					markRead();
					read_btn.remove();
				});
			});
		}
	}

	/**
	 * Render messages in creation order and enable receipts for incoming messages.
	 * @param {HTMLElement} parent - Container for the conversation.
	 * @param {Object} store - Messages indexed by registration key.
	 * @param {string} key - Player or discipline key.
	 * @param {string} direction - Current user's outgoing message direction.
	 * @param {Function} markRead - Persist a receipt for a single incoming message.
	 * @returns {void}
	 */
	function render_registration_comment_history(parent, store, key, direction, markRead) {
		for (const [slot, message] of registration_comment_history(store, key)) {
			const author = slot.split(':')[0];
			render_registration_comment_notice(parent, key, slot,
				message, author === 'check_to_control' ? 'Anmeldung' : 'Turnierleitung',
				author === direction ? null : markRead);
		}
	}

	function render_registration_comment_editor(action_parent, content_parent, event, stage, entry, player, player_index, direction) {
		const curt = tournament();
		const key = registration_player_status_key(entry, player, player_index);
		const tablet = direction === 'check_to_control';
		render_registration_comment_history(content_parent, curt.registration_player_comments, key, direction, mark_registration_player_comment_read);
		const label = 'Kommentar hinzufügen';
		const toggle_btn = tablet ? btsAdminButton(action_parent, {
			type:'button', 'class':'registration_comment_toggle', title:label, 'aria-label':label,
		}) : btsUI.button.append(action_parent, {label,icon:'edit',iconOnly:true});
		const editor = uiu.el(content_parent, 'span', {
			'class': 'registration_comment_editor',
			hidden: 'hidden',
		});
		const textarea = uiu.el(editor, 'textarea', {
			'class': 'registration_comment_input',
			rows: '2',
			placeholder: label,
		});
		if (!tablet) {
			editor.dataset.btsUi = 'toolbar';editor.dataset.variant = 'stacked';
			btsUI.text.enhance(textarea);
		}
		textarea.maxLength = 2000;
		textarea.setAttribute('aria-label', 'Neuer Kommentar');
		const save_btn = btsUI.button.append(editor, {label:'Hinzufügen',disabled:true});
		const cancel_btn = btsAdminButton(editor, {
			type: 'button',
			'class': 'registration_comment_cancel',
		}, 'Abbrechen');
		toggle_btn.addEventListener('click', () => {
			content_parent.hidden = false;
			editor.hidden = false;
			toggle_btn.hidden = true;
			textarea.focus();
		});
		textarea.addEventListener('input', () => { save_btn.disabled = !textarea.value.trim(); });
		save_btn.addEventListener('click', () => {
			save_btn.disabled = true;
			textarea.disabled = true;
			cancel_btn.disabled = true;
			set_registration_player_comment(event, stage, entry, player, player_index, direction, textarea.value, (err, result) => {
				textarea.disabled = false;
				cancel_btn.disabled = false;
				if (err) {
					save_btn.disabled = false;
					return onError(err);
				}
				if (!editor.isConnected) return;
				apply_registration_player_comment_change({val:result});
				render_registration_comment_notice(content_parent, key, result.slot, result.comment, tablet ? 'Anmeldung' : 'Turnierleitung');
				content_parent.append(editor);
				textarea.value = '';
				editor.hidden = true;
				toggle_btn.hidden = false;
			});
		});
		cancel_btn.addEventListener('click', () => {
			textarea.value = '';
			save_btn.disabled = true;
			editor.hidden = true;
			toggle_btn.hidden = false;
		});
	}

	function render_registration_stage_comment(parent, event, stage, outgoing_direction) {
		const curt = tournament();
		const key = registration_stage_comment_key(event, stage);
		const wrap = uiu.el(parent, 'div', 'registration_stage_comment');
		const notices = uiu.el(wrap, 'div', {
			'class': 'registration_stage_comment_notices',
			hidden: 'hidden',
		});
		render_registration_comment_history(notices, curt.registration_stage_comments, key, outgoing_direction, mark_registration_stage_comment_read);
		const editor = uiu.el(wrap, 'div', 'registration_stage_comment_editor');
		const label = uiu.el(editor, 'label', 'registration_stage_comment_label', 'Allgemeiner Kommentar');
		const textarea = uiu.el(editor, 'textarea', {
			'class': 'registration_stage_comment_input',
			rows: '2',
			placeholder: 'Neuer Kommentar',
			maxlength: 2000,
		});
		textarea.id = 'registration-stage-comment-' + key;
		label.htmlFor = textarea.id;
		const save_btn = btsAdminButton(editor, {
			type: 'button',
			'class': 'registration_stage_comment_save',
		}, 'Hinzufügen');
		save_btn.disabled = true;
		textarea.addEventListener('input', () => { save_btn.disabled = !textarea.value.trim(); });
		save_btn.addEventListener('click', () => {
			save_btn.disabled = true;
			textarea.disabled = true;
			set_registration_stage_comment(event, stage, outgoing_direction, textarea.value.trim(), (err, result) => {
				textarea.disabled = false;
				if (err) {
					save_btn.disabled = false;
					return onError(err);
				}
				if (!editor.isConnected) return;
				apply_registration_stage_comment_change({val:result});
				render_registration_comment_notice(notices, key, result.slot, result.comment,
					outgoing_direction === 'check_to_control' ? 'Anmeldung' : 'Turnierleitung');
				textarea.value = '';
			});
		});
	}

	function render_registration_tablet_empty(container) {
		const curt = tournament();
		const empty = uiu.el(container, 'div', 'registration_empty', 'Keine BTP-Meldelisten gefunden.');
		uiu.el(empty, 'p', {}, curt.btp_enabled
			? 'Lade die Turnierdaten aus BTP, damit hier die Meldungen erscheinen.'
			: 'Die BTP-Anbindung ist ausgeschaltet. Aktiviere sie in den Turniereinstellungen und lade anschließend die Turnierdaten aus BTP.');
		btsUI.link(empty,{href:'/admin/t/' + encodeURIComponent(curt.key) + '/edit',label:'Turniereinstellungen öffnen'});
	}

	function render_registration_check(container) {
		const curt = tournament();
		const header = uiu.el(container, 'div', 'registration_check_header');
		const title = uiu.el(header, 'div', 'registration_check_title');
		uiu.el(title, 'h1', {}, 'Anmeldung');
		const all_events = get_registration_events({ include_reserve: true });
		const events = get_registration_events({ include_reserve: true, only_open: true });
		if (events.length === 0) {
			if (!(curt.tabletHasLists ?? all_events.length)) {
				render_registration_tablet_empty(container);
			} else {
				const empty = uiu.el(container, 'div', 'registration_empty', 'Aktuell sind keine Meldungen freigegeben.');
				uiu.el(empty, 'p', {}, 'Die Disziplinen werden in der Hauptfeld-Kontrolle für die Anmeldung geöffnet.');
			}
			return;
		}

		uiu.el(title, 'div', 'registration_summary');

		const filters = uiu.el(header, 'div', 'registration_filters');
		const search_row = btsUI.toolbar(filters,'registration_search_row');
		const search = uiu.el(search_row, 'input', {
			type: 'search',
			'class': 'registration_search',
			placeholder: 'Name, Verein, Landesverband, Disziplin',
			'aria-label': 'Spieler suchen',
			autocomplete: 'off',
		});
		const clear_filter_btn = btsAdminButton(search_row, {
			type: 'button',
			'class': 'registration_filter_clear',
			title: 'Filter löschen',
			'aria-label': 'Filter löschen',
		}, 'Löschen');
		const event_filter_counts = collect_registration_event_filter_counts(events);
		const club_filter_counts = collect_registration_filter_counts(events, 'club');
		const state_filter_counts = collect_registration_filter_counts(events, 'state');
		const quick_filters = uiu.el(filters, 'div', 'registration_quick_filters');
		const quick_filter_top = uiu.el(quick_filters, 'div', 'registration_quick_filter_top');
		function add_quick_filter_group(parent, label) {
			const group = uiu.el(parent, 'div', 'registration_quick_filter_group');
			uiu.el(group, 'span', 'registration_quick_filter_label', label);
			return group;
		}
		const event_filters = event_filter_counts.length > 1
			? add_quick_filter_group(quick_filter_top, 'Disziplin')
			: null;
		const state_filters = state_filter_counts.length > 1
			? add_quick_filter_group(quick_filter_top, 'Landesverband')
			: null;
		const club_filters = club_filter_counts.length > 1
			? add_quick_filter_group(quick_filters, 'Verein')
			: null;
		if (club_filters) {
			club_filters.classList.add('registration_quick_filter_full');
		}
		function promote_wrapped_filter_groups() {
			const top_groups = Array.from(quick_filter_top.children)
				.filter((child) => child.classList && child.classList.contains('registration_quick_filter_group'));
			if (top_groups.length === 0) {
				return;
			}
			const promote_group = (group) => {
				group.classList.add('registration_quick_filter_full');
				quick_filters.insertBefore(group, club_filters || null);
			};
			if (top_groups.length > 1) {
				const first_top = top_groups[0].offsetTop;
				const wrapped_groups = top_groups.filter((group) => Math.abs(group.offsetTop - first_top) > 1);
				if (wrapped_groups.length > 0) {
					wrapped_groups.forEach(promote_group);
					window.requestAnimationFrame(promote_wrapped_filter_groups);
					return;
				}
			}
			const overflowing_groups = top_groups.filter((group) => group.scrollWidth > group.clientWidth + 1);
			if (overflowing_groups.length === 0) {
				return;
			}
			const longest_group = overflowing_groups.sort((a, b) => b.scrollWidth - a.scrollWidth)[0];
			promote_group(longest_group);
			window.requestAnimationFrame(promote_wrapped_filter_groups);
		}

		const list = uiu.el(container, 'div', 'registration_check_list');
		function update_filter() {
			const needle = registration_filter_text(search.value);

			list.querySelectorAll('.registration_player_check').forEach((row) => {
				const matches = !needle || registration_filter_text(row.getAttribute('data-registration-search')).includes(needle);
				row.hidden = !matches;

			});
			list.querySelectorAll('.registration_stage').forEach((stage) => {
				const has_visible_entries = !!stage.querySelector('.registration_player_check:not([hidden])');
				stage.hidden = !has_visible_entries;
			});
			list.querySelectorAll('.registration_event').forEach((event) => {
				const has_visible_stages = !!event.querySelector('.registration_stage:not([hidden])');
				event.hidden = !has_visible_stages;
			});

			update_registration_check_summary_from_dom();
		}

		function add_quick_filter(parent, label, count) {
			const button = btsAdminButton(parent, {
				type: 'button',
				'class': 'registration_filter_chip',
			}, label + ' (' + count + ')');
			button.addEventListener('click', () => {
				search.value = label;
				update_filter();
				search.focus();
			});
		}

		event_filter_counts.forEach(([label, count]) => {
			if (event_filters) add_quick_filter(event_filters, label, count);
		});
		state_filter_counts.forEach(([label, count]) => {
			if (state_filters) add_quick_filter(state_filters, label, count);
		});
		club_filter_counts.forEach(([label, count]) => {
			if (club_filters) add_quick_filter(club_filters, label, count);
		});
		if (!event_filters && !state_filters && !club_filters) {
			quick_filters.hidden = true;
		}
		window.requestAnimationFrame(promote_wrapped_filter_groups);
		clear_filter_btn.addEventListener('click', () => {
			search.value = '';
			update_filter();
			search.focus();
		});

		events.forEach((event) => {
			const event_section = uiu.el(list, 'section', 'registration_event');
			sorted_registration_stages(event).forEach((stage) => {
				const entries = stage.entries || [];
				if (entries.length === 0) {
					return;
				}
				const stage_section = uiu.el(event_section, 'section', 'registration_stage registration_stage_' + registration_stage_kind(stage));
				uiu.el(stage_section, 'h3', {}, event.name + ' - ' + registration_stage_label(stage) + ' (' + entries.length + ')');
				entries.forEach((entry) => {
					const players = entry?.team?.players || [];
					const group_class = players.length > 1 ? ' registration_pair_row' : ' registration_single_row';
					players.forEach((player, player_index) => {

						const status = get_registration_player_status(entry, player, player_index);
						const comment_key = registration_player_status_key(entry, player, player_index);

						const pair_position_class = players.length > 1
							? (player_index === 0
								? ' registration_pair_first'
								: player_index === players.length - 1 ? ' registration_pair_last' : ' registration_pair_middle')
							: '';
						const row = uiu.el(stage_section, 'div', {
							'class': 'registration_entry registration_player_check' + group_class + pair_position_class + (status ? ' registration_player_' + status : ''),
							'data-registration-row-id': entry.stage_entry_id + '_' + player_index,
							'data-registration-status-key': comment_key,
							'data-player-index': player_index,
							'data-registration-search': registration_player_search_text(event, stage, entry, player),
						});
						row._registration_entry = entry;
						row._registration_player = player;
						row._registration_event = event;
						row._registration_stage = stage;

						const text = uiu.el(row, 'span', 'registration_entry_text');
						uiu.el(text, 'span', 'registration_entry_name', person_display_name(player));
						const detail = registration_player_detail(player);
						if (detail) {
							uiu.el(text, 'span', 'registration_entry_detail', detail);
						}
						const partner = registration_partner_label(entry, player_index);
						if (partner) {
							uiu.el(text, 'span', 'registration_entry_partner', partner);
						}
						const other_present = uiu.el(text, 'span', {
							'class': 'registration_entry_other_present',
							hidden: 'hidden',
						});
						uiu.text(other_present, '');
						update_registration_other_present_badge(row);
						const comments = uiu.el(row, 'span', {
							'class': 'registration_comment_column',
							hidden: 'hidden',
						});

						const actions = uiu.el(row, 'span', 'registration_status_actions');
						render_registration_comment_editor(actions, comments, event, stage, entry, player, player_index, 'check_to_control');
						const present_btn = btsAdminButton(actions, {
							type: 'button',
							'class': 'registration_status_button registration_status_present',
							'data-variant':'attendance', 'data-tone':'success',
							'aria-pressed': status === 'present' ? 'true' : 'false',
							title: 'Anwesend',
							'aria-label': 'Anwesend',
						});
						const absent_btn = btsAdminButton(actions, {
							type: 'button',
							'class': 'registration_status_button registration_status_absent',
							'data-variant':'attendance', 'data-tone':'error',
							'aria-pressed': status === 'absent' ? 'true' : 'false',
							title: 'Abwesend',
							'aria-label': 'Abwesend',
						});

						function apply_status(next_status) {
							const old_status = get_registration_player_status(entry, player, player_index);
							const final_status = old_status === next_status ? '' : next_status;
							set_registration_player_status(event, stage, entry, player, player_index, final_status);
							paintAttendance(row, final_status);
							update_registration_other_present_badges(list);
							update_registration_check_summary_from_dom();
						}

						present_btn.addEventListener('click', () => apply_status('present'));
						absent_btn.addEventListener('click', () => apply_status('absent'));
					});
				});
			});
			render_registration_stage_comment(event_section, event, null, 'check_to_control');
		});

		search.addEventListener('input', update_filter);

		update_registration_check_summary_from_dom();
	}

	/**
	 * Reflect attendance on the player row and its two toggle buttons.
	 * @param {HTMLElement} row - Player row to update.
	 * @param {string} status - Present, absent or empty for unknown.
	 * @returns {void}
	 */
	function paintAttendance(row, status) {
		for (const value of ['present','absent']) {
			row.classList.toggle('registration_player_' + value, status === value);
			row.querySelector('.registration_status_' + value).setAttribute('aria-pressed', String(status === value));
		}
	}

	/**
	 * Update changed attendance in place so search and open editors retain focus.
	 * @param {Map} statuses - Changed keys and their new attendance values.
	 * @returns {void}
	 */
	function updateAttendance(statuses) {
		for (const row of document.querySelectorAll('.registration_player_check')) {
			const key = row.dataset.registrationStatusKey;
			if (statuses.has(key)) paintAttendance(row,statuses.get(key));
			update_registration_other_present_badge(row);
		}
		update_registration_check_summary_from_dom();
	}

	function update_registration_check_summary_from_dom() {
		const container = uiu.qs('.registration_check_container');
		if (!container) {
			return;
		}
		const summary = container.querySelector('.registration_summary');
		const rows = [...container.querySelectorAll('.registration_player_check')];
		if (!summary) {
			return;
		}
		const done = rows.filter((row) =>
			row.classList.contains('registration_player_present') ||
			row.classList.contains('registration_player_absent'),
		).length;
		const visible = rows.filter((row) => !row.hidden).length;
		const filter_suffix = visible === rows.length ? '' : ' | ' + visible + ' sichtbar';
		uiu.text(summary, done + ' / ' + rows.length + ' bearbeitet' + filter_suffix);
	}

	function apply_registration_player_comment_change(c) {
		const curt = tournament();
		if (!curt.registration_player_comments) {
			curt.registration_player_comments = {};
		}
		const key = c?.val?.key;
		const direction = c?.val?.slot || c?.val?.direction;
		if (!key || !direction) {
			return;
		}
		if (!curt.registration_player_comments[key]) {
			curt.registration_player_comments[key] = {};
		}
		if (c.val.comment) {
			curt.registration_player_comments[key][direction] = c.val.comment;
		} else {
			delete curt.registration_player_comments[key][direction];
			if (Object.keys(curt.registration_player_comments[key]).length === 0) {
				delete curt.registration_player_comments[key];
			}
		}
	}

	function apply_registration_stage_comment_change(c) {
		const curt = tournament();
		if (!curt.registration_stage_comments) {
			curt.registration_stage_comments = {};
		}
		const key = c?.val?.key;
		const direction = c?.val?.slot || c?.val?.direction;
		if (!key || !direction) {
			return;
		}
		if (!curt.registration_stage_comments[key]) {
			curt.registration_stage_comments[key] = {};
		}
		if (c.val.comment) {
			curt.registration_stage_comments[key][direction] = c.val.comment;
		} else {
			delete curt.registration_stage_comments[key][direction];
			if (Object.keys(curt.registration_stage_comments[key]).length === 0) {
				delete curt.registration_stage_comments[key];
			}
		}
	}

	function person_display_name(person) {
		if (!person) {
			return '';
		}
		if (person.name) {
			return person.name;
		}
		const surname = person.lastname || person.surname || '';
		return [person.firstname, surname].filter(Boolean).join(' ');
	}

	return {
		updateAttendance,
		apply_registration_player_comment_change,
		apply_registration_stage_comment_change,
		get_registration_events,
		get_registration_player_status,
		is_registration_event_drawn,
		is_registration_event_open,
		is_registration_stage_excluded,
		is_registration_stage_main,
		person_display_name,
		registration_comment_history,
		registration_entry_detail,
		registration_entry_name,
		registration_entry_signature,
		registration_event_key,
		registration_filter_text,
		registration_key_part,
		registration_other_present_events,
		registration_player_comment_payload,
		registration_player_status_key,
		registration_player_status_payload,
		registration_stage_comment_key,
		registration_stage_comment_payload,
		registration_stage_kind,
		registration_stage_label,
		render_registration_check,
		render_registration_comment_editor,
		render_registration_stage_comment,
		set_registration_player_status,
		sorted_registration_stages,
		update_registration_check_summary_from_dom,
		update_registration_other_present_badges,
	};
}

if (typeof module !== 'undefined') module.exports = createRegistrationTablet;
