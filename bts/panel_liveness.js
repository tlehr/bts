'use strict';

// A silent scoreboard is healthy while its browser answers WebSocket control frames.
module.exports = function watchPanel(ws, intervalMs = 10000) {
	let unanswered = 0;
	const received = () => { unanswered = 0; };
	ws.on('pong', received);
	ws.on('message', received);
	const timer = setInterval(() => {
		if (ws.readyState !== 1) return;
		if (unanswered >= 2) {
			ws.terminate();
			return;
		}
		unanswered++;
		ws.ping();
	}, intervalMs);
	timer.unref();
	ws.once('close', () => {
		clearInterval(timer);
		ws.removeListener('message', received);
		ws.removeListener('pong', received);
	});
};
