# 配布する辞書（dictionaries/）

Smart Tag Button の「インポート」で読み込める辞書（JSON / YAML / zip）の置き場です。公開サイトでは `/dictionaries/` に並びます。

- 辞書は、[配布データ加工ツール](../tools/dist-editor/MANUAL.md)で作ります。YAML の書き方は [samples/](../samples/) の見本を見てください。
- 置いたファイルを、一覧 `index.json` にも書き足します。
- **登録データ（自分のバックアップの JSON など）は置かないでください。** 公開されます。

## index.json の形

```json
{
  "version": 1,
  "dictionaries": [
    {
      "id": "costume-illustrious",
      "title": "衣装タグ辞書（Illustrious 向け）",
      "description": "日常服・制服・職業系の衣装タグ。",
      "file": "costume-illustrious.yaml"
    }
  ]
}
```

| 項目 | 内容 |
| --- | --- |
| `id` | 半角英数字とハイフンの名前（重ならないこと） |
| `title` | 一覧に出す名前 |
| `description` | 短い説明 |
| `file` | この `dictionaries/` からの相対パス（`.json` / `.yaml` / `.yml` / `.zip`） |
