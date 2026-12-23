import "@fortawesome/fontawesome-free/css/fontawesome.css";
import "@fortawesome/fontawesome-free/css/solid.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/parts.css";
import "./styles/viewer.css";
import "./styles/results.css";

import { isTauri } from "@tauri-apps/api/core";
import type { Backend } from "./backend/backend.ts";
import { DemoBackend } from "./backend/demo.ts";
import { PooledBackend } from "./backend/pooled.ts";
import { TauriBackend } from "./backend/tauri.ts";
import { Actions } from "./core/actions.ts";
import { h, icon } from "./core/dom.ts";
import { IndexedDbRecords, Keeper } from "./core/keeper.ts";
import { fromDrop, fromList } from "./core/intake.ts";
import { Store } from "./core/store.ts";
import { History } from "./metrics/history.ts";
import { Templates } from "./templates/templates.ts";
import type { Context } from "./ui/context.ts";
import { createManual } from "./ui/manual.ts";
import "./ui/panel-files.ts";
import "./ui/panel-reading.ts";
import "./ui/panel-dictionary.ts";
import "./ui/panel-templates.ts";
import "./ui/panel-fields.ts";
import "./ui/panel-naming.ts";
import "./ui/panel-search.ts";
import "./ui/panel-timing.ts";
import { samplesPanel } from "./ui/panel-files.ts";
import { settingsPanel } from "./ui/panel-settings.ts";
import { createPanels } from "./ui/panels.ts";
import { createResults } from "./ui/results.ts";
import { createToasts } from "./ui/toast.ts";
import { createTopbar } from "./ui/topbar.ts";
import { createViewer } from "./ui/viewer.ts";

const byId = (id: string): HTMLElement => document.getElementById(id)!;

const backend: Backend = new PooledBackend(isTauri() ? new TauriBackend() : new DemoBackend());
const store = new Store();
const history = new History(() => store.bus.emit("history"));
const notify = createToasts(byId("toasts"));
const keeper = new Keeper(store, new IndexedDbRecords());
const templates = new Templates(() => store.bus.emit("templates"));
const actions = new Actions(store, backend, history, keeper, templates, notify);

// ── ファイルの入口（選択・ドロップ・貼り付け） ──
const picker = h("input", { type: "file", multiple: true, hidden: true, accept: "image/png,image/jpeg,image/bmp,image/gif,image/tiff,image/webp,application/pdf,.pdf,.tif,.tiff" });
const folderPicker = h("input", { type: "file", webkitdirectory: true, hidden: true, "aria-label": "フォルダー" });
for (const p of [picker, folderPicker]) p.addEventListener("change", () => {
  const intake = fromList(p.files ?? []);
  p.value = "";
  void actions.openFiles(intake);
});
document.body.append(picker, folderPicker);

const dropHint = h("div", { class: "drop-hint", hidden: true }, icon("file-arrow-down"), h("b", {}, "ここで離すと読み込みます"));
document.body.append(dropHint);
let dragDepth = 0;
const hasFiles = (e: DragEvent): boolean => Boolean(e.dataTransfer?.types.includes("Files"));
window.addEventListener("dragenter", (e) => { if (hasFiles(e)) { dragDepth++; dropHint.hidden = false; } });
window.addEventListener("dragleave", (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; dropHint.hidden = true; } });
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropHint.hidden = true;
  if (e.dataTransfer) void fromDrop(e.dataTransfer).then((i) => actions.openFiles(i)).catch((x: unknown) => notify({ kind: "error", text: "落とされたものを読み取れませんでした", detail: String(x) }));
});
window.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files ?? [])];
  if (!files.length) return; // 文字の貼り付けは入力欄に任せる
  e.preventDefault();
  void actions.openFiles(fromList(files));
});
window.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === "o") { e.preventDefault(); picker.click(); }
});

// ── 画面の組み立て ──
samplesPanel();
settingsPanel();
const context: Context = { store, actions, backend, history, keeper, templates, notify, pickFiles: () => picker.click(), pickFolder: () => folderPicker.click(), focusLine: () => {} };
createTopbar(byId("topbar"), context);
createPanels(byId("rail"), byId("side"), context, createManual());
createViewer(byId("viewer"), context);
createResults(byId("results"), context);

backend.status().then(
  (s) => { store.status = s; store.bus.emit("status"); },
  (e: unknown) => {
    store.statusError = String(e);
    store.bus.emit("status");
    notify({ kind: "error", text: "読み取りの準備ができませんでした", detail: String(e) });
  },
);
