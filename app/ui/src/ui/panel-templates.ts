import { h, icon } from "../core/dom.ts";
import { capture, describe, parseTemplates } from "../templates/templates.ts";
import { group, register } from "./panels.ts";

register({
  id: "templates", label: "様式", icon: "object-group",
  mount(body, ctx) {
    const { store, actions, templates, notify } = ctx;

    // ── 保存 ──
    const name = h("input", { class: "field", placeholder: "例 点検記録表", "aria-label": "様式の名前" });
    const what = h("p", { class: "note" });
    const now = () => (store.current ? capture(name.value.trim(), store.current, store.showsTable(store.current) ? store.tableOf(store.current)?.layout ?? null : null, store.settings) : null);
    const add = () => {
      const t = now();
      if (!t) { notify({ kind: "warn", text: "先にページを読み込んでください" }); return; }
      if (!t.name) { notify({ kind: "warn", text: "様式の名前を入れてください" }); name.focus(); return; }
      const before = templates.items;
      const replaced = templates.find(t.name);
      templates.put(t);
      name.value = "";
      notify({ kind: "success", text: `様式「${t.name}」を${replaced ? "置き換えました" : "保存しました"}`, action: { label: "元に戻す", run: () => templates.replace(before) } });
    };
    name.addEventListener("focus", () => name.select());
    name.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); add(); } });

    // ── 一覧 ──
    const list = h("ul", { class: "templates" });
    const render = () => {
      const t = now();
      what.textContent = t ? `今のページから保存する内容：${describe(t)}／読み方の設定` : "ページを読み込むと保存できます";
      const auto = store.settings.autoTemplate;
      list.replaceChildren(...templates.items.map((t) => h("li", {},
        h("b", {}, t.name), h("span", { class: "muted" }, describe(t)),
        h("div", { class: "row" },
          h("button", { class: "button button--small", disabled: !store.current || Boolean(store.job), onclick: () => actions.applyTemplate(t, [store.current!]) }, "このページ"),
          h("button", { class: "button button--small", disabled: store.pages.length < 2 || Boolean(store.job), onclick: () => actions.applyTemplate(t, store.pages) }, "全ページ"),
          h("button", { class: "icon-button", title: "この様式を消す", "aria-label": `様式「${t.name}」を消す`, onclick: () => {
            const before = templates.items;
            templates.remove(t.name);
            notify({ kind: "info", text: `様式「${t.name}」を消しました`, action: { label: "元に戻す", run: () => templates.replace(before) } });
          } }, icon("trash-can"))),
        h("label", { class: "inline-field" }, h("input", { type: "checkbox", checked: auto === t.name, onchange: () => store.set({ autoTemplate: auto === t.name ? "" : t.name }) }), "次から読み込むファイルに自動で使う"))));
      if (!templates.items.length) list.replaceChildren(h("li", { class: "note" }, "保存した様式はありません。範囲や表の線を決めてから保存してください"));
      save.disabled = !templates.items.length;
    };

    // ── 受け渡し ──
    const file = h("input", { type: "file", accept: ".json", hidden: true });
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      file.value = "";
      if (!f) return;
      try {
        const added = parseTemplates(await f.text());
        const before = templates.items;
        templates.put(...added);
        notify({ kind: "success", text: `様式を ${added.length} 件取り込みました`, action: { label: "元に戻す", run: () => templates.replace(before) } });
      } catch { notify({ kind: "error", text: `「${f.name}」は様式のファイルではありません` }); }
    });
    const save = h("button", { class: "button button--small", onclick: () => void actions.saveFile("様式.json", templates.toJson()) }, icon("file-export"), "書き出す");
    body.append(
      group("今の範囲と表を様式にする", name, h("div", { class: "row" }, h("button", { class: "button", onclick: add }, icon("floppy-disk"), "保存")), what),
      group("保存した様式", list),
      group("ほかの PC と共有", h("div", { class: "row" }, save, h("button", { class: "button button--small", onclick: () => file.click() }, icon("file-import"), "取り込む")), file));
    store.bus.on(["templates", "settings", "regions", "results", "view", "pages", "job"], render);
    render();
  },
});
