// 作業中の状態と、その自動保存。
// 保存先はアプリ本体とは別の IndexedDB（smart-tag-button-dist-editor）。アプリの登録データ（smart-tag-button）には触れない。
// 保存するもの：素材の JSON、配布データ、Civitai の候補。データセットのファイルと、チェックの状態は保存しない。
import { normalizeCategories, locate } from './model.js';

function allIds(categories) {
  const ids = new Set();
  for (const c of categories) {
    ids.add(c.id);
    for (const g of c.groups) {
      ids.add(g.id);
      for (const t of g.tags) ids.add(t.id);
    }
  }
  return ids;
}

const DB_NAME = 'smart-tag-button-dist-editor';
const STORE = 'kv';
const KEY = 'workspace';
const FORMAT_VERSION = 1;
const SAVE_DELAY_MS = 400;

export const ws = {
  sources: [], // [{ id, name, categories }]
  output: [], // 配布データ（categories）
  civitai: [], // [{ id, title, baseModels, candidates: [{ label, content }] }]
  selectedId: null, // 配布データで選んでいる項目
  outChecked: new Set(), // 配布データでチェックしている項目（書き出し・置換の範囲）
};

// 配布データで選んでいる項目と、その親。{ kind, cat, group, tag }（選んでいなければ null）
export const selection = () => (ws.selectedId ? locate(ws.output, ws.selectedId) : null);

// タグを足す先のグループ（グループかタグを選んでいるとき）。
export const targetGroup = () => {
  const s = selection();
  return s && s.group ? s : null;
};

const listeners = { change: new Set(), status: new Set() };
export const onChange = (fn) => listeners.change.add(fn);
export const onStatus = (fn) => listeners.status.add(fn);
const setStatus = (s) => listeners.status.forEach((fn) => fn(s));

let dbPromise;
function openDb() {
  dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

// 読み込みに失敗したときは保存を止める（壊れたまま空の状態で上書きしないため）。
let saveBlocked = false;

export async function load() {
  try {
    const db = await openDb();
    const data = await new Promise((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (data === undefined) return;
    if (!data || data.version !== FORMAT_VERSION) throw new Error('保存されている作業の形式が正しくありません。');
    // アプリと同じ検証を通す（形の崩れたデータで画面が止まらないように）
    ws.sources = (Array.isArray(data.sources) ? data.sources : [])
      .filter((s) => s && Array.isArray(s.categories))
      .map((s) => ({ id: String(s.id), name: String(s.name), categories: normalizeCategories(s.categories).categories }));
    ws.output = normalizeCategories(Array.isArray(data.output) ? data.output : []).categories;
    ws.civitai = Array.isArray(data.civitai) ? data.civitai : [];
  } catch (e) {
    saveBlocked = true;
    setStatus({ kind: 'error', text: `作業を読み込めませんでした。上書きしないよう、自動保存を止めています。（${e.message}）` });
  }
}

async function save() {
  const db = await openDb();
  const value = { version: FORMAT_VERSION, sources: ws.sources, output: ws.output, civitai: ws.civitai };
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('保存が中止されました。'));
  });
}

let timer;
let pending = Promise.resolve();
function scheduleSave() {
  if (saveBlocked) return;
  setStatus({ kind: 'saving', text: '保存中…' });
  clearTimeout(timer);
  timer = setTimeout(() => {
    pending = save()
      .then(() => setStatus({ kind: 'saved', text: '自動保存済み' }))
      .catch((e) => setStatus({ kind: 'error', text: `保存に失敗しました：${e.message}` }));
  }, SAVE_DELAY_MS);
}

// 保存の完了を待つ（テストと、ページを離れる前の確認用）。
export const flush = async () => {
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
    if (!saveBlocked) pending = save().then(() => setStatus({ kind: 'saved', text: '自動保存済み' }));
  }
  await pending;
};

// 状態を変えたあとに呼ぶ。画面を描き直し、保存する（persist: false なら保存しない。選択の変更など）。
export function changed({ persist = true } = {}) {
  // 消えた項目の選択とチェックを外す
  const alive = allIds(ws.output);
  if (ws.selectedId && !alive.has(ws.selectedId)) ws.selectedId = null;
  for (const id of ws.outChecked) if (!alive.has(id)) ws.outChecked.delete(id);
  listeners.change.forEach((fn) => fn());
  if (persist) scheduleSave();
}
