// 公開サイトの組み立て結果（_site と同じ並び）で、アプリとツールが開き、辞書の一覧が読めること
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getBrowser, closeBrowser } from '../helpers.mjs';
import { startStaticServer } from '../../tools/serve.mjs';
import { buildSite } from '../../tools/build-site.mjs';

let out;
let server;
let origin;
before(async () => {
  out = buildSite(fs.mkdtempSync(path.join(os.tmpdir(), 'stb-site-')));
  server = await startStaticServer(out, 0);
  origin = new URL(server.url).origin;
});
after(async () => {
  await closeBrowser();
  await server.close();
  fs.rmSync(out, { recursive: true, force: true });
});

async function open(urlPath, ready) {
  const b = await getBrowser();
  const context = await b.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ja-JP', serviceWorkers: 'block' });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
  await page.goto(origin + urlPath);
  await page.waitForSelector(ready);
  return { page, problems, close: () => context.close() };
}

test('公開サイトの並び：アプリが直下で開く', async () => {
  const { page, problems, close } = await open('/', '.tab.active');
  assert.match(await page.title(), /Smart Tag Button/);
  assert.deepEqual(problems.filter((p) => !/favicon|goatcounter|net::ERR_FAILED/i.test(p)), []);
  await close();
});

test('公開サイトの並び：/editor/ でツールが開き、JSON を開いて書き出せる', async () => {
  const { page, problems, close } = await open('/editor/', 'body[data-ready=true]');
  const json = [{ categoryName: '作品A', groups: [{ name: 'キャラ1', tags: [{ name: 'トリガー', content: 'a1' }] }] }];
  await page.setInputFiles('#s-open-file', { name: 'src.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });
  await page.waitForSelector('#s-list .source');
  await page.click('#s-check-visible');
  await page.click('#s-copy');
  await page.waitForSelector('#o-tree .node');
  await page.click('#e-check');
  assert.match(await page.textContent('#e-report'), /アプリでそのまま読み込めます/);
  assert.deepEqual(problems, []);
  await close();
});

test('公開サイトの並び：/dictionaries/index.json が読める', async () => {
  const res = await fetch(`${origin}/dictionaries/index.json`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).version, 1);
});
