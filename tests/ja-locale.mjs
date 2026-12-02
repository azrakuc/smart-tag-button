// テストの表示言語を日本語にそろえる。import の最初に置く（アプリの i18n.js が、読み込み時に navigator.language を見るため）。
// CI（英語の環境）でも、日本語のメッセージを確かめるテストが同じ結果になるようにする。
Object.defineProperty(globalThis, 'navigator', { value: { language: 'ja-JP', userAgent: 'node', platform: 'test', maxTouchPoints: 0 }, configurable: true });
