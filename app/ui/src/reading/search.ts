// 読み取った文字の中から言葉を探す。

import type { LineView, Page } from "../core/store.ts";
import { squash } from "./corrector.ts";

/** 全角・半角、大文字・小文字、空白の違いを無視して比べる */
const plain = (s: string): string => squash(s).toLowerCase();

export const searchLines = (lines: LineView[], query: string): LineView[] => {
  const q = plain(query);
  return q ? lines.filter((l) => plain(l.text).includes(q)) : [];
};

/** この中に出てくる語。「汚れ清掃」があれば「汚れ」も含む */
export function wordsIn(lines: LineView[], words: string[]): string[] {
  const texts = lines.map((l) => plain(l.text));
  return words.filter((w) => texts.some((t) => t.includes(plain(w))));
}

export interface WordCount { word: string; pages: number }
/** 語ごとに、何ページに出てくるか。多い順 */
export function countWords(pages: { page: Page; lines: LineView[] }[], words: string[]): WordCount[] {
  const counts = new Map<string, number>();
  for (const p of pages) for (const w of wordsIn(p.lines, words)) counts.set(w, (counts.get(w) ?? 0) + 1);
  return [...counts].map(([word, n]) => ({ word, pages: n })).sort((a, b) => b.pages - a.pages);
}
