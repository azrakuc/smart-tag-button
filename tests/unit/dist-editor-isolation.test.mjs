// 配布データ加工ツール（tools/dist-editor）が、アプリの保存領域と外部通信から切り離されていることの静的な確認。
// 同じオリジンで公開しても、ツールがアプリの登録データを読み書きしないようにするための歯止め（実行時の確認は tests/e2e/dist-editor.test.mjs）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../sw-files.mjs';

const TOOL = path.join(ROOT, 'tools', 'dist-editor');
const toolFiles = () => [
  ...fs.readdirSync(path.join(TOOL, 'js')).map((f) => path.join(TOOL, 'js', f)),
  path.join(TOOL, 'index.html'),
];
const read = (file) => fs.readFileSync(file, 'utf8');

// ツールが使ってよい、アプリ本体（docs/js）のモジュール。
// どれも、読み込んだだけでは保存領域（localStorage・IndexedDB）に触れない。
// （i18n.js は言語の設定を読むだけ。store.js・ui.js・state.js・app.js などアプリの画面と保存に関わるものは使わない）
const ALLOWED_APP_MODULES = new Set(['storage.js', 'io.js', 'tags.js', 'zip.js', 'image.js', 'metadata.js', 'yaml.js']);

test('ツールが読み込むアプリ本体のモジュールは、許可したものだけ', () => {
  const used = new Set();
  for (const file of toolFiles()) {
    for (const m of read(file).matchAll(/from\s+'((?:\.\.\/)+docs\/js\/([\w-]+\.js))'/g)) used.add(m[2]);
  }
  assert.ok(used.size > 0, 'アプリ本体のモジュールを使っているはず（検査の対象が見つからない）');
  assert.deepEqual([...used].filter((m) => !ALLOWED_APP_MODULES.has(m)), [], '許可していないアプリのモジュールを読み込んでいる');
});

test('ツールが使うアプリ本体のモジュールは、読み込んだだけでは localStorage を書き換えず、言語の設定以外を読まない', async () => {
  // 実際に読み込んで、localStorage へのアクセスを記録する（アプリが使う旧キーも先に入れておく）。
  // node --test はファイルごとに別のプロセスで動くので、ほかのテストの読み込みの影響は受けない。
  const data = new Map([['itb:lang', 'en'], ['itb:splitMode', 'sentence'], ['smart-tag-button:splitMode', 'whole']]);
  const access = [];
  const fake = {
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem(k) { access.push(`get:${k}`); return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { access.push(`set:${k}`); data.set(k, String(v)); },
    removeItem(k) { access.push(`remove:${k}`); data.delete(k); },
    clear() { access.push('clear'); data.clear(); },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true });
  const before = new Map(data);
  for (const name of ALLOWED_APP_MODULES) await import(`../../docs/js/${name}`);
  assert.deepEqual(access.filter((a) => !a.startsWith('get:')), [], '書き込み・削除をしている');
  assert.deepEqual([...new Set(access)].filter((a) => a !== 'get:smart-tag-button:lang'), [], '言語の設定以外を読んでいる');
  assert.deepEqual([...data], [...before], '値が変わっている');
});

test('旧キーの引き継ぎ（legacy.js）は、アプリ（app.js）だけが読み込み、ツールが使うモジュールの先にはない', () => {
  const graph = new Set();
  const visit = (name) => {
    if (graph.has(name)) return;
    graph.add(name);
    for (const m of read(path.join(ROOT, 'docs', 'js', name)).matchAll(/from\s+'\.\/([\w-]+\.js)'/g)) visit(m[1]);
  };
  ALLOWED_APP_MODULES.forEach(visit);
  assert.deepEqual([...graph].filter((m) => ['legacy.js', 'app.js', 'ui.js'].includes(m)), [], 'ツールが使うモジュールの先に、アプリ専用のモジュールがある');
  const app = read(path.join(ROOT, 'docs', 'js', 'app.js'));
  const firstImport = app.match(/^import\s.*$/m)[0];
  assert.match(firstImport, /import '\.\/legacy\.js'/, 'app.js の最初の import は legacy.js（言語の設定を読むより前に引き継ぐため）');
});

test('ツールは外部へ通信する API を使わない', () => {
  const forbidden = /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|navigator\.serviceWorker|import\s*\(\s*['"`]https?:/;
  for (const file of toolFiles()) {
    const code = read(file).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(code, forbidden, `${path.basename(file)} が外部へ通信しうる API を使っている`);
  }
});

test('ツールの画面は、外部のファイルを読み込まず、CSP で通信先を自分のサイトに限る', () => {
  const html = read(path.join(TOOL, 'index.html'));
  const csp = html.match(/Content-Security-Policy"\s+content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'self'/);
  assert.doesNotMatch(csp, /connect-src/, 'connect-src を足さない（外部への通信を禁止したままにする）');
  assert.doesNotMatch(csp, /https?:/, 'CSP に外部のオリジンを入れない');
  assert.doesNotMatch(html, /(?:src|href)="https?:/, '外部のスクリプト・スタイルを読み込まない（GoatCounter も入れない）');
});
