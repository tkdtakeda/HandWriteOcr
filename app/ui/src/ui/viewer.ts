import { h, icon, svg } from "../core/dom.ts";
import type { Page } from "../core/store.ts";
import type { Rect, Region } from "../core/types.ts";
import type { Context } from "./context.ts";
import { tableOverlay } from "./table-overlay.ts";

const MIN_REGION = 12;

/** ページの絵と、その上の枠（読む範囲・読み取った行） */
export function createViewer(root: HTMLElement, ctx: Context): void {
  const { store, actions } = ctx;
  const img = h("img", { alt: "", draggable: "false" });
  const overlay = svg("svg", { class: "overlay" });
  const stage = h("div", { class: "stage" }, img, overlay as unknown as HTMLElement);
  const canvas = h("div", { class: "canvas", tabindex: "0", "aria-label": "ページの画像。ホイールで拡大、ドラッグで移動" }, stage);
  const empty = h("div", { class: "empty" });
  const title = h("span", { class: "viewer__title" });
  const zoomLabel = h("span", { class: "muted zoom" });
  const drawButton = h("button", { class: "button button--small", "aria-pressed": "false", onclick: () => { drawing = !drawing; sync(); } }, icon("crop-simple"), "範囲を描く");
  const button = (name: string, label: string, run: () => void) => h("button", { class: "icon-button", title: label, "aria-label": label, onclick: run }, icon(name));
  const step = (d: number) => {
    const i = store.pages.findIndex((p) => p.key === store.currentKey);
    const p = store.pages[i + d];
    if (p) store.show(p.key);
  };
  const prev = button("chevron-left", "前のページ（PageUp）", () => step(-1));
  const next = button("chevron-right", "次のページ（PageDown）", () => step(1));
  const bar = h("div", { class: "viewer__bar" }, prev, title, next, h("span", { class: "spacer" }), drawButton,
    button("rotate-right", "右に 90 度回す", () => { if (store.current) void actions.rotate(store.current); }),
    button("magnifying-glass-minus", "縮小", () => zoomBy(1 / 1.25)), zoomLabel, button("magnifying-glass-plus", "拡大", () => zoomBy(1.25)),
    button("expand", "全体を表示", () => fit()));
  root.append(bar, canvas, empty);

  let scale = 1, x = 0, y = 0, drawing = false;
  let shown = 0;
  let loadToken = 0;
  let url = "";

  const place = () => {
    stage.style.transform = `translate(${x}px,${y}px) scale(${scale})`;
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    // 拡大しても枠線の太さが変わらないようにする
    overlay.style.setProperty("--line", String(1 / scale));
  };
  const fit = () => {
    const p = store.current;
    if (!p) return;
    const pad = 16;
    scale = Math.min((canvas.clientWidth - pad * 2) / p.width, (canvas.clientHeight - pad * 2) / p.height);
    x = (canvas.clientWidth - p.width * scale) / 2;
    y = (canvas.clientHeight - p.height * scale) / 2;
    place();
  };
  const zoomBy = (f: number, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2) => {
    const s = Math.min(8, Math.max(0.05, scale * f));
    x = cx - ((cx - x) * s) / scale;
    y = cy - ((cy - y) * s) / scale;
    scale = s;
    place();
  };

  // ── 絵の読み込み ──
  const loadImage = async () => {
    const p = store.current;
    const token = ++loadToken;
    canvas.hidden = bar.hidden = !p;
    empty.hidden = Boolean(p);
    if (!p) { shown = 0; return; }
    const i = store.pages.indexOf(p);
    title.textContent = `${i + 1} / ${store.pages.length}　${p.name}${p.pageCount > 1 ? `（${p.index + 1} / ${p.pageCount} ページ）` : ""}`;
    title.title = title.textContent;
    prev.disabled = i === 0;
    next.disabled = i === store.pages.length - 1;
    stage.style.width = `${p.width}px`; stage.style.height = `${p.height}px`;
    overlay.setAttribute("viewBox", `0 0 ${p.width} ${p.height}`);
    canvas.classList.add("is-loading");
    fit(); draw();
    try {
      const u = await ctx.backend.image(p.docId, p.index);
      if (token !== loadToken) { URL.revokeObjectURL(u); return; }
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      url = u;
      img.src = u;
      await img.decode().catch(() => {});
      canvas.classList.remove("is-loading");
      currentImage = img;
      store.bus.emit("line");
    } catch (e) {
      if (token === loadToken) ctx.notify({ kind: "error", text: "ページを表示できませんでした", detail: String(e) });
    }
    void actions.ensureRegions(p);
    shown = p.key;
  };

  // ── 枠 ──
  const points = (q: [number, number][]) => q.map((p) => p.join(",")).join(" ");
  const draw = () => {
    const p = store.current;
    overlay.replaceChildren();
    if (!p) return;
    if (store.settings.regionMode !== "all" && p.regions.length) {
      // 範囲が重なっていても読む所は明るく見えるよう、外枠と逆回りに抜く
      const hole = p.regions.map((r) => `M${r.x} ${r.y}v${r.h}h${r.w}v${-r.h}z`).join("");
      overlay.append(svg("path", { class: "shade", "fill-rule": "nonzero", d: `M0 0H${p.width}V${p.height}H0z${hole}` }));
      p.regions.forEach((r, i) => overlay.append(regionBox(p, r, i)));
    }
    const table = !store.onlyCheck && p.result && store.showsTable(p) ? store.tableOf(p) : null;
    for (const v of store.lines(p)) {
      if (v.noise) continue;
      const el = svg("polygon", { points: points(v.line.quad), class: `line-box${v.needsCheck ? " is-check" : ""}${v.line.id === store.selectedLine ? " is-selected" : ""}` });
      const tip = svg("title", {});
      tip.textContent = v.text;
      el.append(tip);
      el.addEventListener("click", () => { if (!moved) { store.select(v.line.id); ctx.focusLine(); } });
      overlay.append(el);
    }
    // 線は文字の枠より手前に置き、つかみやすくする
    if (table) overlay.append(tableOverlay(p, table.layout, { scale, toPage: (e) => toPage(e, p), change: (t) => actions.setTable(p, t), focused: store.focusedTableLine, setFocused: (k) => { store.focusedTableLine = k; } }));
  };
  const regionBox = (p: Page, r: Region, i: number): SVGElement => {
    const g = svg("g", { class: "region" });
    const size = 24 / scale;
    const close = svg("g", { class: "region__close", role: "button", tabindex: 0, "aria-label": `範囲 ${i + 1} を外す`, transform: `translate(${r.x + r.w - size / 2} ${r.y - size / 2}) scale(${size / 24})` });
    close.append(svg("circle", { cx: 12, cy: 12, r: 11 }), svg("path", { d: "M8 8l8 8M16 8l-8 8" }));
    const remove = () => store.setRegions(p, p.regions.filter((q) => q !== r));
    close.addEventListener("click", remove);
    close.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") remove(); });
    g.append(svg("rect", { x: r.x, y: r.y, width: r.w, height: r.h }), close);
    if (r.name) {
      const label = svg("text", { class: "region__name", x: r.x, y: r.y - 6 / scale, "font-size": 14 / scale });
      label.textContent = r.name;
      g.append(label);
    }
    return g;
  };

  const revealLine = () => {
    draw();
    const p = store.current;
    const l = [...(p?.result?.lines ?? []), ...(p?.added ?? [])].find((v) => v.id === store.selectedLine);
    if (!l) return;
    // 選んだ行が見えていなければ、見える所まで動かす
    const cx = (l.rect.x + l.rect.w / 2) * scale + x, cy = (l.rect.y + l.rect.h / 2) * scale + y;
    if (cx < 40 || cy < 40 || cx > canvas.clientWidth - 40 || cy > canvas.clientHeight - 40) {
      x += canvas.clientWidth / 2 - cx; y += canvas.clientHeight / 2 - cy;
      place();
    }
  };

  // ── マウスとキー ──
  let start: { px: number; py: number; x: number; y: number } | null = null;
  let moved = false;
  let draft: SVGElement | null = null;
  const toPage = (e: PointerEvent, p: Page): [number, number] => {
    const b = canvas.getBoundingClientRect();
    const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
    return [clamp((e.clientX - b.left - x) / scale, p.width), clamp((e.clientY - b.top - y) / scale, p.height)];
  };
  let from: [number, number] = [0, 0];
  const draftRect = (e: PointerEvent, p: Page): Rect => {
    const [ax, ay] = from, [bx, by] = toPage(e, p);
    return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx), h: Math.abs(ay - by) };
  };
  canvas.addEventListener("pointerdown", (e) => {
    const p = store.current;
    if (!p || e.button !== 0 || (e.target as Element).closest(".region__close")) return;
    start = { px: e.clientX, py: e.clientY, x, y };
    moved = false;
    if (drawing) { from = toPage(e, p); draft = svg("rect", { class: "draft" }); overlay.append(draft); }
  });
  window.addEventListener("pointermove", (e) => {
    const p = store.current;
    if (!start || !p) return;
    if (Math.hypot(e.clientX - start.px, e.clientY - start.py) > 4) moved = true;
    if (draft) {
      const r = draftRect(e, p);
      for (const [k, v] of Object.entries({ x: r.x, y: r.y, width: r.w, height: r.h })) draft.setAttribute(k, String(v));
    } else if (moved) { x = start.x + e.clientX - start.px; y = start.y + e.clientY - start.py; place(); }
  });
  window.addEventListener("pointerup", (e) => {
    const p = store.current;
    if (draft && p) {
      const r = draftRect(e, p);
      draft.remove();
      draft = null;
      if (r.w > MIN_REGION && r.h > MIN_REGION) {
        // 全体を読む設定のまま描いたら、手で指定する方式に切り替える
        if (store.settings.regionMode === "all") { p.regions = []; store.set({ regionMode: "manual" }); }
        // 自動で見つけた白地の内側に描いたら、そこへしぼり込む意味とみなす
        const auto = p.regionKey.startsWith("white:");
        const holds = (o: Rect) => o.x <= r.x && o.y <= r.y && o.x + o.w >= r.x + r.w && o.y + o.h >= r.y + r.h;
        store.setRegions(p, [...p.regions.filter((o) => !(auto && !o.name && holds(o))), r]);
      }
    }
    start = null;
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const b = canvas.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - b.left, e.clientY - b.top);
  }, { passive: false });
  window.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]")) return;
    if (e.key === "PageUp") { step(-1); e.preventDefault(); }
    if (e.key === "PageDown") { step(1); e.preventDefault(); }
    if (e.key === "Escape" && drawing) { drawing = false; sync(); }
  });

  const sync = () => {
    drawButton.setAttribute("aria-pressed", String(drawing));
    canvas.classList.toggle("is-drawing", drawing);
  };

  empty.append(
    h("div", { class: "empty__icon" }, icon("images")),
    h("h2", {}, "写真や PDF をここに入れてください"),
    h("p", {}, "ドラッグ＆ドロップ・Ctrl+V の貼り付け・ファイル選択のどれでも入ります"),
    h("div", { class: "empty__actions" },
      h("button", { class: "button", onclick: ctx.pickFiles }, icon("file-image"), "ファイルを選ぶ"),
      h("button", { class: "button", onclick: ctx.pickFolder }, icon("folder-open"), "フォルダーごと"),
      h("button", { class: "button", onclick: () => void actions.openSamples(["photo-dirt.jpg", "photo-notes.jpg"]) }, icon("flask"), "サンプルで試す")),
    h("p", { class: "muted" }, "PNG・JPEG・BMP・GIF・TIFF・WebP・PDF　／　ファイルは外部に送信されません"));

  new ResizeObserver(() => fit()).observe(canvas);
  store.bus.on("view", () => void loadImage());
  store.bus.on("pages", () => { if (store.current && store.current.key === shown) { const i = store.pages.indexOf(store.current); prev.disabled = i <= 0; next.disabled = i === store.pages.length - 1; } });
  store.bus.on(["regions", "results"], draw);
  store.bus.on("settings", () => { draw(); if (store.current) void actions.ensureRegions(store.current); });
  store.bus.on("line", revealLine);
  void loadImage();
}

/** 行の切り抜きを描くために、表示中の絵を共有する */
let currentImage: HTMLImageElement | null = null;
export const pageImage = (): HTMLImageElement | null => currentImage;
