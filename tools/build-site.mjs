// 公開サイトの組み立て：アプリ（docs/）をサイトの直下に、加工ツール（tools/dist-editor/）を /editor/ に、
// 配布する辞書（dictionaries/）を /dictionaries/ に並べて、_site/ に書き出す。ソースのフォルダは分けたまま、公開するときにだけ組み合わせる。
// ツールがアプリのモジュール（docs/js）を読む相対パスは、公開後の置き場に合わせて書き換える（SPEC 19 章）。
//
// 使い方：npm run build:site
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = path.join(ROOT, '_site');
const REWRITE_EXT = new Set(['.html', '.js', '.css']);
const SKIP_EXT = new Set(['.md']); // 説明文書は公開しない（リポジトリで読む）

// 「../../../docs/js/」→「../../js/」：ソースの置き場（tools/dist-editor、ルートから 2 段）から、公開後の置き場（editor、ルートから 1 段）へ。
// 「../」が 1 つ減り、「docs/」がなくなる。
export const rewriteToolPaths = (text) => text.replace(/((?:\.\.\/)+)docs\//g, (_, ups) => ups.slice(3));

function copyDir(from, to, { rewrite = false } = {}) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) {
      copyDir(src, dest, { rewrite });
    } else if (!SKIP_EXT.has(path.extname(entry.name))) {
      if (rewrite && REWRITE_EXT.has(path.extname(entry.name))) fs.writeFileSync(dest, rewriteToolPaths(fs.readFileSync(src, 'utf8')));
      else fs.copyFileSync(src, dest);
    }
  }
}

export function buildSite(out = DEFAULT_OUT, root = ROOT) {
  if (path.resolve(out) === path.resolve(root) || path.resolve(root).startsWith(path.resolve(out) + path.sep)) {
    throw new Error(`出力先が不正です: ${out}`);
  }
  fs.rmSync(out, { recursive: true, force: true });
  copyDir(path.join(root, 'docs'), out);
  copyDir(path.join(root, 'tools', 'dist-editor'), path.join(out, 'editor'), { rewrite: true });
  copyDir(path.join(root, 'dictionaries'), path.join(out, 'dictionaries'));
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`公開サイトを組み立てました：${buildSite()}`);
}
