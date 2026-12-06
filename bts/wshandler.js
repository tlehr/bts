'use strict';

const serror = require('./serror');


function handle(mod, app, ws) {
	const outbox = require('./admin_response/outbox')(ws);
	ws.outbox_stats = outbox.stats;
	function _ws_sendmsg(msg) {
		outbox.send(msg);
	}
	ws.sendmsg = _ws_sendmsg;
	ws.send_broadcast = outbox.shared;

	function response_message(request, err, response) {
		if (err) {
			response = {
				type: 'error',
				message: err.message,
			};
			if (typeof err.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(err.code)) response.code = err.code;
		}
		if (! response) {
			response = {
				status: 'ok',
			};
		}
		if (!response.type) {
			response.type = 'answer';
		}
		response.rid = request.rid;
		return response;
	}
	function _respond(request, err, response, background = false) {
		response = response_message(request, err, response);
		if (background && !err) outbox.large(response, request.key);
		else ws.sendmsg(response);
	}
	ws.respond = _respond;
	ws.respond_background = (request, err, response) => _respond(request, err, response, true);
	ws.reserve_response = request => {
		const reservation = outbox.reserve();
		return (err, response) => outbox.complete(reservation, response_message(request, err, response), request.key, !err);
	};

	mod.on_connect(app, ws);

	ws.on('message', function(msg_json) {
		try {
			const msg = JSON.parse(msg_json);
			if (!msg || !msg.type) {
				ws.sendmsg({
					type: 'error',
					message: 'invalid JSON or type missing',
				});
			}

			if (msg.type === 'error') {
				serror.silent('Received error message from client: ' + msg.message);
				return;
			}
			if (msg.tournament_key) {
				ws.last_tournament_key = msg.tournament_key;
			}

			mod.observe_receipt?.(app, ws, msg);
			const func = mod['handle_' + msg.type];
			if (func) {
				func(app, ws, msg);
				return;
			}

			const promise_func = mod['async_handle_' + msg.type];
			if (promise_func) {
				(async() => {
					try {
						await promise_func(app, ws, msg);
					} catch(e) {
						serror.silent('Error in async message handler: ' + e.stack);
						return;
					}
				})();
				return;
			}

			ws.sendmsg({
				type: 'error',
				message: 'Unsupported message type ' + msg.type,
				rid: msg.rid,
			});
		} catch (e) {
			serror.silent('Error in message handler: ' + e.stack);
			return;
		}
	});
	ws.on('close', function() {
		mod.on_close(app, ws);
	});
}

module.exports = {
	handle,
};
