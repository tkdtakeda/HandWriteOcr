// フォルダーの複写と削除。Node.js 標準の cpSync・rmSync は使わない。
// Windows 版の一部（22・24 で確認）では、場所の名前に日本語があると、cpSync は何も表示せずに異常終了し、
// rmSync は消さずに成功したように終わるため。
import { copyFileSync, lstatSync, mkdirSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

export function copyFolder(from, to) {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (e.isDirectory()) copyFolder(join(from, e.name), join(to, e.name));
    else copyFileSync(join(from, e.name), join(to, e.name));
  }
}

/** ファイルかフォルダーを中身ごと消す。なければ何もしない。リンクは、先をたどらずリンクだけを消す */
export function remove(path) {
  const found = lstatSync(path, { throwIfNoEntry: false });
  if (!found) return;
  if (!found.isDirectory()) return unlinkSync(path);
  for (const name of readdirSync(path)) remove(join(path, name));
  rmdirSync(path);
}
