// 配布フォルダー dist/HandWriteOcr を作る。中身をそのまま ZIP にして配る。
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist", "HandWriteOcr");
const exe = process.platform === "win32" ? ".exe" : "";
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "runtime", "models"), { recursive: true });

copyFileSync(join(root, "target", "release", `handwrite-ocr${exe}`), join(out, `HandWriteOcr${exe}`));
copyFileSync(join(root, "target", "release", `ocr-cli${exe}`), join(out, `ocr-cli${exe}`));
cpSync(join(root, "runtime", "native"), join(out, "runtime", "native"), { recursive: true });

const models = readdirSync(join(root, "runtime", "models"));
for (const name of models) {
  // 下ごしらえ済みがあれば、元のモデルは入れない（容量を減らす）
  const prepared = name.replace(/\.onnx$/, ".prepared.onnx");
  if (name !== prepared && models.includes(prepared)) continue;
  copyFileSync(join(root, "runtime", "models", name), join(out, "runtime", "models", name));
}
for (const name of ["README.md", "THIRD_PARTY.md"]) {
  if (existsSync(join(root, name))) copyFileSync(join(root, name), join(out, name));
}
console.log("作成:", out);
