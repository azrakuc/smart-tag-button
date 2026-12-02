// 配布データの加工（DOM に依存しない）。
// データ形式はアプリ本体と同じ：[{ id, categoryName, groups: [{ id, name, tags: [{ id, name, content, thumbnail }] }] }]
// 検証・結合・ID の付与は、アプリ本体（docs/js）の関数をそのまま使う（読み込める形がずれないように）。
import { LIMITS, newId, normalizeCategories } from '../../../docs/js/storage.js';
import { mergeAppend } from '../../../docs/js/io.js';
import { normKey } from '../../../docs/js/tags.js';
import { ZIP_MAX_ENTRIES } from '../../../docs/js/zip.js';
import { stringifyDictionary, simpleBlockers, yamlToData } from '../../../docs/js/yaml.js';

export { LIMITS, newId, normalizeCategories, mergeAppend };

export const clone = (categories) => structuredClone(categories);

// --- 作成 ---
export const createCategory = (name) => ({ id: newId(), categoryName: name, groups: [] });
export const createGroup = (name) => ({ id: newId(), name, tags: [] });
export const createTag = (name, content, thumbnail = null) => ({ id: newId(), name, content, thumbnail });

// --- 検索 ---
// id から位置を探す。見つからなければ null。
export function locate(categories, id) {
  for (const cat of categories) {
    if (cat.id === id) return { kind: 'category', cat, list: categories };
    for (const group of cat.groups) {
      if (group.id === id) return { kind: 'group', cat, group, list: cat.groups };
      const tag = group.tags.find((t) => t.id === id);
      if (tag) return { kind: 'tag', cat, group, tag, list: group.tags };
    }
  }
  return null;
}

export const nodeName = (found) =>
  found.kind === 'category' ? found.cat.categoryName : found.kind === 'group' ? found.group.name : found.tag.name;

export function counts(categories) {
  let groups = 0;
  let tags = 0;
  for (const c of categories) {
    groups += c.groups.length;
    for (const g of c.groups) tags += g.tags.length;
  }
  return { categories: categories.length, groups, tags };
}

// --- 選んだものの切り出し ---
// checked（id の Set）に入っているものを、カテゴリー > グループ > タグ の形を保ったまま取り出す（元のデータは変更しない）。
// 親が選ばれていれば、子はすべて含む。子だけが選ばれていれば、親は入れ物として含む。
export function pickChecked(categories, checked) {
  const out = [];
  for (const cat of categories) {
    const catAll = checked.has(cat.id);
    const groups = [];
    for (const group of cat.groups) {
      const groupAll = catAll || checked.has(group.id);
      const tags = groupAll ? group.tags : group.tags.filter((t) => checked.has(t.id));
      if (groupAll || tags.length > 0) groups.push({ ...group, tags: structuredClone(tags) });
    }
    if (catAll || groups.length > 0) out.push({ ...cat, groups });
  }
  return out;
}

// 選んだものの id をすべて集める（親を選んだときの子も含む）。
export function expandChecked(categories, checked) {
  const ids = new Set();
  for (const cat of pickChecked(categories, checked)) {
    ids.add(cat.id);
    for (const g of cat.groups) {
      ids.add(g.id);
      for (const t of g.tags) ids.add(t.id);
    }
  }
  return ids;
}

// --- 変更（categories をその場で変更する） ---
export function removeNode(categories, id) {
  const found = locate(categories, id);
  if (!found) return false;
  const item = found.kind === 'category' ? found.cat : found.kind === 'group' ? found.group : found.tag;
  found.list.splice(found.list.indexOf(item), 1);
  return true;
}

export function renameNode(categories, id, name) {
  const found = locate(categories, id);
  if (!found) return false;
  if (found.kind === 'category') found.cat.categoryName = name;
  else if (found.kind === 'group') found.group.name = name;
  else found.tag.name = name;
  return true;
}

// 複製して、元のすぐ後ろに置く。新しい id を返す。
export function duplicateNode(categories, id) {
  const found = locate(categories, id);
  if (!found) return null;
  const item = found.kind === 'category' ? found.cat : found.kind === 'group' ? found.group : found.tag;
  const copy = withNewIds(structuredClone(item), found.kind);
  found.list.splice(found.list.indexOf(item) + 1, 0, copy);
  return copy.id;
}

function withNewIds(item, kind) {
  item.id = newId();
  if (kind === 'category') item.groups.forEach((g) => withNewIds(g, 'group'));
  if (kind === 'group') item.tags.forEach((t) => withNewIds(t, 'tag'));
  return item;
}

// タグを別のグループへ、またはグループを別のカテゴリーへ移す（末尾に入れる）。
export function moveNode(categories, id, targetId) {
  const found = locate(categories, id);
  const target = locate(categories, targetId);
  if (!found || !target) return false;
  if (found.kind === 'tag' && target.kind === 'group') {
    if (found.group === target.group) return false;
    found.list.splice(found.list.indexOf(found.tag), 1);
    target.group.tags.push(found.tag);
    return true;
  }
  if (found.kind === 'group' && target.kind === 'category') {
    if (found.cat === target.cat) return false;
    found.list.splice(found.list.indexOf(found.group), 1);
    target.cat.groups.push(found.group);
    return true;
  }
  return false;
}

// 同じ親の中で並べ替える（ドラッグの結果）。
export function reorder(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return false;
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item);
  return true;
}

// --- 一括操作 ---
// タグの内容の文字を置き換える。ids を渡すと、その中のタグだけを対象にする。置き換えたタグの数を返す。
export function replaceInContent(categories, find, replacement, ids = null) {
  if (!find) return 0;
  let changed = 0;
  for (const cat of categories) {
    for (const group of cat.groups) {
      for (const tag of group.tags) {
        if (ids && !ids.has(tag.id)) continue;
        if (!tag.content.includes(find)) continue;
        tag.content = tag.content.split(find).join(replacement);
        changed++;
      }
    }
  }
  return changed;
}

const dupKey = (t) => `${normKey(t.name)}\u0000${normKey(t.content)}`;

// 同じグループの中で、名前と内容がどちらも同じタグ（2 つ目以降）を探す。
// アプリの「追加」読み込みでは、これらは 1 つにまとめられる。
export function findDuplicateTags(categories) {
  const result = [];
  for (const cat of categories) {
    for (const group of cat.groups) {
      const seen = new Map();
      for (const tag of group.tags) {
        const k = dupKey(tag);
        if (seen.has(k)) result.push({ cat, group, tag, original: seen.get(k) });
        else seen.set(k, tag);
      }
    }
  }
  return result;
}

export function removeDuplicateTags(categories) {
  const dups = findDuplicateTags(categories);
  for (const d of dups) d.group.tags.splice(d.group.tags.indexOf(d.tag), 1);
  return dups.length;
}

// --- 書き出し ---
// アプリのエクスポートと同じく、元の拡張機能でも読めるように全タグをまとめた tags も付ける。
export function toExport(categories, { reassignIds = true } = {}) {
  return categories.map((c) => {
    const groups = c.groups.map((g) => ({
      ...(reassignIds ? { ...g, id: newId() } : g),
      tags: g.tags.map((t) => (reassignIds ? { ...t, id: newId() } : { ...t })),
    }));
    return { ...c, ...(reassignIds ? { id: newId() } : {}), groups, tags: groups.flatMap((g) => g.tags) };
  });
}

const INVALID_FILENAME_RE = /[\\/:*?"<>|\u0000-\u001f]/g;
export const safeFilename = (name, fallback = 'data') => String(name).replace(INVALID_FILENAME_RE, '_').replace(/[. ]+$/, '').trim() || fallback;

export const SPLIT_MODES = ['single', 'category', 'group'];
// 書き出しの形式：JSON、YAML の簡易形式、YAML の詳細形式（SPEC 18 章）
export const FORMATS = { json: { ext: 'json' }, 'yaml-simple': { ext: 'yaml', style: 'simple' }, 'yaml-detailed': { ext: 'yaml', style: 'detailed' } };

// 書き出すファイルの一覧を作る。split：'single' = 1 つ、'category' = カテゴリーごと、'group' = グループごと。
// 戻り値：[{ name, categories }]（categories は書き出す形。ファイル名の重複には _2, _3 を付ける）
export function buildExportFiles(categories, { split = 'single', baseName = 'tag-data', reassignIds = true, format = 'json' } = {}) {
  const { ext } = FORMATS[format] ?? FORMATS.json;
  const used = new Set();
  const unique = (base) => {
    let name = `${base}.${ext}`;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base}_${i}.${ext}`;
    used.add(name.toLowerCase());
    return name;
  };
  const base = safeFilename(baseName, 'tag-data');
  const files = [];
  if (split === 'single') {
    files.push({ name: unique(base), categories: toExport(categories, { reassignIds }) });
  } else if (split === 'category') {
    for (const c of categories) {
      files.push({ name: unique(safeFilename(c.categoryName, 'category')), categories: toExport([c], { reassignIds }) });
    }
  } else if (split === 'group') {
    for (const c of categories) {
      for (const g of c.groups) {
        const name = unique(`${safeFilename(c.categoryName, 'category')}_${safeFilename(g.name, 'group')}`);
        files.push({ name, categories: toExport([{ ...c, groups: [g] }], { reassignIds }) });
      }
    }
  } else {
    throw new Error(`不明な分け方です: ${split}`);
  }
  return files;
}

const byteLength = (text) => new TextEncoder().encode(text).length;

// 書き出す前の確認。errors があるときは書き出さない。warnings は知らせるだけ。
// 戻り値：{ errors: [], warnings: [], files: [{ name, text, bytes, counts }] }
export function validateFiles(files, { format = 'json' } = {}) {
  const { style } = FORMATS[format] ?? FORMATS.json;
  const errors = [];
  const warnings = [];
  const out = [];
  if (files.length === 0) errors.push('書き出すデータがありません。');
  if (files.length > ZIP_MAX_ENTRIES) errors.push(`ファイルが多すぎます（${files.length} 件）。アプリが zip から読めるのは ${ZIP_MAX_ENTRIES} 件までです。`);
  let total = 0;
  for (const f of files) {
    const blockers = style === 'simple' ? simpleBlockers(f.categories) : [];
    if (blockers.length > 0) {
      errors.push(`${f.name}：簡易形式では書けない内容があります（${blockers.join('、')}）。詳細形式で書き出してください。`);
      out.push({ name: f.name, text: '', bytes: 0, counts: counts(f.categories) });
      continue;
    }
    const text = style ? stringifyDictionary(f.categories, { style }) : JSON.stringify(f.categories, null, 2);
    const bytes = byteLength(text);
    total += bytes;
    if (bytes > LIMITS.fileBytes) errors.push(`${f.name}：大きすぎます（${formatBytes(bytes)}。上限 ${formatBytes(LIMITS.fileBytes)}）。`);
    // 書き出した文字を、アプリと同じ手順で読み直して確かめる
    let reread;
    try {
      reread = style ? yamlToData(text) : JSON.parse(text);
    } catch (e) {
      errors.push(`${f.name}：書き出した内容を読み直せませんでした（${e.message}）。`);
      out.push({ name: f.name, text: '', bytes: 0, counts: counts(f.categories) });
      continue;
    }
    const r = normalizeCategories(reread);
    const skipped = r.skippedCategories + r.skippedGroups + r.skippedTags;
    if (skipped > 0) {
      errors.push(`${f.name}：アプリで読み飛ばされる項目があります（カテゴリー ${r.skippedCategories}、グループ ${r.skippedGroups}、タグ ${r.skippedTags}）。`);
    }
    const thumbsDropped = f.categories.flatMap((c) => c.groups.flatMap((g) => g.tags)).filter((t) => t.thumbnail).length
      - r.categories.flatMap((c) => c.groups.flatMap((g) => g.tags)).filter((t) => t.thumbnail).length;
    if (thumbsDropped > 0) warnings.push(`${f.name}：アプリで読めないサムネイルが ${thumbsDropped} 件あります（読み込むと消えます）。`);
    out.push({ name: f.name, text, bytes, counts: counts(f.categories) });
  }
  if (files.length > 1 && total > LIMITS.fileBytes) errors.push(`合計が大きすぎます（${formatBytes(total)}）。アプリが zip から読めるのは展開後 ${formatBytes(LIMITS.fileBytes)} までです。`);
  for (const f of files) warnings.push(...structureWarnings(f.name, f.categories));
  return { errors, warnings, files: out };
}

// 名前の重複や空の入れ物など、読み込めるが意図と違う結果になりやすいもの。
function structureWarnings(fileName, categories) {
  const w = [];
  const catNames = new Set();
  for (const c of categories) {
    if (catNames.has(c.categoryName)) w.push(`${fileName}：同じ名前のカテゴリー「${c.categoryName}」があります（アプリの「追加」読み込みでは 1 つにまとまります）。`);
    catNames.add(c.categoryName);
    const groupNames = new Set();
    for (const g of c.groups) {
      if (groupNames.has(g.name)) w.push(`${fileName}：「${c.categoryName}」に同じ名前のグループ「${g.name}」があります。`);
      groupNames.add(g.name);
      if (g.tags.length === 0) w.push(`${fileName}：「${c.categoryName} > ${g.name}」にタグがありません。`);
    }
    if (c.groups.length === 0) w.push(`${fileName}：「${c.categoryName}」にグループがありません。`);
  }
  for (const d of findDuplicateTags(categories)) {
    w.push(`${fileName}：「${d.cat.categoryName} > ${d.group.name}」に同じ名前・内容のタグ「${d.tag.name}」が重なっています。`);
  }
  return w;
}

export function formatBytes(n) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

// 1 つの名前・内容が上限に収まるか（入力欄での確認用）。問題があれば文を返す。
export function checkTagFields(name, content) {
  if (!name.trim()) return '名前を入力してください。';
  if (name.length > LIMITS.name) return `名前は ${LIMITS.name} 文字までです（今 ${name.length} 文字）。`;
  if (content !== undefined) {
    if (!content.trim()) return '内容を入力してください。';
    if (content.length > LIMITS.content) return `内容は ${LIMITS.content} 文字までです（今 ${content.length} 文字）。`;
  }
  return '';
}
