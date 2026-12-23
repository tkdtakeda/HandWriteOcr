// 項目：位置が決まっていない写真から、品番や日付などを自動で拾う決まりを作る。

import { h, icon } from "../core/dom.ts";
import type { LineView, Page } from "../core/store.ts";
import { find, shapeOf, type FieldRule, type How } from "../reading/extract.ts";
import { group, register, segmented, whenIdle } from "./panels.ts";

const HOW: Record<How, { label: string; key: string; example: string; note: string }> = {
  shape: { label: "文字の形", key: "形の見本", example: "例 A-105", note: "見本と同じ形の文字を探します。数字の桁数は違ってもかまいません。" },
  right: { label: "見出しの右", key: "見出し", example: "例 担当", note: "見出しと同じ行の続きか、すぐ右の文字を拾います。" },
  below: { label: "見出しの下", key: "見出し", example: "例 品番", note: "見出しのすぐ下の文字を拾います。" },
};

register({
  id: "fields", label: "項目", icon: "tags",
  mount(body, { store, notify }) {
    let how: How = "shape";
    const linesOf = (p: Page): LineView[] => store.lines(p).filter((l) => !l.noise);
    const input = (label: string, enter: () => void) => {
      const el = h("input", { class: "field", "aria-label": label });
      el.addEventListener("focus", () => el.select());
      el.addEventListener("input", () => preview());
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); enter(); } });
      return el;
    };

    // ── 追加 ──
    const name = input("項目の名前", () => key.focus());
    name.placeholder = "例 品番";
    const key = input("手がかり", () => add());
    const keyLabel = h("h3");
    const mode = segmented<How>("見つけ方", (["shape", "right", "below"] as const).map((v) => ({ value: v, label: HOW[v].label, note: HOW[v].note })), () => how, (v) => { how = v; mode.sync(); preview(); });
    const pick = h("button", { class: "button button--small", onclick: () => { const v = selected(); if (v) { key.value = v.text; preview(); key.focus(); } } }, icon("arrow-pointer"), "選んだ行を見本にする");
    const seen = h("p", { class: "note", role: "status" });
    const selected = () => (store.current && store.selectedLine !== null ? linesOf(store.current).find((v) => v.line.id === store.selectedLine) : undefined);
    const preview = () => {
      keyLabel.textContent = HOW[how].key;
      key.placeholder = HOW[how].example;
      pick.disabled = !selected();
      const text = key.value.trim();
      const p = store.current;
      if (!text) { seen.textContent = "入れると、今のページで見つかる文字がここに出ます"; return; }
      if (how === "shape" && !shapeOf(text)) { seen.textContent = "形で探すには、数字か英大文字を含む見本を入れてください"; return; }
      if (!p?.result) { seen.textContent = "ページを読み取ると、見つかる文字を確かめられます"; return; }
      const hit = find({ name: "", how, key: text }, p, linesOf(p));
      seen.textContent = hit ? `今のページで見つかる文字：${hit.text}${hit.others ? `（ほかに ${hit.others} か所。上から順で最初のものを使います）` : ""}` : "今のページでは見つかりません";
    };
    const add = () => {
      const rule: FieldRule = { name: name.value.trim(), how, key: key.value.trim() };
      if (!rule.name) { notify({ kind: "warn", text: "項目の名前を入れてください" }); name.focus(); return; }
      if (!rule.key || (how === "shape" && !shapeOf(rule.key))) { notify({ kind: "warn", text: rule.key ? "見本に、数字か英大文字を含めてください" : `${HOW[how].key}を入れてください` }); key.focus(); return; }
      const before = store.fieldRules;
      const replaced = before.some((r) => r.name === rule.name);
      store.setFieldRules(replaced ? before.map((r) => (r.name === rule.name ? rule : r)) : [...before, rule]);
      name.value = key.value = "";
      name.focus();
      preview();
      notify({ kind: "success", text: `項目「${rule.name}」を${replaced ? "置き換えました" : "追加しました"}`, action: { label: "元に戻す", run: () => store.setFieldRules(before) } });
    };

    // ── 一覧 ──
    const list = h("ul", { class: "templates" });
    const render = () => {
      if (!body.isConnected) return;
      preview();
      const read = store.pages.filter((p) => p.result);
      list.replaceChildren(...store.fieldRules.map((r) => {
        const hits = read.map((p) => ({ p, hit: find(r, p, linesOf(p)) }));
        const here = hits.find((x) => x.p === store.current)?.hit;
        const missed = hits.filter((x) => !x.hit);
        return h("li", {},
          h("div", { class: "pair" }, h("b", { class: "grow" }, r.name),
            h("button", { class: "icon-button", title: "この項目を消す", "aria-label": `項目「${r.name}」を消す`, onclick: () => {
              const before = store.fieldRules;
              store.setFieldRules(before.filter((x) => x !== r));
              notify({ kind: "info", text: `項目「${r.name}」を消しました`, action: { label: "元に戻す", run: () => store.setFieldRules(before) } });
            } }, icon("trash-can"))),
          h("span", { class: "muted" }, `${HOW[r.how].label}：${r.key}`),
          here ? h("button", { class: "link naming__from", title: "この行を見る", onclick: () => { store.onlyCheck = false; store.select(here.line.line.id); } }, `今のページ：${here.text}`)
            : store.current?.result ? h("span", { class: "warn-text" }, "今のページでは見つかりません") : null,
          read.length > 1 ? h("span", { class: "muted" }, `読み取りずみ ${read.length} ページのうち ${read.length - missed.length} ページで発見`,
            missed.length ? h("button", { class: "link", onclick: () => store.show((missed[missed.findIndex((x) => x.p === store.current) + 1] ?? missed[0])!.p.key) }, "ないページを見る") : null) : null);
      }));
      if (!store.fieldRules.length) list.replaceChildren(h("li", { class: "note" }, "まだありません"));
    };

    body.append(
      group("項目を足す", name, mode.el, keyLabel, key, seen, h("div", { class: "row" }, h("button", { class: "button", onclick: add }, icon("plus"), "追加"), pick)),
      group("自動で拾う項目", list, h("p", { class: "note" }, "拾った文字は、「名付け」と、Excel の「項目」シート（1 ページが 1 行）で使えます。範囲に同じ名前を付けたときは、範囲のほうを優先します。")));
    // settings：閉じている間に変わった分を、開いたときに反映する
    store.bus.on(["pages", "results", "view", "line", "fields", "settings"], whenIdle(render));
    render();
  },
});
