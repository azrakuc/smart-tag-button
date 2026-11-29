// Civitai の説明文（civitai-my-list / civitai-detail が保存した md、またはページからコピーした文）から、
// タグ列の候補を取り出す（DOM に依存しない）。
// 説明文の書き方は決まっていないため、「カンマで区切られた英字のタグ列」を見つけて候補にするだけにとどめ、
// 名前と内容は画面で直してから使う前提にする。

// 行頭の Markdown の記号（見出し・引用・箇条書き・コードの字下げ）と、強調の ** を取り除く。
const cleanLine = (line) =>
  line
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/, '')
    .replace(/\*\*|__|`/g, '')
    .trim();

const NON_ASCII_RE = /[^\x00-\x7f]/;
const COMMA_MIN = 2;
const NON_ASCII_RATIO_MAX = 0.1;
const LABEL_LINE_MAX = 60;
// 1 つのタグの語数の上限。これより長い区切りがあれば、タグ列ではなく英語の文章とみなす。
const TAG_WORDS_MAX = 6;

// タグ列らしいか：カンマが 2 つ以上あり、英字が主体（英字以外の文字が 1 割以下）で、文章のような長い区切りがない。
function isTagList(text) {
  if ((text.match(/,/g) || []).length < COMMA_MIN) return false;
  const nonAscii = [...text].filter((ch) => NON_ASCII_RE.test(ch)).length;
  if (nonAscii / text.length > NON_ASCII_RATIO_MAX) return false;
  return text.split(',').every((part) => part.trim().split(/\s+/).length <= TAG_WORDS_MAX);
}

const lastNonAsciiIndex = (s) => {
  for (let i = s.length - 1; i >= 0; i--) if (NON_ASCII_RE.test(s[i])) return i;
  return -1;
};

// 「トリガー (Trigger)hmx-12 multi,green eyes,...」や「衣装：a, b, c」のように、
// 見出しとタグ列が 1 行にくっついているときに分ける。分けられなければ label は ''。
// 見出しは「最初のカンマより前で、最後の日本語の文字まで」。その直後の「(英語の見出し)」も見出しに含める。
// （"yua (your_diary:1.1)" のようなタグの中の括弧やコロンで切らないため）
function splitLabel(line) {
  const firstComma = line.indexOf(',');
  const head = firstComma < 0 ? line : line.slice(0, firstComma);
  let cut = lastNonAsciiIndex(head) + 1;
  if (cut > 0) {
    const paren = head.slice(cut).match(/^\s*\([^()]*\)/);
    if (paren) cut += paren[0].length;
  } else {
    // 英字だけの見出しは、行頭の「Trigger:」の形だけを認める（"(red ribbon:1.2)" のような重み付きタグを切らないため）
    const m = head.match(/^[A-Za-z][A-Za-z ]*\s*:/);
    cut = m ? m[0].length : 0;
  }
  const label = line.slice(0, cut).trim().replace(/\s*[:：]$/, '').trim();
  const content = line.slice(cut).trim();
  if (!label || !content) return { label: '', content: line };
  return { label, content };
}

// 説明文から { title, baseModels, candidates: [{ label, content }] } を取り出す。
// 見出しが同じ行にないタグ列は、直前の短い行（見出しなど）を名前にする。
export function parseCivitaiText(text, fileName = '') {
  const lines = String(text).split(/\r?\n/);
  const candidates = [];
  const baseModels = [];
  let title = '';
  let lastLabel = '';
  for (const raw of lines) {
    const base = raw.match(/<!--\s*BaseModel:\s*(.*?)\s*-->/);
    if (base) {
      if (!baseModels.includes(base[1])) baseModels.push(base[1]);
      continue;
    }
    if (/^\s*<!--.*-->\s*$/.test(raw)) continue;
    if (!title) {
      const h = raw.match(/^\s*#\s+(.+)$/);
      if (h) title = cleanLine(h[1]);
    }
    const line = cleanLine(raw);
    if (!line) continue;
    const { label, content } = splitLabel(line);
    if (isTagList(content)) {
      candidates.push({ label: label || lastLabel, content });
      lastLabel = '';
    } else {
      lastLabel = line.length <= LABEL_LINE_MAX ? line.replace(/\s*[:：]$/, '') : '';
    }
  }
  return { title: title || fileName.replace(/\.(md|txt)$/i, ''), baseModels, candidates };
}
