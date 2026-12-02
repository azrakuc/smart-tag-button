// JSON / YAML のインポートと、JSON のエクスポート。
import { state, updateMeta, catTags } from './state.js';
import { LIMITS, newId, normalizeCategories } from './storage.js';
import { normKey } from './tags.js';
import { tr } from './i18n.js';
import { isZip, readZipEntries } from './zip.js';
import { yamlToData } from './yaml.js';

const pad = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// 元の拡張機能（グループを知らない）でも読めるように、全タグをまとめた tags も付けて書き出す。
// この形式を読み込むときは groups を優先し、tags は使わない。
const toExport = (categories) => categories.map((c) => ({ ...c, tags: catTags(c) }));

function makeFile() {
  const json = JSON.stringify(toExport(state.categories), null, 2);
  return new File([json], `tag-button-backup-${today()}.json`, { type: 'application/json' });
}

// iPhone / iPad（とくにホーム画面に追加したアプリ）では、リンクからのファイル保存がうまく動かないことがあるため、
// 共有シート（「ファイルに保存」など）を使う。
export const isIOS = () =>
  /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function download() {
  const file = makeFile();
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return updateMeta({ lastExportedAt: new Date().toISOString() }).then(() => true);
}

export const canShare = () => !!(navigator.canShare && navigator.canShare({ files: [makeFile()] }));

// 共有シートで保存する。保存したら true、キャンセルしたら false。
export async function share() {
  try {
    await navigator.share({ files: [makeFile()] });
  } catch (e) {
    if (e.name === 'AbortError') return false;
    throw e;
  }
  await updateMeta({ lastExportedAt: new Date().toISOString() });
  return true;
}

// バックアップを書き出す。iPhone / iPad で共有できるときは共有シート、それ以外はファイルのダウンロード。
// 書き出したら true、キャンセルしたら false（失敗したら例外）。
export const exportBackup = () => (isIOS() && canShare() ? share() : download());

// JSON か YAML かは、拡張子ではなく中身で見分ける（最初の文字が [ か { なら JSON、空なら JSON、それ以外は YAML）。
const looksLikeJson = (text) => /^\s*([[{]|$)/.test(text);

// JSON / YAML の文字列を読んで検証する。label はエラーに添えるファイル名（zip の中のとき）。
function parseDictionaryText(text, label) {
  const prefix = label ? `${label}：` : '';
  let data;
  if (looksLikeJson(text)) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(prefix + tr('JSON として読めません。', 'Could not read it as JSON.'));
    }
  } else {
    try {
      data = yamlToData(text);
    } catch (e) {
      throw new Error(prefix + e.message);
    }
  }
  let result;
  try {
    result = normalizeCategories(data);
  } catch (e) {
    throw new Error(prefix + e.message);
  }
  if (result.categories.length === 0 && (result.skippedCategories > 0 || data.length > 0)) {
    throw new Error(prefix + tr('読み込める内容がありませんでした。', 'There was nothing to import.'));
  }
  return result;
}

// zip の中の .json / .yaml / .yml をすべて読み、「追加」と同じ規則で 1 つにまとめる。1 つでも読めなければ全体を拒否する。
async function parseZip(file) {
  const entries = await readZipEntries(file, LIMITS.fileBytes);
  if (entries.length === 0) throw new Error(tr('zip の中に JSON / YAML ファイルがありません。', 'There are no JSON or YAML files in the zip.'));
  let categories = [];
  const total = { skippedCategories: 0, skippedGroups: 0, skippedTags: 0 };
  for (const entry of entries) {
    const r = parseDictionaryText(entry.text, entry.name);
    categories = mergeAppend(categories, r.categories).categories;
    total.skippedCategories += r.skippedCategories;
    total.skippedGroups += r.skippedGroups;
    total.skippedTags += r.skippedTags;
  }
  return { categories, ...total, sourceFiles: entries.length };
}

// ファイル（JSON・YAML・zip）を読んで検証する。不正なら例外を投げる（データは一切変更しない）。
export async function parseFile(file) {
  if (file.size > LIMITS.fileBytes) throw new Error(tr('ファイルが大きすぎます（20MB まで）。', 'The file is too large (up to 20 MB).'));
  if (await isZip(file)) return parseZip(file);
  return parseDictionaryText(await file.text());
}

export const countTags = (categories) => categories.reduce((n, c) => n + catTags(c).length, 0);
export const countGroups = (categories) => categories.reduce((n, c) => n + c.groups.length, 0);

const dupKey = (t) => `${normKey(t.name)}\u0000${normKey(t.content)}`;

// 今のデータに追加した結果を返す（今のデータは変更しない）。
// 同じ名前のカテゴリー・グループは統合し、名前と内容がどちらも同じタグは読み込まない。
// ただし、今のタグにサムネイルが無く、取り込む側にあるときだけ、そのサムネイルを付ける（thumbnailAdded）。
export function mergeAppend(current, imported) {
  const result = current.map((c) => ({ ...c, groups: c.groups.map((g) => ({ ...g, tags: [...g.tags] })) }));
  const usedIds = new Set(result.flatMap((c) => [c.id, ...c.groups.flatMap((g) => [g.id, ...g.tags.map((t) => t.id)])]));
  const fresh = (id) => {
    const v = usedIds.has(id) ? newId() : id;
    usedIds.add(v);
    return v;
  };
  let addedTags = 0;
  let duplicateTags = 0;
  let thumbnailAdded = 0;

  for (const inc of imported) {
    let cat = result.find((c) => c.categoryName === inc.categoryName);
    if (!cat) {
      cat = { id: fresh(inc.id), categoryName: inc.categoryName, groups: [], ...(inc.random ? { random: inc.random } : {}) };
      result.push(cat);
    }
    for (const g of inc.groups) {
      let group = cat.groups.find((x) => x.name === g.name);
      if (!group) {
        group = { id: fresh(g.id), name: g.name, tags: [], ...(g.random ? { random: g.random } : {}) };
        cat.groups.push(group);
      }
      const seen = new Map(group.tags.map((t, i) => [dupKey(t), i]));
      for (const t of g.tags) {
        const at = seen.get(dupKey(t));
        if (at !== undefined) {
          duplicateTags++;
          if (!group.tags[at].thumbnail && t.thumbnail) {
            group.tags[at] = { ...group.tags[at], thumbnail: t.thumbnail }; // 今のデータのタグは書き換えず、置き換える
            thumbnailAdded++;
          }
          continue;
        }
        seen.set(dupKey(t), group.tags.length);
        group.tags.push({ ...t, id: fresh(t.id) });
        addedTags++;
      }
    }
  }
  return { categories: result, addedTags, duplicateTags, thumbnailAdded };
}
