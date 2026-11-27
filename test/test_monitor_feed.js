'use strict';
const assert = require('assert');
const { EventEmitter, once } = require('events');
const feed = require('../bts/monitor_feed');
const admin = require('../bts/admin');

describe('read-only monitor panel feed', function() {
	it('scopes notebook reports to the tournament and the connected peer, including multiple tabs', async function() {
		const app = {db:{courts:{find_async:async () => []}, display_court_displaysettings:{find_async:async () => []}}};
		const reader = Object.assign(new EventEmitter(), {readyState:1, send: data => reader.emit('frame', JSON.parse(data))});
		const tab = () => Object.assign(new EventEmitter(), {_socket:{remoteAddress:'::ffff:192.0.2.8'}, respond(_msg, err){assert.ifError(err);}});
		const first = tab(), second = tab();
		function report(ws, key, level) {
			admin.handle_notebook_battery(app, ws, {tournament_key:key, level, charging:true, ip:'192.0.2.99'});
		}
		const frame = async action => {
			const received = once(reader, 'frame');
			action();
			return (await received)[0];
		};
		report(first, 'other', 0.9);
		try {
			assert.strictEqual((await frame(() => feed.connect(app, 'default', reader))).notebook_batteries, undefined);
			await frame(() => report(first, 'default', 0.4));
			const latest = await frame(() => report(second, 'default', 0));
			assert.deepStrictEqual(latest.notebook_batteries, [{ip:'192.0.2.8',level:0,charging:true}]);
			assert.deepStrictEqual(latest.panels, []);
			assert.strictEqual((await frame(() => second.emit('close'))).notebook_batteries[0].level, 0.4);
			assert.strictEqual((await frame(() => first.emit('close'))).notebook_batteries, undefined);
		} finally { reader.emit('close'); }
	});
	it('sends only device fields and repeats a read when a device changes during a snapshot', async function() {
		const reads = new EventEmitter();
		const app = {db: {courts: {find_async: async () => [{_id:'default_1',num:1}]}, display_court_displaysettings: {find_async() { return new Promise(resolve => reads.emit('read', resolve)); }}}};
		const ws = Object.assign(new EventEmitter(), {readyState: 1, send(frame) { this.emit('frame', JSON.parse(frame)); }});
		const first = once(reads, 'read');
		feed.connect(app, 'default', ws);
		try {
			const [initial] = await first;
			admin.notify_change(app, 'default', 'display_status_changed', {display_court_displaysetting:{client_id:'17'}});
			const next = once(reads, 'read');
			const frame = once(ws, 'frame');
			initial([{court_id:'default_1',client_id:'17', hostname:'Tablet17', battery:{level:.5, charging:false}, secret:'omitted'}]);
			const [snapshot] = await frame;
			assert.equal(typeof snapshot.server_health, 'object');
			delete snapshot.server_health;
			assert.deepStrictEqual(snapshot, {type:'panels',panels:[{client_id:'17',hostname:'Tablet17',online:false,court_id:'default_1',court_num:1,battery:{level:.5,charging:false}}]});
			const [updated] = await next;
			const removed = once(ws, 'frame');
			updated([]);
			assert.deepStrictEqual((await removed)[0].panels, []);
		} finally { ws.emit('close'); }
	});
});
