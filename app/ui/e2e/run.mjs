// dist/index.html を直接開き、主な操作を通しで確かめる（サーバー不要）。
// 使い方: npm run build && npm run e2e [画面を保存するフォルダー]
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const shots = process.argv[2];
const browser = await chromium.launch({ env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } });
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: "ja-JP" });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
let count = 0;
const step = async (name, run) => { try { await run(); } catch (e) { if (shots) await page.screenshot({ path: join(shots, "failed.png") }); throw e; } console.log("ok  ", name); if (shots) await page.screenshot({ path: join(shots, `${String(++count).padStart(2, "0")}.png`) }); };
const cta = page.locator(".cta");
const rail = (name) => page.locator(".rail__button", { hasText: name }).click();
const cells = (row) => page.locator(".grid tr").nth(row).locator(".cell").evaluateAll((l) => l.map((c) => c.textContent));
const values = () => page.locator(".line__input").evaluateAll((l) => l.map((i) => i.value));
const exportAs = async (name) => { await page.locator(".menu summary").click(); await page.locator(".menu__item").filter({ hasText: name.split(" ")[0] }).first().click(); };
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
  const [d] = await Promise.all([page.waitForEvent("download"), exportAs("CSV")]);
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
  const [d] = await Promise.all([page.waitForEvent("download"), exportAs("写真一覧")]);
  assert.equal(d.suggestedFilename(), "写真一覧.csv");
  const rows = readFileSync(await d.path(), "utf8").trim().split("\r\n");
  assert.equal(rows.length, 3);
  assert.match(rows[1], /2026\/12\/22 09:40,汚れ \/ 12\/22 A-105,汚れ,2,0$/);
});
await step("サンプルだけを消し、元に戻せる", async () => {
  await rail("サンプル");
  await page.getByRole("button", { name: "すべて読み込む" }).click();
  await page.waitForFunction(() => document.querySelector(".rail__badge").textContent === "12");
  await page.getByRole("button", { name: "サンプルだけを消す" }).click();
  await page.getByText("写真や PDF をここに入れてください").waitFor();
  await toast("サンプル").getByRole("button", { name: "元に戻す" }).click();
  await page.waitForFunction(() => document.querySelector(".rail__badge").textContent === "12");
});
await step("ページが多いときは、状態でしぼり込める", async () => {
  await rail("ファイル");
  await page.locator(".side .chip", { hasText: "未読 10" }).click();
  assert.equal(await page.locator(".page").count(), 10);
  await page.locator(".side .chip", { hasText: "すべて 12" }).click();
  await rail("サンプル");
});
await step("フォルダーを選べる。読める形式がなければ伝える", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hwocr-"));
  writeFileSync(join(dir, "メモ.docx"), "x");
  await page.locator('input[aria-label="フォルダー"]').setInputFiles(dir);
  await toast("対応していない 1 件を除きました").waitFor();
});
await step("PDF：埋め込み文字を表示する", async () => {
  await rail("ファイル");
  await page.locator(".page__open").filter({ hasText: "点検記録表" }).nth(1).click();
  await page.getByRole("button", { name: "このページだけ読む" }).click();
  await page.locator(".tab", { hasText: "表 4×4" }).waitFor();
  assert.deepEqual(await cells(3), ["B-201", "六角ボルト M8", "200", "キズ小"]);
  await page.locator(".tab", { hasText: "すべて" }).click();
  assert.ok((await values()).includes("六角ボルト M8"));
});
const openPage = async (name, nth = 0) => { await rail("ファイル"); if (await page.locator(".side").isHidden()) await rail("ファイル"); await page.locator(".page__open").filter({ hasText: name }).nth(nth).click(); };
await step("傾いた写真の表を、マス目に並べる", async () => {
  await rail("範囲");
  await page.getByRole("radio", { name: "全体" }).click();
  await openPage("棚おろしメモ");
  await page.getByRole("button", { name: "このページだけ読む" }).click();
  await page.locator(".tab", { hasText: "表 5×4" }).waitFor();
  assert.deepEqual(await cells(2), ["ベルト", "8", "B棚", "汚れ"]);
  assert.deepEqual(await cells(4), ["ボルト", "36", "C棚", "サビ"]);
});
await step("空いている欄に文字を足せる", async () => {
  await page.locator(".grid tr").nth(3).locator(".cell").nth(2).click();
  await page.getByLabel("空いている欄に入れる文字").fill("D棚");
  await page.keyboard.press("Enter");
  assert.deepEqual(await cells(3), ["パッキン", "150", "D棚", "良好"]);
});
await step("表の線をドラッグとキーで動かし、足し、消し、自動に戻せる", async () => {
  await page.getByRole("button", { name: "列の線", exact: true }).click();
  assert.equal((await cells(0)).length, 5);
  await page.keyboard.press("Delete");
  assert.equal((await cells(0)).length, 4);
  const grip = await page.locator('.table-grip[data-line="cols:1"]').boundingBox();
  const target = await page.locator('.table-grip[data-line="cols:2"]').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2); await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2 - 6, grip.y + grip.height / 2, { steps: 5 }); await page.mouse.up();
  assert.deepEqual(await cells(1), ["軸受 12", "", "A棚", "良好"]);
  await page.getByRole("button", { name: "自動に戻す" }).click();
  assert.deepEqual(await cells(1), ["軸受", "12", "A棚", "良好"]);
});
await step("行と列を入れ替え、Excel で保存できる", async () => {
  await page.getByRole("button", { name: "行と列を入れ替え" }).click();
  assert.deepEqual(await cells(1), ["数量", "12", "8", "150", "36"]);
  const [d] = await Promise.all([page.waitForEvent("download"), page.locator(".results__foot").getByRole("button", { name: "Excel" }).click()]);
  assert.match(d.suggestedFilename(), /\.xlsx$/);
  assert.equal(readFileSync(await d.path()).subarray(0, 2).toString(), "PK");
});
await step("様式：名前を付けた範囲を保存し、ほかのページにも使える", async () => {
  await openPage("点検票 3 枚", 0);
  await rail("範囲");
  await page.getByRole("radio", { name: "手で指定" }).click();
  await page.getByRole("button", { name: "範囲を描く" }).click();
  const b = await page.locator(".stage").boundingBox();
  for (const [top, bottom] of [[0.22, 0.38], [0.44, 0.6]]) {
    await page.mouse.move(b.x + b.width * 0.26, b.y + b.height * top); await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.93, b.y + b.height * bottom, { steps: 4 }); await page.mouse.up();
  }
  await page.keyboard.press("Escape");
  await page.getByLabel("範囲 1 の名前").fill("品番"); await page.keyboard.press("Enter");
  await page.keyboard.type("内容"); await page.keyboard.press("Enter");
  await rail("様式");
  await page.getByLabel("様式の名前").fill("点検票"); await page.keyboard.press("Enter");
  await page.getByText("範囲 2 か所／項目 品番・内容").first().waitFor();
  await openPage("点検票 3 枚", 1);
  await rail("様式");
  await page.getByRole("button", { name: "このページ", exact: true }).click();
  assert.equal(await page.locator(".region").count(), 2);
  await page.getByRole("button", { name: "このページだけ読む" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".line__input").length === 2);
  assert.deepEqual(await values(), ["B-201", "異常なし"]);
});
await step("名付け：読み取った文字から PDF の名前を作る", async () => {
  await rail("名付け");
  await page.getByRole("radio", { name: "1 ページずつ" }).click();
  const names = page.locator(".naming input");
  const rule = page.getByLabel("名前の決め方", { exact: true });
  assert.equal(await rule.inputValue(), "{品番}");
  const row = page.getByLabel(/点検票 3 枚の PDF.* 2 ページ目 の新しい名前/);
  assert.equal(await row.inputValue(), "B-201");
  await rule.press("End"); await page.keyboard.type("_");
  await page.locator(".side .chip", { hasText: "内容" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll(".naming input")].some((i) => i.value === "B-201_異常なし"));
  await row.fill("B-201/再"); await page.keyboard.press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll(".naming input")].some((i) => i.value === "B-201-再"));
  assert.ok((await names.count()) >= 1);
  await page.getByRole("button", { name: /保存先を選んで \d+ 件を保存/ }).click();
  await toast("配布版で使えます").waitFor();
});
await step("項目：位置の違う写真から、品番や担当を自動で拾う", async () => {
  await rail("範囲");
  await page.getByRole("radio", { name: "全体" }).click();
  for (const p of ["汚れの写真", "付せん 4 枚の写真"]) { await openPage(p); await page.getByRole("button", { name: /このページ(だけ|を)読/ }).click(); await page.waitForFunction(() => document.querySelector(".line__input") && !document.querySelector(".job:not([hidden])")); }
  await rail("項目");
  await page.getByLabel("項目の名前").fill("担当"); await page.keyboard.press("Enter");
  await page.getByRole("radio", { name: "見出しの右" }).click();
  await page.getByLabel("手がかり").fill("担当");
  await page.getByText("今のページで見つかる文字：田中").waitFor();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "今のページ：田中" }).waitFor();
  await openPage("汚れの写真"); await rail("項目");
  await page.getByRole("radio", { name: "文字の形" }).click();
  await page.getByLabel("項目の名前").fill("現場番号"); await page.keyboard.press("Enter");
  await page.keyboard.type("B-999");
  await page.getByText("今のページで見つかる文字：A-105").waitFor();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "今のページ：A-105" }).waitFor();
  await page.screenshot({ path: join(shots ?? tmpdir(), "fields.png") });
});
await step("名付け：写真も、拾った項目と撮影日で名前を付けられる", async () => {
  await rail("名付け");
  await page.getByRole("radio", { name: "写真だけ" }).click();
  await page.getByLabel("名前の決め方", { exact: true }).fill("{撮影日}_{現場番号}");
  await page.waitForFunction(() => [...document.querySelectorAll(".naming input")].some((i) => i.value === "20261222_A-105"));
  if (shots) await page.screenshot({ path: join(shots, "naming-photo.png") });
});
await step("設定をまとめて書き出し、消してから取り込むと元に戻る", async () => {
  await rail("設定");
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "まとめて書き出す" }).click()]);
  const path = await d.path();
  await rail("項目");
  await page.getByRole("button", { name: "項目「担当」を消す" }).click();
  await rail("設定");
  await page.getByLabel("まとめた設定のファイル").setInputFiles({ name: "設定.json", mimeType: "application/json", buffer: readFileSync(path) });
  await toast("設定を取り込みました").waitFor();
  if (shots) await page.screenshot({ path: join(shots, "settings.png") });
  await rail("項目");
  await page.getByRole("button", { name: "項目「担当」を消す" }).waitFor();
});
await step("縦書きは右の行から並ぶ", async () => {
  await rail("範囲");
  await page.getByRole("radio", { name: "全体" }).click();
  await openPage("縦書きメモ");
  await page.getByRole("button", { name: "このページだけ読む" }).click();
  await page.getByText("縦書きと判断し").waitFor();
  assert.deepEqual(await values(), ["点検のお願い", "配管の汚れを確認", "して下さい", "倉庫の鍵は受付へ"]);
});
await step("使い方を言葉で探せる", async () => {
  await rail("使い方");
  await page.getByLabel("使い方を言葉で探す").fill("数量");
  assert.equal(await page.locator(".manual__item").count(), 1);
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
});
await step("表示密度を変えても画面全体はスクロールしない", async () => {
  await page.evaluate(() => document.querySelector("dialog").close());
  await rail("設定");
  for (const d of ["ゆったり", "コンパクト", "標準"]) {
    await page.getByRole("radio", { name: d }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth), d);
  }
});
assert.deepEqual(errors, [], "画面のエラー");
await browser.close();
console.log("すべて成功");
