// カテゴリー > グループ > タグ のツリー表示（素材と配布データで共通）。
// 開いたカテゴリー・グループの中身だけを描く（大きな JSON でも重くならないように）。
// ユーザーのデータは textContent で表示する（innerHTML は使わない）。
import { el } from '../../../docs/js/ui.js';

const CONTENT_PREVIEW_MAX = 80;

// opts:
//   checked: Set            … チェックしている id（親がチェックされていれば子は「含まれる」表示）
//   onCheck(id, on)         … チェックを変えたとき
//   open: Set               … 開いているカテゴリー・グループの id（描き直しても開いたままにする）
//   selectedId, onSelect(id)… 選択（配布データだけ）
//   filter: string          … カテゴリー名・グループ名で絞り込む
//   onSortable(ul, kind, parent) … 並べ替えを付けるとき（配布データだけ）
export function renderTree(container, categories, opts) {
  const ul = el('ul', { className: 'tree' });
  const q = (opts.filter || '').trim().toLowerCase();
  for (const cat of categories) {
    const catHit = !q || cat.categoryName.toLowerCase().includes(q);
    const groups = catHit ? cat.groups : cat.groups.filter((g) => g.name.toLowerCase().includes(q));
    if (!catHit && groups.length === 0) continue;
    // グループ名で一致したときは、見えるようにカテゴリーを開いて表示する
    ul.append(categoryNode(cat, groups, opts, !!q, !catHit));
  }
  if (!q && opts.onSortable) opts.onSortable(ul, 'category', null);
  container.replaceChildren(ul);
  if (ul.childElementCount === 0) container.append(el('p', { className: 'empty', textContent: q ? '一致するものがありません。' : 'まだありません。' }));
}

function checkbox(id, opts, inherited) {
  const box = el('input', { type: 'checkbox', className: 'check', checked: inherited || opts.checked.has(id), disabled: inherited });
  box.dataset.id = id;
  box.title = inherited ? '親を選んでいるので含まれます' : '選ぶ';
  box.addEventListener('click', (e) => e.stopPropagation());
  box.addEventListener('change', () => opts.onCheck(id, box.checked));
  return box;
}

function label(id, text, count, opts) {
  const name = el('span', { className: 'name', textContent: text });
  const nodes = [name];
  if (count !== undefined) nodes.push(el('span', { className: 'count', textContent: String(count) }));
  if (opts.onSelect) {
    name.classList.add('selectable');
    name.addEventListener('click', (e) => {
      e.preventDefault(); // 名前を押したときは、開閉せずに選ぶ
      opts.onSelect(id);
    });
  }
  return nodes;
}

const handle = () => el('span', { className: 'drag', textContent: '⋮⋮', title: 'ドラッグで並べ替え' });

function collapsible(id, summaryNodes, opts, forceOpen, renderChildren) {
  const details = el('details', { open: forceOpen || opts.open.has(id) });
  const summary = el('summary', {}, summaryNodes);
  details.append(summary);
  let rendered = false;
  const fill = () => {
    if (rendered || !details.open) return;
    rendered = true;
    details.append(renderChildren());
  };
  details.addEventListener('toggle', () => {
    if (details.open) opts.open.add(id);
    else opts.open.delete(id);
    fill();
  });
  fill();
  return details;
}

function rowClass(id, opts) {
  return opts.selectedId === id ? 'node selected' : 'node';
}

function categoryNode(cat, groups, opts, filtering, forceOpen) {
  const li = el('li', { className: rowClass(cat.id, opts) });
  li.dataset.id = cat.id;
  li.dataset.kind = 'category';
  const tagCount = cat.groups.reduce((n, g) => n + g.tags.length, 0);
  const summary = [
    ...(opts.onSortable ? [handle()] : []),
    checkbox(cat.id, opts, false),
    ...label(cat.id, cat.categoryName, `${cat.groups.length} / ${tagCount}`, opts),
  ];
  li.append(collapsible(cat.id, summary, opts, forceOpen, () => {
    const ul = el('ul');
    const catChecked = opts.checked.has(cat.id);
    for (const g of groups) ul.append(groupNode(g, opts, catChecked));
    if (!filtering && opts.onSortable) opts.onSortable(ul, 'group', cat);
    return ul;
  }));
  return li;
}

function groupNode(group, opts, inherited) {
  const li = el('li', { className: rowClass(group.id, opts) });
  li.dataset.id = group.id;
  li.dataset.kind = 'group';
  const summary = [
    ...(opts.onSortable ? [handle()] : []),
    checkbox(group.id, opts, inherited),
    ...label(group.id, group.name, group.tags.length, opts),
  ];
  li.append(collapsible(group.id, summary, opts, false, () => {
    const ul = el('ul');
    const groupChecked = inherited || opts.checked.has(group.id);
    for (const t of group.tags) ul.append(tagNode(t, opts, groupChecked));
    if (opts.onSortable) opts.onSortable(ul, 'tag', group);
    return ul;
  }));
  return li;
}

function tagNode(tag, opts, inherited) {
  const li = el('li', { className: `${rowClass(tag.id, opts)} tag` });
  li.dataset.id = tag.id;
  li.dataset.kind = 'tag';
  const preview = tag.content.length > CONTENT_PREVIEW_MAX ? `${tag.content.slice(0, CONTENT_PREVIEW_MAX)}…` : tag.content;
  const row = el('div', { className: 'tag-row' }, [
    ...(opts.onSortable ? [handle()] : []),
    checkbox(tag.id, opts, inherited),
    ...(tag.thumbnail ? [el('img', { className: 'thumb', src: tag.thumbnail, alt: '' })] : []),
    ...label(tag.id, tag.name, undefined, opts),
    el('span', { className: 'sub', textContent: preview, title: tag.content }),
  ]);
  li.append(row);
  return li;
}
