// OCR モデルと実行部品（ONNX Runtime / DirectML / PDFium）を runtime/ に揃える。
// 版とハッシュを固定し、改ざん・取り違えがあれば止める。
// 使い方: node scripts/fetch-runtime.mjs
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MODELS = join(ROOT, "runtime", "models");
const NATIVE = join(ROOT, "runtime", "native");

const PADDLE = "https://github.com/GreatV/oar-ocr/releases/download/v0.7.0/";
const NDL = "https://raw.githubusercontent.com/ndl-lab/ndlocr-lite/339d8e458774f8f63b833135df16ccae500eb04a/src/";
const PDFIUM = "https://github.com/bblanchon/pdfium-binaries/releases/download/chromium/8218/";
const NUGET = "https://api.nuget.org/v3-flatcontainer/";

const models = [
  ["pp-ocrv6_small_det.onnx", PADDLE, "d73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e"],
  ["pp-ocrv6_medium_det.onnx", PADDLE, "eb13b44b25bb36f89528b68720af8a61d9cf381176107f465db1757b65d086e1"],
  ["pp-ocrv6_small_rec.onnx", PADDLE, "5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634"],
  ["pp-ocrv6_medium_rec.onnx", PADDLE, "9c09abf0957f7968c7586464b7397b84ad2387a0497a351af40e9acc71b673ba"],
  ["ppocrv6_dict.txt", PADDLE, "b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d"],
  ["parseq-ndl-24x256-30-tiny-499epoch-261124.onnx", NDL + "model/", "063ec5b3201bce79d56c3ad73b5726cf76ec6a82f42e11a89466ae683755296c"],
  ["parseq-ndl-24x384-50-tiny-278epoch-261124.onnx", NDL + "model/", "d3dd9e7733aeff5c9f50687c7da6e8d01915a0bf07cfbefe1d9ac58241c61471"],
  ["parseq-ndl-24x768-100-tiny-153epoch-261124.onnx", NDL + "model/", "06462b0dbd5b0b8508545c8c3d485cf20dbf4ffa652fe145e69c9e7457080602"],
  ["NDLmoji.yaml", NDL + "config/", "f6ad5a2de444b495155866af811cf1a98309dcae3225db802767ea531a2dc529"],
];

/** 書庫の中から必要なファイルだけを取り出す */
const archives = {
  win32: [
    { url: PDFIUM + "pdfium-win-x64.tgz", sha: "b2618ee0062c49b784d42457f8ec9a7fa600f2068f3a3da29abed81966eae6ec", pick: { "bin/pdfium.dll": "pdfium.dll", LICENSE: "LICENSE-pdfium.txt" } },
    { url: NUGET + "microsoft.ml.onnxruntime.directml/1.24.4/microsoft.ml.onnxruntime.directml.1.24.4.nupkg", sha: "57e9f11b73437bef7a309496135d4c1f96b1a8e9ddba60013fa27bfc1d788681", pick: { "runtimes/win-x64/native/onnxruntime.dll": "onnxruntime.dll", LICENSE: "LICENSE-onnxruntime.txt" } },
    { url: NUGET + "microsoft.ai.directml/1.15.4/microsoft.ai.directml.1.15.4.nupkg", sha: "4e7cb7ddce8cf837a7a75dc029209b520ca0101470fcdf275c1f49736a3615b9", pick: { "bin/x64-win/DirectML.dll": "DirectML.dll", "LICENSE.txt": "LICENSE-DirectML.txt" } },
  ],
  linux: [
    { url: PDFIUM + "pdfium-linux-x64.tgz", sha: "56a043d7a70a28d990a6dad6a72c84f7587d41c5ed763c830da58e06e3fcbc3b", pick: { "lib/libpdfium.so": "libpdfium.so" } },
    { url: "https://github.com/microsoft/onnxruntime/releases/download/v1.24.4/onnxruntime-linux-x64-1.24.4.tgz", sha: "3a211fbea252c1e66290658f1b735b772056149f28321e71c308942cdb54b747", pick: { "onnxruntime-linux-x64-1.24.4/lib/libonnxruntime.so.1.24.4": "libonnxruntime.so" } },
  ],
};

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

async function viaFetch(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
}

/** 社内ネットワークでは、プロキシの環境変数と Windows の証明書を使う curl のほうが通りやすい */
function viaCurl(url, dest) {
  const curl = process.platform === "win32" ? join(process.env.SystemRoot, "System32", "curl.exe") : "curl";
  execFileSync(curl, ["-fsSL", "-o", dest, url], { stdio: ["ignore", "ignore", "pipe"] });
}

async function download(url, dest, sha) {
  if (existsSync(dest) && sha256(dest) === sha) return;
  const part = dest + ".part";
  for (let attempt = 1; ; attempt++) {
    try {
      if (attempt === 1) await viaFetch(url, part);
      else viaCurl(url, part);
      const actual = sha256(part);
      if (actual !== sha) throw new Error(`ハッシュが一致しません（期待 ${sha} / 実際 ${actual}）`);
      renameSync(part, dest);
      console.log("  取得:", basename(dest));
      return;
    } catch (e) {
      if (attempt >= 3) throw new Error(`${url} を取得できません: ${e.message}\n社内プロキシがある場合は、環境変数 HTTPS_PROXY を設定してから実行してください`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

mkdirSync(MODELS, { recursive: true });
mkdirSync(NATIVE, { recursive: true });
await Promise.all(models.map(([name, base, sha]) => download(base + name, join(MODELS, name), sha)));

const targets = archives[process.platform];
if (!targets) throw new Error(`${process.platform} は未対応です（Windows と、開発用の Linux のみ）`);
const work = mkdtempSync(join(tmpdir(), "hwocr-"));
try {
  for (const [i, a] of targets.entries()) {
    if (Object.values(a.pick).every((name) => existsSync(join(NATIVE, name)))) continue;
    const file = join(work, `${i}.archive`);
    const dir = join(work, `${i}`);
    mkdirSync(dir);
    await download(a.url, file, a.sha);
    // Windows の tar（bsdtar）は zip 形式の nupkg も展開できる。Git 付属の tar は不可なので場所を固定する
    const tar = process.platform === "win32" ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
    execFileSync(tar, ["-xf", file, "-C", dir, ...Object.keys(a.pick)]);
    for (const [from, to] of Object.entries(a.pick)) copyFileSync(join(dir, from), join(NATIVE, to));
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log("  runtime/ の準備ができました");
