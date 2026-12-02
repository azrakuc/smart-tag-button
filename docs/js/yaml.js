// YAML 形式の辞書の読み書き（SPEC 18 章）。外部ライブラリは使わず、辞書に必要な YAML だけを自作で読む。
// 読むだけでコードは実行しない。アンカー・エイリアス（& *）、複数の文書、独自の型（! !!）、マージキー（<<）、タブのインデントは受け付けない。
// エラーは「12 行目：…」のように行番号つきで出す（tr で日英）。
import { tr } from './i18n.js';

export const YAML_MAX_DEPTH = 16; // 入れ子の深さの上限（辞書は、詳細形式でも 7 段）

const ESCAPES = { n: '\n', t: '\t', r: '\r', 0: '\0', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v', ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\u0085', _: ' ', L: '\u2028', P: '\u2029' };
const HEX_ESCAPES = { x: 2, u: 4, U: 8 };
const MAX_CODE_POINT = 0x10ffff;
const NUMBER_RE = /^[-+]?\d+(\.\d+)?([eE][-+]?\d+)?$/;
const NUMBER_PREFIX_RE = /^[0-9０-９]+[.．、)）]\s*/; // 簡易形式のグループ名・カテゴリー名の先頭の番号（「1. 日常服」）
const isItem = (body) => body === '-' || body.startsWith('- ');

const fail = (no, ja, en) => new Error(tr(`${no} 行目：${ja}`, `Line ${no}: ${en}`));

// --- 文字列の部品 ---
// 行の途中のコメント（空白＋#）を取り除く。引用符の中の # は残す。
function stripComment(s) {
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (quote === '"' && ch === '\\') i++;
      else if (ch === quote) {
        if (quote === "'" && s[i + 1] === "'") i++;
        else quote = null;
      }
    } else if ((ch === '"' || ch === "'") && (i === 0 || /[\s[{,]/.test(s[i - 1]))) {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) {
      return s.slice(0, i);
    }
  }
  return s;
}

// s[p] の引用符から始まる文字列を読む。{ value, end }（end は閉じ引用符の次の位置）。
function readQuoted(s, p, no) {
  const q = s[p];
  let out = '';
  for (let i = p + 1; i < s.length; i++) {
    const ch = s[i];
    if (q === "'") {
      if (ch !== "'") out += ch;
      else if (s[i + 1] === "'") {
        out += "'";
        i++;
      } else return { value: out, end: i + 1 };
    } else if (ch === '"') {
      return { value: out, end: i + 1 };
    } else if (ch === '\\') {
      const e = s[++i];
      if (e !== undefined && Object.hasOwn(HEX_ESCAPES, e)) {
        const hex = s.slice(i + 1, i + 1 + HEX_ESCAPES[e]);
        const code = Number.parseInt(hex, 16);
        if (hex.length !== HEX_ESCAPES[e] || !/^[0-9a-fA-F]+$/.test(hex) || code > MAX_CODE_POINT) {
          throw fail(no, `エスケープ \\${e}${hex} が正しくありません。`, `Invalid escape \\${e}${hex}.`);
        }
        out += String.fromCodePoint(code);
        i += hex.length;
      } else if (e !== undefined && Object.hasOwn(ESCAPES, e)) {
        out += ESCAPES[e];
      } else {
        throw fail(no, `エスケープ \\${e ?? ''} には対応していません。`, `Unsupported escape \\${e ?? ''}.`);
      }
    } else {
      out += ch;
    }
  }
  throw fail(no, '引用符が閉じていません（引用符の文字列は 1 行で書いてください）。', 'The quote is not closed (write quoted strings on one line).');
}

function checkPlainStart(s, no) {
  const c = s[0];
  if (c === '&' || c === '*') throw fail(no, 'アンカー・エイリアス（& *）には対応していません。', 'Anchors and aliases (& *) are not supported.');
  if (c === '!') throw fail(no, '型の指定（! !!）には対応していません。', 'Tags (! !!) are not supported.');
  if (c !== undefined && '%@`'.includes(c)) throw fail(no, `「${c}」で始まる値は、引用符で囲んでください。`, `Quote values that start with "${c}".`);
}

function resolveScalar(s) {
  if (s === '' || s === '~' || /^(null|Null|NULL)$/.test(s)) return null;
  if (/^(true|True|TRUE)$/.test(s)) return true;
  if (/^(false|False|FALSE)$/.test(s)) return false;
  if (NUMBER_RE.test(s)) return Number(s);
  return s;
}

// --- フロー（{ } と [ ]、1 行）---
function parseFlow(s, no) {
  let p = 0;
  const ws = () => {
    while (s[p] === ' ') p++;
  };
  const plainText = (stops) => {
    const start = p;
    while (p < s.length && !stops.includes(s[p])) p++;
    const t = s.slice(start, p).trim();
    if (t) checkPlainStart(t, no);
    return t;
  };
  const value = (depth) => {
    if (depth > YAML_MAX_DEPTH) throw fail(no, '入れ子が深すぎます。', 'Nested too deeply.');
    ws();
    const c = s[p];
    if (c === '[') {
      p++;
      const arr = [];
      for (;;) {
        ws();
        if (s[p] === ']') break;
        arr.push(value(depth + 1));
        ws();
        if (s[p] === ',') p++;
        else if (s[p] !== ']') throw fail(no, '「]」か「,」が必要です。', 'Expected "]" or ",".');
      }
      p++;
      return arr;
    }
    if (c === '{') {
      p++;
      const map = new Map();
      for (;;) {
        ws();
        if (s[p] === '}') break;
        let key;
        if (s[p] === '"' || s[p] === "'") {
          const q = readQuoted(s, p, no);
          key = q.value;
          p = q.end;
        } else {
          key = plainText(':,}');
        }
        if (key === '') throw fail(no, 'キーが空です。', 'Empty key.');
        if (key === '<<') throw fail(no, 'マージキー（<<）には対応していません。', 'Merge keys (<<) are not supported.');
        if (map.has(key)) throw fail(no, `キー「${key}」が重複しています。`, `Duplicate key "${key}".`);
        ws();
        if (s[p] !== ':') throw fail(no, `「${key}」の後ろに「:」が必要です。`, `Expected ":" after "${key}".`);
        p++;
        ws();
        map.set(key, s[p] === ',' || s[p] === '}' ? null : value(depth + 1));
        ws();
        if (s[p] === ',') p++;
        else if (s[p] !== '}') throw fail(no, '「}」か「,」が必要です。', 'Expected "}" or ",".');
      }
      p++;
      return map;
    }
    if (c === '"' || c === "'") {
      const q = readQuoted(s, p, no);
      p = q.end;
      return q.value;
    }
    return resolveScalar(plainText(',]}'));
  };
  const v = value(1);
  ws();
  if (p < s.length) throw fail(no, `「${s.slice(p, p + 10)}」の位置で読めません。`, `Cannot read at "${s.slice(p, p + 10)}".`);
  return v;
}

// 1 行に書かれた値（フロー、引用符つき、引用符なし）。
function parseInline(s, no) {
  if (s[0] === '[' || s[0] === '{') return parseFlow(s, no);
  if (s[0] === '"' || s[0] === "'") {
    const q = readQuoted(s, 0, no);
    if (s.slice(q.end).trim()) throw fail(no, '閉じ引用符の後ろに余分な文字があります。', 'Extra characters after the closing quote.');
    return q.value;
  }
  checkPlainStart(s, no);
  return resolveScalar(s);
}

// 「キー: 値」の「:」の位置（キーでなければ -1）。
function findKeySplit(body, no) {
  if (body[0] === '[' || body[0] === '{') return -1;
  if (body[0] === '"' || body[0] === "'") {
    const rest = body.slice(readQuoted(body, 0, no).end).trimStart();
    if (rest[0] !== ':' || (rest.length > 1 && rest[1] !== ' ')) return -1;
    return body.length - rest.length;
  }
  const i = body.indexOf(': ');
  if (i >= 0) return i;
  return body.endsWith(':') ? body.length - 1 : -1;
}

function parseKey(text, no) {
  const s = text.trim();
  if (s[0] === '"' || s[0] === "'") return readQuoted(s, 0, no).value;
  if (s === '') throw fail(no, 'キーが空です。', 'Empty key.');
  if (s === '<<') throw fail(no, 'マージキー（<<）には対応していません。', 'Merge keys (<<) are not supported.');
  checkPlainStart(s, no);
  if ('|>?,]}'.includes(s[0])) throw fail(no, `「${s[0]}」で始まるキーは、引用符で囲んでください。`, `Quote keys that start with "${s[0]}".`);
  return s;
}

// --- 本体 ---
// YAML の文字列を、Map（マッピング。順序を保つ）・配列・文字列・数値・真偽値・null にする。
export function parseYaml(source) {
  const lines = String(source).replace(/^\ufeff/, '').split(/\r\n|\n|\r/).map((raw, i) => {
    const indent = raw.length - raw.trimStart().length;
    return { no: i + 1, raw, indent, body: stripComment(raw.slice(indent)).trimEnd() };
  });
  // 先頭の「---」は 1 つだけ許す。ほかの文書の区切りと、ディレクティブは受け付けない。
  let started = false;
  for (const l of lines) {
    if (l.body === '') continue;
    if (l.indent === 0 && (l.body === '---' || l.body === '...' || l.body.startsWith('--- ') || l.body[0] === '%')) {
      if (l.body === '---' && !started) l.body = '';
      else throw fail(l.no, '複数の文書（--- ... %）には対応していません。', 'Multiple documents (--- ... %) are not supported.');
    }
    started = true;
  }

  let i = 0;
  const skip = () => {
    while (i < lines.length && lines[i].body === '') i++;
  };
  const check = (l, depth) => {
    if (/^ *\t/.test(l.raw)) throw fail(l.no, 'インデントにタブは使えません（空白を使ってください）。', 'Tabs cannot be used for indentation (use spaces).');
    if (depth > YAML_MAX_DEPTH) throw fail(l.no, '入れ子が深すぎます。', 'Nested too deeply.');
  };

  // 次の行が parentIndent より深いブロックなら読む。なければ null。
  const parseChild = (parentIndent, depth) => {
    skip();
    return i < lines.length && lines[i].indent > parentIndent ? parseBlock(lines[i].indent, depth) : null;
  };

  function parseBlockScalar(header, parentIndent, no) {
    const m = header.match(/^([|>])([+-]?)$/);
    if (!m) throw fail(no, `ブロックの書き方「${header}」には対応していません（| か > のあとに書けるのは + と - だけです）。`, `Unsupported block style "${header}" (only + or - may follow | or >).`);
    const [, style, chomp] = m;
    const body = [];
    while (i < lines.length && (lines[i].raw.trim() === '' || lines[i].indent > parentIndent)) body.push(lines[i++].raw);
    let trailing = 0;
    while (body.length && body[body.length - 1].trim() === '') {
      body.pop();
      trailing++;
    }
    if (body.length === 0) return chomp === '+' ? '\n'.repeat(trailing) : '';
    const blockIndent = Math.min(...body.filter((r) => r.trim() !== '').map((r) => r.length - r.trimStart().length));
    const rows = body.map((r) => (r.trim() === '' ? '' : r.slice(blockIndent)));
    let out;
    if (style === '|') {
      out = rows.join('\n');
    } else {
      // 折りたたみ：続く行は空白でつなぎ、空行は改行にする
      out = '';
      let blanks = 0;
      let wrote = false;
      for (const r of rows) {
        if (r === '') {
          blanks++;
          continue;
        }
        out += wrote ? (blanks ? '\n'.repeat(blanks) : ' ') + r : '\n'.repeat(blanks) + r;
        wrote = true;
        blanks = 0;
      }
    }
    if (chomp === '-') return out;
    return `${out}\n${chomp === '+' ? '\n'.repeat(trailing) : ''}`;
  }

  const valueText = (rest, l, parentIndent) => (rest[0] === '|' || rest[0] === '>' ? parseBlockScalar(rest, parentIndent, l.no) : parseInline(rest, l.no));

  function parseSeq(indent, depth) {
    const arr = [];
    for (;;) {
      skip();
      if (i >= lines.length || lines[i].indent < indent) break;
      const l = lines[i];
      check(l, depth);
      if (l.indent > indent) throw fail(l.no, 'インデントが合いません。', 'Inconsistent indentation.');
      if (!isItem(l.body)) break;
      const rest = l.body.slice(1).trim();
      if (rest === '') {
        i++;
        arr.push(parseChild(indent, depth + 1));
      } else if (isItem(rest) || findKeySplit(rest, l.no) >= 0) {
        // 「- キー: 値」「- - 値」：「- 」の後ろを、1 段深い行として読む
        const col = indent + l.body.indexOf(rest, 1);
        lines[i] = { ...l, indent: col, body: rest };
        arr.push(parseBlock(col, depth + 1));
      } else {
        i++;
        arr.push(valueText(rest, l, indent));
      }
    }
    return arr;
  }

  function parseMap(indent, depth) {
    const map = new Map();
    for (;;) {
      skip();
      if (i >= lines.length || lines[i].indent < indent) break;
      const l = lines[i];
      check(l, depth);
      if (l.indent > indent) throw fail(l.no, 'インデントが合いません。', 'Inconsistent indentation.');
      if (isItem(l.body)) break;
      const at = findKeySplit(l.body, l.no);
      if (at < 0) throw fail(l.no, '「キー: 値」の形になっていません（「:」の後ろに空白が必要です）。', 'Not in "key: value" form (a space is required after ":").');
      const key = parseKey(l.body.slice(0, at), l.no);
      if (map.has(key)) throw fail(l.no, `キー「${key}」が重複しています。`, `Duplicate key "${key}".`);
      const rest = l.body.slice(at + 1).trim();
      i++;
      if (rest !== '') {
        map.set(key, valueText(rest, l, indent));
        continue;
      }
      skip();
      // 「キー:」と同じ深さから始まるリストも、そのキーの値として読む
      map.set(key, i < lines.length && lines[i].indent === indent && isItem(lines[i].body) ? parseSeq(indent, depth + 1) : parseChild(indent, depth + 1));
    }
    return map;
  }

  function parseBlock(indent, depth) {
    const l = lines[i];
    check(l, depth);
    if (isItem(l.body)) return parseSeq(indent, depth);
    if (findKeySplit(l.body, l.no) >= 0) return parseMap(indent, depth);
    i++;
    return valueText(l.body, l, indent - 1);
  }

  skip();
  if (i >= lines.length) return null;
  const result = parseBlock(lines[i].indent, 1);
  skip();
  if (i < lines.length) {
    throw fail(lines[i].no, 'ここから先を読めません（インデントや書き方を確認してください）。', 'Cannot read from here (check the indentation and syntax).');
  }
  return result;
}

// --- 辞書の形（JSON と同じ形のデータ）にする ---
const plain = (v) => {
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, plain(x)]));
  if (Array.isArray(v)) return v.map(plain);
  return v;
};
// 名前と内容は、数値・真偽値で書かれていても文字として扱う（「2024」「true」など）。
const asText = (v) => (typeof v === 'number' || typeof v === 'boolean' ? String(v) : v);
const tidyTag = (t) => {
  if (!t || typeof t !== 'object') return t;
  const out = { ...t, name: asText(t.name), content: asText(t.content) };
  if (typeof out.content === 'string') out.content = out.content.trimEnd(); // ブロックの文字列の末尾の改行を落とす
  return out;
};

function detailedToData(list) {
  return list.map((raw) => {
    const c = plain(raw);
    if (!c || typeof c !== 'object' || Array.isArray(c)) return c;
    const out = { ...c };
    if (!('categoryName' in out) && 'category' in out) out.categoryName = out.category;
    delete out.category;
    out.categoryName = asText(out.categoryName);
    if (Array.isArray(out.groups)) {
      out.groups = out.groups.map((g) => (g && typeof g === 'object' ? { ...g, name: asText(g.name), ...(Array.isArray(g.tags) ? { tags: g.tags.map(tidyTag) } : {}) } : g));
    }
    if (Array.isArray(out.tags)) out.tags = out.tags.map(tidyTag);
    return out;
  });
}

const stripNumber = (name) => name.replace(NUMBER_PREFIX_RE, '').trim() || name;

function simpleToData(map) {
  const asMap = (v, where, hint) => {
    if (v === null) return new Map();
    if (v instanceof Map) return v;
    throw new Error(tr(`${where}の中は、${hint} の形で書いてください。`, `Inside ${where}, write ${hint}.`));
  };
  return [...map].map(([catName, groupsValue]) => ({
    categoryName: stripNumber(catName),
    groups: [...asMap(groupsValue, `「${catName}」`, 'グループ名: …').entries()].map(([groupName, tagsValue]) => ({
      name: stripNumber(groupName),
      tags: [...asMap(tagsValue, `「${catName} > ${groupName}」`, 'タグ名: 内容').entries()].map(([name, content]) => {
        if (content instanceof Map || Array.isArray(content)) {
          throw new Error(tr(
            `「${catName} > ${groupName} > ${name}」の内容は、文字で書いてください（ランダムやサムネイルは詳細形式で書きます）。`,
            `The content of "${catName} > ${groupName} > ${name}" must be text (use the detailed format for random settings and thumbnails).`,
          ));
        }
        return tidyTag({ name, content: content ?? '' });
      }),
    })),
  }));
}

// YAML の文字列を、JSON と同じ形の配列にする（normalizeCategories に渡す前の形）。簡易形式と詳細形式を、中身で見分ける。
export function yamlToData(source) {
  const v = parseYaml(source);
  if (Array.isArray(v)) return detailedToData(v);
  if (v instanceof Map) return simpleToData(v);
  throw new Error(tr(
    '形式が正しくありません。YAML の辞書は、「カテゴリー: …」の形（簡易形式）か、「- category: …」のリスト（詳細形式）で書いてください。',
    'Invalid format. Write the dictionary as "category: …" (simple format) or as a "- category: …" list (detailed format).',
  ));
}

// --- 書き出し ---
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/;
const isPlainSafe = (s) =>
  typeof s === 'string' && s !== '' && s === s.trim() && !CONTROL_RE.test(s)
  && !'-?:,[]{}#&*!|>\'"%@`'.includes(s[0]) && !s.includes(': ') && !s.includes(' #') && !s.endsWith(':')
  && typeof resolveScalar(s) === 'string' && s !== '---' && s !== '...';
const scalar = (s) => (isPlainSafe(s) ? s : JSON.stringify(s));

// 複数行の文字は、ブロック（|-）にできるときだけブロックにする。できなければ引用符つきで 1 行にする。
function field(key, value, pad) {
  const lines = value.split('\n');
  const blockOk = lines.length > 1 && !CONTROL_RE.test(value.replaceAll('\n', '')) && lines.every((l) => l === l.trimEnd())
    && !/^\s/.test(lines[0]) && !value.endsWith('\n');
  if (!blockOk) return [`${pad}${key}: ${scalar(value)}`];
  return [`${pad}${key}: |-`, ...lines.map((l) => (l === '' ? '' : `${pad}  ${l}`))];
}

const randomText = (r) => `{ ${Object.entries(r).map(([k, v]) => `${k}: ${typeof v === 'string' ? scalar(v) : v}`).join(', ')} }`;

function detailedLines(categories) {
  const out = [];
  for (const c of categories) {
    out.push(`- category: ${scalar(c.categoryName)}`);
    if (c.random) out.push(`  random: ${randomText(c.random)}`);
    out.push(c.groups.length === 0 ? '  groups: []' : '  groups:');
    for (const g of c.groups) {
      out.push(`    - name: ${scalar(g.name)}`);
      if (g.random) out.push(`      random: ${randomText(g.random)}`);
      out.push(g.tags.length === 0 ? '      tags: []' : '      tags:');
      for (const t of g.tags) {
        out.push(`        - name: ${scalar(t.name)}`);
        out.push(...field('content', t.content, '          '));
        if (t.thumbnail) out.push(`          thumbnail: ${scalar(t.thumbnail)}`);
      }
    }
  }
  return out;
}

function simpleLines(categories) {
  const out = [];
  for (const c of categories) {
    out.push(`${scalar(c.categoryName)}:`);
    for (const g of c.groups) {
      out.push(`  ${scalar(g.name)}:`);
      for (const t of g.tags) out.push(`    ${scalar(t.name)}: ${scalar(t.content)}`);
    }
  }
  return out;
}

// 簡易形式では書けない内容（理由の一覧。空なら書ける）。
export function simpleBlockers(categories) {
  const found = new Set();
  const dup = (names, where) => {
    if (new Set(names).size !== names.length) found.add(tr(`${where}に同じ名前があります（キーが重なります）`, `Duplicate names in ${where} (keys would collide)`));
  };
  const numbered = (name) => {
    if (NUMBER_PREFIX_RE.test(name)) found.add(tr(`番号で始まる名前「${name}」（読み込むときに番号が取り除かれます）`, `A name that starts with a number: "${name}" (the number is removed on import)`));
  };
  const randomSetting = tr('ランダムの設定', 'random settings');
  dup(categories.map((c) => c.categoryName), 'カテゴリー');
  for (const c of categories) {
    if (c.random) found.add(randomSetting);
    numbered(c.categoryName);
    dup(c.groups.map((g) => g.name), `「${c.categoryName}」のグループ`);
    for (const g of c.groups) {
      if (g.random) found.add(randomSetting);
      numbered(g.name);
      dup(g.tags.map((t) => t.name), `「${c.categoryName} > ${g.name}」のタグ`);
      for (const t of g.tags) {
        if (t.thumbnail) found.add(tr('サムネイル', 'thumbnails'));
        if (/[\r\n]/.test(t.content)) found.add(tr('複数行の内容', 'multi-line content'));
      }
    }
  }
  return [...found];
}

// 辞書を YAML の文字列にする。style：'simple'（簡易形式）または 'detailed'（詳細形式）。ID は書かない。
// 簡易形式で書けない内容があるときは例外を投げる（先に simpleBlockers で確かめる）。
export function stringifyDictionary(categories, { style = 'detailed' } = {}) {
  if (style === 'simple') {
    const blockers = simpleBlockers(categories);
    if (blockers.length) throw new Error(tr(`簡易形式では書けない内容があります：${blockers.join('、')}`, `Cannot be written in the simple format: ${blockers.join(', ')}`));
    return `${simpleLines(categories).join('\n')}\n`;
  }
  if (style !== 'detailed') throw new Error(`Unknown style: ${style}`);
  return `${detailedLines(categories).join('\n')}\n`;
}
