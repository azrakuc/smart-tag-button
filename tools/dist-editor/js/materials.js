// 素材の欄：既存の JSON、学習データセット、Civitai の説明文を開き、配布データ・内容づくりへ送る。
import { parseFile } from '../../../docs/js/io.js';
import { $, el, toast } from '../../../docs/js/ui.js';
import { mergeAppend, pickChecked, counts, newId, createGroup, createTag, LIMITS } from './model.js';
import { pairFiles, aggregateCaptions } from './dataset.js';
import { parseCivitaiText } from './civitai.js';
import { ws, changed, selection } from './workspace.js';
import { renderTree } from './tree.js';
import * as chips from './chips.js';
import { setThumbnail } from './inspector.js';

// ============ タブ ============
function showTab(name) {
  for (const b of document.querySelectorAll('.mtab')) b.classList.toggle('active', b.dataset.tab === name);
  for (const p of document.querySelectorAll('.mpanel')) p.hidden = p.id !== `m-${name}`;
}

// ============ JSON ============
// チェックと開閉の状態（画面の状態だけ。保存しない）：source.id → Set
const srcChecked = new Map();
const srcOpen = new Map();
const setOf = (map, id) => {
  if (!map.has(id)) map.set(id, new Set());
  return map.get(id);
};

export function renderSources() {
  const list = $('s-list');
  const filter = $('s-filter').value;
  list.replaceChildren();
  if (ws.sources.length === 0) {
    list.append(el('p', { className: 'empty', textContent: '「JSON / zip を開く」で、配布データの元にする JSON を開きます（アプリで書き出したもの、元の拡張機能のもの、zip）。' }));
    return;
  }
  for (const src of ws.sources) {
    const c = counts(src.categories);
    const close = el('button', { type: 'button', className: 'small', textContent: '閉じる' });
    close.addEventListener('click', () => closeSource(src));
    const body = el('div');
    list.append(el('section', { className: 'source' }, [
      el('div', { className: 'source-head' }, [
        el('strong', { textContent: src.name }),
        el('span', { className: 'hint', textContent: `カテゴリー ${c.categories}・グループ ${c.groups}・タグ ${c.tags}` }),
        close,
      ]),
      body,
    ]));
    const checked = setOf(srcChecked, src.id);
    renderTree(body, src.categories, {
      checked,
      open: setOf(srcOpen, src.id),
      filter,
      onCheck: (id, on) => {
        if (on) checked.add(id);
        else checked.delete(id);
        renderSources();
      },
    });
  }
}

async function openSources() {
  const files = [...$('s-open-file').files];
  $('s-open-file').value = '';
  for (const file of files) {
    try {
      const r = await parseFile(file);
      ws.sources.push({ id: newId(), name: file.name, categories: r.categories });
      const skipped = r.skippedCategories + r.skippedGroups + r.skippedTags;
      if (skipped) toast(`${file.name}：読めない項目 ${skipped} 件を読み飛ばしました`, { ms: 4000 });
    } catch (e) {
      toast(`${file.name}：${e.message}`, { ms: 5000 });
    }
  }
  changed();
}

function closeSource(src) {
  ws.sources = ws.sources.filter((s) => s !== src);
  srcChecked.delete(src.id);
  srcOpen.delete(src.id);
  changed();
}

// 表示中（絞り込みに一致する）のカテゴリー、またはグループをチェックする。
function checkVisible() {
  const q = $('s-filter').value.trim().toLowerCase();
  for (const src of ws.sources) {
    const checked = setOf(srcChecked, src.id);
    for (const cat of src.categories) {
      if (!q || cat.categoryName.toLowerCase().includes(q)) checked.add(cat.id);
      else for (const g of cat.groups) if (g.name.toLowerCase().includes(q)) checked.add(g.id);
    }
  }
  renderSources();
}

function uncheckSources() {
  srcChecked.clear();
  renderSources();
}

function copyChecked() {
  let added = 0;
  let dups = 0;
  let any = false;
  for (const src of ws.sources) {
    const checked = srcChecked.get(src.id);
    if (!checked || checked.size === 0) continue;
    any = true;
    const m = mergeAppend(ws.output, pickChecked(src.categories, checked));
    ws.output = m.categories;
    added += m.addedTags;
    dups += m.duplicateTags;
  }
  if (!any) return toast('素材でチェックしているものがありません');
  changed();
  toast(`配布データにタグ ${added} 件を追加しました${dups ? `（同じものが ${dups} 件あったので追加していません）` : ''}`, { ms: 4000 });
}

// ============ データセット ============
const TAG_ROWS_MAX = 500;
const IMAGE_PREVIEW_MAX = 200;
const dataset = { name: '', pairs: [], tags: [], checked: new Set(), urls: [], current: null };

function releaseUrls() {
  dataset.urls.forEach((u) => URL.revokeObjectURL(u));
  dataset.urls = [];
}

async function openDataset() {
  const files = [...$('d-folder').files];
  $('d-folder').value = '';
  if (files.length === 0) return;
  const listed = files.map((file) => ({ path: file.webkitRelativePath || file.name, file }));
  const { pairs, images, captions } = pairFiles(listed);
  try {
    const texts = await Promise.all(captions.map((c) => c.file.text()));
    releaseUrls();
    dataset.name = listed[0].path.split('/')[0] || '';
    dataset.pairs = pairs;
    dataset.tags = aggregateCaptions(texts);
    dataset.checked.clear();
    dataset.current = null;
    $('d-info').textContent = `${dataset.name}：画像 ${images.length} 枚、キャプション（.txt）${captions.length} 件、タグ ${dataset.tags.length} 種類`;
    renderDatasetTags();
    renderDatasetImages();
  } catch (e) {
    toast(`データセットを読めませんでした：${e.message}`, { ms: 5000 });
  }
}

function visibleDatasetTags() {
  const q = $('d-filter').value.trim().toLowerCase();
  const min = Math.max(1, Number($('d-min').value) || 1);
  return dataset.tags.filter((t) => t.count >= min && (!q || t.key.includes(q)));
}

function renderDatasetTags() {
  const box = $('d-tags');
  const visible = visibleDatasetTags();
  box.replaceChildren();
  if (dataset.tags.length === 0) {
    box.append(el('p', { className: 'empty', textContent: '学習データセットのフォルダ（画像と、同じ名前の .txt）を選ぶと、タグの出現数が並びます。' }));
    return;
  }
  for (const t of visible.slice(0, TAG_ROWS_MAX)) {
    const cb = el('input', { type: 'checkbox', checked: dataset.checked.has(t.key) });
    cb.addEventListener('change', () => {
      if (cb.checked) dataset.checked.add(t.key);
      else dataset.checked.delete(t.key);
      $('d-selected').textContent = `チェック ${dataset.checked.size} 件`;
    });
    box.append(el('label', { className: 'ds-tag' }, [cb, el('span', { textContent: t.text }), el('span', { className: 'count', textContent: String(t.count) })]));
  }
  if (visible.length > TAG_ROWS_MAX) box.append(el('p', { className: 'hint', textContent: `ほか ${visible.length - TAG_ROWS_MAX} 件（絞り込むと表示されます）` }));
  $('d-selected').textContent = `チェック ${dataset.checked.size} 件`;
}

function renderDatasetImages() {
  const box = $('d-images');
  box.replaceChildren();
  const withImage = dataset.pairs.filter((p) => p.image);
  for (const p of withImage.slice(0, IMAGE_PREVIEW_MAX)) {
    const url = URL.createObjectURL(p.image.file);
    dataset.urls.push(url);
    const btn = el('button', { type: 'button', className: 'ds-image', title: p.image.path }, [el('img', { src: url, alt: '', loading: 'lazy' })]);
    btn.addEventListener('click', () => pickImage(p, btn));
    box.append(btn);
  }
  if (withImage.length > IMAGE_PREVIEW_MAX) box.append(el('p', { className: 'hint', textContent: `最初の ${IMAGE_PREVIEW_MAX} 枚だけを表示しています。` }));
  $('d-image-actions').hidden = true;
}

function pickImage(pair, btn) {
  dataset.current = pair;
  for (const b of $('d-images').querySelectorAll('.ds-image')) b.classList.toggle('on', b === btn);
  $('d-image-name').textContent = pair.image.path;
  $('d-use-caption').disabled = !pair.caption;
  $('d-image-actions').hidden = false;
}

// チェックしたタグを、出現数の多い順で内容づくりへ送る
function sendDatasetTags() {
  const picked = dataset.tags.filter((t) => dataset.checked.has(t.key)).map((t) => t.text);
  if (picked.length === 0) return toast('タグをチェックしてください');
  chips.receive({ text: picked.join(', '), selectAll: true });
}

function checkVisibleDatasetTags(on) {
  for (const t of visibleDatasetTags().slice(0, TAG_ROWS_MAX)) {
    if (on) dataset.checked.add(t.key);
    else dataset.checked.delete(t.key);
  }
  renderDatasetTags();
}

async function useCaption() {
  const p = dataset.current;
  if (!p || !p.caption) return;
  chips.receive({ text: await p.caption.file.text() });
}

// ============ Civitai ============
function addCivitai(text, fileName) {
  const r = parseCivitaiText(text, fileName);
  if (r.candidates.length === 0) {
    toast(`${fileName || '貼り付けた文'}：タグ列が見つかりませんでした`, { ms: 4000 });
    return false;
  }
  ws.civitai.push({ id: newId(), ...r });
  return true;
}

async function openCivitai() {
  const files = [...$('v-open-file').files];
  $('v-open-file').value = '';
  let ok = 0;
  for (const file of files) if (addCivitai(await file.text(), file.name)) ok++;
  if (ok) changed();
}

function readPasted() {
  const text = $('v-paste').value;
  if (!text.trim()) return toast('説明文を貼り付けてください');
  if (addCivitai(text, $('v-paste-title').value.trim() || '貼り付けた文')) {
    $('v-paste').value = '';
    changed();
  }
}

const fitName = (name) => (name.length > LIMITS.name ? `${name.slice(0, LIMITS.name - 1)}…` : name);

// 候補をタグとして、選択中のグループに足す
function addCandidate(model, cand) {
  const s = selection();
  if (!s || !s.group) return toast('追加先のグループ（またはタグ）を、配布データで選んでください', { ms: 3000 });
  if (cand.content.length > LIMITS.content) return toast(`内容が ${LIMITS.content} 文字を超えています`, { ms: 3000 });
  const name = fitName(cand.label || model.title);
  if (s.group.tags.some((t) => t.name === name && t.content === cand.content)) return toast('同じ名前と内容のタグがすでにあります');
  s.group.tags.push(createTag(name, cand.content));
  changed();
  toast(`「${name}」を追加しました`);
}

// モデルの候補を全部、新しいグループ（名前はモデル名）として、選択中のカテゴリーに足す
function addModelAsGroup(model) {
  const s = selection();
  if (!s) return toast('追加先のカテゴリーを、配布データで選んでください', { ms: 3000 });
  const groupName = fitName(model.title || 'Civitai');
  let group = s.cat.groups.find((g) => g.name === groupName);
  if (!group) {
    group = createGroup(groupName);
    s.cat.groups.push(group);
  }
  let added = 0;
  let skipped = 0;
  model.candidates.forEach((cand, i) => {
    const name = fitName(cand.label || `タグ ${i + 1}`);
    if (cand.content.length > LIMITS.content || group.tags.some((t) => t.name === name && t.content === cand.content)) {
      skipped++;
      return;
    }
    group.tags.push(createTag(name, cand.content));
    added++;
  });
  ws.selectedId = group.id;
  changed();
  toast(`「${groupName}」にタグ ${added} 件を追加しました${skipped ? `（重複・長すぎで ${skipped} 件を除外）` : ''}`, { ms: 4000 });
}

export function renderCivitai() {
  const list = $('v-list');
  list.replaceChildren();
  if (ws.civitai.length === 0) {
    list.append(el('p', { className: 'empty', textContent: 'civitai-my-list などで保存した説明文の .md を開くか、説明文を貼り付けると、タグ列の候補が並びます。' }));
    return;
  }
  for (const model of ws.civitai) {
    const close = el('button', { type: 'button', className: 'small', textContent: '閉じる' });
    close.addEventListener('click', () => {
      ws.civitai = ws.civitai.filter((m) => m !== model);
      changed();
    });
    const addAll = el('button', { type: 'button', className: 'small', textContent: '全部をグループとして追加' });
    addAll.addEventListener('click', () => addModelAsGroup(model));
    const rows = model.candidates.map((cand) => {
      const toChips = el('button', { type: 'button', className: 'small', textContent: '内容づくりへ' });
      toChips.addEventListener('click', () => chips.receive({ text: cand.content, name: cand.label, selectAll: true }));
      const add = el('button', { type: 'button', className: 'small', textContent: 'タグとして追加' });
      add.addEventListener('click', () => addCandidate(model, cand));
      return el('li', { className: 'cand' }, [
        el('div', { className: 'cand-label', textContent: cand.label || '（名前なし）' }),
        el('div', { className: 'sub', textContent: cand.content }),
        el('div', { className: 'row' }, [toChips, add]),
      ]);
    });
    list.append(el('section', { className: 'source' }, [
      el('div', { className: 'source-head' }, [
        el('strong', { textContent: model.title }),
        el('span', { className: 'hint', textContent: `候補 ${model.candidates.length} 件${model.baseModels.length ? `・${model.baseModels.join(', ')}` : ''}` }),
        addAll,
        close,
      ]),
      el('ul', { className: 'cands' }, rows),
    ]));
  }
}

export function render() {
  renderSources();
  renderCivitai();
}

export function init() {
  for (const b of document.querySelectorAll('.mtab')) b.addEventListener('click', () => showTab(b.dataset.tab));
  // JSON
  $('s-open').addEventListener('click', () => $('s-open-file').click());
  $('s-open-file').addEventListener('change', openSources);
  $('s-filter').addEventListener('input', renderSources);
  $('s-check-visible').addEventListener('click', checkVisible);
  $('s-uncheck').addEventListener('click', uncheckSources);
  $('s-copy').addEventListener('click', copyChecked);
  // データセット
  $('d-pick').addEventListener('click', () => $('d-folder').click());
  $('d-folder').addEventListener('change', openDataset);
  $('d-filter').addEventListener('input', renderDatasetTags);
  $('d-min').addEventListener('input', renderDatasetTags);
  $('d-check-visible').addEventListener('click', () => checkVisibleDatasetTags(true));
  $('d-uncheck').addEventListener('click', () => checkVisibleDatasetTags(false));
  $('d-send').addEventListener('click', sendDatasetTags);
  $('d-use-thumb').addEventListener('click', () => dataset.current && setThumbnail(dataset.current.image.file));
  $('d-use-caption').addEventListener('click', useCaption);
  // Civitai
  $('v-open').addEventListener('click', () => $('v-open-file').click());
  $('v-open-file').addEventListener('change', openCivitai);
  $('v-paste-read').addEventListener('click', readPasted);
  showTab('json');
  renderDatasetTags();
  render();
}
