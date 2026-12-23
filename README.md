# HandWriteOcr（文字読み取り）

写真・画像・PDF の文字（日本語・英数字、活字・手書き）を読み取り、直して再利用するための Windows 用ツール。Python もインターネット接続も不要で、画像と文字は PC の外に送信しません。

UI の設計ルールは [`基本設計r2.md`](基本設計r2.md) に従います。

## 使う人向け

1. 配布された ZIP を**すべて展開**し、`HandWriteOcr.exe` をダブルクリックします。`runtime` フォルダーは EXE と同じ場所に置いたままにしてください。
2. 写真や PDF を画面に入れます（ドラッグ＆ドロップ・Ctrl+V・ファイル選択）。
3. 右上の青いボタンを順に押します（読み取る → 要確認を直す → コピーする）。

詳しくはアプリ左下の「使い方」をご覧ください。

- 動作環境：Windows 10 / 11（64 ビット）、WebView2（Windows 11 は標準搭載）
- EXE に署名がないため、初回に「Windows によって PC が保護されました」と出ることがあります。「詳細情報」→「実行」で起動できます。

## できること（第 1 段階）

| 機能 | 内容 |
|---|---|
| 読み取り | 活字用（PP-OCRv6）と手書き用（NDLOCR-Lite の PARSeq）で読み比べ、違う行を「要確認」にする |
| PDF | 埋め込み文字を優先。文字化け・スキャナーの隠し文字は OCR で読み直す。画像の部分だけ OCR も可能 |
| 範囲 | 全体 / 白地だけ（自動） / 手で指定。全ページに同じ範囲を使い回せる |
| 癖の読み替え | 直した内容を書き手ごとに学習。「よく書く語」への補正。元の読み取りは常に残る |
| 装置 | GPU（DirectML）/ CPU / 自動（実測して速いほう）。GPU で失敗したら CPU で続行 |
| 時間 | 工程別の時間、速くするヒント、設定ごとの平均、CSV 出力 |
| 正しさ | 確認した行を正解とみなし、行と文字の正解率、多い読み違いを表示 |
| 前回の続き | 同じファイル（中身で判断）を開くと、結果と修正が戻る。残すのは文字だけで、画像は残さない。最大 1,000 ページ。残さない設定も可能 |
| さがす | 全ページから言葉を探す。「よく書く語」が何ページに出てくるかを数える |
| 出力 | コピー、テキスト、CSV（1 行の文字ごと）、一覧（写真 1 枚ごとに 1 行の CSV。撮影日時つき） |

今後：第 2 段階（表の再配置・様式の保存・Excel 出力）、第 3 段階（縦書きの本格対応・一括処理）。

### 分かっている制約

- 手書きは必ず誤りが残ります。NDLOCR-Lite 公式の評価では、手書きの文字誤り率（中央値）は約 13% です。
- HEIC、パスワード付き PDF、複数枚 TIFF の 2 枚目以降は未対応です。
- 縦書きは行ごとに読みますが、右から左への並べ替えはまだ行いません。

## 作る人向け

```
crates/ocr-core/   読み取りの本体（画面に依存しない Rust ライブラリーと ocr-cli）
app/src-tauri/     EXE の外枠と、画面からの呼び出し口
app/ui/            画面（TypeScript / CSS）
  src/core/        状態・操作・通知の土台
  src/backend/     処理本体との接続（配布版用と、ブラウザで開く見本用）
  src/reading/     癖の読み替え、検索
  src/metrics/     時間の記録とヒント、正しさの計算
  src/output/      書き出し形式
  src/ui/          画面の部品
scripts/           モデルの取得・サンプル作成・配布フォルダー作成
```

### ビルド

| バッチ | 内容 |
|---|---|
| `build.bat` | 必要なツールの確認、モデルの取得、ビルド、配布フォルダー `dist\HandWriteOcr` の作成まで行う |
| `build.bat --test` | あわせてテストも行う |
| `build.bat --clean` | 前回の作成物を消してから作り直す（取得ずみのモデルは残す） |
| `start.bat` | 起動する。まだビルドしていなければ先にビルドする |

必要なもの：

- Node.js 20 以降
- Rust 1.92 以降（`x86_64-pc-windows-msvc`）
- Visual Studio Build Tools の「C++ によるデスクトップ開発」
- 初回だけインターネット接続（github.com・raw.githubusercontent.com・api.nuget.org・registry.npmjs.org・crates.io）。社内プロキシがある場合は `HTTPS_PROXY` を設定してください

ほかの人に配るときは、`dist\HandWriteOcr` フォルダーごと ZIP にします。受け取る人にビルド環境は要りません。

GitHub Actions の `windows` は手動実行専用で、同じ `build.bat` を使って確かめます。

画面だけなら `app/ui/dist/index.html` を Edge で直接開けます（見本。サンプルの結果で操作を試せます）。

### 確かめる

```
cargo test -p ocr-core                  # 本体（サンプルを実際のモデルで読む）
cd app/ui && npm test                   # 読み替え・出力・検索・正しさ・前回の続き
cd app/ui && npm run e2e                # ブラウザで通し操作（Playwright が必要）
target/release/ocr-cli --device cpu --repeat 2 画像...   # 精度と時間の比較
```

### 機能を足す場所

| 足したいもの | 場所 |
|---|---|
| 読み取りエンジン | `recognize/` で `LineRecognizer` を実装し、`pipeline.rs` の `Models` に加える |
| 左のパネル | `ui/panels.ts` の `register()` |
| 出力形式 | `output/formats.ts` の `register()` |
| 速くするヒント | `metrics/hints.ts` の `register()` |
| サンプル | `public/samples/` に置き `core/samples.ts` に書き、`node scripts/make-demo.mjs` |

ライセンスは [`THIRD_PARTY.md`](THIRD_PARTY.md) を参照してください。
