// 利用者の操作を、処理本体の呼び出しと状態の変更につなぐ。

import { CANCELLED, type Backend } from "../backend/backend.ts";
import type { History } from "../metrics/history.ts";
import { learn } from "../reading/learner.ts";
import type { Notify } from "../ui/toast.ts";
import { takenAt } from "./exif.ts";
import type { NamedFile } from "../output/naming.ts";
import type { Intake } from "./intake.ts";
import { fileHash, rescale, type Keeper } from "./keeper.ts";
import { SAMPLES } from "./samples.ts";
import { fit, type Template, type Templates } from "../templates/templates.ts";
import { turn, type TableLayout } from "../table/layout.ts";
import type { LineView, Page, Store } from "./store.ts";
import type { Metrics } from "./types.ts";

/** 修正のない状態 */
const noEdits = () => ({ confirmed: {}, removed: [], added: [] });
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** 読み取った行の番号と重ならないよう、手で足した行はここから数える */
const TYPED_ID = 1_000_000;
/** 同時に開く数。多いほど速いが、大きい写真ではその分メモリーを使う */
const OPEN_TOGETHER = 4;
const EMPTY_METRICS: Metrics = {
  modelLoadMs: 0, prepareMs: 0, embeddedMs: 0, detectMs: 0, printedMs: 0, handwritingMs: 0, totalMs: 0, pageWidth: 0, pageHeight: 0,
  areaRatio: 0, regionCount: 0, lineCount: 0, embeddedLines: 0, handwritingLines: 0, detectSize: 0, device: "", deviceNote: null,
};

export class Actions {
  private jobId = 1;
  private runningJob = 0;
  private readonly searching = new WeakMap<Page, Promise<void>>();
  private readonly store: Store;
  private readonly backend: Backend;
  private readonly history: History;
  private readonly keeper: Keeper;
  private readonly templates: Templates;
  private readonly notify: Notify;

  constructor(store: Store, backend: Backend, history: History, keeper: Keeper, templates: Templates, notify: Notify) {
    this.store = store; this.backend = backend; this.history = history; this.keeper = keeper; this.templates = templates; this.notify = notify;
  }

  // ── ファイル ──
  async openFiles({ files, skipped }: Intake): Promise<void> {
    const { store } = this;
    if (!files.length) {
      if (skipped) this.notify({ kind: "warn", text: `読める形式のファイルがありませんでした（対応していない ${skipped} 件を除きました）` });
      return;
    }
    if (store.loading) { this.notify({ kind: "warn", text: "ほかのファイルを読み込み中です。終わってから追加してください" }); return; }
    const state = (store.loading = { done: 0, total: files.length, cancelling: false });
    store.bus.emit("job");
    const failed: string[] = [];
    const restored: Page[] = [];
    let ok = 0;
    for (let i = 0; i < files.length && !state.cancelling; i += OPEN_TOGETHER) {
      const some = files.slice(i, i + OPEN_TOGETHER);
      const opened = await Promise.allSettled(some.map((f) => this.prepare(f.file, f.name)));
      const pages = opened.flatMap((r, k) => {
        if (r.status === "fulfilled") { ok++; return r.value; }
        failed.push(`${some[k]!.name}：${message(r.reason)}`);
        return [];
      });
      restored.push(...store.addPages(pages).filter((p) => p.restored));
      state.done += some.length;
      store.bus.emit("job");
    }
    store.loading = null;
    store.bus.emit("job"); store.bus.emit("pages");

    if (failed.length) this.notify({ kind: "error", text: `${ok ? `${ok} 件を読み込み、` : ""}${failed.length} 件は読み込めませんでした`, detail: failed.join("\n") });
    else if (state.cancelling) this.notify({ kind: "warn", text: `読み込みを中止しました。${ok} / ${files.length} 件を読み込みずみです` });
    else if (skipped || ok > 1) this.notify({ kind: "success", text: `${ok} 件を読み込みました${skipped ? `（対応していない ${skipped} 件は除きました）` : ""}` });
    if (restored.length) this.notify({
      kind: "info", text: `${restored.length} ページは、前回の結果と修正を引き継ぎました`,
      action: { label: "使わない", run: () => void this.discardRestored(restored) },
    });
  }

  /** ファイルを開き、前回の結果か様式を当てはめたページを作る。一覧にはまだ足さない */
  private async prepare(file: File, name: string): Promise<Parameters<Store["addPages"]>[0]> {
    const opened = await this.backend.open(file);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const hash = await fileHash(bytes);
    const saved = await this.keeper.find(hash, opened.pages.length);
    // 前回回したページは同じ向きにしてから、範囲と結果を戻す
    for (const [i, s] of saved.entries()) for (let n = 0; n < (s?.turns ?? 0); n++) await this.backend.rotate(opened.id, i);
    const template = this.templates.find(this.store.settings.autoTemplate);
    if (template && saved.some((s) => !s)) this.store.set(template.reading);
    const common = { docId: opened.id, name, pageCount: opened.pages.length, isPdf: opened.isPdf, isSample: false, fileHash: hash, takenAt: takenAt(bytes) };
    return opened.pages.map((p, index) => {
      const old = saved[index];
      const [w, h] = (old?.turns ?? 0) % 2 ? [p.height, p.width] : [p.width, p.height];
      const s = old && rescale(old, w, h);
      return { ...common, ...p, index, ...(s ? { ...s, status: "done" as const, restored: true } : template ? fit(template, p) : {}) };
    });
  }

  private async discardRestored(pages: Page[]): Promise<void> {
    // 引き継いだ後に読み直したページは、もう前回の結果ではないので触らない
    const old = pages.filter((p) => p.restored && p.status === "done");
    await this.keeper.forget(old);
    for (const p of old) Object.assign(p, { result: null, resultKey: "", status: "new", ...noEdits(), restored: false });
    this.store.select(null);
    this.store.bus.emit("pages"); this.store.bus.emit("results");
  }

  async openSamples(ids: string[]): Promise<void> {
    for (const s of SAMPLES.filter((x) => ids.includes(x.file))) {
      if (this.store.pages.some((p) => p.isSample && p.name === s.title)) continue;
      try {
        const o = await this.backend.openSample(s.file);
        this.store.addPages(o.pages.map((p, index) => ({ ...p, docId: o.id, index, name: s.title, pageCount: o.pages.length, isPdf: o.isPdf, isSample: true, takenAt: s.takenAt ?? "" })));
      }
      catch (e) { this.notify({ kind: "error", text: `サンプル「${s.title}」を読み込めませんでした`, detail: message(e) }); }
    }
  }

  /** 読み取り中のページは外さない（結果の行き先がなくなるため） */
  private remove(match: (p: Page) => boolean, label: string): void {
    const busy = (p: Page) => p.status === "running" || p.status === "waiting";
    if (this.store.pages.some((p) => match(p) && busy(p))) {
      this.notify({ kind: "warn", text: "読み取り中のファイルは外せません。中止してから外してください" });
      return;
    }
    const before = [...this.store.pages];
    const count = before.filter(match).length;
    if (!count) return;
    void this.keeper.flush(); // 直した直後に外しても、修正を残す
    const gone = this.store.removePages(match);
    let undone = false;
    this.notify({
      kind: "info", text: `${label}（${count} ページ）を外しました`,
      action: { label: "元に戻す", run: () => { undone = true; this.store.pages = [...before, ...this.store.pages.filter((p) => !before.includes(p))]; if (before[0]) { this.store.currentKey = 0; this.store.show(before[0].key); } } },
      onClose: () => { if (!undone) for (const id of gone) void this.backend.close(id); },
    });
  }
  removeDocument(page: Page): void { this.remove((p) => p.docId === page.docId, `「${page.name}」`); }
  clearSamples(): void { this.remove((p) => p.isSample, "サンプル"); }
  clearAll(): void { this.remove(() => true, "すべてのファイル"); }

  async rotate(page: Page): Promise<void> {
    if (page.status === "running" || page.status === "waiting") return;
    try {
      const info = await this.backend.rotate(page.docId, page.index);
      const hadResult = page.result !== null;
      Object.assign(page, { ...info, turns: (page.turns + 1) % 4, regions: [], regionKey: "", result: null, status: "new", ...noEdits(), table: null, asTable: null, restored: false });
      this.store.selectedLine = null;
      const { bus } = this.store;
      bus.emit("view"); bus.emit("pages"); bus.emit("results"); bus.emit("regions");
      if (hadResult) this.notify({ kind: "info", text: "向きを変えたので、読み取り結果を消しました。もう一度読み取ってください" });
      await this.ensureRegions(page);
    } catch (e) { this.notify({ kind: "error", text: message(e) }); }
  }

  // ── 読む範囲 ──
  /** 「白地だけ」のとき、まだ探していなければ探す。手で直した範囲は上書きしない */
  async ensureRegions(page: Page): Promise<void> {
    const { regionMode, whiteTolerance } = this.store.settings;
    if (regionMode !== "white") return;
    const key = `white:${whiteTolerance}`;
    if (page.regionKey !== key) {
      page.regionKey = key;
      this.searching.set(page, this.searchWhite(page, key, whiteTolerance));
    }
    // 表示のために探している最中に読み取りが始まっても、見つかるまで待つ
    await this.searching.get(page);
  }

  private async searchWhite(page: Page, key: string, whiteTolerance: number): Promise<void> {
    try {
      const found = await this.backend.findWhite(page.docId, page.index, whiteTolerance);
      // 探している間に設定が変わっていたら、古い結果は捨てる
      if (page.regionKey === key) this.store.setRegions(page, found, key);
    } catch (e) {
      page.regionKey = "";
      this.notify({ kind: "error", text: `白地を探せませんでした：${message(e)}` });
    }
  }

  applyTemplate(t: Template, pages: Page[]): void {
    const { store } = this;
    const before = pages.map((p) => ({ p, old: { regions: p.regions, regionKey: p.regionKey, table: p.table, asTable: p.asTable } }));
    const settings = { ...store.settings };
    const refresh = () => { store.bus.emit("regions"); store.bus.emit("results"); store.bus.emit("pages"); };
    for (const p of pages) Object.assign(p, fit(t, p));
    store.set(t.reading);
    refresh();
    const stale = pages.filter((p) => store.isStale(p)).length;
    this.notify({
      kind: "success", text: `様式「${t.name}」を ${pages.length} ページに使いました${stale ? `。範囲か読み方が変わった ${stale} ページは、読み直すと反映されます` : ""}`,
      action: { label: "元に戻す", run: () => { for (const b of before) Object.assign(b.p, b.old); store.set(settings); refresh(); } },
    });
  }

  copyRegionsToAll(from: Page): void {
    for (const p of this.store.pages) {
      if (p === from) continue;
      const sx = p.width / from.width, sy = p.height / from.height;
      p.regions = from.regions.map((r) => ({ ...r, x: r.x * sx, y: r.y * sy, w: r.w * sx, h: r.h * sy }));
      p.regionKey = from.regionKey;
    }
    this.store.bus.emit("regions");
    this.notify({ kind: "success", text: `同じ範囲を ${this.store.pages.length - 1} ページに写しました` });
  }

  // ── 読み取り ──
  async read(pages: Page[]): Promise<void> {
    const { store } = this;
    if (store.job || store.loading || !pages.length) return;
    const now = Date.now();
    const job = (store.job = { current: 0, total: pages.length, page: null as Page | null, stage: "", done: 0, count: 0, startedAt: now, updatedAt: now, cancelling: false });
    for (const p of pages) p.status = "waiting";
    const before = pages.map((p) => ({ p, confirmed: p.confirmed, removed: p.removed, added: p.added, result: p.result, resultKey: p.resultKey }));
    const hadEdits = before.some((b) => Object.keys(b.confirmed).length + b.removed.length + b.added.length > 0);
    store.bus.emit("job"); store.bus.emit("pages");

    let failed = 0;
    for (const page of pages) {
      if (job.cancelling) break;
      Object.assign(job, { current: job.current + 1, page, stage: "", done: 0, count: 0, updatedAt: Date.now() });
      page.status = "running"; page.error = "";
      store.bus.emit("job"); store.bus.emit("pages");
      if (!(await this.readOne(page))) failed++;
    }
    for (const p of pages) if (p.status === "waiting" || p.status === "running") p.status = p.result ? "done" : "new";
    const cancelled = job.cancelling;
    const done = pages.filter((p, i) => p.result && p.result !== before[i]!.result).length;
    store.job = null;
    store.bus.emit("job"); store.bus.emit("pages"); store.bus.emit("results");

    const seconds = ((Date.now() - now) / 1000).toFixed(1);
    const check = store.toCheck().length;
    this.notify({
      kind: failed ? "error" : cancelled ? "warn" : "success",
      text: `${cancelled ? "中止しました。" : ""}${done} / ${pages.length} ページを読み取りました（${seconds} 秒）${failed ? `。失敗 ${failed} ページ` : ""}${check ? `。要確認 ${check} 件` : ""}`,
      detail: pages.filter((p) => p.status === "failed").map((p) => `${p.name}：${p.error}`).join("\n"),
      ...(hadEdits && done ? { action: { label: "前の結果に戻す", run: () => {
        for (const b of before) if (b.result) Object.assign(b.p, { confirmed: b.confirmed, removed: b.removed, added: b.added, result: b.result, resultKey: b.resultKey, status: "done" });
        store.bus.emit("pages"); store.bus.emit("results");
      } } } : {}),
    });
  }

  private async readOne(page: Page): Promise<boolean> {
    const { store } = this;
    const { engine, quality, regionMode, detectSize, embedded } = store.settings;
    const settings = { engine, quality, regionMode, detectSize, embedded };
    const entry = { at: new Date().toLocaleString("ja-JP"), name: page.name, page: page.index + 1, settings };
    this.runningJob = this.jobId++;
    try {
      await this.ensureRegions(page);
      if (store.job?.cancelling) throw new Error(CANCELLED);
      const key = store.optionsKey(page);
      const result = await this.backend.recognize(this.runningJob, page.docId, page.index, store.options(page), (p) => {
        if (!store.job) return;
        Object.assign(store.job, { stage: p.stage, done: p.done, count: p.total, updatedAt: Date.now() });
        store.bus.emit("job");
      });
      Object.assign(page, { result, resultKey: key, status: "done", ...noEdits(), restored: false });
      if (store.current === page) store.select(null);
      this.history.add({ ...entry, metrics: result.metrics, outcome: "完了" });
      store.bus.emit("results"); store.bus.emit("pages");
      return true;
    } catch (e) {
      if (message(e) === CANCELLED) return true;
      Object.assign(page, { status: "failed", error: message(e) });
      this.history.add({ ...entry, metrics: EMPTY_METRICS, outcome: "失敗", error: message(e) });
      store.bus.emit("pages"); store.bus.emit("results");
      return false;
    }
  }

  cancel(): void {
    if (this.store.loading) { this.store.loading.cancelling = true; this.store.bus.emit("job"); return; }
    if (!this.store.job) return;
    this.store.job.cancelling = true;
    this.store.bus.emit("job");
    void this.backend.cancel(this.runningJob);
  }

  async benchmark(): Promise<void> {
    const status = this.store.status;
    if (!status) return;
    try {
      status.benchmark = await this.backend.benchmark();
      this.store.bus.emit("status");
    } catch (e) { this.notify({ kind: "warn", text: message(e) }); }
  }

  // ── 表 ──
  setTable(page: Page, table: TableLayout | null): void {
    if (!table && page.table) {
      const old = page.table;
      this.notify({ kind: "info", text: "表の線を自動に戻しました", action: { label: "元に戻す", run: () => this.store.setTable(page, old) } });
    }
    this.store.setTable(page, table);
  }

  /** 読めなかった欄に、利用者が文字を足す。ほかの行と同じように直したり除いたりできる */
  typeCell(page: Page, t: TableLayout, row: number, col: number, text: string): void {
    const value = text.trim();
    if (!value) return;
    const [x0, x1] = [t.cols[col]! * page.width, t.cols[col + 1]! * page.width], [y0, y1] = [t.rows[row]! * page.height, t.rows[row + 1]! * page.height];
    // 線の上に重ならないよう、欄より少し小さい枠にする
    const [mx, my] = [(x1 - x0) * 0.2, (y1 - y0) * 0.2];
    const quad = [[x0 + mx, y0 + my], [x1 - mx, y0 + my], [x1 - mx, y1 - my], [x0 + mx, y1 - my]].map(([x, y]) => turn(page, t.angle, x!, y!));
    const [xs, ys] = [quad.map((p) => p[0]), quad.map((p) => p[1])];
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    const id = Math.max(TYPED_ID, ...page.added.map((l) => l.id + 1));
    page.added = [...page.added, { id, text: value, confidence: 1, source: "typed", rect: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }, quad }];
    page.confirmed[id] = value;
    this.store.selectedCell = null; this.store.selectedLine = id;
    this.store.bus.emit("results");
  }

  // ── 確認と修正 ──
  /** 行を確定する。直してあれば、書き手の癖として覚える */
  confirmLine(v: LineView, text: string): void {
    const { store } = this;
    const fixed = text.trim();
    if (v.confirmed && fixed === v.text) return;
    const snapshot = store.dictionary.snapshot();
    const checkBefore = store.toCheck().length;
    const corrected = fixed !== v.text && fixed !== "";
    store.confirm(v.page, v.line.id, fixed);
    if (!corrected || v.line.source === "embedded" || v.line.source === "typed") return;

    const learned = learn(store.dictionary, store.settings.writer, v.line.text, fixed);
    if (!learned.rule && !learned.pairs.length) return;
    const who = store.settings.writer || "共通";
    const others = Math.max(0, checkBefore - store.toCheck().length - (v.needsCheck ? 1 : 0));
    this.notify({
      kind: "success",
      text: learned.rule
        ? `「${v.line.text}」→「${fixed}」を覚えました（${who}）${others ? `。ほかの ${others} 件にも反映しました` : ""}`
        : `読み違い ${learned.pairs.map(([a, b]) => `${a}→${b}`).join("、")} を覚えました（${who}）`,
      action: { label: "覚えない", run: () => store.dictionary.restore(snapshot) },
    });
  }

  removeLine(v: LineView): void {
    v.page.removed.push(v.line.id);
    this.store.select(null);
    this.store.bus.emit("results");
    this.notify({ kind: "info", text: `「${v.text}」を除きました`, action: { label: "元に戻す", run: () => { v.page.removed = v.page.removed.filter((i) => i !== v.line.id); this.store.bus.emit("results"); } } });
  }

  /** 次の要確認へ。今の行より後ろを先に探し、なければ先頭に戻る */
  nextCheck(): LineView | null {
    const { store } = this;
    const list = store.toCheck();
    const pos = (v: LineView) => store.pages.indexOf(v.page) * 1e6 + v.line.id;
    const here = store.current ? store.pages.indexOf(store.current) * 1e6 + (store.selectedLine ?? -1) : -1;
    const next = list.find((v) => pos(v) > here) ?? list[0] ?? null;
    if (next) { store.show(next.page.key); store.select(next.line.id); }
    return next;
  }

  async saveFile(name: string, data: string | Uint8Array<ArrayBuffer>): Promise<void> {
    try {
      const where = await this.backend.save(name, data);
      if (where) this.notify({ kind: "success", text: `保存しました：${where}` });
    } catch (e) { this.notify({ kind: "error", text: message(e) }); }
  }

  /** 保存先を選び、名前を付けたファイルの写しを書く。1 件の失敗で残りを止めない */
  async saveNamed(files: NamedFile[], onProgress: (done: number) => void): Promise<void> {
    try {
      const folder = await this.backend.pickFolder();
      if (!folder) return;
      const failed: string[] = [];
      for (const [i, f] of files.entries()) {
        try { await this.backend.saveCopy(f.docId, f.page, f.name); }
        catch (e) { failed.push(`${f.name}：${message(e)}`); }
        onProgress(i + 1);
      }
      const ok = files.length - failed.length;
      if (failed.length) this.notify({ kind: "error", text: `${ok} 件を保存し、${failed.length} 件は保存できませんでした：${folder}`, detail: failed.join("\n") });
      else this.notify({ kind: "success", text: `${ok} 件を保存しました：${folder}` });
    } catch (e) { this.notify({ kind: "error", text: message(e) }); }
  }
}
