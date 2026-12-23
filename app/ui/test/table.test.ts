import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DEFAULTS } from "../src/core/settings.ts";
import { Store, type Page } from "../src/core/store.ts";
import type { PageResult, TextLine } from "../src/core/types.ts";
import { workbook, type PageLines } from "../src/output/formats.ts";
import { asValue, columnName, sheetNames, xlsx } from "../src/output/xlsx.ts";
import { crc32 } from "../src/output/zip.ts";
import { matrix, splitText, toTsv } from "../src/table/grid.ts";
import { addLine, detectTable, moveLine, removeLine, turn, unturn } from "../src/table/layout.ts";
import { capture, fit, parseTemplates, Templates } from "../src/templates/templates.ts";

const SIZE = { width: 1000, height: 800 };
type Item = [text: string, x: number, y: number, w?: number];
/** 指定した傾きで置いた文字 */
function lines(items: Item[], angle = 0): TextLine[] {
  return items.map(([text, x, y, w = [...text].length * 20], id) => {
    const quad = [[x, y], [x + w, y], [x + w, y + 24], [x, y + 24]].map(([a, b]) => turn(SIZE, angle, a!, b!));
    const [xs, ys] = [quad.map((p) => p[0]), quad.map((p) => p[1])];
    const [rx, ry] = [Math.min(...xs), Math.min(...ys)];
    return { id, text, confidence: 0.99, source: "handwriting", quad, rect: { x: rx, y: ry, w: Math.max(...xs) - rx, h: Math.max(...ys) - ry } };
  });
}
const TABLE: Item[] = [
  ["棚おろしの記録メモ（倉庫）", 100, 100],
  ["品名", 100, 200], ["数量", 400, 200], ["状態", 600, 200],
  ["軸受", 100, 260], ["12", 460, 262], ["良好", 600, 258],
  ["パッキン大", 100, 320], ["1,500", 440, 320],
  ["ボルト", 100, 380], ["007", 450, 380], ["サビ", 600, 380],
  ["以上のとおり確認しましたので報告します。", 100, 470],
];
function page(items: Item[], extra: Partial<Page> = {}, angle = 0): { store: Store; page: Page } {
  const store = new Store();
  const result: PageResult = { lines: lines(items, angle), metrics: {} as PageResult["metrics"], notes: [] };
  return { store, page: store.addPages([{ docId: 1, index: 0, name: "a.jpg", pageCount: 1, isPdf: false, isSample: false, ...SIZE, result, status: "done", ...extra }])[0]! };
}
const EXPECTED = [["品名", "数量", "状態"], ["軸受", "12", "良好"], ["パッキン大", "1,500", ""], ["ボルト", "007", "サビ"]];

test("傾きを戻して、元に戻せる", () => {
  const [x, y] = turn(SIZE, 0.1, ...unturn(SIZE, 0.1, 123, 456));
  assert.ok(Math.abs(x - 123) < 1e-6 && Math.abs(y - 456) < 1e-6);
});

for (const angle of [0, 0.05, -0.08]) test(`表を見つけ、題名と注記は外す（傾き ${angle}）`, () => {
  const { store, page: p } = page(TABLE, {}, angle);
  assert.equal(store.showsTable(p), true);
  const grid = store.grid(p)!;
  assert.deepEqual(matrix(grid), EXPECTED);
  assert.equal(grid.outside.length, 2);
});

test("ふつうの文章や、離れた付せんを表にしない", () => {
  assert.equal(page([["汚れ", 100, 100]]).store.pages.map((p) => detectTable(p, p.result!.lines)!.confident)[0], false);
  const notes: Item[] = [["キズあり", 100, 100], ["長さ 35mm", 100, 140], ["塗装はがれ", 600, 190], ["3箇所", 600, 230], ["要交換", 150, 500], ["担当 田中", 150, 540], ["ひび割れ", 620, 580], ["幅0.3mm", 620, 620]];
  assert.equal(detectTable(SIZE, lines(notes))!.confident, false);
  assert.equal(detectTable(SIZE, []), null);
});

test("線を足す・動かす・消す。隣の線は越えない", () => {
  const { layout } = detectTable(SIZE, lines(TABLE))!;
  const { layout: more, index } = addLine(layout, "cols");
  assert.equal(more.cols.length, layout.cols.length + 1);
  const moved = moveLine(more, "cols", index, 9);
  assert.ok(moved.cols[index]! < moved.cols[index + 1]!);
  assert.deepEqual(removeLine(more, "cols", index).cols, layout.cols);
  assert.equal(removeLine(layout, "rows", 0), layout, "外枠は消せない");
});

test("行と列の入れ替え、またぐ文字の分割", () => {
  const { store, page: p } = page(TABLE);
  const { layout } = store.tableOf(p)!;
  store.setTable(p, { ...layout, transposed: true });
  assert.deepEqual(matrix(store.grid(p)!)[1], ["数量", "12", "1,500", "007"]);

  const wide = page([["A-105 カバー", 100, 100, 300], ["B-201 ボルト", 100, 160, 300]]);
  const base = { ...wide.store.tableOf(wide.page)!.layout, cols: [0.08, 0.22, 0.45] };
  wide.store.setTable(wide.page, base);
  assert.equal(wide.store.grid(wide.page)!.crossing, 2);
  wide.store.setTable(wide.page, { ...base, split: true });
  assert.deepEqual(matrix(wide.store.grid(wide.page)!), [["A-105", "カバー"], ["B-201", "ボルト"]]);
  assert.deepEqual(splitText("あいう", [1 / 3, 2 / 3]), ["あ", "い", "う"]);
});

test("Excel に貼り付ける形：改行と引用符を囲む", () => {
  assert.equal(toTsv([["a", 'b"c'], ["d\ne", ""]]), 'a\t"b""c"\r\n"d\ne"\t');
});

test("数だけを数値にし、番号は文字のまま残す", () => {
  assert.deepEqual(["12", "１２", "1,500", "-0.5", "007", "12/22", "A-1", "", "1,50", "1234567890123456"].map(asValue), [12, 12, 1500, -0.5, "007", "12/22", "A-1", "", "1,50", "1234567890123456"]);
});

test("シート名は Excel の決まりに合わせる", () => {
  const names = sheetNames(["a/b", "a:b", "", "あ".repeat(40), "あ".repeat(40)]);
  assert.deepEqual(names.slice(0, 3), ["a_b", "a_b_2", "シート"]);
  assert.ok(names.every((n) => n.length <= 31) && new Set(names).size === 5);
  assert.deepEqual([0, 25, 26, 701, 702].map(columnName), ["A", "Z", "AA", "ZZ", "AAA"]);
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

const pageLines = (store: Store, p: Page, fields: [string, string][] = []): PageLines =>
  ({ page: p, lines: store.lines(p), words: [], table: { rows: matrix(store.grid(p)!), header: true }, fields });

test("同じ見出しの表はまとめ、Excel として開ける", (t) => {
  const { store, page: p } = page(TABLE);
  const data = [pageLines(store, p, [["品番", "105"], ["内容", "<汚れ> & \u0001キズ"]]), pageLines(store, { ...p, name: "b.jpg" }, [["品番", "B-1"]])];
  const sheets = workbook(data);
  assert.deepEqual(sheets.map((s) => s.name), ["表まとめ", "表 a.jpg", "表 b.jpg", "項目", "一覧", "文字"]);
  assert.equal(sheets[0]!.rows.length, 7);
  assert.deepEqual(sheets[0]!.rows[2], ["a.jpg", 1, "パッキン大", 1500, ""]);

  // 別の実装（openpyxl）で開いて確かめる。ない環境では飛ばす
  try { execFileSync("python3", ["-c", "import openpyxl"], { stdio: "ignore" }); } catch { t.diagnostic("openpyxl がないため、別の実装での確認を飛ばしました"); return; }
  const file = join(mkdtempSync(join(tmpdir(), "hwocr-")), "t.xlsx");
  writeFileSync(file, xlsx(sheets));
  const out = execFileSync("python3", ["-c", "import openpyxl,json,sys\nw=openpyxl.load_workbook(sys.argv[1])\nprint(json.dumps([[s.title,s.freeze_panes,[[c.value for c in r] for r in s.iter_rows()]] for s in w]))", file], { encoding: "utf8" });
  const read = JSON.parse(out) as [string, string, unknown[][]][];
  assert.deepEqual(read[1]![2], [["品名", "数量", "状態"], ["軸受", 12, "良好"], ["パッキン大", 1500, null], ["ボルト", "007", "サビ"]]);
  assert.deepEqual(read[3]![2][1], ["a.jpg", 1, 105, "<汚れ> & キズ"]);
  assert.equal(read[0]![1], "A2");
});

test("様式：大きさの違うページに当てはめ、受け渡しできる", () => {
  const { store, page: p } = page(TABLE, { regions: [{ x: 100, y: 80, w: 500, h: 400, name: "品番" }] });
  const t = capture("点検票", p, store.tableOf(p)!.layout, { ...DEFAULTS, regionMode: "manual", engine: "fast" });
  const applied = fit(t, { width: 2000, height: 1600 });
  assert.deepEqual(applied.regions, [{ x: 200, y: 160, w: 1000, h: 800, name: "品番" }]);
  assert.equal(applied.asTable, true);

  const templates = new Templates(() => {});
  templates.put(t); templates.put({ ...t, table: null });
  assert.equal(templates.items.length, 1, "同じ名前は置き換える");
  assert.deepEqual(parseTemplates(templates.toJson())[0], { ...t, table: null });
  for (const bad of ["{}", '{"templates":[{"name":"x"}]}', "[]"]) assert.throws(() => parseTemplates(bad));
});
