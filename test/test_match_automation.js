'use strict';

const assert = require('assert');

const {_describe, _it} = require('./tutils.js');

const match_automation = require('../bts/match_automation.js');

function make_scoring_format(overrides = {}) {
	return {
		numSets: 3,
		set_points: {
			end_points: 21,
			max_points: 30,
		},
		last_set_points: {
			end_points: 21,
			max_points: 30,
		},
		...overrides,
	};
}

function make_match({ network_score, now_on_court = true, team1_won = null } = {}) {
	return {
		network_score,
		team1_won,
		setup: {
			now_on_court,
		},
	};
}

function make_preparation_match(overrides = {}) {
	const setup_overrides = overrides.setup || {};
	const match = {
		_id: overrides._id || 'm1',
		match_order: overrides.match_order,
		team1_won: overrides.team1_won ?? null,
		setup: {
			state: 'scheduled',
			is_match: true,
			incomplete: false,
			match_num: 1,
			scheduled_date: '2026-04-07',
			scheduled_time_str: '10:00',
			location_id: null,
			court_id: null,
			teams: [
				{ players: [{ _id: 'p1' }] },
				{ players: [{ _id: 'p2' }] },
			],
			...setup_overrides,
		},
	};
	if (overrides.btp_match_ids) {
		match.btp_match_ids = overrides.btp_match_ids;
	}
	if (overrides.btp_player_ids) {
		match.btp_player_ids = overrides.btp_player_ids;
	}
	return match;
}

function make_court(overrides = {}) {
	return {
		_id: overrides._id || 'c1',
		location_id: overrides.location_id || 'l1',
		is_active: overrides.is_active !== false,
		match_id: overrides.match_id ?? null,
		...overrides,
	};
}

function make_location(overrides = {}) {
	return {
		_id: overrides._id || 'l1',
		name: overrides.name || 'Location 1',
		...overrides,
	};
}

function make_tournament(overrides = {}) {
	return {
		key: overrides.key || 't1',
		courts: overrides.courts || [],
		matches: overrides.matches || [],
		locations: overrides.locations || [],
		umpires: overrides.umpires || [],
		btp_settings: overrides.btp_settings || {},
		...overrides,
	};
}

function make_official(overrides = {}) {
	return {
		_id: overrides._id || 'o1',
		umpire_wait: overrides.umpire_wait ?? null,
		service_judge_wait: overrides.service_judge_wait ?? null,
		...overrides,
	};
}

function make_realistic_location_fixture() {
	const location = make_location({ _id: 'l-hall', name: 'BTS Halle' });
	const courts = [
		make_court({ _id: 'c-free', location_id: location._id, is_active: true, match_id: null }),
		make_court({ _id: 'c-on', location_id: location._id, is_active: true, match_id: 'm-live' }),
		make_court({ _id: 'c-off', location_id: location._id, is_active: false, match_id: 'm-disabled-live' }),
	];
	const matches = [
		make_preparation_match({
			_id: 'm-live',
			setup: {
				state: 'oncourt',
				now_on_court: true,
				court_id: 'c-on',
				match_num: 10,
				scheduled_time_str: '10:00',
				needs_preparation_successor: true,
			},
		}),
		make_preparation_match({
			_id: 'm-disabled-live',
			setup: {
				state: 'oncourt',
				now_on_court: true,
				court_id: 'c-off',
				match_num: 11,
				scheduled_time_str: '10:00',
				needs_preparation_successor: true,
			},
		}),
		make_preparation_match({
			_id: 'm-prepared',
			setup: {
				state: 'preparation',
				location_id: location._id,
				match_num: 12,
				scheduled_time_str: '10:15',
			},
		}),
		make_preparation_match({
			_id: 'm-eligible-1',
			match_order: 1,
			setup: {
				match_num: 13,
				location_id: location._id,
				scheduled_time_str: '10:30',
			},
		}),
		make_preparation_match({
			_id: 'm-eligible-2',
			match_order: 2,
			setup: {
				match_num: 14,
				location_id: location._id,
				scheduled_time_str: '10:45',
			},
		}),
	];

	return make_tournament({
		call_preparation_matches_automatically_enabled: true,
		locations: [location],
		courts,
		matches,
	});
}

_describe('match automation', () => {
	_it('returns false when no side leads in the current set', () => {
		const match = make_match({
			network_score: [[10, 10]],
		});

		assert.strictEqual(
			match_automation.can_leader_finish_match_within_rallies(match, make_scoring_format(), 5),
			false
		);
	});

	_it('returns false when the leader cannot finish the match within n rallies', () => {
		const match = make_match({
			network_score: [[21, 18], [9, 7]],
		});

		assert.strictEqual(
			match_automation.can_leader_finish_match_within_rallies(match, make_scoring_format(), 11),
			false
		);
	});

	_it('returns true when the leader can finish the match within n rallies', () => {
		const match = make_match({
			network_score: [[21, 18], [10, 7]],
		});

		assert.strictEqual(
			match_automation.can_leader_finish_match_within_rallies(match, make_scoring_format(), 11),
			true
		);
	});

	_it('allows rallies to carry over into the next set', () => {
		const match = make_match({
			network_score: [[18, 15]],
		});

		assert.strictEqual(
			match_automation.can_leader_finish_match_within_rallies(match, make_scoring_format(), 25),
			true
		);
	});

	_it('returns false when carried-over rallies still do not finish the match', () => {
		const match = make_match({
			network_score: [[18, 15]],
		});

		assert.strictEqual(
			match_automation.can_leader_finish_match_within_rallies(match, make_scoring_format(), 20),
			false
		);
	});

	_it('returns false in deuce when no side leads', () => {
		const match = make_match({
			network_score: [[21, 18], [20, 20]],
		});

		assert.strictEqual(
			match_automation.can_leader_finish_match_within_rallies(match, make_scoring_format(), 1),
			false
		);
	});

	_it('returns zero preparation need when no successors and no free courts exist', () => {
		const result = match_automation.calculate_location_preparation_need({
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: true, match_id: 'm1' },
			],
			matches: [
				{
					_id: 'm1',
					setup: {
						now_on_court: true,
						court_id: 'c1',
					},
				},
			],
		}, 'l1');

		assert.deepStrictEqual(result, {
			location_id: 'l1',
			active_court_count: 1,
			successor_need_count: 0,
			free_court_count: 0,
			required_preparation_count: 0,
			successor_court_ids: [],
			successor_match_ids: [],
			free_court_ids: [],
			demand_court_ids: [],
		});
	});

	_it('tracks a free active court separately from preparation successor need', () => {
		const result = match_automation.calculate_location_preparation_need({
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: true, match_id: null },
			],
			matches: [],
		}, 'l1');

		assert.strictEqual(result.successor_need_count, 0);
		assert.strictEqual(result.free_court_count, 1);
		assert.strictEqual(result.required_preparation_count, 1);
		assert.deepStrictEqual(result.free_court_ids, ['c1']);
		assert.deepStrictEqual(result.demand_court_ids, ['c1']);
	});

	_it('counts a triggered on-court match towards preparation need', () => {
		const result = match_automation.calculate_location_preparation_need({
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: true, match_id: 'm1' },
			],
			matches: [
				{
					_id: 'm1',
					setup: {
						now_on_court: true,
						court_id: 'c1',
						needs_preparation_successor: true,
					},
				},
			],
		}, 'l1');

		assert.strictEqual(result.successor_need_count, 1);
		assert.strictEqual(result.free_court_count, 0);
		assert.strictEqual(result.required_preparation_count, 1);
		assert.deepStrictEqual(result.successor_court_ids, ['c1']);
		assert.deepStrictEqual(result.successor_match_ids, ['m1']);
		assert.deepStrictEqual(result.demand_court_ids, ['c1']);
	});

	_it('does not count successor need on inactive courts', () => {
		const result = match_automation.calculate_location_preparation_need({
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: false, match_id: 'm1' },
			],
			matches: [
				{
					_id: 'm1',
					setup: {
						now_on_court: true,
						court_id: 'c1',
						needs_preparation_successor: true,
					},
				},
			],
		}, 'l1');

		assert.strictEqual(result.active_court_count, 0);
		assert.strictEqual(result.successor_need_count, 0);
		assert.strictEqual(result.free_court_count, 0);
		assert.strictEqual(result.required_preparation_count, 0);
	});

	_it('uses only successor need as required preparation count', () => {
		const result = match_automation.calculate_location_preparation_need({
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: true, match_id: 'm1' },
				{ _id: 'c2', location_id: 'l1', is_active: true, match_id: 'm2' },
				{ _id: 'c3', location_id: 'l1', is_active: true, match_id: null },
			],
			matches: [
				{
					_id: 'm1',
					setup: {
						now_on_court: true,
						court_id: 'c1',
						needs_preparation_successor: true,
					},
				},
				{
					_id: 'm2',
					setup: {
						now_on_court: true,
						court_id: 'c2',
						needs_preparation_successor: true,
					},
				},
			],
		}, 'l1');

		assert.strictEqual(result.successor_need_count, 2);
		assert.strictEqual(result.free_court_count, 1);
		assert.strictEqual(result.required_preparation_count, 3);
	});

	_it('ignores inactive or occupied courts', () => {
		const result = match_automation.calculate_location_preparation_need({
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: false, match_id: null },
				{ _id: 'c2', location_id: 'l1', is_active: true, match_id: 'm2' },
				{ _id: 'c3', location_id: 'l1', is_active: true, match_id: null },
			],
			matches: [
				{
					_id: 'm2',
					setup: {
						now_on_court: true,
						court_id: 'c2',
					},
				},
			],
		}, 'l1');

		assert.strictEqual(result.free_court_count, 1);
		assert.strictEqual(result.required_preparation_count, 1);
	});

	_it('treats stale court match references as free when no match is actually on court', () => {
		const result = match_automation.calculate_location_preparation_need({
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: true, match_id: 'old-match' },
			],
			matches: [
				{
					_id: 'old-match',
					setup: {
						now_on_court: false,
						court_id: 'c1',
					},
				},
			],
		}, 'l1');

		assert.strictEqual(result.free_court_count, 1);
		assert.strictEqual(result.required_preparation_count, 1);
	});

	_it('only counts matches and courts of the requested location', () => {
		const result = match_automation.calculate_location_preparation_need({
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: true, match_id: 'm1' },
				{ _id: 'c2', location_id: 'l1', is_active: true, match_id: null },
				{ _id: 'c3', location_id: 'l2', is_active: true, match_id: null },
			],
			matches: [
				{
					_id: 'm1',
					setup: {
						now_on_court: true,
						court_id: 'c1',
						needs_preparation_successor: true,
					},
				},
				{
					_id: 'm2',
					setup: {
						now_on_court: true,
						court_id: 'c3',
						needs_preparation_successor: true,
					},
				},
			],
		}, 'l1');

		assert.strictEqual(result.successor_need_count, 1);
		assert.strictEqual(result.free_court_count, 1);
		assert.strictEqual(result.required_preparation_count, 2);
	});

	_it('caps required preparation count at the number of active courts', () => {
		const result = match_automation.calculate_location_preparation_need({
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: true, match_id: 'm1' },
			],
			matches: [
				{
					_id: 'm1',
					setup: {
						now_on_court: true,
						court_id: 'c1',
						needs_preparation_successor: true,
					},
				},
				{
					_id: 'm2',
					setup: {
						state: 'preparation',
						location_id: 'l1',
					},
				},
			],
		}, 'l1');

		assert.strictEqual(result.active_court_count, 1);
		assert.strictEqual(result.successor_need_count, 1);
		assert.strictEqual(result.free_court_count, 0);
		assert.strictEqual(result.required_preparation_count, 1);
	});

	_it('uses the default rally threshold for preparation successor state', () => {
		const match = make_match({
			network_score: [[21, 18], [10, 7]],
		});
		match.setup.scoring_format = make_scoring_format();

		const result = match_automation.calculate_preparation_successor_state(match, {});

		assert.strictEqual(result.rally_count, 11);
		assert.strictEqual(result.needs_preparation_successor, true);
		assert.ok(Number.isFinite(result.needs_preparation_successor_ts));
	});

	_it('preserves an existing preparation successor timestamp while the flag stays active', () => {
		const match = make_match({
			network_score: [[21, 18], [10, 7]],
		});
		match.setup.scoring_format = make_scoring_format();
		match.setup.needs_preparation_successor_ts = 12345;

		const result = match_automation.calculate_preparation_successor_state(match, {
			preparation_successor_rally_count: 11,
		});

		assert.strictEqual(result.needs_preparation_successor, true);
		assert.strictEqual(result.needs_preparation_successor_ts, 12345);
	});

	_it('subtracts already prepared matches for the same location', () => {
		const result = match_automation.calculate_location_preparation_status({
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: true, match_id: 'm1' },
				{ _id: 'c2', location_id: 'l1', is_active: true, match_id: null },
			],
			matches: [
				{
					_id: 'm1',
					setup: {
						now_on_court: true,
						court_id: 'c1',
						needs_preparation_successor: true,
					},
				},
				make_preparation_match({
					_id: 'm2',
					setup: {
						state: 'preparation',
						location_id: 'l1',
					},
				}),
			],
		}, 'l1');

		assert.strictEqual(result.required_preparation_count, 2);
		assert.strictEqual(result.current_preparation_count, 1);
		assert.strictEqual(result.missing_preparation_count, 1);
	});

	for (const [reason, setup] of [
		['incomplete flag', { incomplete: true }],
		['empty teams', { teams: [{ players: [] }, { players: [] }] }],
		['one unresolved team', { teams: [{ players: [{ _id: 'p1' }] }, { players: [] }] }],
		['missing teams', { teams: undefined }],
	]) {
		_it('does not let an old preparation block a free court with ' + reason, () => {
			const tournament = {
				call_preparation_matches_automatically_enabled: true,
				courts: [{ _id: 'c1', location_id: 'l1', is_active: true }],
				matches: [
					make_preparation_match({ _id: 'stale', setup: { state: 'preparation', location_id: 'l1', ...setup } }),
					make_preparation_match({ _id: 'next', setup: { match_num: 2, location_id: 'l1' } }),
				],
			};
			const selection = match_automation.calculate_location_preparation_selection(tournament, 'l1');
			assert.strictEqual(selection.current_preparation_count, 0);
			assert.strictEqual(selection.missing_preparation_count, 1);
			assert.deepStrictEqual(selection.auto_selected_matches.map(match => match._id), ['next']);
		});
	}

	_it('counts complete preparation teams while they still await check-in or a player pause', () => {
		const result = match_automation.calculate_location_preparation_status({
			courts: [{ _id: 'c1', location_id: 'l1', is_active: true }],
			matches: [make_preparation_match({ setup: {
				state: 'preparation', location_id: 'l1', teams: [
					{ players: [{ _id: 'p1', checked_in: false, last_time_on_court_ts: Date.now() }] },
					{ players: [{ _id: 'p2', checked_in: false }] },
				],
			} })],
		}, 'l1');
		assert.strictEqual(result.current_preparation_count, 1);
		assert.strictEqual(result.missing_preparation_count, 0);
	});

	_it('accepts a scheduled match explicitly assigned to the location', () => {
		const tournament = { courts: [], matches: [] };
		const match = make_preparation_match({
			setup: {
				location_id: 'l1',
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			true
		);
	});

	_it('accepts a scheduled match via a court assigned to the location', () => {
		const tournament = {
			courts: [
				{ _id: 'c1', location_id: 'l1' },
			],
			matches: [],
		};
		const match = make_preparation_match({
			setup: {
				court_id: 'c1',
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			true
		);
	});

	_it('accepts an unassigned match for any location', () => {
		const tournament = { courts: [], matches: [] };
		const match = make_preparation_match();

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			true
		);
	});

	_it('rejects a match assigned to another location', () => {
		const tournament = { courts: [], matches: [] };
		const match = make_preparation_match({
			setup: {
				location_id: 'l2',
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			false
		);
	});

	_it('rejects a match whose court belongs to another location', () => {
		const tournament = {
			courts: [
				{ _id: 'c2', location_id: 'l2' },
			],
			matches: [],
		};
		const match = make_preparation_match({
			setup: {
				court_id: 'c2',
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			false
		);
	});

	_it('rejects matches that are not clean scheduled candidates', () => {
		const tournament = { courts: [], matches: [] };
		const cases = [
			make_preparation_match({ setup: { state: 'preparation' } }),
			make_preparation_match({ setup: { state: 'oncourt' } }),
			make_preparation_match({ setup: { state: 'blocked' } }),
			make_preparation_match({ setup: { state: 'finished' } }),
			make_preparation_match({ setup: { state: 'draft' } }),
			make_preparation_match({ setup: { is_match: false } }),
			make_preparation_match({ setup: { incomplete: true } }),
			make_preparation_match({ team1_won: true }),
			make_preparation_match({
				setup: {
					teams: [
						{ players: [{ _id: 'p1' }] },
						{ players: [] },
					],
				},
			}),
		];

		cases.forEach((match) => {
			assert.strictEqual(
				match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
				false
			);
		});
	});

	_it('does not let a special result in another discipline block preparation', () => {
		const source = make_preparation_match({
			_id: 'retired-doubles',
			team1_won: true,
			setup: {
				event_name: 'JD U15',
				teams: [
					{ players: [{ _id: 'partner', btp_id: 2 }] },
					{ players: [{ _id: 'shared', btp_id: 1 }] },
				],
			},
		});
		source.score_status = 'retired';

		const target = make_preparation_match({
			_id: 'singles-target',
			setup: {
				event_name: 'JE U13',
				teams: [
					{ players: [{ _id: 'shared', btp_id: 1 }] },
					{ players: [{ _id: 'opponent', btp_id: 3 }] },
				],
			},
		});
		const tournament = { courts: [], matches: [source, target] };

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(target, 'l1', tournament),
			true
		);
	});

	_it('keeps special-result preparation blocks within the same discipline', () => {
		const source = make_preparation_match({
			_id: 'retired-group',
			team1_won: true,
			setup: {
				event_name: 'JE U13 - Gruppe A',
				teams: [
					{ players: [{ _id: 'opponent', btp_id: 2 }] },
					{ players: [{ _id: 'shared', btp_id: 1 }] },
				],
			},
		});
		source.score_status = 'retired';

		const target = make_preparation_match({
			_id: 'position-target',
			setup: {
				event_name: 'JE U13 - Position 1-4',
				teams: [
					{ players: [{ _id: 'shared', btp_id: 1 }] },
					{ players: [{ _id: 'other', btp_id: 3 }] },
				],
			},
		});
		const tournament = { courts: [], matches: [source, target] };

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(target, 'l1', tournament),
			false
		);
	});

	_it('reports preparation diagnostics for special results per discipline', () => {
		const source = make_preparation_match({
			_id: 'retired-doubles',
			team1_won: true,
			setup: {
				event_name: 'JD U15',
				teams: [
					{ players: [{ _id: 'partner', btp_id: 2 }] },
					{ players: [{ _id: 'shared', btp_id: 1, name: 'Shared Player' }] },
				],
			},
		});
		source.score_status = 'retired';

		const target = make_preparation_match({
			_id: 'singles-target',
			setup: {
				event_name: 'JE U13',
				teams: [
					{ players: [{ _id: 'shared', btp_id: 1, name: 'Shared Player' }] },
					{ players: [{ _id: 'opponent', btp_id: 3 }] },
				],
			},
		});
		const tournament = { courts: [], matches: [source, target] };

		let diagnostics = match_automation.calculate_match_preparation_diagnostics(target, 'l1', tournament);
		let special_result_rule = diagnostics.rules.find((rule) => rule.key === 'special_result_same_discipline');
		assert.strictEqual(special_result_rule.passed, true);

		source.setup.event_name = 'JE U13 - Gruppe A';
		target.setup.event_name = 'JE U13 - Position 1-4';

		diagnostics = match_automation.calculate_match_preparation_diagnostics(target, 'l1', tournament);
		special_result_rule = diagnostics.rules.find((rule) => rule.key === 'special_result_same_discipline');
		assert.strictEqual(special_result_rule.passed, false);
		assert(special_result_rule.detail.includes('Shared Player'));
	});

	_it('includes preparation diagnostics in location selection debug data', () => {
		const target = make_preparation_match({
			_id: 'm1',
			setup: {
				location_id: 'l1',
			},
		});
		const tournament = {
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: true, match_id: null },
			],
			matches: [target],
		};

		const selection = match_automation.calculate_location_preparation_selection(tournament, 'l1');

		assert(selection.diagnostics_by_match_id.m1);
		assert.strictEqual(selection.diagnostics_by_match_id.m1.match_id, 'm1');
		assert(selection.diagnostics_by_match_id.m1.rules.some((rule) => rule.key === 'participants_complete'));
	});

	_it('separates preparation criteria from the call window in diagnostics', () => {
		const tournament = {
			preparation_call_time_limit_before_scheduled_enabled: true,
			preparation_call_time_limit_before_scheduled_minutes: 15,
			courts: [],
			matches: [],
		};
		const match = make_preparation_match({
			setup: {
				scheduled_date: '2026-04-07',
				scheduled_time_str: '10:00',
			},
		});

		const diagnostics = match_automation.calculate_match_preparation_diagnostics(match, 'l1', tournament, {
			now_ts: Date.parse('2026-04-07T09:40:00'),
		});

		assert.strictEqual(diagnostics.criteria_eligible, true);
		assert.strictEqual(diagnostics.within_call_window, false);
		assert.strictEqual(diagnostics.eligible, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'participants_complete').group, 'criteria');
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'time_before_scheduled').group, 'window');
	});

	_it('uses a smaller rule set for manual preparation-call diagnostics', () => {
		const source = make_preparation_match({
			_id: 'source',
			team1_won: true,
			setup: {
				teams: [
					{ players: [{ _id: 'p1', btp_id: 1 }] },
					{ players: [{ _id: 'p2', btp_id: 2 }] },
				],
			},
		});
		const match = make_preparation_match({
			_id: 'target',
			setup: {
				state: 'preparation',
				preparation_call_deferred: true,
				teams: [
					{ players: [{ _id: 'p1', btp_id: 1, now_tablet_on_court: 'c1' }] },
					{ players: [{ _id: 'p3', btp_id: 3 }] },
				],
			},
		});
		const tournament = {
			preparation_call_no_player_active_as_tabletoperator_enabled: true,
			courts: [],
			matches: [source, match],
		};

		const diagnostics = match_automation.calculate_match_preparation_diagnostics(match, 'l1', tournament);

		assert.strictEqual(diagnostics.manual_eligible, true);
		assert.strictEqual(diagnostics.criteria_eligible, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'manual_state_callable').passed, true);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'state_scheduled').passed, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'not_deferred').passed, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'not_active_tabletoperator').passed, false);
	});

	_it('blocks manual preparation-call diagnostics while a player is playing', () => {
		const match = make_preparation_match({
			setup: {
				teams: [
					{ players: [{ _id: 'p1', now_playing_on_court: 'c1' }] },
					{ players: [{ _id: 'p2' }] },
				],
			},
		});
		const tournament = { courts: [], matches: [match] };

		const diagnostics = match_automation.calculate_match_preparation_diagnostics(match, 'l1', tournament);

		assert.strictEqual(diagnostics.manual_eligible, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'not_playing_on_court').passed, false);
	});

	_it('marks disabled preparation diagnostic rules', () => {
		const match = make_preparation_match();
		const tournament = { courts: [], matches: [match] };

		const diagnostics = match_automation.calculate_match_preparation_diagnostics(match, 'l1', tournament);

		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'time_before_scheduled').enabled, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'player_pause').enabled, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'not_waiting_tabletoperator').enabled, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'not_active_tabletoperator').enabled, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'technical_officials_available').enabled, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'frontier_block_limit').enabled, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'frontier_time_limit').enabled, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'frontier_match_limit').enabled, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'participants_complete').enabled, true);
	});

	_it('respects the optional time limit before scheduled time', () => {
		const tournament = {
			preparation_call_time_limit_before_scheduled_enabled: true,
			preparation_call_time_limit_before_scheduled_minutes: 15,
			courts: [],
			matches: [],
		};
		const match = make_preparation_match({
			setup: {
				scheduled_date: '2026-04-07',
				scheduled_time_str: '10:00',
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament, {
				now_ts: Date.parse('2026-04-07T09:44:00'),
			}),
			false
		);
		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament, {
				now_ts: Date.parse('2026-04-07T09:45:00'),
			}),
			true
		);
	});

	_it('rejects matches without usable scheduling when the time limit is enabled', () => {
		const tournament = {
			preparation_call_time_limit_before_scheduled_enabled: true,
			preparation_call_time_limit_before_scheduled_minutes: 15,
			courts: [],
			matches: [],
		};
		const match = make_preparation_match({
			setup: {
				scheduled_time_str: null,
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			false
		);
	});

	_it('respects the optional player pause rule', () => {
		const tournament = {
			preparation_call_player_pause_expired_enabled: true,
			btp_settings: {
				pause_duration_ms: 10 * 60 * 1000,
			},
			courts: [],
			matches: [],
		};
		const match = make_preparation_match({
			setup: {
				teams: [
					{ players: [{ _id: 'p1', last_time_on_court_ts: Date.parse('2026-04-07T09:55:01') }] },
					{ players: [{ _id: 'p2', last_time_on_court_ts: Date.parse('2026-04-07T09:40:00') }] },
				],
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament, {
				now_ts: Date.parse('2026-04-07T10:00:00'),
			}),
			false
		);
		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament, {
				now_ts: Date.parse('2026-04-07T10:06:00'),
			}),
			true
		);
	});

	_it('keeps players blocked while their tablet-operator break is still active', () => {
		const tournament = {
			preparation_call_player_pause_expired_enabled: true,
			btp_settings: {
				pause_duration_ms: 10 * 60 * 1000,
			},
			courts: [],
			matches: [],
		};
		const match = make_preparation_match({
			setup: {
				teams: [
					{
						players: [{
							_id: 'p1',
							last_time_on_court_ts: Date.parse('2026-04-07T09:40:00'),
							tablet_break_active: true,
							tablet_break_until_ts: Date.parse('2026-04-07T10:15:00'),
						}],
					},
					{ players: [{ _id: 'p2', last_time_on_court_ts: Date.parse('2026-04-07T09:40:00') }] },
				],
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament, {
				now_ts: Date.parse('2026-04-07T10:10:00'),
			}),
			false
		);
		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament, {
				now_ts: Date.parse('2026-04-07T10:16:00'),
			}),
			true
		);
	});

	_it('rejects players currently on court independently from pause timing', () => {
		const tournament = {
			preparation_call_player_pause_expired_enabled: false,
			btp_settings: {
				pause_duration_ms: 10 * 60 * 1000,
			},
			courts: [],
			matches: [],
		};
		const now = Date.parse('2026-04-07T10:30:00');

		const playing_match = make_preparation_match({
			setup: {
				teams: [
					{ players: [{ _id: 'p1', now_playing_on_court: 'c1' }] },
					{ players: [{ _id: 'p2' }] },
				],
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(playing_match, 'l1', tournament, { now_ts: now }),
			false
		);
		const diagnostics = match_automation.calculate_match_preparation_diagnostics(playing_match, 'l1', tournament, { now_ts: now });
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'not_playing_on_court').passed, false);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'player_pause').passed, true);
	});

	_it('rejects active tablet operators through the dedicated tablet rule', () => {
		const tournament = {
			preparation_call_player_pause_expired_enabled: true,
			preparation_call_no_player_active_as_tabletoperator_enabled: true,
			btp_settings: {
				pause_duration_ms: 10 * 60 * 1000,
			},
			courts: [],
			matches: [],
		};
		const now = Date.parse('2026-04-07T10:30:00');
		const tablet_match = make_preparation_match({
			setup: {
				teams: [
					{ players: [{ _id: 'p1', now_tablet_on_court: 'c1' }] },
					{ players: [{ _id: 'p2' }] },
				],
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(tablet_match, 'l1', tournament, { now_ts: now }),
			false
		);
		const diagnostics = match_automation.calculate_match_preparation_diagnostics(tablet_match, 'l1', tournament, { now_ts: now });
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'player_pause').passed, true);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'not_active_tabletoperator').passed, false);

		tournament.preparation_call_no_player_active_as_tabletoperator_enabled = false;
		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(tablet_match, 'l1', tournament, { now_ts: now }),
			true
		);
	});

	_it('does not enforce player pause timing when the rule is disabled', () => {
		const tournament = {
			preparation_call_player_pause_expired_enabled: false,
			btp_settings: {
				pause_duration_ms: 10 * 60 * 1000,
			},
			courts: [],
			matches: [],
		};
		const match = make_preparation_match({
			setup: {
				teams: [
					{ players: [{ _id: 'p1', last_time_on_court_ts: Date.parse('2026-04-07T09:59:30') }] },
					{ players: [{ _id: 'p2' }] },
				],
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament, {
				now_ts: Date.parse('2026-04-07T10:00:00'),
			}),
			true
		);
	});

	_it('requires matches to already be in preparation for the configured minimum time on court-call automation', () => {
		const court = make_court({ _id: 'c1', location_id: 'l1', is_active: true });
		const tournament = make_tournament({
			courts: [court],
			matches: [],
			call_on_court_only_preparation_enabled: true,
			call_on_court_only_preparation_minutes: 5,
		});
		const scheduled_match = make_preparation_match({
			_id: 'scheduled',
			setup: {
				state: 'scheduled',
				location_id: 'l1',
			},
		});
		const recent_preparation_match = make_preparation_match({
			_id: 'prep-recent',
			setup: {
				state: 'preparation',
				location_id: 'l1',
				preparation_call_timestamp: Date.parse('2026-04-07T09:57:00'),
			},
		});
		const old_preparation_match = make_preparation_match({
			_id: 'prep-old',
			setup: {
				state: 'preparation',
				location_id: 'l1',
				preparation_call_timestamp: Date.parse('2026-04-07T09:54:00'),
			},
		});
		tournament.matches = [scheduled_match, recent_preparation_match, old_preparation_match];

		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(scheduled_match, 'c1', tournament, {
				now_ts: Date.parse('2026-04-07T10:00:00'),
			}),
			false
		);
		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(recent_preparation_match, 'c1', tournament, {
				now_ts: Date.parse('2026-04-07T10:00:00'),
			}),
			false
		);
		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(old_preparation_match, 'c1', tournament, {
				now_ts: Date.parse('2026-04-07T10:00:00'),
			}),
			true
		);
	});

	_it('reports on-court call diagnostics for prepared matches', () => {
		const court = make_court({ _id: 'c1', location_id: 'l1', is_active: true });
		const match = make_preparation_match({
			_id: 'prepared',
			setup: {
				state: 'preparation',
				location_id: 'l1',
				preparation_call_timestamp: Date.parse('2026-04-07T09:54:00'),
			},
		});
		const tournament = make_tournament({
			courts: [court],
			matches: [match],
			call_on_court_only_preparation_enabled: true,
			call_on_court_only_preparation_minutes: 5,
		});

		const diagnostics = match_automation.calculate_match_call_on_court_diagnostics(match, 'c1', tournament, {
			now_ts: Date.parse('2026-04-07T10:00:00'),
		});

		assert.strictEqual(diagnostics.eligible, true);
		assert.strictEqual(diagnostics.criteria_eligible, true);
		assert.strictEqual(diagnostics.rules.find((rule) => rule.key === 'court_active_free').passed, true);
		assert.match(diagnostics.rules.find((rule) => rule.key === 'call_on_court_preparation_age').detail, /Vorbereitung seit .*mindestens 5 min, freigegeben ab/);
	});

	_it('includes on-court call diagnostics in preparation selection debug data', () => {
		const prepared_match = make_preparation_match({
			_id: 'prepared',
			setup: {
				state: 'preparation',
				location_id: 'l1',
			},
		});
		const occupied_match = make_preparation_match({
			_id: 'on-court',
			setup: {
				now_on_court: true,
				court_id: 'c1',
				location_id: 'l1',
			},
		});
		const tournament = make_tournament({
			courts: [
				make_court({ _id: 'c1', location_id: 'l1', is_active: true }),
			],
			matches: [prepared_match, occupied_match],
		});

		const selection = match_automation.calculate_location_preparation_selection(tournament, 'l1');
		const diagnostics = selection.call_on_court_diagnostics_by_match_id.prepared;

		assert(diagnostics);
		assert.strictEqual(diagnostics.eligible, true);
		assert.deepStrictEqual(diagnostics.eligible_court_ids, ['c1']);
		assert.strictEqual(diagnostics.court_diagnostics.find((entry) => entry.court_id === 'c1').eligible, true);
		assert.strictEqual(
			diagnostics.court_diagnostics[0].rules.some((rule) => rule.key === 'court_active_free'),
			false
		);
	});

	_it('ignores earlier scheduled matches as frontier blockers when only preparation matches may be called', () => {
		const court = make_court({ _id: 'c1', location_id: 'l1', is_active: true });
		const scheduled_match = make_preparation_match({
			_id: 'scheduled-earlier',
			match_order: 1,
			setup: {
				state: 'scheduled',
				location_id: 'l1',
				match_num: 10,
				scheduled_time_str: '10:00',
			},
		});
		const preparation_match = make_preparation_match({
			_id: 'prepared-later',
			match_order: 2,
			setup: {
				state: 'preparation',
				location_id: 'l1',
				match_num: 11,
				scheduled_time_str: '10:15',
				preparation_call_timestamp: Date.parse('2026-04-07T09:59:00'),
			},
		});
		const tournament = make_tournament({
			courts: [court],
			matches: [scheduled_match, preparation_match],
			call_on_court_only_preparation_enabled: true,
			call_on_court_only_preparation_minutes: 0,
		});

		const candidates = match_automation.find_call_on_court_candidates(tournament, 'c1', {
			now_ts: Date.parse('2026-04-07T10:00:00'),
		});

		assert.deepStrictEqual(candidates.map((match) => match._id), ['prepared-later']);
	});

	_it('prefers the oldest preparation call when multiple prepared matches are eligible for on-court calls', () => {
		const court = make_court({ _id: 'c1', location_id: 'l1', is_active: true });
		const newer_preparation_match = make_preparation_match({
			_id: 'prepared-newer',
			match_order: 2,
			setup: {
				state: 'preparation',
				location_id: 'l1',
				match_num: 11,
				scheduled_time_str: '10:15',
				preparation_call_timestamp: Date.parse('2026-04-07T09:58:00'),
			},
		});
		const older_preparation_match = make_preparation_match({
			_id: 'prepared-older',
			match_order: 3,
			setup: {
				state: 'preparation',
				location_id: 'l1',
				match_num: 12,
				scheduled_time_str: '10:30',
				preparation_call_timestamp: Date.parse('2026-04-07T09:52:00'),
			},
		});
		const tournament = make_tournament({
			courts: [court],
			matches: [newer_preparation_match, older_preparation_match],
			call_on_court_only_preparation_enabled: true,
			call_on_court_only_preparation_minutes: 0,
		});

		const candidates = match_automation.find_call_on_court_candidates(tournament, 'c1', {
			now_ts: Date.parse('2026-04-07T10:00:00'),
		});

		assert.deepStrictEqual(candidates.map((match) => match._id), ['prepared-older', 'prepared-newer']);
	});

	_it('requires all players to be checked in when the on-court participant rule is set to checked_in', () => {
		const tournament = make_tournament({
			courts: [make_court({ _id: 'c1', location_id: 'l1', is_active: true })],
			call_on_court_participant_readiness_mode: 'checked_in',
		});
		const match = make_preparation_match({
			setup: {
				location_id: 'l1',
				teams: [
					{ players: [{ _id: 'p1', checked_in: true }] },
					{ players: [{ _id: 'p2', checked_in: false }] },
				],
			},
		});
		tournament.matches = [match];

		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(match, 'c1', tournament),
			false
		);

		match.setup.teams[1].players[0].checked_in = true;
		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(match, 'c1', tournament),
			true
		);
	});

	_it('requires assigned technical officials to be checked in when the on-court official rule is set to checked_in', () => {
		const tournament = make_tournament({
			courts: [make_court({ _id: 'c1', location_id: 'l1', is_active: true })],
			official_rotation_mode: 'umpire_and_service_judge',
			call_on_court_technical_officials_mode: 'checked_in',
		});
		const match = make_preparation_match({
			setup: {
				location_id: 'l1',
				umpire: { _id: 'u1', checked_in: true },
				service_judge: { _id: 'u2', checked_in: false },
			},
		});
		tournament.matches = [match];

		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(match, 'c1', tournament),
			false
		);

		match.setup.service_judge.checked_in = true;
		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(match, 'c1', tournament),
			true
		);
	});

	_it('requires technical officials to be available when the on-court official rule is set to available', () => {
		const tournament = make_tournament({
			courts: [make_court({ _id: 'c1', location_id: 'l1', is_active: true })],
			official_rotation_mode: 'umpire_only',
			technical_official_auto_assignment_mode: 'when_available',
			call_on_court_technical_officials_mode: 'available',
			umpires: [],
		});
		const match = make_preparation_match({
			setup: {
				location_id: 'l1',
			},
		});
		tournament.matches = [match];

		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(match, 'c1', tournament),
			false
		);

		tournament.umpires = [make_official({ _id: 'u1', umpire_wait: 111, checked_in: true })];
		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(match, 'c1', tournament),
			true
		);
	});

	_it('requires enough official space on the target court when availability is checked for on-match-call assignment', () => {
		const tournament = make_tournament({
			courts: [make_court({ _id: 'c1', location_id: 'l1', is_active: true, has_umpire: false })],
			official_rotation_mode: 'umpire_only',
			technical_official_auto_assignment_mode: 'on_match_call_if_possible',
			call_on_court_technical_officials_mode: 'available',
			umpires: [make_official({ _id: 'u1', umpire_wait: 111, checked_in: true })],
		});
		const match = make_preparation_match({
			setup: {
				location_id: 'l1',
			},
		});
		tournament.matches = [match];

		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(match, 'c1', tournament),
			false
		);
	});

	_it('allows on-court call with only an umpire when the target court has no service judge space', () => {
		const tournament = make_tournament({
			courts: [make_court({ _id: 'c1', location_id: 'l1', is_active: true, has_umpire: true, has_service_judge: false })],
			official_rotation_mode: 'umpire_and_service_judge',
			technical_official_auto_assignment_mode: 'on_match_call_if_possible',
			call_on_court_technical_officials_mode: 'available',
			umpires: [make_official({ _id: 'u1', umpire_wait: 111, checked_in: true })],
		});
		const match = make_preparation_match({
			setup: {
				state: 'preparation',
				location_id: 'l1',
			},
		});
		tournament.matches = [match];

		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(match, 'c1', tournament),
			true
		);
	});

	_it('does not require a service judge to be checked in on a court without service judge space', () => {
		const tournament = make_tournament({
			courts: [make_court({ _id: 'c1', location_id: 'l1', is_active: true, has_umpire: true, has_service_judge: false })],
			official_rotation_mode: 'umpire_and_service_judge',
			call_on_court_technical_officials_mode: 'checked_in',
		});
		const match = make_preparation_match({
			setup: {
				location_id: 'l1',
				umpire: { _id: 'u1', checked_in: true },
			},
		});
		tournament.matches = [match];

		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(match, 'c1', tournament),
			true
		);
	});

	_it('can require enough court space for already assigned technical officials', () => {
		const tournament = make_tournament({
			courts: [
				make_court({ _id: 'c1', location_id: 'l1', is_active: true, has_umpire: true, has_service_judge: false }),
				make_court({ _id: 'c2', location_id: 'l1', is_active: true, has_umpire: true, has_service_judge: true }),
			],
			call_on_court_require_official_space_enabled: true,
		});
		const match = make_preparation_match({
			setup: {
				location_id: 'l1',
				umpire: { _id: 'u1', checked_in: true },
				service_judge: { _id: 'u2', checked_in: true },
			},
		});
		tournament.matches = [match];

		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(match, 'c1', tournament),
			false
		);
		assert.strictEqual(
			match_automation.is_match_eligible_for_on_court_call(match, 'c2', tournament),
			true
		);
	});

	_it('requires a waiting umpire when the technical officials rule is enabled in umpire_only mode', () => {
		const tournament = make_tournament({
			preparation_call_technical_officials_available_enabled: true,
			official_rotation_mode: 'umpire_only',
			technical_official_auto_assignment_mode: 'on_preparation_call',
			umpires: [],
		});
		const match = make_preparation_match();

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			false
		);

		tournament.umpires = [
			make_official({ _id: 'u1', umpire_wait: 111 }),
		];

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			true
		);
	});

	_it('requires distinct waiting umpire and service judge capacity in full rotation mode', () => {
		const tournament = make_tournament({
			preparation_call_technical_officials_available_enabled: true,
			official_rotation_mode: 'umpire_and_service_judge',
			technical_official_auto_assignment_mode: 'on_preparation_call',
			umpires: [
				make_official({ _id: 'dual-only', umpire_wait: 111, service_judge_wait: 222 }),
			],
		});
		const match = make_preparation_match();

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			false
		);

		tournament.umpires = [
			make_official({ _id: 'u1', umpire_wait: 111 }),
			make_official({ _id: 's1', service_judge_wait: 222 }),
		];

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			true
		);
	});

	_it('accepts matches that already have the required technical officials assigned', () => {
		const tournament = make_tournament({
			preparation_call_technical_officials_available_enabled: true,
			official_rotation_mode: 'umpire_and_service_judge',
			technical_official_auto_assignment_mode: 'on_preparation_call',
			umpires: [],
		});
		const match = make_preparation_match({
			setup: {
				umpire: { _id: 'u1' },
				service_judge: { _id: 's1' },
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			true
		);
	});

	_it('accepts matches with one assigned technical official when the missing role is still available', () => {
		const tournament = make_tournament({
			preparation_call_technical_officials_available_enabled: true,
			official_rotation_mode: 'umpire_and_service_judge',
			technical_official_auto_assignment_mode: 'on_preparation_call',
			umpires: [
				make_official({ _id: 's1', service_judge_wait: 222 }),
			],
		});
		const match = make_preparation_match({
			setup: {
				umpire: { _id: 'u1' },
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			true
		);
	});

	_it('does not count an already assigned official as available for the missing second role', () => {
		const tournament = make_tournament({
			preparation_call_technical_officials_available_enabled: true,
			official_rotation_mode: 'umpire_and_service_judge',
			technical_official_auto_assignment_mode: 'on_preparation_call',
			umpires: [
				make_official({ _id: 'dual1', service_judge_wait: 222 }),
			],
		});
		const match = make_preparation_match({
			setup: {
				umpire: { _id: 'dual1' },
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			false
		);
	});

	_it('can ignore the technical officials availability rule when searching likely future candidates', () => {
		const tournament = make_tournament({
			preparation_call_technical_officials_available_enabled: true,
			official_rotation_mode: 'umpire_and_service_judge',
			technical_official_auto_assignment_mode: 'on_preparation_call',
			umpires: [
				make_official({ _id: 'u1', umpire_wait: 111 }),
			],
			matches: [
				make_preparation_match({
					_id: 'm1',
					setup: {
						match_num: 1,
						scheduled_time_str: '10:00',
					},
				}),
			],
		});

		assert.deepStrictEqual(
			match_automation.find_global_preparation_candidates(tournament).map((match) => match._id),
			[]
		);

		assert.deepStrictEqual(
			match_automation.find_global_preparation_candidates(tournament, {
				ignore_technical_officials_available_rule: true,
			}).map((match) => match._id),
			['m1']
		);
	});

	_it('ignores the technical officials rule when it is disabled', () => {
		const tournament = make_tournament({
			preparation_call_technical_officials_available_enabled: false,
			official_rotation_mode: 'umpire_and_service_judge',
			umpires: [],
		});
		const match = make_preparation_match();

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			true
		);
	});

	_it('rejects matches with an unfinished direct predecessor', () => {
		const predecessor = make_preparation_match({
			_id: 'm-pre',
			btp_match_ids: [{ planning: 100 }],
			setup: {
				match_num: 1,
				scheduled_time_str: '09:30',
			},
		});
		const match = make_preparation_match({
			_id: 'm-target',
			setup: {
				match_num: 2,
				scheduled_time_str: '10:00',
				teams: [
					{ players: [{ _id: 'p1' }] },
					{ players: [] },
				],
				links: {
					from1: 100,
				},
			},
		});
		const tournament = {
			courts: [],
			matches: [predecessor, match],
		};

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			false
		);

		predecessor.team1_won = true;
		match.setup.teams[1].players = [{ _id: 'p2' }];

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			true
		);
	});

	_it('rejects matches with unresolved predecessor references when participants are not yet complete', () => {
		const tournament = { courts: [], matches: [] };
		const match = make_preparation_match({
			setup: {
				teams: [
					{ players: [{ _id: 'p1' }] },
					{ players: [] },
				],
				links: {
					from1: 999,
				},
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			false
		);
	});

	_it('does not reject complete matches only because raw predecessor links exist', () => {
		const tournament = { courts: [], matches: [] };
		const match = make_preparation_match({
			setup: {
				links: {
					from1: 999,
				},
			},
		});

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(match, 'l1', tournament),
			true
		);
	});

	_it('rejects matches whose players are still in an earlier unfinished match', () => {
		const earlier_match = make_preparation_match({
			_id: 'm-earlier',
			setup: {
				match_num: 1,
				scheduled_time_str: '09:30',
				teams: [
					{ players: [{ _id: 'p1', btp_id: 10 }] },
					{ players: [{ _id: 'p2', btp_id: 20 }] },
				],
			},
		});
		const later_match = make_preparation_match({
			_id: 'm-later',
			setup: {
				match_num: 2,
				scheduled_time_str: '10:00',
				teams: [
					{ players: [{ _id: 'p1', btp_id: 10 }] },
					{ players: [{ _id: 'p3', btp_id: 30 }] },
				],
			},
		});
		const tournament = {
			courts: [],
			matches: [earlier_match, later_match],
		};

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(later_match, 'l1', tournament),
			false
		);

		earlier_match.team1_won = true;

		assert.strictEqual(
			match_automation.is_match_eligible_for_preparation(later_match, 'l1', tournament),
			true
		);
	});

	_it('limits candidates by block distance from the first unusable match', () => {
		const tournament = {
			preparation_call_block_ahead_limit_enabled: true,
			preparation_call_block_ahead_limit: 1,
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'm1',
					setup: {
						match_num: 1,
						scheduled_time_str: '09:00',
						event_name: 'HE',
						phase_block_key: 'G1',
					},
				}),
				make_preparation_match({
					_id: 'm2',
					setup: {
						match_num: 2,
						scheduled_time_str: '09:05',
						event_name: 'HE',
						phase_block_key: 'G1',
						teams: [
							{ players: [{ _id: 'p1' }] },
							{ players: [] },
						],
						links: { from1: 999 },
					},
				}),
				make_preparation_match({
					_id: 'm3',
					setup: {
						match_num: 3,
						scheduled_time_str: '09:10',
						event_name: 'HE',
						phase_block_key: 'G1',
					},
				}),
				make_preparation_match({
					_id: 'm4',
					setup: {
						match_num: 4,
						scheduled_time_str: '09:15',
						event_name: 'HE',
						phase_block_key: 'G2',
					},
				}),
				make_preparation_match({
					_id: 'm5',
					setup: {
						match_num: 5,
						scheduled_time_str: '09:20',
						event_name: 'HE',
						phase_block_key: 'VF',
					},
				}),
			],
		};

		const candidates = match_automation.find_location_preparation_candidates(tournament, 'l1');

		assert.deepStrictEqual(candidates.map((match) => match._id), ['m1', 'm3', 'm4']);
	});

	_it('uses the UI default block limit when the block rule is enabled without a saved value', () => {
		const tournament = {
			preparation_call_block_ahead_limit_enabled: true,
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'before',
					setup: {
						match_num: 1,
						scheduled_time_str: '09:00',
						event_name: 'HE',
						phase_block_key: 'G1',
					},
				}),
				make_preparation_match({
					_id: 'frontier',
					setup: {
						match_num: 2,
						scheduled_time_str: '09:05',
						event_name: 'HE',
						phase_block_key: 'G1',
						teams: [
							{ players: [{ _id: 'p1' }] },
							{ players: [] },
						],
						links: { from1: 999 },
					},
				}),
				make_preparation_match({
					_id: 'same-block-after-frontier',
					setup: {
						match_num: 3,
						scheduled_time_str: '09:10',
						event_name: 'HE',
						phase_block_key: 'G1',
					},
				}),
				make_preparation_match({
					_id: 'next-block',
					setup: {
						match_num: 4,
						scheduled_time_str: '09:15',
						event_name: 'HE',
						phase_block_key: 'G2',
					},
				}),
				make_preparation_match({
					_id: 'too-far',
					setup: {
						match_num: 5,
						scheduled_time_str: '09:20',
						event_name: 'HE',
						phase_block_key: 'VF',
					},
				}),
			],
		};

		const candidates = match_automation.find_location_preparation_candidates(tournament, 'l1');

		assert.deepStrictEqual(candidates.map((match) => match._id), [
			'before',
			'same-block-after-frontier',
			'next-block',
		]);
	});

	_it('counts repeated block keys after the frontier by their concrete sequence position', () => {
		const tournament = {
			preparation_call_block_ahead_limit_enabled: true,
			preparation_call_block_ahead_limit: 1,
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'before-a',
					setup: {
						match_num: 1,
						scheduled_time_str: '09:00',
						event_name: 'HE',
						phase_block_key: 'A',
					},
				}),
				make_preparation_match({
					_id: 'frontier',
					setup: {
						match_num: 2,
						scheduled_time_str: '09:05',
						event_name: 'HE',
						phase_block_key: 'B',
						teams: [
							{ players: [{ _id: 'p1' }] },
							{ players: [] },
						],
						links: { from1: 999 },
					},
				}),
				make_preparation_match({
					_id: 'after-c',
					setup: {
						match_num: 3,
						scheduled_time_str: '09:10',
						event_name: 'HE',
						phase_block_key: 'C',
					},
				}),
				make_preparation_match({
					_id: 'after-a-repeated',
					setup: {
						match_num: 4,
						scheduled_time_str: '09:15',
						event_name: 'HE',
						phase_block_key: 'A',
					},
				}),
			],
		};

		const candidates = match_automation.find_location_preparation_candidates(tournament, 'l1');

		assert.deepStrictEqual(candidates.map((match) => match._id), ['before-a', 'after-c']);
	});

	_it('limits candidates by scheduled time distance from the first unusable match', () => {
		const tournament = {
			preparation_call_time_ahead_of_frontier_enabled: true,
			preparation_call_time_ahead_of_frontier_minutes: 30,
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'm1',
					setup: {
						match_num: 1,
						scheduled_time_str: '09:00',
					},
				}),
				make_preparation_match({
					_id: 'm2',
					setup: {
						match_num: 2,
						scheduled_time_str: '10:00',
						teams: [
							{ players: [{ _id: 'p1' }] },
							{ players: [] },
						],
						links: { from1: 999 },
					},
				}),
				make_preparation_match({
					_id: 'm3',
					setup: {
						match_num: 3,
						scheduled_time_str: '10:20',
					},
				}),
				make_preparation_match({
					_id: 'm4',
					setup: {
						match_num: 4,
						scheduled_time_str: '10:40',
					},
				}),
			],
		};

		const candidates = match_automation.find_location_preparation_candidates(tournament, 'l1');

		assert.deepStrictEqual(candidates.map((match) => match._id), ['m1', 'm3']);
	});

	_it('limits candidates by match count distance from the first unusable match', () => {
		const tournament = {
			preparation_call_matches_ahead_of_frontier_enabled: true,
			preparation_call_matches_ahead_of_frontier_limit: 1,
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'm1',
					setup: {
						match_num: 1,
						scheduled_time_str: '09:00',
					},
				}),
				make_preparation_match({
					_id: 'm2',
					setup: {
						match_num: 2,
						scheduled_time_str: '09:05',
						teams: [
							{ players: [{ _id: 'p1' }] },
							{ players: [] },
						],
						links: { from1: 999 },
					},
				}),
				make_preparation_match({
					_id: 'm3',
					setup: {
						match_num: 3,
						scheduled_time_str: '09:10',
					},
				}),
				make_preparation_match({
					_id: 'm4',
					setup: {
						match_num: 4,
						scheduled_time_str: '09:15',
					},
				}),
			],
		};

		const candidates = match_automation.find_location_preparation_candidates(tournament, 'l1');

		assert.deepStrictEqual(candidates.map((match) => match._id), ['m1', 'm3']);
	});

	_it('counts already prepared matches when applying the preparation frontier block limit', () => {
		const tournament = {
			preparation_call_block_ahead_limit_enabled: true,
			preparation_call_block_ahead_limit: 2,
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'frontier',
					setup: {
						match_num: 42,
						scheduled_time_str: '11:00',
						event_name: 'MX U17',
						phase_block_key: '9/16',
						teams: [
							{ players: [{ _id: 'p1' }] },
							{ players: [] },
						],
						links: { from1: 999 },
					},
				}),
				make_preparation_match({
					_id: 'prepared',
					setup: {
						match_num: 51,
						scheduled_time_str: '11:00',
						event_name: 'MX U15',
						phase_block_key: '9/16',
						state: 'preparation',
						location_id: 'l1',
					},
				}),
				make_preparation_match({
					_id: 'second-block',
					setup: {
						match_num: 53,
						scheduled_time_str: '11:30',
						event_name: 'MX U17',
						phase_block_key: 'HF',
					},
				}),
				make_preparation_match({
					_id: 'third-block',
					setup: {
						match_num: 54,
						scheduled_time_str: '11:30',
						event_name: 'MX U13',
						phase_block_key: 'HF',
					},
				}),
			],
		};

		const selection = match_automation.calculate_location_preparation_selection(tournament, 'l1');
		const third_block_rule = selection.diagnostics_by_match_id['third-block'].rules
			.find((rule) => rule.key === 'frontier_block_limit');

		assert.deepStrictEqual(selection.candidates.map((match) => match._id), ['second-block']);
		assert.strictEqual(selection.display_cutoff._id, 'second-block');
		assert.strictEqual(third_block_rule.passed, false);
		assert.strictEqual(third_block_rule.detail, 'Block 3 von 2 nach Frontier-Spiel #42');
	});

	_it('keeps the display cutoff on the last match of a block when that match is already in preparation', () => {
		const tournament = {
			preparation_call_block_ahead_limit_enabled: true,
			preparation_call_block_ahead_limit: 1,
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'frontier',
					setup: {
						match_num: 49,
						scheduled_time_str: '10:30',
						event_name: 'JD U17',
						phase_block_key: 'VF',
						incomplete: true,
					},
				}),
				make_preparation_match({
					_id: 'candidate',
					setup: {
						match_num: 58,
						scheduled_time_str: '11:00',
						event_name: 'JD U19',
						phase_block_key: 'VF',
					},
				}),
				make_preparation_match({
					_id: 'prepared-same-block',
					setup: {
						match_num: 59,
						scheduled_time_str: '11:00',
						event_name: 'JD U19',
						phase_block_key: 'VF',
						state: 'preparation',
						location_id: 'l1',
					},
				}),
				make_preparation_match({
					_id: 'prepared-next-block',
					setup: {
						match_num: 62,
						scheduled_time_str: '11:00',
						event_name: 'MD U13',
						phase_block_key: 'HF',
						state: 'preparation',
						location_id: 'l1',
					},
				}),
			],
		};

		const selection = match_automation.calculate_location_preparation_selection(tournament, 'l1');

		assert.deepStrictEqual(selection.display_candidates.map((match) => match._id), ['candidate']);
		assert.strictEqual(selection.display_cutoff._id, 'prepared-same-block');

		// Once the last still-callable game enters preparation, the entire final
		// block is prepared. Its boundary must not fall back to the frontier.
		tournament.matches.find(match => match._id === 'candidate').setup.state = 'preparation';
		tournament.matches.find(match => match._id === 'candidate').setup.location_id = 'l1';
		const prepared = match_automation.calculate_location_preparation_selection(tournament, 'l1');
		assert.deepStrictEqual(prepared.display_candidates, []);
		assert.strictEqual(prepared.display_cutoff._id, 'prepared-same-block');

		// A later prepared block belongs inside the boundary only when the
		// configured window actually includes it.
		tournament.preparation_call_block_ahead_limit = 2;
		const wider = match_automation.calculate_location_preparation_selection(tournament, 'l1');
		assert.strictEqual(wider.display_cutoff._id, 'prepared-next-block');
		assert.deepStrictEqual(wider.display_candidates, []);
	});

	_it('counts finished and on-court matches when applying the preparation frontier block limit', () => {
		const tournament = {
			preparation_call_block_ahead_limit_enabled: true,
			preparation_call_block_ahead_limit: 2,
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'frontier',
					setup: {
						match_num: 42,
						scheduled_time_str: '11:00',
						event_name: 'MX U17',
						phase_block_key: '9/16',
						teams: [
							{ players: [{ _id: 'p1' }] },
							{ players: [] },
						],
						links: { from1: 999 },
					},
				}),
				make_preparation_match({
					_id: 'finished-block',
					team1_won: true,
					setup: {
						match_num: 51,
						scheduled_time_str: '11:00',
						event_name: 'MX U15',
						phase_block_key: '9/16',
						state: 'finished',
					},
				}),
				make_preparation_match({
					_id: 'on-court-block',
					setup: {
						match_num: 53,
						scheduled_time_str: '11:30',
						event_name: 'MX U17',
						phase_block_key: 'HF',
						state: 'oncourt',
						now_on_court: true,
					},
				}),
				make_preparation_match({
					_id: 'too-far',
					setup: {
						match_num: 54,
						scheduled_time_str: '11:30',
						event_name: 'MX U13',
						phase_block_key: 'HF',
					},
				}),
			],
		};

		const selection = match_automation.calculate_location_preparation_selection(tournament, 'l1');
		const too_far_rule = selection.diagnostics_by_match_id['too-far'].rules
			.find((rule) => rule.key === 'frontier_block_limit');

		assert.deepStrictEqual(selection.candidates.map((match) => match._id), []);
		assert.strictEqual(too_far_rule.passed, false);
		assert.strictEqual(too_far_rule.detail, 'Block 3 von 2 nach Frontier-Spiel #42');
	});

	_it('uses blocked matches as the preparation frontier for block limits', () => {
		const tournament = {
			preparation_call_block_ahead_limit_enabled: true,
			preparation_call_block_ahead_limit: 1,
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'blocked-frontier',
					setup: {
						match_num: 104,
						scheduled_time_str: '13:00',
						event_name: 'ME U17',
						phase_block_key: 'R16',
						state: 'blocked',
					},
				}),
				make_preparation_match({
					_id: 'first-block',
					setup: {
						match_num: 106,
						scheduled_time_str: '13:00',
						event_name: 'ME U19',
						phase_block_key: 'R16',
					},
				}),
				make_preparation_match({
					_id: 'too-far',
					setup: {
						match_num: 110,
						scheduled_time_str: '13:30',
						event_name: 'MX U19',
						phase_block_key: 'Finale',
					},
				}),
			],
		};

		const selection = match_automation.calculate_location_preparation_selection(tournament, 'l1');
		const too_far_rule = selection.diagnostics_by_match_id['too-far'].rules
			.find((rule) => rule.key === 'frontier_block_limit');

		assert.deepStrictEqual(selection.candidates.map((match) => match._id), ['first-block']);
		assert.strictEqual(selection.display_frontier._id, 'blocked-frontier');
		assert.strictEqual(selection.frontier._id, 'blocked-frontier');
		assert.strictEqual(too_far_rule.passed, false);
		assert.strictEqual(too_far_rule.detail, 'Block 2 von 1 nach Frontier-Spiel #104');
	});

	_it('reports concrete preparation limit positions in diagnostics', () => {
		const tournament = {
			preparation_call_block_ahead_limit_enabled: true,
			preparation_call_block_ahead_limit: 3,
			preparation_call_time_ahead_of_frontier_enabled: true,
			preparation_call_time_ahead_of_frontier_minutes: 30,
			preparation_call_matches_ahead_of_frontier_enabled: true,
			preparation_call_matches_ahead_of_frontier_limit: 3,
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'frontier',
					setup: {
						match_num: 80,
						scheduled_time_str: '09:00',
						event_name: 'JE U13',
						phase_block_key: 'HF',
						teams: [
							{ players: [{ _id: 'p1' }] },
							{ players: [] },
						],
						links: { from1: 999 },
					},
				}),
				make_preparation_match({
					_id: 'm1',
					setup: {
						match_num: 81,
						scheduled_time_str: '09:10',
						event_name: 'JE U13',
						phase_block_key: 'F',
					},
				}),
				make_preparation_match({
					_id: 'm2',
					setup: {
						match_num: 82,
						scheduled_time_str: '09:20',
						event_name: 'JE U13',
						phase_block_key: 'PL',
					},
				}),
			],
		};

		const diagnostics = match_automation.calculate_match_preparation_diagnostics(
			tournament.matches[2],
			'l1',
			tournament,
			{
				frontier: tournament.matches[0],
				relevant_matches: tournament.matches,
			}
		);

		assert.strictEqual(
			diagnostics.rules.find((rule) => rule.key === 'frontier_block_limit').detail,
			'Block 2 von 3 nach Frontier-Spiel #80'
		);
		assert.strictEqual(
			diagnostics.rules.find((rule) => rule.key === 'frontier_time_limit').detail,
			'Zeit 20 von 30 min nach Frontier-Spiel #80'
		);
		assert.strictEqual(
			diagnostics.rules.find((rule) => rule.key === 'frontier_match_limit').detail,
			'Spiel 2 von 3 nach Frontier-Spiel #80'
		);
	});

	_it('ignores incomplete matches when determining the frontier sequence', () => {
		const tournament = {
			preparation_call_matches_ahead_of_frontier_enabled: true,
			preparation_call_matches_ahead_of_frontier_limit: 1,
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'ko_future',
					setup: {
						match_num: 100,
						state: 'incomplete',
						phase_block_key: 'VF',
						teams: [
							{ players: [] },
							{ players: [] },
						],
					},
				}),
				make_preparation_match({
					_id: 'm1',
					setup: {
						match_num: 1,
						scheduled_time_str: '09:00',
					},
				}),
				make_preparation_match({
					_id: 'frontier',
					setup: {
						match_num: 2,
						scheduled_time_str: '09:05',
						teams: [
							{ players: [{ _id: 'p1' }] },
							{ players: [] },
						],
						links: { from1: 999 },
					},
				}),
				make_preparation_match({
					_id: 'm3',
					setup: {
						match_num: 3,
						scheduled_time_str: '09:10',
					},
				}),
			],
		};

		const candidates = match_automation.find_location_preparation_candidates(tournament, 'l1');

		assert.deepStrictEqual(candidates.map((match) => match._id), ['m1', 'm3']);
	});

	_it('selects only as many preparation candidates as are currently missing', () => {
		const tournament = {
			call_preparation_matches_automatically_enabled: true,
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: true, match_id: null },
				{ _id: 'c2', location_id: 'l1', is_active: true, match_id: 'm-oncourt' },
			],
			matches: [
				{
					_id: 'm-oncourt',
					setup: {
						now_on_court: true,
						court_id: 'c2',
						needs_preparation_successor: true,
					},
				},
				make_preparation_match({
					_id: 'm-prepared',
					setup: {
						state: 'preparation',
						location_id: 'l1',
					},
				}),
				make_preparation_match({
					_id: 'm1',
					setup: {
						match_num: 1,
						scheduled_time_str: '09:30',
						location_id: 'l1',
					},
				}),
				make_preparation_match({
					_id: 'm2',
					setup: {
						match_num: 2,
						scheduled_time_str: '10:00',
						location_id: 'l1',
					},
				}),
				make_preparation_match({
					_id: 'm3',
					setup: {
						match_num: 3,
						scheduled_time_str: '10:30',
						location_id: 'l1',
					},
				}),
			],
		};

		const selection = match_automation.calculate_location_preparation_selection(tournament, 'l1');

		assert.strictEqual(selection.required_preparation_count, 2);
		assert.strictEqual(selection.current_preparation_count, 1);
		assert.strictEqual(selection.missing_preparation_count, 1);
		assert.deepStrictEqual(selection.candidates.map((match) => match._id), ['m1', 'm2', 'm3']);
		assert.deepStrictEqual(selection.selected_matches.map((match) => match._id), ['m1']);
		assert.deepStrictEqual(selection.auto_selected_matches.map((match) => match._id), ['m1']);
	});

	_it('returns no selected matches when the location already has enough preparation matches', () => {
		const tournament = {
			courts: [
				{ _id: 'c1', location_id: 'l1', is_active: true, match_id: null },
			],
			matches: [
				make_preparation_match({
					_id: 'm-prepared',
					setup: {
						state: 'preparation',
						location_id: 'l1',
					},
				}),
				make_preparation_match({
					_id: 'm1',
					setup: {
						match_num: 1,
						scheduled_time_str: '09:30',
						location_id: 'l1',
					},
				}),
			],
		};

		const selection = match_automation.calculate_location_preparation_selection(tournament, 'l1');

		assert.strictEqual(selection.required_preparation_count, 1);
		assert.strictEqual(selection.current_preparation_count, 1);
		assert.strictEqual(selection.missing_preparation_count, 0);
		assert.deepStrictEqual(selection.selected_matches, []);
		assert.deepStrictEqual(selection.auto_selected_matches, []);
	});

	_it('reports the next court order for preparation debug field selection', () => {
		const tournament = {
			tabletoperator_enabled: true,
			tabletoperator_assignment_scope: 'same_location',
			courts: [
				{ _id: 'c7', num: 7, location_id: 'l1', is_active: true, match_id: null },
				{ _id: 'c8', num: 8, location_id: 'l1', is_active: true, match_id: null },
				{ _id: 'c9', num: 9, location_id: 'l1', is_active: true, match_id: 'occupied' },
				{ _id: 'c10', num: 10, location_id: 'l1', is_active: true, match_id: null },
			],
			tabletoperators: [
				{ court: null, played_on_court: 'c8', start_ts: 1000 },
				{ court: null, played_on_court: 'c7', start_ts: 2000 },
			],
			matches: [],
		};

		const selection = match_automation.calculate_location_preparation_selection(tournament, 'l1');

		assert.deepStrictEqual(selection.field_selection_debug.sorted_free_court_ids, ['c8', 'c7', 'c10']);
		assert.deepStrictEqual(selection.field_selection_debug.next_court_ids, ['c8', 'c7', 'c10']);
	});

	_it('fetches the preparation selection for one location from db-backed data', async () => {
		const app = {
			db: {
				tournaments: {
					findOne_async: async () => ({
						key: 't1',
					}),
				},
				locations: {
					find_async: async () => ([
						{ _id: 'l1', name: 'Loc 1' },
					]),
				},
				courts: {
					find_async: async () => ([
						{ _id: 'c1', location_id: 'l1', is_active: true, match_id: null },
					]),
				},
				matches: {
					find_async: async () => ([
						make_preparation_match({
							_id: 'm1',
							setup: {
								match_num: 1,
								scheduled_time_str: '09:30',
								location_id: 'l1',
							},
						}),
					]),
				},
				umpires: {
					find_async: async () => ([]),
				},
				tabletoperators: {
					find_async: async () => ([]),
				},
			},
		};

		const selection = await match_automation.fetch_location_preparation_selection(app, 't1', 'l1');

		assert.strictEqual(selection.location_id, 'l1');
		assert.strictEqual(selection.location.name, 'Loc 1');
		assert.strictEqual(selection.required_preparation_count, 1);
		assert.strictEqual(selection.missing_preparation_count, 1);
		assert.deepStrictEqual(selection.selected_matches.map((match) => match._id), ['m1']);
		assert.deepStrictEqual(selection.auto_selected_matches.map((match) => match._id), []);
	});

	_it('sorts preparation candidates like the main page', () => {
		const tournament = {
			courts: [],
			matches: [
				make_preparation_match({
					_id: 'm4',
					match_order: 2,
					setup: {
						match_num: 4,
						scheduled_date: '2026-04-07',
						scheduled_time_str: '10:00',
					},
				}),
				make_preparation_match({
					_id: 'm2',
					match_order: 1,
					setup: {
						match_num: 2,
						scheduled_date: '2026-04-07',
						scheduled_time_str: '10:00',
					},
				}),
				make_preparation_match({
					_id: 'm1',
					setup: {
						match_num: 1,
						scheduled_date: '2026-04-07',
						scheduled_time_str: '09:30',
					},
				}),
				make_preparation_match({
					_id: 'm3',
					setup: {
						match_num: 3,
						scheduled_date: '2026-04-07',
						scheduled_time_str: '00:00',
					},
				}),
			],
		};

		const candidates = match_automation.find_location_preparation_candidates(tournament, 'l1');

		assert.deepStrictEqual(candidates.map((match) => match._id), ['m1', 'm2', 'm4', 'm3']);
	});

	_it('finds global preparation candidates without filtering by location', () => {
		const tournament = {
			courts: [
				make_court({ _id: 'c1', location_id: 'l1' }),
				make_court({ _id: 'c2', location_id: 'l2' }),
			],
			matches: [
				make_preparation_match({
					_id: 'm2',
					setup: {
						match_num: 2,
						scheduled_time_str: '10:00',
						location_id: 'l2',
					},
				}),
				make_preparation_match({
					_id: 'm1',
					setup: {
						match_num: 1,
						scheduled_time_str: '09:30',
						location_id: 'l1',
					},
				}),
			],
		};

		const candidates = match_automation.find_global_preparation_candidates(tournament);

		assert.deepStrictEqual(candidates.map((match) => match._id), ['m1', 'm2']);
	});

	_it('keeps scheduled matches in the field-independent on-court prefilter when preparation is optional', () => {
		const scheduled_match = make_preparation_match({
			_id: 'scheduled',
			setup: {
				state: 'scheduled',
				match_num: 1,
			},
		});
		const preparation_match = make_preparation_match({
			_id: 'preparation',
			setup: {
				state: 'preparation',
				match_num: 2,
				preparation_call_timestamp: 1,
			},
		});
		const tournament = make_tournament({
			call_on_court_only_preparation_enabled: false,
			matches: [preparation_match, scheduled_match],
		});

		const candidates = match_automation.find_field_independent_call_on_court_candidates(tournament, { now_ts: 2 });

		assert.deepStrictEqual(candidates.map((match) => match._id), ['preparation', 'scheduled']);
	});

	_it('limits the field-independent on-court prefilter to preparation when required', () => {
		const scheduled_match = make_preparation_match({
			_id: 'scheduled',
			setup: {
				state: 'scheduled',
				match_num: 1,
			},
		});
		const preparation_match = make_preparation_match({
			_id: 'preparation',
			setup: {
				state: 'preparation',
				match_num: 2,
				preparation_call_timestamp: 1,
			},
		});
		const tournament = make_tournament({
			call_on_court_only_preparation_enabled: true,
			call_on_court_only_preparation_minutes: 0,
			matches: [scheduled_match, preparation_match],
		});

		const candidates = match_automation.find_field_independent_call_on_court_candidates(tournament, { now_ts: 2 });

		assert.deepStrictEqual(candidates.map((match) => match._id), ['preparation']);
	});

	_it('keeps a realistic location fixture stable across active, inactive and prepared matches', () => {
		const tournament = make_realistic_location_fixture();

		const need = match_automation.calculate_location_preparation_need(tournament, 'l-hall');
		const status = match_automation.calculate_location_preparation_status(tournament, 'l-hall');
		const selection = match_automation.calculate_location_preparation_selection(tournament, 'l-hall');

		assert.strictEqual(need.active_court_count, 2);
		assert.strictEqual(need.successor_need_count, 1);
		assert.strictEqual(need.free_court_count, 1);
		assert.strictEqual(need.required_preparation_count, 2);

		assert.strictEqual(status.current_preparation_count, 1);
		assert.strictEqual(status.missing_preparation_count, 1);

		assert.deepStrictEqual(selection.candidates.map((match) => match._id), ['m-eligible-1', 'm-eligible-2']);
		assert.deepStrictEqual(selection.selected_matches.map((match) => match._id), ['m-eligible-1']);
		assert.deepStrictEqual(selection.auto_selected_matches.map((match) => match._id), ['m-eligible-1']);
	});
});
