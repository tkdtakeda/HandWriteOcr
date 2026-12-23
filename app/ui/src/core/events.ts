// 部品どうしをつなぐ通知。部品は互いを直接知らず、この名前だけを知る

export interface Events {
  /** ページの追加・削除・状態の変化 */
  pages: void;
  /** 表示中のページが変わった、または絵が変わった */
  view: void;
  /** 読む範囲が変わった */
  regions: void;
  /** 読み取り結果や修正が変わった */
  results: void;
  /** 選んでいる行が変わった */
  line: void;
  settings: void;
  dictionary: void;
  job: void;
  history: void;
  status: void;
  /** 残してある前回の結果の数や状態が変わった */
  kept: void;
  /** 保存した様式が変わった */
  templates: void;
  /** 項目の決まりが変わった */
  fields: void;
}

type Handler<K extends keyof Events> = (payload: Events[K]) => void;

export class EventBus {
  private readonly handlers = new Map<keyof Events, Set<Handler<never>>>();

  on<K extends keyof Events>(names: K | K[], fn: Handler<K>): void {
    for (const n of Array.isArray(names) ? names : [names]) {
      if (!this.handlers.has(n)) this.handlers.set(n, new Set());
      this.handlers.get(n)!.add(fn as Handler<never>);
    }
  }
  emit<K extends keyof Events>(...[name, payload]: Events[K] extends void ? [K] : [K, Events[K]]): void {
    this.handlers.get(name)?.forEach((fn) => (fn as (p: unknown) => void)(payload));
  }
}
