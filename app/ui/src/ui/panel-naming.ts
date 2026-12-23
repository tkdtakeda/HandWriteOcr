// 名付け：読み取った文字を名前にして、PDF と写真の写しをまとめて保存する。

import { h, icon } from "../core/dom.ts";
import { fieldsOf } from "../output/fields.ts";
import { defaultRule, duplicates, parts, planNames, safeName, type NamedFile, type Target } from "../output/naming.ts";
import { group, register, segmented, whenIdle } from "./panels.ts";

/** 一度に並べる件数。多すぎると目で追えず、表示も遅くなる。保存は全件が対象 */
const MAX_ROWS = 100;

register({
  id: "naming", label: "名付け", icon: "file-signature",
  mount(body, ctx) {
    const { store, actions } = ctx;
    /** 手で直した名前 */
    const edited = new Map<string, string>();
    let saving: { done: number; total: number } | null = null;

    // ── 名前の決め方 ──
    const rule = h("input", { class: "field", "aria-label": "名前の決め方", spellcheck: false });
    const chips = h("div", { class: "chips" });
    const setRule = (v: string) => store.set({ namingRule: v });
    const put = (part: string) => {
      const [a, b] = [rule.selectionStart ?? rule.value.length, rule.selectionEnd ?? rule.value.length];
      rule.value = `${rule.value.slice(0, a)}{${part}}${rule.value.slice(b)}`;
      rule.setSelectionRange(a + part.length + 2, a + part.length + 2);
      setRule(rule.value);
    };
    rule.addEventListener("input", () => setRule(rule.value));
    const unit = segmented<number>("保存の単位", [
      { value: 0, label: "ファイルごと", note: "複数ページの PDF も、1 つのまま名前を付けます。" },
      { value: 1, label: "1 ページずつ", note: "複数ページの PDF を 1 ページずつに分け、それぞれに名前を付けます。" },
    ], () => Number(store.settings.namingSplit), (v) => store.set({ namingSplit: v === 1 }));

    const target = segmented<Target>("対象", [{ value: "all", label: "両方" }, { value: "pdf", label: "PDF だけ" }, { value: "photo", label: "写真だけ" }], () => store.settings.namingTarget, (v) => store.set({ namingTarget: v }));

    // ── 一覧 ──
    const summary = h("p", { class: "count", role: "status" });
    const list = h("ul", { class: "naming" });
    const save = h("button", { class: "button", onclick: () => void run() });
    const note = h("p", { class: "note" }, "元のファイルは変えずに、新しい名前の写しを保存します。同じ名前があれば (2) のように番号を足します。");

    /** 両方あるときだけ、対象を選べるようにする */
    const mixed = () => new Set(store.pages.map((p) => p.isPdf)).size > 1;
    const targets = () => store.pages.filter((p) => !mixed() || store.settings.namingTarget === "all" || p.isPdf === (store.settings.namingTarget === "pdf"));
    const ruleNames = () => store.fieldRules.map((r) => r.name);
    const plan = (): NamedFile[] => planNames(targets().filter((p) => p.result), (p) => { const lines = store.lines(p).filter((l) => !l.noise); return { lines, fields: fieldsOf(p, lines, store.fieldRules) }; }, store.settings.namingRule || defaultRule(targets(), ruleNames()), store.settings.namingSplit, edited);
    /** 全ページを読み終えていないファイルは、名前が後から変わりうるので除く */
    const ready = (files: NamedFile[]) => files.filter((f) => f.name && (f.page !== null || f.pages.length === store.pages.filter((p) => p.docId === f.docId).length));

    const run = async () => {
      const files = ready(plan());
      saving = { done: 0, total: files.length };
      render();
      await actions.saveNamed(files, (done) => { saving = { done, total: files.length }; render(); });
      saving = null;
      render();
    };

    const row = (f: NamedFile, twins: Set<string>) => {
      const input = h("input", { class: "field", value: f.name, "data-key": f.key, placeholder: f.missing.length ? "名前を入れてください" : "", "aria-label": `${f.original} の新しい名前` });
      input.addEventListener("focus", () => input.select());
      input.addEventListener("change", () => {
        const v = safeName(input.value);
        // 空にしたら、読み取った文字から作り直す
        if (v) edited.set(f.key, v); else edited.delete(f.key);
        render();
      });
      input.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        const all = [...list.querySelectorAll<HTMLInputElement>("input")];
        const next = all[all.indexOf(input) + 1]?.dataset.key;
        input.blur();
        // 確定で並びが作り直されるので、印で探し直す
        requestAnimationFrame(() => (next ? list.querySelector<HTMLInputElement>(`input[data-key="${next}"]`) : save)?.focus());
      });
      const warn = f.missing.length ? `「${f.missing.join("」「")}」の文字が見つかりません` : f.unsure ? "要確認の文字を含みます" : twins.has(f.name.toLowerCase()) ? "同じ名前があります。番号を足して保存します" : "";
      return h("li", {},
        h("button", { class: "link naming__from", title: "このページを見る", onclick: () => store.show(f.pages[0]!.key) }, f.original),
        h("div", { class: "pair" }, icon("arrow-right"), input, h("span", { class: "muted" }, f.ext && `.${f.ext}`)),
        warn ? h("span", { class: "warn-text" }, icon("circle-question"), warn) : edited.has(f.key) ? h("span", { class: "muted" }, icon("keyboard"), "手で入力") : null);
    };

    const render = () => {
      if (!body.isConnected) return;
      unit.sync();
      const all = targets();
      target.sync();
      target.el.hidden = !mixed();
      unit.el.hidden = !all.some((p) => p.isPdf && p.pageCount > 1);
      const now = store.settings.namingRule || defaultRule(all, ruleNames());
      if (document.activeElement !== rule) rule.value = now;
      chips.replaceChildren(...parts(all, ruleNames()).map((p) => h("button", { class: "chip", title: "名前に足す", onmousedown: (e: Event) => e.preventDefault(), onclick: () => put(p) }, `＋ ${p}`)));
      // 入力している途中の欄を、読み取りの進みで消さない
      const typing = list.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement && !saving;
      const files = plan();
      const good = ready(files);
      const twins = duplicates(files);
      const unread = all.filter((p) => !p.result).length;
      const unsure = good.filter((f) => f.unsure).length;
      summary.textContent = !all.length ? "写真か PDF を読み込むと、ここに新しい名前が並びます"
        : [`名前が決まったファイル ${good.length} 件`, files.length > good.length ? `決まらない ${files.length - good.length} 件` : "", unsure ? `要確認を含む ${unsure} 件` : "", unread ? `未読 ${unread} ページ（先に読み取ってください）` : ""].filter(Boolean).join("／");
      if (!typing) list.replaceChildren(...files.slice(0, MAX_ROWS).map((f) => row(f, twins)), ...(files.length > MAX_ROWS ? [h("li", { class: "note" }, `先頭の ${MAX_ROWS} 件を表示しています。保存は全件が対象です`)] : []));
      save.disabled = !good.length || Boolean(saving || store.job || store.loading);
      save.replaceChildren(icon(saving ? "spinner" : "folder-open", saving ? "fa-spin" : ""), saving ? `保存中 ${saving.done} / ${saving.total} 件` : `保存先を選んで ${good.length} 件を保存`);
    };

    body.append(group("名前の決め方", rule, chips, target.el, unit.el), group("新しい名前", summary, save, note, list));
    store.bus.on(["pages", "results", "regions", "line", "settings", "dictionary", "job", "fields"], whenIdle(render));
    render();
  },
});
