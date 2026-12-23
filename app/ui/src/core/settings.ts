import type { DeviceChoice, Direction, EmbeddedMode, EngineMode, Quality } from "./types.ts";

export type RegionMode = "all" | "white" | "manual";
export type Density = "compact" | "standard" | "comfortable";

export interface Settings {
  device: DeviceChoice;
  engine: EngineMode;
  quality: Quality;
  embedded: EmbeddedMode;
  detectSize: number;
  direction: Direction;
  regionMode: RegionMode;
  /** 白とみなす幅（0〜1） */
  whiteTolerance: number;
  /** これより信頼度が低い行は「写真の汚れなどの可能性」として分ける */
  noiseLimit: number;
  writer: string;
  density: Density;
  /** 読み取り結果と修正をこの PC に残すか */
  keepResults: boolean;
  openPanel: string;
  /** 新しく読み込むファイルに使う様式の名前。空なら使わない */
  autoTemplate: string;
  /** ファイルに付ける名前の決め方。{項目名} が読み取った文字に変わる。空なら自動 */
  namingRule: string;
  /** 複数ページの PDF を 1 ページずつに分けて保存するか */
  namingSplit: boolean;
  namingTarget: "all" | "pdf" | "photo";
}

export const DEFAULTS: Settings = {
  device: "auto", engine: "compare", quality: "standard", embedded: "auto", detectSize: 1280, direction: "auto",
  regionMode: "all", whiteTolerance: 0.45, noiseLimit: 0.5, writer: "", density: "standard", keepResults: true, openPanel: "", autoTemplate: "", namingRule: "", namingSplit: false, namingTarget: "all",
};

const PREFIX = "hwocr.";

/** 保存できない環境（容量不足など）でも動作は続ける */
export function save(key: string, value: unknown): boolean {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); return true; } catch { return false; }
}
export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch { return fallback; }
}
