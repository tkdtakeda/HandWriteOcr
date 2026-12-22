// TypeScript と CSS を 1 本ずつにまとめて dist/ に置く。
// 出力は普通の <script> なので、dist/index.html は Edge で直接開いても動く（見本の結果で操作を試せる）。
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { build } from "esbuild";

const out = "dist";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync("public", out, { recursive: true });

await build({
  entryPoints: { app: "src/main.ts" },
  bundle: true,
  format: "iife",
  target: "es2022",
  charset: "utf8",
  minify: true,
  outdir: out,
  assetNames: "webfonts/[name]",
  loader: { ".woff2": "file" },
  legalComments: "none",
});
