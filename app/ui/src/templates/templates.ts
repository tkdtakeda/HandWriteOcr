// 様式：読む範囲・項目名・表の線・読み方をまとめて名前を付け、同じ形の書類に使い回す。

import { load, save, type Settings } from "../core/settings.ts";
import type { Page } from "../core/store.ts";
import type { Region } from "../core/types.ts";
import type { TableLayout } from "../table/layout.ts";

type Reading = Pick<Settings, "engine" | "quality" | "embedded" | "detectSize" | "direction" | "regionMode" | "whiteTolerance">;
export interface Template {
  name: string;
  /** 幅・高さを 1 とした割合。大きさの違う画像にも当てはまる */
  regions: Region[];
  table: TableLayout | null;
  reading: Reading;
}

const scale = (r: Region, w: number, h: number): Region => ({ ...r, x: r.x * w, y: r.y * h, w: r.w * w, h: r.h * h });

export function capture(name: string, page: Page, table: TableLayout | null, s: Settings): Template {
  const { engine, quality, embedded, detectSize, direction, regionMode, whiteTolerance } = s;
  return {
    name, table: structuredClone(table), reading: { engine, quality, embedded, detectSize, direction, regionMode, whiteTolerance },
    regions: regionMode === "manual" ? page.regions.map((r) => scale(r, 1 / page.width, 1 / page.height)) : [],
  };
}

/** ページに当てはめる中身。読み方の設定は呼び出し側で変える */
export const fit = (t: Template, page: Pick<Page, "width" | "height">): Pick<Page, "regions" | "regionKey" | "table" | "asTable"> => ({
  regions: t.regions.map((r) => scale(r, page.width, page.height)), regionKey: "", table: structuredClone(t.table), asTable: t.table ? true : null,
});

const MODE = { all: "全体", white: "白地だけ", manual: "" };
export function describe(t: Template): string {
  const names = t.regions.flatMap((r) => (r.name ? [r.name] : []));
  return [
    t.regions.length ? `範囲 ${t.regions.length} か所` : MODE[t.reading.regionMode],
    names.length ? `項目 ${names.join("・")}` : "",
    t.table ? `表 ${t.table.rows.length - 1} 行 ${t.table.cols.length - 1} 列` : "",
  ].filter(Boolean).join("／");
}

const isNumbers = (v: unknown): v is number[] => Array.isArray(v) && v.length >= 2 && v.every((n) => Number.isFinite(n));
/** 受け取ったファイルの中身を確かめる。1 つでもおかしければ、全体を受け付けない */
export function parseTemplates(text: string): Template[] {
  const data = JSON.parse(text) as { templates?: Template[] };
  const ok = Array.isArray(data.templates) && data.templates.length > 0 && data.templates.every((t) =>
    typeof t?.name === "string" && t.name && Array.isArray(t.regions) && t.regions.every((r) => [r.x, r.y, r.w, r.h].every(Number.isFinite)) &&
    ["all", "white", "manual"].includes(t.reading?.regionMode) && ["compare", "fast", "printed"].includes(t.reading.engine) && ["standard", "high"].includes(t.reading.quality) &&
    ["auto", "always", "never"].includes(t.reading.embedded) && ["auto", "horizontal", "vertical"].includes(t.reading.direction) && Number.isFinite(t.reading.detectSize) && Number.isFinite(t.reading.whiteTolerance) &&
    (t.table === null || (isNumbers(t.table?.cols) && isNumbers(t.table.rows) && Number.isFinite(t.table.angle))));
  if (!ok) throw new Error("様式のファイルではありません");
  return data.templates!;
}

export class Templates {
  items: Template[] = load<Template[]>("templates", []);
  private readonly onChange: () => void;
  constructor(onChange: () => void) { this.onChange = onChange; }

  replace(items: Template[]): void { this.items = items; save("templates", items); this.onChange(); }
  /** 同じ名前があれば置き換える */
  put(...added: Template[]): void {
    const names = new Set(added.map((t) => t.name));
    this.replace([...this.items.filter((t) => !names.has(t.name)), ...added]);
  }
  remove(name: string): void { this.replace(this.items.filter((t) => t.name !== name)); }
  find(name: string): Template | null { return this.items.find((t) => t.name === name) ?? null; }
  toJson(): string { return JSON.stringify({ app: "HandWriteOcr", kind: "templates", version: 1, templates: this.items }, null, 1); }
}
