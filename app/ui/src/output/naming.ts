// 読み取った文字から PDF と写真の名前を組み立てる。画面にも保存の方法にも依存しない。

import type { LineView, Page } from "../core/store.ts";
import type { Field } from "./fields.ts";

/** 読み取り以外から決まる部品 */
export const FIRST_LINE = "1行目", ORIGINAL = "元の名前", SERIAL = "連番", TODAY = "今日", TAKEN = "撮影日";
/** 対象にするファイル */
export type Target = "all" | "pdf" | "photo";
export interface Read { lines: LineView[]; fields: Field[] }

/** 保存するファイル 1 つ分 */
export interface NamedFile {
  /** 手で直した名前を覚えておくための印 */
  key: string;
  docId: number;
  /** 1 ページずつに分けるときのページ（0 始まり）。ファイルごとなら null */
  page: number | null;
  pages: Page[];
  original: string;
  /** 拡張子。名前から分からなければ空（保存するときに中身から決まる） */
  ext: string;
  /** 拡張子を除いた名前。決められないときは空 */
  name: string;
  /** 文字が見つからなかった項目 */
  missing: string[];
  /** 名前に、まだ確認していない「要確認」の文字を含む */
  unsure: boolean;
}

/** フォルダー名や、一覧で区別するために足した文字が付いていても、元のファイル名だけにする */
const EXT = /\.(pdf|png|jpe?g|bmp|gif|tiff?|webp)$/i;
const stem = (name: string) => name.split("/").pop()!.replace(EXT, "");

/** Windows のファイル名に使える形にする。長すぎると、深いフォルダーに置けなくなるので切り詰める */
export function safeName(text: string): string {
  const s = text.replace(/[\\/:*?"<>|]/g, "-").replace(/[\s\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]+/g, " ").trim();
  const cut = [...s].slice(0, 100).join("").replace(/^[. ]+|[. ]+$/g, "");
  return /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(cut) ? `_${cut}` : cut;
}

/** 名前の決まりに使える部品 */
export function parts(pages: Page[], ruleNames: string[]): string[] {
  const fields = pages.flatMap((p) => p.regions.flatMap((r) => (r.name ? [r.name] : [])));
  return [...new Set([...fields, ...ruleNames, FIRST_LINE, ...(pages.some((p) => p.takenAt) ? [TAKEN] : []), ORIGINAL, SERIAL, TODAY])];
}
/** 決まりを書いていないとき。項目があれば先頭の項目、なければ 1 行目 */
export const defaultRule = (pages: Page[], ruleNames: string[]): string => `{${parts(pages, ruleNames)[0]}}`;

const two = (n: number) => String(n).padStart(2, "0");

export function planNames(pages: Page[], read: (p: Page) => Read, rule: string, split: boolean, edited: ReadonlyMap<string, string>, now = new Date()): NamedFile[] {
  const docs = new Map<number, Page[]>();
  for (const p of pages) docs.set(p.docId, [...(docs.get(p.docId) ?? []), p]);
  const groups = [...docs.values()].flatMap((list) => (split && list.length > 1 ? list.map((p) => [p]) : [list]));
  const digits = Math.max(2, String(groups.length).length);

  return groups.map((group, i) => {
    const first = group[0]!;
    const page = split && first.pageCount > 1 ? first.index : null;
    const missing: string[] = [];
    let unsure = false;
    const take = (text: string | undefined, part: string, lines: LineView[] = []): string => {
      if (!text) { missing.push(part); return ""; }
      unsure ||= lines.some((l) => l.needsCheck);
      return text;
    };
    const value = (part: string): string => {
      if (part === ORIGINAL) return stem(first.name);
      if (part === SERIAL) return String(i + 1).padStart(digits, "0");
      if (part === TODAY) return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
      if (part === TAKEN) return take(first.takenAt.slice(0, 10).replaceAll("/", ""), part);
      // 複数ページのファイルでは、その文字がある最初のページから採る
      const per = group.map(read);
      const line = per.find((p) => p.lines.length)?.lines[0];
      if (part === FIRST_LINE) return take(line?.text, part, line && [line]);
      const field = per.flatMap((p) => p.fields).find((f) => f.name === part && f.text);
      return take(field?.text, part, field?.lines);
    };
    const made = safeName(rule.replace(/\{([^{}]+)\}/g, (_, part: string) => value(part)));
    const key = `${first.key}/${page ?? "all"}`;
    const hand = edited.get(key);
    // 一部でも欠けた名前は、間違いに気づけるよう自動では使わない
    return { key, docId: first.docId, page, pages: group, original: stem(first.name) + (page === null ? "" : ` ${page + 1} ページ目`), ext: first.isPdf ? "pdf" : (EXT.exec(first.name)?.[1]?.toLowerCase() ?? ""), name: hand ?? (missing.length ? "" : made), missing: hand === undefined ? missing : [], unsure: hand === undefined && unsure };
  });
}

/** 同じ名前が何個あるか。Windows は大文字と小文字を区別しない */
export function duplicates(files: NamedFile[]): Set<string> {
  const count = new Map<string, number>();
  for (const f of files) if (f.name) count.set(f.name.toLowerCase(), (count.get(f.name.toLowerCase()) ?? 0) + 1);
  return new Set([...count].filter(([, n]) => n > 1).map(([n]) => n));
}
