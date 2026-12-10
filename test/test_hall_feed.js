'use strict';

const assert = require('assert');
const {EventEmitter,once} = require('events');
const {promisify} = require('util');
const feed = require('../bts/hall_feed');
const {init_test} = require('../bts/database');

describe('BUP hall feed', function() {
	let app,ws;
	const key = 'hall';
	beforeEach(async () => {
		const db = await init_test();
		app = {db};
		await promisify(db.tournaments.insert.bind(db.tournaments))({key,upcoming_matches_max_count:1});
		const match = (_id,order) => ({_id,tournament_key:key,match_order:order,network_score:[[1,0]],
			presses:['private history'],setup:{is_match:true,state:'scheduled',match_num:order,scheduled_time_str:'12:00',teams:[{players:[]},{players:[]}]}});
		await promisify(db.matches.insert.bind(db.matches))([match('first',1),match('second',2)]);
		ws = new EventEmitter();
		ws.sendmsg = message => ws.emit('frame',message);
		ws.close = () => ws.emit('close');
	});
	afterEach(() => ws.close());

	it('inherits the old duration, then follows edits to the selected self check-in profile', async () => {
		const field = 'self_check_in_called_overlay_duration_ms';
		await app.db.tournaments.update_async({key},{$set:{[field]:17000}});
		await promisify(app.db.displaysettings.insert.bind(app.db.displaysettings))(
			[{id:'tablet A',devicemode:'umpire',tablet_mode:'self_check_in'},
			 {id:'tablet B',devicemode:'umpire',tablet_mode:'self_check_in',[field]:42000}]);
		const initial = once(ws,'frame');
		feed.handle_hall_init(app,ws,{key,view:'self_check_in',profile:'tablet A'});
		assert.equal((await initial)[0].state.meta[field],17000);
		await app.db.displaysettings.update_async({id:'tablet A'},{$set:{[field]:9000}});
		const updated = once(ws,'frame');
		feed.changed(app,key,'update_display_setting',{setting:{id:'tablet A'}});
		assert.equal((await updated)[0].state.meta[field],9000);
	});

	it('filters by stable location ID before applying the profile limit and updates QR and scrolling live', async () => {
		const insert = (table, data) => promisify(app.db[table].insert.bind(app.db[table]))(data);
		await insert('locations', [{_id:'a',name:'A',tournament_key:key},{_id:'b',name:'B',tournament_key:key}]);
		await app.db.matches.update_async({_id:'first'}, {$set:{'setup.location_id':'a'}});
		await app.db.matches.update_async({_id:'second'}, {$set:{'setup.location_id':'b'}});
		const template = await app.db.matches.findOne_async({_id:'second'});
		await insert('matches', Array.from({length:11}, (_,i) => ({...template,_id:'extra'+i,match_order:3+i,
			setup:{...template.setup,location_id:i === 0 ? null : 'b'}})));
		const options = {max_count:10,scroll_enabled:false,scroll_speed:5,scroll_pause:7,show_qr:false};
		await insert('displaysettings',{id:'lobby',devicemode:'display',displaymode_style:'next_matches',hall_options:options});
		const initial = once(ws,'frame');
		feed.handle_hall_init(app,ws,{key,view:'next_matches',profile:'lobby',location_id:'b'});
		const {state} = (await initial)[0];
		assert.equal(Object.keys(state.matches).length,10);
		assert(state.matches.second && state.matches.extra0 && !state.matches.first);
		assert.equal(state.meta.mainQrCode, undefined);
		assert.equal(state.meta.upcoming_matches_animation_speed,0);
		await app.db.displaysettings.update_async({id:'lobby'},{$set:{hall_options:{...options,show_qr:true,scroll_enabled:true}}});
		const updated = once(ws,'frame');
		feed.changed(app,key,'update_display_setting',{setting:{id:'lobby'}});
		const delta = (await updated)[0].state;
		assert(delta.meta.mainQrCode.startsWith('data:image/'));
		assert.equal(delta.meta.upcoming_matches_animation_speed,5);
		assert.equal(delta.meta.upcoming_matches_animation_pause,7);
		assert(!delta.matches);
	});

	it('replaces a visible game when its scheduled ordering changes at the display limit', async () => {
		const initial = once(ws,'frame');
		feed.handle_hall_init(app,ws,{key,view:'next_matches'});
		const [message] = await initial;
		assert.deepStrictEqual(Object.keys(message.state.matches),['first']);
		assert(!JSON.stringify(message).includes('private history'));
		await app.db.matches.update_async({_id:'first'},{$set:{match_order:3}});
		const updated = once(ws,'frame');
		feed.changed(app,key,'match_edit');
		const [delta] = await updated;
		assert.equal(delta.type,'hall_delta');
		assert.equal(delta.state.matches.first,null);
		assert.equal(delta.state.matches.second._id,'second');
		assert(!delta.state.meta);
	});

	for (const view of ['upcoming','current_matches','next_matches','self_check_in']) {
		it('limits preparation and court status data for ' + view, async () => {
			await promisify(app.db.courts.insert.bind(app.db.courts))({_id:'court',tournament_key:key,num:1,is_active:true});
			await app.db.matches.update_async({_id:'first'},{$set:{'setup.state':'preparation','setup.needs_preparation_successor':true}});
			await app.db.matches.update_async({_id:'second'},{$set:{'setup.court_id':'court','setup.now_on_court':true,'setup.needs_preparation_successor':true}});
			const initial = once(ws,'frame');
			feed.handle_hall_init(app,ws,{key,view});
			const {state} = (await initial)[0];
			assert(Object.keys(state.matches).length);
			assert(!JSON.stringify(state).includes('needs_preparation_successor'));
			assert.strictEqual(state.courts[0].is_active, ['upcoming','current_matches'].includes(view) ? true : undefined);
		});
	}

	it('sends only the changed score on a live point and rejects writes from a scoreboard', async () => {
		await app.db.matches.update_async({_id:'first'},{$set:{'setup.court_id':'court','setup.now_on_court':true}});
		await promisify(app.db.courts.insert.bind(app.db.courts))({_id:'court',tournament_key:key,num:1});
		const initial = once(ws,'frame');
		feed.handle_hall_init(app,ws,{key,view:'current_matches'});
		await initial;
		await app.db.matches.update_async({_id:'first'},{$set:{network_score:[[3,2]],'setup.needs_preparation_successor':true}});
		const updated = once(ws,'frame');
		feed.changed(app,key,'score');
		const [delta] = await updated;
		assert.deepStrictEqual({...delta.state.matches.first},{network_score:[[3,2]]});
		ws.respond = (_,error) => {assert(error);ws.emit('refused');};
		const refused = once(ws,'refused');
		feed.handle_hall_check_in(app,ws,{match_id:'first',role:'player',participant_id:1,checked_in:true});
		await refused;
	});
});
