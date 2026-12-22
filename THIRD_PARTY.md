# 使用しているモデルと部品

| 名称 | 用途 | 提供元 | ライセンス |
|---|---|---|---|
| PP-OCRv6（ONNX 版） | 文字の位置検出・活字の認識 | PaddlePaddle / PaddleOCR、ONNX 版の配布は GreatV/oar-ocr | Apache License 2.0 |
| NDLOCR-Lite の文字列認識モデル（PARSeq）と文字表 | 手書きの認識 | 国立国会図書館 | CC BY 4.0 |
| ONNX Runtime | 推論の実行 | Microsoft | MIT |
| DirectML | GPU の利用 | Microsoft | Microsoft のライセンス条項（`runtime/native/LICENSE-DirectML.txt`） |
| PDFium | PDF の読み取り | The PDFium Authors（配布は bblanchon/pdfium-binaries） | `runtime/native/LICENSE-pdfium.txt` |
| Tauri | アプリの外枠 | The Tauri Programme | MIT / Apache License 2.0 |
| Font Awesome Free | アイコン | Fonticons, Inc. | アイコン CC BY 4.0、フォント SIL OFL 1.1、コード MIT |

NDLOCR-Lite について：「NDLOCR-Lite」（国立国会図書館）を利用しています。配布にあたり、文字列認識モデルは計算式の整理（ONNX Runtime による最適化）だけを行い、学習内容は変更していません。別ライセンス（DINOv3）が付くレイアウト認識モデルは使用・同梱していません。

サンプル画像は、手書き風フォント（Yomogi、Zen Kurenaido、Klee One、Hachi Maru Pop。いずれも SIL OFL 1.1）と BIZ UDGothic（SIL OFL 1.1）、合成した背景から作ったもので、実在の書類や人物の筆跡は含みません。
