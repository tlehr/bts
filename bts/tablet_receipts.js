'use strict';

const windowMs = 5 * 60 * 1000;
const sockets = new WeakMap();

function observe(app, ws, msg) {
	if (!msg.receipt_id && !msg.previous_receipt) return;
	let state = sockets.get(ws);
	if (!state) {
		state = {issued:new Map(), samples:[]};
		sockets.set(ws, state);
	}
	const now = Date.now();
	const previous = msg.previous_receipt;
	if (previous && state.issued.has(previous.id)) {
		const time = state.issued.get(previous.id);
		state.issued.delete(previous.id);
		const ms = previous.ms;
		if (now - time < windowMs && Number.isFinite(ms) && ms >= 0 && ms <= 60000) {
			state.samples.push({time, ms});
			if (state.samples.length > 64) state.samples.shift();
			require('./monitor_feed').changed(app, msg.tournament_key || ws.last_tournament_key);
		}
	}
	if (!['score_update','device_info','command_done','display_rendered'].includes(msg.type) || !Number.isSafeInteger(msg.receipt_id) || msg.receipt_id <= 0) return;
	state.issued.set(msg.receipt_id, now);
	if (state.issued.size > 64) state.issued.delete(state.issued.keys().next().value);
	ws.sendmsg({type:'tablet_received', receipt_id:msg.receipt_id});
}

function stats(ws) {
	const state = sockets.get(ws);
	if (!state) return;
	state.samples = state.samples.filter(s => Date.now() - s.time < windowMs);
	if (state.samples.length) return {
		ack_count:state.samples.length,
		avg_roundtrip_ms:Math.round(state.samples.reduce((sum,s) => sum+s.ms, 0)/state.samples.length),
	};
}
module.exports = {observe, stats};
