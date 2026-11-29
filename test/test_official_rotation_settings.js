'use strict';

const assert = require('assert');
const admin = require('../bts/admin');
const database = require('../bts/database');
const match_utils = require('../bts/match_utils');
const update_queue = require('../bts/update_queue');
const { promisify } = require('util');
const { insert } = require('./tournament_model_fixture');

describe('official rotation settings', function() {
	for (const bulk of [false, true]) {
		describe(bulk ? 'bulk settings endpoint' : 'single-property endpoint', function() {
			let app, changes;
			beforeEach(async function() {
				changes = [];
				app = {
					db: await database.init_test(),
					speech: {changed: (key, type, value) => changes.push({key, type, value})},
				};
				await new Promise((resolve, reject) => app.db.tournaments.insert({
					key: 'rotation-test', automation_enabled: false,
					displaysettings_general: 'display', displaysettings_general_tablet: 'tablet',
				}, error => error ? reject(error) : resolve()));
			});
			const read = app => app.db.tournaments.findOne_async({key: 'rotation-test'});
			const save = (app, field, value) => new Promise((resolve, reject) => {
				const ws = {respond: (_message, error) => error ? reject(error) : resolve()};
				if (bulk) admin.handle_tournament_edit_props(app, ws, {key: 'rotation-test', props: {[field]: value}});
				else admin.handle_tournament_edit_prop(app, ws, {key: 'rotation-test', field, value});
			});
			const settle = () => update_queue.instance().execute(update_queue.exclusive(() => Promise.resolve()));

			it('ends existing automatic breaks when the duration is set from ten minutes to zero', async function() {
				await save(app, 'technical_official_break_after_assignment_seconds', 600);
				await settle();
				const pause_until = Date.now() + 600000;
				await insert(app.db.umpires, [
					{_id: 'umpire', name: 'Umpire', tournament_key: 'rotation-test', is_umpire: true, status: 'pause', umpire_pause: pause_until},
					{_id: 'judge', name: 'Judge', tournament_key: 'rotation-test', is_service_judge: true, status: 'pause', service_judge_pause: pause_until},
					{_id: 'manual', name: 'Manual', tournament_key: 'rotation-test', is_umpire: true, status: 'pause', umpire_manual_pause: pause_until},
				]);
				await save(app, 'technical_official_break_after_assignment_seconds', 0);
				await settle();
				assert.strictEqual((await read(app)).technical_official_break_after_assignment_seconds, 0);
				for (const [id, role] of [['umpire', 'umpire'], ['judge', 'service_judge']]) {
					const official = await app.db.umpires.findOne_async({_id: id});
					assert.strictEqual(official.status, 'ready');
					assert.strictEqual(official[role + '_pause'], null);
					assert.notStrictEqual(official[role + '_wait'], null);
					assert(changes.some(change => change.type === 'umpire_updated' && change.value._id === id));
				}
				const manual = await app.db.umpires.findOne_async({_id: 'manual'});
				assert.strictEqual(manual.status, 'pause');
				assert.strictEqual(manual.umpire_manual_pause, pause_until);
			});

			for (const mode of ['umpire_only', 'umpire_and_service_judge']) {
				it('uses the latest saved break after finishing a match in ' + mode + ' mode', async function() {
					await save(app, 'official_rotation_mode', mode);
					await settle();
					await insert(app.db.matches, {
						_id: 'finished', tournament_key: 'rotation-test', team1_won: true,
						setup: {state: 'finished', court_id: 'court', umpire: {_id: 'official'}},
					});
					await insert(app.db.umpires, {
						_id: 'official', name: 'Official', tournament_key: 'rotation-test', is_umpire: true, is_service_judge: true,
					});
					for (const seconds of [600, 120, 0]) {
						await save(app, 'technical_official_break_after_assignment_seconds', seconds);
						await settle();
						await app.db.umpires.update_async({_id: 'official'}, {$set: {umpire_on_court: 'court', status: 'oncourt'}}, {});
						const end_ts = Date.now();
						await promisify(match_utils.remove_umpire_on_court)(app, 'rotation-test', 'finished', end_ts);
						const official = await app.db.umpires.findOne_async({_id: 'official'});
						const role = mode === 'umpire_only' ? 'umpire' : 'service_judge';
						assert.strictEqual(official.status, seconds > 0 ? 'pause' : 'ready');
						assert.strictEqual(official[role + '_pause'], seconds > 0 ? end_ts + seconds * 1000 : null);
						assert.strictEqual(official[role + '_wait'], seconds > 0 ? null : end_ts);
					}
				});
			}

			it('preserves the legacy dual rotation default when switched off', async function() {
				await save(app, 'official_rotation_mode', 'disabled');
				const tournament = await read(app);
				assert.strictEqual(tournament.official_rotation_mode, 'disabled');
				assert.strictEqual(tournament.official_rotation_selected_mode, 'umpire_and_service_judge');
			});

			it('remembers single-umpire rotation across disabling and a fresh database read', async function() {
				await save(app, 'official_rotation_mode', 'umpire_only');
				await save(app, 'official_rotation_mode', 'disabled');
				const paused = await read(app);
				assert.strictEqual(paused.official_rotation_selected_mode, 'umpire_only');
				await save(app, 'official_rotation_mode', paused.official_rotation_selected_mode);
				assert.strictEqual((await read(app)).official_rotation_mode, 'umpire_only');
			});

			it('lets a legacy enabled tournament change modes without disabling rotation', async function() {
				await save(app, 'official_rotation_selected_mode', 'umpire_only');
				const tournament = await read(app);
				assert.strictEqual(tournament.official_rotation_mode, 'umpire_only');
				assert.strictEqual(tournament.official_rotation_selected_mode, 'umpire_only');
			});

			it('lets a paused area change mode without enabling rotation or overall automation', async function() {
				await save(app, 'official_rotation_mode', 'disabled');
				await save(app, 'official_rotation_selected_mode', 'umpire_only');
				const tournament = await read(app);
				assert.strictEqual(tournament.official_rotation_mode, 'disabled');
				assert.strictEqual(tournament.official_rotation_selected_mode, 'umpire_only');
				assert.strictEqual(tournament.automation_enabled, false);
				await save(app, 'official_rotation_selected_mode', 'umpire_and_service_judge');
				assert.strictEqual((await read(app)).official_rotation_mode, 'disabled');
			});

			it('synchronizes the selected mode after a legacy board control changes rotation', async function() {
				await save(app, 'official_rotation_selected_mode', 'umpire_only');
				await save(app, 'official_rotation_mode', 'umpire_and_service_judge');
				await save(app, 'official_rotation_mode', 'disabled');
				assert.strictEqual((await read(app)).official_rotation_selected_mode, 'umpire_and_service_judge');
			});

			it('notifies other browsers about both persisted fields before acknowledging', async function() {
				await save(app, 'official_rotation_selected_mode', 'umpire_only');
				if (bulk) {
					assert.strictEqual(changes.length, 1);
					assert.strictEqual(changes[0].type, 'props');
					assert.strictEqual(changes[0].value.official_rotation_mode, 'umpire_only');
					assert.strictEqual(changes[0].value.official_rotation_selected_mode, 'umpire_only');
				} else {
					assert(changes.every(change => change.key === 'rotation-test' && change.type === 'prop_changed'));
					assert.deepStrictEqual(Object.fromEntries(changes.map(change => [change.value.field, change.value.value])), {
						official_rotation_mode: 'umpire_only', official_rotation_selected_mode: 'umpire_only',
					});
				}
			});

			it('rejects invalid modes without changing stored settings or notifying browsers', async function() {
				const before = await read(app);
				for (const [field, value] of [
					['official_rotation_mode', true], ['official_rotation_mode', 'invalid'],
					['official_rotation_selected_mode', 'disabled'], ['official_rotation_selected_mode', null],
				]) await assert.rejects(save(app, field, value), error => error.message === 'Invalid official rotation mode');
				assert.deepStrictEqual(await read(app), before);
				assert.deepStrictEqual(changes, []);
			});

			it('leaves both fields unchanged when their atomic database write fails', async function() {
				await save(app, 'official_rotation_mode', 'disabled');
				const before = await read(app);
				changes.length = 0;
				app.db.tournaments.update = (_query, _update, _options, callback) => callback(new Error('Synthetic rotation save failure'));
				await assert.rejects(save(app, 'official_rotation_selected_mode', 'umpire_only'), /Synthetic rotation save failure/);
				assert.deepStrictEqual(await read(app), before);
				assert.deepStrictEqual(changes, []);
			});
		});
	}
});
