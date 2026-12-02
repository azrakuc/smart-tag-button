import '../ja-locale.mjs'; // 表示言語を日本語にそろえる（先頭の import にすること）
import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { parseYaml, yamlToData, stringifyDictionary, simpleBlockers, YAML_MAX_DEPTH } from '../../docs/js/yaml.js';
import { parseFile } from '../../docs/js/io.js';
import { normalizeCategories, LIMITS } from '../../docs/js/storage.js';
import { buildZip } from '../zip-builder.mjs';

const file = (text, name = 'dict.yaml') => new File([text], name);
const names = (cats) => cats.map((c) => [c.categoryName, c.groups.map((g) => [g.name, g.tags.map((t) => [t.name, t.content])])]);

const SIMPLE = `# 衣装タグ辞書
衣装:                       # カテゴリー
  1. 日常服:                # グループ
    白シャツ＋スカート: white_shirt, collared_shirt, skirt   # タグ名: 内容
    パーカー: hoodie, hooded_jacket   # 色を変えるときは色タグだけ入れ替え
  2) 制服・職業系:
    メイド: maid, maid_headdress, apron
`;

test('簡易形式：カテゴリー > グループ > タグを読める（コメントは捨て、グループ名の番号は取り除く）', () => {
  assert.deepEqual(names(yamlToData(SIMPLE)), [[
    '衣装',
    [
      ['日常服', [['白シャツ＋スカート', 'white_shirt, collared_shirt, skirt'], ['パーカー', 'hoodie, hooded_jacket']]],
      ['制服・職業系', [['メイド', 'maid, maid_headdress, apron']]],
    ],
  ]]);
});

const DETAILED = `---
- category: キャラ
  random: { mode: random, count: 1 }
  groups:
    - name: 東方Project
      random: { mode: off }
      tags:
        - name: 博麗霊夢
          content: hakurei_reimu, brown hair   # コメント
        - name: 長い説明文
          content: |
            A high-quality illustration
              of a girl.

        - name: 引用 # コメント
          content: "a # b: \\"c\\" \\u3042"
        - name: 数字
          content: 2024
- categoryName: 空
  groups: []
`;

test('詳細形式：ランダム・ブロックの文字・引用符・コメントを読める', () => {
  const data = yamlToData(DETAILED);
  assert.equal(data[0].categoryName, 'キャラ');
  assert.deepEqual(data[0].random, { mode: 'random', count: 1 });
  const g = data[0].groups[0];
  assert.deepEqual(g.random, { mode: 'off' });
  assert.equal(g.tags[0].content, 'hakurei_reimu, brown hair');
  assert.equal(g.tags[1].content, 'A high-quality illustration\n  of a girl.'); // 末尾の改行は落とす
  assert.equal(g.tags[2].name, '引用');
  assert.equal(g.tags[2].content, 'a # b: "c" あ');
  assert.equal(g.tags[3].content, '2024'); // 数値で書いても文字として扱う
  assert.equal(data[1].categoryName, '空');
  const r = normalizeCategories(data);
  assert.equal(r.categories.length, 2);
  assert.deepEqual(r.categories[0].random, { mode: 'random', count: 1 });
});

test('折りたたみ（>）と、| の後ろの - + の扱い', () => {
  const v = parseYaml('a: >\n  one\n  two\n\n  three\nb: |-\n  x\n  y\n\nc: |+\n  z\n\nd: |\n  w\n');
  assert.equal(v.get('a'), 'one two\nthree\n');
  assert.equal(v.get('b'), 'x\ny');
  assert.equal(v.get('c'), 'z\n\n');
  assert.equal(v.get('d'), 'w\n');
});

test('キーと同じ深さのリスト、入れ子のリスト、フローの中身を読める', () => {
  const v = parseYaml('a:\n- 1\n- two\nb: [x, "y, z", { k: v }]\nc:\n  - - 1\n    - 2\n  - k: v\n    m: n\n');
  assert.deepEqual(v.get('a'), [1, 'two']);
  const b = v.get('b');
  assert.equal(b[1], 'y, z');
  assert.equal(b[2].get('k'), 'v');
  assert.deepEqual(v.get('c')[0], [1, 2]);
  assert.equal(v.get('c')[1].get('m'), 'n');
});

test('コメント：引用符の中の # と、# の前に空白のない文字は残す', () => {
  const v = parseYaml("a: 'x # y'   # c\nb: color#1 # c\nc: \"q'# r\"\nd: it's # c\n");
  assert.equal(v.get('a'), 'x # y');
  assert.equal(v.get('b'), 'color#1');
  assert.equal(v.get('c'), "q'# r");
  assert.equal(v.get('d'), "it's");
});

test('値の型：null / 真偽値 / 数値 / 文字', () => {
  const v = parseYaml('a:\nb: ~\nc: true\nd: -1.5\ne: 1girl\nf: "true"\n');
  assert.deepEqual([...v.values()], [null, null, true, -1.5, '1girl', 'true']);
});

test('エラーには行番号をつける', () => {
  assert.throws(() => parseYaml('a: 1\nb\n'), /^Error: 2 行目：/);
  assert.throws(() => parseYaml('a: 1\n  b: 2\n'), /2 行目：インデント/);
  assert.throws(() => parseYaml('a: 1\na: 2\n'), /2 行目：キー「a」が重複/);
  assert.throws(() => parseYaml('a: "x\n'), /1 行目：引用符が閉じていません/);
  assert.throws(() => parseYaml('a: [1, 2\n'), /1 行目/);
  assert.throws(() => parseYaml('a: "\\q"\n'), /1 行目：エスケープ/);
});

test('受け付けない YAML：アンカー・エイリアス・型・マージキー・複数文書・タブ・ディレクティブ', () => {
  assert.throws(() => parseYaml('a: &x 1\n'), /アンカー/);
  assert.throws(() => parseYaml('a: *x\n'), /アンカー/);
  assert.throws(() => parseYaml('a: !!str 1\n'), /型の指定/);
  assert.throws(() => parseYaml('<<: x\n'), /マージキー/);
  assert.throws(() => parseYaml('{ <<: x }\n'), /マージキー/);
  assert.throws(() => parseYaml('a: 1\n---\nb: 2\n'), /複数の文書/);
  assert.throws(() => parseYaml('a: 1\n...\n'), /複数の文書/);
  assert.throws(() => parseYaml('%YAML 1.2\n---\na: 1\n'), /複数の文書/);
  assert.throws(() => parseYaml('a:\n\tb: 1\n'), /タブ/);
  assert.throws(() => parseYaml('a: @x\n'), /引用符で囲んで/);
  assert.throws(() => parseYaml('a: "x" y\n'), /余分な文字/);
  assert.throws(() => parseYaml('a: |2\n  x\n'), /ブロックの書き方/);
});

test('入れ子の深さに上限がある', () => {
  const deep = (n) => Array.from({ length: n }, (_, i) => `${' '.repeat(i * 2)}k${i}:`).join('\n');
  assert.doesNotThrow(() => parseYaml(deep(YAML_MAX_DEPTH)));
  assert.throws(() => parseYaml(deep(YAML_MAX_DEPTH + 1)), /入れ子が深すぎます/);
  assert.throws(() => parseYaml(`a: ${'['.repeat(YAML_MAX_DEPTH + 1)}${']'.repeat(YAML_MAX_DEPTH + 1)}`), /入れ子が深すぎます/);
});

test('エイリアスで膨らませる攻撃の形は、そもそも読まない', () => {
  const bomb = 'a: &a [x, x, x]\nb: &b [*a, *a, *a]\nc: [*b, *b, *b]\n';
  assert.throws(() => parseYaml(bomb), /アンカー/);
});

test('辞書の形でない YAML は拒否する', () => {
  assert.throws(() => yamlToData('hello'), /形式が正しくありません/);
  assert.throws(() => yamlToData('a:\n  b: 1\n'), /「a > b」の中は、タグ名: 内容/);
  assert.throws(() => yamlToData('a:\n  b:\n    c:\n      d: 1\n'), /内容は、文字で/);
});

test('簡易形式の読み込みで、空のカテゴリーやグループも作れる', () => {
  assert.deepEqual(names(yamlToData('A:\nB:\n  G:\n')), [['A', []], ['B', [['G', []]]]]);
});

// --- ファイルとして読む（io.js） ---
test('parseFile：YAML を中身で見分けて読む（拡張子は問わない）', async () => {
  for (const name of ['d.yaml', 'd.yml', 'd.txt', 'd']) {
    const r = await parseFile(file(SIMPLE, name));
    assert.equal(r.categories[0].groups[0].tags.length, 2, name);
  }
  const json = await parseFile(file(JSON.stringify([{ categoryName: 'J', groups: [{ name: 'G', tags: [{ name: 'x', content: 'y' }] }] }]), 'd.yaml'));
  assert.equal(json.categories[0].categoryName, 'J'); // 拡張子が yaml でも、中身が JSON なら JSON として読む
});

test('parseFile：JSON のエラーは今までどおり、YAML のエラーは行番号つき', async () => {
  await assert.rejects(parseFile(file('{oops', 'a.json')), /JSON として読めません/);
  await assert.rejects(parseFile(file('a: 1\nb\n')), /2 行目：/);
  await assert.rejects(parseFile(file('')), /JSON として読めません/);
});

test('parseFile：YAML の上限は JSON と同じ（名前 100 文字・内容 5000 文字は読み飛ばし、ファイル 20MB）', async () => {
  const long = (n) => 'x'.repeat(n);
  const r = await parseFile(file(`A:\n  G:\n    ok: fine\n    ${long(LIMITS.name + 1)}: y\n    big: ${long(LIMITS.content + 1)}\n`));
  assert.equal(r.categories[0].groups[0].tags.length, 1);
  assert.equal(r.skippedTags, 2);
  await assert.rejects(parseFile({ size: LIMITS.fileBytes + 1, name: 'a.yaml', text: async () => '' }), /大きすぎます|too large/);
});

test('parseFile：zip の中の YAML も、JSON と同じ規則で読む（まとめて 1 つにする）', async () => {
  const zip = buildZip([
    { name: 'a.yaml', data: 'A:\n  G:\n    x: 1x\n' },
    { name: 'dir/b.yml', data: '- category: A\n  groups:\n    - name: G\n      tags:\n        - { name: y, content: 2y }\n' },
    { name: 'c.json', data: JSON.stringify([{ categoryName: 'B', groups: [{ name: 'H', tags: [{ name: 'z', content: 'zz' }] }] }]) },
  ]);
  const r = await parseFile(new File([zip], 'd.zip'));
  assert.equal(r.sourceFiles, 3);
  assert.deepEqual(names(r.categories).map(([c, g]) => [c, g.map(([n, t]) => [n, t.length])]), [['A', [['G', 2]]], ['B', [['H', 1]]]]);
  const bad = buildZip([{ name: 'a.yaml', data: 'a: 1\nb\n' }]);
  await assert.rejects(parseFile(new File([bad], 'd.zip')), /a\.yaml：2 行目/);
});

// --- 書き出し ---
const sample = () => normalizeCategories([
  { categoryName: '衣装', random: { mode: 'random', count: 2 }, groups: [
    { name: '日常服', random: { mode: 'off' }, tags: [
      { name: '白シャツ', content: 'white_shirt, skirt' },
      { name: 'a: b # c', content: 'x: y' },
      { name: '1girl', content: '- 先頭がハイフン' },
      { name: 'true', content: 'null' },
      { name: '複数行', content: 'line1\nline2\n\nline4' },
      { name: '引用符', content: '"q" \'s\' \\ \t タブ' },
      { name: '絵', content: 'p', thumbnail: 'data:image/png;base64,iVBORw0KGgo=' },
    ] },
    { name: '空のグループ', tags: [] },
  ] },
  { categoryName: '空', groups: [] },
]).categories;

test('詳細形式で書き出して読み直すと、同じ内容に戻る（ID は書かない）', () => {
  const text = stringifyDictionary(sample(), { style: 'detailed' });
  assert.doesNotMatch(text, /\bid:/);
  const back = normalizeCategories(yamlToData(text)).categories;
  const strip = (cats) => JSON.parse(JSON.stringify(cats, (k, v) => (k === 'id' ? undefined : v)));
  assert.deepEqual(strip(back), strip(sample()));
});

test('読み込むと、内容の末尾の空白と改行は落とす', () => {
  const text = ['A:', '  G:', '    x: "a\\n "'].join('\n');
  assert.equal(yamlToData(text)[0].groups[0].tags[0].content, 'a');
});

test('簡易形式：書ける内容は書き出して読み直すと同じ。書けない内容は理由を返す', () => {
  const simple = normalizeCategories([{ categoryName: 'A', groups: [{ name: 'G', tags: [
    { name: '白', content: 'white, skirt' }, { name: 'a: b # c', content: 'x: y' }, { name: '123', content: '456' }, { name: 'null', content: '- z' },
  ] }, { name: '空', tags: [] }] }]).categories;
  assert.deepEqual(simpleBlockers(simple), []);
  const text = stringifyDictionary(simple, { style: 'simple' });
  assert.deepEqual(names(yamlToData(text)), names(simple));
  assert.equal(text.split('\n')[1], '  G:');

  const blockers = simpleBlockers(sample());
  assert.ok(blockers.some((b) => /ランダム|random/.test(b)));
  assert.ok(blockers.some((b) => /サムネイル|thumbnail/.test(b)));
  assert.ok(blockers.some((b) => /複数行|multi-line/.test(b)));
  assert.throws(() => stringifyDictionary(sample(), { style: 'simple' }), /簡易形式では書けない/);
  const numbered = [{ id: 'a', categoryName: '1. 衣装', groups: [] }];
  assert.ok(simpleBlockers(numbered).some((b) => /番号/.test(b)));
  const dup = normalizeCategories([{ categoryName: 'A', groups: [{ name: 'G', tags: [{ name: 'x', content: '1' }, { name: 'x', content: '2' }] }] }]).categories;
  assert.ok(simpleBlockers(dup).some((b) => /同じ名前/.test(b)));
});

test('見本の YAML（samples/）は、そのまま読み込める', async () => {
  const simple = await parseFile(new File([fs.readFileSync('samples/dictionary-simple.yaml')], 'dictionary-simple.yaml'));
  assert.deepEqual(simple.categories.map((c) => c.groups.map((g) => g.name)), [['日常服', '制服・職業系'], ['基本']]);
  assert.equal(simple.categories[1].groups[0].tags[1].content, 'blush, embarrassed # 内容に # を入れるときは全体を囲む');
  assert.equal(simple.skippedTags, 0);
  const detailed = await parseFile(new File([fs.readFileSync('samples/dictionary-detailed.yaml')], 'dictionary-detailed.yaml'));
  assert.deepEqual(detailed.categories[0].random, { mode: 'random', count: 1 });
  assert.deepEqual(detailed.categories[1].groups[0].random, { mode: 'off' });
  assert.equal(detailed.categories[1].groups[1].tags[0].content, ['A high-quality illustration of a girl standing in a flower field,', 'soft morning light, detailed background.'].join('\n'));
});
