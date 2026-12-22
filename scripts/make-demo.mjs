// index.html を直接開いたときの見本データを、本物のエンジンの結果から作る。
// 使い方: cargo build --release && node scripts/make-demo.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const samples = join(root, "app", "ui", "public", "samples");
const demo = join(samples, "demo");
const cli = join(root, "target", "release", process.platform === "win32" ? "ocr-cli.exe" : "ocr-cli");
rmSync(demo, { recursive: true, force: true });
mkdirSync(demo);

const files = readdirSync(samples).filter((f) => /\.(jpg|pdf)$/.test(f)).sort();
const run = (...args) => JSON.parse(execFileSync(cli, ["--runtime", join(root, "runtime"), "--device", "cpu", "--json", ...args, ...files.map((f) => join(samples, f))], { maxBuffer: 1 << 28 }));
run(); // 1 回目はモデル読み込みを含むため捨てる
const full = run("--render", demo);
const white = run("--white");
const round = (_, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v);

const data = {};
full.forEach((page, i) => {
  // 写真は元のファイルをそのまま使い、PDF だけ画像にしたものを使う
  const isPdf = page.file.endsWith(".pdf");
  const image = isPdf ? `samples/demo/${page.file.replace(".pdf", "")}-${page.page + 1}.jpg` : `samples/${page.file}`;
  if (!isPdf) rmSync(join(demo, page.file.replace(".jpg", "-1.jpg")));
  (data[page.file] ??= []).push({ image, width: page.width, height: page.height, white: white[i].regions, result: page.result, whiteMetrics: white[i].result.metrics });
});
writeFileSync(join(root, "app", "ui", "src", "backend", "demo-data.json"), JSON.stringify(data, round));
console.log("見本データを更新しました");
