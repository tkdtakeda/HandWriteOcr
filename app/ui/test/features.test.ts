import assert from "node:assert/strict";
import test from "node:test";
import { takenAt } from "../src/core/exif.ts";
import { Keeper, KEEP_LIMIT, type RecordStore, type SavedRecord } from "../src/core/keeper.ts";
import { Store, type Page } from "../src/core/store.ts";
import type { PageResult, TextLine } from "../src/core/types.ts";
import { charRate, lineRate, measure } from "../src/metrics/accuracy.ts";
import { allFormats } from "../src/output/formats.ts";
import { countWords, searchLines, wordsIn } from "../src/reading/search.ts";

const line = (id: number, text: string, extra: Partial<TextLine> = {}): TextLine =>
  ({ id, text, confidence: 0.99, source: "handwriting", rect: { x: 0, y: 0, w: 10, h: 10 }, quad: [], ...extra });
const result = (...lines: TextLine[]): PageResult => ({ lines, metrics: {} as PageResult["metrics"], notes: [] });
const add = (store: Store, name: string, r: PageResult | null, extra: Partial<Page> = {}): Page =>
  store.addPages([{ docId: 1, index: 0, name, pageCount: 1, isPdf: false, isSample: false, width: 100, height: 100, result: r, status: r ? "done" : "new", ...extra }])[0]!;

/** 撮影日時だけを持つ最小の JPEG */
function jpeg(little: boolean, date: string): Uint8Array {
  const v = new DataView(new ArrayBuffer(100));
  const u16 = (p: number, n: number) => v.setUint16(p, n, little), u32 = (p: number, n: number) => v.setUint32(p, n, little);
  v.setUint16(0, 0xffd8); v.setUint16(2, 0xffe1); v.setUint16(4, 94); v.setUint32(6, 0x45786966);
  const t = 12;
  v.setUint16(t, little ? 0x4949 : 0x4d4d); u16(t + 2, 42); u32(t + 4, 8);
  u16(t + 8, 1); u16(t + 10, 0x8769); u16(t + 12, 4); u32(t + 14, 1); u32(t + 18, 26);
  u16(t + 26, 1); u16(t + 28, 0x9003); u16(t + 30, 2); u32(t + 32, 20); u32(t + 36, 44);
  [...`${date}\0`].forEach((c, i) => v.setUint8(t + 44 + i, c.charCodeAt(0)));
  return new Uint8Array(v.buffer);
}

test("撮影日時：両方の並び順を読み、壊れていても止まらない", () => {
  for (const little of [true, false]) assert.equal(takenAt(jpeg(little, "2026:12:22 10:05:33")), "2026/12/22 10:05");
  assert.equal(takenAt(jpeg(true, "0000:00:00 00:00:00")), "");
  assert.equal(takenAt(jpeg(true, "2026:12:22 10:05:33").slice(0, 40)), "");
  assert.equal(takenAt(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), "");
  assert.equal(takenAt(new Uint8Array()), "");
});

test("検索は全角・半角と大文字・小文字を区別しない", () => {
  const store = new Store();
  const lines = store.lines(add(store, "a", result(line(0, "Ａ-105 汚 れ"), line(1, "良好"))));
  assert.equal(searchLines(lines, "a-105汚れ").length, 1);
  assert.equal(searchLines(lines, " ").length, 0);
  assert.deepEqual(wordsIn(lines, ["汚れ", "良好", "サビ"]), ["汚れ", "良好"]);
});

test("語の数は行数ではなくページ数で数える", () => {
  const store = new Store();
  const pages = [result(line(0, "汚れ"), line(1, "汚れ大")), result(line(0, "汚れ"), line(1, "サビ"))]
    .map((r, i) => { const page = add(store, String(i), r); return { page, lines: store.lines(page) }; });
  assert.deepEqual(countWords(pages, ["サビ", "汚れ", "欠け"]), [{ word: "汚れ", pages: 2 }, { word: "サビ", pages: 1 }]);
});

test("正しさ：確認した行だけを、読み替える前の文字で採点する", () => {
  const store = new Store();
  const page = add(store, "a", result(
    line(0, "汚丸", { other: { text: "汚れ", confidence: 0.8, source: "printed" } }), line(1, "良好"), line(2, "未確認"), line(3, "PDF", { source: "embedded" }),
  ), { confirmed: { 0: "汚れ", 1: "良好", 3: "PDF2" } });
  const a = measure(store.lines(page));
  assert.equal(a.total.lines, 2);
  assert.equal(lineRate(a.total), 50);
  assert.equal(charRate(a.total), 75);
  assert.equal(a.otherWasRight, 1);
  assert.deepEqual(a.misreads, [{ from: "丸", to: "れ", count: 1 }]);
  assert.equal(a.bySource.printed, undefined);
});

test("一覧は 1 ページを 1 行にまとめる", () => {
  const store = new Store();
  const page = add(store, "a.jpg", result(line(0, "汚れ"), line(1, "3箇所")), { takenAt: "2026/12/22 10:05" });
  const csv = allFormats().find((f) => f.id === "list")!.build([{ page, lines: store.lines(page), words: ["汚れ"] }]);
  assert.equal(csv.split("\r\n")[1], "a.jpg,1,2026/12/22 10:05,汚れ / 3箇所,汚れ,2,0");
});

class Memory implements RecordStore {
  map = new Map<string, SavedRecord>();
  puts = 0;
  get = async (k: string) => this.map.get(k) ?? null;
  put = async (r: SavedRecord) => { this.puts++; this.map.set(r.key, structuredClone(r)); };
  remove = async (keys: string[]) => { for (const k of keys) this.map.delete(k); };
  all = async () => [...this.map.values()].sort((a, b) => a.at - b.at);
  keys = async () => (await this.all()).map((r) => r.key);
}

test("前回の続き：変わったページだけを残し、中身が同じファイルに戻す", async () => {
  const store = new Store(), records = new Memory(), keeper = new Keeper(store, records);
  const page = add(store, "a", result(line(0, "汚丸")), { fileHash: "h", turns: 1 });
  add(store, "サンプル", result(line(0, "x")), { isSample: true, fileHash: "s" });
  add(store, "未読", null, { fileHash: "n" });
  await keeper.flush(); await keeper.flush();
  assert.equal(records.puts, 1);
  store.confirm(page, 0, "汚れ");
  await keeper.flush();
  const [saved, missing] = await keeper.find("h", 2);
  assert.equal(saved!.confirmed[0], "汚れ");
  assert.equal(saved!.turns, 1);
  assert.equal(missing, null);

  const undo = await keeper.clear();
  await keeper.flush();
  assert.equal(keeper.count, 0, "開いているページが勝手に書き戻されない");
  await undo();
  assert.equal(keeper.count, 1);
});

test("前回の続き：残さない設定・上限・保存できない環境", async () => {
  const store = new Store(), records = new Memory(), keeper = new Keeper(store, records);
  store.settings.keepResults = false;
  const page = add(store, "a", result(line(0, "あ")), { fileHash: "new" });
  await keeper.flush();
  assert.equal(records.puts, 0);
  store.settings.keepResults = true;
  for (let i = 0; i < KEEP_LIMIT; i++) records.map.set(`old${i}`, { key: `old${i}`, at: i, data: {} as SavedRecord["data"] });
  await keeper.flush();
  assert.equal(keeper.count, KEEP_LIMIT);
  assert.ok(!records.map.has("old0") && records.map.has("new:0"));

  records.put = async () => { throw new Error("容量不足"); };
  store.confirm(page, 0, "い");
  await keeper.flush();
  assert.equal(keeper.problem, "容量不足");
});
