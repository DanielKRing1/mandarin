import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {extname, resolve} from 'node:path';

const dir = resolve('dist');
const latest = JSON.parse(await readFile(resolve(dir,'latest.json'),'utf8'));
const old = JSON.parse(await readFile(resolve(dir,'releases',latest.version+'.json'),'utf8'));
const hash = data => createHash('sha256').update(data).digest('hex');
const next = hash('local test deployment '+latest.version);
const nextRoute='/releases/files/smoke-' + next + '.html';
const oldHtml=await readFile(dir+old.routes['/'],'utf8');
const html=oldHtml.replace('</head>', '<meta name="qa-release" content="new"></head>');
assert.notEqual(oldHtml,html);
const routes=Object.fromEntries(Object.entries(old.routes).map(([path, asset]) => [path, asset === old.routes['/'] ? nextRoute : asset]));
const nextManifest={...old,version:next,routes,assets:[...old.assets.filter(asset=>asset.url!==old.routes['/']),{url:nextRoute,bytes:Buffer.byteLength(html),sha256:hash(html)}]};
let phase='old';
let offline=false;
const requests=[];
const server=createServer(async(req,res) => {
  const path = new URL(req.url,'http://localhost').pathname;
  requests.push({path,phase,offline});
  try {
    if (offline) { res.writeHead(503);return res.end('network disconnected'); }
    if(path === '/latest.json' && phase !== 'old') {
      res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({...latest,version:next}));
    }
    if(path === '/releases/'+next+'.json') {
      res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify(nextManifest));
    }
    if(path === nextRoute) {
      res.writeHead(200,{'Content-Type':'text/html'});return res.end(phase==='broken'?'corrupt':html);
    }
    const file=path==='/'?'/index.html':path;
    const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.svg':'image/svg+xml'};
    const data=await readFile(dir+file);res.writeHead(200,{'Content-Type':types[extname(file)]??'application/octet-stream'});res.end(data);
  } catch {res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.SH_CHROMIUM,args:['--no-sandbox']});
  const context=await browser.newContext();
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  const status=page.locator('[data-update-status]');
  const savedPhrase=page.locator('.saved-card [data-save][aria-pressed=true]');
  const initialCheck = page.waitForResponse(r=>r.url()===origin+'/latest.json');
  await page.goto(origin);
  await page.waitForFunction(()=>document.querySelector('[data-update-status]')?.textContent.includes('Ready to open offline'));
  await initialCheck;
  await page.waitForFunction(()=>!document.querySelector('[data-update]')?.disabled);
  await page.locator('[data-save]').first().click();
  await page.locator('[data-tab=saved]').first().click();
  await savedPhrase.waitFor();
  assert.equal(await savedPhrase.count(),1);
  phase='broken';
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  // The worker fetches the release asset, so it is not a page response event.
  for (let i=0; i<150 && !requests.some(x=>x.phase==='broken' && x.path===nextRoute); i++) {
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert(requests.some(x=>x.phase==='broken' && x.path===nextRoute), 'worker fetched the corrupt fixture');
  await page.waitForFunction(()=>!document.querySelector('[data-update]')?.disabled);
  assert.equal(await page.locator('meta[name="qa-release"]').count(),0);
  phase='new';
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await page.waitForFunction(()=>document.querySelector('[data-update-status]')?.textContent.includes('Update saved.'));
  assert.equal(await page.locator('meta[name="qa-release"]').count(),0);
  await savedPhrase.waitFor();
  assert.equal(await savedPhrase.count(),1);
  offline=true;
  await context.setOffline(true);
  await page.reload({waitUntil:'load'});
  assert.equal(await page.locator('meta[name="qa-release"]').getAttribute('content'),'new');
  await savedPhrase.waitFor();
  assert.equal(await savedPhrase.count(),1);
  assert(await status.count()>0);
  const optional = requests.filter(({path})=>/^\/(models|vendor)\//.test(path));
  assert.deepEqual(optional,[]);
  assert.deepEqual(requests.filter(x=>x.offline&&x.path!=='/sw.js'),[]);
  console.log('PASS: failed stage preserved old release; valid stage did not reload; normal offline reload activated new shell, retained My Phrases and saved phrase; no optional model or offline origin requests.');
} finally { await browser?.close();server.close(); }
