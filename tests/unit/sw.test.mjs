import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RECORD, appFiles, assets, cacheName, contentHash } from '../sw-files.mjs';

test('ハッシュは改行コード（LF / CRLF）に左右されず、中身の変更とバイナリの変更は見分ける', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stb-sw-'));
  try {
    fs.mkdirSync(path.join(dir, 'js'));
    const write = (files) => Object.entries(files).forEach(([f, data]) => fs.writeFileSync(path.join(dir, f), data));
    write({ 'index.html': '<p>a</p>\n<p>b</p>\n', 'js/app.js': 'x();\n', 'icon.png': Buffer.from([0x0d, 0x0a, 1]) });
    const base = contentHash(dir);
    write({ 'index.html': '<p>a</p>\r\n<p>b</p>\r\n', 'js/app.js': 'x();\r\n' });
    assert.equal(contentHash(dir), base, 'CRLF にしても同じ');
    write({ 'js/app.js': 'y();\r\n' });
    assert.notEqual(contentHash(dir), base, '中身を変えたら変わる');
    write({ 'js/app.js': 'x();\n', 'icon.png': Buffer.from([0x0a, 1]) });
    assert.notEqual(contentHash(dir), base, '画像の CRLF は変換しない');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Service Worker がキャッシュするファイルと、docs/ のファイルが一致する', () => {
  const list = assets();
  const files = appFiles();
  assert.deepEqual(files.filter((f) => !list.includes(f)), [], 'sw.js の ASSETS に足りないファイル');
  assert.deepEqual(list.filter((f) => !files.includes(f)), [], 'ASSETS にあるが存在しないファイル');
});

test('アプリのファイルを変えたら、キャッシュ版を上げている（npm run bump）', () => {
  const rec = JSON.parse(fs.readFileSync(RECORD, 'utf8'));
  const changed = rec.hash !== contentHash();
  assert.ok(!changed || rec.cache !== cacheName(), 'docs/ のファイルが変わっています。npm run bump でキャッシュ版を上げてください');
  assert.ok(!changed, 'tests/sw-version.json が古いままです。npm run bump を実行してください');
});
