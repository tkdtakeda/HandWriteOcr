// dist/index.html を直接開き、主な操作を通しで確かめる（サーバー不要）。
// 使い方: npm run build && npm run e2e [画面を保存するフォルダー]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const shots = process.argv[2];
const browser = await chromium.launch({ env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } });
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: "ja-JP" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
let count = 0;
const step = async (name, run) => { await run(); console.log("ok  ", name); if (shots) await page.screenshot({ path: join(shots, `${String(++count).padStart(2, "0")}.png`) }); };
const cta = page.locator(".cta");
const rail = (name) => page.locator(".rail__button", { hasText: name }).click();
const values = () => page.locator(".line__input").evaluateAll((l) => l.map((i) => i.value));
const toast = (text) => page.locator(".toast", { hasText: text }).first();

await page.goto(pathToFileURL(join(import.meta.dirname, "..", "dist", "index.html")).href);

await step("最初の画面：主要動作はファイルを開く", async () => {
  assert.match(await cta.textContent(), /ファイルを開く/);
  await page.getByText("まだファイルを読み込んでいません").first().waitFor();
});
await step("サンプルを読み込むと、読み取るボタンに変わる", async () => {
  await page.getByRole("button", { name: "サンプルで試す" }).click();
  await page.locator(".cta", { hasText: "2 ページを読み取る" }).waitFor();
});
await step("読み取りと、よく書く語への読み替え", async () => {
  await cta.click();
  await toast("2 / 2 ページ").waitFor();
  assert.ok((await values()).length > 0);
});
await step("要確認の行へ順に移り、Enter で確定できる", async () => {
  for (let i = 0; i < 20 && /要確認/.test(await cta.textContent()); i++) {
    await cta.click();
    assert.equal(await page.evaluate(() => document.activeElement.className), "line__input");
    assert.ok(await page.evaluate(() => document.activeElement.selectionEnd > 0), "全選択されていない");
    await page.keyboard.press("Enter");
  }
  await page.locator(".cta", { hasText: "結果をコピーする" }).waitFor();
});
await step("直した読み違いを覚え、取り消せる", async () => {
  await rail("ファイル");
  await page.locator(".page__open").filter({ hasText: "付せん" }).click();
  const target = page.locator(".line__input").first();
  const before = await target.inputValue();
  await target.fill(before.slice(0, -1) + "リ");
  await page.keyboard.press("Enter");
  await toast("を覚えました").waitFor();
  await toast("を覚えました").getByRole("button", { name: "覚えない" }).click();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("hwocr.dictionary")).rules.length), 0);
});
await step("白地だけにすると範囲が出て、読み直しを案内する", async () => {
  await rail("範囲");
  await page.getByRole("radio", { name: "白地だけ" }).click();
  await page.locator(".region").nth(3).waitFor();
  await page.getByText("読んだときと設定・範囲が違います").waitFor();
});
await step("範囲を 1 つ外して読み直すと、その行だけ消える", async () => {
  await page.locator(".region__close").first().click();
  assert.equal(await page.locator(".region").count(), 3);
  await cta.click();
  await page.waitForFunction(() => !document.querySelector(".job:not([hidden])") && document.querySelectorAll(".line__input").length === 6);
});
await step("範囲をドラッグで描ける", async () => {
  await page.getByRole("button", { name: "範囲を描く" }).click();
  const b = await page.locator(".canvas").boundingBox();
  await page.mouse.move(b.x + 120, b.y + 150); await page.mouse.down();
  await page.mouse.move(b.x + 260, b.y + 260, { steps: 4 }); await page.mouse.up();
  assert.equal(await page.locator(".region").count(), 4);
  await page.keyboard.press("Escape");
});
await step("読み替え：書き手と語を足せる", async () => {
  await rail("読み替え");
  await page.getByLabel("書き手を追加").fill("田中"); await page.keyboard.press("Enter");
  assert.equal(await page.getByLabel("書き手", { exact: true }).inputValue(), "田中");
  await page.getByLabel("よく書く語を追加").fill("シール剥がれ"); await page.keyboard.press("Enter");
  await page.locator(".chip", { hasText: "シール剥がれ" }).waitFor();
  await page.getByLabel("よく書く語を追加").fill("あ"); await page.keyboard.press("Enter");
  await toast("2 文字以上").waitFor();
});
await step("時間の内訳とヒントが出る", async () => {
  await rail("計測");
  await page.getByText("文字さがし", { exact: true }).waitFor();
  await page.getByText("1 ページ平均").waitFor();
});
await step("読み方の設定を変えられる（矢印キーでも）", async () => {
  await rail("読み方");
  await page.getByRole("radio", { name: "両方で読む" }).focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.getByRole("radio", { name: "速さ優先" }).getAttribute("aria-checked"), "true");
});
await step("CSV を保存できる", async () => {
  const [d] = await Promise.all([page.waitForEvent("download"), page.locator(".results__foot").getByRole("button", { name: "CSV" }).click()]);
  assert.match(d.suggestedFilename(), /\.csv$/);
});
await step("確認した行から、読み取りの正しさを出す", async () => {
  await page.locator(".line__input").first().press("Enter");
  await rail("計測");
  await page.getByText("行が正解").waitFor();
});
await step("全ページから探し、その行へ移れる", async () => {
  await rail("さがす");
  await page.getByLabel("読み取った文字から探す").fill("汚れ");
  await page.getByText("1 ページ・1 行").waitFor();
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(".line.is-selected .line__input").inputValue(), "汚れ");
  await page.locator(".chip", { hasText: "要交換 1" }).click();
  await page.locator(".hit", { hasText: "要交換" }).click();
  assert.equal(await page.locator(".line.is-selected .line__input").inputValue(), "要交換");
});
await step("写真 1 枚 1 行の一覧を保存できる", async () => {
  const [d] = await Promise.all([page.waitForEvent("download"), page.locator(".results__foot").getByRole("button", { name: "一覧" }).click()]);
  assert.equal(d.suggestedFilename(), "写真一覧.csv");
  const rows = readFileSync(await d.path(), "utf8").trim().split("\r\n");
  assert.equal(rows.length, 3);
  assert.match(rows[1], /2026\/12\/22 09:40,汚れ \/ 12\/22 A-105,汚れ,2,0$/);
});
await step("サンプルだけを消し、元に戻せる", async () => {
  await rail("サンプル");
  await page.getByRole("button", { name: "すべて読み込む" }).click();
  await page.waitForFunction(() => document.querySelector(".rail__badge").textContent === "6");
  await page.getByRole("button", { name: "サンプルだけを消す" }).click();
  await page.getByText("写真や PDF をここに入れてください").waitFor();
  await toast("サンプル").getByRole("button", { name: "元に戻す" }).click();
  await page.waitForFunction(() => document.querySelector(".rail__badge").textContent === "6");
});
await step("PDF：埋め込み文字を表示する", async () => {
  await rail("ファイル");
  await page.locator(".page__open").filter({ hasText: "点検記録表" }).nth(1).click();
  await page.getByRole("button", { name: "このページだけ読む" }).click();
  await page.getByText("PDF の文字").first().waitFor();
  assert.ok((await values()).includes("六角ボルト M8"));
});
await step("使い方を言葉で探せる", async () => {
  await rail("使い方");
  await page.getByLabel("使い方を言葉で探す").fill("数量");
  assert.equal(await page.locator(".manual__item").count(), 1);
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
});
await step("表示密度を変えても画面全体はスクロールしない", async () => {
  await page.evaluate(() => document.querySelector("dialog").close());
  await rail("表示");
  for (const d of ["ゆったり", "コンパクト", "標準"]) {
    await page.getByRole("radio", { name: d }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth), d);
  }
});
assert.deepEqual(errors, [], "画面のエラー");
await browser.close();
console.log("すべて成功");
