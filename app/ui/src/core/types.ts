// Rust 側（crates/ocr-core/src/types.rs）と同じ形のデータ

export interface Rect { x: number; y: number; w: number; h: number }
/** 読む範囲。名前を付けると、出力で 1 つの項目になる */
export interface Region extends Rect { name?: string }
/** typed は、空いている欄に利用者が入れた文字 */
export type TextSource = "embedded" | "printed" | "handwriting" | "typed";
export type DeviceChoice = "auto" | "gpu" | "cpu";
export type EngineMode = "compare" | "fast" | "printed";
export type Quality = "standard" | "high";
export type Direction = "auto" | "horizontal" | "vertical";
export type EmbeddedMode = "auto" | "always" | "never";

export interface CharResult { ch: string; conf: number; alt?: string[] }
export interface TextLine {
  id: number;
  text: string;
  confidence: number;
  source: TextSource;
  rect: Rect;
  quad: [number, number][];
  chars?: CharResult[];
  other?: { text: string; confidence: number; source: TextSource };
}
export interface Metrics {
  modelLoadMs: number; prepareMs: number; embeddedMs: number; detectMs: number;
  printedMs: number; handwritingMs: number; totalMs: number;
  pageWidth: number; pageHeight: number; areaRatio: number; regionCount: number;
  lineCount: number; embeddedLines: number; handwritingLines: number; detectSize: number;
  device: string; deviceNote: string | null;
}
export interface PageResult { lines: TextLine[]; metrics: Metrics; notes: string[] }
export interface OcrOptions {
  device: DeviceChoice; engine: EngineMode; quality: Quality; embedded: EmbeddedMode;
  detectSize: number; regions: Rect[]; direction: Direction;
}
export interface Progress { stage: string; done: number; total: number }
export interface Benchmark {
  gpuNames: string[]; cpuMs: number; gpuMs: number | null; gpuError: string | null; fastest: DeviceChoice;
}
export interface Status { version: string; gpuNames: string[]; cpuCores: number; benchmark: Benchmark | null }
export interface PageInfo { width: number; height: number }
export interface Opened { id: number; isPdf: boolean; pages: PageInfo[] }
