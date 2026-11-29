'use strict';

var ccsvexport = (function() {

function get_xlsx_api() {
	if (typeof xlsx !== 'undefined' && xlsx) {
		return xlsx;
	}
	if (typeof XLSX !== 'undefined' && XLSX) {
		return XLSX;
	}
	throw new Error('XLSX library is not available');
}

function pad(value, len) {
	let str = String(value);
	while (str.length < len) {
		str = '0' + str;
	}
	return str;
}

function make_csv(table) {
	return table.map((row) => {
		return row.map((val) => {
			const str = '' + (val == null ? '' : val);
			if (/^[-:#_a-z0-9A-Z. ]*$/.test(str)) {
				return str;
			}
			return '"' + str.replace(/"/g, '""') + '"';
		}).join(';');
	}).join('\r\n');
}

function format_date_for_certificate(date) {
	const day = pad(date.getDate(), 2);
	const month = pad(date.getMonth() + 1, 2);
	const year = date.getFullYear();
	return `${day}.${month}.${year}`;
}

function normalize_certificate_date(value, fallback_date) {
	const raw = String(value || '').trim();
	if (/^\d{2}\.\d{2}\.\d{4}$/.test(raw)) {
		return raw;
	}
	if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
		const [year, month, day] = raw.split('-');
		return `${day}.${month}.${year}`;
	}
	return format_date_for_certificate(fallback_date || new Date());
}

function split_tournament_title(tournament_name, tournament) {
	if (tournament?.certificate_title_line_1 || tournament?.certificate_title_line_2) {
		return {
			veranstaltung_1: tournament.certificate_title_line_1 || '',
			veranstaltung_2: tournament.certificate_title_line_2 || '',
		};
	}

	const raw = String(tournament_name || '').trim();
	if (raw.includes('\n')) {
		const parts = raw.split(/\r?\n/);
		return {
			veranstaltung_1: (parts[0] || '').trim(),
			veranstaltung_2: parts.slice(1).join(' ').trim(),
		};
	}

	const dash_index = raw.indexOf(' - ');
	if (dash_index !== -1) {
		return {
			veranstaltung_1: raw.slice(0, dash_index).trim(),
			veranstaltung_2: raw.slice(dash_index + 3).trim(),
		};
	}

	return {
		veranstaltung_1: raw,
		veranstaltung_2: '',
	};
}

function normalize_certificate_event_name(event_name) {
	const normalized = String(event_name || '').trim();
	if (normalized === '') return '';
	const separatorIndex = normalized.indexOf(' - ');
	if (separatorIndex === -1) return normalized;
	return normalized.slice(0, separatorIndex).trim();
}

function stage_sort_key(meta) {
	const display_order = Number(meta?.stage_display_order);
	if (Number.isFinite(display_order)) {
		return display_order;
	}
	const draw_position = Number(meta?.draw_position);
	if (Number.isFinite(draw_position)) {
		return draw_position;
	}
	return Number.MAX_SAFE_INTEGER;
}

function get_stage_group_key(match) {
	const setup = match?.setup || {};
	if (setup.stage_id != null) {
		return `stage:${setup.stage_id}`;
	}
	return `event:${normalize_certificate_event_name(setup.event_name)}`;
}

function build_event_match_index(matches) {
	const event_map = new Map();
	for (const match of matches || []) {
		const event_name = normalize_certificate_event_name(match?.setup?.event_name);
		if (event_name === '') continue;
		if (!event_map.has(event_name)) {
			event_map.set(event_name, []);
		}
		event_map.get(event_name).push(match);
	}
	return event_map;
}

function group_matches_by_stage(matches, event_name) {
	const groups = new Map();
	for (const match of matches || []) {
		const setup = match?.setup;
		if (!setup) continue;
		if (normalize_certificate_event_name(setup.event_name) !== event_name) continue;
		const key = get_stage_group_key(match);
		if (!groups.has(key)) {
			groups.set(key, {
				key,
				stage_id: setup.stage_id,
				stage_name: setup.stage_name,
				stage_type: setup.stage_type,
				stage_display_order: setup.stage_display_order,
				draw_position: setup.draw_position,
				matches: [],
			});
		}
		groups.get(key).matches.push(match);
	}
	return [...groups.values()].sort((a, b) => {
		const cmp = stage_sort_key(a) - stage_sort_key(b);
		if (cmp !== 0) return cmp;
		return String(a.key).localeCompare(String(b.key));
	});
}

function get_certificate_placement_stage_matches(matches, event_name) {
	const stage_groups = group_matches_by_stage(matches, event_name);
	const first_stage_group = stage_groups[0];
	if (!first_stage_group) return [];
	const selected_stage_id = first_stage_group.stage_id;
	if (selected_stage_id != null) {
		return stage_groups
			.filter((stage_group) => stage_group.stage_id === selected_stage_id)
			.flatMap((stage_group) => stage_group.matches);
	}
	const selected_sort_key = stage_sort_key(first_stage_group);
	return stage_groups
		.filter((stage_group) => stage_sort_key(stage_group) === selected_sort_key)
		.flatMap((stage_group) => stage_group.matches);
}

function stage_matches_are_complete(matches) {
	return (matches || []).length > 0 && (matches || []).every((match) => get_winner_team_index(match) != null);
}

function get_group_match_context(matches, event_name) {
	const relevant_matches = (matches || []).filter((match) => {
		if (!match?.setup) return false;
		if (normalize_certificate_event_name(match.setup.event_name) !== event_name) return false;
		return is_group_match(match);
	});

	if (relevant_matches.length === 0) {
		return { valid: false, relevant_matches: [], standings: new Map(), complete: false };
	}

	const standings = new Map();
	const pair_results = new Map();
	let complete = true;

	for (const match of relevant_matches) {
		if (!match?.setup?.teams || match.setup.teams.length < 2) {
			return { valid: false, relevant_matches, standings: new Map(), complete: false };
		}
		const team_keys = match.setup.teams.slice(0, 2).map(get_team_key);
		if (!team_keys[0] || !team_keys[1] || team_keys[0] === team_keys[1]) {
			return { valid: false, relevant_matches, standings: new Map(), complete: false };
		}

		for (let team_index = 0; team_index < 2; team_index += 1) {
			const team_key = team_keys[team_index];
			if (!standings.has(team_key)) {
				standings.set(team_key, {
					team_key,
					team: clone_team(match.setup.teams[team_index]),
					matches_played: 0,
					matches_won: 0,
					matches_lost: 0,
					remaining_matches: 0,
					sets_for: 0,
					sets_against: 0,
					points_for: 0,
					points_against: 0,
				});
			}
		}

		const winner_team_index = get_winner_team_index(match);
		if (winner_team_index == null) {
			complete = false;
			standings.get(team_keys[0]).remaining_matches += 1;
			standings.get(team_keys[1]).remaining_matches += 1;
			continue;
		}

		const loser_team_index = winner_team_index === 0 ? 1 : 0;
		const score_totals = get_score_totals(match);
		const team1 = standings.get(team_keys[0]);
		const team2 = standings.get(team_keys[1]);
		team1.matches_played += 1;
		team2.matches_played += 1;
		team1.matches_won += winner_team_index === 0 ? 1 : 0;
		team2.matches_won += winner_team_index === 1 ? 1 : 0;
		team1.matches_lost += loser_team_index === 0 ? 1 : 0;
		team2.matches_lost += loser_team_index === 1 ? 1 : 0;
		team1.sets_for += score_totals.sets_for[0];
		team1.sets_against += score_totals.sets_for[1];
		team2.sets_for += score_totals.sets_for[1];
		team2.sets_against += score_totals.sets_for[0];
		team1.points_for += score_totals.points_for[0];
		team1.points_against += score_totals.points_for[1];
		team2.points_for += score_totals.points_for[1];
		team2.points_against += score_totals.points_for[0];

		const pair_key = [...team_keys].sort().join('::');
		pair_results.set(pair_key, {
			winner_team_key: team_keys[winner_team_index],
		});
	}

	const team_count = standings.size;
	const expected_matches = (team_count * (team_count - 1)) / 2;
	if (team_count < 2 || relevant_matches.length !== expected_matches) {
		return { valid: false, relevant_matches, standings, pair_results, complete };
	}

	return { valid: true, relevant_matches, standings, pair_results, complete };
}

function parse_event_name(event_name) {
	const normalized = normalize_certificate_event_name(event_name);
	// BTP senior events also use bare ages, e.g. "HE 35" or "DD 40+55".
	// Keep every age in a combined event; the raw event name remains its key.
	const match = /^([A-Z]+)\s+((?:[OU]\s*\d+|\d{1,2})(?:\s*\+\s*(?:[OU]\s*)?\d+)*)\b/i.exec(normalized);
	const code = match ? match[1].toUpperCase() : normalized.split(/\s+/)[0].toUpperCase();
	const kind = ({
		HE: 'single',
		DE: 'single',
		JE: 'single',
		ME: 'single',
		E: 'single',
		S: 'single',
		HD: 'double',
		DD: 'double',
		JD: 'double',
		MD: 'double',
		D: 'double',
		GD: 'double',
		MX: 'double',
	})[code] || null;
	const age = match ? match[2].replace(/\s+/g, '').toUpperCase() : '';
	const age_type = /^[OU]/.test(age) ? age[0] : 'O';
	const ak = age && (kind || /^[OU]/.test(age))
		? age_type + age.split('+').map(part => part.startsWith(age_type) ? part.slice(1) : part).join('+')
		: '';

	return {
		// Wording comes exclusively from the configured replacement list.
		disziplin: kind ? code : normalized,
		ak,
		code,
		kind,
	};
}

function parse_age_group_number(age_group) {
	const match = /^[UO]\s*(\d+)$/i.exec(String(age_group || '').trim());
	return match ? Number(match[1]) : null;
}

function parse_age_group_type(age_group) {
	const match = /^([UO])\s*\d+$/i.exec(String(age_group || '').trim());
	return match ? match[1].toUpperCase() : '';
}

function format_age_group(age_number, type = 'U') {
	return Number.isFinite(Number(age_number)) ? `${type}${Number(age_number)}` : '';
}

const CERTIFICATE_YOUTH_AGE_NUMBERS = [9, 11, 13, 15, 17, 19, 22];

function get_possible_certificate_youth_age_numbers(source_age_number, candidate_age_numbers = []) {
	const source = Number(source_age_number);
	if (!Number.isFinite(source)) return [];
	return [...new Set([
		source,
		...candidate_age_numbers,
		...CERTIFICATE_YOUTH_AGE_NUMBERS.filter((age_number) => age_number < source),
	])]
		.filter((age_number) => Number.isFinite(Number(age_number)))
		.sort((a, b) => a - b);
}

function get_youth_birth_year_range(age_number, age_reference_year) {
	const number = Number(age_number);
	const year = Number(age_reference_year);
	if (!Number.isFinite(number) || !Number.isFinite(year)) return null;
	return {
		from: year - number + 1,
		to: year - number + 2,
	};
}

function get_player_birth_year(player) {
	const direct = Number(player?.birth_year);
	if (Number.isInteger(direct) && direct > 0) return direct;
	const raw_date = String(player?.date_of_birth || '').trim();
	const match = /^(\d{4})/.exec(raw_date);
	return match ? Number(match[1]) : null;
}

function birth_year_matches_youth_age_group(birth_year, age_number, age_reference_year) {
	const range = get_youth_birth_year_range(age_number, age_reference_year);
	return !!range && birth_year >= range.from && birth_year <= range.to;
}

function infer_certificate_age_reference_year(matches) {
	const draw_event_names = get_draw_event_name_index(matches);
	const score_by_year = new Map();
	const seen_samples = new Set();
	for (const match of matches || []) {
		for (const team of match?.setup?.teams || []) {
			for (const player of team?.players || []) {
				const birth_year = get_player_birth_year(player);
				if (birth_year == null || !player?.entries) continue;
				for (const draw_id of Object.keys(player.entries)) {
					const event_name = draw_event_names.get(String(draw_id));
					if (!event_name) continue;
					const event_info = parse_event_name(event_name);
					if (parse_age_group_type(event_info.ak) !== 'U') continue;
					const age_number = parse_age_group_number(event_info.ak);
					if (age_number == null) continue;
					const sample_key = `${player.btp_id || player.name || JSON.stringify(player)}:${draw_id}:${birth_year}:${age_number}`;
					if (seen_samples.has(sample_key)) continue;
					seen_samples.add(sample_key);
					for (const candidate_year of [birth_year + age_number - 1, birth_year + age_number - 2]) {
						score_by_year.set(candidate_year, (score_by_year.get(candidate_year) || 0) + 1);
					}
				}
			}
		}
	}
	let best_year = null;
	let best_score = 0;
	let tied = false;
	for (const [year, score] of score_by_year) {
		if (score > best_score) {
			best_year = year;
			best_score = score;
			tied = false;
		} else if (score === best_score) {
			tied = true;
		}
	}
	return best_score > 0 && !tied ? best_year : null;
}

function get_youth_age_number_from_birth_year(birth_year, age_reference_year, possible_age_numbers) {
	const year = Number(birth_year);
	if (!Number.isFinite(year) || !Number.isFinite(Number(age_reference_year))) return null;
	const age_numbers = [...new Set((possible_age_numbers || [])
		.map((age_number) => Number(age_number))
		.filter((age_number) => Number.isFinite(age_number)))]
		.sort((a, b) => a - b);
	for (let index = 0; index < age_numbers.length; index += 1) {
		const age_number = age_numbers[index];
		const range = get_youth_birth_year_range(age_number, age_reference_year);
		if (!range) continue;
		if (index === 0 && year >= range.from) {
			return age_number;
		}
		const younger_range = get_youth_birth_year_range(age_numbers[index - 1], age_reference_year);
		if (younger_range && year >= range.from && year < younger_range.from) {
			return age_number;
		}
	}
	return null;
}

function normalize_certificate_discipline_code(value) {
	const normalized = String(value || '').trim().toUpperCase();
	if (!normalized || normalized === '*' || normalized === 'ALL') {
		return '';
	}
	return normalized.replace(/\s+/g, '');
}

function normalize_certificate_discipline_replacements(value) {
	const result = [];
	if (!Array.isArray(value)) {
		return result;
	}
	for (const replacement of value) {
		if (!replacement || typeof replacement !== 'object') continue;
		const discipline = normalize_certificate_discipline_code(replacement.discipline);
		const replace = String(replacement.replace || '').trim();
		if (!discipline || !replace) continue;
		result.push({
			discipline,
			replace,
		});
	}
	return result;
}

function get_certificate_discipline_replacements(tournament, options = {}) {
	if (Array.isArray(options.certificate_discipline_replacements)) {
		return normalize_certificate_discipline_replacements(options.certificate_discipline_replacements);
	}
	return normalize_certificate_discipline_replacements(tournament?.certificate_discipline_replacements);
}

function get_certificate_discipline_label(event_info, replacements) {
	const code = normalize_certificate_discipline_code(event_info?.code);
	for (const replacement of replacements || []) {
		if (replacement.discipline === code) {
			return replacement.replace;
		}
	}
	return event_info?.disziplin || '';
}

function parse_place_range(match_name) {
	const normalized = String(match_name || '').trim();
	const direct_match = /^(\d+)\s*\/\s*(\d+)$/.exec(normalized);
	if (direct_match) {
		return {
			place_from: Number(direct_match[1]),
			place_to: Number(direct_match[2]),
		};
	}

	const named_places = new Map([
		['Finale', [1, 2]],
		['3/4', [3, 4]],
		['5/6', [5, 6]],
		['7/8', [7, 8]],
		['9/10', [9, 10]],
		['11/12', [11, 12]],
		['13/14', [13, 14]],
		['15/16', [15, 16]],
		['17/18', [17, 18]],
		['19/20', [19, 20]],
		['21/22', [21, 22]],
		['23/24', [23, 24]],
		['25/26', [25, 26]],
		['27/28', [27, 28]],
		['29/30', [29, 30]],
		['31/32', [31, 32]],
	]);
	const named_range = named_places.get(normalized);
	if (!named_range) return null;
	return {
		place_from: named_range[0],
		place_to: named_range[1],
	};
}

function get_winner_team_index(match) {
	if (typeof match?.team1_won === 'boolean') {
		return match.team1_won ? 0 : 1;
	}
	if (match?.btp_winner === 1 || match?.btp_winner === 2) {
		return match.btp_winner - 1;
	}
	return null;
}

function is_group_match(match) {
	const match_name = String(match?.setup?.match_name || '').trim();
	const phase_block_key = String(match?.setup?.phase_block_key || '').trim();
	return /^G\d+$/i.test(match_name) || /^G\d+$/i.test(phase_block_key);
}

function get_team_key(team) {
	const players = Array.isArray(team?.players) ? team.players : [];
	return players.map((player) => {
		if (player?.btp_id != null) return `btp:${player.btp_id}`;
		if (player?.name) return `name:${player.name}`;
		return `player:${JSON.stringify(player || null)}`;
	}).join('|');
}

function get_draw_event_name_index(matches) {
	const draw_event_names = new Map();
	for (const match of matches || []) {
		const setup = match?.setup || {};
		if (setup.draw_id == null) continue;
		const event_name = normalize_certificate_event_name(setup.event_name);
		if (event_name) {
			draw_event_names.set(String(setup.draw_id), event_name);
		}
	}
	return draw_event_names;
}

function certificate_event_codes_are_compatible(source_info, candidate_info) {
	if (!source_info || !candidate_info) return false;
	if (!source_info.kind || source_info.kind !== candidate_info.kind) return false;
	if (source_info.code === candidate_info.code) return true;
	if (source_info.kind === 'single') {
		return ['E', 'S'].includes(candidate_info.code) || ['E', 'S'].includes(source_info.code);
	}
	if (source_info.kind === 'double') {
		return candidate_info.code === 'D' || source_info.code === 'D';
	}
	return false;
}

function certificate_entry_can_identify_age(source_info, entry_info) {
	if (!source_info || !entry_info) return false;
	if (source_info.kind === 'single') {
		return entry_info.kind === 'single';
	}
	if (source_info.kind === 'double') {
		return entry_info.kind === 'double' || entry_info.kind === 'single';
	}
	return true;
}

function get_tournament_certificate_events(tournament) {
	if (Array.isArray(tournament?.events?.events)) return tournament.events.events;
	if (Array.isArray(tournament?.events)) return tournament.events;
	return [];
}

function get_senior_certificate_team_key(team) {
	return (team?.players || []).map(player => get_team_key({players: [player]})).sort().join('|');
}

function get_senior_certificate_age_context(event_name, matches, placements, existing_event_names, reference_year, basis) {
	const info = parse_event_name(event_name);
	if (!/^O\d+(?:\+\d+)+$/.test(info.ak)) return null;
	const ages = [...new Set(info.ak.slice(1).split('+').map(Number))].sort((a, b) => a - b);
	const is_season = basis === 'season' || basis === 'previous_season';
	const is_previous = basis === 'previous_calendar' || basis === 'previous_season';
	// Calendar year is the default. For the optional DBV season (August–July),
	// SpO §1(5), SpO-DB §10(2) use the 1 January following its start.
	const years = new Set(matches.map(match => {
		const date = /^(\d{4})-(\d{2})-\d{2}$/.exec(match?.setup?.scheduled_date || '');
		return date && Number(date[2]) >= 1 && Number(date[2]) <= 12
			? Number(date[1]) + (is_season && Number(date[2]) >= 8 ? 1 : 0) : null;
	}).filter(Boolean));
	const current_year = reference_year || (years.size === 1 ? [...years][0] : null);
	const year = current_year ? current_year - (is_previous ? 1 : 0) : null;
	const context = {ages, year, is_season, is_previous, team_ages: new Map(), candidates: [], starter_counts: new Map(), unavailable_reason: ''};
	if (!year) {
		context.unavailable_reason = is_season
			? 'Für die O-Aufteilung fehlt eine eindeutige Spielsaison in den Spielterminen.'
			: 'Für die O-Aufteilung fehlt ein eindeutiges Kalenderjahr in den Spielterminen.';
		return context;
	}
	const teams = new Map();
	for (const team of [...matches.flatMap(match => match?.setup?.teams || []), ...placements.map(placement => placement.team)]) {
		if (is_certificate_starter_team(team)) teams.set(get_senior_certificate_team_key(team), team);
	}
	for (const [key, team] of teams) {
		const birth_years = team.players.map(get_player_birth_year);
		if (birth_years.some(birth_year => !Number.isInteger(birth_year) || birth_year < 1900 || birth_year > year)) {
			context.unavailable_reason = 'Für die O-Aufteilung werden die Geburtsjahre aller Teilnehmer benötigt. Bitte die fehlenden Angaben in BTP ergänzen und synchronisieren.';
			return context;
		}
		// In doubles the younger partner determines the eligible senior class.
		const age = year - Math.max(...birth_years) - 1;
		const age_number = ages.filter(number => number <= age).pop();
		if (age_number == null) {
			context.unavailable_reason = 'Die Geburtsjahre passen nicht zu den O-Altersklassen am gewählten Stichtag. Bitte Geburtsjahre, Spieltermine und die Auswahl Kalenderjahr/Saison prüfen.';
			return context;
		}
		context.team_ages.set(key, age_number);
	}
	const existing_ages = new Set(existing_event_names.filter(name => name !== event_name).map(parse_event_name)
		.filter(other => /^O\d+$/.test(other.ak) && certificate_event_codes_are_compatible(info, other))
		.map(other => parse_age_group_number(other.ak)));
	for (const age of ages.slice(1)) {
		const count = [...context.team_ages.values()].filter(number => number >= age).length;
		if (count && !existing_ages.has(age)) {
			context.candidates.push(age);
			context.starter_counts.set(age, count);
		}
	}
	return context;
}

function get_senior_certificate_age_note({year, is_season, is_previous}) {
	const period = is_season
		? `${is_previous ? 'Letzte Saison' : 'Saison'} ${year - 1}/${String(year).slice(-2)} (DBV)`
		: `${is_previous ? 'Letztes Kalenderjahr' : 'Kalenderjahr'} ${year}`;
	return `${period} · Stichtag 01.01.${year}; bei Doppel und Mixed zählt der jüngere Partner.`;
}

function get_certificate_age_class_candidates(
	event_entry,
	tournament,
	event_matches = [],
	draw_event_names = new Map(),
	age_reference_year = null,
	existing_event_names = []
) {
	const source_info = parse_event_name(event_entry?.event_name);
	const source_age_number = parse_age_group_number(source_info.ak);
	if (source_age_number == null) return [];
	const candidates = new Set();
	const existing_age_numbers = new Set();
	for (const event_name of existing_event_names || []) {
		const normalized_event_name = normalize_certificate_event_name(event_name);
		if (!normalized_event_name || normalized_event_name === event_entry?.event_name) continue;
		const candidate_info = parse_event_name(normalized_event_name);
		const candidate_age_number = parse_age_group_number(candidate_info.ak);
		if (candidate_age_number == null || candidate_age_number >= source_age_number) continue;
		if (!certificate_event_codes_are_compatible(source_info, candidate_info)) continue;
		existing_age_numbers.add(candidate_age_number);
	}
	if (parse_age_group_type(source_info.ak) === 'U' && age_reference_year != null) {
		const possible_age_numbers = get_possible_certificate_youth_age_numbers(source_age_number, existing_age_numbers);
		for (const match of event_matches || []) {
			if (normalize_certificate_event_name(match?.setup?.event_name) !== event_entry?.event_name) continue;
			for (const team of match?.setup?.teams || []) {
				if (!is_certificate_starter_team(team)) continue;
				const age_number = get_team_certificate_age_number(
					team,
					draw_event_names,
					event_entry.event_name,
					possible_age_numbers,
					age_reference_year
				);
				for (const candidate_age_number of possible_age_numbers) {
					if (
						age_number != null
						&& age_number <= candidate_age_number
						&& candidate_age_number < source_age_number
						&& !existing_age_numbers.has(candidate_age_number)
					) {
						candidates.add(candidate_age_number);
					}
				}
			}
		}
	}
	return [...candidates].sort((a, b) => a - b);
}

function normalize_certificate_age_class_splits(value) {
	const result = new Map();
	if (!value || typeof value !== 'object') return result;
	for (const [event_name, age_groups] of Object.entries(value)) {
		const normalized_event_name = normalize_certificate_event_name(event_name);
		if (!normalized_event_name || !Array.isArray(age_groups)) continue;
		const normalized_age_groups = [...new Set(age_groups
			.map((age_group) => String(age_group || '').replace(/\s+/g, '').toUpperCase())
			.filter((age_group) => /^[UO]\d+$/.test(age_group)))]
			.sort((a, b) => cbts_utils.natcmp(a, b));
		if (normalized_age_groups.length > 0) {
			result.set(normalized_event_name, new Set(normalized_age_groups));
		}
	}
	return result;
}

function get_enabled_certificate_age_class_splits(tournament, options = {}) {
	if (options.certificate_age_class_splits instanceof Map) {
		return options.certificate_age_class_splits;
	}
	return normalize_certificate_age_class_splits(
		options.certificate_age_class_splits || tournament?.certificate_age_class_splits
	);
}

function get_player_certificate_age_number(
	player,
	draw_event_names,
	fallback_event_name,
	candidate_age_numbers = [],
	age_reference_year = null
) {
	const fallback_info = parse_event_name(fallback_event_name);
	const fallback_age_number = parse_age_group_number(fallback_info.ak);
	const birth_year = get_player_birth_year(player);
	if (birth_year != null && age_reference_year != null) {
		const birth_age_number = get_youth_age_number_from_birth_year(
			birth_year,
			age_reference_year,
			[fallback_age_number, ...candidate_age_numbers]
		);
		if (birth_age_number != null) return birth_age_number;
	}
	const age_numbers = [];
	for (const draw_id of Object.keys(player?.entries || {})) {
		const entry_event_name = draw_event_names.get(String(draw_id));
		if (!entry_event_name) continue;
		const entry_info = parse_event_name(entry_event_name);
		if (!certificate_entry_can_identify_age(fallback_info, entry_info)) continue;
		const age_number = parse_age_group_number(entry_info.ak);
		if (age_number != null) {
			age_numbers.push(age_number);
		}
	}
	if (age_numbers.length > 0) {
		return Math.min(...age_numbers);
	}
	return fallback_age_number;
}

function get_team_certificate_age_number(
	team,
	draw_event_names,
	fallback_event_name,
	candidate_age_numbers = [],
	age_reference_year = null
) {
	const player_age_numbers = (team?.players || [])
		.map((player) => get_player_certificate_age_number(
			player,
			draw_event_names,
			fallback_event_name,
			candidate_age_numbers,
			age_reference_year
		))
		.filter((age_number) => age_number != null);
	if (player_age_numbers.length === 0) {
		return parse_age_group_number(parse_event_name(fallback_event_name).ak);
	}
	return Math.max(...player_age_numbers);
}

function is_placeholder_player(player) {
	const name = String(player?.name || '').trim();
	return /^(Gewinner|Verlierer)\s+#/i.test(name);
}

function is_certificate_starter_team(team) {
	const players = Array.isArray(team?.players) ? team.players : [];
	return players.length > 0 && players.some((player) => player && !is_placeholder_player(player));
}

function clone_team(team) {
	return JSON.parse(JSON.stringify(team || null));
}

function get_score_totals(match) {
	const totals = {
		sets_for: [0, 0],
		points_for: [0, 0],
	};
	if (!Array.isArray(match?.network_score)) {
		return totals;
	}
	for (const set of match.network_score) {
		if (!Array.isArray(set) || set.length < 2) continue;
		const team1 = Number(set[0]) || 0;
		const team2 = Number(set[1]) || 0;
		totals.points_for[0] += team1;
		totals.points_for[1] += team2;
		if (team1 > team2) {
			totals.sets_for[0] += 1;
		} else if (team2 > team1) {
			totals.sets_for[1] += 1;
		}
	}
	return totals;
}

function compare_group_stats(a, b) {
	if (a.matches_won !== b.matches_won) return b.matches_won - a.matches_won;
	const a_set_diff = a.sets_for - a.sets_against;
	const b_set_diff = b.sets_for - b.sets_against;
	if (a_set_diff !== b_set_diff) return b_set_diff - a_set_diff;
	const a_point_diff = a.points_for - a.points_against;
	const b_point_diff = b.points_for - b.points_against;
	if (a_point_diff !== b_point_diff) return b_point_diff - a_point_diff;
	if (a.points_for !== b.points_for) return b.points_for - a.points_for;
	return 0;
}

function sort_group_tie_group(group, pair_results) {
	if (group.length !== 2) return null;
	const left = group[0];
	const right = group[1];
	const pair_key = [left.team_key, right.team_key].sort().join('::');
	const pair = pair_results.get(pair_key);
	if (!pair || pair.winner_team_key == null) return null;
	if (pair.winner_team_key === left.team_key) return [left, right];
	if (pair.winner_team_key === right.team_key) return [right, left];
	return null;
}

function compute_group_placements(matches, event_name) {
	const context = get_group_match_context(matches, event_name);
	if (!context.valid || !context.complete) return [];
	const standings = context.standings;
	const pair_results = context.pair_results;

	const base_sorted = [...standings.values()].sort((a, b) => {
		const cmp = compare_group_stats(a, b);
		if (cmp !== 0) return cmp;
		return a.team_key.localeCompare(b.team_key);
	});

	const resolved = [];
	for (let idx = 0; idx < base_sorted.length;) {
		const group = [base_sorted[idx]];
		idx += 1;
		while (idx < base_sorted.length && compare_group_stats(group[0], base_sorted[idx]) === 0) {
			group.push(base_sorted[idx]);
			idx += 1;
		}
		if (group.length === 1) {
			resolved.push(group[0]);
			continue;
		}
		const tie_break = sort_group_tie_group(group, pair_results);
		if (!tie_break) return [];
		resolved.push(...tie_break);
	}

	return resolved.map((entry, index) => ({
		place_from: index + 1,
		place_to: index + 1,
		team: clone_team(entry.team),
		source: 'group_matches',
		confidence: 'derived',
		event_name,
	}));
}

function get_btp_stage_ranking_entries(stage_matches, event_name) {
	for (const match of stage_matches || []) {
		if (!Array.isArray(match?.setup?.btp_group_rankings) || match.setup.btp_group_rankings.length === 0) continue;
		return match.setup.btp_group_rankings
			.map((entry) => ({
				place_from: Number(entry.place_from),
				place_to: Number(entry.place_to ?? entry.place_from),
				team: clone_team(entry.team),
				event_name: entry.event_name || event_name,
				source: entry.source || 'btp_ranking',
				confidence: entry.confidence || 'authoritative',
				}))
				.filter((entry) => Number.isFinite(entry.place_from) && Number.isFinite(entry.place_to) && entry.team)
				.sort((a, b) => a.place_from - b.place_from);
	}
	return [];
}

function get_stable_btp_group_placements(stage_matches, event_name) {
	const context = get_group_match_context(stage_matches, event_name);
	if (!context.valid) return [];
	const rankings = get_btp_stage_ranking_entries(stage_matches, event_name);
	const locked_placements = [];
	const locked_team_keys = new Set();

	for (const entry of rankings) {
		if (entry.place_from !== entry.place_to) break;
		const team_key = get_team_key(entry.team);
		const stats = context.standings.get(team_key);
		if (!stats) break;
		const max_other_wins = [...context.standings.values()]
			.filter((other) => other.team_key !== team_key && !locked_team_keys.has(other.team_key))
			.reduce((max_wins, other) => Math.max(max_wins, other.matches_won + other.remaining_matches), -1);
		if (stats.matches_won <= max_other_wins) break;
		locked_team_keys.add(team_key);
		locked_placements.push({
			...entry,
			source: entry.source || 'btp_ranking',
			confidence: context.complete ? 'authoritative' : 'stable_prefix',
		});
	}

	return locked_placements;
}

function get_btp_stage_placements(stage_matches, event_name) {
	if (!stage_matches_are_complete(stage_matches)) {
		return get_stable_btp_group_placements(stage_matches, event_name);
	}
	return get_btp_stage_ranking_entries(stage_matches, event_name);
}

function get_exact_stage_placements(stage_matches, event_name) {
	const exact_placements = [];
	for (const match of stage_matches || []) {
		const match_event_name = normalize_certificate_event_name(match?.setup?.event_name);
		if (match_event_name !== event_name) continue;
		const winner_team_index = get_winner_team_index(match);
		if (winner_team_index == null) continue;
		const range = parse_place_range(match?.setup?.match_name);
		if (!range) continue;
		if ((range.place_to - range.place_from) !== 1) continue;
		if (!match?.setup?.teams || match.setup.teams.length < 2) continue;
		exact_placements.push({
			place_from: range.place_from,
			place_to: range.place_from,
			team: clone_team(match.setup.teams[winner_team_index]),
			event_name,
			source: 'placement_match',
			confidence: 'exact',
		});
		exact_placements.push({
			place_from: range.place_to,
			place_to: range.place_to,
			team: clone_team(match.setup.teams[winner_team_index === 0 ? 1 : 0]),
			event_name,
			source: 'placement_match',
			confidence: 'exact',
		});
	}
	return exact_placements.sort((a, b) => a.place_from - b.place_from);
}

function compute_event_placements(matches, event_name) {
	const stage_matches = get_certificate_placement_stage_matches(matches, event_name);
	const exact = get_exact_stage_placements(stage_matches, event_name);
	if (exact.length > 0) {
		return exact;
	}
	const btp = get_btp_stage_placements(stage_matches, event_name);
	if (btp.length > 0) {
		return btp;
	}
	const grouped = compute_group_placements(stage_matches, event_name);
	if (grouped.length > 0) {
		return grouped;
	}
	return [];
}

function get_player_display_name(player) {
	if (!player) return '';
	if (player.name) return player.name;
	const firstname = player.firstname || '';
	const lastname = player.lastname || '';
	return `${firstname} ${lastname}`.trim();
}

function format_place_label(place_from, place_to) {
	if (place_from === place_to) {
		return `${place_from}. Platz`;
	}
	return `${place_from}.-${place_to}. Platz`;
}

function get_latest_scheduled_match_info(matches, event_name) {
	let latest = null;
	for (const match of matches || []) {
		if (normalize_certificate_event_name(match?.setup?.event_name) !== event_name) continue;
		const scheduled_date = String(match?.setup?.scheduled_date || '').trim();
		if (!scheduled_date) continue;
		const scheduled_time = String(match?.setup?.scheduled_time_str || '').trim();
		const timestamp = `${scheduled_date} ${scheduled_time || '00:00'}`;
		if (!latest || timestamp > latest.timestamp) {
			latest = {
				date: scheduled_date,
				time: scheduled_time,
				timestamp,
			};
		}
	}
	return latest;
}

function get_certificate_event_starter_count(matches, event_name) {
	const team_keys = new Set();
	let max_ranked_place = 0;
	for (const match of matches || []) {
		if (normalize_certificate_event_name(match?.setup?.event_name) !== event_name) continue;
		const rankings = Array.isArray(match?.setup?.btp_group_rankings) ? match.setup.btp_group_rankings : [];
		for (const ranking of rankings) {
			if (is_certificate_starter_team(ranking?.team)) {
				const team_key = get_team_key(ranking.team);
				if (team_key) team_keys.add(team_key);
				const place_to = Number(ranking.place_to ?? ranking.place_from);
				if (Number.isFinite(place_to)) {
					max_ranked_place = Math.max(max_ranked_place, place_to);
				}
			}
		}
		for (const team of match?.setup?.teams || []) {
			if (!is_certificate_starter_team(team)) continue;
			const team_key = get_team_key(team);
			if (team_key) team_keys.add(team_key);
		}
	}
	return Math.max(team_keys.size, max_ranked_place);
}

function get_certificate_age_class_starter_counts(
	matches,
	event_name,
	draw_event_names,
	candidate_age_numbers = [],
	age_reference_year = null
) {
	const counts = new Map();
	const team_keys_by_age = new Map();
	for (const match of matches || []) {
		if (normalize_certificate_event_name(match?.setup?.event_name) !== event_name) continue;
		for (const team of match?.setup?.teams || []) {
			if (!is_certificate_starter_team(team)) continue;
			const event_age_number = parse_age_group_number(parse_event_name(event_name).ak);
			const possible_age_numbers = get_possible_certificate_youth_age_numbers(event_age_number, candidate_age_numbers);
			const team_age_number = get_team_certificate_age_number(
				team,
				draw_event_names,
				event_name,
				possible_age_numbers,
				age_reference_year
			);
			if (team_age_number == null) continue;
			for (const age_number of candidate_age_numbers || []) {
				if (event_age_number != null && age_number >= event_age_number) continue;
				if (team_age_number > age_number) continue;
				if (!team_keys_by_age.has(age_number)) {
					team_keys_by_age.set(age_number, new Set());
				}
				const team_key = get_team_key(team);
				if (team_key) team_keys_by_age.get(age_number).add(team_key);
			}
		}
	}
	for (const [age_number, team_keys] of team_keys_by_age) {
		counts.set(age_number, team_keys.size);
	}
	return counts;
}

function get_enabled_certificate_age_numbers_for_event(event_entry) {
	const age_groups = event_entry?.certificate_age_class_splits instanceof Map
		? event_entry.certificate_age_class_splits.get(event_entry.event_name)
		: null;
	if (!age_groups) return new Set();
	const allowed_age_numbers = new Set(event_entry?.age_class_candidates || []);
	return new Set([...age_groups]
		.filter(age_group => parse_age_group_type(age_group) === (event_entry.senior_age_context ? 'O' : 'U'))
		.map((age_group) => parse_age_group_number(age_group))
		.filter((age_number) => age_number != null && allowed_age_numbers.has(age_number)));
}

function get_team_certificate_age_number_for_event_entry(team, event_entry) {
	const event_age_number = parse_age_group_number(event_entry?.ak);
	return get_team_certificate_age_number(
		team,
		event_entry?.draw_event_names || new Map(),
		event_entry?.event_name || '',
		get_possible_certificate_youth_age_numbers(event_age_number, event_entry?.age_class_candidates || []),
		event_entry?.age_reference_year || null
	);
}

function get_team_certificate_split_age_number(team, event_entry) {
	if (event_entry.senior_age_context) {
		const age = event_entry.senior_age_context.team_ages.get(get_senior_certificate_team_key(team));
		return [...get_enabled_certificate_age_numbers_for_event(event_entry)]
			.filter(number => age != null && number <= age).sort((a, b) => b - a)[0] || null;
	}
	const event_age_number = parse_age_group_number(event_entry?.ak);
	const exact_age_number = get_team_certificate_age_number_for_event_entry(team, event_entry);
	if (exact_age_number == null || event_age_number == null) return null;
	return [...get_enabled_certificate_age_numbers_for_event(event_entry)]
		.filter((age_number) => age_number < event_age_number && exact_age_number <= age_number)
		.sort((a, b) => a - b)[0] || null;
}

function get_certificate_assigned_age_class_starter_counts(event_entry) {
	const counts = new Map();
	if (event_entry.senior_age_context) {
		const enabled = [...get_enabled_certificate_age_numbers_for_event(event_entry)].sort((a, b) => b - a);
		for (const age of event_entry.senior_age_context.team_ages.values()) {
			const assigned = enabled.find(number => number <= age);
			if (assigned != null) counts.set(assigned, (counts.get(assigned) || 0) + 1);
		}
		return counts;
	}
	const team_keys_by_age = new Map();
	for (const match of event_entry?.event_matches || []) {
		if (normalize_certificate_event_name(match?.setup?.event_name) !== event_entry?.event_name) continue;
		for (const team of match?.setup?.teams || []) {
			if (!is_certificate_starter_team(team)) continue;
			const age_number = get_team_certificate_split_age_number(team, event_entry);
			if (age_number == null) continue;
			if (!team_keys_by_age.has(age_number)) {
				team_keys_by_age.set(age_number, new Set());
			}
			const team_key = get_team_key(team);
			if (team_key) team_keys_by_age.get(age_number).add(team_key);
		}
	}
	for (const [age_number, team_keys] of team_keys_by_age) {
		counts.set(age_number, team_keys.size);
	}
	return counts;
}

function renumber_certificate_placements(placements, event_name) {
	return (placements || [])
		.slice()
		.sort((a, b) => a.place_from - b.place_from)
		.map((placement, index) => ({
			...placement,
			place_from: index + 1,
			place_to: index + 1,
			event_name,
		}));
}

function get_certificate_split_source_placements(event_entry) {
	const placements = event_entry.source_placements || event_entry.placements || [];
	if (!event_entry.senior_age_context) return placements;
	// An unresolved earlier overall place could still change any age-class rank.
	const exact = placements.filter(placement => placement.place_from === placement.place_to);
	const resolved = new Set(exact.map(placement => placement.place_from));
	let prefix = 0;
	while (resolved.has(prefix + 1)) prefix += 1;
	return exact.filter(placement => placement.place_from <= prefix);
}

function apply_certificate_parent_age_class_splits(event_entry) {
	const split_age_numbers = get_enabled_certificate_age_numbers_for_event(event_entry);
	if (split_age_numbers.size === 0) return event_entry;
	const assigned_starter_counts = get_certificate_assigned_age_class_starter_counts(event_entry);
	const filtered_placements = renumber_certificate_placements(
		get_certificate_split_source_placements(event_entry).filter((placement) => {
			return get_team_certificate_split_age_number(placement.team, event_entry) == null;
		}),
		event_entry.event_name
	);
	const excluded_starter_count = [...split_age_numbers]
		.reduce((count, age_number) => count + (assigned_starter_counts.get(age_number) || 0), 0);
	event_entry.placements = filtered_placements;
	event_entry.available_places = new Set(filtered_placements.map((placement) => placement.place_from));
	event_entry.starter_count = Math.max(0, Number(event_entry.starter_count || 0) - excluded_starter_count);
	event_entry.assigned_age_class_starter_counts = assigned_starter_counts;
	if (event_entry.senior_age_context) {
		const remaining = event_entry.senior_age_context.ages.filter(age => age < Math.min(...split_age_numbers));
		event_entry.ak = 'O' + remaining.join('+');
		event_entry.label = `${event_entry.disziplin} ${event_entry.ak}`;
		const pending_from = filtered_placements.length + 1;
		event_entry.pending_place_ranges = pending_from <= event_entry.starter_count
			? [{place_from: pending_from, place_to: Number.MAX_SAFE_INTEGER, label: `${pending_from}. Platz der ${event_entry.ak}-Wertung unsicher`}]
			: [];
	}
	return event_entry;
}

function build_certificate_age_class_entries(event_entry, max_place) {
	const placements = get_certificate_split_source_placements(event_entry);
	const starter_counts = event_entry?.age_class_starter_counts || new Map();
	const assigned_starter_counts = event_entry?.assigned_age_class_starter_counts
		|| get_certificate_assigned_age_class_starter_counts(event_entry);
	const candidate_age_numbers = event_entry?.age_class_candidates || [];
	const available_places = event_entry?.available_places instanceof Set
		? (event_entry.source_available_places || event_entry.available_places)
		: new Set(event_entry?.available_places || []);
	const entries = [];
	const enabled_age_numbers = get_enabled_certificate_age_numbers_for_event(event_entry);
	const age_type = event_entry.senior_age_context ? 'O' : 'U';
	const ages = [...new Set([...starter_counts.keys(), ...candidate_age_numbers])]
		.filter((age_number) => (assigned_starter_counts.get(age_number) || 0) > 0)
		.filter((age_number) => enabled_age_numbers.has(age_number))
		.sort((a, b) => a - b);
	for (const age_number of ages) {
		const age_group = format_age_group(age_number, age_type);
		const filtered_placements = placements
			.filter((placement) => available_places.has(placement.place_from))
			.filter((placement) => get_team_certificate_split_age_number(placement.team, event_entry) === age_number)
			.sort((a, b) => a.place_from - b.place_from)
			.map((placement, index) => ({
				...placement,
				place_from: index + 1,
				place_to: index + 1,
				event_name: `${event_entry.event_name}::age:${age_group}`,
				source_event_name: event_entry.event_name,
				certificate_age_group: age_group,
				source: placement.source,
				confidence: placement.confidence,
			}));
		const entry = {
			key: `${event_entry.event_name}::age:${age_group}`,
			event_name: event_entry.event_name,
			source_event_name: event_entry.event_name,
			label: `${event_entry.disziplin} ${age_group} (aus ${event_entry.source_ak || event_entry.ak})`,
			disziplin: event_entry.disziplin,
			ak: age_group,
			code: event_entry.code,
			kind: event_entry.kind,
			available_places: new Set(filtered_placements.map((placement) => placement.place_from)),
			starter_count: assigned_starter_counts.get(age_number) || 0,
			pending_place_ranges: [],
			latest_scheduled_date: event_entry.latest_scheduled_date || '',
			latest_scheduled_time: event_entry.latest_scheduled_time || '',
			latest_scheduled_timestamp: event_entry.latest_scheduled_timestamp || '',
			placements: filtered_placements,
			is_age_class_split: true,
			...(event_entry.corrected_places ? {corrected_places:[...event_entry.corrected_places]} : {}),
			certificate_age_group: age_group,
		};
		const expected_place_count = get_expected_certificate_place_count(entry, max_place || Infinity);
		if (filtered_placements.length < Math.min(expected_place_count, entry.starter_count || expected_place_count)) {
			const pending_from = filtered_placements.length + 1;
			entry.pending_place_ranges = [{
				place_from: pending_from,
				place_to: Number.MAX_SAFE_INTEGER,
				label: `${pending_from}. Platz der ${age_group}-Wertung unsicher`,
			}];
		}
		entries.push(entry);
	}
	return entries;
}

function get_pending_certificate_place_ranges(matches, event_name) {
	const ranges_by_key = new Map();
	const stage_matches = get_certificate_placement_stage_matches(matches, event_name);
	for (const match of stage_matches) {
		if (normalize_certificate_event_name(match?.setup?.event_name) !== event_name) continue;
		if (get_winner_team_index(match) != null) continue;
		const range = parse_place_range(match?.setup?.match_name);
		if (!range) continue;
		// Playoffs such as 13/16 affect that whole range, not the top places.
		if (range.place_from < 1 || range.place_to <= range.place_from) continue;
		const key = `${range.place_from}:${range.place_to}`;
		ranges_by_key.set(key, {
			place_from: range.place_from,
			place_to: range.place_to,
			label: `${range.place_from}/${range.place_to}`,
		});
	}
	const pending_ranges = [...ranges_by_key.values()].sort((a, b) => a.place_from - b.place_from);
	if (pending_ranges.length > 0) {
		return pending_ranges;
	}
	if (stage_matches.length > 0 && !stage_matches_are_complete(stage_matches)) {
		const stable_group_placements = get_stable_btp_group_placements(stage_matches, event_name);
		const pending_from = stable_group_placements.length + 1;
		const has_group_matches = stage_matches.some((match) => is_group_match(match));
		return [{
			place_from: pending_from,
			place_to: Number.MAX_SAFE_INTEGER,
			label: has_group_matches && pending_from > 1
				? `${pending_from}. Platz der Gruppe unsicher`
				: (has_group_matches ? '1. Platz der Gruppe unsicher' : 'Spiele'),
		}];
	}
	return [];
}

function append_certificate_rows_for_placement(rows, base_row, players, include_swapped_double_rows) {
	const spieler_1 = get_player_display_name(players[0]);
	const spieler_2 = get_player_display_name(players[1]);
	rows.push({
		...base_row,
		spieler_1,
		spieler_2,
	});
	if (include_swapped_double_rows && spieler_1 && spieler_2) {
		rows.push({
			...base_row,
			spieler_1: spieler_2,
			spieler_2: spieler_1,
		});
	}
}

function certificate_details(tournament, options) {
	const title = {
		...split_tournament_title(tournament?.name, tournament),
	};
	if (options.veranstaltung_1 != null) {
		title.veranstaltung_1 = String(options.veranstaltung_1 || '').trim();
	}
	if (options.veranstaltung_2 != null) {
		title.veranstaltung_2 = String(options.veranstaltung_2 || '').trim();
	}
	const ort = options.ort != null
		? String(options.ort || '').trim()
		: String(tournament?.certificate_export_location || '').trim();
	const now = options.now || new Date();
	const datum = normalize_certificate_date(options.datum, now);
	return {...title, ...(ort ? { ort } : {}), datum};
}

function certificate_document_dates(rows, matches, tournament, options) {
	// Document-only tokens keep the established CSV/XLSX row format unchanged.
	if (!options.include_document_dates) return rows;
	const now = options.now || new Date();
	const today = tournament?.system_timezone
		? new Intl.DateTimeFormat('de-DE', {timeZone: tournament.system_timezone, day: '2-digit', month: '2-digit', year: 'numeric'}).format(now)
		: format_date_for_certificate(now);
	const event_matches = build_event_match_index(matches), latest_dates = new Map();
	return rows.map(row => {
		const event_name = row.source_event_name || String(row.event_name || '').split('::age:')[0];
		if (!latest_dates.has(event_name)) {
			const latest = get_latest_scheduled_match_info(event_matches.get(event_name) || [], event_name);
			latest_dates.set(event_name, /^\d{4}-\d{2}-\d{2}$/.test(latest?.date || '') ? normalize_certificate_date(latest.date) : '');
		}
		return {...row, datum_heute: today, datum_letztes_spiel: latest_dates.get(event_name)};
	});
}

function build_certificate_rows(matches, tournament, options = {}) {
	if (options.manual_certificates === true) return build_manual_certificate_rows(matches, tournament, options);
	const details = certificate_details(tournament, options);
	const selected_event_names = options.selected_event_names instanceof Set
		? options.selected_event_names
		: null;
	const selected_certificate_keys = options.selected_certificate_keys instanceof Set
		? options.selected_certificate_keys
		: null;
	const max_place = Number.isFinite(Number(options.max_place))
		? Number(options.max_place)
		: Infinity;
	const include_swapped_double_rows =
		options.certificate_export_double_swapped_entries_enabled != null
			? !!options.certificate_export_double_swapped_entries_enabled
			: !!tournament?.certificate_export_double_swapped_entries_enabled;
	const certificate_discipline_replacements = get_certificate_discipline_replacements(tournament, options);
	const rows = [];
	const event_match_index = build_event_match_index(matches);
	const event_names = [...event_match_index.keys()];
	const certificate_age_class_splits = get_enabled_certificate_age_class_splits(tournament, options);
	const event_entries = build_certificate_event_stats(matches, {
		max_place,
		tournament,
		certificate_discipline_replacements,
		age_reference_year: options.age_reference_year,
		certificate_senior_age_basis: options.certificate_senior_age_basis,
		certificate_age_class_splits,
		certificate_placement_overrides: options.certificate_placement_overrides,
	});
	const event_entry_by_name = new Map(event_entries.map((event_entry) => [event_entry.event_name, event_entry]));

	for (const event_name of event_names) {
		if (selected_certificate_keys) {
			if (!selected_certificate_keys.has(event_name)) continue;
		} else if (selected_event_names && !selected_event_names.has(event_name)) {
			continue;
		}
		const event_entry = event_entry_by_name.get(event_name);
		if (!event_entry) continue;
		const event_info = parse_event_name(event_entry.ak ? `${event_entry.code} ${event_entry.ak}` : event_name);
		const placements = event_entry.placements || compute_event_placements(event_match_index.get(event_name) || [], event_name);
		for (const entry of placements) {
			if (entry.place_from !== entry.place_to) continue;
			if (entry.place_from > max_place) continue;
			const players = entry.team?.players || [];
				append_certificate_rows_for_placement(rows, {
					...details,
					disziplin: get_certificate_discipline_label(event_info, certificate_discipline_replacements),
				ak: event_info.ak,
				platz: format_place_label(entry.place_from, entry.place_to),
				event_name,
				place: entry.place_from,
				}, players, include_swapped_double_rows && event_info.kind === 'double');
		}
	}

	if (selected_certificate_keys) {
		for (const event_entry of event_entries) {
			for (const split_entry of build_certificate_age_class_entries(event_entry, max_place)) {
				if (!selected_certificate_keys.has(split_entry.key)) continue;
				const event_info = parse_event_name(`${split_entry.code} ${split_entry.ak}`);
				for (const entry of split_entry.placements || []) {
					if (entry.place_from !== entry.place_to) continue;
					if (entry.place_from > max_place) continue;
					const players = entry.team?.players || [];
						append_certificate_rows_for_placement(rows, {
							...details,
							disziplin: get_certificate_discipline_label(event_info, certificate_discipline_replacements),
						ak: event_info.ak,
						platz: format_place_label(entry.place_from, entry.place_to),
						event_name: split_entry.key,
						place: entry.place_from,
						}, players, include_swapped_double_rows && event_info.kind === 'double');
				}
			}
		}
	}

	rows.sort((a, b) => {
		let cmp = cbts_utils.natcmp(a.ak, b.ak);
		if (cmp !== 0) return cmp;
		cmp = cbts_utils.natcmp(a.disziplin, b.disziplin);
		if (cmp !== 0) return cmp;
		return Number(b.place || 0) - Number(a.place || 0);
	});

	return certificate_document_dates(rows, matches, tournament, options);
}

function manual_certificate_key(event_name, team) {
	const players = team.players.map(player => player.btp_id != null
		? ['btp', String(player.btp_id)] : ['name', get_player_display_name(player), player.club || '']);
	players.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
	return 'manual:' + encodeURIComponent(JSON.stringify([event_name, players])).replace(/\./g, '%2E');
}

function get_manual_certificate_age_choices(event_names, tournament) {
	const imported = new Map(get_tournament_certificate_events(tournament).map(event => [normalize_certificate_event_name(event.name), event]));
	const names = [...new Set([...event_names, ...imported.keys()])];
	const descriptions = names.map(name => {
		const info = parse_event_name(name), match = /^([OU])(\d+(?:\+\d+)*)$/.exec(info.ak), event = imported.get(name);
		const type = match?.[1], ages = match ? match[2].split('+').map(Number) : [];
		return {name, info, type, ages, min: Number(event?.min_age) || 0, max: Number(event?.max_age) || 0};
	});
	const result = new Map();
	for (const source of descriptions) {
		if (!source.type) {result.set(source.name, []);continue;}
		const senior = source.type === 'O';
		const family = descriptions.filter(other => other.type === source.type && certificate_event_codes_are_compatible(source.info, other.info));
		const known = descriptions.filter(other => other.type === source.type).flatMap(other => other.ages);
		const standard = senior
			? Array.from({length: Math.max(0, Math.floor(Math.min(120, source.max || Math.max(...known)) / 5))}, (_, index) => (index + 1) * 5)
			: CERTIFICATE_YOUTH_AGE_NUMBERS;
		const within_range = (event, age) => {
			if (senior) {
				const lower = event.min > 0 ? event.min : Math.min(...event.ages);
				const upper = event.max > 0 ? event.max : event.min > 0 ? Infinity : Math.max(...event.ages);
				return age >= lower && age <= upper;
			}
			const upper = event.max > 0 ? event.max + 1 : Math.max(...event.ages);
			const lower = event.min > 0 ? event.min + 1 : event.ages.length > 1 ? Math.min(...event.ages) : 0;
			return age >= lower && age <= upper;
		};
		const choices = [...new Set([...standard, ...source.ages])].filter(age => {
			if (!within_range(source, age)) return false;
			// Named classes anchor ownership. Intermediate O classes follow the next
			// lower anchor; U classes follow the next higher one. This also handles
			// a combined event surrounding a separately played class.
			const owners = family.flatMap(other => within_range(other, age) || other.min === 0 && other.max === 0
				? other.ages.filter(anchor => senior ? anchor <= age : anchor >= age).map(anchor => ({name: other.name, anchor})) : []);
			if (!owners.length) return true;
			const boundary = senior ? Math.max(...owners.map(owner => owner.anchor)) : Math.min(...owners.map(owner => owner.anchor));
			return !owners.some(owner => owner.anchor === boundary && owner.name !== source.name);
		}).sort((a, b) => a - b).map(age => format_age_group(age, source.type));
		result.set(source.name, choices);
	}
	return result;
}

function get_manual_certificate_entries(matches, tournament, options = {}) {
	const event_matches = build_event_match_index(matches);
	const stats = new Map(build_certificate_event_stats(matches, {...options, tournament, max_place: Infinity, include_age_class_splits: false}).map(event => [event.event_name, event]));
	const edits = new Map((options.certificate_manual_entries || tournament?.certificate_manual_entries || []).map(entry => [entry.key, entry]));
	const age_choices = get_manual_certificate_age_choices([...event_matches.keys()], tournament);
	const entries = [];
	for (const event_name of event_matches.keys()) {
		const event = stats.get(event_name) || {event_name, placements: []};
		const info = parse_event_name(event.event_name), participants = new Map();
		const label = [get_certificate_discipline_label(info, get_certificate_discipline_replacements(tournament, options)), info.ak].filter(Boolean).join(' ');
		// Always rank from the original sporting result, before automatic age splits.
		const placements = event.source_placements || event.placements;
		const teams = [...(event_matches.get(event.event_name) || []).flatMap(match => match.setup?.teams || []), ...placements.map(placement => placement.team)];
		for (const team of teams) {
			const players = team?.players || [];
			if (players.length !== (info.kind === 'double' ? 2 : 1) || players.some(player => !get_player_display_name(player) || is_placeholder_player(player))) continue;
			const key = manual_certificate_key(event.event_name, team);
			const split_age = stats.has(event_name) ? get_team_certificate_split_age_number(team, event) : null;
			const ak = split_age == null ? (event.ak || info.ak) : format_age_group(split_age, event.senior_age_context ? 'O' : 'U');
			if (!participants.has(key)) participants.set(key, {key, source_event_name: event.event_name, label, kind: info.kind, players, ak, place: '', overall_label: 'Noch offen'});
		}
		for (const placement of placements) {
			if (!placement.team?.players) continue;
			const entry = participants.get(manual_certificate_key(event.event_name, placement.team));
			if (entry) {
				entry.overall_from = placement.place_from;entry.overall_to = placement.place_to;entry.overall_corrected = placement.source === 'certificate_override';
				entry.overall_label = format_place_label(placement.place_from, placement.place_to);
			}
		}
		for (const entry of participants.values()) {
			const edit = edits.get(entry.key);
			if (edit) entry.ak = String(edit.ak ?? ''); // Legacy saved places are deliberately ignored.
			entry.age_options = age_choices.get(event_name) || [];
			entry.source_ak = info.ak;
			entry.name = entry.players.map(get_player_display_name).join(' / ');
		}
		const ordered = [...participants.values()].sort((a, b) => (a.overall_from || Infinity) - (b.overall_from || Infinity) || cbts_utils.natcmp(a.name, b.name));
		const counts = new Map(), rank_counts = new Map();
		for (const entry of ordered) rank_counts.set(entry.overall_from, (rank_counts.get(entry.overall_from) || 0) + 1);
		let next_place = 1, earlier_open = false;
		for (const entry of ordered) {
			const age = entry.ak.trim().toLocaleUpperCase('de');
			// Only a continuous, unambiguous sporting ranking can establish the order
			// within an age class. Include all starters, regardless of export selection.
			if (entry.overall_from !== next_place || entry.overall_from !== entry.overall_to || rank_counts.get(entry.overall_from) !== 1) earlier_open = true;
			if (!age || age.length > 40) {
				entry.place_reason = 'Bitte eine Altersklasse angeben.';
				earlier_open = true;
			} else if (earlier_open) {
				entry.place_reason = 'Die sportliche Rangfolge oder die Altersklassenzuordnung davor ist noch nicht vollständig geklärt.';
			} else {
				const place = (counts.get(age) || 0) + 1;counts.set(age, place);
				entry.place = String(place);next_place++;
			}
			entries.push(entry);
		}
	}
	return entries.sort((a, b) => cbts_utils.natcmp(a.label, b.label) || (a.overall_from || Infinity) - (b.overall_from || Infinity) || cbts_utils.natcmp(a.name, b.name));
}

function build_manual_certificate_rows(matches, tournament, options) {
	const selected = options.selected_certificate_keys;
	if (!(selected instanceof Set)) return [];
	const rows = [], details = certificate_details(tournament, options), replacements = get_certificate_discipline_replacements(tournament, options);
	const swapped = options.certificate_export_double_swapped_entries_enabled ?? tournament?.certificate_export_double_swapped_entries_enabled;
	for (const entry of get_manual_certificate_entries(matches, tournament, options)) {
		const place = Number(entry.place), ak = entry.ak.trim();
		if (!selected.has(entry.key) || !ak || ak.length > 40 || !Number.isSafeInteger(place) || place < 1) continue;
		append_certificate_rows_for_placement(rows, {...details,
			event_name: entry.key, source_event_name: entry.source_event_name,
			disziplin: get_certificate_discipline_label(parse_event_name(entry.source_event_name), replacements),
			ak, place, platz: format_place_label(place, place),
		}, entry.players, !!swapped && entry.kind === 'double');
	}
	return certificate_document_dates(rows, matches, tournament, options);
}

function build_certificate_preview_rows(matches, tournament, options = {}) {
	const kind = options.kind === 'double' ? 'double' : 'single';
	const settings = {...options, certificate_export_double_swapped_entries_enabled: false};
	if (options.manual_certificates === true) return build_certificate_rows(matches, tournament, settings).filter(row => (row.spieler_2 ? 'double' : 'single') === kind);
	const rows = build_certificate_rows(matches, tournament, {...settings, selected_certificate_keys: null, selected_event_names: null})
		.filter(row => (row.spieler_2 ? 'double' : 'single') === kind);
	if (rows.length) return rows;
	const details = certificate_details(tournament, settings), replacements = get_certificate_discipline_replacements(tournament, settings);
	const selected = new Set([...(options.selected_certificate_keys || [])].map(key => key.split('::age:')[0]));
	const candidates = [...(matches || [])].sort((left, right) => Number(selected.has(normalize_certificate_event_name(right?.setup?.event_name))) - Number(selected.has(normalize_certificate_event_name(left?.setup?.event_name))));
	const seen = new Set();
	for (const match of candidates) {
		const event_name = normalize_certificate_event_name(match?.setup?.event_name), info = parse_event_name(event_name);
		if (!event_name || info.kind !== kind) continue;
		for (const team of match.setup.teams || []) {
			const players = team?.players || [];
			if (players.length !== (kind === 'double' ? 2 : 1) || players.some(player => !get_player_display_name(player) || is_placeholder_player(player))) continue;
			const identity = JSON.stringify([event_name, players.map(player => player.btp_id ?? get_player_display_name(player)).sort()]);
			if (seen.has(identity)) continue;seen.add(identity);
			append_certificate_rows_for_placement(rows, {...details, event_name, disziplin: get_certificate_discipline_label(info, replacements), ak: info.ak, platz: '1. Platz', preview_placement: true}, players, false);
		}
	}
	if (!rows.length) rows.push({...details, spieler_1: 'Max Mustermann', spieler_2: kind === 'double' ? 'Hans Dampf' : '', disziplin: kind === 'double' ? 'Doppel' : 'Einzel', ak: '', platz: '1. Platz', preview_sample: true, preview_placement: true});
	return certificate_document_dates(rows, matches, tournament, settings);
}

function certificate_rows_to_table(rows) {
	const header = [
		'Veranstaltung #1',
		'Veranstaltung #2',
		'Ort',
		'Datum',
		'Disziplin',
		'AK',
		'Platz',
		'Spieler #1',
		'Spieler #2',
	];

	const table = rows.map((row) => ([
		row.veranstaltung_1,
		row.veranstaltung_2,
		row.ort,
		row.datum,
		row.disziplin,
		row.ak,
		row.platz,
		row.spieler_1,
		row.spieler_2,
	]));
	table.unshift(header);
	return table;
}

function get_certificate_placement_entries(matches, event_name, tournament = {}, options = {}) {
	const event_matches = build_event_match_index(matches).get(event_name) || [];
	const kind = parse_event_name(event_name).kind, participants = new Map();
	for (const team of event_matches.flatMap(match => match.setup?.teams || [])) {
		const players = team?.players || [];
		if (players.length !== (kind === 'double' ? 2 : 1) || players.some(player => !get_player_display_name(player) || is_placeholder_player(player))) continue;
		const key = manual_certificate_key(event_name, team);
		if (!participants.has(key)) participants.set(key, {key, team, name:players.map(get_player_display_name).join(' / ')});
	}
	for (const placement of compute_event_placements(event_matches, event_name)) {
		if (!placement.team?.players) continue;
		const entry = participants.get(manual_certificate_key(event_name, placement.team));
		if (entry && placement.place_from === placement.place_to) entry.original_place = placement.place_from;
	}
	const edits = options.certificate_placement_overrides ?? tournament.certificate_placement_overrides ?? [];
	const applied = (btsCertificatePlacements.validate(edits) ? [] : edits).filter(entry => entry.event_name === event_name && participants.has(entry.key));
	const occupied = new Set(applied.map(entry => entry.place));
	for (const entry of participants.values()) entry.place = occupied.has(entry.original_place) ? null : entry.original_place;
	for (const edit of applied) Object.assign(participants.get(edit.key), {place:edit.place, corrected:true});
	return [...participants.values()].sort((a,b) => (a.place || Infinity) - (b.place || Infinity) || cbts_utils.natcmp(a.name,b.name));
}

function apply_certificate_placement_overrides(matches, event_name, tournament, options, placements, pending) {
	const saved=options.certificate_placement_overrides ?? tournament.certificate_placement_overrides;
	if (!Array.isArray(saved) || !saved.some(entry=>entry?.event_name===event_name)) return {placements,pending};
	const entries = get_certificate_placement_entries(matches, event_name, tournament, options), corrected = entries.filter(entry => entry.corrected);
	if (!corrected.length) return {placements, pending};
	const keys = new Set(corrected.map(entry => entry.key)), places = new Set(corrected.map(entry => entry.place));
	const next = placements.filter(placement => !keys.has(placement.team?.players ? manual_certificate_key(event_name, placement.team) : '')
		&& ![...places].some(place => place >= placement.place_from && place <= placement.place_to));
	next.push(...corrected.map(entry => ({place_from:entry.place, place_to:entry.place, team:clone_team(entry.team), event_name, source:'certificate_override', confidence:'manual'})));
	next.sort((a,b) => a.place_from - b.place_from);
	const remaining = pending.flatMap(range => {
		const segments = [];let from = range.place_from;
		for (const place of [...places].filter(place => place >= from && place <= range.place_to).sort((a,b) => a-b)) {
			if (from < place) segments.push({...range, place_from:from, place_to:place-1});
			from = place+1;
		}
		if (from <= range.place_to) segments.push({...range, place_from:from});
		return segments;
	});
	return {placements:next, pending:remaining, corrected:corrected.map(entry => entry.place)};
}

function get_certificate_placement_issues(matches, event_entry, max_place) {
	const event_name = event_entry.source_event_name || event_entry.event_name;
	const ranges = get_relevant_certificate_pending_ranges(event_entry,max_place);
	if (!ranges.length) return [];
	const issues = [];
	for (const match of get_certificate_placement_stage_matches(matches,event_name)) {
		if (get_winner_team_index(match) != null) continue;
		const range = parse_place_range(match.setup?.match_name) || {place_from:1, place_to:Number.MAX_SAFE_INTEGER};
		if (!ranges.some(pending => pending.place_from <= range.place_to && pending.place_to >= range.place_from)) continue;
		issues.push({match_id:match._id || '', match_num:match.setup?.match_num, match_name:match.setup?.match_name || '',
			stage_name:match.setup?.stage_name || '', teams:(match.setup?.teams || []).map(team => (team.players || []).map(get_player_display_name).join(' / ') || 'Teilnehmer noch offen'),
			reason:match.setup?.state === 'finished' ? 'Als beendet markiert, aber es ist kein Sieger gespeichert.' : 'Es ist noch kein Sieger gespeichert.'});
	}
	return issues;
}

function build_certificate_event_stats(matches, options = {}) {
	const event_map = new Map();
	const replacements = get_certificate_discipline_replacements(options.tournament, options);
	const event_match_index = build_event_match_index(matches);
	const draw_event_names = get_draw_event_name_index(matches);
	const age_reference_year = options.age_reference_year || infer_certificate_age_reference_year(matches);
	const requested_senior_age_basis = options.certificate_senior_age_basis ?? options.tournament?.certificate_senior_age_basis;
	const senior_age_basis = ['season', 'previous_calendar', 'previous_season'].includes(requested_senior_age_basis) ? requested_senior_age_basis : 'calendar';
	const certificate_age_class_splits = options.certificate_age_class_splits instanceof Map
		? options.certificate_age_class_splits
		: get_enabled_certificate_age_class_splits(options.tournament, options);
	const event_names = [...event_match_index.keys()];
	for (const event_name of event_names) {
		const event_matches = event_match_index.get(event_name) || [];
		const result = apply_certificate_placement_overrides(event_matches, event_name, options.tournament || {}, options,
			compute_event_placements(event_matches, event_name), get_pending_certificate_place_ranges(event_matches, event_name));
		const placements = result.placements, pending_place_ranges = result.pending;
		if (placements.length === 0 && pending_place_ranges.length === 0) continue;
		if (!event_map.has(event_name)) {
			const parsed = parse_event_name(event_name);
			const discipline = get_certificate_discipline_label(parsed, replacements);
			const candidate_entry = {
				event_name,
				ak: parsed.ak,
				code: parsed.code,
				kind: parsed.kind,
			};
			const senior_age_context = get_senior_certificate_age_context(event_name, event_matches, placements, event_names, options.age_reference_year, senior_age_basis);
			const age_class_candidates = senior_age_context ? senior_age_context.candidates : get_certificate_age_class_candidates(
				candidate_entry,
				options.tournament,
				event_matches,
				draw_event_names,
				age_reference_year,
				event_names
			);
			const age_class_starter_counts = senior_age_context ? senior_age_context.starter_counts : get_certificate_age_class_starter_counts(
				event_matches,
				event_name,
				draw_event_names,
				age_class_candidates,
				age_reference_year
			);
			const event_age_number = parse_age_group_number(parsed.ak);
			const active_age_class_candidates = [...new Set([
				...age_class_candidates,
				...age_class_starter_counts.keys(),
			])]
				.filter((age_number) => senior_age_context || (event_age_number != null && age_number < event_age_number))
				.filter((age_number) => (age_class_starter_counts.get(age_number) || 0) > 0)
				.sort((a, b) => a - b);
			event_map.set(event_name, {
				event_name,
				label: parsed.ak ? `${discipline} ${parsed.ak}` : discipline,
				disziplin: discipline,
				ak: parsed.ak,
				code: parsed.code,
				kind: parsed.kind,
				available_places: new Set(),
				starter_count: senior_age_context && !senior_age_context.unavailable_reason
					? senior_age_context.team_ages.size : get_certificate_event_starter_count(event_matches, event_name),
				pending_place_ranges,
				...(result.corrected ? {corrected_places:result.corrected} : {}),
				placements,
				source_placements: placements,
				event_matches,
				draw_event_names,
				age_class_candidates: active_age_class_candidates,
				...(senior_age_context ? {senior_age_context, source_ak: parsed.ak} : {}),
				age_reference_year,
				certificate_age_class_splits,
				age_class_starter_counts,
			});
		}
		const event_entry = event_map.get(event_name);
		for (const placement of placements) {
			event_entry.available_places.add(placement.place_from);
			if (Number.isFinite(Number(placement.place_to))) {
				event_entry.starter_count = Math.max(event_entry.starter_count || 0, Number(placement.place_to));
			}
		}
		const latest_scheduled_match = get_latest_scheduled_match_info(event_matches, event_name);
		event_entry.latest_scheduled_date = latest_scheduled_match?.date || '';
		event_entry.latest_scheduled_time = latest_scheduled_match?.time || '';
		event_entry.latest_scheduled_timestamp = latest_scheduled_match?.timestamp || '';
	}
	const entries = [...event_map.values()];
	entries.forEach((event_entry) => {
		event_entry.source_available_places = new Set(event_entry.available_places);
	});
	entries.forEach(apply_certificate_parent_age_class_splits);
	if (options.include_age_class_splits) {
		for (const event_entry of [...entries]) {
			entries.push(...build_certificate_age_class_entries(event_entry, options.max_place));
		}
	}
	return entries.sort(compare_certificate_event_entries);
}

function compare_certificate_event_entries(a, b) {
	const a_group = a.source_event_name || a.event_name;
	const b_group = b.source_event_name || b.event_name;
	if (a_group !== b_group) {
		let cmp = cbts_utils.natcmp(parse_event_name(a_group).ak, parse_event_name(b_group).ak);
		if (cmp !== 0) return cmp;
		cmp = cbts_utils.natcmp(a.disziplin, b.disziplin);
		if (cmp !== 0) return cmp;
		return cbts_utils.natcmp(a_group, b_group);
	}
	if (!!a.is_age_class_split !== !!b.is_age_class_split) {
		return a.is_age_class_split ? 1 : -1;
	}
	let cmp = cbts_utils.natcmp(a.ak, b.ak);
	if (cmp !== 0) return cmp;
	return cbts_utils.natcmp(a.key || a.event_name, b.key || b.event_name);
}

function get_certificate_event_options(matches, options = {}) {
	return build_certificate_event_stats(matches, {
		include_age_class_splits: options.include_age_class_splits,
		max_place: options.max_place,
		tournament: options.tournament,
		age_reference_year: options.age_reference_year,
		certificate_senior_age_basis: options.certificate_senior_age_basis,
		certificate_age_class_splits: options.certificate_age_class_splits,
		certificate_discipline_replacements: options.certificate_discipline_replacements,
		certificate_placement_overrides: options.certificate_placement_overrides,
	}).map((event_entry) => ({
		...(event_entry.key ? { key: event_entry.key } : {}),
		event_name: event_entry.event_name,
		...(event_entry.source_event_name ? { source_event_name: event_entry.source_event_name } : {}),
		label: event_entry.label,
		disziplin: event_entry.disziplin,
		ak: event_entry.ak,
		code: event_entry.code,
		kind: event_entry.kind,
		available_places: [...event_entry.available_places].sort((a, b) => a - b),
		...(event_entry.corrected_places ? {corrected_places:[...event_entry.corrected_places]} : {}),
		starter_count: event_entry.starter_count || 0,
		...(event_entry.pending_place_ranges && event_entry.pending_place_ranges.length > 0
			? { pending_place_ranges: event_entry.pending_place_ranges.map((range) => ({ ...range })) }
			: {}),
		latest_scheduled_date: event_entry.latest_scheduled_date || '',
		latest_scheduled_time: event_entry.latest_scheduled_time || '',
		latest_scheduled_timestamp: event_entry.latest_scheduled_timestamp || '',
		...(event_entry.age_reference_year ? { age_reference_year: event_entry.age_reference_year } : {}),
		...(event_entry.age_class_candidates && event_entry.age_class_candidates.length > 0
			? { age_class_candidates: event_entry.age_class_candidates.map(age => format_age_group(age, event_entry.senior_age_context ? 'O' : 'U')) }
			: {}),
		...(event_entry.senior_age_context?.unavailable_reason ? {age_class_split_unavailable_reason: event_entry.senior_age_context.unavailable_reason} : {}),
		...(event_entry.senior_age_context?.year ? {age_class_split_note: get_senior_certificate_age_note(event_entry.senior_age_context)} : {}),
		...(event_entry.is_age_class_split ? { is_age_class_split: true } : {}),
		...(event_entry.certificate_age_group ? { certificate_age_group: event_entry.certificate_age_group } : {}),
	}));
}

function get_expected_certificate_place_count(event_entry, max_place) {
	const limit = Number(max_place);
	if (limit === Infinity) {
		const starter_count = Number(event_entry?.starter_count);
		if (Number.isFinite(starter_count) && starter_count > 0) {
			return starter_count;
		}
		const available_places = event_entry?.available_places instanceof Set
			? [...event_entry.available_places]
			: event_entry?.available_places || [];
		return available_places.reduce((max_available_place, place) => Math.max(max_available_place, Number(place) || 0), 0);
	}
	if (!Number.isFinite(limit) || limit < 1) {
		return 0;
	}
	const starter_count = Number(event_entry?.starter_count);
	return Number.isFinite(starter_count) && starter_count > 0
		? Math.min(limit, starter_count)
		: limit;
}

function get_relevant_certificate_pending_ranges(event_entry, max_place) {
	const expected_place_count = get_expected_certificate_place_count(event_entry, max_place);
	if (expected_place_count < 1) return [];
	const pending_place_ranges = event_entry?.pending_place_ranges || [];
	return pending_place_ranges.filter((range) => {
		const place_from = Number(range?.place_from);
		const place_to = Number(range?.place_to);
		return Number.isFinite(place_from) && Number.isFinite(place_to) && place_from <= expected_place_count && place_to >= 1;
	});
}

function get_relevant_certificate_available_places(event_entry, max_place) {
	const expected_place_count = get_expected_certificate_place_count(event_entry, max_place);
	if (expected_place_count < 1) return [];
	const available_places = event_entry?.available_places instanceof Set
		? [...event_entry.available_places]
		: event_entry?.available_places || [];
	return available_places
		.map((place) => Number(place))
		.filter((place) => Number.isFinite(place) && place >= 1 && place <= expected_place_count)
		.sort((a, b) => a - b);
}

function event_is_complete_for_max_place(event_entry, max_place) {
	const expected_place_count = get_expected_certificate_place_count(event_entry, max_place);
	if (expected_place_count < 1) {
		return false;
	}
	const available_places = new Set(get_relevant_certificate_available_places(event_entry, max_place));
	if (get_relevant_certificate_pending_ranges(event_entry, max_place).length > 0) {
		return false;
	}
	for (let place = 1; place <= expected_place_count; place += 1) {
		if (!available_places.has(place)) {
			return false;
		}
	}
	return true;
}

function export_winners(options = {}) {
	return export_certificate_file('csv', options);
}

function build_certificate_export_data(options = {}) {
	const rows = build_certificate_rows(curt.matches, curt, {
		now: new Date(),
		...options,
	});
	const table = certificate_rows_to_table(rows);
	return {
		rows,
		table,
	};
}

function make_xlsx(table) {
	const xlsx_api = get_xlsx_api();
	const worksheet = xlsx_api.utils.aoa_to_sheet(table);
	const workbook = xlsx_api.utils.book_new();
	xlsx_api.utils.book_append_sheet(workbook, worksheet, 'Urkunden');
	return xlsx_api.write(workbook, {
		bookType: 'xlsx',
		type: 'array',
	});
}

function export_certificate_file(format, options = {}) {
	const { table } = build_certificate_export_data(options);
	if (format === 'xlsx') {
		const xlsx_data = make_xlsx(table);
		const blob = new Blob([xlsx_data], {
			type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		});
		save_file(blob, 'urkunden.xlsx');
		return;
	}

	const csv = make_csv(table);
	const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
	save_file(blob, 'urkunden.csv');
}

return {
	get_certificate_placement_entries,
	get_certificate_placement_issues,
	get_manual_certificate_entries,
	build_certificate_rows,
	build_certificate_preview_rows,
	build_certificate_export_data,
	certificate_rows_to_table,
	build_certificate_event_stats,
	event_is_complete_for_max_place,
	export_certificate_file,
	export_winners,
	infer_certificate_age_reference_year,
	format_place_label,
	get_relevant_certificate_available_places,
	get_relevant_certificate_pending_ranges,
	get_certificate_event_options,
	make_xlsx,
	make_csv,
	normalize_certificate_date,
	normalize_certificate_event_name,
	parse_event_name,
	parse_place_range,
	split_tournament_title,
};

})();

/*@DEV*/
if ((typeof module !== 'undefined') && (typeof require !== 'undefined')) {
	var cbts_utils = require('./cbts_utils');
	var btsCertificatePlacements = require('./certificate_placements');
	var xlsx = require('xlsx');
	var save_file = function() {};
	try {
		save_file = require('../bup/bup/js/save_file.js');
	} catch (e) {
		try {
			save_file = require('../bup/js/save_file.js');
		} catch (ignored) {
		}
	}

	module.exports = ccsvexport;
}
/*/@DEV*/
