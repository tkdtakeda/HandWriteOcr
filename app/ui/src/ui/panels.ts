// 左のアイコン列と、開閉するパネル。パネルは register() で足せる。

import { h, icon } from "../core/dom.ts";
import type { Context } from "./context.ts";

export interface Panel { id: string; label: string; icon: string; badge?: (ctx: Context) => string; mount(body: HTMLElement, ctx: Context): void }
const panels: Panel[] = [];
export const register = (p: Panel): void => { panels.push(p); };

export function createPanels(rail: HTMLElement, side: HTMLElement, ctx: Context, openManual: () => void): void {
  const { store } = ctx;
  const bodies = new Map<string, HTMLElement>();
  const buttons = new Map<string, { button: HTMLElement; badge: HTMLElement }>();
  const title = h("h2");
  const slot = h("div", { class: "side__body" });
  const toggle = (id: string) => store.set({ openPanel: store.settings.openPanel === id ? "" : id });
  side.append(h("header", { class: "side__head" }, title, h("button", { class: "icon-button", title: "閉じる", "aria-label": "パネルを閉じる", onclick: () => store.set({ openPanel: "" }) }, icon("angles-left"))), slot);

  for (const p of panels) {
    const badge = h("span", { class: "rail__badge" });
    const button = h("button", { class: "rail__button", onclick: () => toggle(p.id) }, icon(p.icon), h("span", {}, p.label), badge);
    buttons.set(p.id, { button, badge });
    rail.append(button);
    const body = h("div");
    p.mount(body, ctx);
    bodies.set(p.id, body);
  }
  rail.append(h("span", { class: "spacer" }), h("button", { class: "rail__button", onclick: openManual }, icon("circle-question"), h("span", {}, "使い方")));

  let shown = "\0";
  const render = () => {
    const open = panels.find((p) => p.id === store.settings.openPanel);
    for (const p of panels) {
      const b = buttons.get(p.id)!;
      b.button.setAttribute("aria-expanded", String(p === open));
      b.badge.textContent = p.badge?.(ctx) ?? "";
    }
    if (shown === (open?.id ?? "")) return;
    shown = open?.id ?? "";
    side.hidden = !open;
    title.textContent = open?.label ?? "";
    slot.replaceChildren(...(open ? [bodies.get(open.id)!] : []));
  };
  store.bus.on(["settings", "pages", "regions", "dictionary"], render);
  render();
}

// ── パネルで使う小さな部品 ──

export const group = (title: string, ...children: (Node | string | null)[]): HTMLElement =>
  h("section", { class: "group" }, h("h3", {}, title), ...children);

/** 押して選ぶ選択肢。説明を添えられる */
export function segmented<T extends string | number>(label: string, options: { value: T; label: string; note?: string }[], get: () => T, set: (v: T) => void): { el: HTMLElement; sync: () => void } {
  const note = h("p", { class: "note" });
  const buttons = options.map((o) => h("button", { class: "segment", role: "radio", onclick: () => set(o.value) }, o.label));
  const row = h("div", { class: "segments", role: "radiogroup", "aria-label": label }, ...buttons);
  row.addEventListener("keydown", (e) => {
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = (options.findIndex((o) => o.value === get()) + d + options.length) % options.length;
    set(options[i]!.value);
    buttons[i]!.focus();
  });
  const sync = () => {
    options.forEach((o, i) => { const on = o.value === get(); buttons[i]!.setAttribute("aria-checked", String(on)); buttons[i]!.tabIndex = on ? 0 : -1; });
    note.textContent = options.find((o) => o.value === get())?.note ?? "";
    note.hidden = !note.textContent;
  };
  sync();
  return { el: h("div", {}, row, note), sync };
}

/** 続けて何度呼ばれても、次の描画の前に 1 回だけ実行する。数百ページの一覧を作り直しすぎないため */
export function whenIdle(run: () => void): () => void {
  let waiting = false;
  return () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => { waiting = false; run(); });
  };
}
