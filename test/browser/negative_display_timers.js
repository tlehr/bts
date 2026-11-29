'use strict';
/* eslint no-undef: off -- Evaluated callbacks run in the real BUP browser page. */

// Isolated real-browser regression: no live tournament or score endpoint.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const puppeteer = require('../../static/bup/dev/node_modules/puppeteer');
const root = path.resolve(__dirname, '../../static/bup/dev');

(async () => {
 const server = http.createServer((req, res) => {
  const filename = path.resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
  if (!filename.startsWith(root + path.sep)) { res.writeHead(403);res.end();return; }
  fs.readFile(filename, (error, data) => {
   if (error) { res.writeHead(404);res.end();return; }
   const types = {'.js':'text/javascript', '.html':'text/html', '.css':'text/css', '.svg':'image/svg+xml'};
   res.setHeader('Content-Type', types[path.extname(filename)] || 'application/octet-stream');res.end(data);
  });
 });
 let browser;
 try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await puppeteer.launch({executablePath:process.env.CHROME_BIN || '/usr/bin/google-chrome', headless:'new', args:['--no-sandbox', '--disable-dev-shm-usage']});
  const page = await browser.newPage();
  await page.setViewport({width:1024, height:768});
  await page.setRequestInterception(true);
  page.on('request', request => request.url().startsWith('http://127.0.0.1:') || request.url().startsWith('data:') ? request.continue() : request.abort());
  await page.goto('http://127.0.0.1:' + server.address().port + '/bup.html');
  await page.waitForFunction(() => window.state && state.settings);
  const build = require('../../bts/bupws_v2').build_display_state_v2;
  const profiles = require('../../bts/displaysettings_defaults');
  for (const style of ['tournamentcourt', 'teamcourt', '2court']) {
   const config = {...profiles.build_default_display_setting({key:'test'}), displaymode_style:style, negative_timers:true, court_id:'court-1', displaymode_court_id:'court-1'};
   const dto = build({}, {tournament:{key:'test'}, court:{_id:'court-1',num:1}, display:{court_id:'court-1'}, display_settings:config,
    match:{_id:'game-1', network_score:[[0,0]], setup:{match_id:'game-1',counting:'3x21',state:'called',teams:[{players:[{name:'Test A'}]},{players:[{name:'Test B'}]}]}}});
   dto.timers.active_timer = {start:Date.now(),duration:1000};
   const payload = style === '2court' ? {type:'display_multi_state',court_states:[dto],selected_court_id:'court-1',tournament:dto.tournament} : dto;
   const formats = await page.evaluate((config, payload) => {
    state.settings = Object.assign({}, state.settings, config, {devicemode:'display'});
    const now = Date.now, fixedStart = now();
    const court = payload.court_states ? payload.court_states[0] : payload;
    court.timers.active_timer = {start:fixedStart,duration:120000};
    try {
     return [65000,60000,59000,9000,1000,0,-1000].map(remaining => {
      Date.now = () => fixedStart + 120000 - remaining;
      displaymode.render_v2_display_state(state, payload);
      const layout = document.querySelector('.displaymode_layout');
      uiu.show(layout);
      return [...layout.querySelectorAll('*')].filter(node => !node.childElementCount)
       .map(node => node.textContent.trim());
     });
    } finally { Date.now = now; }
   }, config, payload);
   ['1:05','1:00','0:59','0:09','0:01','0:00','-0:01'].forEach((expected, index) =>
    assert(formats[index].includes(expected), style + ': expected timer ' + expected));
   console.log('PASS: '+style+' retains minutes and two-digit seconds below one minute and across zero');
   await page.evaluate((config, payload) => {
    state.settings = Object.assign({}, state.settings, config, {devicemode:'display'});
    window.__timerPayload=payload;window.__timerConfig=config;
    displaymode.render_v2_display_state(state, payload);
    uiu.show_qs('.displaymode_layout');
   }, config, payload);
   await page.waitForFunction(() => document.querySelector('.displaymode_layout').textContent.includes('-0:'), {timeout:5000});
   assert(await page.evaluate(() => {
    state.settings.negative_timers=false;displaymode.render_v2_display_state(state,__timerPayload);
    return !document.querySelector('.displaymode_layout').textContent.includes('-0:');
   }));
   assert(await page.evaluate(() => {
    state.settings.negative_timers=true;displaymode.render_v2_display_state(state,__timerPayload);
    return document.querySelector('.displaymode_layout').textContent.includes('-0:');
   }));
   console.log('PASS: '+style+' crosses zero and immediately applies both preference changes');
  }
 } finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
 }
})().catch(error => { console.error(error);process.exitCode = 1; });
