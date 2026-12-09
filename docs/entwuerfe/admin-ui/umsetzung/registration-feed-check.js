'use strict';

const assert = require('assert');
const {Server} = require('ws');
const database = require('../../../../bts/database');
const feed = require('../../../../bts/registration_feed');
const handler = require('../../../../bts/wshandler');

async function fixture() {
	const app = {db:await database.init_test()};
	const sockets = new Server({noServer:true});
	const clients = [], frames = [], requests = [];
	let dropAnswer = false;
	sockets.on('connection',ws => {
		assert.strictEqual(ws.protocol,'bts.registration.v2');
		clients.push(ws);
		ws.on('message',raw=>requests.push(JSON.parse(raw)));
		handler.handle(feed,app,ws);
		const send = ws.sendmsg;
		ws.sendmsg = msg => {
			frames.push(msg);
			if (dropAnswer && msg.type === 'answer' && msg.slot) {
				dropAnswer = false;
				return ws.terminate();
			}
			send(msg);
		};
	});

	async function verify(c,until) {
		const tournament = await c.evaluate('({key:curt.key,events:curt.events,registration_open_events:curt.registration_open_events,registration_stage_comments:curt.registration_stage_comments,registration_player_comments:curt.registration_player_comments})');
		tournament.events.events.push({id:'hidden',name:'VERTRAULICH',is_drawn:false,stages:[{stage_type:1,entries:[{stage_entry_id:77,team:{players:[{btp_id:77,name:'Gesperrt'}]}}]}]});
		await new Promise((resolve,reject) => app.db.tournaments.insert(tournament,e=>e?reject(e):resolve()));
		await c.evaluate(`window.bupTests=[0,1].map(() => {
			const frame=document.createElement('iframe');
			frame.style.cssText='width:768px;height:1024px;position:fixed;left:-2000px;border:0';
			frame.src='/bup/registration.html?tournament=preview&discipline=release';
			document.body.append(frame);return frame;
		}); window.tabletDoc=i=>bupTests[i].contentDocument;`);
		await until(()=>c.evaluate("bupTests.every(f=>f.contentDocument.querySelectorAll('.registration_player_check').length===3)"));
		const original = await c.evaluate(`(() => {
			const style=(doc,selector)=>{const el=doc.querySelector(selector),s=doc.defaultView.getComputedStyle(el);
				return [el.textContent,s.height,s.fontSize,s.color,s.backgroundColor]};
			const selectors=['.registration_check_title h1','.registration_stage h3','.registration_status_present','.registration_entry_name','.registration_summary'];
			return selectors.map(s=>[style(document,s),style(tabletDoc(0),s)]);
		})()`);
		for (const [admin,bup] of original) assert.deepStrictEqual(bup,admin);
		assert(!JSON.stringify(frames).includes('VERTRAULICH'));
		const bytes = msg => Buffer.byteLength(JSON.stringify(msg));
		const baseline = bytes(frames.find(m=>m.state));
		const count = requests.length;
		await c.evaluate(`(()=>{const input=tabletDoc(0).querySelector('input[type=search]');input.value='Süd';input.dispatchEvent(new Event('input'))})()`);
		assert.strictEqual(await c.evaluate("tabletDoc(0).querySelectorAll('.registration_player_check:not([hidden])').length"),1);
		assert.strictEqual(requests.length,count);
		await c.evaluate("tabletDoc(0).querySelector('.registration_filter_clear').click();tabletDoc(0).querySelector('.registration_status_present').click()");
		await until(()=>c.evaluate("tabletDoc(1).querySelector('.registration_status_present').getAttribute('aria-pressed')==='true'"));
		const delta = frames.find(m=>m.patch);
		assert.deepStrictEqual(delta.patch,[[['statuses','1:1'],'present']]);
		await c.evaluate("tabletDoc(1).querySelector('.registration_status_present').click()");
		await until(()=>c.evaluate("tabletDoc(0).querySelector('.registration_status_present').getAttribute('aria-pressed')==='false'"));
		dropAnswer = true;
		await c.evaluate(`(()=>{const doc=tabletDoc(0),editor=doc.querySelector('.registration_stage_comment_editor');
			const input=editor.querySelector('textarea');input.value='WLAN-Test';input.dispatchEvent(new Event('input'));editor.querySelector('button').click()})()`);
		await until(()=>clients.length>=3 && !dropAnswer && c.evaluate("bupTests.every(f=>f.contentDocument.getElementById('registration-connection').hidden && [...f.contentDocument.querySelectorAll('.bts-ui-comment-text')].filter(n=>n.textContent==='WLAN-Test').length===1)"));
		const stored = await app.db.tournaments.findOne_async({key:'preview'});
		const notes = Object.entries(stored.registration_stage_comments['release:discipline']).filter(([,n])=>n.comment==='WLAN-Test');
		assert.strictEqual(notes.length,1);
		await new Promise((resolve,reject)=>require('../../../../bts/admin').handle_registration_stage_comment_read(app,
			{respond:(_msg,err)=>err?reject(err):resolve()},{tournament_key:'preview',key:'release:discipline',slot:notes[0][0],direction:'check_to_control'}));
		await until(()=>c.evaluate("bupTests.every(f=>[...f.contentDocument.querySelectorAll('[data-bts-ui=comment]')].find(n=>n.textContent.includes('WLAN-Test')).querySelector('[data-icon=check]'))"));
		await new Promise((resolve,reject)=>require('../../../../bts/admin').handle_registration_open_event(app,
			{respond:(_msg,err)=>err?reject(err):resolve()},{tournament_key:'preview',event_key:'release',is_open:false}));
		await until(()=>c.evaluate("bupTests.every(f=>f.contentDocument.querySelector('.registration_empty')?.textContent.includes('keine Meldungen freigegeben'))"));
		const closedWithoutLink = "bupTests.every(f=>f.contentDocument.querySelector('.registration_empty')?.textContent.includes('keine Meldungen freigegeben') && !f.contentDocument.querySelector('a[href*=registration_control]'))";
		assert(await c.evaluate(closedWithoutLink), 'Closing registration must remove access links to the control view');
		await c.evaluate("new Promise(resolve=>{const frame=bupTests[0];frame.addEventListener('load',resolve,{once:true});frame.contentWindow.location.reload()}).then(()=>true)");
		await until(()=>c.evaluate(closedWithoutLink));
		const stale = {type:'registration_action',rid:'stale',action:'player_status',key:'1:1',status:'present'};
		await feed.handle_registration_action(app,clients.at(-1),stale);
		assert(frames.some(m=>m.rid==='stale' && m.type==='error'));
		await new Promise((resolve,reject)=>require('../../../../bts/admin').handle_registration_open_event(app,
			{respond:(_msg,err)=>err?reject(err):resolve()},{tournament_key:'preview',event_key:'release',is_open:true}));
		await until(()=>c.evaluate("bupTests.every(f=>f.contentDocument.querySelectorAll('.registration_player_check').length===3 && f.contentDocument.body.textContent.includes('WLAN-Test'))"));
		assert(frames.every(m=>m.rid==='stale' || ['registration_state','answer'].includes(m.type)));
		await c.evaluate('bupTests.forEach(f=>f.remove())');
		console.log('OK Two BUP tablets match the original view, share status and receipts, and replay a lost comment acknowledgement once. Snapshot '+baseline+' bytes; status delta '+bytes(delta)+' bytes.');
	}
	return {sockets,verify};
}

module.exports = {fixture};
