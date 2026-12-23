// 作成ずみの画面（app/ui/dist）が、今のソースから作ったものかを見分ける。
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ui = join(dirname(fileURLToPath(import.meta.url)), "..", "app", "ui");

/** 中身から求めた値。日時ではなく中身で比べ、改行と区切り文字の違いもならすので、ZIP の展開や git、PC の違いに影響されない */
export function fingerprint(paths) {
  const hash = createHash("sha256");
  const add = (path) => {
    if (statSync(path).isDirectory()) return readdirSync(path).sort().forEach((name) => add(join(path, name)));
    const bytes = readFileSync(path);
    const text = /\.(ts|css|js|mjs|json|html)$/.test(path);
    hash.update(relative(ui, path).replaceAll("\\", "/")).update("\0").update(text ? bytes.toString("utf8").replaceAll("\r\n", "\n") : bytes);
  };
  for (const p of paths) add(join(ui, p));
  return hash.digest("hex");
}

/** ソースと、それから作った画面の組み合わせ。ソースと一緒に渡すので、受け取った PC では作り直さずに済む */
export const UI_STAMP = join(ui, "dist.stamp");
export const uiState = () => `${fingerprint(["package-lock.json", "package.json", "tsconfig.json", "build.mjs", "src", "public"])} ${existsSync(join(ui, "dist")) ? fingerprint(["dist"]) : ""}`;
export const uiIsFresh = () => existsSync(UI_STAMP) && readFileSync(UI_STAMP, "utf8").trim() === uiState();
