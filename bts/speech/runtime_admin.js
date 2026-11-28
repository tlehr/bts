'use strict';

const {configuration} = require('./broker');
const {request} = require('./http');

async function handle(app, ws, msg) {
    if (!msg.tournament_key || msg.tournament_key !== ws.speech_tournament_key) {
        return ws.respond(msg, {message:'tournament_not_loaded'});
    }
    try {
        const config = app.speech?.broker?.config || configuration(app.config.speech);
        if (!config.enabled) throw new Error('runtime_unavailable');
        const update = msg.type === 'speech_runtime_update';
        if (update && !['update', 'rollback'].includes(msg.action)) throw new Error('runtime_invalid_action');
        const runtime = await request(config.base_url, config.api_key, update ? 'POST' : 'GET', '/v1/runtime',
            update ? {action:msg.action} : undefined, 5000, {'X-Status-Request':'1'});
        return ws.respond(msg, null, {runtime});
    } catch (error) {
        const code = error.response?.error?.code || error.message;
        return ws.respond(msg, {message:error.status === 404 ? 'runtime_not_managed' :
            /^runtime_[a-z_]+$/.test(code || '') ? code : 'runtime_unavailable'});
    }
}

module.exports = {handle};
