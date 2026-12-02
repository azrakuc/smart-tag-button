// 管理画面：カテゴリー > グループ > タグ の登録、設定、データの読み書き。
import { state, onChange, commit, updateSettings, catTags, locateTag } from './state.js';
import { newId, normalizeRandom } from './storage.js';
import { SEPARATORS } from './tags.js';
import { resizeImage } from './image.js';
import * as IO from './io.js';
import * as Extract from './extract.js';
import { tr, onLang, locale } from './i18n.js';
import { $, el, toast } from './ui.js';

let selCatId = null;
let selGroupId = null;

const selCat = () => state.categories.find((c) => c.id === selCatId) || null;
const selGroup = () => selCat()?.groups.find((g) => g.id === selGroupId) || null;

// --- 描画 ---
const handle = () => el('span', { className: 'drag-handle', textContent: '☰' });
const emptyItem = (text) => el('li', { className: 'empty small', textContent: text });

function renderCats() {
  const list = $('m-cats');
  list.replaceChildren();
  for (const cat of state.categories) {
    const name = el('button', { type: 'button', className: 'm-main' }, [
      el('span', { textContent: tr(`${cat.categoryName}（${catTags(cat).length}）`, `${cat.categoryName} (${catTags(cat).length})`) }),
    ]);
    const badge = catRandomBadge(cat);
    if (badge) name.append(el('span', { className: 'm-sub', textContent: badge }));
    name.addEventListener('click', () => {
      selCatId = cat.id;
      selGroupId = null;
      render();
    });
    const edit = el('button', { type: 'button', className: 'btn', textContent: tr('編集', 'Edit') });
    edit.addEventListener('click', () => openCatDialog(cat.id));
    list.append(el('li', { className: 'm-item' + (cat.id === selCatId ? ' active' : '') }, [handle(), name, edit]));
  }
  if (state.categories.length === 0) list.append(emptyItem(tr('カテゴリーがありません。', 'No categories.')));
}

// グループ一覧に出す、ランダム設定の短い表示（固定のときは出さない）
function randomBadge(group) {
  if (group.random?.mode === 'random') return tr(`🎲 ランダム ${group.random.count} 個`, `🎲 Random: ${group.random.count}`);
  if (group.random?.mode === 'off') return tr('🎲 対象外', '🎲 Excluded');
  return '';
}

function catRandomBadge(cat) {
  if (cat.random?.mode === 'random') return tr(`🎲 全体から ${cat.random.count} 個`, `🎲 ${cat.random.count} from the whole category`);
  if (cat.random?.mode === 'off') return tr('🎲 対象外', '🎲 Excluded');
  return '';
}

// ランダムの選択肢と「いくつ選ぶか」の欄をそろえる
function syncCountField(selectId, fieldId) {
  $(fieldId).hidden = $(selectId).value !== 'random';
}

function readRandom(selectId, countId) {
  return normalizeRandom({ mode: $(selectId).value, count: $(countId).value });
}

function applyRandom(group, random) {
  if (random) group.random = random;
  else delete group.random;
}

function renderGroups() {
  const list = $('m-groups');
  list.replaceChildren();
  const cat = selCat();
  $('m-groups-title').textContent = cat ? tr(`「${cat.categoryName}」のグループ`, `Groups in "${cat.categoryName}"`) : tr('グループ', 'Groups');
  if (!cat) return list.append(emptyItem(tr('カテゴリーを選んでください。', 'Select a category.')));
  for (const group of cat.groups) {
    const name = el('button', { type: 'button', className: 'm-main' }, [
      el('span', { textContent: tr(`${group.name}（${group.tags.length}）`, `${group.name} (${group.tags.length})`) }),
    ]);
    const badge = randomBadge(group);
    if (badge) name.append(el('span', { className: 'm-sub', textContent: badge }));
    name.addEventListener('click', () => {
      selGroupId = group.id;
      render();
    });
    const edit = el('button', { type: 'button', className: 'btn', textContent: tr('編集', 'Edit') });
    edit.addEventListener('click', () => openGroupDialog(group.id));
    list.append(el('li', { className: 'm-item' + (group.id === selGroupId ? ' active' : '') }, [handle(), name, edit]));
  }
  if (cat.groups.length === 0) list.append(emptyItem(tr('グループがありません。', 'No groups.')));
}

function renderTags() {
  const list = $('m-tags');
  list.replaceChildren();
  const group = selGroup();
  $('m-tags-title').textContent = group ? tr(`「${group.name}」のタグ`, `Tags in "${group.name}"`) : tr('タグ', 'Tags');
  if (!group) return list.append(emptyItem(tr('グループを選んでください。', 'Select a group.')));
  for (const tag of group.tags) {
    const thumb = el('div', { className: 'm-thumb' });
    if (tag.thumbnail) thumb.append(el('img', { src: tag.thumbnail, alt: '', draggable: false }));
    const text = el('button', { type: 'button', className: 'm-main' }, [
      el('strong', { textContent: tag.name }),
      el('span', { className: 'm-sub', textContent: tag.content }),
    ]);
    text.addEventListener('click', () => openTagDialog(tag.id));
    list.append(el('li', { className: 'm-item' }, [handle(), thumb, text]));
  }
  if (group.tags.length === 0) list.append(emptyItem(tr('タグがありません。', 'No tags.')));
}

async function renderSettings() {
  $('s-order').value = state.settings.tagOrder === 'tap' ? 'tap' : 'group';
  $('s-separator').value = Object.keys(SEPARATORS).find((k) => SEPARATORS[k] === state.settings.separator) || 'comma-space';
  const last = state.meta.lastExportedAt;
  $('d-last').textContent = last ? tr('最終エクスポート：', 'Last export: ') + new Date(last).toLocaleString(locale()) : tr('まだエクスポートしていません。定期的にバックアップしてください。', "You haven't exported yet. Please back up regularly.");
  if (navigator.storage?.estimate) {
    const { usage } = await navigator.storage.estimate();
    $('s-storage').textContent = tr('ストレージ使用量：', 'Storage used: ') + `${((usage || 0) / 1024 / 1024).toFixed(2)} MB`;
  }
}

// 一覧（カテゴリー・グループ・タグ）は、それぞれ一覧の中だけスクロールする。
// 描き直しても、スクロールの位置が先頭に戻らないようにする。
//   content … 一覧に出す中身が変わったら（別のカテゴリーのグループなど）、先頭に戻す
//   active  … 選択中の項目が変わったときだけ、その項目が見える位置まで動かす
const listState = new Map();
function withScroll(list, content, active, build) {
  const prev = listState.get(list.id);
  const top = list.scrollTop;
  build();
  list.scrollTop = prev && prev.content === content ? top : 0;
  if (!prev || prev.active !== active || prev.content !== content) {
    const item = list.querySelector('.m-item.active');
    if (item && list.clientHeight > 0) {
      const a = item.getBoundingClientRect();
      const l = list.getBoundingClientRect();
      if (a.top < l.top) list.scrollTop -= l.top - a.top;
      else if (a.bottom > l.bottom) list.scrollTop += a.bottom - l.bottom;
    }
  }
  listState.set(list.id, { content, active });
}

let dirty = false;

function render() {
  if ($('view-manager').hidden) {
    dirty = true; // 管理画面を開いたときに描く（show を参照）
    return;
  }
  dirty = false;
  if (!selCat()) selCatId = state.categories[0]?.id ?? null;
  if (!selGroup()) selGroupId = selCat()?.groups[0]?.id ?? null;
  withScroll($('m-cats'), 'cats', selCatId, renderCats);
  withScroll($('m-groups'), selCatId, selGroupId, renderGroups);
  withScroll($('m-tags'), selGroupId, null, renderTags);
  renderSettings();
  Extract.refresh();
}

// --- カテゴリー編集 ---
let editingCatId = null;

function openCatDialog(id) {
  editingCatId = id;
  const cat = state.categories.find((c) => c.id === id);
  $('c-title').textContent = cat ? tr('カテゴリーを編集', 'Edit category') : tr('カテゴリーを追加', 'Add category');
  $('c-name').value = cat ? cat.categoryName : '';
  $('c-del').hidden = !cat;
  $('c-random').value = cat?.random?.mode || 'groups';
  $('c-count').value = String(cat?.random?.count || 1);
  syncCountField('c-random', 'c-count-field');
  $('c-random-note').hidden = $('c-random').value !== 'random';
  $('dlg-cat').showModal();
}

async function saveCat() {
  const name = $('c-name').value.trim();
  if (!name) return toast(tr('カテゴリー名を入力してください', 'Enter a category name'));
  const cat = state.categories.find((c) => c.id === editingCatId);
  if (cat) {
    cat.categoryName = name;
    applyRandom(cat, readRandom('c-random', 'c-count'));
  } else {
    const created = { id: newId(), categoryName: name, groups: [] };
    applyRandom(created, readRandom('c-random', 'c-count'));
    state.categories.push(created);
    selCatId = created.id;
    selGroupId = null;
  }
  $('dlg-cat').close();
  await commit();
}

async function deleteCat() {
  const cat = state.categories.find((c) => c.id === editingCatId);
  if (!cat) return;
  if (!confirm(tr(`カテゴリー「${cat.categoryName}」を削除しますか？\n中のグループ（${cat.groups.length} 件）とタグ（${catTags(cat).length} 件）もすべて削除されます。`, `Delete the category "${cat.categoryName}"?\nIts groups (${cat.groups.length}) and tags (${catTags(cat).length}) will also be deleted.`))) return;
  state.categories = state.categories.filter((c) => c.id !== cat.id);
  $('dlg-cat').close();
  await commit();
}

// --- グループ編集 ---
let editingGroupId = null;

function openGroupDialog(id) {
  if (!selCat()) return toast(tr('先にカテゴリーを追加してください', 'Add a category first'));
  editingGroupId = id;
  const group = selCat().groups.find((g) => g.id === id);
  $('g-title').textContent = group ? tr('グループを編集', 'Edit group') : tr('グループを追加', 'Add group');
  $('g-name').value = group ? group.name : '';
  $('g-del').hidden = !group;
  $('g-random').value = group?.random?.mode || 'fixed';
  $('g-count').value = String(group?.random?.count || 1);
  syncCountField('g-random', 'g-count-field');
  $('dlg-group').showModal();
}

async function saveGroup() {
  const name = $('g-name').value.trim();
  if (!name) return toast(tr('グループ名を入力してください', 'Enter a group name'));
  const cat = selCat();
  const group = cat.groups.find((g) => g.id === editingGroupId);
  const random = readRandom('g-random', 'g-count');
  if (group) {
    group.name = name;
    applyRandom(group, random);
  } else {
    const created = { id: newId(), name, tags: [] };
    applyRandom(created, random);
    cat.groups.push(created);
    selGroupId = created.id;
  }
  $('dlg-group').close();
  await commit();
}

async function deleteGroup() {
  const cat = selCat();
  const group = cat?.groups.find((g) => g.id === editingGroupId);
  if (!group) return;
  if (!confirm(tr(`グループ「${group.name}」を削除しますか？\n中のタグ（${group.tags.length} 件）もすべて削除されます。`, `Delete the group "${group.name}"?\nIts tags (${group.tags.length}) will also be deleted.`))) return;
  cat.groups = cat.groups.filter((g) => g !== group);
  $('dlg-group').close();
  await commit();
}

// --- タグ編集 ---
let editingTagId = null;
let thumb = null;          // ダイアログに表示中のサムネイル（data URL）
let thumbTask = null;      // 縮小処理の最中は Promise が入る

function setThumb(url) {
  thumb = url || null;
  $('t-thumb-box').hidden = !thumb;
  if (thumb) $('t-thumb').src = thumb;
  else $('t-thumb').removeAttribute('src');
}

// 選んだカテゴリーのグループを、グループの選択肢に入れる。
function fillGroupSelect(catId, groupId) {
  const cat = state.categories.find((c) => c.id === catId);
  const groups = cat ? cat.groups : [];
  $('t-group').replaceChildren(...groups.map((g) => el('option', { value: g.id, textContent: g.name })));
  if (groups.some((g) => g.id === groupId)) $('t-group').value = groupId;
}

function openTagDialog(id) {
  if (state.categories.length === 0) return toast(tr('先にカテゴリーを追加してください', 'Add a category first'));
  const found = id ? locateTag(id) : null;
  const cat = found ? found.cat : selCat();
  const group = found ? found.group : selGroup();
  if (!found && !group) return toast(tr('先にグループを追加してください', 'Add a group first'));
  editingTagId = id;
  $('t-title').textContent = found ? tr('タグを編集', 'Edit tag') : tr('タグを追加', 'Add tag');
  $('t-name').value = found ? found.tag.name : '';
  $('t-content').value = found ? found.tag.content : '';
  $('t-cat').replaceChildren(...state.categories.map((c) => el('option', { value: c.id, textContent: c.categoryName })));
  $('t-cat').value = cat.id;
  fillGroupSelect(cat.id, group?.id);
  $('t-file').value = '';
  thumbTask = null;
  setThumb(found ? found.tag.thumbnail : null);
  $('t-del').hidden = !found;
  $('t-dup').hidden = !found;
  $('dlg-tag').showModal();
}

async function saveTag() {
  const name = $('t-name').value.trim();
  const content = $('t-content').value.trim();
  if (!name || !content) return toast(tr('名前と内容を入力してください', 'Enter a name and content'));
  const destCat = state.categories.find((c) => c.id === $('t-cat').value);
  const dest = destCat?.groups.find((g) => g.id === $('t-group').value);
  if (!dest) return toast(tr('グループを選んでください（先にグループを追加してください）', 'Select a group (add a group first)'));
  if (thumbTask) {
    try { await thumbTask; } catch { /* 失敗は選択時に表示済み */ }
  }
  const found = editingTagId ? locateTag(editingTagId) : null;
  if (found) {
    Object.assign(found.tag, { name, content, thumbnail: thumb });
    if (found.group !== dest) {
      found.group.tags = found.group.tags.filter((t) => t !== found.tag);
      dest.tags.push(found.tag);
    }
  } else {
    dest.tags.push({ id: newId(), name, content, thumbnail: thumb });
  }
  selCatId = destCat.id;
  selGroupId = dest.id;
  $('dlg-tag').close();
  await commit();
}

async function duplicateTag() {
  const found = locateTag(editingTagId);
  if (!found) return;
  const i = found.group.tags.indexOf(found.tag);
  found.group.tags.splice(i + 1, 0, { ...found.tag, id: newId(), name: `${found.tag.name}${tr('(コピー)', ' (copy)')}`.slice(0, 100) });
  $('dlg-tag').close();
  await commit();
  toast(tr('複製しました', 'Duplicated'));
}

async function deleteTag() {
  const found = locateTag(editingTagId);
  if (!found) return;
  if (!confirm(tr(`タグ「${found.tag.name}」を削除しますか？`, `Delete the tag "${found.tag.name}"?`))) return;
  found.group.tags = found.group.tags.filter((t) => t !== found.tag);
  $('dlg-tag').close();
  await commit();
}

// --- インポート ---
let pending = null;

async function onFileChosen() {
  const file = $('d-file').files[0];
  $('d-file').value = '';
  if (!file) return;
  try {
    pending = await IO.parseFile(file);
  } catch (e) {
    pending = null;
    alert(tr('読み込めませんでした。\n', 'Could not import.\n') + e.message + tr('\n\n今のデータは変更されていません。', '\n\nYour current data was not changed.'));
    return;
  }
  const lines = [];
  if (pending.sourceFiles) lines.push(tr(`zip 内の JSON / YAML：${pending.sourceFiles} 件`, `JSON / YAML files in the zip: ${pending.sourceFiles}`));
  lines.push(
    tr(`カテゴリー：${pending.categories.length} 件`, `Categories: ${pending.categories.length}`),
    tr(`グループ：${IO.countGroups(pending.categories)} 件`, `Groups: ${IO.countGroups(pending.categories)}`),
    tr(`タグ：${IO.countTags(pending.categories)} 件`, `Tags: ${IO.countTags(pending.categories)}`),
  );
  const { skippedCategories: sc, skippedGroups: sg, skippedTags: st } = pending;
  if (sc || sg || st) {
    lines.push(tr(`読み飛ばし：カテゴリー ${sc} 件、グループ ${sg} 件、タグ ${st} 件（不正な内容、または大きすぎる項目）`, `Skipped: ${sc} categories, ${sg} groups, ${st} tags (invalid or too large)`));
  }
  $('i-summary').textContent = lines.join('\n');
  $('dlg-import').showModal();
}

async function applyImport(mode) {
  if (!pending) return;
  const data = pending;
  pending = null;
  $('dlg-import').close();
  if (mode === 'replace') {
    // 置き換える前に、今のデータを書き出す。書き出せなかったとき（キャンセル・失敗）は、続けるか確かめる。
    if (state.categories.length > 0 && !state.readOnly) {
      let saved = false;
      try {
        saved = await IO.exportBackup();
      } catch {
        saved = false;
      }
      const msg = saved
        ? tr('今のデータのバックアップを書き出しました。保存できたことを確かめてから、置き換えてください。\n\n今のデータを置き換えますか？', 'A backup of your current data has been exported. Make sure it was saved before replacing.\n\nReplace your current data?')
        : tr('バックアップを書き出せませんでした（またはキャンセルしました）。\n\nバックアップなしで、今のデータを置き換えますか？', 'The backup could not be exported (or was cancelled).\n\nReplace your current data without a backup?');
      if (!confirm(msg)) return toast(tr('置き換えをやめました', 'Replace cancelled'));
    }
    state.readOnly = false; // 意図して全部を置き換えるので、保存の停止を解除する
    state.categories = data.categories;
    selCatId = null;
    selGroupId = null;
    if (await commit()) toast(tr('全置換しました', 'Replaced all data'));
  } else {
    const { categories, addedTags, duplicateTags, thumbnailAdded } = IO.mergeAppend(state.categories, data.categories);
    state.categories = categories;
    if (await commit()) toast(tr(`追加しました（タグ ${addedTags} 件、重複 ${duplicateTags} 件は読み込まず${thumbnailAdded ? `、サムネイルを ${thumbnailAdded} 件に追記` : ''}）`, `Added ${addedTags} tags (${duplicateTags} duplicates were skipped${thumbnailAdded ? `, thumbnails added to ${thumbnailAdded}` : ''})`), { ms: 4000 });
  }
}

// --- 初期化 ---
function sortable(id, getList) {
  Sortable.create($(id), {
    handle: '.drag-handle',
    animation: 0,
    onEnd: async ({ oldIndex, newIndex }) => {
      const list = getList();
      if (!list || oldIndex === newIndex) return;
      const [moved] = list.splice(oldIndex, 1);
      list.splice(newIndex, 0, moved);
      await commit();
    },
  });
}

// 管理画面を表示したときに呼ぶ。隠れているあいだに変わっていれば描き直す。
export function show() {
  if (dirty) render();
}

export function init() {
  sortable('m-cats', () => state.categories);
  sortable('m-groups', () => selCat()?.groups);
  sortable('m-tags', () => selGroup()?.tags);

  $('m-add-cat').addEventListener('click', () => openCatDialog(null));
  $('m-add-group').addEventListener('click', () => openGroupDialog(null));
  $('m-add-tag').addEventListener('click', () => openTagDialog(null));
  $('c-save').addEventListener('click', saveCat);
  $('c-random').addEventListener('change', () => {
    syncCountField('c-random', 'c-count-field');
    $('c-random-note').hidden = $('c-random').value !== 'random';
  });
  $('g-random').addEventListener('change', () => syncCountField('g-random', 'g-count-field'));
  $('c-cancel').addEventListener('click', () => $('dlg-cat').close());
  $('c-del').addEventListener('click', deleteCat);
  $('g-save').addEventListener('click', saveGroup);
  $('g-cancel').addEventListener('click', () => $('dlg-group').close());
  $('g-del').addEventListener('click', deleteGroup);

  $('t-save').addEventListener('click', saveTag);
  $('t-cancel').addEventListener('click', () => $('dlg-tag').close());
  $('t-del').addEventListener('click', deleteTag);
  $('t-dup').addEventListener('click', duplicateTag);
  $('t-cat').addEventListener('change', () => fillGroupSelect($('t-cat').value, null));
  $('t-thumb-del').addEventListener('click', () => {
    thumbTask = null;
    $('t-file').value = '';
    setThumb(null);
  });
  $('t-file').addEventListener('change', () => {
    const file = $('t-file').files[0];
    if (!file) return;
    const task = resizeImage(file);
    thumbTask = task;
    task
      .then((url) => { if (thumbTask === task) setThumb(url); })
      .catch((e) => {
        if (thumbTask !== task) return;
        $('t-file').value = '';
        toast(e.message);
      })
      .finally(() => { if (thumbTask === task) thumbTask = null; });
  });

  $('s-separator').addEventListener('change', () => updateSettings({ separator: SEPARATORS[$('s-separator').value] }));
  $('s-order').addEventListener('change', () => updateSettings({ tagOrder: $('s-order').value === 'tap' ? 'tap' : 'group' }));

  $('d-export').addEventListener('click', () =>
    IO.exportBackup()
      .then((ok) => ok && toast(tr('エクスポートしました', 'Exported')))
      .catch((e) => toast(tr('エクスポートできませんでした：', 'Could not export: ') + e.message, { ms: 4000 })),
  );
  // iPhone / iPad では「エクスポート」が共有シートを使うので、別の「共有…」ボタンは出さない
  if (IO.canShare() && !IO.isIOS()) {
    $('d-share').hidden = false;
    $('d-share').addEventListener('click', () => IO.share().catch((e) => toast(tr('共有できませんでした：', 'Could not share: ') + e.message)));
  }
  $('d-import').addEventListener('click', () => $('d-file').click());
  $('d-file').addEventListener('change', onFileChosen);
  $('i-cancel').addEventListener('click', () => { pending = null; $('dlg-import').close(); });
  $('i-replace').addEventListener('click', () => applyImport('replace'));
  $('i-append').addEventListener('click', () => applyImport('append'));

  Extract.init({ getTarget: () => ({ cat: selCat(), group: selGroup() }) });
  onChange(render);
  onLang(render);
  render();
}
