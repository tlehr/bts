'use strict';

const { OPEN } = require('ws');
const feeds = new WeakMap();
const readHostHealth = require('./host-health.cjs')();

const batteries = new WeakMap();

function reportBattery(app, ws, msg) {
	const ip = ws._socket?.remoteAddress?.replace(/^::ffff:/i, '');
	const key = msg.tournament_key;
	if (!ip || !require('net').isIP(ip) || typeof key !== 'string' || !key || key.length > 128 ||
		!Number.isFinite(msg.level) || msg.level < 0 || msg.level > 1 || typeof msg.charging !== 'boolean')
		return ws.respond(msg, {message: 'Invalid notebook battery'});
	let reports = batteries.get(app);
	if (!reports) batteries.set(app, reports = new Map());
	const previous = reports.get(ws);
	if (!previous) ws.once('close', () => {
		const last = reports.get(ws);
		reports.delete(ws);
		changed(app, last.key);
	});
	reports.delete(ws);
	reports.set(ws, {key, ip, level: msg.level, charging: msg.charging});
	if (previous && previous.key !== key) changed(app, previous.key);
	changed(app, key);
	ws.respond(msg);
}

async function notebookBatteries(app, tournament) {
	const byIp = new Map();
	for (const {key, ip, level, charging} of batteries.get(app)?.values() || []) {
		if (key === tournament) byIp.set(ip, {ip, level, charging});
	}
	if (byIp.size) {
		// Only directly connected IPv4 peers appear in the kernel ARP table.
		const arp = await require('fs').promises.readFile('/proc/net/arp', 'utf8').catch(() => '');
		const addresses = new Map();
		for (const line of arp.split('\n')) {
			const [ip, hardware, flags, mac] = line.trim().split(/\s+/);
			if (!byIp.has(ip) || Number(hardware) !== 1 || !(Number(flags) & 2) ||
				!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac) || mac === '00:00:00:00:00:00') continue;
			if (!addresses.has(ip)) addresses.set(ip, new Set());
			addresses.get(ip).add(mac.toLowerCase());
		}
		for (const [ip, macs] of addresses) if (macs.size === 1) byIp.get(ip).mac = [...macs][0];
	}
	return [...byIp.values()];
}

async function readPanels(app, key) {
	const [rows, courts] = await Promise.all([
		app.db.display_court_displaysettings.find_async({}),
		app.db.courts.find_async({tournament_key: key}),
	]);
	const courtNumbers = new Map(courts.map(court => [court._id, court.num]));
	const panels = new Map();
	for (const row of rows) {
		if (row.client_id == null || row.client_id === 'deleted') continue;
		const id = String(row.client_id);
		const previous = panels.get(id);
		panels.set(id, {client_id: id, hostname: row.hostname || previous?.hostname,
			court_id: row.court_id ?? previous?.court_id, battery: row.battery || previous?.battery});
	}
	// Dieselben aktiven BUP-v1/v2-Verbindungen und ACK-Mittelwerte wie in der BTS-Geräteansicht.
	const displays = await require('./bupws').add_display_status(app, {key}, [...panels.values()], data => data);
	return displays.map(({client_id, hostname, online, battery, court_id, tablet_receipt_stats, display_render_stats: stats}) => ({
		client_id, hostname, tablet_receipt_stats, online: online === true, court_id: court_id || null, court_num: courtNumbers.get(court_id) ?? null,
		battery: battery && {level: battery.level, charging: battery.charging === true},
		display_render_stats: stats && {ack_count: stats.ack_count, avg_roundtrip_ms: stats.avg_roundtrip_ms},
	}));
}

function connect(app, key, ws) {
	let groups = feeds.get(app);
	if (!groups) feeds.set(app, groups = new Map());
	let group = groups.get(key);
	if (!group) {
		const clients = new Set();
		let busy = false;
		let dirty = false;
		function refresh() {
			dirty = true;
			if (busy) return;
			busy = true;
			setImmediate(async () => {
				try {
					while (dirty && clients.size) {
						dirty = false;
						const panels = await readPanels(app, key);
						const [notebooks, server_health] = await Promise.all([notebookBatteries(app, key), readHostHealth()]);
						const data = JSON.stringify({type: 'panels', panels, server_health, notebook_batteries: notebooks.length ? notebooks : undefined});
						for (const client of clients) {
							if (client.bufferedAmount > 512 * 1024) client.terminate();
							else if (client.readyState === OPEN) client.send(data);
						}
					}
				} catch {
					for (const client of clients) client.close(1011, 'Panel snapshot unavailable');
				} finally { busy = false; }
			});
		}
		group = {clients, refresh, timer: setInterval(refresh, 30000)};
		group.timer.unref();
		groups.set(key, group);
	}
	group.clients.add(ws);
	ws.on('error', () => ws.terminate());
	ws.on('message', () => ws.close(1008, 'Read-only feed'));
	ws.once('close', () => {
		group.clients.delete(ws);
		if (!group.clients.size) {
			clearInterval(group.timer);
			groups.delete(key);
		}
	});
	group.refresh();
}

function changed(app, key) {
	feeds.get(app)?.get(key || 'default')?.refresh();
}
module.exports = {connect, changed, reportBattery};
