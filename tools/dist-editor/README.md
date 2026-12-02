# 配布データ加工ツール（dist-editor）

[Smart Tag Button](../../README.md) で読み込める JSON（カテゴリー > グループ > タグ）を、配布用に作るためのツールです。
公開サイトの登録データには触れずに、既存の JSON の切り出し、手での作成、学習データセットや Civitai の説明文の流用ができます。

- 公開サイトの `/editor/`（<https://azrakuc.github.io/smart-tag-button/editor/>）でも、自分の PC のローカルサーバーでも使えます。ソースは `docs/`（アプリ）とは別の `tools/dist-editor/` に置き、公開するときにだけ [tools/build-site.mjs](../build-site.mjs) で組み合わせます。
- 外部とは通信しません（CSP で自分のページ以外への通信を止めています）。開いたファイルと作業の内容は、ブラウザの外に出ません。
- 作業の内容は、このブラウザのサイトデータに保存されます。「サイトデータを消す」と、ツールとアプリ（同じサイト）の両方が消えます。
- アプリの登録データは読み書きしません（[分離のテスト](../../tests/unit/dist-editor-isolation.test.mjs)で確かめています）。
- 使い方は **[MANUAL.md](MANUAL.md)** を見てください。

## 必要なもの

- Node.js（ローカルサーバーを起動するのに使います。追加のパッケージは要りません）
- PC の Chrome か Edge（データセットのフォルダの読み込みに `<input webkitdirectory>` を使います）

## 起動

リポジトリの直下で次を実行します。

```text
npm run editor
```

表示された URL（`http://127.0.0.1:8010/tools/dist-editor/`）をブラウザで開きます。止めるときは Ctrl+C を押します。

- 8010 番を使えないときは、`npm run editor -- 8020` のように番号を指定します。
- サーバーは `127.0.0.1` だけで待ち受けます（ほかの端末からは開けません）。
- ツールはアプリ本体（`docs/js`）のモジュールを読み込むため、リポジトリの直下を配る [tools/serve.mjs](../serve.mjs) を使います。`docs/` で `python -m http.server` を起動しても動きません。

## できること

| 欄 | 内容 |
| --- | --- |
| 素材：JSON | 既存の JSON / YAML / zip を開き、作品名・キャラ名で絞り込んで、選んだものを配布データへ送る |
| 素材：データセット | 画像と同じ名前の `.txt` からタグの出現数を数え、選んだタグで内容を作る。画像をサムネイルにする |
| 素材：Civitai | 保存した説明文（`.md` / `.txt`）や貼り付けた文から、タグ列の候補を取り出す |
| 配布データ | 作成・名前の変更・並べ替え・移動・複製・削除、内容の一括置換、重複タグの確認 |
| 編集 | 選んだカテゴリー・グループ・タグの名前、内容、サムネイル |
| 内容づくり | 文をチップに分け、選んだチップでタグを作る・既存のタグに入れる。画像からプロンプトを読む |
| 書き出し | 1 つの JSON / YAML、またはカテゴリーごと・グループごとの zip。形式は JSON・YAML（簡易形式・詳細形式）から選ぶ。書き出す前にアプリの検証で確認する |

## データの保存

- 作業中の状態は、ブラウザの IndexedDB `smart-tag-button-dist-editor` に自動で保存します。
  アプリ本体の保存場所（`smart-tag-button`）とは別で、ツールからは開きません。
- 保存するもの：配布データ、開いた素材の JSON、Civitai の候補。
- 保存しないもの：データセットのフォルダ（ファイルはブラウザの中に残せないため）、チェックや開閉の状態。
- 保存先はブラウザごと・URL（ポート番号を含む）ごとに分かれます。ポート番号を変えると、別の作業として扱われます。

## 書き出すデータの形式

アプリのエクスポートと同じ形式です。

```json
[
  {
    "id": "uuid",
    "categoryName": "作品名",
    "groups": [
      { "id": "uuid", "name": "キャラ名", "tags": [{ "id": "uuid", "name": "トリガー", "content": "a, b, c", "thumbnail": null }] }
    ],
    "tags": ["（全グループのタグをまとめたもの。元の拡張機能で読むため）"]
  }
]
```

書き出す前に、アプリと同じ検証（`normalizeCategories`）と上限を確かめます。

| 項目 | 上限 |
| --- | --- |
| ファイル | 20MB（zip は展開後の合計も 20MB） |
| zip の中のファイルの数 | 200 |
| 名前（カテゴリー・グループ・タグ） | 100 文字 |
| 内容 | 5,000 文字 |
| サムネイル | 200KB（PNG / JPEG / WebP / GIF の data URL） |

## ファイル構成

```text
tools/
  serve.mjs              ローカル専用の簡易サーバー（npm run editor）
  dist-editor/
    index.html           画面
    editor.css
    README.md            このファイル
    MANUAL.md            使い方
    js/
      main.js            起動。各欄をつなぐ
      workspace.js       作業中の状態と自動保存（IndexedDB）
      model.js           配布データの加工・書き出し・検証（DOM に依存しない）
      dataset.js         データセットの読み込みと出現数（DOM に依存しない）
      civitai.js         説明文からのタグ列の取り出し（DOM に依存しない）
      zipwrite.js        zip の書き出し（DOM に依存しない）
      tree.js            ツリー表示（素材と配布データで共通）
      materials.js       左：素材（JSON・データセット・Civitai）
      output.js          中央：配布データ・一括置換・書き出し
      inspector.js       右上：編集
      chips.js           右下：内容づくり
```

アプリ本体から使っているもの：検証と ID（`storage.js`）、結合と読み込み（`io.js`）、YAML の読み書き（`yaml.js`）、タグの分割（`tags.js`）、zip の読み込み（`zip.js`）、サムネイルの縮小（`image.js`）、画像のプロンプト（`metadata.js`）、画面の小物（`ui.js`）、並べ替え（`vendor/Sortable.min.js`）。
アプリ本体のこれらを変えたときは、ツールのテストも流してください。

## テスト

```text
npm run test:unit    # tests/unit/dist-editor.test.mjs（加工・書き出し・検証・データセット・Civitai・zip）
npm run test:e2e     # tests/e2e/dist-editor.test.mjs（画面の操作。Playwright を使う）
```

初めてのときは `npm install` を実行します。ブラウザがなければ `npx playwright install chromium` も実行します。

## 制限

- 元に戻す（Undo）はありません。削除の前には確認を出します。
- Civitai の情報は、保存した説明文か貼り付けた文から読みます。API からの取得はしません。
- データセットの表示は、タグが 500 行、画像が 200 枚までです（タグは絞り込めば残りも表示されます）。
- 表示は日本語だけです。
