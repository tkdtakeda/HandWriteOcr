// 利用者が直した内容から、書き手の癖を覚える。

import { squash } from "./corrector.ts";
import type { Dictionary, Rule } from "./dictionary.ts";

export interface Learned { rule: Rule | null; pairs: [string, string][] }

/** 数字だけの違いは癖ではなく値の違いのことが多い（12/22 → 12/23 を覚えると、次に正しい日付を壊す） */
const isValueChange = (pairs: [string, string][]): boolean =>
  pairs.length > 0 && pairs.every(([a, b]) => /^[0-9０-９]$/.test(a) && /^[0-9０-９]$/.test(b));

export function learn(dict: Dictionary, writer: string, read: string, fixed: string): Learned {
  const from = squash(read), to = squash(fixed);
  if (!from || !to || from === to) return { rule: null, pairs: [] };
  const { pairs, distance } = align([...from], [...to]);
  // 全く別の文に書き換えたときや、数値の訂正は覚えない
  if (distance > Math.max(1, Math.ceil(Math.max(from.length, to.length) * 0.5)) || isValueChange(pairs)) {
    return { rule: null, pairs: [] };
  }
  for (const [a, b] of pairs) dict.countConfusion(writer, a, b);
  // 数字を含む行は毎回値が変わるので、行まるごとの規則にはしない（1 文字ごとの癖だけ覚える）
  const rule = /[0-9]/.test(from) || [...from].length < 2 ? null : dict.addRule({ writer, from: read.trim(), to: fixed.trim(), kind: "whole" });
  return { rule, pairs };
}

/** 2 つの文字列を突き合わせ、置き換わった文字の組と、違いの数を返す */
export function align(a: string[], b: string[]): { pairs: [string, string][]; distance: number } {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  const pairs: [string, string][] = [];
  let i = a.length, j = b.length;
  while (i > 0 && j > 0) {
    const same = a[i - 1] === b[j - 1];
    if (d[i]![j] === d[i - 1]![j - 1]! + (same ? 0 : 1)) {
      if (!same) pairs.unshift([a[i - 1]!, b[j - 1]!]);
      i--; j--;
    } else if (d[i]![j] === d[i - 1]![j]! + 1) i--;
    else j--;
  }
  return { pairs, distance: d[a.length]![b.length]! };
}

/** 何度も直している 1 文字の癖。「常に読み替える」候補として見せる */
export function frequentConfusions(dict: Dictionary, writer: string, min = 2): { from: string; to: string; count: number }[] {
  return Object.entries(dict.data.confusions[writer] ?? {})
    .map(([key, count]) => { const [from = "", to = ""] = key.split(">"); return { from, to, count }; })
    .filter((c) => c.count >= min && !dict.rulesFor(writer).some((r) => r.kind === "part" && r.from === c.from))
    .sort((a, b) => b.count - a.count);
}
