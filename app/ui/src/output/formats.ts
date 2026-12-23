// 書き出しの形式。増やすときは register() に足すだけで、画面のメニューにも並ぶ。

import type { LineView, Page } from "../core/store.ts";
import { toCsv } from "../metrics/history.ts";

export interface PageLines { page: Page; lines: LineView[]; /** 出てくる「よく書く語」 */ words: string[] }
export interface Format { id: string; label: string; icon: string; extension: string; /** 何が書き出されるか */ about: string; /** 複数ページのときのファイル名 */ name?: string; build(pages: PageLines[]): string }

const formats: Format[] = [];
export const register = (f: Format): void => { formats.push(f); };
export const allFormats = (): readonly Format[] => formats;

export const pageTitle = (p: Page): string => (p.pageCount > 1 ? `${p.name}（${p.index + 1} ページ）` : p.name);
const SOURCE = { embedded: "PDF 埋め込み", printed: "OCR（活字用）", handwriting: "OCR（手書き用）" };

export function plainText(pages: PageLines[]): string {
  const body = (p: PageLines) => p.lines.map((l) => l.text).join("\r\n");
  if (pages.length === 1) return body(pages[0]!);
  return pages.map((p) => `■ ${pageTitle(p.page)}\r\n${body(p)}`).join("\r\n\r\n");
}

register({ id: "text", label: "テキスト", icon: "file-lines", extension: "txt", about: "文字だけ", build: (p) => "\ufeff" + plainText(p) + "\r\n" });
register({
  id: "csv", label: "CSV", icon: "file-csv", extension: "csv", about: "1 行の文字ごとに 1 行",
  build: (pages) => toCsv([
    ["ファイル", "ページ", "行", "文字", "元の読み取り", "確認", "取り出し方", "信頼度(%)", "左(画素)", "上(画素)", "幅(画素)", "高さ(画素)"],
    ...pages.flatMap(({ page, lines }) => lines.map((l, i) => [
      page.name, page.index + 1, i + 1, l.text, l.line.text, l.confirmed ? "確認ずみ" : l.needsCheck ? "要確認" : "自動",
      SOURCE[l.line.source], Math.round(l.line.confidence * 100),
      ...[l.line.rect.x, l.line.rect.y, l.line.rect.w, l.line.rect.h].map(Math.round),
    ])),
  ]),
});
register({
  id: "list", label: "一覧", icon: "table-list", extension: "csv", about: "写真 1 枚ごとに 1 行の CSV。撮影日時つき", name: "写真一覧",
  build: (pages) => toCsv([
    ["ファイル", "ページ", "撮影日時", "文字", "よく書く語", "行数", "要確認の行数"],
    ...pages.map(({ page, lines, words }) => [
      page.name, page.index + 1, page.takenAt, lines.map((l) => l.text).join(" / "), words.join("、"), lines.length, lines.filter((l) => l.needsCheck).length,
    ]),
  ]),
});
