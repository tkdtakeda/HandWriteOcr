import { h, icon } from "../core/dom.ts";
import { parseDictionary, type Rule } from "../reading/dictionary.ts";
import { frequentConfusions } from "../reading/learner.ts";
import { group, register } from "./panels.ts";

register({
  id: "dictionary", label: "読み替え", icon: "spell-check",
  mount(body, ctx) {
    const { store, actions, notify } = ctx;
    const dict = store.dictionary;
    const writer = () => store.settings.writer;
    const who = (w: string) => w || "共通";

    /** 取り消せる変更として行う */
    const undoable = (text: string, run: () => void) => {
      const snapshot = dict.snapshot();
      run();
      notify({ kind: "success", text, action: { label: "元に戻す", run: () => dict.restore(snapshot) } });
    };
    /** Enter で確定する 1 行の入力欄 */
    const field = (placeholder: string, label: string, enter: () => void) => {
      const el = h("input", { class: "field", placeholder, "aria-label": label });
      el.addEventListener("focus", () => el.select());
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); enter(); } });
      return el;
    };

    // ── 書き手 ──
    const writers = h("div", { class: "chips" });
    const addWriter = () => {
      const name = newWriter.value.trim();
      if (!name) return;
      dict.addWriter(name);
      newWriter.value = "";
      store.set({ writer: name });
    };
    const newWriter = field("名前を入れて Enter", "書き手を追加", addWriter);

    // ── 規則 ──
    const rules = h("ul", { class: "rules" });
    const frequent = h("div");
    const addRule = () => {
      const added = dict.addRule({ writer: writer(), from: from.value.trim(), to: to.value.trim(), kind: "part" });
      if (added) { from.value = to.value = ""; from.focus(); }
      else notify({ kind: "warn", text: from.value.trim() ? "同じ規則があるか、前後が同じ文字です" : "読み替える前の文字を入れてください" });
    };
    const from = field("例 丸", "読み替える前", () => to.focus());
    const to = field("例 れ", "読み替えた後", addRule);

    // ── よく書く語 ──
    const words = h("div", { class: "chips" });
    const addWord = () => {
      const text = word.value.trim();
      if (dict.addWord(text, writer())) { word.value = ""; word.focus(); }
      else notify({ kind: "warn", text: text.length < 2 ? "2 文字以上で入れてください（1 文字だと誤って読み替えやすいため）" : "すでに登録されています" });
    };
    const word = field("例 シール剥がれ", "よく書く語を追加", addWord);

    // ── 受け渡し ──
    const file = h("input", { type: "file", accept: ".json", hidden: true });
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      file.value = "";
      if (!f) return;
      try {
        const data = parseDictionary(await f.text());
        undoable(`辞書を読み込みました（規則 ${data.rules.length} 件・語 ${data.words.length} 件）`, () => dict.restore(JSON.stringify(data)));
        store.set({ writer: "" });
      } catch (e) { notify({ kind: "error", text: (e as Error).message }); }
    });

    const target = h("p", { class: "count" });
    body.append(
      group("書き手", h("p", { class: "note" }, "癖は書き手ごとに覚えます。「共通」は全員に使います。"), writers, newWriter),
      group("よく書く語", h("p", { class: "note" }, "似た読み取り結果を、この語に寄せます。"), target, word, words),
      group("覚えた読み替え", h("p", { class: "note" }, "結果の欄で文字を直すと、自動でここに加わります。"), frequent, h("div", { class: "pair" }, from, icon("arrow-right"), to,
        h("button", { class: "icon-button", title: "追加", "aria-label": "読み替えを追加", onclick: addRule }, icon("plus"))), rules),
      group("ほかの PC と共有", h("div", { class: "row" },
        h("button", { class: "button", onclick: () => void actions.saveFile("読み替え辞書.json", JSON.stringify(dict.data, null, 2)) }, icon("file-export"), "書き出す"),
        h("button", { class: "button", onclick: () => file.click() }, icon("file-import"), "読み込む"), file)));

    const ruleRow = (r: Rule) => h("li", {},
      h("span", {}, r.from, " ", icon("arrow-right"), " ", h("b", {}, r.to || "（消す）")),
      h("span", { class: "muted" }, `${who(r.writer)}・${r.kind === "whole" ? "行全体" : "途中も"}`),
      h("button", { class: "icon-button", title: "外す", "aria-label": `${r.from} の読み替えを外す`, onclick: () => undoable(`「${r.from}→${r.to}」を外しました`, () => dict.removeRule(r.id)) }, icon("xmark")));

    const render = () => {
      const current = writer();
      writers.replaceChildren(...["", ...dict.data.writers].map((w) => h("button", { class: "chip", "aria-pressed": String(w === current), onclick: () => store.set({ writer: w }) }, who(w))));
      target.textContent = `追加先：${who(current)}`;
      words.replaceChildren(...dict.data.words.filter((w) => w.writer === "" || w.writer === current).map((w) =>
        h("span", { class: "chip chip--static", title: who(w.writer) }, w.word,
          h("button", { class: "chip__remove", "aria-label": `${w.word} を外す`, onclick: () => undoable(`「${w.word}」を外しました`, () => dict.removeWord(w.word, w.writer)) }, icon("xmark")))));
      const list = dict.rulesFor(current);
      rules.replaceChildren(...(list.length ? list.map(ruleRow) : [h("li", { class: "note" }, "まだありません")]));
      frequent.replaceChildren(...frequentConfusions(dict, current).slice(0, 5).map((c) =>
        h("div", { class: "suggest" }, h("span", {}, icon("lightbulb"), `「${c.from}→${c.to}」を ${c.count} 回直しています`),
          h("button", { class: "link", onclick: () => undoable(`「${c.from}→${c.to}」を常に読み替えます`, () => { dict.addRule({ writer: current, from: c.from, to: c.to, kind: "part" }); }) }, "常に読み替える"))));
    };
    store.bus.on(["dictionary", "settings"], render);
    render();
  },
});
