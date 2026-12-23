// 人が確認した行を正解とみなし、読み取りがどれだけ合っていたかを出す。

import type { LineView } from "../core/store.ts";
import type { TextSource } from "../core/types.ts";
import { squash } from "../reading/corrector.ts";
import { align } from "../reading/learner.ts";

export interface Score { lines: number; right: number; chars: number; wrongChars: number }
export interface Accuracy {
  total: Score;
  /** 採用した読み方ごと */
  bySource: Partial<Record<TextSource, Score>>;
  /** 採用しなかったほうの読み方が正しかった行数 */
  otherWasRight: number;
  /** 多い順の読み違い */
  misreads: { from: string; to: string; count: number }[];
}

const empty = (): Score => ({ lines: 0, right: 0, chars: 0, wrongChars: 0 });

/** 読み替えの効果は含めず、エンジンが最初に出した文字だけを採点する（直した行の癖は覚えずみなので、含めると高く出すぎる） */
export function measure(lines: LineView[]): Accuracy {
  const result: Accuracy = { total: empty(), bySource: {}, otherWasRight: 0, misreads: [] };
  const misreads = new Map<string, number>();
  for (const { line, text, confirmed } of lines) {
    const truth = squash(text);
    if (!confirmed || !truth || line.source === "embedded" || line.source === "typed") continue;
    const read = squash(line.text);
    const { pairs, distance } = align([...read], [...truth]);
    for (const s of [result.total, (result.bySource[line.source] ??= empty())]) {
      s.lines++;
      s.right += read === truth ? 1 : 0;
      s.chars += [...truth].length;
      s.wrongChars += distance;
    }
    if (read !== truth && line.other && squash(line.other.text) === truth) result.otherWasRight++;
    for (const [a, b] of pairs) misreads.set(`${a}\n${b}`, (misreads.get(`${a}\n${b}`) ?? 0) + 1);
  }
  result.misreads = [...misreads].map(([k, count]) => { const [from = "", to = ""] = k.split("\n"); return { from, to, count }; }).sort((a, b) => b.count - a.count);
  return result;
}

export const lineRate = (s: Score): number => Math.round((s.right / s.lines) * 100);
/** 余分に読んだ文字が多いと負になるため、0 で止める */
export const charRate = (s: Score): number => Math.max(0, Math.round((1 - s.wrongChars / s.chars) * 100));
