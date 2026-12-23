import { Channel, invoke } from "@tauri-apps/api/core";
import type { OcrOptions, Progress } from "../core/types.ts";
import type { Backend } from "./backend.ts";

/** 配布版で使う本物の処理。Rust 側の commands.rs を呼ぶ */
export class TauriBackend implements Backend {
  readonly isDemo = false;
  status: Backend["status"] = () => invoke("status");
  benchmark: Backend["benchmark"] = () => invoke("run_benchmark");
  open: Backend["open"] = async (file) => invoke("open_document", new Uint8Array(await file.arrayBuffer()));
  openSample: Backend["openSample"] = async (file) => {
    const res = await fetch(`samples/${file}`);
    if (!res.ok) throw new Error("サンプルが見つかりません");
    return invoke("open_document", new Uint8Array(await res.arrayBuffer()));
  };
  close: Backend["close"] = (id) => invoke("close_document", { id });
  rotate: Backend["rotate"] = (id, page) => invoke("rotate_page", { id, page });
  image: Backend["image"] = async (id, page) => {
    const bytes = await invoke<ArrayBuffer>("page_image", { id, page });
    return URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
  };
  findWhite: Backend["findWhite"] = (id, page, tolerance) => invoke("find_white", { id, page, options: { tolerance } });
  recognize: Backend["recognize"] = (job, id, page, options: OcrOptions, onProgress) => {
    const progress = new Channel<Progress>();
    progress.onmessage = onProgress;
    return invoke("recognize", { job, id, page, options, progress });
  };
  cancel: Backend["cancel"] = (job) => invoke("cancel", { job });
  pickFolder: Backend["pickFolder"] = () => invoke("pick_folder");
  saveCopy: Backend["saveCopy"] = (id, page, name) => invoke("save_copy", { id, page, name });
  save: Backend["save"] = (name, data) =>
    // 中身はバイト列のまま渡す。見出しには英数字しか使えないので、名前は符号化する
    invoke("save_file", typeof data === "string" ? new TextEncoder().encode(data) : data, { headers: { "x-file-name": encodeURIComponent(name) } });
}
