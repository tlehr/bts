'use strict';
const assert = require('assert');
const http = require('http');
const {handle} = require('../bts/speech/runtime_admin');
const {configuration} = require('../bts/speech/broker');

describe('Speech runtime management', function() {
    let server, app, ws, received, response, status;
    const invoke = message => new Promise(resolve => {
        ws.respond = (_message, error, value) => resolve({error, value});
        handle(app, ws, {tournament_key:'one', ...message});
    });
    beforeEach(async function() {
        received = [];status = 200;response = {supported:true, phase:'ready', can_update:true};
        server = http.createServer((req, res) => {
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', () => {
                received.push({method:req.method, path:req.url, headers:req.headers, body});
                res.writeHead(status, {'Content-Type':'application/json'});
                res.end(JSON.stringify(response));
            });
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const config = configuration({enabled:true, url:'http://127.0.0.1:' + server.address().port});
        app = {config:{}, speech:{broker:{config}}};
        ws = {speech_tournament_key:'one'};
    });
    afterEach(async function() { await new Promise(resolve => server.close(resolve)); });
    it('reads the active server even when speech generation is unavailable', async function() {
        response.phase = 'error';
        const result = await invoke({type:'speech_runtime_get'});
        assert.ifError(result.error);assert.strictEqual(result.value.runtime.phase, 'error');
        assert.strictEqual(received[0].path, '/v1/runtime');assert.strictEqual(received[0].method, 'GET');
    });
    it('forwards only the selected action with the browser protection header', async function() {
        status = 202;
        for (const action of ['update', 'rollback']) {
            const result = await invoke({type:'speech_runtime_update', action, command:'ignored', url:'http://other.invalid'});
            assert.ifError(result.error);
            const request = received.at(-1);
            assert.strictEqual(request.method, 'POST');assert.strictEqual(request.headers['x-status-request'], '1');
            assert.deepStrictEqual(JSON.parse(request.body), {action});
        }
    });
    it('requires an already loaded tournament and a supported action', async function() {
        assert.strictEqual((await invoke({type:'speech_runtime_get', tournament_key:'other'})).error.message, 'tournament_not_loaded');
        assert.strictEqual((await invoke({type:'speech_runtime_update', action:'execute'})).error.message, 'runtime_invalid_action');
        assert.strictEqual(received.length, 0);
    });
    it('reports older servers and busy updates without leaking upstream details', async function() {
        status = 404;response = {private:'private upstream details'};
        assert.strictEqual((await invoke({type:'speech_runtime_get'})).error.message, 'runtime_not_managed');
        status = 409;response = {error:{code:'runtime_service_busy', message:'private upstream details'}};
        const result = await invoke({type:'speech_runtime_update', action:'update'});
        assert.deepStrictEqual(result.error, {message:'runtime_service_busy'});
    });
});
