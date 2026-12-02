// 画面まわりの小さな道具。ユーザーのデータは必ず textContent で表示する（innerHTML は使わない）。
// アプリ本体の ui.js と同じ使い方だが、ui.js は読み込んだだけで localStorage を読むため、ツールでは使わず、ここに持つ。

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const TOAST_MS = 2200;
let toastTimer;
export function toast(message, { ms = TOAST_MS } = {}) {
  const box = $('toast');
  box.replaceChildren(el('span', { textContent: message }));
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, ms);
}
