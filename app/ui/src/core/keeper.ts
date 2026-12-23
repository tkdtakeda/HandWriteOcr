// 読み取り結果と修正をこの PC に残し、同じファイルを開いたときに続きから始められるようにする。
// 画像そのものは残さない。ファイルは名前ではなく中身で見分ける。

import type { Page, Store } from "./store.ts";
import type { Rect, TextLine } from "./types.ts";

export type Saved = Pick<Page, "turns" | "width" | "height" | "regions" | "regionKey" | "result" | "resultKey" | "confirmed" | "removed" | "added" | "table" | "asTable">;

/** 画像にする細かさが前の版と違うときは、位置を今の大きさに合わせる。表の線は割合なので変わらない */
export function rescale(s: Saved, width: number, height: number): Saved {
  if (s.width === width && s.height === height) return s;
  const [kx, ky] = [width / s.width, height / s.height];
  const rect = <T extends Rect>(r: T): T => ({ ...r, x: r.x * kx, y: r.y * ky, w: r.w * kx, h: r.h * ky });
  const line = (l: TextLine): TextLine => ({ ...l, rect: rect(l.rect), quad: l.quad.map(([x, y]) => [x! * kx, y! * ky]) as TextLine["quad"] });
  return { ...s, width, height, regions: s.regions.map(rect), result: s.result && { ...s.result, lines: s.result.lines.map(line) }, added: s.added.map(line) };
}
export interface SavedRecord { key: string; at: number; data: Saved }
export interface RecordStore {
  get(key: string): Promise<SavedRecord | null>;
  put(record: SavedRecord): Promise<void>;
  remove(keys: string[]): Promise<void>;
  /** 古い順 */
  keys(): Promise<string[]>;
  all(): Promise<SavedRecord[]>;
}

/** 残すページ数の上限。古いものから消える */
export const KEEP_LIMIT = 1000;
const SAVE_DELAY = 150;

export async function fileHash(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const keyOf = (hash: string, index: number) => `${hash}:${index}`;

export class Keeper {
  /** 残せなくなった理由。空なら正常 */
  problem = "";
  count = 0;
  private readonly written = new Map<string, string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly store: Store;
  private readonly records: RecordStore;

  constructor(store: Store, records: RecordStore) {
    this.store = store; this.records = records;
    store.bus.on(["results", "regions"], () => { clearTimeout(this.timer); this.timer = setTimeout(() => void this.flush(), SAVE_DELAY); });
    void this.guard(() => this.recount());
  }

  async find(hash: string, pageCount: number): Promise<(Saved | null)[]> {
    const none = Array.from({ length: pageCount }, () => null);
    if (!hash || !this.store.settings.keepResults) return none;
    return (await this.guard(() => Promise.all(none.map(async (_, i) => (await this.records.get(keyOf(hash, i)))?.data ?? null)))) ?? none;
  }

  /** 変わったページだけを書く */
  async flush(): Promise<void> {
    if (!this.store.settings.keepResults) return;
    await this.guard(async () => {
      let wrote = false;
      for (const p of this.store.pages) {
        if (!p.fileHash || !p.result || p.isSample) continue;
        const { turns, width, height, regions, regionKey, result, resultKey, confirmed, removed, added, table, asTable } = p;
        const key = keyOf(p.fileHash, p.index);
        const data = { turns, width, height, regions, regionKey, result, resultKey, confirmed, removed, added, table, asTable };
        const text = JSON.stringify(data);
        if (this.written.get(key) === text) continue;
        await this.records.put({ key, at: Date.now(), data });
        this.written.set(key, text);
        wrote = true;
      }
      if (!wrote) return;
      const keys = await this.records.keys();
      if (keys.length > KEEP_LIMIT) await this.records.remove(keys.slice(0, keys.length - KEEP_LIMIT));
      await this.recount();
    });
  }

  async forget(pages: Page[]): Promise<void> {
    await this.guard(async () => { await this.drop(pages.map((p) => keyOf(p.fileHash, p.index))); });
  }

  /** すべて消し、元に戻すための関数を返す */
  async clear(): Promise<() => Promise<void>> {
    const old = (await this.guard(() => this.records.all())) ?? [];
    await this.guard(() => this.drop(old.map((r) => r.key)));
    return async () => { await this.guard(async () => { for (const r of old) await this.records.put(r); await this.recount(); }); };
  }

  private async drop(keys: string[]): Promise<void> {
    await this.records.remove(keys);
    // 「書いた」記憶は残す。消した直後に、開いているページが自動で書き戻されるのを防ぐ
    await this.recount();
  }
  private async recount(): Promise<void> {
    this.count = (await this.records.keys()).length;
    this.store.bus.emit("kept");
  }
  /** 残せない環境でも、読み取りそのものは続けられるようにする */
  private async guard<T>(run: () => Promise<T>): Promise<T | null> {
    try { const v = await run(); this.problem = ""; return v; }
    catch (e) { this.problem = e instanceof Error ? e.message : String(e); this.store.bus.emit("kept"); return null; }
  }
}

/** ブラウザ部品（WebView2）のデータベースに残す */
export class IndexedDbRecords implements RecordStore {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    return (this.db ??= new Promise((done, fail) => {
      const r = indexedDB.open("hwocr", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("pages", { keyPath: "key" }).createIndex("at", "at");
      r.onsuccess = () => done(r.result);
      r.onerror = () => fail(r.error);
    }));
  }
  private async run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
    const tx = (await this.open()).transaction("pages", mode);
    const request = work(tx.objectStore("pages"));
    return new Promise((done, fail) => {
      tx.oncomplete = () => done((request ? request.result : undefined) as T);
      tx.onerror = tx.onabort = () => fail(tx.error);
    });
  }
  get = async (key: string) => (await this.run<SavedRecord | undefined>("readonly", (s) => s.get(key))) ?? null;
  put = async (record: SavedRecord) => { await this.run("readwrite", (s) => s.put(record)); };
  remove = async (keys: string[]) => { await this.run("readwrite", (s) => { for (const k of keys) s.delete(k); }); };
  keys = async () => (await this.run("readonly", (s) => s.index("at").getAllKeys())) as string[];
  all = () => this.run<SavedRecord[]>("readonly", (s) => s.getAll());
}
