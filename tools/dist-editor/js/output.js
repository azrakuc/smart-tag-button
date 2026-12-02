// 配布データの欄：ツリー（選択・チェック・並べ替え）、一括置換、重複の確認、書き出し。
/* global Sortable */
import { parseFile } from '../../../docs/js/io.js';
import { $, el, toast } from './dom.js';
import {
  mergeAppend, pickChecked, expandChecked, removeNode, reorder, replaceInContent, findDuplicateTags, removeDuplicateTags,
  buildExportFiles, validateFiles, counts, formatBytes, safeFilename,
} from './model.js';
import { createZip } from './zipwrite.js';
import { ws, changed, selection } from './workspace.js';
import { renderTree } from './tree.js';
import * as inspector from './inspector.js';

const open = new Set(); // 開いているカテゴリー・グループ（画面の状態だけ。保存しない）
const DOWNLOAD_REVOKE_MS = 10000;

function select(id) {
  if (id === ws.selectedId || !inspector.confirmLeave()) return;
  ws.selectedId = id;
  changed({ persist: false });
}

function check(id, on) {
  if (on) ws.outChecked.add(id);
  else ws.outChecked.delete(id);
  changed({ persist: false });
}

function sortable(ul, kind, parent) {
  if (typeof Sortable === 'undefined') return;
  Sortable.create(ul, {
    handle: '.drag',
    animation: 120,
    onEnd(evt) {
      const list = kind === 'category' ? ws.output : kind === 'group' ? parent.groups : parent.tags;
      if (reorder(list, evt.oldIndex, evt.newIndex)) changed();
    },
  });
}

// 選んでいる項目（追加・複製した直後の項目を含む）が見えるように、親を開く
function revealSelected() {
  const s = selection();
  if (!s || s.kind === 'category') return;
  open.add(s.cat.id);
  if (s.kind === 'tag') open.add(s.group.id);
}

export function render() {
  revealSelected();
  renderTree($('o-tree'), ws.output, {
    checked: ws.outChecked,
    onCheck: check,
    open,
    selectedId: ws.selectedId,
    onSelect: select,
    onSortable: sortable,
  });
  const c = counts(ws.output);
  $('o-counts').textContent = `カテゴリー ${c.categories}・グループ ${c.groups}・タグ ${c.tags}（チェック ${expandChecked(ws.output, ws.outChecked).size} 件）`;
}

// --- 上の操作 ---
async function openIntoOutput() {
  const files = [...$('o-open-file').files];
  $('o-open-file').value = '';
  let added = 0;
  let dups = 0;
  for (const file of files) {
    try {
      const r = await parseFile(file);
      const m = mergeAppend(ws.output, r.categories);
      ws.output = m.categories;
      added += m.addedTags;
      dups += m.duplicateTags;
    } catch (e) {
      toast(`${file.name}：${e.message}`, { ms: 5000 });
      return;
    }
  }
  changed();
  toast(`タグ ${added} 件を追加しました${dups ? `（同じものが ${dups} 件あったので追加していません）` : ''}`, { ms: 4000 });
}

function setAllOpen(on) {
  for (const c of ws.output) {
    for (const id of [c.id, ...c.groups.map((g) => g.id)]) {
      if (on) open.add(id);
      else open.delete(id);
    }
  }
  render();
}

function uncheckAll() {
  ws.outChecked.clear();
  changed({ persist: false });
}

function deleteChecked() {
  const ids = [...ws.outChecked];
  if (ids.length === 0) return toast('チェックしているものがありません');
  const n = expandChecked(ws.output, ws.outChecked).size;
  if (!confirm(`チェックしたもの（中身を含めて ${n} 件）を削除しますか？`)) return;
  for (const id of ids) removeNode(ws.output, id); // 親が先に消えていれば、子は見つからずに何もしない
  ws.outChecked.clear();
  changed();
}

function clearAll() {
  if (ws.output.length === 0) return;
  if (!confirm('配布データをすべて消しますか？（素材は残ります）')) return;
  ws.output = [];
  ws.outChecked.clear();
  ws.selectedId = null;
  changed();
}

// --- 一括 ---
const scopeIds = (scope) => (scope === 'checked' ? expandChecked(ws.output, ws.outChecked) : null);

function runReplace() {
  const find = $('b-find').value;
  if (!find) return toast('置き換える文字を入れてください');
  const ids = scopeIds($('b-scope').value);
  if (ids && ids.size === 0) return toast('チェックしているものがありません');
  const n = replaceInContent(ws.output, find, $('b-replace').value, ids);
  if (n === 0) return toast('一致するものはありませんでした');
  changed();
  toast(`${n} 件のタグの内容を置き換えました`);
}

function showDuplicates() {
  const list = $('b-dups-list');
  const dups = findDuplicateTags(ws.output);
  list.replaceChildren(...dups.map((d) => el('li', { textContent: `${d.cat.categoryName} > ${d.group.name} > ${d.tag.name}` })));
  if (dups.length === 0) list.append(el('li', { className: 'empty', textContent: '同じグループの中で、名前と内容が同じタグはありません。' }));
  $('b-dups-remove').hidden = dups.length === 0;
}

function removeDuplicates() {
  const n = removeDuplicateTags(ws.output);
  showDuplicates();
  if (n) {
    changed();
    toast(`${n} 件を削除しました`);
  }
}

// --- 書き出し ---
function exportTargets() {
  const scope = $('e-scope').value;
  if (scope === 'checked' && ws.outChecked.size === 0) return { error: 'チェックしているものがありません。' };
  const categories = scope === 'checked' ? pickChecked(ws.output, ws.outChecked) : ws.output;
  const files = buildExportFiles(categories, {
    split: $('e-split').value,
    baseName: $('e-name').value || 'tag-data',
    reassignIds: $('e-reassign').checked,
    format: $('e-format').value,
  });
  return validateFiles(files, { format: $('e-format').value });
}

function showReport(result) {
  const box = $('e-report');
  if (result.error) {
    box.replaceChildren(el('p', { className: 'error', textContent: result.error }));
    return;
  }
  const total = result.files.reduce((n, f) => n + f.bytes, 0);
  const nodes = [
    ...result.errors.map((t) => el('p', { className: 'error', textContent: `✖ ${t}` })),
    ...result.warnings.map((t) => el('p', { className: 'warn', textContent: `⚠ ${t}` })),
  ];
  if (result.errors.length === 0) nodes.push(el('p', { className: 'ok', textContent: `✔ アプリでそのまま読み込めます（${result.files.length} ファイル、合計 ${formatBytes(total)}）` }));
  const ul = el('ul', { className: 'files' });
  for (const f of result.files) {
    ul.append(el('li', { textContent: `${f.name} — カテゴリー ${f.counts.categories}・グループ ${f.counts.groups}・タグ ${f.counts.tags}（${formatBytes(f.bytes)}）` }));
  }
  nodes.push(ul);
  box.replaceChildren(...nodes);
}

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_REVOKE_MS);
}

function runExport() {
  const result = exportTargets();
  showReport(result);
  if (result.error || result.errors.length > 0) return toast('書き出せません。表示している問題を直してください', { ms: 4000 });
  if (result.files.length === 1) {
    const f = result.files[0];
    download(f.name, new Blob([f.text], { type: $('e-format').value === 'json' ? 'application/json' : 'text/yaml' }));
  } else {
    const zipName = `${safeFilename($('e-name').value || 'tag-data', 'tag-data')}.zip`;
    download(zipName, new Blob([createZip(result.files.map((f) => ({ name: f.name, text: f.text })))], { type: 'application/zip' }));
  }
  toast('書き出しました');
}

export function init() {
  $('o-add-cat').addEventListener('click', inspector.addCategory);
  $('o-open').addEventListener('click', () => $('o-open-file').click());
  $('o-open-file').addEventListener('change', openIntoOutput);
  $('o-expand').addEventListener('click', () => setAllOpen(true));
  $('o-collapse').addEventListener('click', () => setAllOpen(false));
  $('o-uncheck').addEventListener('click', uncheckAll);
  $('o-delete-checked').addEventListener('click', deleteChecked);
  $('o-clear').addEventListener('click', clearAll);
  $('b-run').addEventListener('click', runReplace);
  $('b-dups').addEventListener('click', showDuplicates);
  $('b-dups-remove').addEventListener('click', removeDuplicates);
  $('e-check').addEventListener('click', () => showReport(exportTargets()));
  $('e-run').addEventListener('click', runExport);
  render();
}
