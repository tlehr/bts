'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const {spawn} = require('child_process');
const WebSocket = require('ws');
const assert = require('assert');
const root=path.resolve(__dirname,'../../..');
const previews = process.env.BTS_PREVIEWS_DIR
 ? path.resolve(process.env.BTS_PREVIEWS_DIR)
 : fs.mkdtempSync(path.join(os.tmpdir(), 'bts-browser-check-'));
process.env.BTS_PREVIEWS_DIR = previews;
console.log('Browser-Prüfergebnisse:', previews);
fs.mkdirSync(previews,{recursive:true});
if(process.env.BTS_LAYOUT_DIAGNOSTICS==='1')fs.rmSync(path.join(previews,'layout-failure.json'),{force:true});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=10000) { const start=Date.now(); do { const value=await fn();if(value)return value;await delay(60); }while(Date.now()-start<ms);throw new Error('Timed out'); }
class CDP {
 constructor(ws){this.ws=ws;this.id=0;this.pending=new Map();this.events=[];ws.on('message',raw=>{const m=JSON.parse(raw);if(m.id){const p=this.pending.get(m.id);this.pending.delete(m.id);m.error?p?.reject(new Error(m.error.message)):p?.resolve(m.result);}else this.events.push(m);});}
 call(method,params={}){return new Promise((resolve,reject)=>{const id=++this.id;this.pending.set(id,{resolve,reject});this.ws.send(JSON.stringify({id,method,params}));});}
 async evaluate(expression){const r=await this.call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
}
(async()=>{
 let server,chrome,ws,profile,c,advertisementDirectory,advertisementUploadApp,profiling=false;
 const report={checks:[]};
 try{
  if(process.argv.includes('--settings-advertisements-upload-only')||process.argv.includes('--settings-advertisements-library-only')||process.argv.some(arg=>['--accounting-only','--accounting-responsive-only','--accounting-expenses-only','--accounting-checkout-only'].includes(arg))) {
   advertisementDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'bts-advertisement-browser-'));
   advertisementUploadApp=require('express')();advertisementUploadApp.db=await require('../../../bts/database').init_test();
   await new Promise((resolve,reject)=>advertisementUploadApp.db.tournaments.insert({key:'preview'},error=>error?reject(error):resolve()));
   require('../../../bts/advertisement_assets').create({directory:advertisementDirectory}).register(advertisementUploadApp);
   require('../../../bts/accounting_deposits').register(advertisementUploadApp);
   require('../../../bts/accounting_cash').register(advertisementUploadApp);
   require('../../../bts/accounting_expenses').create({directory:path.join(advertisementDirectory,'receipts')}).register(advertisementUploadApp);
  }
  const statusBenchmark=process.argv.includes('--call-status-benchmark-only');
  const assetCache=!statusBenchmark&&process.env.BTS_STARTUP_VERSIONED!=='0'?require('../../../bts/admin_asset_cache')(root):null;
  const protocol = process.argv.includes('--https') ? 'https' : 'http';
  const origin = process.argv.some(flag => ['--certificate-designer-only', '--certificate-docx-only'].includes(flag))
   ? require('./test-origin')(protocol)
   : {url:'http://127.0.0.1', chromeArgs:[], server:http.createServer()};
  server=origin.server;
  server.on('request',(req,res)=>{
   if(assetCache&&req.url.includes('bts_asset=')){assetCache.serve(req,res,error=>{res.writeHead(error?500:404);res.end();});return;}

   const url=new URL(req.url,'http://localhost');
   if(process.argv.includes('--accounting-checkout-only')&&url.pathname==='/__checkout_test'&&req.method==='POST') {
    let body='';req.on('data',part=>{body+=part;});req.on('end',()=>{
     try {
      const message=JSON.parse(body),allowed=['registration_accounting_checkout_prepare','registration_accounting_checkout_preview','registration_accounting_checkout'];
      if(!allowed.includes(message.type)) throw new Error('Unsupported checkout test action');
      require('../../../bts/admin')['handle_'+message.type](advertisementUploadApp,{respond:(_message,error,response)=>{
       res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({error,response}));
      }},message);
     } catch(error) {res.writeHead(400);res.end(JSON.stringify({error:{message:error.message}}));}
    });return;
   }
   if(advertisementUploadApp&&(url.pathname.startsWith('/h/preview/accounting/expenses')||url.pathname.startsWith('/h/preview/accounting/deposits')||url.pathname.startsWith('/h/preview/accounting/cash'))) return advertisementUploadApp(req,res);
   if(advertisementUploadApp&&(/^\/h\/preview\/advertisements\/(upload|library(?:\/select)?)$/.test(url.pathname)||url.pathname.startsWith('/media/advertisements/'))) return advertisementUploadApp(req,res);
   let filename=path.resolve(root,'.'+decodeURIComponent(url.pathname));
   if(process.env.BTS_STARTUP_NETWORK==='1'&&url.pathname==='/__startup-snapshot.json') {res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});fs.createReadStream(process.env.BTS_STARTUP_SNAPSHOT).pipe(res);return;}
   if(process.env.BTS_STARTUP_NETWORK==='1'&&url.pathname==='/__startup-fixture.js') {
    const instrument=require('./startup-check').instrumentation;let fixture=fs.readFileSync(path.join(__dirname,'fixture.js'),'utf8');
    fixture=fixture.replace("setTimeout(()=>callback?.(null,{tournament:structuredClone(fixture)}),0)", "fetch('/__startup-snapshot.json',{cache:'no-store'}).then(response=>response.json()).then(data=>callback?.(null,{tournament:__startup.make(data)}))");
    res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'});res.end('('+instrument.toString()+')();'+fixture);return;
   }
   if(url.pathname==='/favicon.ico'){res.writeHead(204);res.end();return;}
   if(statusBenchmark&&process.env.BTS_CALL_STATUS_BASELINE==='1'&&url.pathname==='/static/js/ctournament.js') {
    res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});
    res.end(require('./call-status-benchmark').baselineSource(fs.readFileSync(path.join(root,'static/js/ctournament.js'),'utf8')));return;
   }
   // BTS generates these entry pages at runtime. Settings form tests do not
   // exercise the separate BUP application embedded in its preview frames.
   if(['/bup/','/bupdev/'].includes(url.pathname)) {
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end(['--settings-profile-previews-only','--devices-workspace-only'].some(flag=>process.argv.includes(flag)) ? fs.readFileSync(path.join(root,'static/bup/dev/bup.html'),'utf8') : '<!doctype html><html><body>Vorschau im isolierten Formulartest</body></html>');return;
   }
   if(process.argv.includes('--settings-profile-previews-only')&&/^\/h\/preview\/display\/(primary|live)\.json$/.test(url.pathname)) {
    res.writeHead(200,{'Content-Type':'application/json'});fs.createReadStream(path.join(root,'static/bup/dev/div/tdemo.json')).pipe(res);return;
   }
   if(url.pathname==='/h/preview/logo/fixture-court.svg'){res.writeHead(200,{'Content-Type':'image/svg+xml'});fs.createReadStream(path.join(root,'static/icons/court.svg')).pipe(res);return;}
   if(process.argv.includes('--settings-logo-library-only')&&/^\/h\/preview\/logo\/logo-(current|other|old|upload)\.svg$/.test(url.pathname)) {
    res.writeHead(200,{'Content-Type':'image/svg+xml'});fs.createReadStream(path.join(root,'static/icons/court.svg')).pipe(res);return;
   }
   if(url.pathname.startsWith('/bup/'))filename=path.join(root,'static/bup/dev',url.pathname.slice(5));
   if(url.pathname.startsWith('/bupdev/'))filename=path.join(root,'static/bup/dev',url.pathname.slice(8));
   if(url.pathname==='/admin/t/preview/speech-helpers/'){res.writeHead(302,{Location:'/admin/t/preview/edit/speech#speech-helpers'});res.end();return;}
   if(url.pathname==='/admin/t/preview/speech-planning/plan/') {
    let html=fs.readFileSync(path.join(root,'docs/sprachgenerierung-reihenfolge.html'),'utf8');
    html=html.replace('../static/css/speech_diagram.css', '/static/css/speech_diagram.css')
     .replace('</head>','<link rel="stylesheet" href="/static/css/speech_planning.css"><link rel="stylesheet" href="/static/css/speech_health.css"><link rel="stylesheet" href="/static/ui-library/ui-library.css"><script defer src="/static/ui-library/components/native.js"></script><script defer src="/static/ui-library/components/text.js"></script><script defer src="/static/ui-library/components/switch.js"></script><script defer src="/static/ui-library/components/icons.js"></script><script defer src="/static/ui-library/components/button.js"></script><script defer src="/static/ui-library/components/layout.js"></script><script defer src="/static/js/admin_ui.js"></script></head>')
     .replace('</html>','<script src="/static/js/speech_health.js"></script><script src="/static/js/speech_planning_games.js"></script><script defer src="/static/js/speech_planning.js"></script></html>');
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);return;
   }
   if(url.pathname.startsWith('/admin/t/preview')||(process.env.BTS_STARTUP_NETWORK==='1'&&url.pathname.startsWith('/admin/t/'))) {
    let html=fs.readFileSync(path.join(root,'static/cbts.html'),'utf8').replaceAll('{{static_path}}','/static/').replaceAll('{{root_path}}','/').replaceAll('{{app_root}}','/admin/').replaceAll('{{error_reporting}}','false').replace(/<script src="[^"]*cadmin.js"><\/script>/,'');

    if(process.env.BTS_STARTUP_NETWORK==='1')html=html.replace('</body>','<script src="/__startup-fixture.js"></script></body>');
    if(assetCache){assetCache.decorate(html).then(value=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(value);}).catch(error=>{res.writeHead(500);res.end(error.message);});return;}
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);return;
   }
   if(!filename.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
   try{if(fs.statSync(filename).isDirectory())filename=path.join(filename,'index.html');const ext=path.extname(filename);res.writeHead(200,{'Content-Type':({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.wasm':'application/wasm','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.gif':'image/gif','.xml':'application/xml'}[ext]||'application/octet-stream'),'Cache-Control':'no-store'});fs.createReadStream(filename).pipe(res);}
   catch(error){res.writeHead(404);res.end();}
  });
  const plannerSockets=new WebSocket.Server({noServer:true});
  let registrationTest;
  if (process.argv.includes('--registration-release-only')) registrationTest = await require('./registration-feed-check').fixture();
  server.on('upgrade',(req,socket,head)=>{
   const target=req.url==='/ws/admin' ? plannerSockets : req.url==='/ws/bup_v2' && registrationTest?.sockets;
   if (!target) return socket.destroy();
   target.handleUpgrade(req,socket,head,ws=>target.emit('connection',ws,req));
  });
  plannerSockets.on('connection',socket=>socket.on('message',raw=>{
   const message=JSON.parse(raw), response={rid:message.rid,type:message.type};
   if(message.type==='tournament_get')response.tournament={key:'preview'};
   if(message.type==='speech_planning')response.planning={state:'complete',phase:'competition',title:'Jugend-Rangliste 2026',voice:'hallensprecherin',games:{planned:12,preparation:2,oncourt:13},stages:[],current:null,total:{ready:0,queued:0,total:0,failed:0}};
   if(message.type==='speech_queue')response.queue={items:[]};
   if(message.type==='speech_games')response.games={items:[],now_ts:Date.now()};
   socket.send(JSON.stringify(response));
  }));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base=origin.url+':'+server.address().port+'/admin/t/preview/';
  profile=fs.mkdtempSync(path.join(os.tmpdir(),'bts-ui-preview-'));
  chrome=spawn(process.env.CHROME_BIN||'/usr/bin/google-chrome',[...origin.chromeArgs,...(process.env.BTS_NATIVE_PRINT_CHECK==='1'?['--window-position=-10000,0']:['--headless']),'--no-first-run','--no-default-browser-check','--no-sandbox','--disable-dev-shm-usage','--mute-audio','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
  let stderr='';chrome.stderr.on('data',s=>stderr+=s);
  const endpoint=await until(()=>/DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr)?.[1]);
  if(process.env.BTS_NATIVE_PRINT_CHECK==='1') await fetch('http://'+new URL(endpoint).host+'/json/new?about:blank',{method:'PUT'});
  const pageTarget=await until(async()=>{
   const list=await(await fetch('http://'+new URL(endpoint).host+'/json/list')).json();
   return list.find(p=>p.type==='page');
  });
  ws=new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.once('open',r);ws.once('error',j);});
  c=new CDP(ws);
  c.browserEndpoint=endpoint;
  await c.call('Runtime.enable');await c.call('Page.enable');await c.call('Network.enable');
  if(process.env.BTS_UI_PROFILE_FILE) {
   await c.call('Profiler.enable');await c.call('Profiler.setSamplingInterval',{interval:1000});await c.call('Profiler.start');profiling=true;
  }
  const metrics=async(width,height=1050)=>c.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  async function open(width=1920,height=940,options={}){
   await metrics(width,height);const pageMarker=String(Date.now())+Math.random();await c.evaluate('window.__harnessPageMarker='+JSON.stringify(pageMarker));
   if(options.reload)await c.call('Page.reload',{ignoreCache:false});else await c.call('Page.navigate',{url:base});
   try{await until(()=>c.evaluate(`window.__harnessPageMarker!==${JSON.stringify(pageMarker)}&&document.readyState==='complete'&&typeof ctournament!=='undefined'`));}catch(error){console.log(JSON.stringify(c.events.filter(event=>event.method==='Runtime.exceptionThrown'),null,2));throw error;}await delay(options.startup?0:100);
   if(process.env.BTS_STARTUP_NETWORK==='1'){await until(()=>c.evaluate('!!window.__startup?.ready'));await c.evaluate('__startup.ready');return;}
   if(options.beforeFixture)await options.beforeFixture();
   let fixture=fs.readFileSync(path.join(__dirname,'fixture.js'),'utf8');if(options.transformFixture)fixture=options.transformFixture(fixture);
   await c.evaluate(fixture);
   await until(()=>c.evaluate(options.ready || `!!document.querySelector('.leitstand .ls-match')`));await c.evaluate('document.fonts.ready');await delay(options.startup?0:150);
  }
  async function snap(name,full=false,{preserveScroll=false}={}){
   await c.evaluate((preserveScroll ? '' : 'window.scrollTo(0,0);') + "document.querySelectorAll('.board-toast').forEach(node=>node.hidden=true);");
   const params={format:'png',captureBeyondViewport:full};
   if(full){const m=await c.call('Page.getLayoutMetrics');params.clip={x:0,y:0,width:Math.max(m.cssContentSize.width,await c.evaluate('innerWidth')),height:Math.min(m.cssContentSize.height,2400),scale:1};}
   const shot=await c.call('Page.captureScreenshot',params);
   fs.writeFileSync(path.join(previews,name+'.png'),Buffer.from(shot.data,'base64'));
  }



  report.checks=[];
  if(process.argv.includes('--ui-inventory-only')) {
   await open();
   const routes = {
    '':'.page-leitstand', 't/':'.main a[href$="/preview/"]', edit:'.page-settings', devices:'.page-devices',
    registration_check:'.registration_check_container', registration_control:'.registration_control_container', accounting:'.page-accounting',
    certificates:'.page-certificates', nationstats:'.nationstats_table', to_stats:'.official-statistics', 'speech-planning/':'.page-speech',
    'speech-planning/plan/':'.games-table', '/static/diagnostics.html':'#tab-logs[data-bts-ui]'
   };
   for(const [area,marker] of Object.entries(routes)) {
    if(area.startsWith('/')) {
     await c.call('Page.navigate',{url:new URL(area,base).href});
    } else if(area==='speech-planning/plan/') {
     await c.call('Page.navigate',{url:new URL('/admin/t/preview/'+area,base).href});
    } else if(area) {
     await c.evaluate('crouting.navigate_to('+JSON.stringify(area==='t/' ? area : 't/preview/'+area)+')');
    }
    await until(()=>c.evaluate('!!document.querySelector('+JSON.stringify(marker)+')'));
    const inventory=await c.evaluate(`(()=>{
     const result=new Map();
     for(const node of document.querySelectorAll('button,a[href],input,select,textarea,[role=button],details,fieldset,table,[role=tablist]')) {
      if(node.matches('[type=hidden],[data-bts-ui]') || node.closest('[data-bts-ui=dropdown],[data-bts-ui=dropdown-list],[data-bts-ui=menu],[data-bts-ui=tabs],[data-bts-ui=navigation],[data-bts-ui=media-choice]'))continue;
      const key=[node.localName,node.getAttribute('type') || '',node.className,node.name || node.textContent.trim().slice(0,40)].join(' ');
      if(!result.has(key))result.set(key,node.textContent.trim().slice(0,40)||node.name||node.title||node.href||'');
     }
     return Object.fromEntries(result);
    })()`);
    if(Object.keys(inventory).length) throw new Error('Controls outside the library in '+area+': '+JSON.stringify(inventory));
    console.log('OK Library controls in '+(area || 'tournament board'));
   }
   return;
  }
  if(process.argv.includes('--style-invalidation-only')) {await require('./style-invalidation-check')({c,open,previews});return;}
  if(process.argv.includes('--visible-timers-only')) {await require('./visible-timers-check')({c,open});return;}
  if(process.argv.includes('--timer-reload-only')) {await require('./timer-reload-check')({c,open});return;}
  // Geometry assertions must follow deferred layout/ResizeObserver work. Faster
  // cache hits must not make a check race the frame that updates column widths.
  const check=async(name,expression)=>{const value=await c.evaluate(`(async()=>{await new Promise((resolve,reject)=>{let stable=0,done=false;const timeout=setTimeout(()=>{done=true;reject(new Error('UI layout did not settle'));},4000);const frame=()=>{if(done)return;stable=window.cleitstand?.isUpdating()||window.ctournament?.isUpdating()?0:stable+1;if(stable===3){done=true;clearTimeout(timeout);resolve();}else requestAnimationFrame(frame);};requestAnimationFrame(frame);});return (${expression});})()`);if(!value&&process.env.BTS_LAYOUT_DIAGNOSTICS==='1') {
    const details=await c.evaluate(`(()=>{
      const box=node=>node?.getBoundingClientRect().toJSON(),style=node=>node?Object.fromEntries(['fontSize','lineHeight','width','maxWidth','paddingLeft','paddingRight','overflow','zoom'].map(key=>[key,getComputedStyle(node)[key]])):null;
      const row=document.querySelector('.unassigned_container tr[data-match_id="match-49"]'),cell=row?.querySelector('.court_number'),badge=cell?.querySelector('.preparation_call_deferred_badge'),range=document.createRange();if(badge)range.selectNodeContents(badge);
      return{compact:window.__compactQA?.geometry(),viewport:[innerWidth,innerHeight],density:document.querySelector('.leitstand')?.dataset.density,names:window.__officialNamesQA?.geometry(),before:window.__officialsBefore,column:box(document.querySelector('.ls-officials-column')),plannedColumns:[...document.querySelectorAll('.ls-planned-table col')].map(node=>({class:node.className,inline:node.style.cssText,box:box(node),style:style(node)})),deferred:{row:box(row),cell:box(cell),badge:box(badge),text:badge?range.getBoundingClientRect().toJSON():null,cellStyle:style(cell),badgeStyle:style(badge)}};
    })()`);
    fs.writeFileSync(path.join(previews,'layout-failure.json'),JSON.stringify({name,details},null,2)+'\n');console.log(JSON.stringify({name,diagnostics:path.join(previews,'layout-failure.json')}));
   }assert(value,name);report.checks.push(name);console.log('OK '+name);};
  const timerFits=`node=>{if(!node)return false;const range=document.createRange();return [...node.querySelector('.timer-value').children].every(part=>{if(!part.textContent)return true;range.selectNodeContents(part);const glyphs=range.getBoundingClientRect(),slot=part.getBoundingClientRect();return glyphs.left>=slot.left-.25&&glyphs.right<=slot.right+.25})}`;
  const timerInkGap=`node=>{const context=document.createElement('canvas').getContext('2d'),range=document.createRange();const ink=part=>{const style=getComputedStyle(part);context.font=[style.fontStyle,style.fontWeight,style.fontSize,style.fontFamily].join(' ');const text=context.measureText(part.textContent);range.selectNodeContents(part);const left=range.getBoundingClientRect().left;return{left:left-text.actualBoundingBoxLeft,right:left+text.actualBoundingBoxRight}};return ink(node.querySelector('.timer-digits')).left-ink(node.querySelector('.timer-sign')).right}`;
  const click=async(selector)=>c.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const arrangement=()=>c.evaluate(`Object.fromEntries(['top','sidebar'].map(zone=>[zone,[...document.querySelector('[data-card-zone="'+zone+'"]').querySelectorAll('[data-board-card]')].map(card=>card.dataset.boardCard)]))`);
  const rotationColumnsFit=`(()=>{const columns=[...document.querySelectorAll('[data-rotation-section="waiting"] .official_queue_column')];if(columns.length!==2)return false;const [left,right]=columns.map(node=>node.getBoundingClientRect());return Math.abs(left.top-right.top)<1&&left.right<=right.left&&columns[0].dataset.nextRole==='umpire'&&columns[1].dataset.nextRole==='service_judge'&&columns[0].querySelector('h4').textContent==='Schiedsrichter'&&columns[1].querySelector('h4').textContent==='Aufschlagrichter'})()`;
  const key=async(value,code,numeric,text)=>{for(const type of ['keyDown','keyUp'])await c.call('Input.dispatchKeyEvent',{type,key:value,code,windowsVirtualKeyCode:numeric,...(type==='keyDown'&&text?{text,unmodifiedText:text}:{})});};
  async function nativeDrag(sourceSelector,targetSelector,{side='center',cancel=false,verify,beforeHover,settle=0,scrollSource=true}={}) {
   await c.evaluate(`document.activeElement?.blur();${scrollSource?`document.querySelector(${JSON.stringify(sourceSelector)}).scrollIntoView({block:'center'});`:''}`);await delay(60);
   const source=await c.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(sourceSelector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`),start=c.events.length;
   await c.call('Input.setInterceptDrags',{enabled:true});
   await c.call('Input.dispatchMouseEvent',{type:'mouseMoved',...source});
   await c.call('Input.dispatchMouseEvent',{type:'mousePressed',...source,button:'left',buttons:1,clickCount:1});
   await c.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:source.x+10,y:source.y+4,button:'left',buttons:1});
   await c.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:source.x+22,y:source.y+8,button:'left',buttons:1});
   const drag=await until(()=>c.events.slice(start).find(event=>event.method==='Input.dragIntercepted'));
   if(settle)await delay(settle);
   if(beforeHover)await beforeHover();
   const targetPoint=()=>c.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(targetSelector)}).getBoundingClientRect();return{x:r.x+r.width*${side==='left'?.15:side==='right'?.85:.5},y:r.y+r.height*${side==='top'?.15:side==='bottom'?.85:.5}}})()`);
   let target=await targetPoint();
   await c.call('Input.dispatchDragEvent',{type:'dragEnter',...target,data:drag.params.data});
   await c.call('Input.dispatchDragEvent',{type:'dragOver',...target,data:drag.params.data});
   if(settle)await delay(settle);
   if(verify)await verify(target);
   if(settle){target=await targetPoint();await c.call('Input.dispatchDragEvent',{type:'dragOver',...target,data:drag.params.data});}
   if(cancel) {
    await key('Escape','Escape',27);
    await c.call('Input.dispatchDragEvent',{type:'dragCancel',...target,data:drag.params.data});
   }else await c.call('Input.dispatchDragEvent',{type:'drop',...target,data:drag.params.data});
   await c.call('Input.dispatchMouseEvent',{type:'mouseReleased',...target,button:'left',buttons:0,clickCount:1});
   await c.call('Input.setInterceptDrags',{enabled:false});
  }

  if(process.argv.includes('--ui-blocking-diagnostics-only')) {await require('./blocking-diagnostics-check')({c,open,previews});return;}
  if(process.argv.includes('--name-metrics-cache-only')) {await require('./name-metrics-cache-check')({c,open,metrics,previews});return;}
  if(process.argv.includes('--list-visibility-only')) {await require('./list-visibility-check')({c,open,metrics,previews});return;}
  if(process.argv.includes('--libraries-only')) {await require('./libraries-check')({c,open,previews});return;}
  if(process.argv.includes('--initial-layout-only')) {await require('./initial-layout-check')({c,open,metrics,previews});return;}
  if(process.argv.includes('--date-refresh-scope-only')) {await require('./date-refresh-scope-check')({c,open});return;}
  if(process.argv.includes('--shared-ui-yield-only')) {await require('./shared-ui-yield-check')({c,open,previews});return;}
  if(process.argv.includes('--timer-jobs-only')) {await require('./timer-jobs-check')({c,open,previews});return;}
  if(process.argv.includes('--speech-readiness-visibility-only')) {await require('./speech-readiness-visibility-check')({c,open,previews});return;}
  if(process.argv.includes('--event-updates-only')) {await require('./event-updates-check')({c,open,metrics,previews});return;}
  if(process.argv.includes('--boundary-layout-cache-only')) {await require('./boundary-layout-cache-check')({c,open,metrics,previews});return;}
  if(process.argv.includes('--preparation-refresh-only')) {await require('./preparation-refresh-check')({c,open,previews});return;}
  if(process.argv.includes('--shared-call-status-only')) {await require('./shared-call-status-check')({c,open});return;}
  if(process.argv.includes('--call-status-content-only')) {await require('./call-status-content-check')({c,open});return;}
  if(process.argv.includes('--call-status-benchmark-only')) {await require('./call-status-benchmark')({c,open});return;}
  if(process.argv.includes('--dom-game-scope-only')) {await require('./dom-game-scope-check')({c,open});return;}
  if(process.argv.includes('--player-index-only')) {await require('./player-index-check')({c,open,previews});return;}
  if(process.argv.includes('--planned-sort-only')) {await require('./planned-sort-check')({c,open,previews});return;}
  if(process.argv.includes('--preparation-parts-only')) {await require('./preparation-parts-check')({c,open,previews});return;}
  if(process.argv.includes('--tablet-update-scope-only')) {await require('./tablet-update-scope-check')({c,open,previews});return;}
  if(process.argv.includes('--name-visibility-only')) {await require('./name-visibility-check')({c,open,previews});return;}
  if(process.argv.includes('--name-cache-retention-only')) {await require('./name-cache-retention-check')({c,open,previews});return;}
  if(process.argv.includes('--planned-layout-only')) {await require('./planned-layout-check')({c,open,previews});return;}
  if(process.argv.includes('--dom-updates-only')) {await require('./dom-updates-check')({c,open});return;}
  if(process.argv.includes('--dom-retention-only')) {await require('./dom-retention-check')({c,open,metrics});return;}
  if(process.argv.includes('--finished-resource-status-only')) {await require('./finished-resource-status-check')({c,open,previews});return;}
  if(process.argv.includes('--rotation-interactions-only')) {await require('./rotation-interactions-check')({c,open,check,nativeDrag,delay,arrangement,rotationColumnsFit});return;}
  if(process.argv.includes('--rotation-dom-scope-only')) {await require('./rotation-dom-scope-check')({c,open});return;}
  if(process.argv.includes('--tablet-queue-live-only')) {await require('./tablet-queue-live-check')({c,open,metrics,previews});return;}
  if(process.argv.includes('--point-updates-only')) {await require('./point-updates-check')({c,open,previews});return;}
  if(process.argv.includes('--resize-observer-only')) {await require('./resize-observer-check')({c,open,metrics,previews});return;}
  if(process.argv.includes('--startup-only')) {await require('./startup-check')({c,open,previews});return;}
  if(process.argv.includes('--history-pages-only')) {await require('./history-pages-check')({c,open,previews});return;}
  if(process.argv.includes('--date-header-retention-only')) {await require('./date-header-retention-check')({c,open,previews});return;}
  if(process.argv.includes('--announcement-scroll-only')) {await require('./announcement-scroll-check')({c,open,previews});return;}
  if(process.argv.includes('--fixed-columns-only')) {await require('./fixed-columns-check')({c,open,previews});return;}
  if(process.argv.includes('--name-measurement-batch-only')) {await require('./name-measurement-batch-check')({c,open,metrics,previews});return;}
  if(process.argv.includes('--compact-finish-only')) {await require('./compact-finish-check')({c,open,previews});return;}
  if(process.argv.includes('--finished-pair-size-only')) {await require('./finished-pair-size-check')({c,open,metrics,previews});return;}
  if(process.argv.includes('--historical-court-queue-only')) {await require('./historical-court-queue-check')({c,open,previews});return;}
  if(process.argv.includes('--finished-metadata-cache-only')) {await require('./finished-metadata-cache-check')({c,open,previews});return;}
  if(process.argv.includes('--completion-only')) {await require('./completion-check')({c,open,previews});return;}
  if(process.argv.includes('--officials-invalidation-only')) {
   await require('./officials-invalidation-check')({c,open,previews});return;
  }
  if(process.argv.includes('--mixed-updates-only')) {
   await require('./mixed-updates-check')({c,open,previews});return;
  }
  if(process.argv.includes('--planned-burst-only')) {
   await require('./planned-burst-check')({c,open,previews});return;
  }
  if(process.argv.includes('--sync-burst-only')) {
   await require('./sync-burst-check')({c,open,previews});return;
  }
  if(process.argv.includes('--header-status-layout-only')) {await open(1920,940);await require('./header-status-layout-check')({c,check,click,delay,previews});return;}
  if(process.argv.includes('--layout-hidden-only')) {await open(1920,940);await require('./layout-hidden-check')({c,check,click,open,metrics,key,nativeDrag,delay,previews});return;}
  if(process.argv.includes('--service-status-only')) {
   await require('./service-status-check')({c,open,check});return;
  }
  if(process.argv.includes('--tablets-only')) {
   await open(1920,940);
   await require('./tablets-check')({c,check,click,open,metrics,key,nativeDrag,delay,previews});
   const exceptions=c.events.filter(event=>event.method==='Runtime.exceptionThrown').map(event=>event.params.exceptionDetails.exception?.description||event.params.exceptionDetails.text);
   const failedAssets=c.events.filter(event=>event.method==='Network.responseReceived'&&event.params.response.status>=400).map(event=>event.params.response.url);
   const consoleErrors=c.events.filter(event=>event.method==='Runtime.consoleAPICalled'&&event.params.type==='error').map(event=>event.params.args.map(arg=>arg.value||arg.description).join(' '));
   assert.equal(exceptions.length,0,JSON.stringify(exceptions));assert.equal(failedAssets.length,0,JSON.stringify(failedAssets));assert.equal(consoleErrors.length,0,JSON.stringify(consoleErrors));
   fs.writeFileSync(path.join(previews,'tablets-verification.json'),JSON.stringify({date:'2026-11-05',scope:'Tabletkachel mit echten Frontendmodulen und isolierten Beispieldaten; keine Verbindung zum laufenden BTS.',checks:report.checks,exceptions,consoleErrors,failedAssets},null,2)+'\n');
   console.log(JSON.stringify({checks:report.checks.length,exceptions:exceptions.length,failedAssets:failedAssets.length}));return;
  }
  if(process.argv.includes('--large-list-updates-only')) {
   await require('./mixed-updates-check')({c,open,previews,matchCount:373,finishedCount:85,clockLimit:600,reportFile:'large-list-update-verification.json'});return;
  }
  if(process.argv.includes('--structural-load-only')) {
   await require('./mixed-updates-check')({c,open,previews,matchCount:373,finishedCount:85,clockLimit:600,structuralChanges:true,reportFile:'structural-load-verification.json'});return;
  }
  if(process.argv.includes('--timer-containment-only')) {
   await require('./mixed-updates-check')({c,open,previews,matchCount:373,finishedCount:85,clockLimit:600,containmentOnly:true});return;
  }
  if(process.argv.includes('--paint-scope-only')) {
   await require('./mixed-updates-check')({c,open,previews,matchCount:373,finishedCount:85,clockLimit:600,paintScopeOnly:true});return;
  }
  if(process.argv.includes('--layout-cache-only')) {
   await require('./layout-cache-check')({c,open,metrics,previews});return;
  }
  if(process.argv.includes('--device-table-cache-only')) {
   await require('./device-table-cache-check')({c,open,check});return;
  }
  if(process.argv.includes('--player-activity-only')) {
   await require('./player-activity-check')({c,open,check,metrics,previews});return;
  }
  if(process.argv.includes('--umpire-tablet-release-only')) {
   await require('./umpire-tablet-release-check')({c,open,check});return;
  }
  if(process.argv.includes('--row-retention-only')) {
   await require('./row-retention-check')({c,open,previews});return;
  }
  if(process.argv.includes('--persistent-rows-only')) {
   await require('./persistent-row-check')({c,check,open,previews});return;
  }
  if(process.argv.includes('--registration-release-only')) {
   await open();
   await c.evaluate("crouting.navigate_to('t/preview/registration_control')");
   await until(()=>c.evaluate("!!document.querySelector('.registration_control_container')"));
   await check('Registration renders the shared main navigation with its own active page and title',String.raw`
    document.querySelectorAll('.toprow [data-bts-ui=navigation]').length===1&&
    document.querySelector('.leitstand-nav [aria-current=page]').textContent==='Anmeldung'&&
    document.querySelector('.board-page-title').textContent==='BTS – Anmeldung'`);
   await c.evaluate(String.raw`(()=>{
    const events={events:[{id:'release',name:'Einzel U17',is_drawn:false,stages:[{stage_type:1,entries:[{stage_entry_id:1,team:{players:[{btp_id:1,name:'Testspieler',club:'Nord',state:'Bremen'},{btp_id:2,name:'Testpartner',club:'Süd'}]}}]}]}]};
    events.events[0].stages[0].entries.push({stage_entry_id:2,team:{players:[{btp_id:3,name:'Weitere Meldung'}]}});
    curt.registration_player_comments={'1:1':{check_to_control:{comment:'Kommentar für den ersten Spieler mit einem langen zusammenhängenden Wort: Mannschaftszugehörigkeit',read:false}}};
    window.registrationFixture=events;
    curt.registration_open_events={};
    crouting.on_change({ctype:'update_btp_events',tournament_key:'preview',val:{events}});
    window.releaseSwitch=()=>document.querySelector('[aria-label="Meldung freigeben – Einzel U17"]');
   })()`);
   await check('Closed registration uses a visibly labelled library switch',String.raw`!releaseSwitch().checked&&releaseSwitch().dataset.btsUi==='switch'&&releaseSwitch().labels[0].textContent==='Meldung freigeben'`);
   await c.evaluate('releaseSwitch().labels[0].click()');
   await check('Activating the label releases the discipline',String.raw`releaseSwitch().checked&&!!releaseSwitch().closest('.registration_event_group_opened')&&__writes.filter(message=>message.type==='registration_open_event').at(-1)?.is_open===true`);
   await c.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Meldung abschließen').click()");
   await check('Closing registration explains the bulk status change before writing', "document.querySelector('dialog:modal .bts-confirm-content')?.textContent.includes('Einzel U17')");
   await key('Escape','Escape',27);
   await check('Cancelling the bulk change leaves registration open', "releaseSwitch().checked && !document.querySelector('dialog:modal')");
   await c.evaluate("document.querySelector('[data-registration-import=upload]').click()");
   await check('BTP import opens a modal with a labelled file field and waits for a file',String.raw`
    (()=>{const dialog=document.querySelector('dialog:modal');return dialog.querySelector('input[type=file]').labels.length&&dialog.querySelector('footer button').disabled;})()`);
   for (const width of [1440,390]) {
    await metrics(width,900);
    await check('BTP export instructions and file field fit on separate full-width rows at '+width,String.raw`
     (() => {
      const dialog=document.querySelector('dialog:modal');
      const note=dialog.querySelector('[role=note]'),file=dialog.querySelector('input[type=file]');
      const box=file.getBoundingClientRect(),hint=note.getBoundingClientRect();
      return note.textContent.includes('Bericht → Meldungen')&&hint.height>0&&hint.bottom<=box.top&&
       Math.abs(box.width-hint.width)<2&&box.width>dialog.clientWidth*.8&&dialog.scrollWidth<=dialog.clientWidth;
     })()`);
    await snap('btp-import-'+width);
   }
   await metrics(1440,900);
   await key('Escape','Escape',27);
   await c.evaluate("document.querySelector('[data-registration-import=sheet]').click()");
   await check('Ranking import opens a separate modal with its scope above the primary action',String.raw`
    (()=>{const dialog=document.querySelector('dialog:modal');return dialog.querySelectorAll('select').length===2&&dialog.querySelector('fieldset input[type=checkbox]')&&dialog.querySelector('footer button').textContent==='Punkte übernehmen';})()`);
   await c.evaluate("Array.from(document.querySelectorAll('dialog:modal button')).find(b=>b.textContent==='Keine').click()");
   await check('Empty ranking selection disables import without closing the dialog',"document.querySelector('dialog:modal footer button').disabled");
   await snap('dbv-rangliste');
   await key('Escape','Escape',27);
   await check('Discipline lists, imports and sorting use shared controls',String.raw`
    document.querySelector('.registration_event_group_opened').dataset.btsUi==='card'&&
    document.querySelector('[data-registration-import=upload]').dataset.btsUi==='button'&&
    document.querySelector('.registration_control_sort_button').dataset.variant==='sort'`);
   await check('Headers and player cells align consistently for text, codes and numeric values',String.raw`
    (() => {
     const table=document.querySelector('.registration_control_table');
     return [['club','start'],['gender','center'],['seed','center'],['nr','center']].every(([key,align])=>
      ['th','td'].every(tag=>getComputedStyle(table.querySelector(tag+'.registration_control_col_'+key)).textAlign===align))&&
      getComputedStyle(table.querySelector('.registration_control_call_club').nextElementSibling).textAlign==='start';
    })()`);
   await check('Partners share one entry and each occupies one row with their club and status',String.raw`
    (() => {
     const group=document.querySelector('.registration_control_call_pair').closest('tbody');
     return group.dataset.tone==='warning'&&[...group.querySelectorAll('td')].every(cell=>getComputedStyle(cell).backgroundColor==='rgb(243, 228, 189)')&&
      group.rows.length===2&&group.rows[0].cells[0].rowSpan===2&&
      [...group.rows].every((row,i)=>row.querySelector('.registration_control_call_club').nextElementSibling.textContent===['Nord','Süd'][i]&&group.querySelectorAll('.registration_control_call_player')[i].getAttribute('aria-description')==='Status unbekannt'&&group.querySelectorAll('[role=combobox][data-tone]')[i].dataset.tone==='warning');
    })()`);
   await check('Pair announcement precedes the two player names and each call uses the library speaker',String.raw`
    (() => {
     const pair=document.querySelector('.registration_control_call_pair');
     const players=[...pair.closest('tbody').querySelectorAll('.registration_control_call_player')];
     const box=pair.getBoundingClientRect(),first=players[0].getBoundingClientRect(),last=players[1].getBoundingClientRect();
     return players.every(player=>player.closest('td')===pair.closest('td'))&&pair.closest('td').rowSpan===2&&
      box.right<=first.left&&Math.abs(box.top-first.top)<1&&Math.abs(box.bottom-last.bottom)<1&&last.top>first.bottom&&
      pair.getAttribute('aria-label').includes('Testspieler und Testpartner')&&
      [pair,...players].every(button=>button.firstElementChild.querySelector('svg'))&&
      players.every(button=>!button.textContent&&button.nextElementSibling.matches('[data-bts-ui=dropdown]')&&button.getAttribute('aria-label')==='Aufrufen: '+button.nextElementSibling.querySelector('[role=combobox]').textContent);
    })()`);
   for (const [kind,label] of [['club','Nord'],['state','Bremen']]) {
    const selector='.registration_control_call_'+kind;
    await check('Separate speaker button for '+label,String.raw`
     (() => {
      const button=document.querySelector('${selector}');
      const player=document.querySelector('.registration_control_call_player');
      return button.classList.contains('bts-ui-icon-button')&&button.dataset.variant===player.dataset.variant&&
       button.textContent===''&&button.nextElementSibling.textContent==='${label}'&&
       button.getBoundingClientRect().height===player.getBoundingClientRect().height;
     })()`);
    await c.evaluate("document.querySelector('"+selector+"').click()");
    await check('Announcement dialog for '+label,"document.querySelector('.registration_call_dialog').textContent.includes('"+label+"')");
    await c.evaluate("document.querySelector('.registration_call_dialog_cancel').click()");
   }
   await check('A player comment wraps below its own name and the other partner has no empty comment box',String.raw`
    (() => {
     const group=document.querySelector('.registration_control_call_pair').closest('tbody');
     const [first,second]=group.querySelectorAll('.registration_control_table_comment_line');
     const name=first.parentElement.querySelector('[role=combobox]').getBoundingClientRect();
     const note=first.querySelector('.bts-ui-comment-text');
     return !first.hidden&&second.hidden&&note.textContent.includes('Mannschaftszugehörigkeit')&&
      first.getBoundingClientRect().top>=name.bottom&&first.scrollWidth<=first.clientWidth+1&&
      !group.closest('table').querySelector('.registration_control_col_comment');
    })()`);
   await c.evaluate(String.raw`(()=>{
    for(const [id,text] of [['1','Erste Antwort'],['2','Zweite Antwort']]) {
     crouting.on_change({ctype:'registration_player_comment',tournament_key:'preview',val:{key:'1:1',direction:'control_to_check',slot:'control_to_check:'+id,comment:{comment:text,updated_at:'2026-12-08T10:00:0'+id+'Z'}}});
    }
   })()`);
   await check('Each player message has a separate row labelled with its author, including consecutive replies',String.raw`
    (() => {
     const notes=[...document.querySelector('.registration_control_table_comment_line').querySelectorAll('[data-bts-ui=comment]')];
     return notes.map(note=>note.querySelector('.bts-ui-comment-label').textContent).join('|')==='Anmeldung|Turnierleitung|Turnierleitung'&&
      notes[1].textContent.includes('Erste Antwort')&&notes[2].textContent.includes('Zweite Antwort')&&
      notes[1].getBoundingClientRect().bottom<notes[2].getBoundingClientRect().top;
    })()`);
   await c.evaluate("crouting.on_change({ctype:'registration_player_comment_read',tournament_key:'preview',val:{key:'1:1',direction:'control_to_check',slot:'control_to_check:1'}})");
   await check('Only the acknowledged outgoing message shows a read receipt and both headers sit close to their text',String.raw`
    (() => {
     const [,first,second]=document.querySelector('.registration_control_table_comment_line').querySelectorAll('[data-bts-ui=comment]');
     return first.querySelector('.bts-ui-comment-receipt[role=img][aria-label=Gelesen] [data-icon=check]') &&
      !second.querySelector('[data-icon=check]') && first.querySelector('.bts-ui-comment-receipt').textContent==='' &&
      second.querySelector('.bts-ui-comment-receipt').textContent==='Ungelesen' &&
      [first,second].every(note=>!note.querySelector('button') &&
       note.querySelector('.bts-ui-comment-text').getBoundingClientRect().top -
       note.querySelector('.bts-ui-comment-header').getBoundingClientRect().bottom <= 3);
    })()`);
   await check('Discipline comments preserve older messages, consecutive replies and individual read receipts',String.raw`
    (() => {
     const id=document.querySelector('.registration_stage_comment_input').id;
     const key=id.slice('registration-stage-comment-'.length);
     const messages=[
      ['check_to_control','Frühere Nachricht'],['control_to_check:1','Erste Antwort'],['control_to_check:2','Zweite Antwort']
     ];
     for(const [index,[slot,text]] of messages.entries()) {
      crouting.on_change({ctype:'registration_stage_comment',tournament_key:'preview',val:{key,direction:slot.split(':')[0],slot,
       comment:{comment:text,updated_at:'2026-12-08T10:00:0'+index+'Z'}}});
     }
     crouting.on_change({ctype:'registration_stage_comment_read',tournament_key:'preview',val:{key,direction:'control_to_check',slot:'control_to_check:1'}});
     const input=document.getElementById(id);
     const notes=[...input.closest('.registration_stage_comment').querySelectorAll('[data-bts-ui=comment]')].slice(-3);
     return input.value==='' && notes.length===3 && notes.every((note,index)=>
      note.querySelector('.bts-ui-comment-text').textContent===messages[index][1] &&
      !!note.querySelector('[data-icon=check]')===(index===1) &&
      !!note.querySelector('.registration_comment_read_button')===(index===0));
    })()`);
   await c.evaluate("document.querySelector('.registration_control_table_comment_line').scrollIntoView({block:'center'})");
   await snap('spielerkommentar',false,{preserveScroll:true});
   await check('Each comment button sits immediately right of its player dropdown',String.raw`
    [...document.querySelectorAll('.registration_control_table_comment_line')].every(comment=>{
     const edit=comment.previousElementSibling,field=edit.previousElementSibling.querySelector('[role=combobox]').getBoundingClientRect();
     const button=edit.getBoundingClientRect();
     return edit.matches('button')&&button.left>=field.right&&Math.abs(button.top-field.top)<1;
    })`);
   await c.evaluate("document.querySelectorAll('.registration_control_table_comment_line')[1].previousElementSibling.click()");
   await check('Second partner opens their own editor beneath the name',String.raw`
    !document.querySelectorAll('.registration_control_table_comment_line')[1].querySelector('.registration_comment_editor').hidden&&
    document.activeElement===document.querySelectorAll('.registration_control_table_comment_line')[1].querySelector('textarea')`);
   await c.evaluate("document.querySelectorAll('.registration_control_table_comment_line')[1].querySelector('.registration_comment_cancel').click()");
   await c.evaluate("document.querySelector('.registration_control_call_player').click()");
   await check('The individual announcement identifies just the selected player',String.raw`
    document.querySelector('.registration_call_dialog').textContent.includes('Testspieler')&&
    !document.querySelector('.registration_call_dialog').textContent.includes('Testpartner')`);
   await c.evaluate("document.querySelector('.registration_call_dialog_cancel').click()");
   await c.evaluate("document.querySelector('.registration_control_call_pair').click()");
   await check('Pair announcement identifies both partners in the dialog',String.raw`
    document.querySelector('.registration_call_dialog').textContent.includes('Testspieler und Testpartner')`);
   await c.evaluate("document.querySelector('.registration_call_dialog_cancel').click()");
   await c.evaluate(String.raw`document.querySelector('.registration_control_sort_button[data-sort-key=name]').click()`);
   await check('Sorting the name column updates the accessible direction',String.raw`
    document.querySelector('.registration_control_sort_button[data-sort-key=name]').closest('th').getAttribute('aria-sort')==='ascending'`);
   await metrics(390,844);
   await check('On mobile the discipline table scrolls within the page',String.raw`
    document.documentElement.scrollWidth<=innerWidth+1&&
    document.querySelector('.registration_control_table_wrap').scrollWidth>document.querySelector('.registration_control_table_wrap').clientWidth`);
   await c.evaluate('releaseSwitch().focus()');
   await key(' ','Space',32,' ');
   await check('Space closes the discipline using the same library switch on mobile',String.raw`!releaseSwitch().checked&&!!releaseSwitch().closest('.registration_event_group_closed')&&__writes.filter(message=>message.type==='registration_open_event').at(-1)?.is_open===false`);
   await c.evaluate(String.raw`document.querySelector('.leitstand-nav a[href$="/certificates"]').click()`);
   await until(()=>c.evaluate("!!document.querySelector('.page-certificates')"));
   await c.evaluate(String.raw`document.querySelector('.leitstand-nav a[href$="/registration_control"]').click()`);
   await check('Returning from certificates keeps the registration navigation mounted on mobile',String.raw`
    document.body.classList.contains('leitstand-view')&&document.querySelector('.leitstand-header [aria-current=page]').textContent==='Anmeldung'`);
   await c.evaluate("crouting.navigate_to('t/preview/registration_check')");
   await until(()=>c.evaluate("!!document.querySelector('.registration_check_container')"));
   await c.evaluate(String.raw`(()=>{
    curt.registration_open_events={release:true};
    crouting.on_change({ctype:'update_btp_events',tournament_key:'preview',val:{events:registrationFixture}});
    window.registrationSearch=document.querySelector('.registration_check_header input[type=search]');
   })()`);
   await metrics(768,1024);
   await check('Tablet check-in shows the original header, quick filters and icon-only attendance actions',String.raw`
    registrationSearch.getAttribute('aria-label')==='Spieler suchen'&&!!document.querySelector('.registration_check_title h1')&&
    !!document.querySelector('.registration_quick_filters .registration_filter_chip')&&
    !document.querySelector('.registration_status_present').textContent&&
    getComputedStyle(document.querySelector('.registration_status_present'),'::before').maskImage.includes('check_in.svg')&&
    getComputedStyle(document.querySelector('.registration_status_present')).backgroundColor==='rgb(111, 182, 129)'&&
    getComputedStyle(document.querySelector('.registration_status_absent')).backgroundColor==='rgb(217, 120, 114)'&&
    document.documentElement.scrollWidth<=innerWidth+1`);
   await snap('tablet-anmeldung');
   await registrationTest.verify(c,until);
   await c.evaluate("document.querySelector('.registration_status_present').click()");
   await check('Recording attendance updates the action and shared counter',String.raw`
    document.querySelector('.registration_status_present').getAttribute('aria-pressed')==='true'&&
    document.querySelector('.registration_summary').textContent.includes('1 / 3')`);
   await c.evaluate("document.querySelectorAll('.registration_status_absent')[1].click();document.querySelectorAll('.registration_status_present')[2].click()");
   await c.evaluate("registrationSearch.value='Keine Treffer';registrationSearch.dispatchEvent(new Event('input'))");
   await check('Search hides an empty discipline and reports the visible count',String.raw`
    document.querySelector('.registration_event').hidden&&document.querySelector('.registration_summary').textContent.includes('0 sichtbar')`);
   await metrics(1440,900);
   await c.evaluate("window.registrationStatuses=structuredClone(curt.registration_player_statuses);crouting.navigate_to('t/preview/registration_control')");
   await until(()=>c.evaluate("!!document.querySelector('.registration_control_container')"));
   await c.evaluate(String.raw`(()=>{
    registrationFixture.events[0].is_drawn=true;
    curt.registration_player_statuses=registrationStatuses;
    crouting.on_change({ctype:'update_btp_events',tournament_key:'preview',val:{events:registrationFixture}});
    const toggle=document.querySelector('.registration_drawn_panel .registration_drawn_event [aria-expanded]');
    if(toggle.getAttribute('aria-expanded')==='false') toggle.click();
   })()`);
   await check('Drawn doubles keep the two individual statuses in the read-only list',String.raw`
    (() => {
     const group=document.querySelector('.registration_drawn_panel .registration_control_call_pair').closest('tbody');
     const headers=group.closest('table').tHead.rows[0].cells;
     return ![...headers].some(header=>header.textContent.trim()==='Status')&&group.rows[0].cells.length===headers.length&&
      [...group.querySelectorAll('.registration_control_call_player')].every((button,i)=>button.getAttribute('aria-description')===['Angemeldet','Gestrichen'][i])&&
      !group.querySelector('.registration_control_table_comment_line');
    })()`);
   await check('Attendance colors distinguish player names while grouped cells retain column grid lines',String.raw`
    (() => {
     const group=document.querySelector('.registration_drawn_panel .registration_control_call_pair').closest('tbody');
     const [present,absent]=group.rows;
     const names=group.querySelector('.registration_control_col_name');
     const [first,second]=names.querySelectorAll('[role=combobox][data-tone]');
     const fill=cell=>getComputedStyle(cell).backgroundColor;
     return first.dataset.tone==='success'&&second.dataset.tone==='error'&&
      fill(first)!==fill(second)&&fill(names)===fill(absent.cells[0])&&fill(present.cells[0])===fill(names)&&
      [names,absent.cells[0],group.closest('table').tHead.rows[0].cells[1]].every(cell=>getComputedStyle(cell).borderInlineEndStyle==='solid');
    })()`);
   await check('A present single is green and one withdrawal colors the entire pair red without an internal rule',String.raw`
    (() => {
     const group=document.querySelector('.registration_drawn_panel .registration_control_call_pair').closest('tbody');
     const single=[...group.closest('table').tBodies].find(body=>body.querySelector('.registration_control_call_player')&&body.rows.length===1);
     return single.dataset.tone==='success'&&group.dataset.tone==='error'&&
      [...group.querySelectorAll('td')].every(cell=>getComputedStyle(cell).backgroundColor==='rgb(246, 221, 218)')&&
      getComputedStyle(single.rows[0].cells[0]).backgroundColor!==getComputedStyle(group.rows[0].cells[0]).backgroundColor&&
      getComputedStyle(group.querySelector('.registration_control_col_name')).borderBottomWidth==='0px';
    })()`);
   await c.evaluate(String.raw`(()=>{
    const [key,status]=Object.entries(curt.registration_player_statuses).find(([,record])=>record.status==='absent');
    crouting.on_change({ctype:'registration_player_status',tournament_key:'preview',val:{key,status:{...status,status:'present'}}});
   })()`);
   await check('Checking in the second partner highlights both rows and their shared cells',String.raw`
    (() => {
     const group=document.querySelector('.registration_drawn_panel .registration_control_call_pair').closest('tbody');
     return group.dataset.tone==='success'&&[...group.querySelectorAll('td')].every(cell=>getComputedStyle(cell).backgroundColor==='rgb(220, 238, 224)');
    })()`);
   for (const [caption,value,tone] of [['Abgemeldet','absent','error'],['Unbekannt','','warning'],['Angemeldet','present','success']]) {
    await c.evaluate("document.querySelector('.registration_drawn_panel [role=combobox][data-tone]').click()");
    await check('Status choices appear on the player name',String.raw`
     [...document.querySelectorAll('[role=listbox]:not([hidden]) [role=option]')].map(option=>option.textContent.trim()).join('|')==='Angemeldet|Unbekannt|Abgemeldet'`);
    await c.evaluate("Array.from(document.querySelectorAll('[role=listbox]:not([hidden]) [role=option]')).find(option=>option.textContent.trim()==='"+caption+"').click()");
    await check('Player status changes to '+caption,String.raw`
     (() => {
      const trigger=document.querySelector('.registration_drawn_panel [role=combobox][data-tone]');
      return trigger.textContent==='Testspieler'&&trigger.dataset.tone==='${tone}'&&trigger.closest('tbody').dataset.tone==='${tone}'&&
       __writes.filter(message=>message.type==='registration_player_status').at(-1)?.status==='${value}';
     })()`);
   }
   await c.evaluate(String.raw`(()=>{
    const single={id:'singles',name:'Einzel U19',is_drawn:false,stages:[{stage_type:1,entries:[{stage_entry_id:3,team:{players:[{btp_id:4,name:'Einzelspieler'}]}}]}]};
    registrationFixture.events.push(single);
    curt.registration_open_events={singles:true};
    curt.registration_xlsx_metadata={by_registration_key:{'1:1':{points:20000},'1:2':{points:'30500'},'3:4':{points:4000,ranking_place:'1200',performance_points:'1234,50'}}};
    crouting.on_change({ctype:'update_btp_events',tournament_key:'preview',val:{events:registrationFixture}});
   })()`);
   await check('Singles retain individual points while pair points belong to doubles only',String.raw`
    (() => {
     const single=document.querySelector('table[aria-label="Meldeliste Einzel U19"]');
     const doubles=document.querySelector('.registration_drawn_panel table');
     return single.querySelector('td.registration_control_col_points').textContent==='4.000'&&
      single.querySelector('td.registration_control_col_rank').textContent==='1.200'&&
      single.querySelector('td.registration_control_col_performance_points').textContent==='1.234,50'&&
      !single.querySelector('.registration_control_col_pair_points')&&
      doubles.querySelector('td.registration_control_col_pair_points').textContent==='50.500';
    })()`);
   await check('Both partners’ dropdowns extend to the right edge of the name column',String.raw`
    (() => {
     const cell=document.querySelector('.registration_control_call_pair').closest('td');
     const style=getComputedStyle(cell);
     const right=cell.getBoundingClientRect().right-parseFloat(style.paddingRight)-parseFloat(style.borderRightWidth)/2;
     const fields=[...cell.querySelectorAll('[role=combobox]')];
     return fields.length===2&&fields.every(field=>Math.abs(field.getBoundingClientRect().right-right)<=1);
    })()`);
   await c.evaluate("document.querySelector('.registration_drawn_panel').scrollIntoView()");
   await snap('hauptfeld-doppel',false,{preserveScroll:true});
   return;
  }
  if(process.argv.includes('--check-in-cursor-only')) {
   await require('./check-in-cursor-check')({c,check,click,open,metrics,previews});return;
  }
  if(process.argv.includes('--density-only')) {
   await require('./density-check')({c,check,click,open,metrics,previews});return;
  }
  if(process.argv.includes('--current-games-scroll-only')) {
   await require('./current-games-scroll-check')({c,check,click,open,metrics,previews});return;
  }
  if(process.argv.includes('--court-assignment-only')) {
   await require('./court-assignment-check')({c,check,click,open,metrics,previews});return;
  }
  if(process.argv.includes('--call-status-only')) {
   await require('./call-status-check')({c,check,click,open,metrics,previews,key});return;
  }
  if(process.argv.includes('--announcement-dialog-only')) {
   await require('./announcement-dialog-check')({c,check,click,open,metrics,previews,key});return;
  }
  if(process.argv.includes('--audio-activation-only')) {
   await require('./audio-activation-check')({c,check,click,open,metrics,previews,key,capture:snap});return;
  }
  if(process.argv.includes('--announcement-editor-only')) {
   await require('./announcement-editor-check')({c,check,click,open,metrics,previews,key});return;
  }
  if(process.argv.includes('--emergency-dialog-only')) {
   await require('./emergency-dialog-check')({c,check,click,open,metrics,previews,key});return;
  }
  if(process.argv.includes('--certificate-designer-only')||process.argv.includes('--certificate-fonts-only')||process.argv.includes('--certificate-docx-only')) {
   await require('./certificate-designer-check')({c,check,click,open,metrics,previews,key});return;
  }
  if(process.argv.includes('--certificate-placement-readiness-only')) {
   await require('./certificate-placement-readiness-check')({c,check,click,open,metrics,capture:snap});return;
  }
  if(process.argv.includes('--certificates-only')) {
   await require('./certificates-check')({c,check,click,open,metrics,previews,key});return;
  }
  if(process.argv.includes('--ui-library-only')) {
   await require('./ui-library-check')({c,open,metrics,key,capture:snap,check});
   assert(!c.events.some(event=>event.method==='Runtime.exceptionThrown'),'UI library has no browser exceptions');return;
  }
  if(process.argv.includes('--settings-workspace-only')) {
   await require('./settings-workspace-check')({c,check,click,open,metrics,previews,key,capture:snap});return;
  }
  if(process.argv.includes('--devices-workspace-only')) {
   await require('./devices-workspace-check')({c,open,metrics,check,capture:snap,previews,key});return;
  }
  if(process.argv.includes('--preparation-icons-only')) {
   await require('./preparation-icons-check')({c,open,metrics,key,capture:snap,check,previews});return;
  }
  if(process.argv.includes('--speech-infrastructure-only')) {
   await require('./settings-speech-infrastructure-check.js')({c,open,metrics,capture:snap,verify:check});return;
  }
  if(process.argv.includes('--settings-speech-only')) {
   await require('./settings-speech-check')({c,open,metrics,capture:snap,check,previews});return;
  }
  if(process.argv.includes('--speech-infrastructure-only')) {
   await require('./settings-speech-infrastructure-check')({c,open,metrics,capture:snap,verify:check});
   assert(!c.events.some(event=>event.method==='Runtime.exceptionThrown'),'Speech infrastructure has no browser exceptions');return;
  }
  if(process.argv.includes('--settings-locations-only')) {
   await require('./settings-locations-check')({c,open,metrics,key,capture:snap,check,previews});return;
  }
  if(process.argv.includes('--settings-logo-library-only')) {
   await require('./settings-logo-library-check')({c,open,metrics,capture:snap,check});return;
  }
  if(process.argv.includes('--settings-profile-previews-only')) {
   await require('./settings-profile-previews-check')({c,open,metrics,capture:snap,check});return;
  }
  if(process.argv.includes('--settings-displays-only')||process.argv.includes('--negative-timers-only')) {
   await require('./settings-displays-check')({c,open,metrics,capture:snap,check});return;
  }
  if(process.argv.includes('--settings-advertisements-only')) {
   await require('./settings-advertisements-check')({c,open,metrics,capture:snap,check});return;
  }
  if(process.argv.includes('--settings-ticker-only')) {
   await require('./settings-ticker-check')({c,open,metrics,key,capture:snap,check});return;
  }
  if(process.argv.includes('--settings-maintenance-only')) {
   await require('./settings-maintenance-check')({c,open,metrics,key,capture:snap,check});return;
  }
  if(process.argv.includes('--settings-reset-selection-only')) {
   await require('./settings-reset-selection-check')({c,open,metrics,key,capture:snap,check,previews});return;
  }
  if(process.argv.includes('--settings-debug-only')) {
   await require('./settings-debug-check')({c,open,metrics,key,capture:snap,check});return;
  }
  if(process.argv.includes('--settings-random-results-only')) {
   await require('./settings-random-results-check')({c,open,metrics,key,capture:snap,check});return;
  }
  if(process.argv.includes('--settings-advertisements-upload-only')) {
   await require('./settings-advertisements-upload-check')({c,open,metrics,capture:snap,check});return;
  }
  if(process.argv.includes('--settings-advertisements-library-only')) {
   await require('./settings-advertisements-library-check')({c,open,metrics,capture:snap,check,
    removeSaved:id=>new Promise((resolve,reject)=>advertisementUploadApp.db.advertisements.remove({_id:id},{},error=>error?reject(error):resolve())),
    copyLegacy:async id=>{const copy=require('uuid/v4')()+'.png';await fs.promises.copyFile(path.join(advertisementDirectory,id),path.join(advertisementDirectory,copy));return copy;},
    removeFile:id=>fs.promises.unlink(path.join(advertisementDirectory,id)),
   });return;
  }
  if(process.argv.includes('--settings-scoring-only')) {
   await require('./settings-scoring-check')({c,open,metrics,key,capture:snap,check,previews});return;
  }
  if(process.argv.includes('--duration-dialogs-only')) {
   await open(1440,1000);await click('.leitstand-nav a[href$="/edit"]');
   await until(()=>c.evaluate('!!document.querySelector(".page-settings")'));
   await require('./settings-duration-dialogs-check')({c,verify:check,capture:snap});
   assert(!c.events.some(event=>event.method==='Runtime.exceptionThrown'),'Duration dialogs have no browser exceptions');return;
  }
  if(process.argv.includes('--duration-editing-only')) {
   await open(1440,1000);await click('.leitstand-nav a[href$="/edit"]');
   await until(()=>c.evaluate('!!document.querySelector(".page-settings")'));
   await require('./settings-duration-editing-check')({c,verify:check,key,capture:snap});
   assert(!c.events.some(event=>event.method==='Runtime.exceptionThrown'),'Duration editing has no browser exceptions');return;
  }
  if(process.argv.includes('--number-inputs-only')) {
   await require('./number-input-check')({c,open,check,key,metrics});
   assert(!c.events.some(event=>event.method==='Runtime.exceptionThrown'),'Number editing has no browser exceptions');return;
  }
  if(process.argv.includes('--preparation-info-layout-only')) {
   await require('./preparation-info-layout-check')({c,open,check,metrics});return;
  }
  if(process.argv.includes('--accounting-responsive-only')) {
   await require('./accounting-responsive-check')({c,open,check,click,metrics,key});return;
  }
  if(process.argv.includes('--payment-readback-only')) {
   await require('./payment-readback-check')({c,open,check,click});return;
  }
  if(process.argv.includes('--payment-adjust-only')) {
   await require('./payment-adjust-check')({c,open,check,click});return;
  }
  if(process.argv.includes('--corrections-only')) {
   await require('./corrections-check')({c,open,check,click});return;
  }
  if(process.argv.includes('--accounting-expenses-only')) {
   await require('./accounting-expenses-check')({c,open,check,click,metrics,capture:snap});return;
  }
  if(process.argv.includes('--accounting-only')) {
   await require('./accounting-check')({c,open,check,click,metrics,capture:snap});return;
  }
  if(process.argv.includes('--accounting-checkout-only')) {
   await require('./accounting-checkout-check')({c,open,check,click,metrics,app:advertisementUploadApp,capture:snap});return;
  }
  if(process.argv.includes('--compact-name-stability-only')) {
   await require('./compact-name-stability-check')({c,open,check,metrics});return;
  }
  if(process.argv.includes('--compact-density-only')) {
   await require('./compact-density-check')({c,check,click,open,metrics,previews,capture:snap});return;
  }
  if(process.argv.includes('--compact-timers-only')) {
   await require('./compact-timer-check')({c,check,click,open,metrics,previews,capture:snap});return;
  }
  if(process.argv.includes('--compact-official-names-only')) {
   await require('./compact-official-names-check')({c,check,click,open,metrics,previews,capture:snap});return;
  }
  if(process.argv.includes('--match-patches-only')) {
   await require('./match-patch-performance-check')({c,open,previews});return;
  }
  if(process.argv.includes('--successor-marker-only')) {
   await require('./successor-marker-check')({c,open,previews});return;
  }
  if(process.argv.includes('--update-ownership-only')) {
   await require('./update-ownership-check')({c,open,previews});return;
  }
  if(process.argv.includes('--preparation-stability-only')) {
   await require('./preparation-stability-check')({c,open,previews});return;
  }
  if(process.argv.includes('--preparation-location-only')) {
   await require('./preparation-location-check')({c,check,click,open,metrics,previews});return;
  }
  if(process.argv.includes('--deferred-matches-only')) {
   await require('./deferred-match-check')({c,check,click,open,metrics,previews});return;
  }
  if(process.argv.includes('--header-cache-only')) {
   await require('./header-cache-check')({c,open,metrics,previews});return;
  }
  if(process.argv.includes('--navigation-responsive-only')) {
   await require('./navigation-responsive-check')({c,open,metrics,check,key,previews});return;
  }
  if(process.argv.includes('--card-heights-only')) {
   await require('./card-heights-check')({c,check,click,open,metrics,key,delay,previews});return;
  }
  if(process.argv.includes('--logs-only')) {
   await require('./logs-check')({c,check,click,open,metrics,key,previews});return;
  }
  if(process.argv.includes('--date-groups-only')) {
   await require('./date-groups-check')({c,check,click,open,metrics,key,previews});return;
  }
  if(process.argv.includes('--scoresheet-remarks-only')) {
   await require('./scoresheet-remarks-check')({c,check,click,open,metrics,delay,previews});return;
  }
  if(process.argv.includes('--match-dialog-only')) {
   await require('./match-dialog-check')({c,check,click,open,metrics,key,delay,previews});return;
  }
  if(process.argv.includes('--match-place-only')) {
   await require('./match-place-check')({c,verify:check,click,open,metrics});return;
  }
  if(process.argv.includes('--official-picker-only')) {
   await open(1920,1080);
   await click('tr[data-match_id="match-45"] .ls-match-open');await click('#ls-match-tab-1');
   await require('./official-picker-check')({c,verify:check,click,metrics,key,delay,capture:snap});return;
  }
  if(process.argv.includes('--tablet-picker-only')) {
   await require('./tablet-picker-check')({c,verify:check,click,metrics,key,capture:snap,open});
   await open(1920,1080);await click('tr[data-match_id="match-45"] .ls-match-open');await click('#ls-match-tab-1');
   await require('./tablet-assignment-check')({c,verify:check,metrics,capture:snap});return;
  }
  if(process.argv.includes('--choice-picker-only')) {
   await require('./choice-picker-check')({c,verify:check,click,open,metrics,key,delay});return;
  }
  if(process.argv.includes('--finished-match-only')) {
   await require('./finished-match-check')({c,verify:check,click,open,metrics,key});return;
  }
  if(process.argv.includes('--delete-confirmation-only')) {
   await require('./delete-confirmation-check')({c,verify:check,click,open,metrics,key,delay,capture:snap});return;
  }

  if(process.env.BTS_UPDATE_PERFORMANCE_ONLY==='1'||process.argv.includes('--updates-only')) {
   await require('./update-performance-check')({c,check,open,delay,previews,onlyTypes:process.env.BTS_UPDATE_TYPES?.split(','),reportFile:process.env.BTS_UPDATE_REPORT||'update-performance-verification.json'});
   console.log(JSON.stringify({checks:report.checks.length,kind:'update-performance'}));return;
  }

  await open();
  await check('Echte Turnierleitung zeigt alle 13 Felder und sieben Kacheln mit eigenständiger Rotation',`document.querySelectorAll('.courts_container .court_row').length===13&&document.querySelectorAll('.control-card').length===7&&!!document.querySelector('[data-board-card="logs"]>.errors_scroll_left')&&!document.querySelector('.board-games .errors_scroll_left')&&!!document.querySelector('[data-board-card="rotation"]>.umpire_container')&&!document.querySelector('[data-board-card="operators"] .umpire_container')&&!document.querySelector('.staff-list')`);
  await c.evaluate(`(()=>{window.__officialsOriginal=structuredClone(curt.matches.filter(match=>cmatch.calc_section(match)==='unassigned'));const person=(firstname,lastname,id)=>({firstname,lastname,surname:lastname,name:firstname+' '+lastname,btp_id:id,checked_in:true,check_in_per_match:true});for(const match of curt.matches.filter(match=>cmatch.calc_section(match)==='unassigned')){match.setup.tabletoperators=[];delete match.setup.umpire;delete match.setup.service_judge;}curt.matches.find(match=>match._id==='match-47').setup.umpire=person('Hans','Heinrich',90001);Object.assign(curt.matches.find(match=>match._id==='match-49').setup,{umpire:person('Anton','Anderson',90002),service_judge:person('Bertha','Baller',90003)});curt.matches.find(match=>match._id==='match-45').setup.teams[0].players=[person('Alexander Maximilian','Weber',90010),person('Nina Maria','Hansen',90011)];cmatch.render_unassigned(document.querySelector('.unassigned_container'));cmatch.refresh_unassigned_preparation_context();})()`);
  await metrics(1424,940);await delay(150);
  await c.evaluate(`window.__officialsBefore={width:document.querySelector('.unassigned_container .umpire_and_tablet').getBoundingClientRect().width,teams:document.querySelector('.unassigned_container .ls-teams').getBoundingClientRect().width,shortened:[...document.querySelectorAll('tr[data-match_id="match-45"] .team-one .player')].some(node=>node.title.includes(node.dataset.lsFullName))}`);
  await delay(150);
  await check('Kurze Offiziellennamen bleiben innerhalb der festen responsiven Spalten; Spieler nutzen den verbleibenden Platz',`(()=>{const width=document.querySelector('.unassigned_container .umpire_and_tablet').getBoundingClientRect().width,teams=document.querySelector('.unassigned_container .ls-teams').getBoundingClientRect().width;return width>=220&&width<=280.1&&Math.abs(width-window.__officialsBefore.width)<.2&&Math.abs(teams-window.__officialsBefore.teams)<.2&&[...document.querySelectorAll('tr[data-match_id="match-45"] .team-one .player')].every(node=>node.getAttribute('aria-label')===node.dataset.lsFullName)&&!document.querySelector('.ls-officials-measuring')})()`);
  await snap('offizielle-inhalt',true);
  await metrics(1920,940);await delay(120);
  await c.evaluate(`window.__shortOfficialsWidth=document.querySelector('.unassigned_container .umpire_and_tablet').getBoundingClientRect().width;window.__shortOfficialMatch=structuredClone(curt.matches.find(match=>match._id==='match-47'));const changed=structuredClone(window.__shortOfficialMatch);Object.assign(changed.setup.umpire,{firstname:'Alexander Maximilian',lastname:'Keo Boun Khoune',surname:'Keo Boun Khoune',name:'Alexander Maximilian Keo Boun Khoune'});crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:changed._id,match:changed}})`);
  await delay(150);
  await check('Ein längerer Offiziellenname aktualisiert seine Beschriftung ohne Spalten oder fremde Spielernamen zu verschieben',`(()=>{const width=document.querySelector('.unassigned_container .umpire_and_tablet').getBoundingClientRect().width;return Math.abs(width-window.__shortOfficialsWidth)<.2&&width<=280.1&&document.querySelector('tr[data-match_id="match-47"] .name').getAttribute('aria-label')==='Alexander Maximilian Keo Boun Khoune'})()`);
  await c.evaluate(`crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:window.__shortOfficialMatch._id,match:window.__shortOfficialMatch}})`);
  await delay(150);
  await check('Ein kürzerer Offiziellenname erhält Spaltenbreite und vorhandene Check-in-Ziele',`Math.abs(document.querySelector('.unassigned_container .umpire_and_tablet').getBoundingClientRect().width-window.__shortOfficialsWidth)<.1&&document.querySelector('tr[data-match_id="match-47"] .person_status_target').getAttribute('role')==='button'&&!document.querySelector('.ls-officials-measuring')`);
  await c.evaluate(`for(const match of window.__officialsOriginal)crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:match._id,match}})`);
  await delay(150);
  const preparationContentFits=`(()=>{const table=document.querySelector('.unassigned_container .ls-planned-table'),heading=table?.querySelector('.ls-preparation-heading');return heading?.colSpan===2&&heading.textContent==='Vorbereitung'&&!table.tHead.textContent.includes('Aktionen')&&[...table.querySelectorAll('tr[data-match_id]')].every(row=>{const score=row.querySelector('td.score').getBoundingClientRect(),calls=row.querySelector('td.call_td').getBoundingClientRect(),info=row.querySelector('.preparation_debug_icon')?.getBoundingClientRect(),timer=row.querySelector('.match_timer .timer')?.getBoundingClientRect(),controls=[...row.querySelectorAll('.match_preparation_call_button,.preparation_debug_icon')].map(node=>node.getBoundingClientRect()).filter(box=>box.width);return calls.width<=80.1&&(!info||Math.abs(calls.right-info.right-8)<.1)&&controls.every((box,index)=>box.left>=score.left+1&&box.right<=calls.right-7.9&&controls.slice(index+1).every(other=>box.right<=other.left||box.left>=other.right))&&(!timer?.width||timer.right<=Math.min(...controls.map(box=>box.left))-1)})})()`;
  await check('Gemeinsame Vorbereitung spart Breite und hält Timer, Hallenaufrufe und Info ohne Überdeckung innerhalb des Rahmens',`document.querySelector('.ls-preparation-heading').getBoundingClientRect().width<=172.1&&${preparationContentFits}`);
  await c.evaluate(`window.__prepSpeechResults=[];for(const button of document.querySelectorAll('.match_preparation_call_button'))btsSpeechReadiness.trackText(button,()=>['Testaufruf'],false,{remote:true})`);
  for(const [status,expected] of [['completed','ready'],['queued','preparing'],['failed','failed']]) {
   await c.evaluate(`window.__speechFixture.status=${JSON.stringify(status)};btsSpeechReadiness.refresh(true)`);
   await c.evaluate(`window.__prepSpeechResults.push([...document.querySelectorAll('.match_preparation_call_button')].every(button=>{const badge=getComputedStyle(button,'::after'),label=button.querySelector('.ls-call-location'),box=button.getBoundingClientRect(),text=label.getBoundingClientRect(),icon=button.querySelector('.ico').getBoundingClientRect(),border=parseFloat(badge.borderLeftWidth)+parseFloat(badge.borderRightWidth),center=box.left+parseFloat(badge.left)+new DOMMatrixReadOnly(badge.transform).m41+(parseFloat(badge.width)+border)/2;return button.dataset.speechState===${JSON.stringify(expected)}&&badge.content!==JSON.stringify(label.textContent)&&label.textContent===button.dataset.locationShortName&&Math.abs(center-(text.left+text.width/2))<.3&&box.top+parseFloat(badge.top)+parseFloat(badge.height)+border<=text.top+.3&&Math.abs(text.left-icon.right+1.8)<.1&&icon.width===16}))`);
  }
  await c.evaluate(`window.__speechFixture.status='completed';btsSpeechReadiness.refresh(true)`);
  await c.evaluate(`window.__prepButtons=[...document.querySelectorAll('.match_preparation_call_button')];cmatch.refresh_unassigned_preparation_context()`);
  await check('Hallenbuchstaben stehen dicht neben dem größeren Aufruf-Icon unter ihrem Statuskreis und bleiben bei Live-Aktualisierungen erhalten',`window.__prepSpeechResults.every(Boolean)&&window.__prepButtons.every(button=>button.isConnected&&button.querySelectorAll('.ls-call-location').length===1)&&${preparationContentFits}`);
  await c.evaluate(`document.querySelector('tr[data-match_id="match-45"] .ls-call-location').scrollIntoView({block:'center'})`);
  const hallClick=await c.evaluate(`(()=>{const box=document.querySelector('tr[data-match_id="match-45"] .ls-call-location').getBoundingClientRect();return{x:box.x+box.width/2,y:box.y+box.height/2}})()`);
  for(const type of ['mousePressed','mouseReleased'])await c.call('Input.dispatchMouseEvent',{type,...hallClick,button:'left',clickCount:1});
  await click('tr[data-match_id="match-45"] .preparation_debug_icon');
  await check('Klick auf das Hallenkürzel sendet den richtigen Vorbereitungsaufruf und Info öffnet weiterhin die Aufrufdetails',`window.__writes.some(message=>message.type==='match_preparation_call'&&message.match._id==='match-45'&&message.location_id==='CH')&&document.querySelector('.leitstand-dialog[open] h2').textContent==='Aufrufstatus · Spiel 45'`);
  await click('.leitstand-dialog[open] .dialog-heading button');
  await check('Aufrufdetails schließen den geöffneten Dialog vollständig',`!document.querySelector('.leitstand-dialog[open]')`);
  await c.evaluate(`window.scrollTo(0,0);window.__prepLocations=curt.locations.slice();curt.locations.push({_id:'WE',name:'Westhalle',short_name:'WE'},{_id:'OS',name:'Osthalle',short_name:'OS'});cmatch.refresh_unassigned_preparation_context()`);
  await check('Vier kompakte Hallenaufrufe nutzen den freien Timerplatz ohne Überdeckung',`document.querySelector('tr[data-match_id="match-50"] .ls-preparation-calls').children.length===4&&${preparationContentFits}`);
  await c.evaluate(`curt.locations=window.__prepLocations;cmatch.refresh_unassigned_preparation_context()`);
  await check('Nach Entfernen zusätzlicher Hallen schrumpft die Vorbereitung wieder auf ihre kompakte Breite',`document.querySelector('.ls-preparation-heading').getBoundingClientRect().width<=172.1&&document.documentElement.scrollWidth<=innerWidth&&${preparationContentFits}`);
  const tabletHintsMatchMockup=`(()=>{const assigned=[...document.querySelectorAll('.player .tablet_inline')],waiting=[...document.querySelectorAll('.player .tabletoperator_waiting_inline')];return assigned.length>0&&waiting.length>0&&[...assigned,...waiting].every(hint=>hint.getAttribute('role')==='img'&&hint.getAttribute('aria-label')===hint.title&&getComputedStyle(hint).backgroundImage==='none'&&hint.querySelector('svg:first-child rect[width="14"][height="20"]')&&[...hint.querySelectorAll('svg')].every(svg=>getComputedStyle(svg).width==='12px'))&&assigned.every(hint=>hint.querySelectorAll('svg').length===1&&hint.title==='Tabletbedienung auf Feld '+hint.querySelector('.ls-resource-court')?.textContent&&getComputedStyle(hint.querySelector('.ls-resource-court')).backgroundImage.includes('court.svg'))&&waiting.every(hint=>hint.querySelectorAll('svg').length===1&&hint.querySelector('svg circle[r="9"]')&&hint.title==='Wartet auf Tabletbedienung')&&[...document.querySelectorAll('.courts_container .player .ls-resource-hint')].every(hint=>getComputedStyle(hint).display==='none')})()`;
  await check('Tabletbindungen verwenden die Mockup-Symbole mit separatem Feld oder Warteuhr und verständlichen Hovertexten',tabletHintsMatchMockup);
  await c.evaluate(`window.__tabletHintPlayers=[...document.querySelectorAll('.unassigned_container .player:has(.ls-resource-hint)')].map(node=>({node,text:[...node.childNodes].find(child=>child.nodeType===3)}));window.__tabletHintWrites=window.__writes.length;for(const {node} of window.__tabletHintPlayers){cleitstand.player(node);cleitstand.player(node)}const ids=new Set(window.__tabletHintPlayers.map(({node})=>node.dataset.match_id));for(const match of curt.matches)if(ids.has(match._id))cmatch.update_players(match)`);
  await check('Live-Statusaktualisierungen erhalten die neuen Tabletsymbole ohne Duplikate, geänderte Namen oder Serveraktionen',`${tabletHintsMatchMockup}&&window.__tabletHintPlayers.length>0&&window.__tabletHintPlayers.every(({node,text})=>node.isConnected&&text.parentNode===node)&&window.__writes.length===window.__tabletHintWrites`);
  const dockShown=`!!document.querySelector('#drag-field-dock')?.getClientRects().length`;
  // This case requires all courts and its drag source to be on screen. Row
  // contents can legitimately make the first unassigned game lower than 940px.
  const dragViewport=await c.evaluate(`Math.max(940,Math.ceil(document.querySelector('tr[data-match_id="match-45"] .match_num').getBoundingClientRect().bottom+scrollY+20))`);
  await metrics(1920,dragViewport);await c.evaluate('scrollTo(0,0)');
  await nativeDrag('tr[data-match_id="match-45"] .match_num','.courts_container tr[data-court_id="CH_13"] .court_number',{
   scrollSource:false,cancel:true,
   verify:()=>check('Sind alle angezeigten Felder sichtbar, bleibt die zusätzliche Ablageleiste beim echten Spielziehen ausgeblendet',`document.querySelector('#drag-field-dock')?.hidden&&!(${dockShown})`),
  });
  await c.evaluate(`window.__dockSpacer=document.createElement('div');__dockSpacer.style.height='100vh';document.body.append(__dockSpacer);cleitstand.matchDrag('match-45');const first=document.querySelector('.courts_container .court_row .court_number');window.scrollTo(0,first.getBoundingClientRect().top+scrollY-document.querySelector('.toprow').getBoundingClientRect().bottom+1)`);
  await delay(80);
  await check('Schon eine teilweise unter dem festen Kopf verdeckte Feldzeile blendet die Ablageleiste ein',dockShown);
  await c.evaluate(`window.scrollTo(0,0)`);await delay(80);
  await check('Zurückscrollen blendet die Zusatzleiste während desselben Drags wieder aus',`!(${dockShown})`);
  const croppedHeight=await c.evaluate(`Math.floor(document.querySelector('.courts_container .court_row:last-child').getBoundingClientRect().bottom)-1`);
  await metrics(1920,croppedHeight);await delay(80);
  await check('Eine am unteren Fensterrand abgeschnittene Feldzeile blendet die Ablageleiste wieder ein',dockShown);
  await metrics(1920,940);await delay(80);
  await check('Mehr Fensterhöhe blendet die Zusatzleiste ohne Neustart des Drags wieder aus',`!(${dockShown})`);
  await c.evaluate(`cleitstand.clearMatchDrag();__dockSpacer.remove();window.__dockCourts=structuredClone(curt.courts);curt.courts.find(court=>court._id==='CH_13').location_id='SN';cmatch.render_courts(document.querySelector('.courts_container'))`);
  await metrics(1920,croppedHeight);
  await click('#show_location_courts_SN');
  await c.evaluate(`cleitstand.matchDrag('match-45')`);
  await check('Auf diesem Gerät ausgeblendete Spielorte zählen nicht zu den sichtbaren Feldern und erscheinen nicht als Ablageziel',`!(${dockShown})&&!document.querySelector('#drag-field-dock [data-court_id="CH_13"]')`);
  await click('#show_location_courts_SN');
  await c.evaluate(`cleitstand.clearMatchDrag();curt.courts=window.__dockCourts;cmatch.render_courts(document.querySelector('.courts_container'));window.scrollTo(0,0)`);
  await metrics(390,3000);await delay(150);
  await c.evaluate(`cleitstand.matchDrag('match-45')`);
  await check('Eine horizontal breitere Spieltabelle allein blendet die Leiste bei vollständig sichtbaren Feldern nicht ein',`!(${dockShown})`);
  await c.evaluate(`document.querySelector('.courts_container .table-wrap').scrollLeft=100`);await delay(80);
  await check('Horizontal aus dem Bild gescrollte Feldnummern machen die zusätzliche Ablageleiste erreichbar',dockShown);
  await c.evaluate(`document.querySelector('.courts_container .table-wrap').scrollLeft=0`);await delay(80);
  await check('Zurückscrollen zu allen Feldnummern blendet die Leiste wieder aus',`!(${dockShown})`);
  await key('Escape','Escape',27);
  await check('Abbruch entfernt auch die ausgeblendete Ablageleiste vollständig',`!document.querySelector('#drag-field-dock')`);
  await metrics(1920,940);
  await c.evaluate(`window.__hallRowHeights=Object.fromEntries([...document.querySelectorAll('.courts_container .court_row')].map(row=>[row.dataset.court_id,row.getBoundingClientRect().height]));curt.courts.forEach((court,index)=>court.location_id=index%2?'SN':'CH');cmatch.render_courts(document.querySelector('.courts_container'))`);
  await delay(100);
  await check('Abwechselnd nummerierte Felder werden nach Halle unter farbigen, flachen Kopfzeilen gruppiert ohne höhere Spielzeilen',`(()=>{const rows=[...document.querySelectorAll('.courts_container tbody>tr')],headers=rows.filter(row=>row.classList.contains('ls-location-row')),ids=rows.map(row=>row.dataset.courtGroup?'header:'+row.dataset.courtGroup:row.dataset.location_id);return JSON.stringify(ids)===JSON.stringify(['header:CH',...Array(7).fill('CH'),'header:SN',...Array(6).fill('SN')])&&headers.every(header=>header.getBoundingClientRect().height<=20)&&headers[0].classList.contains('highlight_6')&&headers[1].classList.contains('highlight_4')&&getComputedStyle(headers[0].firstChild).backgroundColor!==getComputedStyle(headers[1].firstChild).backgroundColor&&rows.filter(row=>row.dataset.court_id).every(row=>Math.abs(row.getBoundingClientRect().height-window.__hallRowHeights[row.dataset.court_id])<.1)})()`);
  await c.evaluate(`window.__hallAudio=JSON.stringify([...document.querySelectorAll('.device-location-table input')].map(input=>input.checked));window.__hallLiveRow=document.querySelector('.courts_container tr[data-match_id="match-39"]');document.querySelector('.ls-location-row[data-court-group="SN"] button').focus()`);
  await key('Enter','Enter',13,'\r');
  await check('Hallenkopf klappt per Tastatur nur seine Felder ein und speichert die Auswahl unabhängig von den Ansagen',`document.querySelector('.ls-location-row[data-court-group="SN"] button').getAttribute('aria-expanded')==='false'&&document.querySelector('.ls-location-row[data-court-group="SN"]').getBoundingClientRect().height>0&&[...document.querySelectorAll('.courts_container .court_row[data-location_id="SN"]')].every(row=>row.classList.contains('do_not_show'))&&[...document.querySelectorAll('.courts_container .court_row[data-location_id="CH"]')].every(row=>!row.classList.contains('do_not_show'))&&localStorage.getItem('show_location_courts_SN')==='false'&&JSON.stringify([...document.querySelectorAll('.device-location-table input')].map(input=>input.checked))===window.__hallAudio`);
  await c.evaluate(`crouting.on_change({ctype:'score',tournament_key:'preview',val:{match_id:'match-39',network_score:[[12,11]],presses:[],now_on_court:true,court_id:'CH_10'}})`);
  await check('Live-Punkte bleiben auch in eingeklappter Halle aktuell und erhalten ihre Feldzeile',`document.querySelector('.courts_container tr[data-match_id="match-39"]')===window.__hallLiveRow&&window.__hallLiveRow.classList.contains('do_not_show')&&window.__hallLiveRow.querySelector('.match_score').getAttribute('aria-label')==='12:11'&&document.querySelector('.ls-location-row[data-court-group="SN"] button').getAttribute('aria-expanded')==='false'`);
  await snap('hallen-eingeklappt');
  await open();
  await c.evaluate(`curt.courts.forEach((court,index)=>court.location_id=index%2?'SN':'CH');cmatch.render_courts(document.querySelector('.courts_container'))`);
  await check('Nach Neuladen bleibt die Halle eingeklappt und über ihren sichtbaren Kopf wieder erreichbar',`document.querySelector('.ls-location-row[data-court-group="SN"] button').getAttribute('aria-expanded')==='false'&&[...document.querySelectorAll('.courts_container .court_row[data-location_id="SN"]')].every(row=>row.classList.contains('do_not_show'))`);
  await click('.ls-location-row[data-court-group="SN"] button');
  await check('Erneutes Öffnen stellt alle Felder der Halle wieder her und bleibt gerätebezogen gespeichert',`document.querySelector('.ls-location-row[data-court-group="SN"] button').getAttribute('aria-expanded')==='true'&&[...document.querySelectorAll('.courts_container .court_row')].every(row=>!row.classList.contains('do_not_show'))&&localStorage.getItem('show_location_courts_SN')==='true'`);
  await snap('hallen');
  await metrics(390,940);
  await c.evaluate(`document.querySelector('.courts_container .table-wrap').scrollLeft=250`);
  await delay(100);
  await check('Hallennamen und Pfeile bleiben beim horizontalen Scrollen der mobilen Tabelle erreichbar',`(()=>{const wrap=document.querySelector('.courts_container .table-wrap').getBoundingClientRect();return [...document.querySelectorAll('.ls-location-label')].every(label=>{const box=label.getBoundingClientRect();return box.left>=wrap.left&&box.right<=wrap.right})&&document.documentElement.scrollWidth<=innerWidth})()`);
  await open();
  await click('.ls-location-row[data-court-group="CH"] button');
  await c.evaluate(`window.__singleLocations=structuredClone(curt.locations);crouting.on_change({ctype:'locations_changed',tournament_key:'preview',val:{all_locations:curt.locations.filter(location=>location._id==='CH')}})`);
  await check('Bei nur einer Location entfällt die Hallenzeile und zuvor eingeklappte Felder bleiben vollständig erreichbar',`[...document.querySelectorAll('.ls-location-row')].every(row=>!row.getClientRects().length)&&document.querySelectorAll('.courts_container .court_row').length===13&&[...document.querySelectorAll('.courts_container .court_row')].every(row=>!row.classList.contains('do_not_show'))&&document.querySelector('[data-field-counts]').textContent.includes('13 Felder')`);
  await c.evaluate(`crouting.on_change({ctype:'locations_changed',tournament_key:'preview',val:{all_locations:window.__singleLocations}})`);
  await check('Bei mehreren konfigurierten Locations erscheint die Hallenzeile wieder, auch wenn nur eine Felder enthält',`document.querySelector('.ls-location-row[data-court-group="CH"]').getBoundingClientRect().height===19&&document.querySelector('.ls-location-row[data-court-group="CH"] button').getAttribute('aria-expanded')==='true'`);
  await open();
  await require('./rotation-interactions-check')({c,open,check,nativeDrag,delay,arrangement,rotationColumnsFit});
  const scoreContentFits=`(()=>[...document.querySelectorAll('.courts_container tr.ls-match')].every(row=>{
    const score=row.querySelector('td.score'),calls=row.querySelector('td.call_td');if(!score||!calls)return true;
    const box=score.getBoundingClientRect(),actions=calls.getBoundingClientRect(),officials=row.querySelector('.umpire_and_tablet'),buttons=[...calls.querySelectorAll('button,a,[role="button"]')].filter(button=>button.getBoundingClientRect().width&&getComputedStyle(button).visibility!=='hidden').map(button=>button.getBoundingClientRect());
    return Math.abs(actions.width-108)<.1&&buttons.every((button,index)=>button.left>=actions.left-.1&&button.right<=actions.right-4+.1&&buttons.slice(index+1).every(other=>button.right<=other.left||button.left>=other.right))&&
      [...score.querySelectorAll('.ls-scoreline')].every(node=>node.getBoundingClientRect().right<=box.right-parseFloat(getComputedStyle(score).paddingRight)+1)&&
      [...row.querySelectorAll('.match_timer .timer')].filter(node=>getComputedStyle(node).display!=='none').every(node=>{
        const clock=node.getBoundingClientRect(),leading=clock.right<=box.left,frame=row.getBoundingClientRect();
        const host=node.closest('.match_timer'),display=host.style.getPropertyValue('display'),priority=host.style.getPropertyPriority('display');
        let withoutClock;
        // Hide the wrapper so short-format width reservations remain unchanged.
        try {host.style.setProperty('display','none','important');withoutClock=row.getBoundingClientRect().height;}
        finally {if(display)host.style.setProperty('display',display,priority);else host.style.removeProperty('display');}
        return Math.abs(frame.height-withoutClock)<.1&&clock.top>=frame.top&&clock.bottom<=frame.bottom-1&&
          (leading?clock.left>=officials.getBoundingClientRect().left&&[...officials.querySelectorAll('.name')].every(name=>name.getBoundingClientRect().right<=clock.left):clock.left>=box.left-1)&&clock.right<=actions.right-4+1&&buttons.every(button=>clock.right<=button.left||clock.left>=button.right);
      });
  }))()`;
  await c.evaluate(`window.__scoreLayoutMatches=structuredClone(curt.matches);window.__scoreLayoutFormats=structuredClone(curt.scoring_formats);window.__scoreLayoutEvents=structuredClone(curt.events);window.__threeScoreWidth=document.querySelector('.courts_container td.score').getBoundingClientRect().width;window.__threeTeamWidth=document.querySelector('.courts_container td.ls-teams').getBoundingClientRect().width`);
  console.log('Ergebnisbreite '+JSON.stringify(await c.evaluate(`({sets:document.querySelector('.leitstand').style.getPropertyValue('--score-set-count'),column:getComputedStyle(document.querySelector('.ls-score-column')).width,columnFont:getComputedStyle(document.querySelector('.ls-score-column')).font,scoreFont:getComputedStyle(document.querySelector('.ls-scoreline')).font,cell:document.querySelector('.courts_container td.score').getBoundingClientRect().width,lines:[...document.querySelectorAll('.courts_container .ls-scoreline')].map(node=>node.getBoundingClientRect().width),fits:${scoreContentFits}})`)));
  await check('Drei-Satz-Turnier reserviert nur die benötigte Ergebnisbreite',`(()=>{const cell=document.querySelector('.courts_container td.score'),width=cell.getBoundingClientRect().width,full=Math.max(...[...document.querySelectorAll('.courts_container .ls-scoreline')].map(node=>node.getBoundingClientRect().width));return document.querySelector('.leitstand').style.getPropertyValue('--score-set-count')==='3'&&Math.abs(width-full-8)<2})()&&${scoreContentFits}`);
  await check('Feldaktionen behalten in beiden Dichten vier Pixel rechten Rand und die Vorbereitung bleibt kompakt',`(()=>{const board=document.querySelector('.leitstand'),comfort=board.classList.contains('comfort');try{return [false,true].every(mode=>{board.classList.toggle('comfort',mode);const row=document.querySelector('tr[data-match_id="match-40"]'),button=row.querySelector('.match_confirm_button').getBoundingClientRect(),last=row.querySelector('.ls-set-score:last-child').getBoundingClientRect(),gap=button.left-last.right;return [...document.querySelectorAll('.match_table:not(.ls-planned-table) td.call_td')].every(cell=>Math.abs(cell.getBoundingClientRect().width-108)<.1&&getComputedStyle(cell).paddingRight==='4px')&&gap>=0&&gap<=3&&${scoreContentFits}&&${preparationContentFits}})}finally{board.classList.toggle('comfort',comfort)}})()`);
  await metrics(390,844);
  await delay(150);

  await check('Auch bei minimaler Ergebnis-Schriftgröße überdecken sich Einspieluhr und beide Buttons nicht',
    `${scoreContentFits}`);
  await metrics(1920,940);
  await c.evaluate(`for(const original of window.__scoreLayoutMatches){const updated=structuredClone(original);updated.setup.counting='1x21';updated.setup.scoring_format=calc.scoring_format_from_counting('1x21');if(Array.isArray(updated.network_score))updated.network_score=updated.network_score.slice(0,1);crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:updated._id,match:updated}})}`);
  await check('Ein-Satz-Turnier reserviert nur einen Satz und hält Einspieluhr sowie beide Aktionen getrennt bedienbar',`(()=>{const cell=document.querySelector('.courts_container td.score'),full=Math.max(...[...document.querySelectorAll('.courts_container .ls-scoreline')].map(node=>node.getBoundingClientRect().width));return document.querySelector('.leitstand').style.getPropertyValue('--score-set-count')==='1'&&Math.abs(cell.getBoundingClientRect().width-full-8)<2&&cell.getBoundingClientRect().width<window.__threeScoreWidth})()&&${scoreContentFits}`);
  await metrics(390,844);
  await delay(150);
  await check('Ein-Satz-Einspieluhr bleibt ohne Überdeckung oder zusätzliche Zeilenhöhe vor dem Ergebnis sichtbar',`(()=>{
    const row=document.querySelector('tr[data-match_id="match-41"]'), timer=row.querySelector('.match_timer');
    const height=row.getBoundingClientRect().height, clock=timer.querySelector('.timer').getBoundingClientRect();
    const fits=clock.width>0&&clock.right<row.querySelector('td.score').getBoundingClientRect().left;
    const previous=timer.style.display;
    try {timer.style.display='none';return fits&&height<=row.getBoundingClientRect().height+.1;}
    finally {timer.style.display=previous;}
  })()&&${scoreContentFits}`);
  await metrics(1920,940);
  await c.evaluate(`for(const original of window.__scoreLayoutMatches){const updated=structuredClone(original);updated.setup.scoring_format={...calc.scoring_format_from_counting('3x21'),numSets:2};if(Array.isArray(updated.network_score))updated.network_score=updated.network_score.slice(0,2);crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:updated._id,match:updated}})}`);
  await check('Auch Zwei-Satz-Formate behalten die feste Aktionsbreite und getrennt bedienbare Uhren und Buttons',`document.querySelector('.leitstand').dataset.scoreSetCount==='2'&&${scoreContentFits}`);
  await c.evaluate(`(()=>{const updated=structuredClone(curt.matches.find(match=>match._id==='match-44'));updated.setup.counting='5x11_15';updated.setup.scoring_format=calc.scoring_format_from_counting('5x11_15');updated.network_score=[[11,9],[9,11],[11,8],[8,11],[4,2]];crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:updated._id,match:updated}})})()`);
  await check('Gemischtes Turnier erweitert die Spalte für fünf mögliche Sätze ohne Abschneiden',`document.querySelector('.leitstand').style.getPropertyValue('--score-set-count')==='5'&&document.querySelector('.courts_container td.score').getBoundingClientRect().width>window.__threeScoreWidth&&document.querySelectorAll('tr[data-match_id="match-44"] .ls-set-score').length===5&&${scoreContentFits}`);
  await c.evaluate(`for(const original of window.__scoreLayoutMatches)crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:original._id,match:original}})`);
  await check('Entfernen der letzten Fünf-Satz-Paarung gibt die zusätzliche Breite wieder frei',`document.querySelector('.leitstand').style.getPropertyValue('--score-set-count')==='3'&&Math.abs(document.querySelector('.courts_container td.score').getBoundingClientRect().width-window.__threeScoreWidth)<1`);
  await c.evaluate(`curt.scoring_formats={default_id:1,formats:[{id:1,...calc.scoring_format_from_counting('1x21')},{id:5,...calc.scoring_format_from_counting('5x11_15')}]};crouting.on_change({ctype:'update_btp_events',tournament_key:'preview',val:{events:{events:[{name:'MX',stages:[{scoring_format:5}]}]}}})`);
  await check('Eine live zugewiesene Fünf-Satz-Stage passt die Breite vor ihren Spielen an',`document.querySelector('.leitstand').style.getPropertyValue('--score-set-count')==='5'&&document.querySelector('.courts_container td.score').getBoundingClientRect().width>window.__threeScoreWidth`);
  await c.evaluate(`curt.scoring_formats=window.__scoreLayoutFormats;crouting.on_change({ctype:'update_btp_events',tournament_key:'preview',val:{events:window.__scoreLayoutEvents}})`);
  await check('Nach Rückkehr zur Drei-Satz-Zählweise schrumpft die Ergebnisspalte wieder',`document.querySelector('.leitstand').style.getPropertyValue('--score-set-count')==='3'&&Math.abs(document.querySelector('.courts_container td.score').getBoundingClientRect().width-window.__threeScoreWidth)<1&&${scoreContentFits}`);
  await c.evaluate(`(()=>{
    window.__intervalOriginal=structuredClone(curt.matches.find(match=>match._id==='match-44'));
    window.__setInterval=scores=>{
    const changed=structuredClone(window.__intervalOriginal),presses=[],now=Date.now();changed.setup.is_doubles=false;
    const add=(type,extra={})=>presses.push({type,timestamp:now+presses.length*100,...extra});
    const state=()=>calc.remote_state({settings:{negative_timers:true},lang:'de'},changed.setup,presses);
    add('pick_side',{team1_left:true});add('love-all');
    for(const [set,points] of scores.entries()){
      for(let point=0;point<Math.max(...points);point++)for(let team=0;team<2;team++)if(point<points[team])add('score',{side:state().game.team1_left===(team===0)?'left':'right'});
      if(set<scores.length-1){add('postgame-confirm');add('love-all');}
    }
    const shift=20000+(presses.length-1)*100;presses.forEach(press=>press.timestamp-=shift);
    changed.presses=presses;changed.network_score=scores;
    crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:changed._id,match:changed}});
    window.__intervalWidth=document.querySelector('.courts_container td.score').getBoundingClientRect().width;
    };
    window.__setInterval([[17,21],[21,17],[10,11]]);
  })()`);
  await check('Im letzten möglichen Satz nutzt die echte Pausenuhr Aktionen ohne zusätzliche Ergebnisbreite',`(()=>{const row=document.querySelector('tr[data-match_id="match-44"]'),match=curt.matches.find(match=>match._id==='match-44');return row.querySelectorAll('.ls-set-score').length===3&&!!row.querySelector('td.call_td>.match_timer .timer')&&!row.querySelector('td.score .timer')&&cmatch._extract_match_timer_state(match).timer.duration===60000&&Math.abs(window.__intervalWidth-window.__threeScoreWidth)<1})()&&${scoreContentFits}`);
  await check('Satzpause verändert in kompakter und komfortabler Dichte die Zeilenhöhe nicht',`(()=>{const board=document.querySelector('.leitstand'),comfort=board.classList.contains('comfort');try{return [false,true].every(mode=>{board.classList.toggle('comfort',mode);return ${scoreContentFits}})}finally{board.classList.toggle('comfort',comfort)}})()`);
  await snap('satzpause');
  await metrics(1536,940);
  await check('Schmaleres Fenster behält die Pausenuhr im letzten Satz vollständig unter Aktionen',scoreContentFits);
  await metrics(1920,940);
  await c.evaluate(`(()=>{const match=curt.matches.find(match=>match._id==='match-44'),presses=structuredClone(match.presses);for(let point=10;point<21;point++){const state=calc.remote_state({settings:{negative_timers:true},lang:'de'},match.setup,presses);presses.push({type:'score',timestamp:Date.now(),side:state.game.team1_left?'left':'right'})}crouting.on_change({ctype:'score',tournament_key:'preview',val:{match_id:match._id,network_score:[[17,21],[21,17],[21,11]],presses,now_on_court:true,court_id:'CH_1'}})})()`);
  await check('Nach der Uhr unter Aktionen bleibt Bestätigen nach dem letzten Punkt erhalten',`(()=>{const row=document.querySelector('tr[data-match_id="match-44"]');return !!row.querySelector('td.call_td>.match_confirm_button')&&!row.querySelector('.timer')&&!!row.querySelector('td.score>.match_timer')})()`);
  await c.evaluate(`window.__setInterval([[17,21],[21,17],[10,11]])`);
  await c.evaluate(`(()=>{const match=curt.matches.find(match=>match._id==='match-44'),state=calc.remote_state({settings:{negative_timers:true},lang:'de'},match.setup,match.presses),presses=[...match.presses,{type:'score',timestamp:Date.now(),side:state.game.team1_left?'left':'right'}];crouting.on_change({ctype:'score',tournament_key:'preview',val:{match_id:match._id,network_score:[[17,21],[21,17],[11,11]],presses,now_on_court:true,court_id:'CH_1'}})})()`);
  await check('Nächster Punkt beendet die Satzpause und räumt die Aktionsspalte wieder frei',`(()=>{const row=document.querySelector('tr[data-match_id="match-44"]');return !row.querySelector('.match_timer .timer')&&!row.querySelector('td.call_td>.match_timer')&&!!row.querySelector('td.score>.match_timer')&&Math.abs(document.querySelector('.courts_container td.score').getBoundingClientRect().width-window.__threeScoreWidth)<1})()&&${scoreContentFits}`);
  await c.evaluate(`window.__setInterval([[17,21],[10,11]])`);
  await check('Im vorletzten Satz ragt die Pausenuhr ohne zusätzliche Spaltenbreite in Aktionen hinein',`(()=>{const row=document.querySelector('tr[data-match_id="match-44"]'),clock=row.querySelector('td.score>.match_timer .timer');return row.querySelectorAll('.ls-set-score').length===2&&!!clock&&!row.querySelector('td.call_td>.match_timer')&&clock.getBoundingClientRect().right>row.querySelector('td.score').getBoundingClientRect().right&&Math.abs(window.__intervalWidth-window.__threeScoreWidth)<1&&Math.abs(row.querySelector('td.ls-teams').getBoundingClientRect().width-window.__threeTeamWidth)<1})()&&${scoreContentFits}`);
  await check('Überstehende Pausenuhr bleibt über dem grünen Aktionsverlauf sichtbar',`(()=>{const row=document.querySelector('tr[data-match_id="match-44"]'),green=row.classList.contains('preparation_demand_court');try{row.classList.add('preparation_demand_court');const clock=row.querySelector('.match_timer .timer'),box=clock.getBoundingClientRect();return document.elementFromPoint(box.right-4,box.y+box.height/2)?.closest('.timer')===clock}finally{row.classList.toggle('preparation_demand_court',green)}})()`);
  await check('Vorletzter Satz passt in beiden Dichten ohne höhere Spielzeile',`(()=>{const board=document.querySelector('.leitstand'),comfort=board.classList.contains('comfort');try{return [false,true].every(mode=>{board.classList.toggle('comfort',mode);return ${scoreContentFits}})}finally{board.classList.toggle('comfort',comfort)}})()`);
  await snap('satzpause-vorletzter-satz');
  await metrics(1536,940);
  await check('Auch im schmaleren Fenster passen beide Ergebnisse und die Uhr im vorletzten Satz',scoreContentFits);
  await metrics(1920,940);
  await c.evaluate(`crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:window.__intervalOriginal._id,match:window.__intervalOriginal}})`);
  await c.evaluate(`(()=>{
    window.__nameOriginal=structuredClone(curt.matches.find(match=>match._id==='match-44'));
    const changed=structuredClone(window.__nameOriginal);
    Object.assign(changed.setup.teams[0].players[0],{firstname:'Alexander Maximilian',lastname:'Weber',name:'Alexander Maximilian Weber'});
    Object.assign(changed.setup.teams[0].players[1],{firstname:'Nina Maria',lastname:'Hansen',name:'Nina Maria Hansen'});
    crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:changed._id,match:changed}});
    window.__nameRow=document.querySelector('tr[data-match_id="match-44"]');window.__nameGroup=window.__nameRow.querySelector('.team-one');
    window.__nameMembers=[...window.__nameGroup.querySelectorAll('.player')];
    window.__nameLabels=()=>window.__nameMembers.map(node=>[...node.childNodes].find(child=>child.nodeType===3).nodeValue.replaceAll('\\xa0',' '));
    window.__nameSteps=[['Alexander Maximilian Weber','Nina Maria Hansen'],['Alexander Weber','Nina Maria Hansen'],['Alexander Weber','Nina Hansen'],['A. Weber','Nina Hansen'],['A. Weber','N. Hansen']];
    window.__nameGroup.style.width='1000px';window.__nameGroup.classList.add('ls-name-measuring');
    const range=document.createRange();range.selectNodeContents(window.__nameGroup);
    window.__nameWidths=window.__nameSteps.map(labels=>{labels.forEach((name,index)=>{[...window.__nameMembers[index].childNodes].find(child=>child.nodeType===3).nodeValue=name.replace(' ','\\xa0')});return range.getBoundingClientRect().width});
    window.__nameGroup.classList.remove('ls-name-measuring');
    window.__nameRowHeight=window.__nameRow.getBoundingClientRect().height;
  })()`);
  await until(()=>c.evaluate(`JSON.stringify(window.__nameLabels())===JSON.stringify(window.__nameSteps[0])`));
  await check('Spielernamen bleiben bei ausreichender Breite vollständig ausgeschrieben',`window.__nameMembers.every(node=>!node.title)&&window.__nameRow.getBoundingClientRect().height===window.__nameRowHeight`);
  for(const [index,label] of ['Zweiter Vorname des längeren Namens entfällt zuerst','Danach entfällt der zweite Vorname des anderen Spielers','Erst danach wird der längere Vorname auf Initialen gekürzt','Zuletzt wird auch der andere Vorname auf Initialen gekürzt'].entries()) {
    const step=index+1;
    await c.evaluate(`window.__nameGroup.style.width=Math.ceil((window.__nameWidths[${step-1}]+window.__nameWidths[${step}])/2)+'px'`);
    await until(()=>c.evaluate(`JSON.stringify(window.__nameLabels())===JSON.stringify(window.__nameSteps[${step}])`));
    await check(label,`window.__nameRow.getBoundingClientRect().height===window.__nameRowHeight`);
  }
  await check('Gekürzte Spielernamen zeigen ihre vollständigen Namen per Hover und bleiben vollständig durchsuchbar',`window.__nameMembers.every((node,index)=>node.title===window.__nameSteps[0][index]&&node.getAttribute('aria-label')===window.__nameSteps[0][index])&&curt.matches.find(match=>match._id==='match-44').setup.teams[0].players[0].name==='Alexander Maximilian Weber'`);
  await c.evaluate(`document.querySelector('[data-board-search]').value='Maximilian';document.querySelector('[data-board-search]').dispatchEvent(new Event('input'))`);
  await check('Suche findet auch einen ausgeblendeten zweiten Vornamen',`!window.__nameRow.hidden`);
  await c.evaluate(`document.querySelector('[data-board-search]').value='';document.querySelector('[data-board-search]').dispatchEvent(new Event('input'));cmatch.update_players(curt.matches.find(match=>match._id==='match-44'))`);
  await until(()=>c.evaluate(`JSON.stringify(window.__nameLabels())===JSON.stringify(window.__nameSteps[4])`));
  await check('Native Spielerstatus-Aktualisierungen erhalten Namen, Tooltips und vorhandene Spielerknoten',`window.__nameMembers.every((node,index)=>node.isConnected&&node===window.__nameRow.querySelectorAll('.team-one .player')[index]&&node.title===window.__nameSteps[0][index])`);
  await c.evaluate(`window.__nameGroup.style.width='60px'`);
  await until(()=>c.evaluate(`window.__nameRow.getBoundingClientRect().height>window.__nameRowHeight`));
  await check('Erst nach sämtlichen Kürzungen darf eine weiterhin zu breite Paarung umbrechen',`JSON.stringify(window.__nameLabels())===JSON.stringify(window.__nameSteps[4])&&window.__nameMembers.every(node=>node.title)`);
  await c.evaluate(`window.__nameGroup.style.width='1000px'`);
  await until(()=>c.evaluate(`JSON.stringify(window.__nameLabels())===JSON.stringify(window.__nameSteps[0])`));
  await check('Mehr Platz stellt volle Namen ohne Kürzungstooltip und die bisherige Zeilenhöhe wieder her',`window.__nameMembers.every(node=>!node.title)&&window.__nameRow.getBoundingClientRect().height===window.__nameRowHeight`);
  await c.evaluate(`crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:window.__nameOriginal._id,match:window.__nameOriginal}})`);
  await c.evaluate(`(()=>{
    window.__tabletNameOriginal=structuredClone(curt.matches.find(match=>match._id==='match-46'));
    const changed=structuredClone(window.__tabletNameOriginal);
    Object.assign(changed.setup.tabletoperators[0],{firstname:'Alexander Maximilian',lastname:'Weber',name:'Alexander Maximilian Weber'});
    Object.assign(changed.setup.tabletoperators[1],{firstname:'Nina Maria',lastname:'Hansen',name:'Nina Maria Hansen'});
    crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:changed._id,match:changed}});
    window.__tabletNames=document.querySelector('tr[data-match_id="match-46"] .operator-pair .name');window.__tabletNames.style.width='100px';
  })()`);
  await until(()=>c.evaluate(`window.__tabletNames.querySelectorAll('.pair-member')[0].textContent.startsWith('A.')&&window.__tabletNames.querySelectorAll('.pair-member')[1].textContent.startsWith('N.')`));
  await c.evaluate(`window.__tabletNames.click()`);
  await check('Tablet-Paarungen behalten bei gekürzten Namen den Trenner, vollständige Tooltips und ihren gemeinsamen Check-in',`window.__tabletNames.textContent.includes('/')&&[...window.__tabletNames.querySelectorAll('.pair-member')].every((node,index)=>node.title===window.__nameSteps[0][index]+' · '+window.__tabletNames.dataset.checkInAction)&&window.__writes.some(message=>message.type==='match_participant_check_in'&&message.match_id==='match-46'&&message.participant_ids.length===2&&message.checked_in===true)`);
  await c.evaluate(`(()=>{
    curt.tabletoperator_split_doubles=true;
    const changed=structuredClone(curt.matches.find(match=>match._id==='match-46'));changed.setup.tabletoperators[1].firstname='Marie';changed.setup.tabletoperators[1].name='Marie Hansen';
    crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:changed._id,match:changed}});
    window.__individualOperators=[...document.querySelectorAll('tr[data-match_id="match-46"] .operators > .person .name')];window.__individualOperators[1].click();
  })()`);
  await check('Einzeln aufgerufene Tabletbediener behalten verschiedene Namen und ihren jeweiligen Check-in',`!document.querySelector('tr[data-match_id="match-46"] .operator-pair')&&window.__individualOperators.length===2&&window.__individualOperators[0].dataset.lsFullName==='Alexander Maximilian Weber'&&window.__individualOperators[1].dataset.lsFullName==='Marie Hansen'&&window.__writes.at(-1).participant_id===window.__tabletNameOriginal.setup.tabletoperators[1].btp_id&&!window.__writes.at(-1).participant_ids`);
  await c.evaluate(`curt.tabletoperator_split_doubles=false`);
  await c.evaluate(`crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:window.__tabletNameOriginal._id,match:window.__tabletNameOriginal}})`);
  await c.evaluate(`window.__officialName=document.querySelector('tr[data-match_id="match-45"] .umpire_and_tablet > .person .name');window.__officialName.parentElement.style.width='100px'`);
  await until(()=>c.evaluate(`window.__officialName.textContent.replaceAll('\\xa0',' ')==='S. Weber'`));
  await check('Offiziellennamen werden nur bei echtem Platzmangel gekürzt',`window.__officialName.title==='Sven Weber · '+window.__officialName.dataset.checkInAction`);
  await c.evaluate(`window.__officialName.parentElement.style.width='250px'`);
  await until(()=>c.evaluate(`window.__officialName.textContent.replaceAll('\\xa0',' ')==='Sven Weber'`));
  await check('Zusätzlicher Platz stellt auch bei Offiziellen den vollen Namen wieder her',`window.__officialName.title===window.__officialName.dataset.checkInAction`);
  await c.evaluate(`window.__officialName.parentElement.style.width=''`);
  await c.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  const fieldIconsKeepRowHeight=`(()=>{const board=document.querySelector('.leitstand'),comfort=board.classList.contains('comfort'),probe=document.createElement('style');probe.textContent='.leitstand .match_table .court_number :is(.court_num,.court_history,.court_inactive){display:none!important}';try{return [false,true].every(mode=>{board.classList.toggle('comfort',mode);const rows=[...document.querySelectorAll('.leitstand .match_table tbody > tr')],withIcons=rows.map(row=>row.getBoundingClientRect().height);document.head.append(probe);const withoutIcons=rows.map(row=>row.getBoundingClientRect().height);probe.remove();return withIcons.every((height,index)=>height<=withoutIcons[index]+.01)})}finally{probe.remove();board.classList.toggle('comfort',comfort)}})()`;
  await check('Feldgrafiken erhöhen keine Zeilenhöhe in Kompakt- oder Komfortansicht',fieldIconsKeepRowHeight);
  await check('Freie Durchsage hat ein festes höheres Textfeld ohne zusätzliche Bereitschaftszeile',`(()=>{const field=document.querySelector('#custom_announcement'),style=getComputedStyle(field);return field.offsetHeight===72&&style.resize==='none'&&style.overflowY==='auto'&&!document.querySelector('.announcements_container .local_speech_readiness')&&document.querySelector('#local_announce_btn').disabled&&document.querySelector('#remote_announce_btn').disabled})()`);
  await c.evaluate(`document.querySelector('#custom_announcement').value='Zeile\\n'.repeat(25)`);
  await check('Längerer Durchsagentext scrollt innerhalb der unveränderten Höhe',`(()=>{const field=document.querySelector('#custom_announcement');return field.scrollHeight>field.clientHeight&&field.offsetHeight===72})()`);
  await c.evaluate(`window.__speechFixture.status='queued';document.querySelector('#custom_announcement').value='  Durchsage für Halle eins  ';document.querySelector('#custom_announcement').dispatchEvent(new Event('input'));btsSpeechReadiness.refresh(true)`);
  await check('Beide Wiedergabeknöpfe zeigen den tatsächlichen Vorbereitungsstatus mit Symbol und Hovertext',`['#local_announce_btn','#remote_announce_btn'].every(selector=>{const button=document.querySelector(selector);return button.dataset.speechState==='preparing'&&button.title.includes('Wird vorbereitet')&&button.querySelector('[data-icon=clock]').getBoundingClientRect().width>0})`);
  await click('#local_announce_btn');
  await check('Unfertige lokale Durchsage öffnet die Auswahl ohne voreilig abzuspielen',`document.querySelector('.announcement-playback-menu').open&&!document.querySelector('.announcement-browser-button').hidden&&window.__localAnnouncements.length===0`);
  await snap('durchsage-auswahl');
  await click('.announcement-background-button');
  await check('Hintergrundwarten bereitet den genauen Text vor, schließt den Dialog und wartet mit der Wiedergabe',`window.__speechPrepared.some(parts=>parts[0]==='Durchsage für Halle eins')&&window.__localAnnouncements.length===0&&!document.querySelector('.announcement-playback-menu').open&&!document.querySelector('.announcement-pending').hidden&&document.querySelector('#local_announce_btn').disabled`);
  await c.evaluate(`window.__speechFixture.status='completed'`);
  await until(()=>c.evaluate(`window.__localAnnouncements.length===1`));
  await check('Fertiges Audio startet genau einmal als Serveraudio und schließt die Auswahl',`window.__localAnnouncements[0].speechMode==='server'&&window.__localAnnouncements[0].parts[0]==='Durchsage für Halle eins'&&!document.querySelector('.announcement-playback-menu').open`);
  await c.evaluate(`window.__speechFixture.status='missing';document.querySelector('#custom_announcement').value='Remote Browserdurchsage';document.querySelector('#custom_announcement').dispatchEvent(new Event('input'));btsSpeechReadiness.refresh(true)`);
  await click('#remote_announce_btn');await click('.announcement-browser-button');
  await check('Remote-Auswahl überträgt Browser als Ausgabeart zusammen mit dem unveränderten Text',`window.__writes.filter(message=>message.type==='free_announce').length===1&&window.__writes.some(message=>message.type==='free_announce'&&message.speech_mode==='browser'&&message.text==='Remote Browserdurchsage')`);
  await c.evaluate(`localStorage.setItem('enable_free_announcements','true');crouting.on_change({ctype:'free_announce',tournament_key:'preview',val:{text:'Remote Browserdurchsage',speech_mode:'browser',_announcement_claim_key:'fixture-browser',_announcement_ts:Date.now()}})`);
  await until(()=>c.evaluate(`window.__localAnnouncements.length===2`));
  await check('Das Remote-Ereignis bewahrt die gewählte Ausgabeart bis zur tatsächlichen Wiedergabe',`window.__localAnnouncements[1].speechMode==='browser'&&window.__localAnnouncements[1].parts[0]==='Remote Browserdurchsage'`);
  await c.evaluate(`window.__speechFixture.settings.mode='server';document.querySelector('#custom_announcement').value='Abgebrochene Durchsage';document.querySelector('#custom_announcement').dispatchEvent(new Event('input'));btsSpeechReadiness.refresh(true)`);
  await click('#local_announce_btn');
  await check('Bei deaktiviertem Browser-Fallback wird die Browseroption nicht angeboten',`document.querySelector('.announcement-playback-menu').open&&document.querySelector('.announcement-browser-button').hidden`);
  await click('.announcement-background-button');await click('.announcement-pending-cancel');
  await c.evaluate(`window.__speechFixture.status='completed'`);await delay(1100);
  await check('Abbrechen verhindert eine spätere Wiedergabe auch nach Fertigstellung',`window.__localAnnouncements.length===2&&!document.querySelector('.announcement-playback-menu').open&&!document.querySelector('#local_announce_btn').disabled`);
  await c.evaluate(`window.__speechFixture.status='queued';document.querySelector('#custom_announcement').dispatchEvent(new Event('input'));btsSpeechReadiness.refresh(true)`);
  await click('#remote_announce_btn');
  await c.evaluate(`document.querySelector('#custom_announcement').value='Geänderter Text';document.querySelector('#custom_announcement').dispatchEvent(new Event('input'));window.__speechFixture.status='completed'`);await delay(1100);
  await check('Eine Textänderung verwirft die unbestätigte Remote-Auswahl',`window.__writes.filter(message=>message.type==='free_announce').length===1&&!document.querySelector('.announcement-playback-menu').open`);
  await c.evaluate(`window.__speechFixture.settings.mode='auto';document.querySelector('#custom_announcement').dispatchEvent(new Event('input'));btsSpeechReadiness.refresh(true)`);
  await click('#remote_announce_btn');
  await check('Bereite Remote-Durchsagen starten direkt mit ihrem Text',`window.__writes.filter(message=>message.type==='free_announce').length===2&&window.__writes.filter(message=>message.type==='free_announce')[1].text==='Geänderter Text'&&!document.querySelector('.announcement-playback-menu').open`);
  await click('#announce_emergency_btn');await click('.bts-confirm-cancel');
  await check('Die Evakuierungsschaltfläche löst keine freie Durchsage aus',`window.__writes.filter(message=>message.type==='free_announce').length===2`);
  await c.evaluate(`document.querySelector('#custom_announcement').value='';document.querySelector('#custom_announcement').dispatchEvent(new Event('input'));localStorage.removeItem('enable_free_announcements');btsSpeechReadiness.refresh(true)`);
  await require('./header-status-layout-check')({c,check,click,delay,previews});
  await check('Zwei Tablet-Paarungen bleiben in der kompakten Warteliste vollständig sichtbar',`(()=>{const list=document.querySelector('.unassigned_tableoperators_content');return list.clientHeight>=list.scrollHeight})()`);
  await check('Warteliste richtet Auf/Ab-Pfeile und Entfernen in getrennten festen Spalten aus',`(()=>{const rows=[...document.querySelectorAll('.tabletoperators_table tbody>tr')],up=document.querySelector('.tabletoperator_move_up_button').getBoundingClientRect(),down=document.querySelector('.tabletoperator_move_down_button').getBoundingClientRect(),removals=rows.map(row=>row.querySelector('.tabletoperator_remove_button').getBoundingClientRect().left),input=document.querySelector('.tabletoperator_add_custom_input').getBoundingClientRect(),add=document.querySelector('.tabletoperator_add_custom_button').getBoundingClientRect();return up.right<=down.left&&Math.max(...removals)-Math.min(...removals)<.1&&input.right<add.left&&document.querySelector('[data-board-card="operators"] .operator-count').textContent==='2'&&rows.every(row=>getComputedStyle(row).backgroundColor==='rgba(0, 0, 0, 0)')})()`);
  await c.evaluate(`window.__queuedOperators=curt.tabletoperators;const extra=structuredClone(curt.tabletoperators[1]);extra._id='tablet-3';extra.start_ts=3;curt.tabletoperators=[...curt.tabletoperators,extra];ctabletoperator.render_unassigned(document.querySelector('.unassigned_tableoperators_container'))`);
  await check('Bei mehr als zwei Einträgen bleiben beide Richtungspfeile nebeneinander und alle Einträge erreichbar',`(()=>{const rows=[...document.querySelectorAll('.tabletoperators_table tbody>tr')],middle=rows[1],up=middle.querySelector('.tabletoperator_move_up_button').getBoundingClientRect(),down=middle.querySelector('.tabletoperator_move_down_button').getBoundingClientRect(),list=document.querySelector('.unassigned_tableoperators_content');list.scrollTop=list.scrollHeight;return rows.length===3&&up.right<=down.left&&Math.abs(up.top-down.top)<.1&&rows.every(row=>row.getBoundingClientRect().height<=26)&&rows[2].getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+.5&&document.querySelector('[data-board-card="operators"] .operator-count').textContent==='3'})()`);
  await c.evaluate(`curt.tabletoperators=window.__queuedOperators;ctabletoperator.render_unassigned(document.querySelector('.unassigned_tableoperators_container'))`);
  await click('.tabletoperator_move_down_button');await click('.tabletoperator_move_up_button');await click('.tabletoperator_remove_button[data-tabletoperator_id="tablet-2"]');
  await c.evaluate(`(()=>{const input=document.querySelector('.tabletoperator_add_custom_input');input.value='Probe Name';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await click('.tabletoperator_add_custom_button');
  await check('Kompakte Wartelisten-Aktionen behalten ihre echten Ziele und das Hinzufügen bei',`[['tabletoperator_move_down','tablet-1'],['tabletoperator_move_up','tablet-2'],['tabletoperator_remove','tablet-2']].every(([type,id])=>window.__writes.some(message=>message.type===type&&message.tabletoperator._id===id))&&window.__writes.some(message=>message.type==='tabletoperator_add'&&message.tabletoperator_name==='Probe Name')`);
  await c.evaluate(`document.querySelector('.tabletoperator_add_custom_input').value='';ctabletoperator.render_unassigned(document.querySelector('.unassigned_tableoperators_container'))`);
  await check('Live-Neuaufbau erhält die kompakte Warteliste und ihre Trennung von der Rotation',`document.querySelectorAll('.tabletoperators_table tbody>tr').length===2&&document.querySelectorAll('[data-board-card="operators"] .operator-count').length===1&&document.querySelector('[data-board-card="operators"] .operator-count').textContent==='2'&&document.querySelector('.tabletoperator_move_up_button').parentElement.cellIndex+1===document.querySelector('.tabletoperator_move_down_button').parentElement.cellIndex&&document.querySelector('[data-board-card="rotation"]>.umpire_container')===window.__rotationContainer&&!document.querySelector('[data-board-card="operators"] .umpire_container')`);
  await c.evaluate(`window.__originOperators=structuredClone(curt.tabletoperators);const original=curt.tabletoperators[0];crouting.on_change({ctype:'tabletoperator_removed',tournament_key:'preview',val:{tabletoperator:{...original,court:'CH_4',assigned_match_id:'match-46'}}});crouting.on_change({ctype:'tabletoperator_add',tournament_key:'preview',val:{tabletoperator:{...original,_id:'returned-tablet',match_id:'match-46',played_on_court:null,court:null}}})`);
  await check('Nach zurückgezogenem Nachfolgespiel zeigt die neue Wartelistenzeile weiterhin das ursprüngliche Feld',`(()=>{const row=document.querySelector('[data-tabletoperator_id="returned-tablet"]').closest('tr');return row.querySelector('.court_history')?.textContent==='13'&&curt.tabletoperators.find(entry=>entry._id==='returned-tablet').played_on_court===null&&document.querySelector('[data-board-card="operators"] .operator-count').textContent==='2'})()`);
  await c.evaluate(`const previous=curt.tabletoperators.find(entry=>entry._id==='returned-tablet');crouting.on_change({ctype:'tabletoperator_removed',tournament_key:'preview',val:{tabletoperator:{...previous,court:-1,assigned_match_id:'match-47'}}});crouting.on_change({ctype:'tabletoperator_add',tournament_key:'preview',val:{tabletoperator:{...previous,_id:'returned-again',match_id:'match-47',court:null,assigned_match_id:null}}});curt.tabletoperators=structuredClone(curt.tabletoperators);ctabletoperator.render_unassigned(document.querySelector('.unassigned_tableoperators_container'))`);
  await check('Auch nach erneutem Aufruf und Rückzug bleibt die Herkunft nach vollständigem Neuaufbau erhalten',`(()=>{const row=document.querySelector('[data-tabletoperator_id="returned-again"]').closest('tr');return row.querySelector('.court_history')?.textContent==='13'&&document.querySelectorAll('.tabletoperators_table tbody>tr').length===2})()`);
  await c.evaluate(`curt.tabletoperators=window.__originOperators;ctabletoperator.render_unassigned(document.querySelector('.unassigned_tableoperators_container'))`);
  await c.evaluate(`curt.courts.find(court=>court._id==='CH_4').is_active=false;cleitstand.refreshCounts()`);
  await check('Gesperrte Felder zählen nicht als frei',`document.querySelector('[data-field-counts]').textContent.includes('1 freie Felder')`);
  await c.evaluate(`curt.courts.find(court=>court._id==='CH_4').is_active=true;cleitstand.refreshCounts();window.__prepRow=document.querySelector('tr[data-match_id="match-45"]');window.__prepClass=window.__prepRow.className;window.__prepRow.classList.remove('highlight_6')`);
  await check('Vorbereitungstimer ohne Hallenfarbe bleibt schwarz mit weißen Ziffern',`(()=>{const style=getComputedStyle(window.__prepRow.querySelector('.timer'));return style.color==='rgb(255, 255, 255)'&&style.backgroundColor==='rgb(17, 17, 17)'})()`);
  await c.evaluate(`window.__prepRow.className=window.__prepClass`);
  await check('Timer verwenden beim ersten Laden Siebensegmentschrift, Uhrsymbol und die passende Hintergrundfarbe',`(()=>{const prepared=document.querySelector('tr[data-match_id="match-45"] .timer');const field=document.querySelector('tr[data-match_id="match-41"] .timer');const pause=document.querySelector('tr[data-match_id="match-48"] .player .timer');return [prepared,field,pause].every(node=>node?.querySelector('.ico')&&getComputedStyle(node.querySelector('.timer-value')).fontFamily.includes('BTS Segment'))&&getComputedStyle(field).backgroundColor==='rgb(17, 17, 17)'&&getComputedStyle(pause).backgroundColor==='rgb(175, 69, 62)'})()`);
  await c.evaluate(`(()=>{
    const now=Date.now(),setup={match_id:'timer-qa',is_match:true,is_doubles:false,counting:'3x21',scoring_format:calc.scoring_format_from_counting('3x21'),teams:[{players:['Alice Example']},{players:['Bob Example']}],warmup:'call-down',warmup_start:180,warmup_ready:120,called_timestamp:now-140000};
    const presses=[{type:'pick_side',timestamp:now-32000,team1_left:true},{type:'love-all',timestamp:now-31000}];for(let point=1;point<=11;point++)presses.push({type:'score',timestamp:now-31000+point*1000,side:'left'});
    const states=[cmatch._extract_match_timer_state({setup,presses:[]}),cmatch._extract_match_timer_state({setup,presses}),{settings:{negative_timers:false},timer:{start:now-300000,upwards:true}}];
    const originalClock=curt.test_clock;curt.test_clock={mode:'fixed',fixed_ts:now};const table=document.createElement('table');table.className='match_table';document.querySelector('.leitstand').append(table);const body=table.createTBody();
    const nodes=states.map((state,index)=>{const row=body.insertRow();if(index===2)row.className='ls-preparation highlight_6';const cell=row.insertCell();cell.className='match_timer';cmatch.create_timer(state,cell,'#cccccc','#ff0000');return cell.querySelector('.timer');});window.__timerQa={now,originalClock,table,nodes,states};
  })()`);
  await check('Einspielzeit und Pause verwenden bei gleicher Restzeit ihre unterschiedlichen Feld-Warnschwellen',`(()=>{const [warmup,pause,preparation]=window.__timerQa.nodes;return warmup.classList.contains('timer_exigent')&&getComputedStyle(warmup).color==='rgb(255, 0, 0)'&&!pause.classList.contains('timer_exigent')&&getComputedStyle(pause).color==='rgb(255, 255, 255)'&&!preparation.classList.contains('timer_exigent')&&getComputedStyle(preparation).color==='rgb(197, 107, 255)'})()`);
  await c.evaluate(`curt.test_clock.fixed_ts=window.__timerQa.now+20000`);await delay(1100);
  await check('Pausentimer wechselt beim Feld-Warnzeitpunkt live auf rote Ziffern und Uhrsymbol',`window.__timerQa.nodes.slice(0,2).every(node=>node.classList.contains('timer_exigent')&&getComputedStyle(node).color==='rgb(255, 0, 0)'&&getComputedStyle(node.querySelector('.ico')).color==='rgb(255, 0, 0)'&&node.querySelector('.timer-value').textContent==='0:20')`);
  await c.evaluate(`window.__timerQa.clockIcons=window.__timerQa.nodes.map(node=>node.querySelector('.ico'));curt.test_clock.fixed_ts=window.__timerQa.now+40000`);await delay(1100);
  await check('Timer bleibt genau bei 0:00 rot und pulsiert erst nach Ablauf',`window.__timerQa.nodes.slice(0,2).every((node,index)=>node.classList.contains('timer_exigent')&&!node.classList.contains('timer_overdue')&&getComputedStyle(node).color==='rgb(255, 0, 0)'&&node.querySelector('.timer-value').textContent==='0:00'&&node.querySelector('.ico')===window.__timerQa.clockIcons[index]&&node.querySelector('.ico').getAnimations().length===0)`);
  await c.evaluate(`curt.test_clock.fixed_ts=window.__timerQa.now+52000`);await delay(1100);
  await check('Überzogene Timer bleiben wie am Feld rot und zeigen die negative Restzeit',`window.__timerQa.nodes.slice(0,2).every(node=>node.classList.contains('timer_exigent')&&getComputedStyle(node).color==='rgb(255, 0, 0)'&&node.querySelector('.timer-value').textContent==='-0:12')`);
  await check('Nur das überzogene Uhrsymbol pulsiert durch seine Deckkraft ohne Strichstärken-, Positions- oder Größenwechsel',`window.__timerQa.nodes.slice(0,2).every((node,index)=>{const icon=node.querySelector('.ico'),animation=icon.getAnimations()[0];if(icon!==window.__timerQa.clockIcons[index]||!animation||!node.classList.contains('timer_overdue'))return false;animation.pause();animation.currentTime=0;const bright=parseFloat(getComputedStyle(icon).opacity),stroke=getComputedStyle(icon).strokeWidth,before=icon.getBoundingClientRect();animation.currentTime=600;const dim=parseFloat(getComputedStyle(icon).opacity),sameStroke=stroke===getComputedStyle(icon).strokeWidth,after=icon.getBoundingClientRect();animation.play();return bright>dim*1.5&&sameStroke&&before.width===after.width&&before.height===after.height&&before.left===after.left&&node.querySelector('.timer-value').getAnimations().length===0})`);
  await c.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await check('Reduzierte Bewegung zeigt das überzogene Uhrsymbol dauerhaft kräftiger statt pulsierend',`window.__timerQa.nodes.slice(0,2).every(node=>{const icon=node.querySelector('.ico');return icon.getAnimations().length===0&&parseFloat(getComputedStyle(icon).strokeWidth)===3.2})`);
  await c.call('Emulation.setEmulatedMedia',{features:[]});
  await c.evaluate(`curt.test_clock.fixed_ts=window.__timerQa.now-30000`);await delay(1100);
  await check('Zurückgesetzte Timer verlassen den Warnzustand und behalten die Siebensegmentdarstellung',`window.__timerQa.nodes.slice(0,2).every(node=>!node.classList.contains('timer_exigent')&&!node.classList.contains('timer_overdue')&&node.querySelector('.ico').getAnimations().length===0&&getComputedStyle(node).color==='rgb(255, 255, 255)'&&getComputedStyle(node.querySelector('.timer-value')).fontFamily.includes('BTS Segment'))`);
  await c.evaluate(`curt.test_clock=window.__timerQa.originalClock;window.__timerQa.table.remove();delete window.__timerQa`);
  await c.evaluate(`(async()=>{
    const original=structuredClone(curt.matches.find(match=>match._id==='match-41')),positions=[];
    for(const points of [[],[[0,0]]]){
      const changed=structuredClone(original);changed.network_score=points;
      crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:changed._id,match:changed}});
      // Use a probe without the native clock's independent tick overwriting
      // manual fitting values now that score updates preserve live timers.
      const live=document.querySelector('tr[data-match_id="match-41"] .match_timer .timer');live.replaceWith(live.cloneNode(true));
      for(const time of ['7:37','-7:37','12:23','-12:23','123:45','-123:45','1234:56','-1234:56','1:23:45','-1:23:45','-10:10','-20:20','9:59','10:00','-10:00','20:20','9:59','-20:06:25','-20:27:53','-2000:00','7:37']){
        const row=document.querySelector('tr[data-match_id="match-41"]'),node=row.querySelector('.match_timer .timer');cleitstand.timerDisplay(node,time);
        await new Promise(resolve=>requestAnimationFrame(resolve));
        const box=node.getBoundingClientRect(),icon=node.querySelector('.ico').getBoundingClientRect(),digits=node.querySelector('.timer-digits').getBoundingClientRect();
        positions.push({time,score:row.querySelector('.match_score').textContent,left:box.left,top:box.top,width:box.width,height:box.height,iconLeft:icon.left,digitsLeft:digits.left,text:node.querySelector('.timer-value').textContent,font:parseFloat(getComputedStyle(node.querySelector('.timer-digits')).fontSize),inset:node.querySelector('.timer-value').style.getPropertyValue('--timer-leading-inset'),unsignedWide:node.querySelector('.timer-value').classList.contains('timer-positive-long'),compactSign:!!node.querySelector('.timer-value').style.getPropertyValue('--timer-sign-width'),signWidth:node.querySelector('.timer-sign').getBoundingClientRect().width,inkGap:time.startsWith('-')?(${timerInkGap})(node):null,fits:(${timerFits})(node)});
      }
    }
    crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:original._id,match:original}});window.__timerPositions=positions;
  })()`);
  await check('Uhr bleibt ohne Spielstand und bei 0:0 an derselben Position ohne zusätzliche Zeilenhöhe',`(()=>{const positions=window.__timerPositions,half=positions.length/2;return positions.slice(0,half).every((p,index)=>{const zero=positions[index+half];return p.score===''&&zero.score==='0:0'&&Math.abs(p.left-zero.left)<.1&&Math.abs(p.top-zero.top)<.1&&Math.abs(p.height-zero.height)<.1})})()`);
  await check('Zusätzliche Stellen und führende Einsen behalten die Timerbreite und die Position des Uhrsymbols',`(()=>{const positions=window.__timerPositions,normal=positions.filter(p=>!p.inset&&!p.unsignedWide&&!p.compactSign);return ['left','iconLeft','width','height'].every(key=>Math.max(...positions.map(p=>p[key]))-Math.min(...positions.map(p=>p[key]))<.1)&&Math.max(...normal.map(p=>p.digitsLeft))-Math.min(...normal.map(p=>p.digitsLeft))<.1&&positions.every(p=>p.text===p.time)})()`);
  await check('Eine führende Eins nutzt ihren Leerraum für größere Ziffern mit sichtbarem Abstand zum Minus',`(()=>{const positions=window.__timerPositions,one=positions.find(p=>p.time==='-10:10'),two=positions.find(p=>p.time==='-20:20');return !!one.inset&&!two.inset&&one.font>two.font+1&&one.width===two.width&&one.digitsLeft<two.digitsLeft&&positions.filter(p=>p.time.startsWith('-1')).every(p=>p.inkGap>1)})()`);
  await check('Bei langen negativen Zeiten schrumpft der Minusbereich mit der Schrift und gibt Platz für die Ziffern frei',`(()=>{const positions=window.__timerPositions,short=positions.find(p=>p.time==='-7:37'),long=positions.find(p=>p.time==='-20:20'),hours=positions.find(p=>p.time==='-20:06:25'),half=positions.length/2,restored=positions[half-1];return !short.compactSign&&long.compactSign&&hours.compactSign&&long.signWidth<short.signWidth&&hours.signWidth<long.signWidth&&Math.abs(long.signWidth/long.font-hours.signWidth/hours.font)<.01&&positions.filter(p=>p.compactSign).every(p=>p.inkGap>.5)&&!restored.compactSign&&restored.signWidth===short.signWidth})()`);
  await check('Positive Zeiten ab 10:00 nutzen den Minusplatz und geben ihn bei negativen oder kurzen Werten wieder frei',`(()=>{const positions=window.__timerPositions,short=positions.filter(p=>p.time==='9:59'),positive=positions.find(p=>p.time==='10:00'),negative=positions.find(p=>p.time==='-10:00'),long=positions.find(p=>p.time==='20:20'),signed=positions.find(p=>p.time==='-20:20'),hours=positions.find(p=>p.time==='1:23:45');return short.every(p=>!p.unsignedWide&&p.signWidth>0)&&positive.unsignedWide&&positive.signWidth===0&&!negative.unsignedWide&&negative.signWidth>0&&long.unsignedWide&&long.signWidth===0&&long.font>signed.font+1&&positive.font>negative.font&&hours.unsignedWide&&hours.signWidth===0})()`);
  await check('Lange Minuten- und Stundenwerte passen durch kleinere Schrift vollständig in das reservierte Format -n:nn',`(()=>{const positions=window.__timerPositions,half=positions.length/2;return positions.every(p=>p.fits)&&positions[3].font<positions[0].font&&positions[2].font>positions[3].font&&positions[4].font<positions[2].font&&positions[6].font<positions[4].font&&positions[8].font<positions[0].font&&positions[half].font===positions[0].font})()`);
  await check('Zuweisen und Ergebnisbestätigung behalten ihre Knopfbreite und vier Pixel Abstand zum Tabellenrand',`document.querySelector('.ls-empty .call_td button').offsetWidth===104&&document.querySelector('.match_confirm_button').offsetWidth===104&&['.ls-empty .call_td button','.match_confirm_button'].every(selector=>{const button=document.querySelector(selector),cell=button.closest('td');return Math.abs(cell.getBoundingClientRect().right-button.getBoundingClientRect().right-4)<.1})`);
  console.log('Dichte '+JSON.stringify(await c.evaluate(`({cards:[...document.querySelectorAll('.control-card')].map(card=>card.offsetHeight),rows:[...document.querySelectorAll('.courts_container tbody tr')].map(row=>row.offsetHeight),prepared:[45,46].map(number=>document.querySelector('tr[data-match_id="match-'+number+'"]').getBoundingClientRect().bottom),innerHeight,body:document.documentElement.scrollWidth,table:document.querySelector('.courts_container').scrollWidth,width:document.querySelector('.courts_container').clientWidth})`)));
  await check('Full HD behält die ersten beiden Vorbereitungsspiele sichtbar',`[45,46].every(number=>document.querySelector('tr[data-match_id="match-'+number+'"]').getBoundingClientRect().bottom<=innerHeight)`);
  await check('Einheitliche Spielstände und zehn Spalten je Spielzeile',`[...document.querySelectorAll('.courts_container tbody tr[data-match_id]')].every(row=>row.cells.length===10)&&new Set([...document.querySelectorAll('.courts_container .ls-scoreline')].map(node=>getComputedStyle(node).fontSize)).size===1`);
  await check('Plan, Disziplin und Runde haben eigene Spalten mit den richtigen Werten',`[...document.querySelectorAll('.leitstand .match_table[data-leitstand-head]')].every(table=>JSON.stringify([...table.tHead.rows[0].cells].slice(3,table.classList.contains('ls-finished-table')?8:6).map(cell=>cell.textContent))===JSON.stringify(table.classList.contains('ls-finished-table')?['Plan','Beginn','Ende','Disziplin','Runde']:['Plan','Disziplin','Runde']))&&[...document.querySelectorAll('.leitstand tr.ls-match')].every(row=>{const setup=curt.matches.find(match=>match._id===row.dataset.match_id).setup;return row.cells.length===(row.closest('.finished_container')?11:10)&&row.querySelector('.match_properties').firstChild?.textContent===setup.scheduled_time_str&&row.querySelector('.match_discipline').textContent===setup.event_name&&row.querySelector('.match_round').textContent===setup.match_name})`);
  await check('Ortsauswahl und Audio verwenden die bestehenden unabhängigen Schalter',`document.querySelectorAll('.device-location-table tbody tr').length===2&&document.querySelectorAll('.device-location-table input').length===4&&!!document.getElementById('show_location_courts_CH')&&!!document.getElementById('enable_announcement_calls_CH')`);
  await c.evaluate(`window.__scoreRow=document.querySelector('tr[data-match_id="match-44"]');window.__scoreNode=window.__scoreRow.querySelector('.match_score');window.__otherRow=document.querySelector('tr[data-match_id="match-43"]');crouting.on_change({ctype:'score',tournament_key:'preview',val:{match_id:'match-44',network_score:[[9,9]],presses:[],shuttle_count:4,now_on_court:true,court_id:'CH_1'}})`);
  await check('Live-Punkt aktualisiert Ergebnis ohne Zeilen oder Nachbarspiel zu ersetzen',`document.querySelector('tr[data-match_id="match-44"]')===window.__scoreRow&&document.querySelector('tr[data-match_id="match-43"]')===window.__otherRow&&window.__scoreRow.querySelector('.match_score')===window.__scoreNode&&window.__scoreNode.textContent==='9:9'&&window.__scoreNode.querySelector('.score-colon').textContent===':'&&cmatch.count_match_score_targets(curt.matches.find(match=>match._id==='match-44'))===1&&cmatch.count_match_timer_targets('match-44')===1`);
  await c.evaluate(`crouting.on_change({ctype:'score',tournament_key:'preview',val:{match_id:'match-44',network_score:[[21,15],[21,18]],presses:[],now_on_court:true,court_id:'CH_1'}})`);
  await check('Letzter Punkt markiert sofort den grünen Nachfolgerbedarf ohne neue Serverdiagnose',`window.__scoreRow.classList.contains('preparation_demand_court')&&getComputedStyle(window.__scoreRow).getPropertyValue('--status-edge').trim()==='#2f6638'&&getComputedStyle(window.__scoreRow.querySelector('.call_td')).backgroundImage.includes('linear-gradient')&&!!window.__scoreRow.querySelector('.match_confirm_button')`);
  await c.evaluate(`crouting.on_change({ctype:'score',tournament_key:'preview',val:{match_id:'match-44',network_score:[[9,9]],presses:[],now_on_court:true,court_id:'CH_1'}})`);
  await check('Korrigierter letzter Punkt entfernt den beendeten Zustand und dessen grüne Markierung',`!window.__scoreRow.classList.contains('preparation_demand_court')&&!window.__scoreRow.querySelector('.match_confirm_button')&&window.__scoreRow===document.querySelector('tr[data-match_id="match-44"]')`);
  await c.evaluate(`const updated=structuredClone(curt.matches.find(match=>match._id==='match-44'));Object.assign(updated.setup,{scheduled_time_str:'9:05',event_name:'MX U17',match_name:'HF'});crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:updated._id,match:updated}})`);
  await check('Live-Änderungen aktualisieren die drei Metadatenspalten ohne zusätzliche Zellen',`(()=>{const row=document.querySelector('tr[data-match_id="match-44"]');return row===window.__scoreRow&&row.cells.length===10&&row.querySelector('.match_properties').firstChild?.textContent==='9:05'&&row.querySelector('.match_discipline').textContent==='MX U17'&&row.querySelector('.match_round').textContent==='HF'})()`);
  await check('Zentrierte Uhrzeiten bleiben vollständig sichtbar und richten ihre Doppelpunkte in beiden Dichten aus',`(()=>{const board=document.querySelector('.leitstand'),comfort=board.classList.contains('comfort');try{return [false,true].every(mode=>{board.classList.toggle('comfort',mode);const positions=[...document.querySelectorAll('.courts_container .ls-time-colon')].map(node=>node.getBoundingClientRect().left);return document.querySelector('tr[data-match_id="match-44"] .ls-time-hours').textContent==='9'&&positions.length>1&&Math.max(...positions)-Math.min(...positions)<.1&&[...document.querySelectorAll('.courts_container .ls-scheduled-time')].every(clock=>{const box=clock.getBoundingClientRect(),cell=clock.parentElement.getBoundingClientRect(),style=getComputedStyle(clock.parentElement);return box.left>=cell.left+parseFloat(style.paddingLeft)-.1&&box.right<=cell.right-parseFloat(style.paddingRight)+.1})})}finally{board.classList.toggle('comfort',comfort)}})()`);
  await click('tr[data-match_id="match-37"] .match_confirm_button');
  await check('Ergebnisbestätigung sendet Spiel und richtiges Feld',`window.__writes.some(message=>message.type==='confirm_match_finished'&&message.match_id==='match-37'&&message.court_id==='CH_2')`);
  await c.evaluate(`const changed=structuredClone(curt.matches.find(match=>match._id==='match-37'));changed.team1_won=true;changed.btp_winner=1;changed.setup.state='finished';changed.setup.now_on_court=false;crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:changed._id,match:changed}})`);
  await check('Bestätigtes Spiel zieht in Ergebnisse um und gibt genau sein Feld frei',`document.querySelector('.finished_container tr[data-match_id="match-37"]').cells.length===11&&document.querySelector('.finished_container tr[data-match_id="match-37"] .match_discipline').textContent==='MX U19'&&document.querySelector('tr[data-court_id="CH_2"]').classList.contains('ls-empty')&&document.querySelector('tr[data-court_id="CH_2"]').cells.length===4&&[...document.querySelector('tr[data-court_id="CH_2"]').cells].reduce((sum,cell)=>sum+cell.colSpan,0)===10&&!document.querySelector('tr[data-court_id="CH_2"]').dataset.match_id&&document.querySelector('tr[data-court_id="CH_1"]').dataset.match_id==='match-44'`);
  await check('Feld bleibt nach der Ergebnisbestätigung rechts grün bis zum nächsten Aufruf',`(()=>{const row=document.querySelector('tr[data-court_id="CH_2"]');return row.classList.contains('preparation_demand_court')&&getComputedStyle(row.querySelector('.call_td')).backgroundImage.includes('linear-gradient')&&!document.querySelector('.finished_container tr[data-match_id="match-37"]').classList.contains('preparation_demand_court')})()`);
  await c.evaluate(`const successor=structuredClone(curt.matches.find(match=>match._id==='match-52'));Object.assign(successor.setup,{state:'oncourt',now_on_court:true,court_id:'CH_2',location_id:'CH',called_timestamp:Date.now(),highlight:0});successor.network_score=[[0,0]];crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:successor._id,match:successor}})`);
  await check('Neuer Feldaufruf entfernt die grüne Markierung des Vorgängers am selben Feld',`(()=>{const row=document.querySelector('tr[data-court_id="CH_2"]');return row.dataset.match_id==='match-52'&&!row.classList.contains('ls-empty')&&!row.classList.contains('preparation_demand_court')&&getComputedStyle(row.querySelector('.call_td')).backgroundImage==='none'})()`);
  await click('tr[data-match_id="match-46"] .operator-pair .name');
  await check('Tablet-Paarung sendet einen gemeinsamen Check-in',`window.__writes.some(message=>message.type==='match_participant_check_in'&&message.match_id==='match-46'&&message.participant_ids.length===2&&message.checked_in===true)`);
  await click('tr[data-match_id="match-45"] .player.not_checked_in');
  await check('Einzelner Spieler-Check-in bleibt getrennt erreichbar',`window.__writes.some(message=>message.type==='match_player_check_in'&&message.match_id==='match-45'&&message.checked_in===true)`);
  await check('Die vier Teilaktionen behalten Namen, Zustände und individuelle Servereinstellungen', `(()=>{
   const controls=[...document.querySelectorAll('.automation_controls_panel [data-variant=compact-toggle]')];
   const expected=['official_rotation_mode','call_preparation_matches_automatically_enabled','call_next_possible_scheduled_match_in_preparation','tabletoperator_enabled'];
   if(controls.length!==expected.length)return false;
   return controls.every((button,index)=>{
    const from=window.__writes.length,active=button.getAttribute('aria-pressed')==='true';
    button.click();
    return window.__writes.slice(from).some(message=>message.type==='tournament_edit_prop'&&message.field===expected[index]&&
     (index===0 ? typeof message.value==='string' : message.value===!active));
   });
  })()`);
  await click('.automation_center_toggle');
  await check('Automatik nutzt die vorhandene serverseitige Steuerung',`window.__writes.some(message=>JSON.stringify(message).includes('automation_enabled'))`);
  await click('.ls-location-row[data-court-group="CH"] button');
  await check('Hallenfilter blendet nur die gewählten Orte aus; Audioschalter bleiben unabhängig',`[...document.querySelectorAll('.courts_container .court_row')].every(row=>row.classList.contains('do_not_show'))&&document.querySelector('.ls-location-row[data-court-group="CH"] button').getAttribute('aria-expanded')==='false'&&document.querySelector('.ls-location-row').getBoundingClientRect().height>0&&document.getElementById('enable_announcement_calls_CH').checked===false`);
  await click('.ls-location-row[data-court-group="CH"] button');
  await c.evaluate(`document.querySelector('[data-board-search]').value='Mia';document.querySelector('[data-board-search]').dispatchEvent(new Event('input',{bubbles:true}))`);
  await check('Suche filtert die Spielzeilen',`document.querySelector('.courts_container tbody tr[hidden]')&&document.querySelector('.courts_container tbody tr:not([hidden])')`);
  await c.evaluate(`document.querySelector('[data-board-search]').value='';document.querySelector('[data-board-search]').dispatchEvent(new Event('input',{bubbles:true}))`);
  await click('tr[data-match_id="match-45"] .ls-match-open');
  await check('Drei-Punkte-Knopf öffnet den bestehenden Editor mit vier Reitern',`document.querySelector('.match_edit_dialog .ls-dialog-tabs').children.length===4&&!!document.querySelector('.match_edit_dialog input[name="match_num"]')`);
  await c.evaluate(`document.querySelector('.match_edit_dialog input[name="match_num"]').value='145'`);
  await click('#ls-match-tab-3');
  await check('Rohdaten stehen im gleichen Dialog bereit',`document.querySelector('.ls-raw-panel pre').textContent.includes('match-45')&&!document.querySelector('.ls-raw-panel').hidden`);
  await click('#ls-match-tab-1');
  await check('Reiterwechsel erhält die Formulareingaben',`document.querySelector('.match_edit_dialog input[name="match_num"]').value==='145'`);
  await click('#ls-match-tab-2');
  await until(()=>c.evaluate(`!!document.querySelector('.ls-sheet-panel svg')`),15000);
  await check('Bestehender Schiedsrichterzettel rendert im selben Dialog',`!!document.querySelector('.ls-sheet-panel .single_scoresheet')&&document.querySelectorAll('.match_edit_dialog .dialog-actions .match_scoresheet_buttons button').length===2`);
  await check('Der Spiel-Dialog zeigt einen Schließenknopf auch außerhalb des Bearbeiten-Reiters',`!!document.querySelector('.match_edit_dialog .ls-dialog-close')&&document.querySelector('.match_edit_dialog .ls-dialog-close').getClientRects().length>0&&![...document.querySelector('.match_edit_dialog').childNodes].some(node=>node.nodeType===3&&node.textContent.includes('[object Object]'))`);
  await snap('spiel-dialog');
  await click('.match_edit_dialog .ls-dialog-close');
  await check('Dialogschließen gibt den Fokus an das richtige Spiel zurück',`!document.querySelector('.match_edit_dialog')&&document.activeElement.matches('tr[data-match_id="match-45"] .ls-match-open')`);
  await click('tr[data-match_id="match-51"] .ls-match-open');
  await check('Unvollständige Teams sperren nur den Schiedsrichterzettel',`document.querySelector('#ls-match-tab-2').disabled&&!document.querySelector('#ls-match-tab-3').disabled`);
  await click('.match_edit_dialog .ls-dialog-close');
  await c.evaluate(`document.querySelector('#custom_announcement').value='Erhaltene Durchsage'`);
  await click('.board-toolbar-actions [data-action="layout-edit"]');
  await nativeDrag('[data-board-card="operators"] h2','[data-board-card="device"]');
  assert.deepEqual((await arrangement()).top,['device','announcement','operators','automation','rotation','tablets','logs']);
  await nativeDrag('[data-board-card="automation"] h2','[data-card-zone="sidebar"]');
  assert.deepEqual((await arrangement()).sidebar,['automation']);
  await nativeDrag('[data-board-card="device"] h2','[data-board-card="automation"]');
  assert.deepEqual(await arrangement(),{top:['automation','announcement','operators','rotation','tablets','logs'],sidebar:['device']});
  await check('Kacheln lassen sich exakt tauschen und zwischen oberer Reihe und Sidebar verschieben',`document.querySelector('[data-card-zone="sidebar"] [data-board-card="device"]')&&document.querySelector('#custom_announcement').value==='Erhaltene Durchsage'&&!document.querySelector('#drag-field-dock')`);
  await nativeDrag('[data-board-card="rotation"] h2','[data-board-card="device"]',{side:'bottom'});
  assert.deepEqual(await arrangement(),{top:['automation','announcement','operators','tablets','logs'],sidebar:['device','rotation']});
  await check('Rotation lässt sich mit erhaltener Offiziellenliste eigenständig in die Sidebar ziehen',`document.querySelector('[data-card-zone="sidebar"] [data-board-card="rotation"] .umpire_container')===window.__rotationContainer&&document.querySelectorAll('[data-board-card="rotation"] .official_card_skin').length===4`);
  await check('Auch in der Sidebar bleiben die beiden nächsten Rollen nebeneinander',rotationColumnsFit);
  await c.evaluate(`(async()=>{
    // Keep the live fixture timer running independently of the measurement values.
    const source=document.querySelector('[data-board-card="rotation"] .official_card_timer .timer').closest('.official_card_frame'),card=source.cloneNode(true);card.removeAttribute('data-official-id');source.after(card);
    const node=card.querySelector('.timer'),time=node.querySelector('.timer-value'),digits=node.querySelector('.timer-digits'),icon=node.querySelector('.ico');
    const settled=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    cleitstand.timerDisplay(node,'-0:00');await settled();
    const snapshot=()=>({width:node.getBoundingClientRect().width,height:node.getBoundingClientRect().height,cardHeight:card.getBoundingClientRect().height,font:parseFloat(getComputedStyle(digits).fontSize),fits:(${timerFits})(node),text:time.textContent,sameIcon:node.querySelector('.ico')===icon});
    const baseline=snapshot();cleitstand.timerDisplay(node,'-123:45');await settled();const long=snapshot();
    cleitstand.timerDisplay(node,'-0:00');node.style.maxWidth='58px';await settled();const narrow=snapshot();
    node.style.removeProperty('max-width');await settled();const restored=snapshot();
    time.style.fontFamily='monospace';cleitstand.timerDisplay(node,'-10:10');await settled();const fallback=snapshot();card.remove();
    window.__timerFit={baseline,long,narrow,restored,fallback};
  })()`);
  await check('Lange Rotationszeiten passen vollständig in dieselbe Timerfläche und erhöhen keine Kartenzeile',`(()=>{const {baseline,long}=window.__timerFit;return baseline.fits&&long.fits&&long.text==='-123:45'&&long.font<baseline.font&&Math.abs(long.width-baseline.width)<.1&&long.height===baseline.height&&long.cardHeight===baseline.cardHeight&&long.sameIcon})()`);
  await check('Schmaler Platz reduziert die Schrift automatisch und stellt sie bei mehr Platz wieder her',`(()=>{const {baseline,narrow,restored}=window.__timerFit;return narrow.fits&&restored.fits&&narrow.font<restored.font&&Math.abs(restored.font-baseline.font)<.1&&narrow.height===baseline.height&&narrow.cardHeight===baseline.cardHeight&&narrow.sameIcon&&restored.sameIcon})()`);
  await check('Auch eine Ersatzschrift wird nach ihrer tatsächlichen Breite ohne abgeschnittene Zeichen eingepasst',`window.__timerFit.fallback.fits&&window.__timerFit.fallback.text==='-10:10'&&window.__timerFit.fallback.sameIcon`);
  await click('[data-layout-editor] [data-action="layout-edit"]');
  await check('Fertiges Layout wird im produktiven Browserschlüssel gespeichert',`JSON.parse(localStorage.getItem('bts-admin-card-layout-v1')).sidebar[0]==='device'`);
  await c.evaluate(`window.__rotationSidebarWrites=window.__writes.length`);
  await nativeDrag('[data-official-id="official-4"] .official_card_name','[data-rotation-section="unavailable"] .official_card_drop_terminal',{
   settle:160,cancel:true,
   verify:async point=>{
    await check('Wachsende Dropzonen bleiben auch in der Sidebar unter dem Mauszeiger erreichbar',`(()=>{const card=document.querySelector('[data-card-zone="sidebar"] [data-board-card="rotation"]'),target=card.querySelector('[data-rotation-section="unavailable"] .official_card_drop_terminal');return target.classList.contains('official_card_drop_hover_expand')&&target.getBoundingClientRect().height===32&&target.contains(document.elementFromPoint(${point.x},${point.y}))})()`);
    const clip=await c.evaluate(`(()=>{const r=document.querySelector('[data-card-zone="sidebar"] [data-board-card="rotation"]').getBoundingClientRect();return{x:r.left+scrollX,y:r.top+scrollY,width:r.width,height:r.height,scale:1}})()`);
    const shot=await c.call('Page.captureScreenshot',{format:'png',clip});fs.writeFileSync(path.join(previews,'rotation-dropzonen.png'),Buffer.from(shot.data,'base64'));
   },
  });
  await delay(160);
  await check('Abbruch in der Sidebar erhält Offizielle und Anordnung ohne Schreibaktion',`window.__writes.length===window.__rotationSidebarWrites&&!document.querySelector('.official_rotation_compact.bts-drag-active,.official_rotation_compact .official_card_drop_hover_expand')&&document.querySelectorAll('[data-card-zone="sidebar"] [data-board-card="rotation"] .official_card_skin').length===4`);
  await snap('sidebar');
  await metrics(1920,400);
  await c.evaluate(`document.querySelector('tr[data-match_id="match-45"]').scrollIntoView({block:'center'})`);
  await nativeDrag('tr[data-match_id="match-45"] .match_num','#drag-field-dock [data-court_id="CH_13"]',{
   verify:()=>check('Spielziehen ergänzt weiter erreichbare freie Felder, wenn Feldzeilen außerhalb des Bildes liegen',`${dockShown}&&!!document.querySelector('#drag-field-dock [data-court_id="CH_13"]')`)
  });
  await check('Ablegen sendet die echte Feldzuweisung für das gewählte Spiel',`window.__writes.some(message=>message.type==='match_call_on_court'&&message.match_id==='match-45'&&message.court_id==='CH_13')`);
  await open(1600,1050);
  await check('Seitenneuladen stellt die persönliche Kachelanordnung einschließlich Rotation wieder her',`document.querySelector('[data-card-zone="sidebar"] [data-board-card="device"]')&&document.querySelector('[data-card-zone="sidebar"] [data-board-card="rotation"] .umpire_container')&&!document.querySelector('.board-sidebar').hidden`);
  await metrics(1536,750);
  await check('Ansicht bei 125 Prozent Full-HD-Zoom bleibt ohne horizontalen Seitenüberlauf',`document.documentElement.scrollWidth<=innerWidth`);
  await check('Feldgrafiken erhalten die Zeilenhöhen auch bei 125 Prozent Full-HD-Zoom',fieldIconsKeepRowHeight);
  await metrics(390,844);await c.evaluate(`window.scrollTo(0,0)`);
  await check('Mobile Ansicht bleibt ohne horizontalen Seitenüberlauf',`document.documentElement.scrollWidth<=innerWidth&&document.querySelector('.board-sidebar').getBoundingClientRect().bottom<=document.querySelector('.board-games').getBoundingClientRect().top`);
  await check('Mobiles Fenster erhält die getrennten Rollenspalten in der Rotationskachel',rotationColumnsFit);
  await c.evaluate(`window.__rotationMobileWrites=window.__writes.length`);
  await nativeDrag('[data-official-id="official-4"] .official_card_name','[data-rotation-section="unavailable"] .official_card_drop_terminal',{
   settle:160,cancel:true,
   verify:point=>check('In der schmalen Ansicht wachsen Dropzonen ohne Seitenüberlauf und bleiben erreichbar',`(()=>{const target=document.querySelector('[data-rotation-section="unavailable"] .official_card_drop_terminal');return document.documentElement.scrollWidth<=innerWidth&&target.classList.contains('official_card_drop_hover_expand')&&target.getBoundingClientRect().height===32&&target.contains(document.elementFromPoint(${point.x},${point.y}))})()`),
  });
  await delay(160);
  await check('Abbruch im schmalen Fenster stellt die kompakte Rotation ohne Schreibaktion wieder her',`window.__writes.length===window.__rotationMobileWrites&&!document.querySelector('.official_rotation_compact.bts-drag-active,.official_rotation_compact .official_card_drop_hover_expand')&&document.querySelectorAll('[data-board-card="rotation"] .official_card_skin').length===4`);
  await check('Feldgrafiken erhalten die Zeilenhöhen und die gemeinsame Vorbereitung passt auch im mobilen Fenster',`${fieldIconsKeepRowHeight}&&${preparationContentFits}`);
  await snap('mobil');
  await metrics(1920,940);
  await c.evaluate(`(()=>{
    window.__finishForSort=(id,date,plan,start,end)=>{
      const match=structuredClone(curt.matches.find(match=>match._id===id));
      Object.assign(match,{team1_won:true,btp_winner:1,end_ts:end?Date.parse(end):null,duration_ms:start&&end?Date.parse(end)-Date.parse(start):null,presses:[]});
      Object.assign(match.setup,{state:'finished',now_on_court:false,scheduled_date:date,scheduled_time_str:plan});
      crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:id,match}});
    };
    __finishForSort('match-37','2026-10-29','11:00','2026-10-29T10:00:00Z','2026-10-29T11:00:00Z');
    __finishForSort('match-40','2026-10-29','10:00','2026-10-29T10:30:00Z','2026-10-29T11:20:00Z');
    __finishForSort('match-32','2026-10-30','08:00','2026-10-29T23:10:00Z','2026-10-29T23:40:00Z');
    __finishForSort('match-30','','',null,null);
    window.__finishedOrder=()=>[...document.querySelectorAll('.finished_container tbody>tr[data-match_id]')].map(row=>row.dataset.match_id).join(',');
    window.__finishedRows=[...document.querySelectorAll('.finished_container tbody>tr[data-match_id]')];
    window.__finishedPlayers=__finishedRows.map(row=>row.querySelector('.player'));
    window.__sortWrites=__writes.length;
    window.__sortOtherRows=[...document.querySelectorAll('.courts_container tr[data-court_id],.unassigned_container tr[data-match_id]')];
  })()`);
  await check('Beendete Spiele zeigen vier Sortierknöpfe für Spielnummer und Zeiten mit neuestem Ende zuerst',`JSON.stringify([...document.querySelector('.ls-finished-table thead tr').cells].slice(2,6).map(cell=>cell.textContent))==='["#","Plan","Beginn","Ende"]'&&document.querySelectorAll('.ls-finished-table .ls-time-sort').length===4&&document.querySelector('.ls-finished-table [aria-sort="descending"] .ls-time-sort').dataset.sortKey==='end'&&__finishedOrder()==='match-32,match-40,match-37,match-30'`);
  // Cell/schema checks require materialized results. Date expansion and lazy
  // history have their own tests; open these dates before retaining cell nodes.
  await c.evaluate(`for(const button of new Map([...document.querySelectorAll('.finished_container .ls-date-row')].filter(row=>row.querySelector('button').getAttribute('aria-expanded')==='false').map(row=>[row.dataset.date,row.querySelector('button')])).values())button.click()`);
  await check('Die Ergebnisstruktur wird an ausdrücklich geöffneten und aufgebauten Tagen geprüft',`[...document.querySelectorAll('.finished_container tr[data-match_id]')].every(row=>!row.hasAttribute('data-ls-deferred')&&!!row.querySelector('.player'))`);
  await c.evaluate(`__finishedRows=[...document.querySelectorAll('.finished_container tbody>tr[data-match_id]')];__finishedPlayers=__finishedRows.map(row=>row.querySelector('.player'))`);
  await check('Ohne gezählte Bälle in beendeten Spielen fehlt die ganze Ballspalte trotz Ballzahlen auf dem Feld',`curt.matches.find(match=>match._id==='match-36').shuttle_count===3&&!document.querySelector('.ls-finished-table .ls-shuttle-column,.ls-finished-table .match_shuttle_count,.ls-finished-table th.ls-shuttle-count')&&document.querySelector('.ls-finished-table colgroup').children.length===11&&[...document.querySelectorAll('.ls-finished-table tbody>tr[data-match_id]')].every(row=>row.cells.length===11)`);
  await c.evaluate(`curt.matches.find(match=>match._id==='match-37').shuttle_count=2;cmatch.update_match_score(curt.matches.find(match=>match._id==='match-37'))`);
  await check('Die erste live gezählte Ballanzahl ergänzt Bälle rechts neben Ergebnis',`document.querySelector('.ls-finished-table thead tr').lastElementChild.textContent==='Bälle'&&document.querySelector('.ls-finished-table thead tr').lastElementChild.previousElementSibling.textContent==='Ergebnis'&&document.querySelectorAll('.ls-finished-table .ls-shuttle-column').length===1&&[...document.querySelectorAll('.ls-finished-table tbody>tr[data-match_id]')].every(row=>row.cells.length===12&&row.lastElementChild.classList.contains('ls-shuttle-count'))&&document.querySelector('.finished_container tr[data-match_id="match-37"] .match_shuttle_count_number').textContent==='2'`);
  await check('Ungezählte Spiele zeigen einen Gedankenstrich und die Ballzahl steht nicht mehr unter Plan',`[...document.querySelectorAll('.finished_container tr:not([data-match_id="match-37"]) .match_shuttle_count_number')].every(node=>node.textContent==='—'&&getComputedStyle(node.closest('td')).display==='table-cell')&&!document.querySelector('.finished_container .match_properties .match_shuttle_count')&&__finishedRows.every((row,index)=>row.isConnected&&row.querySelector('.player')===__finishedPlayers[index])`);
  await c.evaluate(`(()=>{const match=structuredClone(curt.matches.find(match=>match._id==='match-37'));match.shuttle_count=5;crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:match._id,match}})})()`);
  await check('Eine native Ballkorrektur aktualisiert genau einen Wert ohne doppelte Zellen',`document.querySelector('.finished_container tr[data-match_id="match-37"] .match_shuttle_count_number').textContent==='5'&&document.querySelectorAll('.ls-finished-table th.ls-shuttle-count').length===1&&[...document.querySelectorAll('.ls-finished-table tbody>tr[data-match_id]')].every(row=>row.cells.length===12&&row.querySelectorAll('td.match_shuttle_count').length===1)`);
  await c.evaluate(`for(const [id,count] of [['match-40',1],['match-37',0]]){const match=curt.matches.find(match=>match._id===id);match.shuttle_count=count;cmatch.update_match_score(match)}`);
  await check('Eine andere gezählte Begegnung hält die Ballspalte nach Rücksetzen des ersten Wertes sichtbar',`document.querySelector('.finished_container tr[data-match_id="match-37"] .match_shuttle_count_number').textContent==='—'&&document.querySelector('.finished_container tr[data-match_id="match-40"] .match_shuttle_count_number').textContent==='1'&&document.querySelector('.ls-finished-table colgroup').children.length===12`);
  await c.evaluate(`curt.matches.find(match=>match._id==='match-40').shuttle_count=null;cmatch.update_match_score(curt.matches.find(match=>match._id==='match-40'))`);
  await check('Die letzte zurückgesetzte Ballzahl entfernt Überschrift, Spalte und Zellen vollständig',`!document.querySelector('.ls-finished-table .ls-shuttle-column,.ls-finished-table .match_shuttle_count,.ls-finished-table th.ls-shuttle-count')&&document.querySelector('.ls-finished-table colgroup').children.length===11&&[...document.querySelectorAll('.ls-finished-table tbody>tr[data-match_id]')].every(row=>row.cells.length===11)&&__finishedOrder()==='match-32,match-40,match-37,match-30'`);
  await c.evaluate(`curt.matches.find(match=>match._id==='match-37').shuttle_count=7;cmatch.render_finished(document.querySelector('.finished_container'))`);
  await check('Vollständiger Tabellenneuaufbau übernimmt Ballzahlen und stellt die bedingte Spalte wieder her',`document.querySelectorAll('.ls-finished-table .ls-shuttle-column').length===1&&document.querySelector('.finished_container tr[data-match_id="match-37"] .match_shuttle_count_number').textContent==='7'&&[...document.querySelectorAll('.ls-finished-table tbody>tr[data-match_id]')].every(row=>row.cells.length===12)`);
  await c.evaluate(`(()=>{const input=document.querySelector('[data-board-search]');input.value='Emil Wagner';input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await check('Suche verändert die Ballspalte nicht wenn das gezählte Spiel ausgefiltert ist',`document.querySelector('.finished_container tr[data-match_id="match-37"]').hidden&&!document.querySelector('.finished_container tr[data-match_id="match-40"]').hidden&&!!document.querySelector('.ls-finished-table th.ls-shuttle-count')`);
  await c.evaluate(`(()=>{const input=document.querySelector('[data-board-search]');input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));curt.matches.find(match=>match._id==='match-37').shuttle_count=0;cmatch.update_match_score(curt.matches.find(match=>match._id==='match-37'));window.__finishedRows=[...document.querySelectorAll('.finished_container tbody>tr[data-match_id]')];window.__finishedPlayers=__finishedRows.map(row=>row.querySelector('.player'));window.__sortWrites=__writes.length})()`);
  await click('.ls-time-sort[data-sort-key="plan"]');
  await check('Plan aufsteigend berücksichtigt das Spieldatum und lässt fehlende Werte am Ende',`__finishedOrder()==='match-40,match-37,match-32,match-30'&&document.querySelector('.ls-finished-table [aria-sort="ascending"] .ls-time-sort').dataset.sortKey==='plan'`);
  await click('.ls-time-sort[data-sort-key="plan"]');
  await check('Ein zweiter Klick sortiert Plan absteigend und lässt fehlende Werte weiterhin am Ende',`__finishedOrder()==='match-32,match-37,match-40,match-30'&&document.querySelectorAll('.ls-finished-table th:not([aria-sort="none"])[aria-sort]').length===1`);
  await click('.ls-time-sort[data-sort-key="start"]');
  await check('Beginn sortiert nach dem tatsächlichen Start statt nach Ende oder Plan',`__finishedOrder()==='match-37,match-40,match-32,match-30'`);
  await click('.ls-time-sort[data-sort-key="start"]');
  await check('Beginn absteigend ordnet echte Zeitstempel auch über Mitternacht korrekt',`__finishedOrder()==='match-32,match-40,match-37,match-30'`);
  await click('.ls-time-sort[data-sort-key="end"]');
  await check('Ende aufsteigend sortiert chronologisch und behandelt fehlende Endzeiten getrennt',`__finishedOrder()==='match-37,match-40,match-32,match-30'`);
  await c.evaluate(`document.querySelector('.ls-time-sort[data-sort-key="end"]').focus()`);
  await key('Enter','Enter',13,'\r');
  await check('Die Tastatur schaltet die Sortierrichtung mit erhaltenem Fokus um',`__finishedOrder()==='match-32,match-40,match-37,match-30'&&document.activeElement?.dataset.sortKey==='end'&&document.activeElement.closest('th').getAttribute('aria-sort')==='descending'`);
  await check('Sortieren erhält vorhandene Spiel- und Spielernamensknoten und sendet keine Änderung',`__writes.length===__sortWrites&&__finishedRows.every((row,index)=>row.isConnected&&row.querySelector('.player')===__finishedPlayers[index])&&__sortOtherRows.every(row=>row.isConnected)`);
  await c.evaluate(`(()=>{const match=structuredClone(curt.matches.find(match=>match._id==='match-37'));match.end_ts=Date.parse('2026-10-29T11:40:00Z');match.duration_ms=6000000;crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:match._id,match}})})()`);
  await check('Eine Live-Endkorrektur wird in die gewählte Sortierung einsortiert',`__finishedOrder()==='match-32,match-37,match-40,match-30'&&document.querySelector('.ls-time-sort[data-sort-key="end"]').closest('th').getAttribute('aria-sort')==='descending'`);
  await click('.ls-time-sort[data-sort-key="start"]');
  await c.evaluate(`(()=>{const match=curt.matches.find(match=>match._id==='match-37');match.presses=[{type:'love-all',timestamp:Date.parse('2026-10-29T11:10:00Z')}];cmatch.update_match_score(match)})()`);
  await check('Eine direkte Startkorrektur sortiert neu und lässt die Ergebniszelle frei von Aktionen',`__finishedOrder()==='match-40,match-37,match-32,match-30'&&!document.querySelector('.finished_container .match_confirm_button,.finished_container td.call_td')`);
  await click('.ls-time-sort[data-sort-key="plan"]');
  await c.evaluate(`(()=>{const match=structuredClone(curt.matches.find(match=>match._id==='match-32'));match.setup.scheduled_date='2026-10-28';crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:match._id,match}})})()`);
  await check('Eine geänderte Ansetzung sortiert Plan nach dem neuen Datum',`__finishedOrder()==='match-32,match-40,match-37,match-30'`);
  await c.evaluate(`__finishForSort('match-36','2026-10-29','09:30','2026-10-29T10:15:00Z','2026-10-29T10:45:00Z')`);
  await check('Ein neu beendetes Spiel übernimmt die aktive Plansortierung',`__finishedOrder()==='match-32,match-36,match-40,match-37,match-30'`);
  await check('Ein neu beendetes Spiel mit gezählten Bällen blendet die Spalte wieder ein',`document.querySelector('.finished_container tr[data-match_id="match-36"] .match_shuttle_count_number').textContent==='3'&&!!document.querySelector('.ls-finished-table th.ls-shuttle-count')`);
  await c.evaluate(`cmatch.reorder_match_row(curt.matches.find(match=>match._id==='match-40'),'finished')`);
  await check('Native Zeilenumsortierung erhält die persönliche Wahl der Zeitspalte',`__finishedOrder()==='match-32,match-36,match-40,match-37,match-30'`);
  await c.evaluate(`cmatch.render_finished(document.querySelector('.finished_container'))`);
  await check('Vollständiger Neuaufbau erhält Sortierspalte und Richtung',`__finishedOrder()==='match-32,match-36,match-40,match-37,match-30'&&document.querySelector('.ls-finished-table [aria-sort="ascending"] .ls-time-sort').dataset.sortKey==='plan'&&[...document.querySelectorAll('.finished_container tr.ls-match')].every(row=>row.hasAttribute('data-ls-deferred')?row.cells.length===0:row.cells.length===12)`);
  // Column geometry applies to visible games. Open every date explicitly;
  // the date-group suite verifies the default collapsed days separately.
  await c.evaluate(`for(const toggle of document.querySelectorAll('.finished_container .ls-date-toggle'))if(toggle.getAttribute('aria-expanded')==='false')toggle.click()`);
  for(const width of [1920,1536,390]) {
   await metrics(width,width===390?844:940);
   await check('Sortierbare Zeitüberschriften passen bei '+width+' Pixeln ohne Seitenüberlauf',`document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.ls-finished-table .ls-time-sort')].every(button=>{const r=button.getBoundingClientRect(),cell=button.closest('th').getBoundingClientRect();return r.width>0&&r.left>=cell.left&&r.right<=cell.right})`);
   await check('Ballspalte bleibt bei '+width+' Pixeln vollständig sichtbar und von der Planzeit getrennt',`[...document.querySelectorAll('.ls-finished-table .match_shuttle_count_number')].every(number=>{const r=number.getBoundingClientRect(),cell=number.closest('td').getBoundingClientRect();return r.width>0&&r.left>=cell.left&&r.right<=cell.right})&&!document.querySelector('.finished_container .match_properties .match_shuttle_count')`);
  }
  await metrics(1920,940);await click('.board-toolbar-actions [data-action="density"]');
  await check('Komfortansicht erhält kompakte Sortierknöpfe und vollständige Zeitwerte',`[...document.querySelectorAll('.ls-finished-table .ls-time-sort')].every(button=>button.getBoundingClientRect().width<=button.closest('th').clientWidth)&&[...document.querySelectorAll('.finished_container .ls-play-time time')].every(time=>/^\\d{2}:\\d{2}$/.test(time.textContent))`);
  await c.evaluate(`(()=>{document.body.style.paddingBottom='100vh';const table=document.querySelector('.finished_container');window.scrollTo(0,table.getBoundingClientRect().top+scrollY-80)})()`);
  const finishedClip=await c.evaluate(`(()=>{const r=document.querySelector('.finished_container').getBoundingClientRect();return{x:r.left+scrollX,y:r.top+scrollY,width:r.width,height:r.height,scale:1}})()`);
  const finishedShot=await c.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,clip:finishedClip});
  fs.writeFileSync(path.join(previews,'beendete-spiele.png'),Buffer.from(finishedShot.data,'base64'));
  await click('.board-toolbar-actions [data-action="density"]');
  await c.evaluate(`(()=>{const match=structuredClone(curt.matches.find(match=>match._id==='match-37'));delete match.team1_won;delete match.btp_winner;match.end_ts=null;match.duration_ms=null;match.presses=[];match.network_score=[];Object.assign(match.setup,{state:'scheduled',now_on_court:false,court_id:null});crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:match._id,match}})})()`);
  await check('Zurückgenommener Abschluss erhält wieder normale Aktionen und keine Zeit-Sortierknöpfe in anderen Listen',`__finishedOrder()==='match-32,match-36,match-40,match-30'&&document.querySelector('.unassigned_container tr[data-match_id="match-37"]').cells.length===10&&!document.querySelector('.unassigned_container .ls-time-sort,.courts_container .ls-time-sort')`);
  await c.evaluate(`(()=>{const match=structuredClone(curt.matches.find(match=>match._id==='match-36'));delete match.team1_won;delete match.btp_winner;match.end_ts=null;match.duration_ms=null;match.presses=[];match.network_score=[];Object.assign(match.setup,{state:'scheduled',now_on_court:false,court_id:null});crouting.on_change({ctype:'match_edit',tournament_key:'preview',val:{match__id:match._id,match}})})()`);
  await check('Rücknahme des letzten Abschlusses mit Ballzahl entfernt die Ballspalte',`__finishedOrder()==='match-32,match-40,match-30'&&!document.querySelector('.ls-finished-table th.ls-shuttle-count,.ls-finished-table .ls-shuttle-column,.ls-finished-table td.match_shuttle_count')&&curt.matches.find(match=>match._id==='match-36').shuttle_count===3`);
  await c.evaluate(`__finishForSort('match-36','2026-10-29','09:30','2026-10-29T10:15:00Z','2026-10-29T10:45:00Z')`);
  await c.evaluate(`cmatch.remove_match_from_gui(curt.matches.find(match=>match._id==='match-36'),'finished')`);
  await check('Native Entfernung der letzten gezählten Zeile entfernt auch die Ballspalte',`!document.querySelector('.finished_container tr[data-match_id="match-36"],.ls-finished-table th.ls-shuttle-count,.ls-finished-table .ls-shuttle-column')&&[...document.querySelectorAll('.ls-finished-table tbody>tr[data-match_id]')].every(row=>row.cells.length===11)`);
  await require('./tablets-check')({c,check,click,open,metrics,key,nativeDrag,delay,previews});
  await require('./layout-hidden-check')({c,check,click,open,metrics,key,nativeDrag,delay,previews});
  await require('./live-updates-check')({c,check,open,delay});
  await require('./granular-updates-check')({c,check,open,delay});
  await metrics(1920,940);await click('.board-toolbar-actions [data-action="layout-edit"]');await click('[data-action="layout-reset"]');await click('[data-layout-editor] [data-action="layout-edit"]');
  await open(1920,940);
  await snap('full-hd');
  await click('.board-toolbar-actions [data-action="layout-edit"]');
  await click('[data-board-card="device"] [data-action="layout-card-zone"]');
  await click('[data-layout-editor] [data-action="layout-edit"]');
  await snap('sidebar');
  await metrics(390,844);await snap('mobil');
  const exceptions=c.events.filter(event=>event.method==='Runtime.exceptionThrown').map(event=>event.params.exceptionDetails.exception?.description||event.params.exceptionDetails.text);
  const failed=c.events.filter(event=>event.method==='Network.responseReceived'&&event.params.response.status>=400).map(event=>event.params.response.url);
  const consoleErrors=c.events.filter(event=>event.method==='Runtime.consoleAPICalled'&&event.params.type==='error').map(event=>event.params.args.map(arg=>arg.value||arg.description).join(' '));
  assert.equal(consoleErrors.length,0,JSON.stringify(consoleErrors));
  console.log('Exceptions '+JSON.stringify(exceptions));console.log('Assets '+JSON.stringify(failed));
  assert.equal(exceptions.length,0);assert.equal(failed.length,0);
  fs.writeFileSync(path.join(previews,'verification.json'),JSON.stringify({date:'2026-10-29',scope:'Echte Frontend-Module; isolierte statische Vorschau und simulierte Serverantworten. Keine Verbindung zum laufenden BTS oder Sprachserver.',checks:report.checks,exceptions,consoleErrors,failedAssets:failed},null,2)+'\n');
  console.log(JSON.stringify({checks:report.checks.length,exceptions:exceptions.length,failedAssets:failed.length}));
  }catch(error){console.error(error.stack);for(const event of c?.events || [])if(event.method==='Runtime.exceptionThrown')console.error(event.params.exceptionDetails.exception?.description || event.params.exceptionDetails.text);process.exitCode=1;
 }finally{
  if(profiling) {
   try {const result=await c.call('Profiler.stop');fs.writeFileSync(process.env.BTS_UI_PROFILE_FILE,JSON.stringify(result.profile));}
   catch(error){console.error('UI profile: '+error.message);process.exitCode=1;}
  }
  if(ws)ws.terminate();
  if(chrome){const done=new Promise(r=>chrome.once('exit',r));chrome.kill('SIGTERM');await Promise.race([done,delay(4000)]);}
  if(server){server.closeAllConnections();server.close();}
  if(profile){await delay(350);fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
  if(advertisementDirectory)fs.rmSync(advertisementDirectory,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
