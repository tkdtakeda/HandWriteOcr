// 設定をまとめて 1 つのファイルにし、ほかの PC に渡す。
// その PC の事情（装置・画面の開き方・残した結果）と、写真の中身は入れない。

import { parseDictionary, type DictionaryData } from "../reading/dictionary.ts";
import { parseRules, type FieldRule } from "../reading/extract.ts";
import { parseTemplates, type Template } from "../templates/templates.ts";
import { DEFAULTS, type Settings } from "./settings.ts";

const SHARED = ["engine", "quality", "embedded", "detectSize", "direction", "regionMode", "whiteTolerance", "noiseLimit", "autoTemplate", "namingRule", "namingSplit"] as const;
const CHOICES: Partial<Record<(typeof SHARED)[number], unknown[]>> = {
  engine: ["compare", "fast", "printed"], quality: ["standard", "high"], embedded: ["auto", "always", "never"],
  direction: ["auto", "horizontal", "vertical"], regionMode: ["all", "white", "manual"],
};
type Shared = Pick<Settings, (typeof SHARED)[number]>;
export interface Bundle { settings: Partial<Shared>; dictionary: DictionaryData; templates: Template[]; fields: FieldRule[] }

export const shared = (s: Settings): Shared => Object.fromEntries(SHARED.map((k) => [k, s[k]])) as unknown as Shared;

/** 直した回数の記録は、その PC で育つものなので渡さない */
export const toJson = (b: Bundle): string => JSON.stringify({ app: "HandWriteOcr", kind: "bundle", version: 1, ...b, dictionary: { ...b.dictionary, confusions: {} } }, null, 1);

export function parseBundle(text: string): Bundle {
  const fail = () => new Error("まとめた設定のファイルではありません");
  let d: Record<string, unknown>;
  try { d = JSON.parse(text) as Record<string, unknown>; } catch { throw fail(); }
  if (d?.["kind"] !== "bundle" || !Array.isArray(d["templates"])) throw fail();
  const given = (d["settings"] ?? {}) as Record<string, unknown>;
  // 知らない項目や、型の違う値は使わない
  const settings = Object.fromEntries(SHARED.filter((k) => typeof given[k] === typeof DEFAULTS[k] && (CHOICES[k]?.includes(given[k]) ?? true)).map((k) => [k, given[k]])) as Partial<Shared>;
  return {
    settings, dictionary: parseDictionary(JSON.stringify(d["dictionary"])), fields: parseRules(d["fields"]),
    templates: d["templates"].length ? parseTemplates(JSON.stringify({ templates: d["templates"] })) : [],
  };
}

/** 受け取った辞書を、今の辞書に足す。同じ読み替えは受け取ったほうを使い、手元で覚えた分は残す */
export function mergeDictionary(now: DictionaryData, added: DictionaryData): DictionaryData {
  const rule = (r: DictionaryData["rules"][number]) => JSON.stringify([r.writer, r.kind, r.from]);
  const word = (w: DictionaryData["words"][number]) => JSON.stringify([w.writer, w.word]);
  const [rules, words] = [new Set(added.rules.map(rule)), new Set(added.words.map(word))];
  return {
    writers: [...new Set([...now.writers, ...added.writers])],
    rules: [...added.rules, ...now.rules.filter((r) => !rules.has(rule(r)))],
    words: [...added.words, ...now.words.filter((w) => !words.has(word(w)))],
    confusions: now.confusions,
  };
}

/** 同じ名前のものは置き換えて足す */
export const mergeNamed = <T extends { name: string }>(now: T[], added: T[]): T[] => {
  const names = new Set(added.map((x) => x.name));
  return [...now.filter((x) => !names.has(x.name)), ...added];
};
