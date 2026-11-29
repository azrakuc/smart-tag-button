// 配布データ加工ツールを開くための、ローカル専用の簡易サーバー。
// ツールはアプリ本体（docs/js）のモジュールを読み込むため、リポジトリの直下を配る（127.0.0.1 だけで待ち受ける）。
//
// 使い方：npm run editor  →  表示された URL をブラウザ（PC の Chrome / Edge）で開く
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PORT = 8010;
const EDITOR_PATH = '/tools/dist-editor/';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
};

// root の中のファイルだけを配る。port に 0 を渡すと空いている番号を使う。
export function startStaticServer(root = ROOT, port = DEFAULT_PORT) {
  const server = http.createServer((req, res) => {
    let file;
    try {
      file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    } catch {
      return res.writeHead(400).end();
    }
    if (file !== root && !file.startsWith(root + path.sep)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}${EDITOR_PATH}`,
      close: () => new Promise((r) => server.close(r)),
    }));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2]) || DEFAULT_PORT;
  startStaticServer(ROOT, port)
    .then(({ url }) => console.log(`配布データ加工ツール：${url}\n（止めるときは Ctrl+C）`))
    .catch((e) => {
      console.error(`サーバーを起動できませんでした：${e.message}`);
      process.exitCode = 1;
    });
}
