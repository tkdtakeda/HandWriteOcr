import { h } from "../core/dom.ts";
import { pageTitle } from "../output/formats.ts";
import { countWords, searchLines } from "../reading/search.ts";
import { group, register } from "./panels.ts";
import { collect } from "./results.ts";

/** 一度に並べる件数。多すぎると目で追えず、表示も遅くなる */
const MAX_HITS = 100;

register({
  id: "search", label: "さがす", icon: "magnifying-glass",
  mount(body, ctx) {
    const { store } = ctx;
    const input = h("input", { class: "field", type: "search", placeholder: "例 汚れ", "aria-label": "読み取った文字から探す" });
    const found = h("p", { class: "count", role: "status" });
    const hits = h("ul", { class: "hits" });
    const words = h("div", { class: "chips" });
    const note = h("p", { class: "note" });

    const render = () => {
      const pages = collect(ctx, store.pages);
      const query = input.value.trim();
      const list = pages.flatMap((p) => searchLines(p.lines, query));
      const inPages = new Set(list.map((v) => v.page)).size;
      found.textContent = query ? `${inPages} ページ・${list.length} 行${list.length > MAX_HITS ? `（先頭の ${MAX_HITS} 行を表示）` : ""}` : "";
      hits.replaceChildren(...list.slice(0, MAX_HITS).map((v) => h("li", {},
        h("button", { class: "hit", "aria-current": store.current === v.page && store.selectedLine === v.line.id ? "true" : undefined, onclick: () => { store.onlyCheck = false; store.show(v.page.key); store.select(v.line.id); } },
          h("b", {}, v.text), h("span", { class: "muted" }, pageTitle(v.page), v.needsCheck ? "・要確認" : "")))));

      const counts = countWords(pages, store.dictionary.wordsFor(store.settings.writer));
      words.replaceChildren(...counts.map((c) => h("button", { class: "chip", "aria-pressed": String(c.word === query), onclick: () => { input.value = c.word === query ? "" : c.word; render(); } }, `${c.word} ${c.pages}`)));
      const unread = store.pages.filter((p) => !p.result).length;
      note.textContent = !pages.length ? "読み取ると、ここに集計が出ます"
        : `${counts.length ? "数字は、その語が出てくるページ数です" : "「よく書く語」は見つかっていません（0 件）"}${unread ? `。未読の ${unread} ページは含みません` : ""}`;
    };
    input.addEventListener("focus", () => input.select());
    input.addEventListener("input", render);
    // Enter で最初の結果へ
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); hits.querySelector("button")?.click(); } });

    body.append(group("全ページから探す", input, found, hits), group("よく書く語の数", words, note));
    store.bus.on(["results", "pages", "line", "settings", "dictionary"], render);
    render();
  },
});
