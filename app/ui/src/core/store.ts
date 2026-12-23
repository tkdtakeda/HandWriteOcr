// 状態をまとめて持つ唯一の場所。画面の部品はここを読み、ここのメソッドで変える。

import type { FieldRule } from "../reading/extract.ts";
import { correct, squash, type Correction } from "../reading/corrector.ts";
import { Dictionary, emptyDictionary, type DictionaryData } from "../reading/dictionary.ts";
import { EventBus } from "./events.ts";
import { DEFAULTS, load, save, type Settings } from "./settings.ts";
import { buildGrid, type Grid } from "../table/grid.ts";
import { detectTable, type Detected, type TableLayout } from "../table/layout.ts";
import type { OcrOptions, PageResult, Region, Status, TextLine } from "./types.ts";

export type PageStatus = "new" | "waiting" | "running" | "done" | "failed";

export interface Page {
  key: number;
  docId: number;
  index: number;
  name: string;
  pageCount: number;
  isPdf: boolean;
  isSample: boolean;
  width: number;
  height: number;
  regions: Region[];
  /** 今の範囲をどの設定で作ったか。設定が変わったら作り直す */
  regionKey: string;
  status: PageStatus;
  error: string;
  result: PageResult | null;
  /** 読んだときの設定。今の設定と違えば「読み直し」を案内する */
  resultKey: string;
  /** 行番号 → 利用者が確定した文字 */
  confirmed: Record<number, string>;
  removed: number[];
  /** 利用者が空いている欄に入れた文字 */
  added: TextLine[];
  /** 利用者が決めた表の線。null なら自動 */
  table: TableLayout | null;
  /** 表の形で見るか。null なら、表らしい並びのときだけ表にする */
  asTable: boolean | null;
  /** ファイルの中身から求めた値。サンプルなど、結果を残さないものは空 */
  fileHash: string;
  /** 右へ 90 度回した回数 */
  turns: number;
  /** 撮影日時。記録がなければ空 */
  takenAt: string;
  /** 前回の結果を引き継いだ */
  restored: boolean;
}

type Required = "docId" | "index" | "name" | "pageCount" | "isPdf" | "isSample" | "width" | "height";

export interface LineView {
  page: Page;
  line: TextLine;
  text: string;
  correction: Correction;
  confirmed: boolean;
  needsCheck: boolean;
  /** 写真の汚れや模様を文字と間違えた可能性 */
  noise: boolean;
}

export interface JobState {
  current: number;
  total: number;
  page: Page | null;
  stage: string;
  done: number;
  count: number;
  startedAt: number;
  updatedAt: number;
  cancelling: boolean;
}

/** ファイルを開いている途中 */
export interface LoadState { done: number; total: number; cancelling: boolean }

export class Store {
  readonly bus = new EventBus();
  settings: Settings = { ...DEFAULTS, ...load<Partial<Settings>>("settings", {}) };
  readonly dictionary: Dictionary;
  /** 写真から自動で拾う項目 */
  fieldRules: FieldRule[] = load<FieldRule[]>("fields", []);
  pages: Page[] = [];
  currentKey = 0;
  selectedLine: number | null = null;
  /** 選んでいる空の欄 */
  selectedCell: { row: number; col: number } | null = null;
  /** 操作中の表の線 */
  focusedTableLine = "";
  onlyCheck = false;
  job: JobState | null = null;
  loading: LoadState | null = null;
  status: Status | null = null;
  statusError = "";
  private nextKey = 1;
  private readonly detected = new WeakMap<PageResult, { key: string; found: Detected | null }>();

  constructor() {
    this.dictionary = new Dictionary(load<DictionaryData>("dictionary", emptyDictionary()), (d) => {
      save("dictionary", d);
      this.bus.emit("dictionary");
      this.bus.emit("results");
    });
  }

  set(change: Partial<Settings>): void {
    Object.assign(this.settings, change);
    save("settings", this.settings);
    this.bus.emit("settings");
    if ("writer" in change || "noiseLimit" in change) this.bus.emit("results");
  }

  setFieldRules(rules: FieldRule[]): void { this.fieldRules = rules; save("fields", rules); this.bus.emit("fields"); }

  get current(): Page | null { return this.pages.find((p) => p.key === this.currentKey) ?? null; }

  addPages(items: (Pick<Page, Required> & Partial<Page>)[]): Page[] {
    const added = items.map((i): Page => ({
      regions: [], regionKey: "", status: "new", error: "", result: null, resultKey: "", confirmed: {}, removed: [], added: [], table: null, asTable: null,
      fileHash: "", turns: 0, takenAt: "", restored: false, ...i, key: this.nextKey++,
    }));
    this.pages.push(...added);
    this.bus.emit("pages");
    // 続けて読み込んでいる間に、見ているページが次々変わらないようにする
    if (added[0] && !(this.loading && this.loading.done && this.current)) this.show(added[0].key);
    return added;
  }

  /** 外した文書の番号を返す（呼び出し側で本体のメモリーも解放する） */
  removePages(match: (p: Page) => boolean): number[] {
    const gone = this.pages.filter(match);
    this.pages = this.pages.filter((p) => !gone.includes(p));
    if (!this.current) { this.currentKey = this.pages[0]?.key ?? 0; this.selectedLine = null; }
    this.bus.emit("pages"); this.bus.emit("view"); this.bus.emit("results");
    const used = new Set(this.pages.map((p) => p.docId));
    return [...new Set(gone.map((p) => p.docId))].filter((id) => !used.has(id));
  }

  show(key: number): void {
    if (this.currentKey === key) return;
    this.currentKey = key;
    this.selectedLine = null; this.selectedCell = null; this.focusedTableLine = "";
    this.bus.emit("view"); this.bus.emit("results"); this.bus.emit("pages");
  }

  select(id: number | null): void {
    if (this.selectedLine === id && !this.selectedCell) return;
    this.selectedLine = id;
    this.selectedCell = null;
    this.bus.emit("line");
  }
  selectCell(cell: { row: number; col: number }): void {
    this.selectedCell = cell;
    this.selectedLine = null;
    this.bus.emit("line");
  }

  // ── 読む範囲 ──
  setRegions(page: Page, regions: Region[], key = page.regionKey): void {
    page.regions = regions;
    page.regionKey = key;
    this.bus.emit("regions");
  }

  options(page: Page): OcrOptions {
    const s = this.settings;
    return { device: s.device, engine: s.engine, quality: s.quality, embedded: s.embedded, detectSize: s.detectSize, regions: s.regionMode === "all" ? [] : page.regions.map(({ x, y, w, h }) => ({ x, y, w, h })), direction: s.direction };
  }
  /** 装置の違いは結果にほぼ影響しないので含めない。向きの「自動」は、向きの設定がなかった頃に残した結果と同じ扱いにする */
  optionsKey(page: Page): string {
    const o = this.options(page);
    return JSON.stringify({ ...o, device: "", direction: o.direction === "auto" ? undefined : o.direction });
  }
  isStale(page: Page): boolean { return page.status === "done" && page.resultKey !== this.optionsKey(page); }

  // ── 読み取り結果 ──
  lines(page: Page): LineView[] {
    return [...(page.result?.lines ?? []), ...page.added].filter((l) => !page.removed.includes(l.id)).map((line) => this.lineView(page, line));
  }

  private lineView(page: Page, line: TextLine): LineView {
    const correction = correct(line, this.dictionary, this.settings.writer);
    const fixed = page.confirmed[line.id];
    const confirmed = fixed !== undefined;
    const noise = !confirmed && line.source !== "embedded" && line.source !== "typed" && line.confidence < this.settings.noiseLimit && !correction.changes.length;
    const weakest = Math.min(1, ...(line.chars ?? []).map((c) => c.conf));
    const known = correction.changes.length > 0 || this.dictionary.wordsFor(this.settings.writer).some((w) => squash(w) === squash(line.text));
    const doubtful = Boolean(line.other) || weakest < 0.75 || correction.suggestions.length > 0;
    return {
      page, line, correction, confirmed, noise,
      text: fixed ?? correction.text,
      needsCheck: !confirmed && !noise && line.source !== "embedded" && doubtful && !known,
    };
  }

  // ── 表 ──
  /** 使う線と、それが自動で決めたものか */
  tableOf(page: Page): Detected | null {
    if (!page.result) return null;
    const { noiseLimit } = this.settings;
    const key = `${noiseLimit}:${page.removed.join()}`;
    let hit = this.detected.get(page.result);
    if (hit?.key !== key) {
      const lines = page.result.lines.filter((l) => !page.removed.includes(l.id) && (l.source === "embedded" || l.confidence >= noiseLimit));
      hit = { key, found: detectTable(page, lines) };
      this.detected.set(page.result, hit);
    }
    return page.table ? { layout: page.table, confident: true } : hit!.found;
  }
  /** 表として扱う（表示・コピー・Excel に共通） */
  showsTable(page: Page): boolean { return page.asTable ?? this.tableOf(page)?.confident ?? false; }
  grid(page: Page): Grid | null {
    const t = this.tableOf(page);
    return t && buildGrid(page, t.layout, this.lines(page).filter((l) => !l.noise));
  }
  setTable(page: Page, table: TableLayout | null): void {
    page.table = table;
    this.bus.emit("results");
  }

  toCheck(): LineView[] { return this.pages.flatMap((p) => this.lines(p)).filter((v) => v.needsCheck); }

  confirm(page: Page, id: number, text: string | null): void {
    if (text === null) delete page.confirmed[id]; else page.confirmed[id] = text;
    this.bus.emit("results");
  }
}
