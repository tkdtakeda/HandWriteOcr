// 位置が決まっていない写真から、項目（品番・日付など）の文字を見つける。
// 手がかりは「見出しの右」「見出しの下」「文字の形」の 3 つ。画面にも保存の方法にも依存しない。

import type { LineView, Page } from "../core/store.ts";
import { boxOf, tilt, type Box } from "../table/layout.ts";

export type How = "right" | "below" | "shape";
export interface FieldRule {
  name: string;
  how: How;
  /** 見出しの文字、または形の見本 */
  key: string;
}
export interface Found { text: string; line: LineView; /** ほかにも当てはまった数 */ others: number }

/** 全角・半角と、手書きで区別できない横棒の違いをならす */
const plain = (s: string): string => s.normalize("NFKC").replace(/(?<=[A-Za-z0-9])\s?[‐‑‒–—―−ー]\s?(?=[A-Za-z0-9])/g, "-").trim();
const squeeze = (s: string): string => plain(s).replace(/\s+/g, "");
const quote = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

/** 見本から形を作る。数字は桁数を問わず、英大文字は同じ字数、ほかの文字はそのまま。数字も英大文字もなければ null */
export function shapeOf(example: string): RegExp | null {
  const text = plain(example);
  if (!/[0-9A-Z]/.test(text)) return null;
  const body = (text.match(/[0-9]+|[A-Z]+|\s+|[^0-9A-Z\s]/g) ?? []).map((t) =>
    /[0-9]/.test(t) ? "[0-9]+" : /[A-Z]/.test(t) ? `[A-Z]{${t.length}}` : /\s/.test(t) ? "\\s*" : quote(t)).join("\\s*");
  // 0.35mm の「35mm」や、12022 の「22」のように、続きの途中からは拾わない
  const before = /^[0-9]/.test(text) ? "(?<![A-Za-z0-9]|[0-9][.,])" : "(?<![A-Za-z0-9])";
  const after = /[0-9]$/.test(text) ? "(?![A-Za-z0-9]|[.,][0-9])" : /[A-Za-z]$/.test(text) ? "(?![A-Za-z0-9])" : "";
  return new RegExp(before + body + after);
}

const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.min(a1, b1) - Math.max(a0, b0);

/** 見出しから見て、右（下）にいちばん近い行 */
function beside(boxes: { v: LineView; b: Box }[], head: Box, how: "right" | "below"): LineView | null {
  const h = head.y1 - head.y0;
  const near = boxes.flatMap(({ v, b }) => {
    const inRow = overlap(head.y0, head.y1, b.y0, b.y1) > Math.min(h, b.y1 - b.y0) * 0.5;
    const inCol = overlap(head.x0, head.x1, b.x0, b.x1) > Math.min(head.x1 - head.x0, b.x1 - b.x0) * 0.3;
    const gap = how === "right" ? (inRow && b.cx > head.cx ? b.x0 - head.x1 : NaN) : inCol && b.cy > head.cy ? b.y0 - head.y1 : NaN;
    // 離れすぎた文字は、別の紙のものとみなす
    return gap > -h * 0.5 && gap < h * (how === "right" ? 10 : 4) ? [{ v, gap }] : [];
  });
  return near.sort((a, b) => a.gap - b.gap)[0]?.v ?? null;
}

/** 「品番：A-105」「品番 A-105」のように、見出しと同じ行にある文字 */
function sameLine(text: string, label: string): string | null {
  const letters = [...label].map(quote).join("\\s*");
  const m = new RegExp(`(?:^|[\\s、,/])${letters}(\\s*[:：=]\\s*|\\s+|(?=[0-9A-Z]))(.+)$`).exec(plain(text));
  return m?.[2]?.trim() || null;
}

export function find(rule: FieldRule, page: Pick<Page, "width" | "height">, lines: LineView[]): Found | null {
  let hits: { text: string; line: LineView }[] = [];
  if (rule.how === "shape") {
    const shape = shapeOf(rule.key);
    hits = shape ? lines.flatMap((line) => { const m = shape.exec(plain(line.text)); return m ? [{ text: m[0], line }] : []; }) : [];
  } else {
    const label = squeeze(rule.key);
    if (!label) return null;
    if (rule.how === "right") hits = lines.flatMap((line) => { const text = sameLine(line.text, label); return text ? [{ text, line }] : []; });
    const heads = lines.filter((v) => squeeze(v.text).replace(/[:：]$/, "") === label);
    if (heads.length) {
      const angle = tilt(lines.map((v) => v.line));
      const boxes = lines.map((v) => ({ v, b: boxOf(page, angle, v.line) }));
      for (const head of heads) {
        const line = beside(boxes.filter((x) => x.v !== head), boxes.find((x) => x.v === head)!.b, rule.how);
        if (line) hits.push({ text: plain(line.text), line });
      }
    }
  }
  return hits[0] ? { ...hits[0], others: hits.length - 1 } : null;
}

/** 受け取った中身を確かめる */
export function parseRules(value: unknown): FieldRule[] {
  const ok = Array.isArray(value) && value.every((r) => r && typeof r.name === "string" && r.name && typeof r.key === "string" && r.key && ["right", "below", "shape"].includes(r.how));
  if (!ok) throw new Error("項目の決まりを読み取れません");
  return (value as FieldRule[]).map(({ name, how, key }) => ({ name, how, key }));
}
