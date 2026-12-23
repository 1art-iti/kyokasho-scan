# 教科書スキャン

教科書を撮って、章ごとのPDFにまとめ、自分のGoogle ドライブに保存するアプリです（iPhone / Windows のブラウザーで動きます）。

- 使い方と、はじめての設定：`docs/guide.html`（アプリの「設定」からも開けます）
- 自分のパソコンで試す：このフォルダで `py tools/serve.py` を実行し、<http://localhost:8765/> を開く

## 中身

| 場所 | 役割 |
| --- | --- |
| `docs/` | アプリ本体。GitHub Pages で公開するのはここだけ |
| `docs/js/detect.js` `enhance.js` | ページの検出、傾き・反り・影の補正 |
| `docs/js/pdf.js` `ocr.js` | PDFの作成と読み戻し、文字認識 |
| `docs/js/store.js` `db.js` `pipeline.js` | 端末内の保存と、裏で進む処理 |
| `docs/js/drive.js` `sync.js` | Google ドライブへの接続と保存 |
| `docs/js/screens.js` `camera.js` `editor.js` `reader.js` `aisheet.js` | 画面 |
| `docs/vendor/tesseract/` | 文字認識の公開部品（tesseract.js 7.0.0 / tesseract.js-core 7.0.0：Apache-2.0、日本語データ 1.0.0） |
| `tests/` | 自動テスト（`py tests/serve_test.py` のあと <http://localhost:8766/tests/logic.html>） |
| `tools/` | 確認用サーバー、フォントとアイコンの生成 |

## 直したあとに公開するとき

`docs/sw.js` の `VERSION` を必ず上げてください。上げないと、端末に古い版が残ります。

## 安全のための決まり

- 外部のプログラムや計測の仕組みは読み込まない（`docs/index.html` の Content-Security-Policy で禁止）。
- Google の権限は `drive.file`（このアプリが作ったファイルだけ）から広げない。
- 教科書のPDFや写真を、このフォルダに入れて公開しない（`.gitignore` で除外）。
