// Run from a generated project. Test file:// and optionally an isolated local HTTP server.
import {chromium} from 'playwright-core';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const p=JSON.parse(fs.readFileSync('plan.json')), packed=process.argv.includes('--sealed');
const launch={headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']};
if(process.env.BROWSER_PATH)launch.executablePath=process.env.BROWSER_PATH;
else if(!fs.existsSync(chromium.executablePath()))launch.channel='chrome';
if(!fs.existsSync('private')||fs.lstatSync('private').isSymbolicLink())throw Error('需要项目私密目录');
const dest=fs.mkdtempSync('private/test-');
const browser=await chromium.launch(launch);
let server;
try{
 const url=pathToFileURL('build/index.html').href;
 for(const [w,h] of [[390,844],[844,390],[1280,850]]){
  const page=await browser.newPage({viewport:{width:w,height:h},hasTouch:w<900,isMobile:w<900,reducedMotion:'reduce',offline:true});
  page.setDefaultTimeout(22000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('非内联资源')});
  await page.goto(url);await page.waitForSelector('body[data-ready=yes]');
  const click=s=>page.locator(s).first().click();
  const shot=async key=>{
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))));
    await page.screenshot({path:dest+'/'+w+'-'+key+'.png'});
    assert(await page.locator('#error').isHidden());
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  };
  await shot('home');
  await click('[data-phase=existing]');await click('[data-phase=design]');await click('#top');await click('#reset');
  await click('[data-tab=moves]');
  for(const a of p.actions){
    const target=page.locator('[data-action="'+a.id+'"]');
    await target.click();assert.equal(await target.getAttribute('aria-pressed'),'true');
  }
  await shot('open');await click('#restore');
  assert.equal(await page.locator('[data-action][aria-pressed=true]').count(),0);
  await click('[data-tab=lights]');await click('[data-map=true]');
  const status=()=>page.locator('[data-key]').evaluateAll(nodes=>nodes.map(b=>[b.closest('[data-station]').dataset.station,b.dataset.key,b.getAttribute('aria-pressed')]));
  const baseline=await status();
  assert.deepEqual(baseline.map(r=>r.slice(0,2)),p.stations.flatMap(s=>s.keys.map(k=>[s.id,k])));
  for(const [station,id,before] of baseline){
    await click('[data-station="'+station+'"] [data-key="'+id+'"]');
    assert.deepEqual(await status(),baseline.map(([a,b,v])=>[a,b,b===id?String(before==='false'):v]));
    const other=baseline.find(([a,b])=>a!==station&&b===id)?.[0]||station;
    await click('[data-station="'+other+'"] [data-key="'+id+'"]');
    assert.deepEqual(await status(),baseline);
  }
  if(Object.keys(p.presets).length)await click('[data-scene]');
  await page.locator('aside').evaluate(el=>el.scrollTop=0);
  await shot('lights');await click('[data-tab=power]');
  assert.equal(await page.locator('[data-point]').count(),p.outlets.length);await shot('outlets');
  assert.deepEqual(errors,[]);await page.close();console.log(w,'px 离线交互通过');
 }
 if(packed){
  const data=fs.readFileSync('publish/index.html');
  const links=fs.readFileSync('private/links.txt','utf8').trim().split(/\r?\n/);
  server=createServer((req,res)=>{if(req.url.split('?')[0]!=='/'){res.writeHead(404);res.end();return}
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end(data)});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  for(const [i,privateLink] of links.entries()){
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true});
    await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
    try{
      await page.goto(origin+'/');await page.waitForSelector('#link');
      await page.fill('#link',privateLink.replace('#','?view=lights#'));await page.click('#open button');
      await page.waitForSelector('body[data-ready=yes] [data-tab=lights][aria-pressed=true]');
      assert.equal(await page.title(),p.title);
      assert.equal(await page.locator('[data-light]').count(),p.circuits.length);
      console.log('第 '+(i+1)+' 条链接在本地加密页补填与灯控深链通过');
    }catch{throw Error('本机加密页未通过，请检查浏览器和源页面。');}
    finally{await page.close();}
  }
 }
 console.log('请查看截图目录',dest);
}finally{await browser.close();if(server)server.close();}
