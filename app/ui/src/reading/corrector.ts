// 読み取った文字を、書き手の癖に合わせて読み替える。
// 元の読み取り結果は変えず、「何を・なぜ変えたか」を必ず一緒に返す。

import type { CharResult, TextLine } from "../core/types.ts";
import type { Dictionary } from "./dictionary.ts";

export interface Change { from: string; to: string; reason: string }
export interface Correction {
  text: string;
  changes: Change[];
  /** 自動では変えないが、可能性のある読み方 */
  suggestions: string[];
}

/** 1 文字の置き換えにかかる「無理のなさ」。小さいほど、ありそうな読み違い */
const COST = { learned: 0.15, candidate: 0.25, unknown: 1 };
/** これ以下なら自動で読み替える */
const AUTO_LIMIT = 0.3;
/** 読み取りに自信がある文字は、語と違っていても自動では変えない */
const CONFIDENT = 0.97;

export const squash = (s: string): string => s.normalize("NFKC").replace(/\s+/g, "");

export function correct(line: TextLine, dict: Dictionary, writer: string): Correction {
  // PDF に埋め込まれた文字は正確なので触らない
  if (line.source === "embedded" || line.source === "typed") return { text: line.text, changes: [], suggestions: [] };

  const rules = dict.rulesFor(writer);
  const raw = squash(line.text);
  const whole = rules.find((r) => r.kind === "whole" && squash(r.from) === raw);
  if (whole) {
    return { text: whole.to, changes: [{ from: line.text, to: whole.to, reason: "以前の修正" }], suggestions: [] };
  }

  const changes: Change[] = [];
  let chars: CharResult[] = line.chars?.length ? line.chars : [...line.text].map((ch) => ({ ch, conf: line.confidence }));
  chars = applyPartRules(chars, rules.filter((r) => r.kind === "part"), changes);

  const words = dict.wordsFor(writer).sort((a, b) => b.length - a.length);
  const suggestions: string[] = [];
  const text = (c: CharResult[]) => c.map((x) => x.ch).join("");

  // もう一方の読み方だけに「よく書く語」が入っていれば、そちらを採る
  if (line.other && !changes.length) {
    const current = squash(text(chars));
    const other = squash(line.other.text);
    const word = words.find((w) => other.includes(squash(w)) && !current.includes(squash(w)));
    const lost = words.some((w) => current.includes(squash(w)) && !other.includes(squash(w)));
    if (word && !lost) {
      return {
        text: line.other.text,
        changes: [{ from: line.text, to: line.other.text, reason: `よく書く語「${word}」` }],
        suggestions: [],
      };
    }
  }

  const fixed = new Set<number>();
  for (const word of words) {
    const target = [...word];
    for (let start = 0; start + target.length <= chars.length; start++) {
      const span = target.map((_, i) => start + i);
      if (span.some((i) => fixed.has(i))) continue;
      const m = compare(chars, start, target, dict, writer);
      if (m.different === 0) { span.forEach((i) => fixed.add(i)); continue; }
      // 半分以上が一致していないものは別の語とみなす
      if (m.different * 2 > target.length) continue;
      const before = text(chars.slice(start, start + target.length));
      if (m.cost <= AUTO_LIMIT && !m.confident) {
        changes.push({ from: before, to: word, reason: `よく書く語「${word}」` });
        chars = [...chars.slice(0, start), ...target.map((ch, i) => ({ ...chars[start + i]!, ch })), ...chars.slice(start + target.length)];
        span.forEach((i) => fixed.add(i));
      } else if (m.cost < COST.unknown || !m.confident) {
        suggestions.push(text(chars.slice(0, start)) + word + text(chars.slice(start + target.length)));
      }
    }
  }
  const result = text(chars);
  return { text: result, changes, suggestions: [...new Set(suggestions)].filter((s) => s !== result).slice(0, 3) };
}

function compare(chars: CharResult[], start: number, target: string[], dict: Dictionary, writer: string) {
  let cost = 0, different = 0, confident = false;
  target.forEach((want, i) => {
    const c = chars[start + i]!;
    if (c.ch === want) return;
    different++;
    const learned = dict.confusion(writer, c.ch, want) > 0;
    cost += learned ? COST.learned : c.alt?.includes(want) ? COST.candidate : COST.unknown;
    if (!learned && c.conf >= CONFIDENT) confident = true;
  });
  return { cost, different, confident };
}

/** 左から 1 回だけ置き換える。置き換えた結果をさらに置き換えない（堂々めぐりを防ぐ） */
function applyPartRules(chars: CharResult[], rules: { from: string; to: string }[], changes: Change[]): CharResult[] {
  const sorted = [...rules].sort((a, b) => b.from.length - a.from.length);
  const out: CharResult[] = [];
  for (let i = 0; i < chars.length;) {
    const hit = sorted.find((r) => [...r.from].every((ch, k) => chars[i + k]?.ch === ch));
    if (!hit) { out.push(chars[i]!); i++; continue; }
    const n = [...hit.from].length;
    const conf = Math.min(...chars.slice(i, i + n).map((c) => c.conf));
    out.push(...[...hit.to].map((ch) => ({ ch, conf })));
    changes.push({ from: hit.from, to: hit.to, reason: "読み替えの規則" });
    i += n;
  }
  return out;
}
