// 書き出しの形式。増やすときは register() に足すだけで、画面のメニューにも並ぶ。

import type { LineView, Page } from "../core/store.ts";
import { toCsv } from "../metrics/history.ts";
import { asValue, xlsx, type Sheet, type Value } from "./xlsx.ts";

export interface PageLines {
  page: Page;
  lines: LineView[];
  /** 出てくる「よく書く語」 */
  words: string[];
  /** 表として扱うページのマス目 */
  table: { rows: string[][]; header: boolean } | null;
  /** 名前を付けた範囲の中の文字。名前 → 文字 */
  fields: [string, string][];
}
export interface Format {
  id: string;
  label: string;
  icon: string;
  extension: string;
  /** 何が書き出されるか */
  about: string;
  /** 複数ページのときのファイル名 */
  name?: string;
  build(pages: PageLines[]): string | Uint8Array<ArrayBuffer>;
}

const formats: Format[] = [];
export const register = (f: Format): void => { formats.push(f); };
export const allFormats = (): readonly Format[] => formats;

export const pageTitle = (p: Page): string => (p.pageCount > 1 ? `${p.name}（${p.index + 1} ページ）` : p.name);
const SOURCE = { embedded: "PDF 埋め込み", printed: "OCR（活字用）", handwriting: "OCR（手書き用）", typed: "手で入力" };

export function plainText(pages: PageLines[]): string {
  const body = (p: PageLines) => p.lines.map((l) => l.text).join("\r\n");
  if (pages.length === 1) return body(pages[0]!);
  return pages.map((p) => `■ ${pageTitle(p.page)}\r\n${body(p)}`).join("\r\n\r\n");
}

// ── 表の形にそろえた中身。CSV と Excel で共用する ──

export const lineRows = (pages: PageLines[]): Value[][] => [
  ["ファイル", "ページ", "行", "文字", "元の読み取り", "確認", "取り出し方", "信頼度(%)", "左(画素)", "上(画素)", "幅(画素)", "高さ(画素)"],
  ...pages.flatMap(({ page, lines }) => lines.map((l, i) => [
    page.name, page.index + 1, i + 1, l.text, l.line.text, l.confirmed ? "確認ずみ" : l.needsCheck ? "要確認" : "自動",
    SOURCE[l.line.source], Math.round(l.line.confidence * 100),
    ...[l.line.rect.x, l.line.rect.y, l.line.rect.w, l.line.rect.h].map(Math.round),
  ])),
];

export const pageRows = (pages: PageLines[]): Value[][] => [
  ["ファイル", "ページ", "撮影日時", "文字", "よく書く語", "行数", "要確認の行数"],
  ...pages.map(({ page, lines, words }) => [
    page.name, page.index + 1, page.takenAt, lines.map((l) => l.text).join(" / "), words.join("、"), lines.length, lines.filter((l) => l.needsCheck).length,
  ]),
];

/** 名前を付けた範囲を列にして、1 ページを 1 行にする */
export function fieldRows(pages: PageLines[]): Value[][] {
  const names = [...new Set(pages.flatMap((p) => p.fields.map(([n]) => n)))];
  return [["ファイル", "ページ", ...names], ...pages.filter((p) => p.fields.length).map((p) => {
    const values = new Map(p.fields);
    return [p.page.name, p.page.index + 1, ...names.map((n) => asValue(values.get(n) ?? ""))];
  })];
}

/** 見出しが同じ表を、縦につないで 1 つにする */
export function joinedTables(pages: PageLines[]): Value[][] {
  const groups = new Map<string, PageLines[]>();
  for (const p of pages) if (p.table?.header) { const key = JSON.stringify(p.table.rows[0]); groups.set(key, [...(groups.get(key) ?? []), p]); }
  const best = [...groups.values()].sort((a, b) => b.length - a.length)[0];
  if (!best || best.length < 2) return [];
  return [["ファイル", "ページ", ...best[0]!.table!.rows[0]!], ...best.flatMap((p) => p.table!.rows.slice(1).map((r) => [p.page.name, p.page.index + 1, ...r.map(asValue)]))];
}

export function workbook(pages: PageLines[]): Sheet[] {
  const joined = joinedTables(pages);
  return [
    ...(joined.length ? [{ name: "表まとめ", header: true, rows: joined }] : []),
    ...pages.flatMap((p) => (p.table ? [{ name: `表 ${pageTitle(p.page)}`, header: p.table.header, rows: p.table.rows.map((r, i) => (p.table!.header && i === 0 ? r : r.map(asValue))) }] : [])),
    ...(pages.some((p) => p.fields.length) ? [{ name: "項目", header: true, rows: fieldRows(pages) }] : []),
    { name: "一覧", header: true, rows: pageRows(pages) },
    { name: "文字", header: true, rows: lineRows(pages) },
  ];
}

register({ id: "xlsx", label: "Excel", icon: "file-excel", extension: "xlsx", about: "表・項目・一覧・文字をシートに分けた Excel ファイル", build: (p) => xlsx(workbook(p)) });
register({ id: "text", label: "テキスト", icon: "file-lines", extension: "txt", about: "文字だけ", build: (p) => "\ufeff" + plainText(p) + "\r\n" });
register({ id: "csv", label: "CSV", icon: "file-csv", extension: "csv", about: "1 行の文字ごとに 1 行。位置と信頼度つき", build: (p) => toCsv(lineRows(p)) });
register({ id: "list", label: "写真一覧 CSV", icon: "table-list", extension: "csv", about: "写真 1 枚ごとに 1 行。撮影日時つき", name: "写真一覧", build: (p) => toCsv(pageRows(p)) });
