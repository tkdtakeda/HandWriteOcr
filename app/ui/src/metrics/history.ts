import { load, save, type Settings } from "../core/settings.ts";
import type { Metrics } from "../core/types.ts";

export interface HistoryEntry {
  at: string;
  name: string;
  page: number;
  metrics: Metrics;
  settings: Pick<Settings, "engine" | "quality" | "regionMode" | "detectSize" | "embedded">;
  outcome: "完了" | "失敗";
  error?: string;
}

/** 残す件数の上限。古いものから消える */
export const HISTORY_LIMIT = 300;

export class History {
  entries: HistoryEntry[] = load<HistoryEntry[]>("history", []);
  private readonly onChange: () => void;
  constructor(onChange: () => void) { this.onChange = onChange; }

  add(e: HistoryEntry): void {
    this.entries = [e, ...this.entries].slice(0, HISTORY_LIMIT);
    save("history", this.entries);
    this.onChange();
  }
  replace(entries: HistoryEntry[]): void {
    this.entries = entries;
    save("history", entries);
    this.onChange();
  }

  toCsv(): string {
    const head = ["日時", "ファイル", "ページ", "結果", "装置", "読み方", "モデル", "範囲", "文字さがしの細かさ(画素)", "合計(ミリ秒)", "準備", "埋め込み文字", "モデル読み込み", "文字さがし", "活字の読み取り", "手書きの読み取り", "行数", "手書きで読んだ行数", "読んだ面積(%)", "幅(画素)", "高さ(画素)"];
    const rows = this.entries.map(({ metrics: m, settings: s, ...e }) => [
      e.at, e.name, e.page, e.outcome, m.device, s.engine, s.quality, s.regionMode, m.detectSize,
      ...[m.totalMs, m.prepareMs, m.embeddedMs, m.modelLoadMs, m.detectMs, m.printedMs, m.handwritingMs].map((v) => Math.round(v)),
      m.lineCount, m.handwritingLines, Math.round(m.areaRatio * 100), m.pageWidth, m.pageHeight,
    ]);
    return toCsv([head, ...rows]);
  }
}

export function toCsv(rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    if (typeof v === "number") return String(v);
    // = などで始まる文字は Excel が数式として実行するため、先頭に ' を付けて文字として扱わせる
    const s = /^[=+\-@\t\r]/.test(v) && !/^[+-]?[\d.,]+$/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  // 先頭の BOM がないと、Excel が文字コードを取り違える
  return "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
