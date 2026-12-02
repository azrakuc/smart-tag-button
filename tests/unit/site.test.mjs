// 公開サイトの組み立て（tools/build-site.mjs）と、Service Worker の素通し（docs/sw.js）の確認
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { buildSite, rewriteToolPaths, ROOT } from '../../tools/build-site.mjs';

let out;
before(() => { out = buildSite(fs.mkdtempSync(path.join(os.tmpdir(), 'stb-site-'))); });
after(() => fs.rmSync(out, { recursive: true, force: true }));

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const rel = (file) => path.relative(out, file).split(path.sep).join('/');

test('パスの書き換え：docs/ へ向かう「../」が 1 つ減り、「docs/」がなくなる', () => {
  assert.equal(rewriteToolPaths("from '../../../docs/js/io.js'"), "from '../../js/io.js'");
  assert.equal(rewriteToolPaths('src="../../docs/vendor/Sortable.min.js"'), 'src="../vendor/Sortable.min.js"');
  assert.equal(rewriteToolPaths('// アプリ本体（docs/js）の関数'), '// アプリ本体（docs/js）の関数');
});

test('組み立て：アプリは直下、ツールは /editor/、辞書は /dictionaries/。説明の文書（.md）は公開しない', () => {
  const files = walk(out).map(rel);
  for (const f of ['index.html', 'sw.js', 'js/app.js', 'js/yaml.js', 'vendor/Sortable.min.js', 'editor/index.html', 'editor/js/main.js', 'editor/editor.css', 'dictionaries/index.json']) {
    assert.ok(files.includes(f), `${f} がない`);
  }
  assert.deepEqual(files.filter((f) => f.endsWith('.md')), []);
  assert.deepEqual(files.filter((f) => f.startsWith('docs/') || f.startsWith('tools/') || f.startsWith('samples/')), []);
  // アプリのファイルは、そのままの中身で置く
  for (const f of ['index.html', 'sw.js', 'js/io.js']) {
    assert.deepEqual(fs.readFileSync(path.join(out, f)), fs.readFileSync(path.join(ROOT, 'docs', f)), `${f} が変わっている`);
  }
});

test('組み立て：ツールの読み込む先（import・script・stylesheet）が、公開後のサイトに全部ある', () => {
  const editor = walk(path.join(out, 'editor')).filter((f) => /\.(html|js|css)$/.test(f));
  assert.ok(editor.length > 0);
  let checked = 0;
  for (const file of editor) {
    const text = fs.readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(text, /\.\.\/docs\//, `${rel(file)} に docs/ への参照が残っている`);
    const refs = [...text.matchAll(/(?:from\s+|import\s*\(\s*|src=|href=)['"](\.[^'"]+)['"]/g)].map((m) => m[1]);
    for (const ref of refs) {
      const target = path.resolve(path.dirname(file), ref);
      assert.ok(target.startsWith(out + path.sep), `${rel(file)}：${ref} がサイトの外を指している`);
      assert.ok(fs.existsSync(target), `${rel(file)}：${ref} が見つからない`);
      checked++;
    }
  }
  assert.ok(checked > 15, '参照を確かめられていない');
});

test('辞書の一覧（dictionaries/index.json）：形が正しく、書かれたファイルがある', () => {
  const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'dictionaries', 'index.json'), 'utf8'));
  assert.equal(index.version, 1);
  assert.ok(Array.isArray(index.dictionaries));
  const ids = new Set();
  for (const d of index.dictionaries) {
    assert.match(d.id, /^[a-z0-9-]+$/);
    assert.ok(!ids.has(d.id), `id が重なっている：${d.id}`);
    ids.add(d.id);
    assert.ok(d.title && d.description, `${d.id}：title と description が要る`);
    assert.match(d.file, /^[^/\\][^\\]*\.(json|ya?ml|zip)$/i);
    assert.ok(!d.file.includes('..'), `${d.id}：file は dictionaries/ の中だけを指す`);
    assert.ok(fs.existsSync(path.join(ROOT, 'dictionaries', d.file)), `${d.id}：${d.file} がない`);
  }
});

// sw.js を、偽の self で読み込み、fetch の処理を取り出して試す
function loadWorker() {
  const handlers = {};
  const self = { location: new URL('https://example.github.io/smart-tag-button/sw.js'), addEventListener: (type, fn) => { handlers[type] = fn; } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs', 'sw.js'), 'utf8'), { self, location: self.location, URL, Request: class {}, caches: { match: async () => 'cached' } });
  return handlers;
}
const fetchEvent = (url, method = 'GET') => {
  const ev = { request: { url, method }, responded: false, respondWith() { this.responded = true; } };
  return ev;
};

test('Service Worker：/editor/ と /dictionaries/ は素通し、アプリのファイルと外部は今までどおり', () => {
  const { fetch: onFetch } = loadWorker();
  const base = 'https://example.github.io/smart-tag-button/';
  const responded = (path) => { const ev = fetchEvent(base + path); onFetch(ev); return ev.responded; };
  assert.equal(responded('editor/'), false);
  assert.equal(responded('editor/js/main.js'), false);
  assert.equal(responded('dictionaries/index.json'), false);
  assert.equal(responded(''), true);
  assert.equal(responded('js/app.js'), true);
  assert.equal(responded('editorial.html'), true, '「editor/」で始まらない名前は対象外');
  const other = fetchEvent('https://elsewhere.example/editor/'); onFetch(other);
  assert.equal(other.responded, false, '外部は関与しない');
  const post = fetchEvent(base, 'POST'); onFetch(post);
  assert.equal(post.responded, false);
});
