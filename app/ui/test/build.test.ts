import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
// @ts-expect-error 型のない補助スクリプト
import { copyFolder, remove } from "../../../scripts/folders.mjs";
// @ts-expect-error 型のない補助スクリプト
import { uiIsFresh } from "../../../scripts/ui-state.mjs";

test("ソースと一緒に渡す画面は、今のソースから作ったもの（違うときは build.bat で作り直す）", () => assert.equal(uiIsFresh(), true));

test("日本語の場所でも、フォルダーを写して消せる", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "hwocr-")), "手書きOCR v");
  mkdirSync(join(dir, "元", "中"), { recursive: true });
  writeFileSync(join(dir, "元", "中", "あ.txt"), "x");
  copyFolder(join(dir, "元"), join(dir, "先"));
  assert.equal(readFileSync(join(dir, "先", "中", "あ.txt"), "utf8"), "x");
  remove(join(dir, "先"));
  assert.equal(existsSync(join(dir, "先")), false);
  remove(join(dir, "ないもの"));
});

test("ビルドの手順に、日本語の場所で止まる標準の処理を使わない", () => {
  const root = new URL("../../../", import.meta.url);
  const used = ["app/ui/build.mjs", ...["build", "package", "fetch-runtime", "ui-state", "folders"].map((n) => `scripts/${n}.mjs`)]
    .filter((f) => /\b(cpSync|rmSync)\(/.test(readFileSync(new URL(f, root), "utf8")));
  assert.deepEqual(used, []);
  assert.ok(readdirSync(new URL("scripts/", root)).includes("folders.mjs"));
});
