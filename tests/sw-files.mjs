// Service Worker（docs/sw.js）がキャッシュするファイルの一覧と、アプリのファイルの中身のハッシュを求める。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DOCS = path.join(ROOT, 'docs');
export const SW = path.join(DOCS, 'sw.js');
export const RECORD = path.join(ROOT, 'tests', 'sw-version.json');

// docs/ のファイル（sw.js と隠しファイルを除く）を、相対パスで返す
export function appFiles(root = DOCS) {
  const out = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith('.')) continue;
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  walk(root);
  return out.filter((f) => f !== 'sw.js').sort();
}

// 改行をそろえるテキストファイルの拡張子（画像などのバイナリはそのまま使う）
const TEXT_EXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.md']);

// ハッシュに使う中身。テキストは改行を LF にそろえる。
// Windows（core.autocrlf=true）では checkout したファイルが CRLF になり、新しく作ったファイルは LF のままのことがあるため、
// そろえないと、中身が同じでも環境によってハッシュが変わってしまう。
export function hashBytes(file, bytes) {
  if (!TEXT_EXT.has(path.extname(file).toLowerCase())) return bytes;
  return Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
}

export const cacheName = () => fs.readFileSync(SW, 'utf8').match(/const CACHE = '([^']+)'/)[1];
export const assets = () => [...fs.readFileSync(SW, 'utf8').matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);

export function contentHash(root = DOCS) {
  const h = crypto.createHash('sha256');
  for (const f of appFiles(root)) h.update(f + '\0').update(hashBytes(f, fs.readFileSync(path.join(root, f))));
  return h.digest('hex');
}
