// 編集欄：配布データで選んだカテゴリー・グループ・タグの名前や内容を変え、移動・複製・削除する。
// 名前と内容は「保存」を押したときに反映する（入力の途中で一覧が描き直されないように）。
import { resizeImage } from '../../../docs/js/image.js';
import { $, el, toast } from '../../../docs/js/ui.js';
import {
  createCategory, createGroup, createTag, checkTagFields, renameNode, removeNode, duplicateNode, moveNode, nodeName, counts,
} from './model.js';
import { ws, changed, selection } from './workspace.js';

let snapshot = null; // 編集欄を描いたときの値（未保存の変更があるかの判定用）

const field = (labelText, input) => el('label', { className: 'field' }, [el('span', { textContent: labelText }), input]);
const button = (id, text, onClick, className = '') => {
  const b = el('button', { type: 'button', id, textContent: text, className });
  b.addEventListener('click', onClick);
  return b;
};

// 保存していない変更があるか
export function isDirty() {
  if (!snapshot) return false;
  const name = $('i-name');
  const content = $('i-content');
  return (name && name.value !== snapshot.name) || (content && content.value !== snapshot.content) || false;
}

// 選択を変える前に呼ぶ。未保存の変更があれば確認し、続けてよければ true。
export const confirmLeave = () => !isDirty() || confirm('保存していない変更があります。破棄して移りますか？');

export function render() {
  const box = $('inspector');
  const s = selection();
  snapshot = null;
  if (!s) {
    box.replaceChildren(el('p', { className: 'empty', textContent: '配布データでカテゴリー・グループ・タグの名前を押すと、ここで編集できます。' }));
    return;
  }
  const path = s.kind === 'category' ? '' : s.kind === 'group' ? s.cat.categoryName : `${s.cat.categoryName} > ${s.group.name}`;
  const kindText = { category: 'カテゴリー', group: 'グループ', tag: 'タグ' }[s.kind];
  const nodes = [el('h3', { textContent: `${kindText}${path ? `（${path}）` : ''}` })];
  if (s.kind === 'tag') nodes.push(...tagForm(s));
  else nodes.push(...containerForm(s));
  nodes.push(moveRow(s), el('div', { className: 'row' }, [
    button('i-dup', '複製', duplicate),
    button('i-del', '削除', () => remove(s), 'danger'),
  ]));
  box.replaceChildren(...nodes);
}

// --- タグ ---
function tagForm(s) {
  const name = el('input', { id: 'i-name', value: s.tag.name, maxLength: 200 });
  const content = el('textarea', { id: 'i-content', rows: 6, value: s.tag.content });
  snapshot = { name: s.tag.name, content: s.tag.content };
  const thumb = el('img', { id: 'i-thumb', className: 'thumb-lg', alt: 'サムネイル', hidden: !s.tag.thumbnail });
  if (s.tag.thumbnail) thumb.src = s.tag.thumbnail;
  const file = el('input', { type: 'file', id: 'i-thumb-file', accept: 'image/*', hidden: true });
  file.addEventListener('change', async () => {
    const f = file.files[0];
    file.value = '';
    if (f) await setThumbnail(f);
  });
  const length = el('span', { className: 'hint', textContent: `${s.tag.content.length} 文字` });
  content.addEventListener('input', () => { length.textContent = `${content.value.length} 文字`; });
  return [
    field('名前', name),
    field('内容', content),
    length,
    el('div', { className: 'row' }, [button('i-save', '保存', () => saveTag(s), 'primary')]),
    el('div', { className: 'row thumb-row' }, [
      thumb,
      file,
      button('i-thumb-pick', 'サムネイルの画像を選ぶ', () => file.click()),
      ...(s.tag.thumbnail ? [button('i-thumb-del', 'サムネイルを消す', () => { s.tag.thumbnail = null; changed(); })] : []),
    ]),
  ];
}

function saveTag(s) {
  const name = $('i-name').value.trim();
  const content = $('i-content').value.trim();
  const problem = checkTagFields(name, content);
  if (problem) return toast(problem, { ms: 3000 });
  s.tag.name = name;
  s.tag.content = content;
  changed();
  toast('保存しました');
}

// 選択中のタグのサムネイルを、画像ファイルから作る（データセットの画像からも使う）。
export async function setThumbnail(file) {
  const s = selection();
  if (!s || s.kind !== 'tag') return toast('サムネイルを付けるタグを、配布データで選んでください', { ms: 3000 });
  try {
    s.tag.thumbnail = await resizeImage(file);
    changed();
    toast(`「${s.tag.name}」のサムネイルにしました`);
  } catch (e) {
    toast(e.message, { ms: 3000 });
  }
}

// --- カテゴリー・グループ ---
function containerForm(s) {
  const current = nodeName(s);
  const name = el('input', { id: 'i-name', value: current, maxLength: 200 });
  snapshot = { name: current, content: undefined };
  const info = counts([s.cat]);
  const nodes = [
    field('名前', name),
    el('div', { className: 'row' }, [button('i-save', '保存', rename, 'primary')]),
    el('p', { className: 'hint', textContent: s.kind === 'category' ? `グループ ${info.groups} 件、タグ ${info.tags} 件` : `タグ ${s.group.tags.length} 件` }),
  ];
  if (s.kind === 'category') {
    const newName = el('input', { id: 'i-new-name', placeholder: '新しいグループの名前（キャラ名など）' });
    nodes.push(el('h4', { textContent: 'グループを追加' }), newName, el('div', { className: 'row' }, [
      button('i-new-add', 'グループを追加', () => addGroup(s, newName.value)),
    ]));
  } else {
    const newName = el('input', { id: 'i-new-name', placeholder: 'タグの名前（トリガー、衣装など）' });
    const newContent = el('textarea', { id: 'i-new-content', rows: 3, placeholder: '内容（プロンプト）' });
    nodes.push(el('h4', { textContent: 'タグを追加' }), newName, newContent, el('div', { className: 'row' }, [
      button('i-new-add', 'タグを追加', () => addTag(s, newName.value, newContent.value)),
    ]), el('p', { className: 'hint', textContent: '素材から作るときは、下の「内容づくり」が使えます。' }));
  }
  return nodes;
}

function rename() {
  const name = $('i-name').value.trim();
  const problem = checkTagFields(name);
  if (problem) return toast(problem, { ms: 3000 });
  renameNode(ws.output, ws.selectedId, name);
  changed();
  toast('保存しました');
}

function addGroup(s, rawName) {
  const name = rawName.trim();
  const problem = checkTagFields(name);
  if (problem) return toast(problem, { ms: 3000 });
  if (s.cat.groups.some((g) => g.name === name)) return toast('同じ名前のグループがすでにあります', { ms: 3000 });
  const group = createGroup(name);
  s.cat.groups.push(group);
  ws.selectedId = group.id;
  changed();
}

function addTag(s, rawName, rawContent) {
  const name = rawName.trim();
  const content = rawContent.trim();
  const problem = checkTagFields(name, content);
  if (problem) return toast(problem, { ms: 3000 });
  if (s.group.tags.some((t) => t.name === name && t.content === content)) return toast('同じ名前と内容のタグがすでにあります', { ms: 3000 });
  const tag = createTag(name, content);
  s.group.tags.push(tag);
  ws.selectedId = tag.id;
  changed();
}

// 新しいカテゴリー（上のボタンから）
export function addCategory() {
  const name = (prompt('新しいカテゴリーの名前（作品名など）') || '').trim();
  if (!name) return;
  const problem = checkTagFields(name);
  if (problem) return toast(problem, { ms: 3000 });
  if (ws.output.some((c) => c.categoryName === name)) return toast('同じ名前のカテゴリーがすでにあります', { ms: 3000 });
  const cat = createCategory(name);
  ws.output.push(cat);
  ws.selectedId = cat.id;
  changed();
}

// --- 移動・複製・削除 ---
function moveRow(s) {
  if (s.kind === 'category') return el('div');
  const select = el('select', { id: 'i-move-target' });
  select.append(el('option', { value: '', textContent: s.kind === 'tag' ? '移動先のグループ…' : '移動先のカテゴリー…' }));
  for (const cat of ws.output) {
    if (s.kind === 'group') {
      if (cat !== s.cat) select.append(el('option', { value: cat.id, textContent: cat.categoryName }));
      continue;
    }
    for (const g of cat.groups) {
      if (g !== s.group) select.append(el('option', { value: g.id, textContent: `${cat.categoryName} > ${g.name}` }));
    }
  }
  return el('div', { className: 'row' }, [select, button('i-move', '移動', () => {
    if (!select.value) return toast('移動先を選んでください');
    if (moveNode(ws.output, ws.selectedId, select.value)) changed();
  })]);
}

function duplicate() {
  const id = duplicateNode(ws.output, ws.selectedId);
  if (!id) return;
  ws.selectedId = id;
  changed();
  toast('複製しました');
}

function remove(s) {
  if (!confirm(`「${nodeName(s)}」を削除しますか？${s.kind === 'tag' ? '' : '（中身もすべて削除します）'}`)) return;
  removeNode(ws.output, ws.selectedId);
  ws.selectedId = null;
  changed();
}

export const init = () => render();
