// 区切り線と読み取った行から、マス目を組み立てる。

import type { LineView } from "../core/store.ts";
import { bands, boxOf, type Box, type Size, type TableLayout } from "./layout.ts";

export interface Part { view: LineView; text: string }
export interface Cell { parts: Part[]; text: string; /** 入力を足すときの位置（傾きを戻した座標、画素） */ row: number; col: number }
export interface Grid {
  /** 画面と出力に使う向き（入れ替えを反映ずみ） */
  cells: Cell[][];
  /** 表の外にある行 */
  outside: LineView[];
  /** 列の線をまたいでいる行の数 */
  crossing: number;
}

/** 半角は全角の半分の幅として、文字列を割合の位置で分ける。近くに空白があればそこで切る */
export function splitText(text: string, at: number[]): string[] {
  const chars = [...text];
  const width = (c: string) => (/[\u0020-\u007e\uff61-\uff9f]/.test(c) ? 0.5 : 1);
  const total = chars.reduce((s, c) => s + width(c), 0);
  const ends: number[] = [0];
  chars.forEach((c) => ends.push(ends.at(-1)! + width(c)));
  const cuts = at.map((f) => {
    const goal = f * total;
    const near = (list: number[]) => list.reduce((b, i) => (Math.abs(ends[i]! - goal) < Math.abs(ends[b]! - goal) ? i : b), list[0]!);
    const spaces = chars.flatMap((c, i) => (/\s/.test(c) && Math.abs(ends[i]! - goal) <= 1.5 ? [i] : []));
    return spaces.length ? near(spaces) : near(ends.map((_, i) => i));
  });
  return [0, ...cuts].map((from, i) => chars.slice(from, cuts[i] ?? chars.length).join("").trim());
}

const find = (edges: number[], v: number): number => (v < edges[0]! || v > edges.at(-1)! ? -1 : Math.min(edges.length - 2, edges.filter((e) => e <= v).length - 1));

export function buildGrid(page: Size, t: TableLayout, lines: LineView[]): Grid {
  const cols = t.cols.map((v) => v * page.width), rows = t.rows.map((v) => v * page.height);
  const raw = rows.slice(1).map(() => cols.slice(1).map((): (Part & { box: Box })[] => []));
  const outside: LineView[] = [];
  let crossing = 0;
  for (const view of lines) {
    const box = boxOf(page, t.angle, view.line);
    const [r, c] = [find(rows, box.cy), find(cols, box.cx)];
    if (r < 0 || c < 0) { outside.push(view); continue; }
    // 枠の余白が線に少し触れただけのものは、またいでいるとみなさない
    const edge = Math.max((box.y1 - box.y0) * 0.6, (box.x1 - box.x0) * 0.12);
    const cuts = cols.slice(1, -1).filter((x) => x > box.x0 + edge && x < box.x1 - edge);
    if (cuts.length) crossing++;
    if (!cuts.length || !t.split) { raw[r]![c]!.push({ view, text: view.text, box }); continue; }
    const first = find(cols, box.x0 + edge);
    splitText(view.text, cuts.map((x) => (x - box.x0) / (box.x1 - box.x0))).forEach((text, i) => { if (text) raw[r]![first + i]!.push({ view, text, box }); });
  }
  let cells: Cell[][] = raw.map((line, row) => line.map((parts, col) => ({ row, col, parts, text: join(parts) })));
  if (t.transposed) cells = cells[0]!.map((_, i) => cells.map((r) => r[i]!));
  return { cells, outside, crossing };
}

/** 同じ高さなら空白、段が違えば改行でつなぐ */
function join(parts: (Part & { box: Box })[]): string {
  if (parts.length < 2) return parts[0]?.text ?? "";
  // 縦書きの行は、右から順につなぐ
  if (parts.every(({ box: b }) => b.y1 - b.y0 > (b.x1 - b.x0) * 1.5)) return [...parts].sort((a, b) => b.box.cx - a.box.cx).map((p) => p.text).join("\n");
  const text = new Map(parts.map((p) => [p.box, p.text]));
  return bands(parts.map((p) => p.box)).map((band) => band.sort((a, b) => a.x0 - b.x0).map((b) => text.get(b)).join(" ")).join("\n");
}

export const matrix = (g: Grid): string[][] => g.cells.map((r) => r.map((c) => c.text));

/** Excel に貼り付けると、そのままマス目に入る形 */
export const toTsv = (rows: string[][]): string => rows.map((r) => r.map((c) => (/["\t\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join("\t")).join("\r\n");
