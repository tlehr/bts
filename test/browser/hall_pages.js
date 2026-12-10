'use strict';

const assert = require('assert');
const path = require('path');
const {promisify} = require('util');
const dbModule = require('../../bts/database');
const admin = require('../../bts/admin');
const bup = path.resolve(process.env.BUP_ROOT || 'static/bup/dev');
const puppeteer = require(require.resolve('puppeteer',{paths:[path.resolve('static/bup/dev')]}));

async function verify() {
	const db = await dbModule.init_test();
	const insert = (table,row) => promisify(db[table].insert.bind(db[table]))(row);
	const key = 'halltest';
	await insert('tournaments',{key,language:'de',btp_settings:{},self_check_in_called_overlay_duration_ms:1000});
	await insert('locations',[{_id:'one',name:'Halle A'},{_id:'two',name:'Halle B'}]);
	await db.locations.update_async({},{$set:{tournament_key:key}},{multi:true});
	await insert('courts',{_id:'court',tournament_key:key,num:1,location_id:'one',is_active:true});
	await insert('courts',{_id:'empty',tournament_key:key,num:2,location_id:'one',is_active:true});
	const match = (id,state,location_id,num) => ({_id:id,tournament_key:key,network_score:[[3,2]],setup:{
		umpire:{btp_id:3,name:'Umpire',checked_in:true},match_num:num,event_name:'HE',is_match:true,state,location_id,scheduled_time_str:'12:00',court_id:state === 'playing' ? 'court' : null,
		now_on_court:state === 'playing',teams:['Anton','Ben'].map((name,i) => ({players:[{btp_id:i+1,name,firstname:name,lastname:'Test'}]}))}});
	await insert('matches',[match('playing','playing','one',1),match('ready','preparation','one',2),match('other','preparation','two',3)]);
	const app = require('../../bts/bts').create_app({port:0,host:'127.0.0.1',bup_location:bup,report_errors:false,
		diagnostics:{enabled:false},speech:{enabled:false}},db);
	const server = app.wss.options.server;
	if (!server.listening) await new Promise(resolve => server.once('listening',resolve));
	const browser = await puppeteer.launch({headless:'new',executablePath:process.env.CHROME_BIN || '/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage']});
	try {
		const page = await browser.newPage();
		page.setDefaultTimeout(4500);
		const errors = [];
		page.on('pageerror',err => {errors.push(err.message);console.error(err.message);});
		const cdp = await page.target().createCDPSession();
		await cdp.send('Network.enable');
		const sockets = [];
		cdp.on('Network.webSocketCreated',e => sockets.push(new URL(e.url).pathname));
		const base = 'http://127.0.0.1:'+server.address().port;
		for (const width of [1440,390]) {
		await page.setViewport({width,height:900});
			for (const view of ['upcoming','current_matches','next_matches','self_check_in']) {
				await page.goto(base+'/admin/t/'+key+'/'+view+'?location=Halle+A');
				assert.equal(new URL(page.url()).pathname,'/bup/hall.html');
				await page.waitForSelector('#hall-connection[hidden]');
				assert.deepStrictEqual(errors,[]);
				assert.equal(await page.$$eval('.courts_container tr[data-match_id]',nodes=>nodes.length),['upcoming','current_matches'].includes(view) ? 1 : 0);
				assert.equal(await page.$$eval('.upcoming_tbody tr',nodes=>nodes.length),['upcoming','next_matches'].includes(view) ? 1 : 0);
				assert.equal(await page.$$eval('.self_check_in_list button',nodes=>nodes.length),view === 'self_check_in' ? 3 : 0);
				if (view === 'current_matches' || view === 'upcoming') {
					const empty = await page.$eval('tr[data-court_id="empty"]', row => ({
						marked:row.classList.contains('preparation_demand_court'),
						background:getComputedStyle(row.lastElementChild).backgroundImage,
					}));
					assert.deepStrictEqual(empty,{marked:false, background:'none'});
				}
				if (view === 'current_matches') {
					await db.matches.update_async({_id:'playing'},{$set:{network_score:[[9,8]]}});
					admin.notify_change(app,key,'score',{match_id:'playing'});
					await page.waitForFunction(()=>document.querySelector('.match_score').textContent.includes('9'));
				}
				console.log('OK',view,width);
			}
		}
		const button = await page.waitForSelector('.self_check_in_chip[data-role=player]',{visible:true});
		await button.focus();
		await button.click();
		await page.waitForSelector('.self_check_in_chip[data-role=player][aria-pressed=true]');
		assert(await button.evaluate(node => node.isConnected && document.activeElement === node &&
			node.getAttribute('aria-pressed') === 'true' && getComputedStyle(node).visibility === 'visible'),
			'Attendance updates keep the focused button and its visible card mounted');
		assert.equal((await db.matches.findOne_async({_id:'ready'})).setup.teams[0].players[0].checked_in,true);
		admin.notify_change(app,key,'match_called_on_court',await db.matches.findOne_async({_id:'ready'}));
		await page.waitForSelector('.self_check_in_called_overlay');
		await page.waitForSelector('.self_check_in_called_overlay',{hidden:true});
		for (const ws of app.wss.clients) ws.terminate();
		await page.waitForFunction(()=>document.querySelector('main').inert);
		await page.waitForSelector('#hall-connection[hidden]');
		assert(await page.$('.self_check_in_chip[data-role=player][aria-pressed=true]'));
		assert.deepStrictEqual(await page.evaluate(() => [
			getComputedStyle(document.querySelector('main')).backgroundColor,
			getComputedStyle(document.querySelector('.self_check_in_chip_ready')).backgroundColor,
			getComputedStyle(document.querySelector('.self_check_in_chip_waiting')).backgroundColor,
			document.querySelector('main').offsetHeight === innerHeight,
		]), ['rgb(0, 0, 0)','rgb(165, 214, 167)','rgb(255, 138, 128)',true]);
		await require('../../bts/player_checkin_reset').reset(app,key,{},(type,val)=>admin.notify_change(app,key,type,val));
		await page.waitForFunction(()=>document.querySelectorAll('.self_check_in_chip_waiting[data-role=player]').length===2 &&
			document.querySelectorAll('.self_check_in_chip_ready[data-role=umpire]').length===1);
		assert(sockets.length >= 5 && sockets.every(url=>url === '/ws/bup_v2'));
		assert.deepStrictEqual(errors,[]);
		const hallOptions = {scroll_enabled:false,scroll_speed:6,scroll_pause:1,max_count:15,show_qr:false};
		await insert('displaysettings',{id:'screen',devicemode:'display',displaymode_style:'next_matches',hall_options:hallOptions});
		await page.goto(base+'/bup/hall.html?tournament='+key+'&view=next_matches&profile=screen&location_id=two');
		await page.waitForSelector('#hall-connection[hidden]');
		assert.deepStrictEqual(await page.$$eval('.upcoming_tbody tr',rows=>rows.map(row=>row.dataset.match_id)),['other']);
		assert.equal(await page.$('#main_q_code_upcoming'),null);
		await db.displaysettings.update_async({id:'screen'},{$set:{'hall_options.show_qr':true}});
		admin.notify_change(app,key,'update_display_setting',{setting:{id:'screen'}});
		await page.waitForSelector('#main_q_code_upcoming[src^="data:image/"]');
		await insert('matches',Array.from({length:14}, (_,i) => match('extra'+i,'preparation','two',10+i)));
		admin.notify_change(app,key,'update_tournament',{});
		await page.setViewport({width:390,height:220});
		await page.waitForFunction(()=>document.querySelectorAll('.upcoming_tbody tr').length===15 &&
			document.querySelector('main').scrollHeight > document.querySelector('main').clientHeight);
		assert.equal(await page.$eval('main',main=>main.scrollTop),0);
		await db.displaysettings.update_async({id:'screen'},{$set:{'hall_options.scroll_enabled':true}});
		admin.notify_change(app,key,'update_display_setting',{setting:{id:'screen'}});
		await page.waitForFunction(()=>document.querySelector('main').scrollTop > 5);
		await db.displaysettings.update_async({id:'screen'},{$set:{'hall_options.scroll_enabled':false}});
		admin.notify_change(app,key,'update_display_setting',{setting:{id:'screen'}});
		await page.waitForFunction(()=>document.querySelector('main').scrollTop === 0);
		await db.displaysettings.update_async({id:'screen'},{$set:{'hall_options.max_count':1}});
		admin.notify_change(app,key,'update_display_setting',{setting:{id:'screen'}});
		await page.waitForFunction(()=>document.querySelectorAll('.upcoming_tbody tr').length===1);
		console.log('OK profile location, QR toggle, automatic scrolling and single-game limit');
		console.log('OK check-in, call overlay, reconnect and v2 transport');
	} finally {
		await browser.close();
		app.wss.close();
		await new Promise(resolve=>server.close(resolve));
	}
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
