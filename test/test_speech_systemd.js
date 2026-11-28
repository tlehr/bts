'use strict';

const assert = require('assert');
const {Controller, handle, settings} = require('../bts/speech/systemd');
const {configuration} = require('../bts/speech/broker');

function fixture(values = {}) {
    const f = {calls: [], load: 'loaded', active: 'inactive', health: null, now: 10000};
    const speech = {enabled: true, url: 'http://127.0.0.1:8077', ...values};
    f.app = {config: {speech}, speech: {broker: {config: configuration(speech, {})}, health: {clear() {}, fail: (...args) => { f.failure = args; }}}};
    f.controller = new Controller(f.app, {platform: 'linux', now: () => f.now,
        execute: async (binary, args, options) => {
            f.calls.push({binary, args, options});
            if (f.execError) throw f.execError;
            if (args.includes('start')) { f.active = 'active'; return {stdout: ''}; }
            return {stdout: `LoadState=${f.load}\nActiveState=${f.active}\nSubState=${f.active === 'active' ? 'running' : 'dead'}\nMainPID=${f.active === 'active' ? 1234 : 0}\nResult=success\n`};
        },
        request: async () => {
            if (f.health) {
                if (f.health.status !== 'ready') throw Object.assign(new Error('speech_http_error'), {status: 503, response: f.health});
                return f.health;
            }
            throw Object.assign(new Error('refused'), {code: 'ECONNREFUSED'});
        },
    });
    return f;
}

describe('Local systemd speech startup', function() {
    it('starts only the fixed unit, coalesces concurrent requests and distinguishes loading from readiness', async function() {
        const f = fixture();
        assert.strictEqual((await f.controller.status()).can_start, true);
        const [one, two] = await Promise.all([f.controller.start(), f.controller.start()]);
        assert.strictEqual(one, two);
        assert.strictEqual(one.state, 'starting');
        const starts = f.calls.filter(call => call.args.includes('start'));
        assert.strictEqual(starts.length, 1);
        assert.deepStrictEqual(starts[0].args, ['--user', '--no-pager', '--no-ask-password', 'start', 'bts-sprachserver.service']);
        assert.strictEqual(starts[0].binary, '/usr/bin/systemctl');
        assert.strictEqual(starts[0].options.shell, undefined);
        await f.controller.start();
        assert.strictEqual(f.calls.filter(call => call.args.includes('start')).length, 1);
        f.health = {status: 'starting', backend: 'kitten_cpp'};
        assert.strictEqual((await f.controller.status(true)).state, 'loading');
        f.health.status = 'ready';
        assert.strictEqual((await f.controller.status(true)).state, 'ready');
    });

    it('also supports a system service without passing a password or running sudo', async function() {
        const f = fixture({systemd_scope: 'system'});
        await f.controller.start();
        assert(f.calls.every(call => call.binary === '/usr/bin/systemctl' && call.args[0] === '--system'));
    });

    for (const state of ['ready', 'starting', 'error']) it('never duplicates a terminal-started server: ' + state, async function() {
        const f = fixture();f.health = {status: state, backend: 'kitten_cpp'};
        const view = await f.controller.status();
        assert.strictEqual(view.external, true);assert.strictEqual(view.can_start, false);
        if (state === 'error') await assert.rejects(f.controller.start(), /already_running/);
        else await f.controller.start();
        assert(f.calls.every(call => !call.args.includes('start')));
    });

    for (const load of ['not-found', 'masked']) it('explains a service that cannot be started: ' + load, async function() {
        const f = fixture();f.load = load;
        const state = load === 'not-found' ? 'missing' : 'masked';
        assert.strictEqual((await f.controller.status()).state, state);
        await assert.rejects(f.controller.start(), new RegExp('speech_systemd_' + state));
        assert(f.calls.every(call => !call.args.includes('start')));
    });

    for (const [values, state] of [[{enabled: false}, 'disabled'], [{url: 'http://192.0.2.80:8077'}, 'remote'], [{systemd_scope: '--all'}, 'invalid_scope']]) {
        it('does not invoke systemd for ' + state, async function() {
            const f = fixture(values);
            assert.strictEqual((await f.controller.status()).state, state);
            await assert.rejects(f.controller.start(), new RegExp('speech_systemd_' + state));
            assert.deepStrictEqual(f.calls, []);
        });
    }

    it('does not start over a different HTTP application on the configured port', async function() {
        const f = fixture();f.health = {status: 'ready'};
        await assert.rejects(f.controller.start(), /unexpected_response/);
        assert(f.calls.every(call => !call.args.includes('start')));
    });

    it('does not duplicate an existing process when its health endpoint times out', async function() {
        const f = fixture();f.controller.request = async () => { throw new Error('speech_timeout'); };
        await assert.rejects(f.controller.start(), /speech_systemd_timeout/);
        assert(f.calls.every(call => !call.args.includes('start')));
    });

    it('retries a failed service explicitly and reports permission problems without raw output', async function() {
        const f = fixture();f.active = 'failed';
        assert.strictEqual((await f.controller.status()).can_start, true);
        const execute = f.controller.execute;
        f.controller.execute = (binary, args, options) => {
            if (args.includes('start')) throw Object.assign(new Error('private detail'), {stderr: 'Interactive authentication required: private detail'});
            return execute(binary, args, options);
        };
        await assert.rejects(f.controller.start(), {message: 'speech_systemd_permission_denied'});
        assert.strictEqual((await f.controller.status(true)).error, 'speech_systemd_permission_denied');
        f.controller.execute = execute;
        await f.controller.start();
        assert.strictEqual(f.controller.last_error, null);
    });

    it('leaves a changed connection untouched while an earlier start request is being checked', async function() {
        const f = fixture();
        f.controller.request = async () => { f.app.speech.broker.config.base_url = 'http://192.0.2.80:8077';throw Object.assign(new Error('offline'), {code: 'ECONNREFUSED'}); };
        await assert.rejects(f.controller.start(), /connection_changed/);
        assert(f.calls.every(call => !call.args.includes('start')));
    });

    it('starts automatically only when both speech and autostart are enabled; failures stay contained', async function() {
        for (const values of [{autostart: false}, {enabled: false, autostart: true}]) {
            const f = fixture(values);await f.controller.autostart();assert.deepStrictEqual(f.calls, []);
        }
        const f = fixture({autostart: true});
        await f.controller.autostart();assert(f.calls.some(call => call.args.includes('start')));
        f.load = 'not-found';f.active = 'inactive';f.now += 20000;
        await f.controller.autostart();
        assert.strictEqual(f.failure[0], 'systemd_start');
        assert.strictEqual(f.failure[1].message, 'speech_systemd_missing');
    });

    it('honors environment settings and rejects requests without a loaded tournament', async function() {
        assert.deepStrictEqual(settings({autostart: true}, {}), {autostart: true, scope: 'user'});
        assert.deepStrictEqual(settings({autostart: true}, {BTS_SPEECH_AUTOSTART: 'false', BTS_SPEECH_SYSTEMD_SCOPE: 'system'}), {autostart: false, scope: 'system'});
        let result;
        await handle({}, {respond: (_msg, error) => { result = error; }}, {type: 'speech_systemd_start', tournament_key: 'other'});
        assert.deepStrictEqual(result, {message: 'tournament_not_loaded'});
    });
});
