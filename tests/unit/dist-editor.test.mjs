// 配布データ加工ツール（tools/dist-editor）の、画面に依存しない処理
import '../ja-locale.mjs'; // 表示言語を日本語にそろえる（先頭の import にすること）
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  pickChecked, expandChecked, locate, removeNode, renameNode, duplicateNode, moveNode, reorder,
  replaceInContent, findDuplicateTags, removeDuplicateTags, toExport, buildExportFiles, validateFiles,
  safeFilename, checkTagFields, counts, mergeAppend, normalizeCategories,
} from '../../tools/dist-editor/js/model.js';
import { aggregateCaptions, pairFiles } from '../../tools/dist-editor/js/dataset.js';
import { parseCivitaiText } from '../../tools/dist-editor/js/civitai.js';
import { createZip, crc32 } from '../../tools/dist-editor/js/zipwrite.js';
import { readZipEntries } from '../../docs/js/zip.js';

const tag = (id, name, content = `${name}-content`, extra = {}) => ({ id, name, content, thumbnail: null, ...extra });
const sample = () => [
  { id: 'c1', categoryName: '作品A', groups: [
    { id: 'g1', name: 'キャラ1', tags: [tag('t1', 'トリガー'), tag('t2', '衣装')] },
    { id: 'g2', name: 'キャラ2', tags: [tag('t3', 'トリガー')] },
  ] },
  { id: 'c2', categoryName: '作品B', groups: [
    { id: 'g3', name: 'キャラ3', tags: [tag('t4', 'トリガー')] },
  ] },
];

test('切り出し：親を選べば子はすべて、子だけなら親は入れ物として含む。元は変更しない', () => {
  const data = sample();
  const picked = pickChecked(data, new Set(['g2', 't1', 'c2']));
  assert.deepEqual(picked.map((c) => c.categoryName), ['作品A', '作品B']);
  assert.deepEqual(picked[0].groups.map((g) => [g.name, g.tags.map((t) => t.id)]), [['キャラ1', ['t1']], ['キャラ2', ['t3']]]);
  assert.deepEqual(picked[1].groups[0].tags.map((t) => t.id), ['t4']);
  picked[0].groups[0].tags[0].name = '変更';
  assert.equal(data[0].groups[0].tags[0].name, 'トリガー', '元のデータは変更しない');
  assert.deepEqual([...expandChecked(data, new Set(['g2']))].sort(), ['c1', 'g2', 't3']);
  assert.deepEqual(pickChecked(data, new Set()), []);
});

test('同じ作品のキャラをまとめて切り出し、配布データに結合する（同じ名前はまとまり、重複タグは入らない）', () => {
  const data = sample();
  const out = mergeAppend([], pickChecked(data, new Set(['g1']))).categories;
  const r = mergeAppend(out, pickChecked(data, new Set(['g1', 'g2'])));
  assert.equal(r.categories.length, 1);
  assert.deepEqual(r.categories[0].groups.map((g) => g.name), ['キャラ1', 'キャラ2']);
  assert.equal(r.addedTags, 1);
  assert.equal(r.duplicateTags, 2);
});

test('編集：名前の変更・複製・移動・並べ替え・削除', () => {
  const data = sample();
  assert.ok(renameNode(data, 'g1', '新しい名前'));
  assert.equal(data[0].groups[0].name, '新しい名前');
  const copyId = duplicateNode(data, 'g1');
  assert.equal(data[0].groups[1].id, copyId);
  assert.notEqual(data[0].groups[1].tags[0].id, 't1', '複製した子にも新しい id を付ける');
  assert.ok(moveNode(data, 't3', 'g3'));
  assert.deepEqual(data[1].groups[0].tags.map((t) => t.id), ['t4', 't3']);
  assert.equal(moveNode(data, 't3', 'c1'), false, 'タグはカテゴリーへは移せない');
  assert.ok(moveNode(data, 'g3', 'c1'));
  assert.equal(data[1].groups.length, 0);
  assert.ok(reorder(data[0].groups, 0, 2));
  assert.equal(data[0].groups[2].name, '新しい名前');
  assert.ok(removeNode(data, 'c2'));
  assert.equal(data.length, 1);
  assert.equal(locate(data, 'c2'), null);
  assert.equal(locate(data, 't4').kind, 'tag');
});

test('一括置換：対象を絞れる。重複タグを見つけて消せる', () => {
  const data = sample();
  data[0].groups[0].tags.push(tag('t5', 'トリガー', 'トリガー-content'));
  assert.equal(replaceInContent(data, '-content', ', x', new Set(['t1'])), 1);
  assert.equal(data[0].groups[0].tags[0].content, 'トリガー, x');
  assert.equal(findDuplicateTags(data).length, 0, 't1 を変えたので t5 は重複ではなくなった');
  data[0].groups[0].tags.push(tag('t6', '衣装', '衣装-content'));
  assert.equal(findDuplicateTags(data).length, 1);
  assert.equal(removeDuplicateTags(data), 1);
  assert.deepEqual(data[0].groups[0].tags.map((t) => t.id), ['t1', 't2', 't5']);
  assert.equal(replaceInContent(data, '', 'x'), 0);
});

test('書き出し：全タグの tags を付け、ID を付け直す。分け方ごとのファイル名', () => {
  const data = sample();
  const exp = toExport(data);
  assert.equal(exp[0].tags.length, 3);
  assert.notEqual(exp[0].id, 'c1');
  assert.equal(toExport(data, { reassignIds: false })[0].groups[0].tags[0].id, 't1');
  assert.equal(data[0].tags, undefined, '元のデータは変更しない');

  assert.deepEqual(buildExportFiles(data, { split: 'single', baseName: 'my:data' }).map((f) => f.name), ['my_data.json']);
  assert.deepEqual(buildExportFiles(data, { split: 'category' }).map((f) => f.name), ['作品A.json', '作品B.json']);
  const byGroup = buildExportFiles(data, { split: 'group' });
  assert.deepEqual(byGroup.map((f) => f.name), ['作品A_キャラ1.json', '作品A_キャラ2.json', '作品B_キャラ3.json']);
  assert.equal(byGroup[1].categories[0].groups.length, 1);
  const same = [{ ...data[0] }, { ...data[0], id: 'x' }];
  assert.deepEqual(buildExportFiles(same, { split: 'category' }).map((f) => f.name), ['作品A.json', '作品A_2.json']);
  assert.equal(safeFilename('a/b?.'), 'a_b_');
  assert.equal(safeFilename('...'), 'data');
});

test('検証：アプリで読み飛ばされる項目はエラー、名前の重複や空のグループは注意', () => {
  const ok = validateFiles(buildExportFiles(sample()));
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.warnings, []);
  assert.equal(ok.files[0].counts.tags, 4);
  assert.deepEqual(normalizeCategories(JSON.parse(ok.files[0].text)).categories.length, 2);

  const bad = sample();
  bad[0].groups[0].tags[0].content = ' ';
  bad[0].groups.push({ id: 'g9', name: 'キャラ1', tags: [] });
  const r = validateFiles(buildExportFiles(bad));
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /タグ 1/);
  assert.equal(r.warnings.length, 2);
  assert.match(validateFiles([]).errors[0], /ありません/);
});

test('YAML の書き出し：詳細形式は読み直せて、簡易形式はランダム・サムネイル・複数行があるとエラー', () => {
  const data = sample();
  const detailed = validateFiles(buildExportFiles(data, { format: 'yaml-detailed' }), { format: 'yaml-detailed' });
  assert.deepEqual(detailed.errors, []);
  assert.deepEqual(detailed.files.map((f) => f.name), ['tag-data.yaml']);
  assert.match(detailed.files[0].text, /^- category: 作品A\n {2}groups:/);
  assert.equal(detailed.files[0].counts.tags, 4);

  const simple = validateFiles(buildExportFiles(data, { format: 'yaml-simple', split: 'category' }), { format: 'yaml-simple' });
  assert.deepEqual(simple.errors, []);
  assert.deepEqual(simple.files.map((f) => f.name), ['作品A.yaml', '作品B.yaml']);
  assert.match(simple.files[0].text, /^作品A:\n {2}キャラ1:\n {4}トリガー: トリガー-content\n/);

  const withRandom = sample();
  withRandom[0].random = { mode: 'random', count: 1 };
  const blocked = validateFiles(buildExportFiles(withRandom, { format: 'yaml-simple' }), { format: 'yaml-simple' });
  assert.equal(blocked.errors.length, 1);
  assert.match(blocked.errors[0], /簡易形式では書けない.*ランダム.*詳細形式/);
  assert.deepEqual(validateFiles(buildExportFiles(withRandom, { format: 'yaml-detailed' }), { format: 'yaml-detailed' }).errors, []);
});

test('入力欄の確認：空と上限', () => {
  assert.equal(checkTagFields('a', 'b'), '');
  assert.match(checkTagFields(' ', 'b'), /名前/);
  assert.match(checkTagFields('a', ''), /内容/);
  assert.match(checkTagFields('x'.repeat(101)), /100 文字/);
  assert.equal(checkTagFields('グループ名'), '', '内容を渡さなければ名前だけを確かめる');
  assert.deepEqual(counts(sample()), { categories: 2, groups: 3, tags: 4 });
});

test('データセット：画像と .txt を組にし、タグの出現数を表記ゆれをまとめて数える', () => {
  const { pairs, images, captions } = pairFiles([
    { path: 'set/001.png' }, { path: 'set/001.txt' }, { path: 'set/002.jpg' }, { path: 'set/note.md' },
  ]);
  assert.equal(pairs.length, 2);
  assert.equal(images.length, 2);
  assert.equal(captions.length, 1);
  assert.equal(pairs[0].caption.path, 'set/001.txt');
  const agg = aggregateCaptions(['1girl, long_hair, smile', '1girl, long hair, Long Hair, blush', 'blush, 1girl']);
  assert.deepEqual(agg, [
    { key: '1girl', text: '1girl', count: 3 },
    { key: 'long hair', text: 'long_hair', count: 2 },
    { key: 'blush', text: 'blush', count: 2 },
    { key: 'smile', text: 'smile', count: 1 },
  ]);
});

test('Civitai：見出しがくっついたタグ列を分け、別の行の見出しも名前にする', () => {
  const md = [
    '### Leaf作の「**To Heart**」より、**HMX-12 マルチ**です。',
    '',
    'weight: 0.6-0.8 推奨',
    'トリガー (Trigger)hmx-12 multi,green eyes,green hair,',
    'メイド服 (maid suit)maid,brown dress,apron,',
    '### 衣装：制服',
    '    school uniform, serafuku, (red ribbon:1.2), skirt',
    '(masterpiece:1.2), best quality, 1girl',
    'Trigger: abc, def, ghi',
    '髪下し ※入浴時に変更yua (your_diary:1.1),pink eyes,hair down,',
    '日本語の文章、カンマ、が、あっても、候補にしない',
    'If you want to stay true to the original style, feel free to lower the weight, and so on.',
    '<!-- BaseModel: Illustrious -->',
  ].join('\n');
  const r = parseCivitaiText(md, 'HMX-12.md');
  assert.equal(r.title, 'HMX-12');
  assert.deepEqual(r.baseModels, ['Illustrious']);
  assert.deepEqual(r.candidates, [
    { label: 'トリガー (Trigger)', content: 'hmx-12 multi,green eyes,green hair,' },
    { label: 'メイド服 (maid suit)', content: 'maid,brown dress,apron,' },
    { label: '衣装：制服', content: 'school uniform, serafuku, (red ribbon:1.2), skirt' },
    { label: '', content: '(masterpiece:1.2), best quality, 1girl' },
    { label: 'Trigger', content: 'abc, def, ghi' },
    { label: '髪下し ※入浴時に変更', content: 'yua (your_diary:1.1),pink eyes,hair down,' },
  ]);
  assert.equal(parseCivitaiText('# タイトル\na, b, c').title, 'タイトル');
});

test('zip の書き出し：アプリの zip 読み込みで読め、CRC も正しい', async () => {
  const entries = [{ name: '作品A_キャラ1.json', text: '[{"a":"日本語"}]' }, { name: 'b.json', text: '[]' }];
  const bytes = createZip(entries);
  const back = await readZipEntries(new Blob([bytes]), 1024 * 1024);
  assert.deepEqual(back, entries);
  const data = new TextEncoder().encode('hello');
  assert.equal(crc32(data), zlib.crc32(data));
});
