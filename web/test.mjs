import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, sep } from 'node:path';
import { unzipSync } from 'fflate';
import { chromium } from 'playwright-core';

const dist = await realpath('dist');
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.mjs': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8'
};
const project = '/home-3d-studio/';
const server = createServer(async (req, res) => {
  if (req.method !== 'GET') return res.writeHead(405).end();
  try {
    const relative = req.url.slice(req.url.startsWith(project) ? project.length : 1);
    const file = await realpath(join(dist, relative || 'index.html'));
    if (!file.startsWith(dist + sep)) return res.writeHead(403).end();
    const data = await readFile(file);
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});

server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({
    ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : { channel: 'chrome' }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  let prefix = '/';
  const errors = [];
  context.on('weberror', event => errors.push(event.error().message));
  context.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
  // Block unexpected traffic before it leaves the browser, including requests from popups.
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin && url.pathname.startsWith(prefix) && req.method() === 'GET' && !url.search) return route.continue();
    errors.push(req.method() + ' ' + url.href);
    return route.abort();
  });
  await context.routeWebSocket('**/*', socket => {
    errors.push('WebSocket ' + socket.url());
    return socket.close();
  });

  const page = await context.newPage();
  async function generate(button, expected) {
    await page.locator(button).click();
    await page.locator('#result:visible, #alert:visible').first().waitFor({ timeout: 90000 });
    if (await page.locator('#alert').isVisible()) throw Error(await page.innerText('#alert'));
    assert.match(await page.innerText('#verify'), expected);
    await page.frameLocator('#viewer').locator('body[data-ready=yes] #view').waitFor();
  }

  await page.goto(origin);
  await generate('#demo', /8600 × 5600 mm.*虚构样例/);
  assert.match(await page.innerText('#stats'), /^3 个房间/);

  // Pages must work under a project directory, including links back to the home screen.
  prefix = project;
  const base = origin + prefix;
  await page.goto(base);
  assert.equal(await page.locator('.brand').evaluate(el => el.href), base);
  const [qr] = await Promise.all([page.waitForEvent('download'), page.click('a[download]')]);
  assert.deepEqual(await readFile(await qr.path()), await readFile(join(dist, 'studio-qr.png')));
  await generate('#demo', /8600 × 5600 mm.*虚构样例/);
  await page.getByRole('link', { name: '重新选图' }).click();
  await page.waitForSelector('#upload:visible');
  assert.equal(page.url(), base);

  // Import the same synthetic files through the form, without the demo's preset dimensions.
  for (const [field, file] of Object.entries({ floor: 'floor.png', video: 'tour.mp4', reference: 'warm.jpg' })) {
    await page.locator('input[name=' + field + ']').setInputFiles(join(dist, 'demo', file));
  }
  await generate('#generate', /8600 × 5600 mm.*图纸自动读数/);
  assert.match(await page.innerText('#clip'), /选出 [1-9]\d* 帧/);
  assert.match(await page.innerText('#colors'), /^1 张参考图/);

  await page.fill('#refine [name=width]', '8840');
  await page.fill('#refine [name=ceiling]', '2840');
  await page.fill('#refine [name=names]', '起居室，书房，主卧');
  await generate('#refine button', /8840 × 5600 mm/);
  const [model] = await Promise.all([page.waitForEvent('popup'), page.click('#open')]);
  await model.locator('body[data-ready=yes] #view').waitFor();
  assert.match(await model.innerText('#info'), /起居室/);
  await model.click('[data-tab=moves]');
  const action = model.locator('[data-action]').first();
  await action.click();
  assert.equal(await action.getAttribute('aria-pressed'), 'true');
  await model.close();

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-file="plan.json"]')]);
  assert.equal(download.suggestedFilename(), 'plan.json');
  const plan = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.deepEqual(plan.rooms.map(r => r.name), ['起居室', '书房', '主卧']);
  assert.ok(plan.parts.some(p => p.mat === 'wall' && p.size[0] === 8840 && p.size[2] === 2840));
  const [archive] = await Promise.all([page.waitForEvent('download'), page.click('[data-file="project.zip"]')]);
  const files = unzipSync(await readFile(await archive.path()));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(files['home/plan.json'])), plan);
  assert.equal(new TextDecoder().decode(files['home/build/model.glb'].slice(0, 4)), 'glTF');
  assert.ok(files['home/build/index.html']?.length && files['home/build/points.csv']?.length);
  await context.close();
  assert.deepEqual(errors, []);
  console.log('通过。根目录和项目子目录示例、文件导入、自动读数、调整重建、模型交互、二维码和工程下载均正常，网络请求仅含本地 GET。');
} finally {
  server.close();
  await browser?.close();
}
