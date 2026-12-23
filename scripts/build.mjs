// build.bat の中身。必要なツールを確かめ、取得 → 画面 → 本体 → 下ごしらえ → 配布フォルダーの順に進める。
// 途中で失敗したら止まり、理由と次にすることを表示する。何度実行しても、済んだ工程は短時間で終わる。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ui = join(root, "app", "ui");
const windows = process.platform === "win32";
const exe = windows ? ".exe" : "";
const options = new Set(process.argv.slice(2));

class BuildError extends Error {}

/** 引数はすべて固定の文字列なので、shell 経由でも安全（npm は .cmd のため shell が要る） */
function run(command, args, cwd = root) {
  const r = command === "npm" && windows
    ? spawnSync(`npm ${args.join(" ")}`, { cwd, stdio: "inherit", shell: true })
    : spawnSync(command, args, { cwd, stdio: "inherit" });
  if (r.error || r.status !== 0) throw new BuildError(`「${command} ${args.join(" ")}」が失敗しました。すぐ上の表示が原因です`);
}
const output = (command, args) => {
  const r = spawnSync(command, args, { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
};

function checkTools() {
  const problems = [];
  if (Number(process.versions.node.split(".")[0]) < 20) problems.push(`Node.js が古い版です（${process.versions.node}）。20 以降を入れてください：https://nodejs.org/`);

  const rust = output("rustc", ["-vV"]);
  const version = rust.match(/release: (\d+)\.(\d+)/);
  if (!version) problems.push("Rust が見つかりません：https://rustup.rs/ 。入れた後は、このウィンドウを開き直してください");
  else if (Number(version[1]) === 1 && Number(version[2]) < 92) problems.push(`Rust が古い版です（${version[0].slice(9)}）。1.92 以降が必要です。「rustup update stable」を実行してください`);
  if (windows && rust && !/host: x86_64-pc-windows-msvc/.test(rust)) problems.push("Rust が MSVC（64 ビット）版ではありません。「rustup default stable-x86_64-pc-windows-msvc」を実行してください");

  if (windows) {
    const vswhere = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe");
    const found = existsSync(vswhere) && output(vswhere, ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"]);
    if (!found) problems.push("Visual Studio の C++ ビルドツールが見つかりません。「C++ によるデスクトップ開発」を入れてください：https://visualstudio.microsoft.com/ja/visual-cpp-build-tools/");
  }
  if (problems.length) throw new BuildError(problems.join("\n  "));
  console.log(`  Node.js ${process.versions.node} / Rust ${version[1]}.${version[2]}`);
}

/** 中身から求めた値。日時ではなく中身で比べるので、ZIP の展開や git の切り替えに影響されない */
function fingerprint(paths) {
  const hash = createHash("sha256");
  const add = (path) => {
    if (statSync(path).isDirectory()) for (const name of readdirSync(path).sort()) add(join(path, name));
    else hash.update(relative(ui, path)).update("\0").update(readFileSync(path));
  };
  for (const p of paths) add(join(ui, p));
  return hash.digest("hex");
}

/** 前回から入力が変わっていなければ省く */
function whenChanged(stamp, inputs, work) {
  const now = fingerprint(inputs);
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === now) return console.log("  変更なしのため省略");
  rmSync(stamp, { force: true });
  work();
  writeFileSync(stamp, now);
}

function buildUi() {
  const modules = join(ui, "node_modules");
  whenChanged(join(modules, ".install-stamp"), ["package-lock.json"], () => run("npm", ["ci", "--no-audit", "--no-fund"], ui));
  // 画面を書き直すと本体まで作り直しになるため、変更があるときだけ作る
  const stamp = join(modules, ".ui-stamp");
  if (!existsSync(join(ui, "dist", "app.js"))) rmSync(stamp, { force: true });
  whenChanged(stamp, ["package-lock.json", "package.json", "tsconfig.json", "build.mjs", "src", "public"], () => run("npm", ["run", "build"], ui));
}

function prepareModels() {
  const models = readdirSync(join(root, "runtime", "models"));
  const rest = models.filter((m) => m.startsWith("parseq") && !m.includes(".prepared") && !models.includes(m.replace(".onnx", ".prepared.onnx")));
  if (rest.length) run(join(root, "target", "release", `ocr-cli${exe}`), ["--prepare"]);
}

function packageApp() {
  if (windows && /HandWriteOcr\.exe/i.test(output("tasklist", ["/FI", "IMAGENAME eq HandWriteOcr.exe", "/NH"]))) {
    throw new BuildError("HandWriteOcr が起動中のため、新しい版に置き換えられません。アプリを閉じて、もう一度実行してください");
  }
  run(process.execPath, [join("scripts", "package.mjs")]);
}

const steps = [
  ["必要なツールを確認", checkTools],
  ["モデルと実行部品を取得（初回のみ約 300 MB）", () => run(process.execPath, [join("scripts", "fetch-runtime.mjs")])],
  ["画面を作成", buildUi],
  ["本体を作成（初回は数分かかります）", () => run("cargo", ["build", "--target-dir", "target", "--release", "--locked", "-p", "ocr-core", "-p", "handwrite-ocr", "--features", "handwrite-ocr/custom-protocol"])],
  ["手書き用モデルの下ごしらえ", prepareModels],
  ...(options.has("--test") ? [["テスト", () => { run("npm", ["test"], ui); run("cargo", ["test", "--target-dir", "target", "--release", "--locked", "-p", "ocr-core"]); }]] : []),
  ["配布フォルダーを作成", packageApp],
];

try {
  // 取得ずみのモデル（runtime/）は残し、作り直せるものだけを消す
  if (options.has("--clean")) for (const d of ["target", "dist", join("app", "ui", "node_modules"), join("app", "ui", "dist")]) rmSync(join(root, d), { recursive: true, force: true });
  const start = Date.now();
  for (const [i, [name, step]] of steps.entries()) {
    console.log(`\n[${i + 1}/${steps.length}] ${name}`);
    const t = Date.now();
    step();
    console.log(`  完了（${((Date.now() - t) / 1000).toFixed(1)} 秒）`);
  }
  console.log(`\nできました（合計 ${((Date.now() - start) / 1000).toFixed(0)} 秒）：${join(root, "dist", "HandWriteOcr", `HandWriteOcr${exe}`)}`);
  console.log("start.bat で起動できます。配るときは dist\\HandWriteOcr フォルダーごと ZIP にしてください。");
} catch (e) {
  console.error(`\n[失敗] ${e instanceof BuildError ? e.message : e.stack}`);
  process.exitCode = 1;
}
