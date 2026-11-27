'use strict';
const assert = require('assert');
const {once} = require('events');
const WebSocket = require('ws');
const watch = require('../bts/panel_liveness');

describe('BUP connection liveness', () => {
	it('keeps an idle browser connected and closes a link that silently loses incoming data', async () => {
		const server = new WebSocket.Server({host:'127.0.0.1', port:0});
		await once(server, 'listening');
		const connected = once(server, 'connection');
		const client = new WebSocket('ws://127.0.0.1:' + server.address().port);
		try {
			const [panel] = await connected;
			watch(panel, 25);
			for (let i=0; i<4; i++) await once(panel, 'pong');
			client._socket.pause();
			const [code] = await once(panel, 'close');
			assert.equal(code, 1006);
		} finally {
			client.terminate();
			await new Promise(resolve => server.close(resolve));
		}
	});
});
