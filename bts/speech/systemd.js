'use strict';

const {execFile} = require('child_process');
const {promisify} = require('util');
const os = require('os');
const {configuration} = require('./broker');
const {request} = require('./http');

const UNIT = 'bts-sprachserver.service';
const controllers = new WeakMap();
const fail = code => { throw new Error('speech_systemd_' + code); };

function settings(speech = {}, env = process.env) {
    return {
        autostart: env.BTS_SPEECH_AUTOSTART === undefined ? speech.autostart === true : env.BTS_SPEECH_AUTOSTART === 'true',
        scope: env.BTS_SPEECH_SYSTEMD_SCOPE || speech.systemd_scope || 'user',
    };
}

function local(address) {
    try {
        const host = new URL(address).hostname.replace(/^\[|\]$/g, '').toLowerCase();
        return ['localhost', '::1', os.hostname().toLowerCase()].includes(host) || /^127\.\d+\.\d+\.\d+$/.test(host) ||
            Object.values(os.networkInterfaces()).flat().some(item => item.address.toLowerCase() === host);
    } catch (_) { return false; }
}

class Controller {
    constructor(app, options = {}) {
        this.app = app;
        this.execute = options.execute || promisify(execFile);
        this.request = options.request || request;
        this.platform = options.platform || process.platform;
        this.now = options.now || Date.now;
        this.pending = null;
        this.reading = null;
        this.cached = null;
        this.last_error = null;
        this.requested_until = 0;
    }

    config() {
        return {...settings(this.app.config.speech),
            connection: {...(this.app.speech?.broker?.config || configuration(this.app.config.speech))}};
    }

    async command(scope, action) {
        try {
            const args = [scope === 'user' ? '--user' : '--system', '--no-pager', '--no-ask-password', action, UNIT];
            if (action === 'show') args.push('--property=LoadState,ActiveState,SubState,Result,MainPID');
            return await this.execute('/usr/bin/systemctl', args, {
                timeout: action === 'show' ? 3000 : 10000, maxBuffer: 16384,
                env: {...process.env, LC_ALL: 'C'},
            });
        } catch (error) {
            if (error.code === 'ENOENT') fail('unsupported');
            if (error.code === 'EACCES' || /access denied|authentication|permission denied/i.test(error.stderr || '')) fail('permission_denied');
            if (error.killed) fail('timeout');
            fail('unavailable');
        }
    }

    async probe(connection) {
        try {
            const value = await this.request(connection.base_url, connection.api_key, 'GET', '/health', undefined, 2000);
            return {response: true, value};
        } catch (error) {
            if (error.status) return {response: true, value: error.response};
            // A timeout/reset can be a busy existing process. Only a refused
            // connection is evidence that it is safe to start another process.
            return {response: error.code !== 'ECONNREFUSED',
                error: error.message === 'speech_timeout' ? 'speech_systemd_timeout' : 'speech_systemd_unavailable'};
        }
    }

    async inspect(config) {
        const {scope, connection} = config;
        const base = {unit: UNIT, scope, supported: this.platform === 'linux', installed: false, can_start: false};
        if (!base.supported) return {...base, state: 'unsupported'};
        if (!['user', 'system'].includes(scope)) return {...base, state: 'invalid_scope'};
        if (!connection.enabled) return {...base, state: 'disabled'};
        if (!local(connection.base_url)) return {...base, state: 'remote'};
        const [unit, probe] = await Promise.allSettled([this.command(scope, 'show'), this.probe(connection)]);
        if (unit.status === 'rejected') return {...base, state: 'unavailable', error: unit.reason.message};
        const properties = Object.fromEntries(unit.value.stdout.trim().split('\n').map(line => {
            const index = line.indexOf('=');return [line.slice(0, index), line.slice(index + 1)];
        }));
        const running = ['active', 'activating', 'reloading'].includes(properties.ActiveState);
        const health = probe.status === 'fulfilled' ? probe.value : {response: false};
        const valid = ['kitten_cpp', 'qwen'].includes(health.value?.backend) &&
            ['ready', 'starting', 'stopping', 'error'].includes(health.value?.status);
        let state = properties.LoadState === 'not-found' ? 'missing' : properties.LoadState === 'masked' ? 'masked' :
            properties.LoadState !== 'loaded' ? 'unavailable' : properties.ActiveState === 'deactivating' ? 'stopping' :
                properties.ActiveState === 'failed' ? 'failed' : running || this.requested_until > this.now() ? 'starting' : 'stopped';
        if (health.response) state = valid ? health.value.status === 'starting' ? 'loading' : health.value.status : 'unexpected_response';
        if (state === 'ready') { this.last_error = null;this.app.speech?.health?.clear('systemd_start'); }
        return {...base, installed: properties.LoadState === 'loaded', state,
            active_state: properties.ActiveState, managed: running && Number(properties.MainPID) > 0,
            external: valid && !running, error: health.response && !valid ? health.error : this.last_error,
            can_start: properties.LoadState === 'loaded' && ['stopped', 'failed'].includes(state) && !this.pending};
    }

    status(fresh = false) {
        const config = this.config(), key = JSON.stringify([config.scope, config.connection.base_url, config.connection.enabled]);
        if (!fresh && this.cached?.key === key && this.cached.until > this.now()) return Promise.resolve(this.cached.value);
        if (this.reading?.key === key) return this.reading.promise;
        const promise = this.inspect(config).then(value => {
            this.cached = {key, value, until: this.now() + 2000};return value;
        }).finally(() => { if (this.reading?.promise === promise) this.reading = null; });
        this.reading = {key, promise};return promise;
    }

    start() {
        if (this.pending) return this.pending;
        const config = this.config();
        this.pending = this.launch(config).catch(error => {
            this.last_error = /^speech_systemd_[a-z_]+$/.test(error.message) ? error.message : 'speech_systemd_unavailable';
            throw new Error(this.last_error);
        }).finally(() => { this.pending = null;this.cached = null; });
        return this.pending;
    }

    async launch(config) {
        const view = await this.inspect(config);
        // A service started in a terminal must not be duplicated by the UI.
        if (['ready', 'loading', 'starting'].includes(view.state)) return view;
        if (view.external) fail('already_running');
        if (!view.installed || !['stopped', 'failed'].includes(view.state)) {
            if (view.error) throw new Error(view.error);
            fail(view.state);
        }
        if (JSON.stringify(config) !== JSON.stringify(this.config())) fail('connection_changed');
        await this.command(config.scope, 'start');
        this.last_error = null;
        this.requested_until = this.now() + 10000;
        this.app.speech?.health?.clear('systemd_start');
        return {...view, state: 'starting', can_start: false};
    }

    async autostart() {
        const config = this.config();
        if (!config.autostart || !config.connection.enabled) return;
        try { await this.start(); }
        catch (error) { this.app.speech?.health?.fail('systemd_start', error, false); }
    }
}

function controller(app) {
    if (!controllers.has(app)) controllers.set(app, new Controller(app));
    return controllers.get(app);
}

async function handle(app, ws, msg) {
    if (!msg.tournament_key || msg.tournament_key !== ws.speech_tournament_key) return ws.respond(msg, {message: 'tournament_not_loaded'});
    try {
        if (!['speech_systemd_get', 'speech_systemd_start'].includes(msg.type)) fail('invalid_request');
        const service = controller(app);
        const value = await (msg.type === 'speech_systemd_start' ? service.start() : service.status());
        return ws.respond(msg, null, {systemd: value});
    } catch (error) {
        return ws.respond(msg, {message: /^speech_systemd_[a-z_]+$/.test(error.message) ? error.message : 'speech_systemd_unavailable'});
    }
}

module.exports = {Controller, controller, handle, settings};
