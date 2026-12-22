// 書き手ごとの「癖」の辞書。保存先は差し替えられる（テストではメモリー、本番ではブラウザの保存領域）。

export interface Rule {
  id: string;
  /** 空文字は「共通」 */
  writer: string;
  from: string;
  to: string;
  /** whole: 行全体が一致したとき / part: 行の途中でも */
  kind: "whole" | "part";
}
export interface Word { word: string; writer: string }
export interface DictionaryData {
  writers: string[];
  rules: Rule[];
  words: Word[];
  /** 書き手 → 「誤>正」→ 直した回数 */
  confusions: Record<string, Record<string, number>>;
}

export const INITIAL_WORDS = [
  "汚れ", "キズ", "サビ", "割れ", "ひび割れ", "欠け", "へこみ", "変形", "はがれ", "水漏れ",
  "ゆるみ", "要交換", "要清掃", "要塗装", "異常なし", "良好",
];

export const emptyDictionary = (): DictionaryData => ({
  writers: [],
  rules: [],
  words: INITIAL_WORDS.map((word) => ({ word, writer: "" })),
  confusions: {},
});

export class Dictionary {
  data: DictionaryData;
  private readonly onChange: (d: DictionaryData) => void;

  constructor(data: DictionaryData, onChange: (d: DictionaryData) => void = () => {}) {
    this.data = data;
    this.onChange = onChange;
  }

  private save(): void { this.onChange(this.data); }

  /** 書き手専用のものを先に、共通のものを後に返す */
  rulesFor(writer: string): Rule[] {
    return [...this.data.rules.filter((r) => writer && r.writer === writer), ...this.data.rules.filter((r) => r.writer === "")];
  }
  wordsFor(writer: string): string[] {
    return [...new Set(this.data.words.filter((w) => w.writer === "" || w.writer === writer).map((w) => w.word))];
  }
  /** この書き手で「from は to の書き間違え」と直された回数 */
  confusion(writer: string, from: string, to: string): number {
    const key = `${from}>${to}`;
    return (this.data.confusions[writer]?.[key] ?? 0) + (writer ? this.data.confusions[""]?.[key] ?? 0 : 0);
  }

  addWriter(name: string): void {
    if (name && !this.data.writers.includes(name)) { this.data.writers.push(name); this.save(); }
  }
  /** 同じ「読み取り」の規則は置き換える。変化がなければ null */
  addRule(rule: Omit<Rule, "id">): Rule | null {
    if (!rule.from || rule.from === rule.to) return null;
    const same = this.data.rules.find((r) => r.writer === rule.writer && r.kind === rule.kind && r.from === rule.from);
    if (same?.to === rule.to) return null;
    const added: Rule = { ...rule, id: crypto.randomUUID() };
    this.data.rules = [added, ...this.data.rules.filter((r) => r !== same)];
    this.save();
    return added;
  }
  removeRule(id: string): void {
    this.data.rules = this.data.rules.filter((r) => r.id !== id);
    this.save();
  }
  addWord(word: string, writer: string): boolean {
    const w = word.trim();
    if (w.length < 2 || this.data.words.some((x) => x.word === w && x.writer === writer)) return false;
    this.data.words.unshift({ word: w, writer });
    this.save();
    return true;
  }
  removeWord(word: string, writer: string): void {
    this.data.words = this.data.words.filter((x) => !(x.word === word && x.writer === writer));
    this.save();
  }
  countConfusion(writer: string, from: string, to: string, step = 1): void {
    const table = (this.data.confusions[writer] ??= {});
    const key = `${from}>${to}`;
    const n = (table[key] ?? 0) + step;
    if (n > 0) table[key] = n; else delete table[key];
    this.save();
  }

  /** 取り消しに使う控え */
  snapshot(): string { return JSON.stringify(this.data); }
  restore(snapshot: string): void { this.data = JSON.parse(snapshot) as DictionaryData; this.save(); }
}

/** 読み込んだファイルの中身を確かめ、問題があれば理由を投げる */
export function parseDictionary(json: string): DictionaryData {
  let d: Partial<DictionaryData>;
  try { d = JSON.parse(json) as Partial<DictionaryData>; } catch { throw new Error("読み替え辞書のファイルではありません（JSON として読めません）"); }
  const str = (v: unknown): v is string => typeof v === "string";
  if (!d || !Array.isArray(d.rules) || !Array.isArray(d.words)) throw new Error("読み替え辞書のファイルではありません");
  const confusions: DictionaryData["confusions"] = {};
  for (const [writer, table] of Object.entries(d.confusions ?? {})) {
    confusions[writer] = Object.fromEntries(Object.entries(table ?? {}).filter(([, n]) => typeof n === "number"));
  }
  return {
    writers: (d.writers ?? []).filter(str),
    rules: d.rules
      .filter((r) => r && str(r.from) && r.from !== "" && str(r.to) && str(r.writer))
      .map((r) => ({ id: crypto.randomUUID(), writer: r.writer, from: r.from, to: r.to, kind: r.kind === "part" ? "part" : "whole" })),
    words: d.words.filter((w) => w && str(w.word) && w.word.length >= 2 && str(w.writer)).map((w) => ({ word: w.word, writer: w.writer })),
    confusions,
  };
}
