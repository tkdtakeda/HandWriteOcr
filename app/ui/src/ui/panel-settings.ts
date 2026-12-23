// 設定：表示の大きさと、設定をまとめてほかの PC に渡す機能。

import { mergeDictionary, mergeNamed, parseBundle, shared, toJson } from "../core/bundle.ts";
import { h, icon } from "../core/dom.ts";
import type { Density } from "../core/settings.ts";
import { group, register, segmented } from "./panels.ts";

export const settingsPanel = (): void => register({
  id: "display", label: "設定", icon: "gear",
  mount(body, { store, actions, templates, notify }) {
    const density = segmented<Density>("文字と余白", [
      { value: "compact", label: "コンパクト", note: "一度に多くの行を見たいとき。" },
      { value: "standard", label: "標準" },
      { value: "comfortable", label: "ゆったり", note: "読みやすさ・押しやすさを優先します。" },
    ], () => store.settings.density, (v) => store.set({ density: v }));

    // ── まとめて渡す ──
    const save = () => void actions.saveFile("文字読み取りの設定.json", toJson({ settings: shared(store.settings), dictionary: store.dictionary.data, templates: templates.items, fields: store.fieldRules }));
    const file = h("input", { type: "file", accept: ".json", hidden: true, "aria-label": "まとめた設定のファイル" });
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      file.value = "";
      if (!f) return;
      try {
        const b = parseBundle(await f.text());
        const before = { settings: shared(store.settings), dictionary: store.dictionary.snapshot(), templates: templates.items, fields: store.fieldRules };
        store.dictionary.restore(JSON.stringify(mergeDictionary(store.dictionary.data, b.dictionary)));
        templates.replace(mergeNamed(templates.items, b.templates));
        store.setFieldRules(mergeNamed(store.fieldRules, b.fields));
        store.set(b.settings);
        notify({
          kind: "success", text: `設定を取り込みました（読み替え ${b.dictionary.rules.length} 件・語 ${b.dictionary.words.length} 件・様式 ${b.templates.length} 件・項目 ${b.fields.length} 件・読み方）`,
          action: { label: "元に戻す", run: () => { store.dictionary.restore(before.dictionary); templates.replace(before.templates); store.setFieldRules(before.fields); store.set(before.settings); } },
        });
      } catch (e) { notify({ kind: "error", text: `「${f.name}」を取り込めませんでした`, detail: (e as Error).message }); }
    });
    body.append(
      group("文字と余白", density.el),
      group("設定をまとめてほかの PC へ",
        h("p", { class: "note" }, "読み替え（書き手の名前を含む）・よく書く語・様式・項目・名前の決め方・読み方を、1 つのファイルにします。写真と読み取り結果は含みません。"),
        h("div", { class: "row" },
          h("button", { class: "button", onclick: save }, icon("file-export"), "まとめて書き出す"),
          h("button", { class: "button", onclick: () => file.click() }, icon("file-import"), "取り込む"), file),
        h("p", { class: "note" }, "取り込むと、今の内容に足します。同じ名前の様式と項目、同じ読み替えは置き換わり、読み方は取り込んだものになります。")));
    const render = () => { density.sync(); document.documentElement.dataset.density = store.settings.density; };
    store.bus.on("settings", render);
    render();
  },
});
