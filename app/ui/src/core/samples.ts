export interface Sample { file: string; title: string; about: string; group: string; takenAt?: string }

export const SAMPLES: Sample[] = [
  { group: "写真のメモを読む", file: "photo-dirt.jpg", title: "汚れの写真", takenAt: "2026/12/22 09:40", about: "崩した「汚れ」を読み違えます。読み替えの効果を試せます" },
  { group: "写真のメモを読む", file: "photo-notes.jpg", title: "付せん 4 枚の写真", takenAt: "2026/12/22 09:55", about: "傾いた付せんが 4 枚。「白地だけ」で範囲をしぼれます" },
  { group: "写真のメモを読む", file: "photo-list.jpg", title: "点検メモの写真", about: "1 枚の紙に 5 行の手書き" },
  { group: "PDF を読む", file: "form-embedded.pdf", title: "点検記録表の PDF", about: "1 ページ目は OCR なし、2 ページ目は手書きの欄だけ OCR" },
  { group: "PDF を読む", file: "scan-hidden-text.pdf", title: "スキャンした PDF", about: "スキャナーが付けた誤りの多い隠し文字を見分けます" },
];
