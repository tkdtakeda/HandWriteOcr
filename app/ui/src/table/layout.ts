// 表の区切り線。行と列の境目を持ち、文字の並びから自動で決めるか、利用者が動かして決める。
// 傾いた写真でも線が文字の列に沿うよう、傾きを戻した座標で持つ（幅・高さを 1 とした割合）。

import type { TextLine } from "../core/types.ts";

export interface TableLayout {
  /** 傾き（ラジアン、時計回り） */
  angle: number;
  /** 境目。両端の外枠を含むので、列数 + 1 個ある */
  cols: number[];
  rows: number[];
  /** 行と列を入れ替えて出す */
  transposed: boolean;
  /** 1 行目を見出しとして扱う */
  header: boolean;
  /** 列の線をまたぐ文字を、線の位置で分ける */
  split: boolean;
}
export type Axis = "cols" | "rows";
export interface Size { width: number; height: number }
export interface Detected {
  layout: TableLayout;
  /** 表と言えるだけの並びがある */
  confident: boolean;
}

/** 傾きを戻した位置（画素） */
export function unturn(p: Size, angle: number, x: number, y: number): [number, number] {
  const [cx, cy] = [p.width / 2, p.height / 2], [c, s] = [Math.cos(angle), Math.sin(angle)];
  return [cx + (x - cx) * c + (y - cy) * s, cy - (x - cx) * s + (y - cy) * c];
}

/** 傾きを戻した位置から、画像の上の位置へ */
export const turn = (p: Size, angle: number, x: number, y: number): [number, number] => unturn(p, -angle, x, y);

/** 傾きを戻したときの、1 行の文字の枠 */
export interface Box { x0: number; x1: number; y0: number; y1: number; cx: number; cy: number }
export function boxOf(p: Size, angle: number, line: TextLine): Box {
  const q = line.quad;
  const mean = (i: 0 | 1) => q.reduce((a, v) => a + v[i], 0) / q.length;
  const side = (a: number, b: number) => Math.hypot(q[a]![0] - q[b]![0], q[a]![1] - q[b]![1]);
  const [cx, cy] = unturn(p, angle, mean(0), mean(1));
  const [w, h] = [side(0, 1), side(0, 3)];
  return { cx, cy, x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 };
}

const median = (v: number[]): number => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };
const MAX_ANGLE = Math.PI / 9;

export function tilt(lines: TextLine[]): number {
  const angles = lines.flatMap(({ quad: [a, b, , d] }) => {
    const [w, h] = [Math.hypot(b![0] - a![0], b![1] - a![1]), Math.hypot(d![0] - a![0], d![1] - a![1])];
    return w > h * 1.5 ? [Math.atan2(b![1] - a![1], b![0] - a![0])] : []; // 短い語は傾きが当てにならない
  });
  const m = median(angles);
  return Math.abs(m) < MAX_ANGLE ? m : 0;
}

/** 同じ高さにある枠を 1 段にまとめる。上から順 */
export function bands(boxes: Box[]): Box[][] {
  const rows: { y0: number; y1: number; items: Box[] }[] = [];
  for (const b of [...boxes].sort((a, c) => a.cy - c.cy)) {
    const last = rows.at(-1);
    const overlap = last ? Math.min(last.y1, b.y1) - Math.max(last.y0, b.y0) : 0;
    if (last && overlap > Math.min(last.y1 - last.y0, b.y1 - b.y0) * 0.5) {
      last.items.push(b);
      // 広げ続けると隣の段までつながるので、平均の高さで持つ
      last.y0 = last.items.reduce((s, i) => s + i.y0, 0) / last.items.length;
      last.y1 = last.items.reduce((s, i) => s + i.y1, 0) / last.items.length;
    } else rows.push({ y0: b.y0, y1: b.y1, items: [b] });
  }
  return rows.map((r) => r.items);
}

const top = (r: Box[]) => Math.min(...r.map((b) => b.y0));
const bottom = (r: Box[]) => Math.max(...r.map((b) => b.y1));

/** 2 つ以上の文字が並ぶ段が続いている所を、表の本体とみなす。題名などは入れない */
function body(rows: Box[][]): Box[][] {
  const pitch = median(rows.slice(1).map((r, i) => top(r) - top(rows[i]!)));
  const runs: Box[][][] = [];
  let run: Box[][] = [];
  rows.forEach((r, i) => {
    if (run.length && top(r) - top(rows[i - 1]!) > pitch * 2.5) { runs.push(run); run = []; }
    if (run.length || r.length > 1) run.push(r);
  });
  runs.push(run);
  const best = runs.sort((a, b) => b.flat().length - a.flat().length)[0]!;
  // 末尾の 1 つだけの段は、表の下の注記のことが多い。左右どちらかに収まるなら空欄のある行として残す
  const wide = Math.max(...best.flat().map((b) => b.x1)) - Math.min(...best.flat().map((b) => b.x0));
  while (best.length && best.at(-1)!.length === 1 && best.at(-1)![0]!.x1 - best.at(-1)![0]!.x0 > wide * 0.4) best.pop();
  return best;
}

/** 文字のない縦の帯を探し、列の範囲を返す */
function columns(rows: Box[][], height: number): [number, number][] {
  const all = rows.flat();
  const allowed = Math.floor(rows.length * 0.12); // 長い文字が少しだけまたいでいても、列の境目と認める
  const edges = all.flatMap((b) => [{ x: b.x0, d: 1 }, { x: b.x1, d: -1 }]).sort((a, b) => a.x - b.x || a.d - b.d);
  const found: [number, number][] = [];
  let depth = 0, start = 0;
  for (const e of edges) {
    const before = depth;
    depth += e.d;
    if (before <= allowed && depth > allowed) start = e.x;
    if (before > allowed && depth <= allowed) found.push([start, e.x]);
  }
  const joined: [number, number][] = [];
  const inside = (c: [number, number]) => new Set(rows.flatMap((r, i) => (r.some((b) => b.cx >= c[0] && b.cx <= c[1]) ? [i] : [])));
  for (const c of found) {
    const last = joined.at(-1);
    const [a, b] = last ? [inside(last), inside(c)] : [new Set<number>(), new Set<number>()];
    // 隙間が狭いか、同じ段に一度も並ばない隣どうしは、見出しと値の位置がずれただけの 1 列とみなす
    if (last && (c[0] - last[1] < height * 0.25 || ![...b].some((i) => a.has(i)))) last[1] = c[1];
    else joined.push([...c]);
  }
  return joined;
}

export function detectTable(page: Size, lines: TextLine[]): Detected | null {
  if (!lines.length) return null;
  const angle = tilt(lines);
  const boxes = lines.map((l) => boxOf(page, angle, l));
  const height = median(boxes.map((b) => b.y1 - b.y0));
  const rows = bands(boxes);
  const paired = rows.filter((r) => r.length > 1).length >= 2;
  const used = paired ? body(rows) : rows;
  const cols = columns(used, height);
  // 列の検出で外した長い文字も、外枠には入れる
  cols[0]![0] = Math.min(...used.flat().map((b) => b.x0));
  cols.at(-1)![1] = Math.max(...used.flat().map((b) => b.x1));
  const pad = height * 0.4;
  const middle = (spans: [number, number][], size: number): number[] => [
    Math.max(0, spans[0]![0] - pad), ...spans.slice(1).map((s, i) => (spans[i]![1] + s[0]) / 2), Math.min(size, spans.at(-1)![1] + pad),
  ].map((v) => v / size);
  const layout: TableLayout = {
    angle, transposed: false, header: true, split: false,
    cols: middle(cols, page.width),
    rows: middle(used.map((r) => [top(r), bottom(r)]), page.height),
  };
  const filled = used.reduce((n, r) => n + cols.filter((c) => r.some((b) => b.cx >= c[0] && b.cx <= c[1])).length, 0);
  return { layout, confident: paired && used.length >= 3 && cols.length >= 2 && filled >= used.length * cols.length * 0.6 };
}

// ── 線の編集。元の配置は変えず、新しい配置を返す ──
const MIN_GAP = 0.004;

export function moveLine(t: TableLayout, axis: Axis, i: number, to: number): TableLayout {
  const v = [...t[axis]];
  v[i] = Math.min((v[i + 1] ?? 1 + MIN_GAP) - MIN_GAP, Math.max((v[i - 1] ?? -MIN_GAP) + MIN_GAP, to));
  return { ...t, [axis]: v };
}
/** 外枠は消せない */
export function removeLine(t: TableLayout, axis: Axis, i: number): TableLayout {
  return i <= 0 || i >= t[axis].length - 1 ? t : { ...t, [axis]: t[axis].filter((_, k) => k !== i) };
}
/** いちばん広い所の真ん中に足す。足した線の番号も返す */
export function addLine(t: TableLayout, axis: Axis): { layout: TableLayout; index: number } {
  const v = t[axis];
  let at = 1;
  for (let i = 1; i < v.length; i++) if (v[i]! - v[i - 1]! > v[at]! - v[at - 1]!) at = i;
  return { layout: { ...t, [axis]: v.toSpliced(at, 0, (v[at - 1]! + v[at]!) / 2) }, index: at };
}
