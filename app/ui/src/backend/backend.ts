import type { Benchmark, OcrOptions, Opened, PageInfo, PageResult, Progress, Rect, Status } from "../core/types.ts";

/** 画面が必要とする処理本体の機能。本番（Tauri）と見本（ブラウザ単体）で差し替える */
export interface Backend {
  readonly isDemo: boolean;
  status(): Promise<Status>;
  benchmark(): Promise<Benchmark>;
  open(file: File): Promise<Opened>;
  openSample(file: string): Promise<Opened>;
  close(id: number): Promise<void>;
  rotate(id: number, page: number): Promise<PageInfo>;
  /** ページの絵の URL。使い終えたら URL.revokeObjectURL で解放する */
  image(id: number, page: number): Promise<string>;
  findWhite(id: number, page: number, tolerance: number): Promise<Rect[]>;
  recognize(job: number, id: number, page: number, options: OcrOptions, onProgress: (p: Progress) => void): Promise<PageResult>;
  cancel(job: number): Promise<void>;
  /** 名前を付けたファイル の保存先を選ぶ。取りやめたら null */
  pickFolder(): Promise<string | null>;
  /** 選んだ保存先へファイルの写しを書く。page が null なら全ページ。戻り値は付いた名前 */
  saveCopy(id: number, page: number | null, name: string): Promise<string>;
  /** 保存した場所。取りやめたら null */
  save(name: string, data: string | Uint8Array<ArrayBuffer>): Promise<string | null>;
}
export const CANCELLED = "中止しました";
