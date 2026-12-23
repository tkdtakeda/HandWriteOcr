// 開いたファイルの合計が大きくなったら、しばらく使っていないものを閉じ、次に使うときに開き直す。
// 数百枚の写真を一度に読み込んでも、メモリーが足りなくならないようにする。
// 本体の処理は変えずに包むだけなので、画面側はこの仕組みを知らなくてよい。

import type { Opened } from "../core/types.ts";
import type { Backend } from "./backend.ts";

interface Entry {
  reopen: () => Promise<Opened>;
  size: number;
  /** 本体側の番号。閉じている間は null */
  real: number | null;
  opening: Promise<number> | null;
  /** 使っている処理の数。0 でなければ閉じない */
  busy: number;
  usedAt: number;
  /** ページごとの、右へ 90 度回した回数。開き直したときに同じ向きへ戻す */
  turns: Map<number, number>;
}

/** 開いたままにするファイルの合計（バイト） */
export const OPEN_LIMIT = 300 * 1024 * 1024;

export class PooledBackend implements Backend {
  readonly isDemo: boolean;
  private readonly inner: Backend;
  private readonly limit: number;
  private readonly entries = new Map<number, Entry>();
  private next = 1;
  private clock = 0;

  constructor(inner: Backend, limit = OPEN_LIMIT) { this.inner = inner; this.limit = limit; this.isDemo = inner.isDemo; }

  status: Backend["status"] = () => this.inner.status();
  benchmark: Backend["benchmark"] = () => this.inner.benchmark();
  open: Backend["open"] = (file) => this.add(file.size, () => this.inner.open(file));
  openSample: Backend["openSample"] = (file) => this.add(0, () => this.inner.openSample(file));
  close: Backend["close"] = async (id) => {
    const e = this.entries.get(id);
    this.entries.delete(id);
    if (e?.real != null) await this.inner.close(e.real);
  };
  rotate: Backend["rotate"] = (id, page) => this.use(id, async (real, e) => {
    const info = await this.inner.rotate(real, page);
    e.turns.set(page, ((e.turns.get(page) ?? 0) + 1) % 4);
    return info;
  });
  image: Backend["image"] = (id, page) => this.use(id, (real) => this.inner.image(real, page));
  findWhite: Backend["findWhite"] = (id, page, tolerance) => this.use(id, (real) => this.inner.findWhite(real, page, tolerance));
  recognize: Backend["recognize"] = (job, id, page, options, onProgress) => this.use(id, (real) => this.inner.recognize(job, real, page, options, onProgress));
  cancel: Backend["cancel"] = (job) => this.inner.cancel(job);
  pickFolder: Backend["pickFolder"] = () => this.inner.pickFolder();
  saveCopy: Backend["saveCopy"] = (id, page, name) => this.use(id, (real) => this.inner.saveCopy(real, page, name));
  save: Backend["save"] = (name, data) => this.inner.save(name, data);

  private async add(size: number, reopen: () => Promise<Opened>): Promise<Opened> {
    const opened = await reopen();
    const id = this.next++;
    this.entries.set(id, { reopen, size, real: opened.id, opening: null, busy: 0, usedAt: ++this.clock, turns: new Map() });
    this.trim();
    return { ...opened, id };
  }

  private async use<T>(id: number, run: (real: number, e: Entry) => Promise<T>): Promise<T> {
    const e = this.entries.get(id);
    if (!e) throw new Error("ファイルが閉じられています。もう一度読み込んでください");
    e.busy++;
    e.usedAt = ++this.clock;
    try { return await run(e.real ?? (await (e.opening ??= this.restore(id, e))), e); }
    finally { e.busy--; this.trim(); }
  }

  private async restore(id: number, e: Entry): Promise<number> {
    try {
      const opened = await e.reopen().catch((cause: unknown) => {
        throw new Error("ファイルを開き直せませんでした。移動・変更・削除されていないか確かめ、もう一度読み込んでください", { cause });
      });
      for (const [page, n] of e.turns) for (let i = 0; i < n; i++) await this.inner.rotate(opened.id, page);
      if (!this.entries.has(id)) { await this.inner.close(opened.id); throw new Error("ファイルが閉じられています"); }
      return (e.real = opened.id);
    } finally { e.opening = null; }
  }

  private trim(): void {
    const open = [...this.entries.values()].filter((e) => e.real !== null);
    let total = open.reduce((s, e) => s + e.size, 0);
    // いちばん新しく使ったものは、すぐまた使う見込みが高いので残す
    for (const e of open.sort((a, b) => a.usedAt - b.usedAt).slice(0, -1)) {
      if (total <= this.limit) return;
      if (e.busy) continue;
      void this.inner.close(e.real!);
      e.real = null;
      total -= e.size;
    }
  }
}
