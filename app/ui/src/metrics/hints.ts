// 計測結果から「次に何を変えると速くなるか」を示す。
// 新しい気づきは register() で足す。

import type { Settings } from "../core/settings.ts";
import type { Benchmark, Metrics } from "../core/types.ts";

export interface HintContext { metrics: Metrics; settings: Settings; benchmark: Benchmark | null; isPdf: boolean }
export interface Hint { title: string; reason: string; action?: { label: string; change: Partial<Settings> } }
type Rule = (c: HintContext) => Hint | null;

const rules: Rule[] = [];
export const register = (rule: Rule): void => { rules.push(rule); };
export const hintsFor = (c: HintContext): Hint[] => rules.map((r) => r(c)).filter((h): h is Hint => h !== null);

const work = (m: Metrics): number => Math.max(1, m.totalMs - m.modelLoadMs);
const percent = (v: number, m: Metrics): string => `${Math.round((v / work(m)) * 100)}%`;

register(({ metrics: m }) => m.modelLoadMs > 300
  ? { title: "初回だけの準備時間が入っています", reason: `モデルの読み込みに ${(m.modelLoadMs / 1000).toFixed(1)} 秒かかりました。2 枚目からはなくなります。比べるときは 2 回目以降の値を見てください。` }
  : null);

register(({ metrics: m, settings: s }) => m.detectMs / work(m) > 0.45 && m.areaRatio > 0.7 && s.regionMode === "all"
  ? { title: "読む範囲を白地にしぼる", reason: `文字さがしが全体の ${percent(m.detectMs, m)} を占め、画像のほぼ全面を見ています。メモが白い紙やラベルに書かれているなら、そこだけ見れば短くなります。`, action: { label: "白地だけにする", change: { regionMode: "white" } } }
  : null);

register(({ metrics: m, settings: s }) => m.detectMs / work(m) > 0.45 && s.detectSize > 960
  ? { title: "文字さがしを粗くする", reason: `文字が大きめの写真なら、細かさを ${s.detectSize} から 960 画素に下げても見つけられることが多く、計算量は約 ${Math.round((1 - (960 / s.detectSize) ** 2) * 100)}% 減ります。小さい文字は見落としやすくなります。`, action: { label: "960 画素にする", change: { detectSize: 960 } } }
  : null);

register(({ metrics: m, settings: s }) => s.engine === "compare" && m.handwritingMs / work(m) > 0.35
  ? { title: "手書き用で読む行を減らす", reason: `手書きの読み取りが ${percent(m.handwritingMs, m)} です。自信のない行だけ手書き用で読む方式にすると減らせます。ただし読み比べが減るため、間違いに気づきにくくなります。`, action: { label: "速さ優先にする", change: { engine: "fast" } } }
  : null);

register(({ metrics: m, settings: s }) => s.quality === "high" && m.totalMs > 1500
  ? { title: "標準モデルと比べてみる", reason: "高精度モデルは標準の数倍の時間がかかります。結果が変わらないなら標準で十分です。", action: { label: "標準にする", change: { quality: "standard" } } }
  : null);

register(({ settings: s, isPdf }) => isPdf && s.embedded === "never"
  ? { title: "PDF の埋め込み文字を使う", reason: "埋め込み文字があれば OCR が不要になり、ほぼ一瞬で、しかも正確に取り出せます。", action: { label: "自動にする", change: { embedded: "auto" } } }
  : null);

register(({ settings: s, benchmark: b }) => {
  if (!b || b.gpuMs === null || s.device === "auto") return null;
  const slower = (s.device === "cpu" && b.gpuMs < b.cpuMs * 0.8) || (s.device === "gpu" && b.cpuMs < b.gpuMs * 0.8);
  return slower
    ? { title: "この PC では別の装置のほうが速い", reason: `実測は GPU ${Math.round(b.gpuMs)} ミリ秒、CPU ${Math.round(b.cpuMs)} ミリ秒でした。`, action: { label: "自動にする", change: { device: "auto" } } }
    : null;
});
