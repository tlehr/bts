'use strict';

const fs = require('fs');
const path = require('path');
const url = require('url');

const async = require('async');
const body_parser = require('body-parser');
const ws_module = require('ws');
const express = require('express');
const favicon = require('serve-favicon');

const admin = require('./admin');
const btp_manager = require('./btp_manager');
const bupws = require('./bupws');
const bupws_v2 = require('./bupws_v2');
const clock = require('./clock');
const database = require('./database');
const http_api = require('./http_api');
const match_utils = require('./match_utils');
const serror = require('./serror');
const shortcuts = require('./shortcuts');
const ticker_manager = require('./ticker_manager');
const utils = require('./utils');
const wshandler = require('./wshandler');

function read_config(callback, autocreate) {
	fs.readFile('config.json', 'utf8', (err, config_json) => {
		if (autocreate && err && (err.code === 'ENOENT')) {
			utils.copy_file('config.json.default', 'config.json', function(err) {
				if (err) return callback(err);

				require('./server_diagnostics').log(null, null, 'Created default configuration in ' + path.resolve('config.json'));
				read_config(callback, false);
			});
			return;
		}
		if (err) return callback(err);

		const config = JSON.parse(config_json);
		callback(err, config);
	});
}

function main() {
	async.waterfall([
		cb => read_config(cb, true),
		function(config, cb) {
			serror.setup(config);

			database.init((err, db) => cb(err, config, db));
		},
		function (config, db, cb) {
			const app = create_app(config, db, {configFile:path.resolve('config.json')});
			clock.init(app).then(() => {
					match_utils.start_technical_official_pause_manager(app);
					match_utils.start_player_court_reconciliation_manager(app);
					match_utils.start_preparation_age_auto_call_manager(app);
					match_utils.start_preparation_pause_auto_call_manager(app);
					btp_manager.init(app, (err) => cb(err, app));
				}).catch(cb);
		}, function(app, cb) {
			ticker_manager.init(app, cb);
		},
	], function(err) {
		if (err) throw err;
	});
}

function cadmin_router(assetCache) {
	const router = express.Router();
	router.get(/^\/t\/([a-zA-Z0-9_-]+)\/(upcoming|current_matches|next_matches|self_check_in)\/?$/, (req,res) => {
		const params = new URLSearchParams(req.url.split('?')[1]);
		params.set('tournament',req.params[0]);
		params.set('view',req.params[1]);
		res.redirect('/bup/hall.html?' + params);
	});
	router.get('/t/:tournament_key/speech-helpers/', function(req, res) {
		res.redirect('/admin/t/' + encodeURIComponent(req.params.tournament_key) + '/edit/speech#speech-helpers');
	});
	router.get('/diagnostics/', function(req, res, next) {
		fs.readFile(path.join(utils.root_dir(), 'static', 'diagnostics.html'), 'utf8', function(error, html) {
			if (error) return next(error);
			res.set('Cache-Control', 'no-store');
			res.type('html').send(req.app.diagnostics ? require('./diagnostics/pages').html(html, req.app.diagnostics.version) : html);
		});
	});
	router.get('/t/:tournament_key/speech-planning/plan/', function(req, res, next) {
		fs.readFile(path.join(utils.root_dir(), 'docs', 'sprachgenerierung-reihenfolge.html'), 'utf8', function(err, html) {
			if (err) return next(err);
			res.set('Cache-Control', 'no-store');
			html = html.replace('../static/css/speech_diagram.css', '/static/css/speech_diagram.css')
				.replace('</head>', '<link rel="stylesheet" href="/static/css/speech_planning.css"><link rel="stylesheet" href="/static/css/speech_health.css"><link rel="stylesheet" href="/static/ui-library/ui-library.css"><script defer src="/static/ui-library/components/native.js"></script><script defer src="/static/ui-library/components/text.js"></script><script defer src="/static/ui-library/components/switch.js"></script><script defer src="/static/ui-library/components/icons.js"></script><script defer src="/static/ui-library/components/button.js"></script><script defer src="/static/ui-library/components/layout.js"></script><script defer src="/static/js/admin_ui.js"></script></head>')
				.replace('</html>', '<script src="/static/js/speech_health.js"></script><script src="/static/js/speech_planning_games.js"></script><script defer src="/static/js/speech_planning.js"></script></html>');
			res.type('html').send(req.app.diagnostics ? require('./diagnostics/pages').html(html, req.app.diagnostics.version) : html);
		});
	});
	router.get('/pdf-viewer/:filename', function(req, res, next) {
		fs.readFile(path.join(utils.root_dir(), 'static', 'accounting_pdf_viewer.html'), 'utf8', function(err, html) {
			if (err) return next(err);
			res.set('Content-Type', 'text/html');
			res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
			res.set('Pragma', 'no-cache');
			res.set('Expires', '0');
			res.send(html);
		});
	});
	router.use(function(req, res, next) {
		fs.readFile(path.join(utils.root_dir(), 'static', 'cbts.html'), 'utf8', function(err, html) {
			if (err) return next(err);
			res.set('Content-Type', 'text/html');
			res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
			res.set('Pragma', 'no-cache');
			res.set('Expires', '0');

			html = html.replace(/{{error_reporting}}/g, JSON.stringify(serror.active(req.app.config)));
			html = html.replace(/{{static_path}}/g, '/static/');
			html = html.replace(/{{root_path}}/g, '/');
			html = html.replace(/{{app_root}}/g, '/admin/');
			assetCache.decorate(html).then(value=>res.send(req.app.diagnostics ? require('./diagnostics/pages').html(value, req.app.diagnostics.version) : value), next);
		});
	});
	return router;
}

function create_app(config, db, {configFile = null} = {}) {
	
	const app = express();
	app.config = config;
	app.db = db;
	app.config_file = configFile;
	require('./match_protocol').attach(app);
	if (config.diagnostics?.enabled !== false) app.diagnostics = new (require('./diagnostics').Diagnostics)(app, require('./diagnostics/pages').buildVersion(config));
	app.speech = require('./speech').create(app);
	const assetCache=require('./admin_asset_cache')(utils.root_dir());
	app.use(assetCache.serve);
	app.use('/bup/', require('./diagnostics/pages').bup(config.bup_location, config.bup_index));
	app.use('/bup/', express.static(config.bup_location, {index: config.bup_index}));
	app.use('/bupdev/', require('./diagnostics/pages').bup(path.join(utils.root_dir(), 'static/bup/dev/')));
	app.use('/bupdev/', express.static(path.join(utils.root_dir(), 'static/bup/dev/')));
	app.use('/static/', express.static('static/', {}));
	app.use('/admin/', cadmin_router(assetCache));
	app.get('/', function(req, res) {
		res.redirect('/admin/');
	});
	app.use(favicon(utils.root_dir() + '/static/icons/favicon.ico'));
	app.use('/d(:courtnum)?', shortcuts.display_handler);
	app.use('/u(:courtnum)?', shortcuts.umpire_handler);

	const certificate_assets = require('./certificate_assets');
	require('./advertisement_assets').register(app);
	require('./accounting_expenses').register(app);
	require('./accounting_deposits').register(app);
	require('./accounting_cash').register(app);
	app.post('/h/:tournament_key/certificates/background', body_parser.raw({type: ['application/pdf', 'image/png', 'image/jpeg', 'application/octet-stream'], limit: certificate_assets.MAX_BYTES}), certificate_assets.upload);
	app.get('/h/:tournament_key/certificates/background/:asset_id', certificate_assets.get);
	app.use(body_parser.json());
	app.get('/h/:tournament_key/m/:match_id/info', http_api.matchinfo_handler);
	app.get('/h/:tournament_key/logo/:logo_id', http_api.logo_handler);
	app.get('/h/preview/display/:variant.json', http_api.display_preview_handler);
	if (!app.speech.request) app.get('/h/:tournament_key/speech/audio/:audio_id', require('./speech/proxy'));

	var server = null;
	if (config.enable_https) {
		const options = {
			key: fs.readFileSync(config.https_key),
			cert: fs.readFileSync(config.https_cert)
		}
		server = require('https').createServer(options, app);
	} else {
		server = require('http').createServer(app);
	}
	
	const wss = new ws_module.Server({ server: server });
	app.speech.start();
	server.once('close', () => { app.speech.stop(); app.diagnostics?.close(); require('./call_status').close(app); });
	app.wss = wss;
	wss.on('connection', function connection(ws, req) {
		const location = url.parse(req.url, true);
		if (location.pathname === '/ws/monitor/panels') {
			const key = location.query.tournament || 'default';
			if (typeof key !== 'string' || key.length > 128) return ws.close(1008, 'Invalid tournament');
			return require('./monitor_feed').connect(app, key, ws);
		} else if (location.path === '/ws/diagnostics') {
			let sameOrigin = !req.headers.origin;
			try { if (req.headers.origin) sameOrigin = new URL(req.headers.origin).host === req.headers.host; } catch (_) { /* Reject malformed origins. */ }
			if (!app.diagnostics || !sameOrigin) return ws.close(1008, 'diagnostics unavailable');
			return app.diagnostics.connect(ws);
		} else if (location.path === '/ws/admin') {
			return wshandler.handle(admin, app, ws);
		} else if (location.path === '/ws/bup') {
			require('./panel_liveness')(ws);
			return wshandler.handle(bupws, app, ws);
		} else if (location.path === '/ws/bup_v2') {
			require('./panel_liveness')(ws);
			if (ws.protocol === 'bts.registration.v2' || ws.protocol === 'bts.hall.v2') {
				try {
					if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw new Error();
				} catch (_) { return ws.close(1008, 'Invalid panel origin'); }
				return wshandler.handle(ws.protocol === 'bts.hall.v2' ? require('./hall_feed') : require('./registration_feed'), app, ws);
			}
			return wshandler.handle(bupws_v2, app, ws);
		} else {
			ws.send(JSON.stringify({
				type: 'error',
				message: 'Unsupported location ' + location.path,
			}));
			ws.close();
		}
	});

	if (config.enable_https) {
		server.listen(config.https_port, function () {
			require('./server_diagnostics').log(app, null, 'HTTPS server listening on port ' + config.https_port);
		});
		const httpApp = express();
		httpApp.get("*", function (req, res, next) {
			var host = req.headers.host.split(":")[0]
			if (config.https_port != 443) {
				host = host + ":" + config.https_port
			}
			res.redirect("https://" + host + req.path);
		});

		require('http').createServer(httpApp).listen(config.port, function () {
			require('./server_diagnostics').log(app, null, 'HTTP server listening on port ' + config.port + ' ==> permanently redirected to https.');
		});
	} else {
		server.listen(config.port, config.host, function () {
			require('./server_diagnostics').log(app, null, 'HTTP server listening on port ' + config.port);
		});
	}
	return app;
}

if (require.main === module) main();
module.exports = { create_app, read_config };
