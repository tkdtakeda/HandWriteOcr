import type { Backend } from "../backend/backend.ts";
import type { Keeper } from "../core/keeper.ts";
import type { Actions } from "../core/actions.ts";
import type { Store } from "../core/store.ts";
import type { History } from "../metrics/history.ts";
import type { Templates } from "../templates/templates.ts";
import type { Notify } from "./toast.ts";

/** 画面の部品に渡すもの一式 */
export interface Context {
  store: Store;
  actions: Actions;
  backend: Backend;
  history: History;
  keeper: Keeper;
  templates: Templates;
  notify: Notify;
  /** ファイル選択の窓を開く */
  pickFiles: () => void;
  /** フォルダー選択の窓を開く */
  pickFolder: () => void;
  /** 選んだ行の入力欄へ移る */
  focusLine: () => void;
}
