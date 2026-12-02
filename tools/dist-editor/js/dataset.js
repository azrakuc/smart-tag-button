// 学習データセット（画像と同じ名前の .txt に、カンマ区切りのタグ）を読む（DOM に依存しない）。
import { splitTags } from '../../../docs/js/tags.js';

export const IMAGE_RE = /\.(png|jpe?g|webp|gif)$/i;
export const CAPTION_RE = /\.txt$/i;

// 拡張子を除いた名前（フォルダを含む相対パス）。画像と .txt の組を作るときに使う。
export const stem = (path) => path.replace(/\.[^./\\]+$/, '');

// ファイルの一覧（{ path }）を、画像と .txt の組に分ける。
// フォルダの読み込み順は環境によって違うので、名前順に並べてから処理する（「最初に見た表記」が環境で変わらないように）。
// 戻り値：{ pairs: [{ stem, image, caption }], images: 画像すべて, captions: .txt すべて }
export function pairFiles(files) {
  const byStem = new Map();
  const images = [];
  const captions = [];
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const isImage = IMAGE_RE.test(f.path);
    const isCaption = CAPTION_RE.test(f.path);
    if (!isImage && !isCaption) continue;
    const key = stem(f.path);
    const entry = byStem.get(key) || { stem: key, image: null, caption: null };
    if (isImage) {
      entry.image = f;
      images.push(f);
    } else {
      entry.caption = f;
      captions.push(f);
    }
    byStem.set(key, entry);
  }
  return { pairs: [...byStem.values()], images, captions };
}

// キャプションの文字列（複数）から、タグの出現数を数える。
// 同じタグの表記ゆれ（long_hair と long hair、大文字小文字）は 1 つにまとめ、最初に見た表記で表示する。
// 1 つのキャプションの中で重なったタグは 1 回と数える。
// 戻り値：[{ key, text, count }]（出現数の多い順。同じ数なら最初に出た順）
export function aggregateCaptions(texts) {
  const map = new Map();
  let order = 0;
  for (const text of texts) {
    for (const { key, text: tagText } of splitTags(text)) {
      const entry = map.get(key);
      if (entry) entry.count++;
      else map.set(key, { key, text: tagText, count: 1, order: order++ });
    }
  }
  return [...map.values()]
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .map(({ key, text, count }) => ({ key, text, count }));
}
