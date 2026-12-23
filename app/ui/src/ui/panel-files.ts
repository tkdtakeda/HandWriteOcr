import { h, icon } from "../core/dom.ts";
import { KEEP_LIMIT } from "../core/keeper.ts";
import { SAMPLES } from "../core/samples.ts";
import type { Page } from "../core/store.ts";
import { group, register, segmented, whenIdle } from "./panels.ts";

type Filter = "all" | "new" | "check" | "failed";
/** このページ数から、しぼり込みを出す */
const FILTER_FROM = 8;
const STATUS: Record<Page["status"], [string, string]> = {
  new: ["circle", "未読"], waiting: ["clock", "順番待ち"], running: ["spinner", "読み取り中"], done: ["circle-check", "読み取りずみ"], failed: ["circle-xmark", "失敗"],
};

register({
  id: "files", label: "ファイル", icon: "folder-open",
  badge: ({ store }) => (store.pages.length ? String(store.pages.length) : ""),
  mount(body, ctx) {
    const { store, actions } = ctx;
    const list = h("ul", { class: "pages" });
    const tools = h("div", { class: "row" });
    // ── しぼり込み。枚数が多いときだけ出す ──
    const filters = h("div", { class: "chips" });
    let filter: Filter = "all";
    const FILTERS: [Filter, string, (p: Page) => boolean][] = [
      ["all", "すべて", () => true], ["new", "未読", (p) => !p.result && p.status !== "failed"],
      ["check", "要確認", (p) => checks(p) > 0], ["failed", "失敗", (p) => p.status === "failed"],
    ];
    const checks = (p: Page) => (p.result ? store.lines(p).filter((l) => l.needsCheck).length : 0);

    const render = () => {
      const busy = Boolean(store.job || store.loading);
      const counts = FILTERS.map(([id, label, match]) => ({ id, label, match, n: store.pages.filter(match).length }));
      const now = counts.find((c) => c.id === filter && c.n) ?? counts[0]!;
      filters.hidden = store.pages.length < FILTER_FROM;
      filters.replaceChildren(...counts.filter((c) => c.n || c.id === "all").map((c) => h("button", { class: "chip", "aria-pressed": String(c === now), onclick: () => { filter = c.id; render(); } }, `${c.label} ${c.n}`)));
      list.replaceChildren(...store.pages.filter(filters.hidden ? () => true : now.match).map((p) => {
        const [name, label] = STATUS[p.status];
        const check = checks(p);
        return h("li", { class: `page is-${p.status}${p.key === store.currentKey ? " is-current" : ""}` },
          h("button", { class: "page__open", "aria-current": p.key === store.currentKey ? "true" : undefined, onclick: () => store.show(p.key) },
            h("b", { title: p.name }, p.name, p.pageCount > 1 ? `　${p.index + 1}/${p.pageCount}` : ""),
            h("span", { class: "muted" }, icon(name, p.status === "running" ? "fa-spin" : ""), store.isStale(p) ? "設定が変わりました" : label, check ? `・要確認 ${check}` : "", p.restored ? "・前回の続き" : "", p.isSample ? "・サンプル" : "")),
          p.index === 0 ? h("button", { class: "icon-button", title: "一覧から外す（元のファイルは消えません）", "aria-label": `${p.name} を一覧から外す`, disabled: busy, onclick: () => actions.removeDocument(p) }, icon("xmark")) : null);
      }));
      tools.replaceChildren(
        h("button", { class: "button button--small", onclick: ctx.pickFiles }, icon("plus"), "追加"),
        h("button", { class: "button button--small", title: "フォルダーの中の写真と PDF をまとめて読み込みます", onclick: ctx.pickFolder }, icon("folder-plus"), "フォルダー"),
        ...(store.pages.length ? [h("button", { class: "button button--small button--quiet", disabled: busy, onclick: () => actions.clearAll() }, "すべて外す")] : []));
      if (!store.pages.length) list.replaceChildren(h("li", { class: "note" }, "まだファイルを読み込んでいません"));
    };
    body.append(group("読み込んだページ", tools, filters, list));

    // ── 前回の続き ──
    const { keeper, notify } = ctx;
    const keep = segmented("結果と修正を残すか", [
      { value: "on", label: "残す", note: "同じファイルを開くと、読み取り結果と修正が戻ります。残すのは文字だけで、画像は残しません。保存先はこの PC の中です。" },
      { value: "off", label: "残さない", note: "アプリを閉じると、読み取り結果と修正は消えます。" },
    ], () => (store.settings.keepResults ? "on" : "off"), (v) => { store.set({ keepResults: v === "on" }); void keeper.flush(); });
    const kept = h("p", { class: "note" });
    const forget = h("button", { class: "button button--small button--quiet", onclick: async () => {
      const n = keeper.count;
      const undo = await keeper.clear();
      notify({ kind: "info", text: `残してあった ${n} ページ分の結果を消しました`, action: { label: "元に戻す", run: () => void undo() } });
    } }, "残した結果を消す");
    const renderKept = () => {
      keep.sync();
      kept.textContent = keeper.problem ? `結果を残せませんでした：${keeper.problem}` : `${keeper.count} ページ分を残しています（最大 ${KEEP_LIMIT} ページ。古いものから消えます）`;
      forget.hidden = !keeper.count;
    };
    body.append(group("前回の続き", keep.el, kept, forget));
    store.bus.on(["kept", "settings"], renderKept);
    renderKept();
    store.bus.on(["pages", "results", "job", "settings", "regions"], whenIdle(render));
    render();
  },
});

export const samplesPanel = (): void => register({
  id: "samples", label: "サンプル", icon: "flask",
  mount(body, { store, actions }) {
    const groups = Object.groupBy(SAMPLES, (s) => s.group);
    const clear = h("button", { class: "button", onclick: () => actions.clearSamples() }, icon("broom"), "サンプルだけを消す");
    const why = h("p", { class: "note" });
    body.append(
      ...Object.entries(groups).map(([title, items]) => group(title, ...items!.map((s) =>
        h("button", { class: "sample", onclick: () => void actions.openSamples([s.file]) }, h("b", {}, s.title), h("span", { class: "muted" }, s.about))))),
      group("まとめて", h("div", { class: "row" }, h("button", { class: "button", onclick: () => void actions.openSamples(SAMPLES.map((s) => s.file)) }, icon("layer-group"), "すべて読み込む"), clear), why));
    const render = () => {
      const n = store.pages.filter((p) => p.isSample).length;
      clear.disabled = !n;
      why.textContent = n ? `${n} ページのサンプルを読み込んでいます。消しても、自分で読み込んだファイルは残ります` : "読み込んだサンプルはありません";
    };
    store.bus.on("pages", render);
    render();
  },
});
