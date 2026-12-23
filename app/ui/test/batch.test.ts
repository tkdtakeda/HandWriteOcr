import assert from "node:assert/strict";
import test from "node:test";
import type { Backend } from "../src/backend/backend.ts";
import { PooledBackend } from "../src/backend/pooled.ts";
import { rescale, type Saved } from "../src/core/keeper.ts";
import { fromList, sortOut } from "../src/core/intake.ts";

const file = (name: string, size = 10): File => new File([new Uint8Array(size)], name);

test("フォルダーの中は読める形式だけを、数字の順に並べる", () => {
  const r = sortOut(["月次/IMG_10.jpg", "月次/IMG_2.JPG", "月次/メモ.docx", "月次/.DS_Store", "月次/a.pdf"].map((path) => ({ path, file: file(path) })));
  assert.deepEqual(r.files.map((f) => f.name), ["月次/a.pdf", "月次/IMG_2.JPG", "月次/IMG_10.jpg"]);
  assert.equal(r.skipped, 2);
  // 1 つずつ選んだものは除かず、読めない理由を伝える
  assert.deepEqual(fromList([file("b.docx"), file("a.jpg")]).files.map((f) => f.name), ["b.docx", "a.jpg"]);
});

/** 開いている数を数える、にせの本体 */
function fake() {
  const open = new Map<number, number>(); // 番号 → 回転の回数
  let next = 100, opened = 0, broken = false;
  const inner = {
    isDemo: false,
    open: async () => { if (broken) throw new Error("NotReadable"); opened++; open.set(++next, 0); return { id: next, isPdf: false, pages: [{ width: 1, height: 2 }] }; },
    close: async (id: number) => { open.delete(id); },
    rotate: async (id: number) => { open.set(id, open.get(id)! + 1); return { width: 2, height: 1 }; },
    image: async (id: number) => { if (!open.has(id)) throw new Error("閉じている"); await new Promise((r) => setTimeout(r, 5)); if (!open.has(id)) throw new Error("使用中に閉じられた"); return `turn${open.get(id)}`; },
  } as unknown as Backend;
  return { inner, open, opened: () => opened, breakFiles: () => { broken = true; } };
}

test("合計が上限を超えたら古いものから閉じ、使うときに同じ向きで開き直す", async () => {
  const f = fake(), pool = new PooledBackend(f.inner, 25);
  const a = await pool.open(file("a")), b = await pool.open(file("b"));
  await pool.rotate(a.id, 0);
  await pool.open(file("c")); // b がいちばん古い
  assert.equal(f.open.size, 2);
  await pool.open(file("d"));
  assert.equal(f.open.size, 2);
  assert.equal(await pool.image(a.id, 0), "turn1");
  assert.equal(await pool.image(b.id, 0), "turn0");
});

test("同時に使っても開き直しは 1 回で、使用中は閉じない", async () => {
  const f = fake(), pool = new PooledBackend(f.inner, 15);
  const a = await pool.open(file("a"));
  const b = await pool.open(file("b"));
  const before = f.opened();
  await Promise.all([pool.image(a.id, 0), pool.image(a.id, 0), pool.image(b.id, 0)]);
  assert.equal(f.opened(), before + 1);
  await pool.close(a.id); await pool.close(b.id);
  assert.equal(f.open.size, 0);
  await assert.rejects(pool.image(a.id, 0), /閉じられています/);
});

test("元のファイルがなくなっていたら、理由と対処を伝える", async () => {
  const f = fake(), pool = new PooledBackend(f.inner, 15);
  const a = await pool.open(file("a"));
  await pool.open(file("b"));
  f.breakFiles();
  await assert.rejects(pool.image(a.id, 0), /移動・変更・削除/);
});

test("前の版で残した結果は、位置を今の大きさに合わせて引き継ぐ", () => {
  const line = { id: 1, text: "汚れ", confidence: 1, source: "handwriting", rect: { x: 10, y: 20, w: 30, h: 40 }, quad: [[10, 20], [40, 20], [40, 60], [10, 60]] };
  const old = { turns: 1, width: 100, height: 200, regions: [{ x: 1, y: 2, w: 3, h: 4, name: "品番" }], result: { lines: [line], notes: [], metrics: {} }, added: [], confirmed: { 1: "汚れ" }, table: null } as unknown as Saved;
  assert.equal(rescale(old, 100, 200), old);
  const now = rescale(old, 200, 400);
  assert.deepEqual(now.regions, [{ x: 2, y: 4, w: 6, h: 8, name: "品番" }]);
  assert.deepEqual(now.result!.lines[0]!.quad[2], [80, 120]);
  assert.deepEqual([now.result!.lines[0]!.rect.w, now.confirmed[1], now.width], [60, "汚れ", 200]);
});
