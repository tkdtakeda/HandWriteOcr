export interface Sample { file: string; title: string; about: string; group: string; takenAt?: string }

export const SAMPLES: Sample[] = [
  { group: "写真のメモを読む", file: "photo-dirt.jpg", title: "汚れの写真", takenAt: "2026/12/22 09:40", about: "崩した「汚れ」を読み違えます。読み替えの効果を試せます" },
  { group: "写真のメモを読む", file: "photo-notes.jpg", title: "付せん 4 枚の写真", takenAt: "2026/12/22 09:55", about: "傾いた付せんが 4 枚。「白地だけ」で範囲をしぼれます" },
  { group: "写真のメモを読む", file: "photo-list.jpg", title: "点検メモの写真", about: "1 枚の紙に 5 行の手書き" },
  { group: "写真のメモを読む", file: "photo-album.pdf", title: "写真帳の PDF", about: "デジカメの写真 2 枚を A4 に貼った PDF。写真の細かさのまま読みます" },
  { group: "表・様式を使う", file: "photo-table.jpg", title: "棚おろしメモの写真", about: "傾いた手書きの表。空いた欄が 1 つあります" },
  { group: "表・様式を使う", file: "form-sheets.pdf", title: "点検票 3 枚の PDF", about: "同じ様式の 3 枚。範囲に名前を付け、1 枚を 1 行の表にできます" },
  { group: "縦書きを読む", file: "photo-vertical.jpg", title: "縦書きメモの写真", about: "手書きの縦書き 4 行。右の行から順に並びます" },
  { group: "縦書きを読む", file: "vertical.pdf", title: "縦書きの案内 PDF", about: "文字が埋め込まれた縦書き。OCR なしで取り出します" },
  { group: "PDF を読む", file: "form-embedded.pdf", title: "点検記録表の PDF", about: "1 ページ目は OCR なし、2 ページ目は手書きの欄だけ OCR" },
  { group: "PDF を読む", file: "scan-hidden-text.pdf", title: "スキャンした PDF", about: "スキャナーが付けた誤りの多い隠し文字を見分けます" },
];
