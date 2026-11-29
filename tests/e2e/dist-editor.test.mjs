// 配布データ加工ツール（tools/dist-editor）の画面：切り出し、手作り、データセット、Civitai、内容づくり、書き出し、自動保存
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getBrowser, closeBrowser, ROOT } from '../helpers.mjs';
import { startStaticServer } from '../../tools/serve.mjs';
import { readZipJsons } from '../../docs/js/zip.js';
import { normalizeCategories } from '../../docs/js/storage.js';
import { png, tEXt } from '../pngs.mjs';

let server;
before(async () => { server = await startStaticServer(ROOT, 0); });
after(async () => { await closeBrowser(); await server.close(); });

const ICON = path.join(ROOT, 'docs', 'icons', 'icon128.png');
const jsonFile = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
const t = (name, content) => ({ name, content });
const SOURCE = [
  { categoryName: '作品A', groups: [{ name: 'キャラ1', tags: [t('トリガー', 'a1, b1')] }, { name: 'キャラ2', tags: [t('トリガー', 'a2')] }] },
  { categoryName: '作品B', groups: [{ name: 'キャラ3', tags: [t('トリガー', 'a3')] }] },
];

async function openEditor() {
  const b = await getBrowser();
  const context = await b.newContext({ viewport: { width: 1500, height: 950 }, locale: 'ja-JP', acceptDownloads: true });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(server.url);
  await page.waitForSelector('body[data-ready=true]');
  return { page, errors, close: () => context.close() };
}

const outputNames = (page) => page.$$eval('#o-tree li.node > details > summary .name, #o-tree li.node .tag-row .name', (els) => els.map((e) => e.textContent));
const selectOutput = (page, name) => page.click(`#o-tree .name.selectable:text-is("${name}")`);
async function downloadText(page, click) {
  const [dl] = await Promise.all([page.waitForEvent('download'), click()]);
  const file = await dl.path();
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync(file) };
}

test('切り出し：素材の JSON を絞り込み、同じ作品のキャラを選んで配布データへ。グループごとの zip で書き出せる', async () => {
  const { page, errors, close } = await openEditor();
  await page.setInputFiles('#s-open-file', jsonFile('src.json', SOURCE));
  await page.waitForSelector('#s-list .source');
  await page.fill('#s-filter', 'キャラ');
  assert.equal(await page.locator('#s-list summary').count(), 5, 'グループ名で一致したカテゴリーは開いて表示する');
  await page.fill('#s-filter', '作品A');
  await page.click('#s-check-visible');
  await page.click('#s-copy');
  await page.waitForSelector('#o-tree .node');
  await page.click('#o-expand');
  assert.deepEqual(await outputNames(page), ['作品A', 'キャラ1', 'トリガー', 'キャラ2', 'トリガー']);
  // もう一度送っても、同じものは増えない
  await page.click('#s-copy');
  assert.match(await page.textContent('#toast'), /同じものが 2 件/);

  await page.selectOption('#e-split', 'group');
  await page.fill('#e-name', 'chara');
  await page.click('#e-check');
  assert.match(await page.textContent('#e-report'), /2 ファイル/);
  const { name, bytes } = await downloadText(page, () => page.click('#e-run'));
  assert.equal(name, 'chara.zip');
  const entries = await readZipJsons(new Blob([bytes]), 1024 * 1024);
  assert.deepEqual(entries.map((e) => e.name), ['作品A_キャラ1.json', '作品A_キャラ2.json']);
  const one = JSON.parse(entries[0].text);
  assert.equal(normalizeCategories(one).categories[0].groups[0].tags[0].content, 'a1, b1');
  assert.equal(one[0].tags.length, 1, '元の拡張機能向けの tags も付く');
  assert.deepEqual(errors, []);
  await close();
});

test('手作り：カテゴリー・グループ・タグを作って編集・移動・削除し、再読み込みしても残る。アプリの DB は作らない', async () => {
  const { page, errors, close } = await openEditor();
  page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('新作品') : d.accept()));
  await page.click('#o-clear').catch(() => {});
  await page.click('#o-add-cat');
  await page.waitForSelector('#inspector h3');
  await page.fill('#i-new-name', 'キャラX');
  await page.click('#i-new-add');
  await page.fill('#i-new-name', 'トリガー');
  await page.fill('#i-new-content', 'x1, x2');
  await page.click('#i-new-add');
  assert.equal(await page.inputValue('#i-content'), 'x1, x2', '追加したタグが選ばれる');
  // 空の内容は保存できない
  await page.fill('#i-content', ' ');
  await page.click('#i-save');
  assert.match(await page.textContent('#toast'), /内容を入力/);
  await page.fill('#i-content', 'x1, x2, x3');
  await page.click('#i-save');
  // 複製して、別のグループへ移す
  await page.click('#i-dup');
  await selectOutput(page, 'キャラX');
  await page.click('#i-dup');
  await page.fill('#i-name', 'キャラY');
  await page.click('#i-save');
  await page.click('#o-expand');
  await page.click('#o-tree li[data-kind=group] >> nth=0 >> .tag-row .name >> nth=1');
  await page.selectOption('#i-move-target', { label: '新作品 > キャラY' });
  await page.click('#i-move');
  await selectOutput(page, 'キャラY');
  assert.match(await page.textContent('#inspector'), /タグ 3 件/);
  // 削除（確認あり）
  await page.click('#o-tree li[data-kind=group] >> nth=1 >> .tag-row .name >> nth=0');
  await page.click('#i-del');
  await page.waitForFunction(() => document.querySelectorAll('#o-tree li[data-kind=tag]').length === 3);

  await page.waitForFunction(() => document.getElementById('status').textContent === '自動保存済み');
  await page.reload();
  await page.waitForSelector('body[data-ready=true]');
  await page.click('#o-expand');
  assert.deepEqual(await outputNames(page), ['新作品', 'キャラX', 'トリガー', 'キャラY', 'トリガー', 'トリガー']);
  const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  assert.deepEqual(dbs, ['smart-tag-button-dist-editor'], 'アプリ本体の DB（smart-tag-button）は開かない');
  assert.deepEqual(errors, []);
  await close();
});

test('データセット：タグの出現数を数え、選んだタグで内容を作ってタグにする。画像をサムネイルにできる', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stb-dataset-'));
  const set = path.join(dir, 'myset');
  fs.mkdirSync(set);
  fs.copyFileSync(ICON, path.join(set, '001.png'));
  fs.writeFileSync(path.join(set, '001.txt'), '1girl, long_hair, smile');
  fs.copyFileSync(ICON, path.join(set, '002.png'));
  fs.writeFileSync(path.join(set, '002.txt'), '1girl, long hair, blush');

  const { page, errors, close } = await openEditor();
  page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('作品D') : d.accept()));
  await page.click('#o-clear').catch(() => {});
  await page.click('#o-add-cat');
  await page.fill('#i-new-name', 'キャラD');
  await page.click('#i-new-add');

  await page.click('.mtab[data-tab=dataset]');
  await page.setInputFiles('#d-folder', set);
  await page.waitForSelector('#d-tags .ds-tag');
  assert.match(await page.textContent('#d-info'), /画像 2 枚、キャプション（\.txt）2 件、タグ 4 種類/);
  await page.fill('#d-min', '2');
  assert.deepEqual(await page.$$eval('#d-tags .ds-tag', (els) => els.map((e) => e.textContent)), ['1girl2', 'long_hair2']);
  await page.click('#d-check-visible');
  await page.click('#d-send');
  assert.equal(await page.inputValue('#c-content'), '1girl, long_hair');
  await page.click('#c-chips .pick >> nth=0'); // 外す
  await page.fill('#c-name', '髪');
  await page.click('#c-add');
  await page.waitForFunction(() => document.getElementById('i-content')?.value === 'long_hair');
  // 画像を選んで、選択中のタグのサムネイルにする
  await page.click('#d-images .ds-image >> nth=0');
  await page.click('#d-use-thumb');
  await page.waitForFunction(() => document.getElementById('i-thumb')?.src.startsWith('data:image/'));
  await page.click('#d-use-caption');
  await page.waitForFunction(() => document.getElementById('c-source').value === '1girl, long_hair, smile');
  await page.click('#e-check');
  assert.match(await page.textContent('#e-report'), /そのまま読み込めます/);
  assert.deepEqual(errors, []);
  await close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Civitai：説明文からタグ列の候補を出し、全部をグループとして追加。内容づくりで置き換え・追記', async () => {
  const { page, errors, close } = await openEditor();
  page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('作品C') : d.accept()));
  await page.click('#o-clear').catch(() => {});
  await page.click('#o-add-cat');
  await page.click('.mtab[data-tab=civitai]');
  const md = 'トリガー (Trigger)hmx-12 multi,green eyes,green hair,\nメイド服 (maid suit)maid,brown dress,apron,\n説明の文です。';
  await page.setInputFiles('#v-open-file', { name: 'マルチ.md', mimeType: 'text/markdown', buffer: Buffer.from(md) });
  await page.waitForSelector('#v-list .cand');
  assert.equal(await page.locator('#v-list .cand').count(), 2);
  await page.click('#v-list button:text-is("全部をグループとして追加")');
  await page.click('#o-expand');
  assert.deepEqual(await outputNames(page), ['作品C', 'マルチ', 'トリガー (Trigger)', 'メイド服 (maid suit)']);

  // 内容づくり：候補を送り、選択中のタグの内容を置き換え・追記
  await selectOutput(page, 'メイド服 (maid suit)');
  await page.click('#v-list .cand >> nth=0 >> button:text-is("内容づくりへ")');
  assert.equal(await page.inputValue('#c-name'), 'トリガー (Trigger)');
  await page.fill('#c-content', 'green eyes');
  await page.click('#c-append');
  await page.waitForFunction(() => document.getElementById('i-content').value === 'maid,brown dress,apron, green eyes');
  await page.click('#c-replace');
  await page.waitForFunction(() => document.getElementById('i-content').value === 'green eyes');
  // 画像のプロンプトを読む
  const a1111 = 'masterpiece, 1girl, smile\nNegative prompt: bad\nSteps: 20, Sampler: Euler';
  await page.setInputFiles('#c-image', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(png(tEXt('parameters', a1111))) });
  await page.waitForFunction(() => document.getElementById('c-source').value.startsWith('masterpiece'));
  assert.equal(await page.locator('#c-chips .pick').count(), 3);
  assert.equal(await page.inputValue('#c-content'), '', '画像のプロンプトは選ばずに並べる');
  assert.deepEqual(errors, []);
  await close();
});
