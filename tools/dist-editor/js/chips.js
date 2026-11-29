// 内容づくり：元の文（素材から送った文、貼り付けた文、画像のプロンプト）をチップに分け、
// 選んだチップで内容を作って、配布データにタグとして足す・既存のタグに入れる。
// チップの扱い（分け方・追記の規則）は、アプリの切り出しフォーム（docs/js/extract.js）と同じにする。
import { splitTags, splitSentences, splitByMode, joinerFor } from '../../../docs/js/tags.js';
import { readPrompt, noPromptMessage } from '../../../docs/js/metadata.js';
import { $, el, toast } from '../../../docs/js/ui.js';
import { createTag, checkTagFields, LIMITS } from './model.js';
import { ws, changed, selection, targetGroup } from './workspace.js';

const MAX_SOURCE = 100000;
const CHIP_DELAY_MS = 250;
let chipTimer;

const mode = () => $('c-mode').value;

function renderChips() {
  const box = $('c-chips');
  box.replaceChildren();
  const tags = splitByMode($('c-source').value, mode());
  if (tags.length === 0) {
    box.append(el('p', { className: 'empty', textContent: '元の文を入れると、ここにチップが並びます。' }));
    return;
  }
  for (const t of tags) {
    const chip = el('button', { type: 'button', className: 'pick', textContent: t.text });
    chip.dataset.key = t.key;
    chip.addEventListener('click', () => toggleChip(t));
    box.append(chip);
  }
  updateChipStates();
}

function updateChipStates() {
  const on = new Set(splitByMode($('c-content').value, mode()).map((t) => t.key));
  for (const chip of $('c-chips').querySelectorAll('.pick')) {
    chip.classList.toggle('on', on.has(chip.dataset.key));
    chip.setAttribute('aria-pressed', String(on.has(chip.dataset.key)));
  }
}

function toggleChip(t) {
  const box = $('c-content');
  const joiner = joinerFor(mode());
  const current = splitByMode(box.value, mode());
  if (current.some((c) => c.key === t.key)) {
    box.value = current.filter((c) => c.key !== t.key).map((c) => c.text).join(joiner);
  } else {
    const base = box.value.trim().replace(/,\s*$/, '');
    box.value = base ? `${base}${joiner}${t.text}` : t.text;
  }
  updateChipStates();
}

// 素材から文を受け取る。selectAll なら内容にも全部入れる（Civitai のタグ列やデータセットのタグは、外したいものを外す使い方）。
export function receive({ text, name = '', selectAll = false }) {
  $('c-source').value = String(text).slice(0, MAX_SOURCE);
  if (name) $('c-name').value = name.slice(0, LIMITS.name);
  $('c-content').value = selectAll ? $('c-source').value.trim() : '';
  renderChips();
  $('c-source').scrollIntoView({ block: 'nearest' });
}

// 足す先・入れる先の表示とボタンの状態（配布データの選択に合わせる）
export function refresh() {
  const s = selection();
  const g = targetGroup();
  $('c-target').textContent = g
    ? `追加先：${g.cat.categoryName} > ${g.group.name}${s.kind === 'tag' ? `（選択中のタグ：${s.tag.name}）` : ''}`
    : '配布データでグループかタグを選ぶと、ここから追加できます。';
  $('c-add').disabled = !g;
  $('c-replace').disabled = !(s && s.kind === 'tag');
  $('c-append').disabled = !(s && s.kind === 'tag');
}

function addAsTag() {
  const g = targetGroup();
  if (!g) return;
  const name = $('c-name').value.trim();
  const content = $('c-content').value.trim();
  const problem = checkTagFields(name, content);
  if (problem) return toast(problem, { ms: 3000 });
  // 内容づくりは残るので、うっかり 2 回押しても同じタグが二重にできないようにする
  if (g.group.tags.some((t) => t.name === name && t.content === content)) {
    return toast('同じ名前と内容のタグが、このグループにすでにあります', { ms: 3000 });
  }
  const tag = createTag(name, content);
  g.group.tags.push(tag);
  ws.selectedId = tag.id;
  changed();
  toast(`「${name}」を追加しました`);
}

function replaceContent() {
  const s = selection();
  if (!s || s.kind !== 'tag') return;
  const content = $('c-content').value.trim();
  const problem = checkTagFields(s.tag.name, content);
  if (problem) return toast(problem, { ms: 3000 });
  s.tag.content = content;
  changed();
  toast(`「${s.tag.name}」の内容を置き換えました`);
}

// 選択中のタグに、まだ入っていないチップだけを足す。
function appendContent() {
  const s = selection();
  if (!s || s.kind !== 'tag') return;
  const m = mode();
  const have = new Set([...splitTags(s.tag.content), ...splitSentences(s.tag.content)].map((t) => t.key));
  const added = splitByMode($('c-content').value, m).filter((t) => !have.has(t.key));
  if (added.length === 0) return toast('追記するものはありません（すべて含まれています）');
  const next = `${s.tag.content.trim().replace(/,\s*$/, '')}${joinerFor(m)}${added.map((t) => t.text).join(joinerFor(m))}`;
  if (next.length > LIMITS.content) return toast(`内容が ${LIMITS.content} 文字を超えるため追記できません`, { ms: 3000 });
  s.tag.content = next;
  changed();
  toast(`「${s.tag.name}」に ${added.length} 件を追記しました`);
}

async function onImageChosen() {
  const file = $('c-image').files[0];
  $('c-image').value = '';
  if (!file) return;
  try {
    const result = await readPrompt(file);
    if (!result.positive) return toast(noPromptMessage(), { ms: 6000 });
    receive({ text: result.positive });
    toast(`画像のプロンプトを読みました（${result.source}）`);
  } catch (e) {
    toast(e.message, { ms: 4000 });
  }
}

function clearAll() {
  for (const id of ['c-source', 'c-name', 'c-content']) $(id).value = '';
  renderChips();
}

export function init() {
  $('c-source').addEventListener('input', () => {
    clearTimeout(chipTimer);
    chipTimer = setTimeout(renderChips, CHIP_DELAY_MS);
  });
  $('c-mode').addEventListener('change', renderChips);
  $('c-content').addEventListener('input', updateChipStates);
  $('c-image-pick').addEventListener('click', () => $('c-image').click());
  $('c-image').addEventListener('change', onImageChosen);
  $('c-add').addEventListener('click', addAsTag);
  $('c-replace').addEventListener('click', replaceContent);
  $('c-append').addEventListener('click', appendContent);
  $('c-clear').addEventListener('click', clearAll);
  renderChips();
  refresh();
}
