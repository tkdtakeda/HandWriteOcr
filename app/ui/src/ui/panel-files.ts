import { h, icon } from "../core/dom.ts";
import { SAMPLES } from "../core/samples.ts";
import type { Page } from "../core/store.ts";
import { group, register } from "./panels.ts";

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
    const render = () => {
      const busy = Boolean(store.job);
      list.replaceChildren(...store.pages.map((p) => {
        const [name, label] = STATUS[p.status];
        const check = p.result ? store.lines(p).filter((l) => l.needsCheck).length : 0;
        return h("li", { class: `page is-${p.status}${p.key === store.currentKey ? " is-current" : ""}` },
          h("button", { class: "page__open", "aria-current": p.key === store.currentKey ? "true" : undefined, onclick: () => store.show(p.key) },
            h("b", {}, p.name, p.pageCount > 1 ? `　${p.index + 1}/${p.pageCount}` : ""),
            h("span", { class: "muted" }, icon(name, p.status === "running" ? "fa-spin" : ""), store.isStale(p) ? "設定が変わりました" : label, check ? `・要確認 ${check}` : "", p.isSample ? "・サンプル" : "")),
          p.index === 0 ? h("button", { class: "icon-button", title: "一覧から外す（元のファイルは消えません）", "aria-label": `${p.name} を一覧から外す`, disabled: busy, onclick: () => actions.removeDocument(p) }, icon("xmark")) : null);
      }));
      tools.replaceChildren(
        h("button", { class: "button button--small", onclick: ctx.pickFiles }, icon("plus"), "追加"),
        ...(store.pages.length ? [h("button", { class: "button button--small button--quiet", disabled: busy, onclick: () => actions.clearAll() }, "すべて外す")] : []));
      if (!store.pages.length) list.replaceChildren(h("li", { class: "note" }, "まだファイルを読み込んでいません"));
    };
    body.append(group("読み込んだページ", list, tools));
    store.bus.on(["pages", "results", "job", "settings", "regions"], render);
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
