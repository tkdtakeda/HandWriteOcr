import assert from "node:assert/strict";
import test from "node:test";
import type { CharResult, TextLine } from "../src/core/types.ts";
import { correct } from "../src/reading/corrector.ts";
import { Dictionary, emptyDictionary, parseDictionary } from "../src/reading/dictionary.ts";
import { align, frequentConfusions, learn } from "../src/reading/learner.ts";

const line = (chars: CharResult[], extra: Partial<TextLine> = {}): TextLine => ({
  id: 0, text: chars.map((c) => c.ch).join(""), confidence: 0.8, source: "handwriting",
  rect: { x: 0, y: 0, w: 1, h: 1 }, quad: [], chars, ...extra,
});
const c = (ch: string, conf = 0.99, alt: string[] = []): CharResult => ({ ch, conf, alt });
const dict = () => new Dictionary(emptyDictionary());

test("候補に残っている字で『よく書く語』になるなら読み替える", () => {
  const r = correct(line([c("汚"), c("丸", 0.6, ["れ"])]), dict(), "");
  assert.equal(r.text, "汚れ");
  assert.equal(r.changes[0]?.from, "汚丸");
});

test("根拠が弱いときは変えずに候補として見せる", () => {
  const r = correct(line([c("汚"), c("水", 0.6)]), dict(), "");
  assert.equal(r.text, "汚水");
  assert.deepEqual(r.suggestions, ["汚れ"]);
});

test("自信のある文字は勝手に変えない", () => {
  const r = correct(line([c("汚"), c("水", 0.99, ["れ"])]), dict(), "");
  assert.equal(r.text, "汚水");
});

test("一度直すと、次から同じ読み違いを直す", () => {
  const d = dict();
  assert.ok(learn(d, "田中", "汚わ", "汚れ").rule);
  assert.equal(correct(line([c("汚"), c("わ")]), d, "田中").text, "汚れ");
  // 覚えた 1 文字の癖は、ほかの語でも効く
  assert.equal(correct(line([c("割"), c("わ")]), d, "田中").text, "割れ");
  // 別の書き手には影響しない
  assert.equal(correct(line([c("汚"), c("わ")]), d, "鈴木").text, "汚わ");
});

test("日付や数量の訂正は癖として覚えない", () => {
  const d = dict();
  assert.deepEqual(learn(d, "", "12/22", "12/23"), { rule: null, pairs: [] });
  assert.equal(d.data.rules.length, 0);
});

test("数字を含む行は行全体では覚えず、1 文字の癖だけ覚える", () => {
  const d = dict();
  const r = learn(d, "", "幅O.3mm", "幅0.3mm");
  assert.equal(r.rule, null);
  assert.deepEqual(r.pairs, [["O", "0"]]);
});

test("全く別の文への書き換えは覚えない", () => {
  assert.equal(learn(dict(), "", "汚れあり", "本日休業です").rule, null);
});

test("もう一方の読み方に語があれば採用する", () => {
  const r = correct(line([..."塗装さがれ"].map((ch) => c(ch)), { other: { text: "塗装はがれ", confidence: 0.9, source: "printed" } }), dict(), "");
  assert.equal(r.text, "塗装はがれ");
});

test("規則は堂々めぐりしない", () => {
  const d = dict();
  d.addRule({ writer: "", from: "O", to: "0", kind: "part" });
  d.addRule({ writer: "", from: "0", to: "O", kind: "part" });
  assert.equal(correct(line([c("O"), c("0")]), d, "").text, "0O");
});

test("埋め込み文字は変えない", () => {
  const d = dict();
  d.addRule({ writer: "", from: "汚", to: "清", kind: "part" });
  assert.equal(correct(line([c("汚")], { source: "embedded" }), d, "").text, "汚");
});

test("長さの違う直しも突き合わせられる", () => {
  assert.deepEqual(align([..."キズ小さい"], [..."キス小"]), { pairs: [["ズ", "ス"]], distance: 3 });
});

test("何度も直した癖を候補に出し、規則にしたら消える", () => {
  const d = dict();
  learn(d, "", "汚わ", "汚れ"); learn(d, "", "割わ", "割れ");
  assert.deepEqual(frequentConfusions(d, ""), [{ from: "わ", to: "れ", count: 2 }]);
  d.addRule({ writer: "", from: "わ", to: "れ", kind: "part" });
  assert.equal(frequentConfusions(d, "").length, 0);
});

test("壊れた辞書ファイルは理由を付けて断る", () => {
  assert.throws(() => parseDictionary("{"), /JSON/);
  assert.throws(() => parseDictionary("{}"), /辞書のファイルではありません/);
  assert.equal(parseDictionary('{"rules":[{"from":"","to":"x","writer":""}],"words":[]}').rules.length, 0);
});
