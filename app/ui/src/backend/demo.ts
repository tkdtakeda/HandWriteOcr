// index.html を Edge で直接開いたときの見本。
// あらかじめ本物のエンジンで読んだ結果（demo-data.json）を返すので、操作は配布版と同じように試せる。

import type { Opened, PageResult, Rect } from "../core/types.ts";
import { CANCELLED, type Backend } from "./backend.ts";
import data from "./demo-data.json";

interface DemoPage { image: string; width: number; height: number; white: Rect[]; result: PageResult; whiteMetrics: PageResult["metrics"] }
const files = data as unknown as Record<string, DemoPage[]>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ONLY_IN_APP = "この画面は見本です。お手持ちのファイルを読むには、配布版の HandWriteOcr.exe をお使いください";

export class DemoBackend implements Backend {
  readonly isDemo = true;
  private readonly docs = new Map<number, DemoPage[]>();
  private readonly cancelled = new Set<number>();
  private next = 1;

  status: Backend["status"] = async () => ({ version: "見本", gpuNames: [], cpuCores: 4, benchmark: null });
  benchmark: Backend["benchmark"] = async () => { throw new Error(ONLY_IN_APP); };
  open: Backend["open"] = async () => { throw new Error(ONLY_IN_APP); };
  openSample: Backend["openSample"] = async (file): Promise<Opened> => {
    const pages = files[file];
    if (!pages) throw new Error("サンプルが見つかりません");
    const id = this.next++;
    this.docs.set(id, pages);
    return { id, isPdf: file.endsWith(".pdf"), pages: pages.map(({ width, height }) => ({ width, height })) };
  };
  close: Backend["close"] = async (id) => { this.docs.delete(id); };
  rotate: Backend["rotate"] = async () => { throw new Error("回転は配布版で使えます（この画面は見本です）"); };
  image: Backend["image"] = async (id, page) => this.page(id, page).image;
  findWhite: Backend["findWhite"] = async (id, page) => this.page(id, page).white;

  recognize: Backend["recognize"] = async (job, id, page, options, onProgress) => {
    const { result, whiteMetrics } = this.page(id, page);
    const inside = (r: Rect) => !options.regions.length || options.regions.some((g) =>
      r.x + r.w / 2 > g.x && r.x + r.w / 2 < g.x + g.w && r.y + r.h / 2 > g.y && r.y + r.h / 2 < g.y + g.h);
    const lines = result.lines.filter((l) => inside(l.rect));
    for (const stage of ["detect", "printed", "handwriting"]) {
      for (let i = 0; i <= 4; i++) {
        if (this.cancelled.has(job)) throw new Error(CANCELLED);
        onProgress({ stage, done: i, total: 4 });
        await wait(30);
      }
    }
    return structuredClone({ ...result, lines, metrics: { ...(options.regions.length ? whiteMetrics : result.metrics), lineCount: lines.length } });
  };
  cancel: Backend["cancel"] = async (job) => { this.cancelled.add(job); };
  pickFolder: Backend["pickFolder"] = async () => { throw new Error("名前を付けたファイル の保存は、配布版で使えます（この画面は見本です）"); };
  saveCopy: Backend["saveCopy"] = async () => { throw new Error(ONLY_IN_APP); };
  save: Backend["save"] = async (name, data) => {
    const url = URL.createObjectURL(new Blob([data]));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return `ダウンロード フォルダーの ${name}`;
  };

  private page(id: number, page: number): DemoPage {
    const p = this.docs.get(id)?.[page];
    if (!p) throw new Error("ファイルが閉じられています");
    return p;
  }
}
