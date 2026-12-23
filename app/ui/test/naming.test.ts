import assert from "node:assert/strict";
import test from "node:test";
import { Store, type Page } from "../src/core/store.ts";
import type { PageResult, TextLine } from "../src/core/types.ts";
import { fieldsOf } from "../src/output/fields.ts";
import { defaultRule, duplicates, parts, planNames, safeName } from "../src/output/naming.ts";

type Item = [text: string, y: number, confidence?: number];
const result = (items: Item[]): PageResult => ({ notes: [], metrics: {} as PageResult["metrics"], lines: items.map(([text, y, confidence = 1], id): TextLine => ({ id, text, confidence, source: "handwriting", chars: [...text].map((ch) => ({ ch, conf: confidence })), quad: [], rect: { x: 10, y, w: 100, h: 20 } })) });
const NAMED = [{ x: 0, y: 0, w: 200, h: 50, name: "品番" }, { x: 0, y: 50, w: 200, h: 50, name: "内容" }];
function setup(docs: Partial<Page>[][]) {
  const store = new Store();
  docs.forEach((pages, docId) => store.addPages(pages.map((p, index) => ({ docId, index, name: `月次/scan${docId}.PDF`, pageCount: pages.length, isPdf: true, isSample: false, width: 200, height: 200, status: "done" as const, regions: NAMED, ...p }))));
  const plan = (rule: string, split = false, edited = new Map<string, string>()) => planNames(store.pages, (p) => ({ lines: store.lines(p), fields: fieldsOf(p, store.lines(p), store.fieldRules) }), rule, split, edited, new Date(2025, 0, 5));
  return { store, plan };
}

test("ファイル名に使えない文字・予約された名前・長すぎる名前を直す", () => {
  assert.deepEqual(['12/22 A:B', "a\nb  c", " .x. ", "CON", "com1.txt", "汚れ\u202Efdp", "???"].map(safeName), ["12-22 A-B", "a b c", "x", "_CON", "_com1.txt", "汚れ fdp", "---"]);
  assert.equal([...safeName("あ".repeat(300))].length, 100);
  assert.equal(safeName(" / ".repeat(0)), "");
});

test("項目・元の名前・日付・連番から名前を作る", () => {
  const { store, plan } = setup([[{ result: result([["A-105", 10], ["汚れ", 60]]) }], [{ result: result([["B-201", 10], ["異常なし", 60]]) }]]);
  assert.equal(defaultRule(store.pages, []), "{品番}");
  assert.deepEqual(parts(store.pages, ["担当"]), ["品番", "内容", "担当", "1行目", "元の名前", "連番", "今日"]);
  assert.deepEqual(plan("{品番}_{内容}").map((f) => f.name), ["A-105_汚れ", "B-201_異常なし"]);
  assert.deepEqual(plan("{今日}-{連番}-{元の名前}-{1行目}").map((f) => f.name), ["20250105-01-scan0-A-105", "20250105-02-scan1-B-201"]);
});

test("文字が見つからない項目があれば、欠けた名前を付けずに知らせる", () => {
  const { plan } = setup([[{ result: result([["A-105", 10]]) }]]);
  const [f] = plan("{品番}_{内容}");
  assert.equal(f!.name, "");
  assert.deepEqual(f!.missing, ["内容"]);
  const [hand] = plan("{品番}_{内容}", false, new Map([[f!.key, "手入力"]]));
  assert.equal(hand!.name, "手入力");
  assert.deepEqual(hand!.missing, []);
});

test("ファイルごとは最初に見つかったページから、1 ページずつは各ページから採る", () => {
  const { plan } = setup([[{ result: result([["表紙", 120]]) }, { result: result([["A-105", 10]]) }, { result: result([["a-105", 10]]) }]]);
  assert.deepEqual(plan("{品番}").map((f) => [f.name, f.page]), [["A-105", null]]);
  const split = plan("{品番}", true);
  assert.deepEqual(split.map((f) => [f.name, f.page]), [["", 0], ["A-105", 1], ["a-105", 2]]);
  assert.deepEqual([...duplicates(split)], ["a-105"], "大文字・小文字の違いは同じ名前とみなす");
});

test("確認していない文字を含む名前に印を付ける", () => {
  const { store, plan } = setup([[{ result: result([["A-105", 10, 0.6]]) }], [{ isPdf: false, name: "現場/IMG_1.JPG", takenAt: "2026/12/22 09:40", result: result([["B", 10]]) }]]);
  const files = plan("{品番}");
  assert.equal(store.lines(store.pages[0]!)[0]!.needsCheck, true);
  assert.deepEqual(files.map((f) => [f.name, f.unsure]), [["A-105", true], ["B", false]]);
  assert.deepEqual(files.map((f) => f.ext), ["pdf", "jpg"]);
  assert.deepEqual(plan("{撮影日}_{元の名前}").map((f) => [f.name, f.missing]), [["", ["撮影日"]], ["20261222_IMG_1", []]]);
});
