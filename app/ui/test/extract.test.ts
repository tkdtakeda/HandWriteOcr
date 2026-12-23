import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mergeDictionary, mergeNamed, parseBundle, shared, toJson } from "../src/core/bundle.ts";
import { DEFAULTS } from "../src/core/settings.ts";
import { Store } from "../src/core/store.ts";
import { fieldsOf } from "../src/output/fields.ts";
import { emptyDictionary } from "../src/reading/dictionary.ts";
import { find, shapeOf, type How } from "../src/reading/extract.ts";

/** 本物のエンジンがサンプルを読んだ結果 */
const demo = JSON.parse(readFileSync(new URL("../src/backend/demo-data.json", import.meta.url), "utf8"));
function sample(file: string, index = 0) {
  const { width, height, result } = demo[file][index];
  const store = new Store();
  const page = store.addPages([{ docId: 1, index, name: file, pageCount: 1, isPdf: false, isSample: true, width, height, result, status: "done" }])[0]!;
  return { page, lines: store.lines(page).filter((l) => !l.noise) };
}
const get = (file: string, how: How, key: string, index = 0) => { const s = sample(file, index); return find({ name: "x", how, key }, s.page, s.lines)?.text ?? null; };

test("サンプルの写真と PDF から、項目を拾う", () => {
  assert.equal(get("photo-dirt.jpg", "shape", "B-201"), "A-105");
  assert.equal(get("photo-dirt.jpg", "shape", "1/5"), "12/22");
  assert.equal(get("photo-notes.jpg", "right", "担当"), "田中");
  assert.equal(get("photo-notes.jpg", "shape", "5mm"), "35mm");
  assert.equal(get("photo-list.jpg", "right", "点検"), "12月22日");
  for (const [i, v] of ["A-105", "B-201", "C-330"].entries()) assert.equal(get("form-sheets.pdf", "right", "品番", i), v);
  assert.equal(get("form-embedded.pdf", "right", "点検日"), "2026年12月22日");
  assert.equal(get("form-embedded.pdf", "below", "品名"), "カバー");
  assert.equal(get("photo-table.jpg", "below", "数量"), "12", "傾いた表でも、真下の文字を拾う");
  assert.equal(get("scan-hidden-text.pdf", "right", "件 名"), "配管の点検と清掃");
});

test("見出しの一部や、離れた文字は拾わない", () => {
  assert.equal(get("form-embedded.pdf", "right", "品"), null);
  assert.equal(get("form-sheets.pdf", "right", "点検"), null);
  assert.equal(get("photo-dirt.jpg", "right", "担当"), null);
  assert.equal(get("photo-notes.jpg", "below", "幅0.3mm"), null);
});

test("形の見本：桁数と横棒の違いを許し、途中からは拾わない", () => {
  const hit = (example: string, text: string) => shapeOf(example)!.exec(text)?.[0] ?? null;
  assert.equal(hit("A-105", "1.B-20418"), "B-20418");
  assert.equal(hit("A-105", "AB-105"), null);
  assert.equal(hit("35mm", "0.35mm"), null);
  assert.equal(hit("12/22", "2026/1/5"), "2026/1", "日付は年まで含めた見本にする");
  assert.equal(shapeOf("汚れ"), null);
  assert.equal(hit("(1)", "番号 (25)"), "(25)", "記号はそのままの意味で探す");
});

test("範囲の名前を優先し、空なら決まりで補う。見つからない項目も空で残す", () => {
  const { page, lines } = sample("form-sheets.pdf");
  page.regions = [{ x: 450, y: 550, w: 800, h: 150, name: "品番" }, { x: 0, y: 1100, w: 10, h: 10, name: "担当" }];
  const rules = [{ name: "品番", how: "right" as const, key: "品番" }, { name: "担当", how: "right" as const, key: "担当" }, { name: "型式", how: "right" as const, key: "型式" }];
  assert.deepEqual(fieldsOf(page, lines, rules).map((f) => [f.name, f.text]), [["品番", "汚れあり清掃ずみ"], ["担当", "田中"], ["型式", ""]]);
});

test("まとめた設定：往復でき、装置や回数の記録は渡さず、おかしな値は使わない", () => {
  const dictionary = { ...emptyDictionary(), writers: ["書き手1"], confusions: { "": { "丸>れ": 3 } } };
  const fields = [{ name: "品番", how: "shape" as const, key: "A-105" }];
  const text = toJson({ settings: shared({ ...DEFAULTS, engine: "fast", device: "cpu", namingRule: "{品番}" }), dictionary, templates: [], fields });
  const b = parseBundle(text);
  assert.equal(b.settings.engine, "fast");
  assert.equal(b.settings.namingRule, "{品番}");
  assert.equal("device" in b.settings, false);
  assert.deepEqual(b.dictionary.confusions, {});
  assert.deepEqual(b.fields, fields);
  const odd = JSON.parse(text); odd.settings.engine = "x"; odd.settings.detectSize = "大"; odd.settings.extra = 1;
  assert.deepEqual(Object.keys(parseBundle(JSON.stringify(odd)).settings).filter((k) => ["engine", "detectSize", "extra"].includes(k)), []);
  for (const bad of ["", "{}", "null", '{"kind":"bundle"}', '{"kind":"templates","templates":[]}', JSON.stringify({ ...JSON.parse(text), fields: [{ name: "x" }] })]) assert.throws(() => parseBundle(bad), Error, bad);
});

test("取り込みは足し合わせ、手元で覚えた分を残す", () => {
  const rule = (from: string, to: string) => ({ id: from + to, writer: "", from, to, kind: "part" as const });
  const now = { writers: ["甲"], rules: [rule("丸", "れ"), rule("さ", "は")], words: [{ word: "手元の語", writer: "" }], confusions: { "": { a: 1 } } };
  const merged = mergeDictionary(now, { writers: ["甲", "乙"], rules: [rule("丸", "九")], words: [{ word: "手元の語", writer: "" }, { word: "新しい語", writer: "" }], confusions: {} });
  assert.deepEqual(merged.rules.map((r) => r.from + r.to), ["丸九", "さは"]);
  assert.deepEqual(merged.words.map((w) => w.word), ["手元の語", "新しい語"]);
  assert.deepEqual(merged.writers, ["甲", "乙"]);
  assert.deepEqual(merged.confusions, now.confusions);
  assert.deepEqual(mergeNamed([{ name: "a", n: 1 }, { name: "b", n: 1 }], [{ name: "a", n: 2 }]), [{ name: "b", n: 1 }, { name: "a", n: 2 }]);
});
