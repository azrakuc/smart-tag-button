// 旧キー（itb:）の引き継ぎ。アプリ本体（app.js）だけが、いちばん先に読み込む。
// 読み込んだだけで localStorage を書き換えるので、アプリ以外（配布データ加工ツールなど）は読み込まない。
// （同じオリジンで動くほかのページが、アプリの保存データを書き換えないようにするため）
//
// キーの接頭辞は smart-tag-button:（旧：itb:）。旧キーの値は、新キーが空のときだけコピーし、コピーできたら旧キーは消す。
// 言語の設定（i18n.js が読み込み時に読む）より前に実行する必要があるため、app.js の最初の import にする。
const LEGACY_PREFIX = 'itb:';
const PREFIX = 'smart-tag-button:';

export function migrateLegacyKeys() {
  try {
    const legacy = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LEGACY_PREFIX)) legacy.push(k);
    }
    for (const k of legacy) {
      const next = PREFIX + k.slice(LEGACY_PREFIX.length);
      if (localStorage.getItem(next) === null) localStorage.setItem(next, localStorage.getItem(k));
      if (localStorage.getItem(next) !== null) localStorage.removeItem(k);
    }
  } catch {
    // 使えない環境では、移行するものもない
  }
}

migrateLegacyKeys();
