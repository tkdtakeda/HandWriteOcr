import { h, icon } from "../core/dom.ts";
import type { LineView, Page } from "../core/store.ts";
import { allFormats, pageTitle, plainText, type PageLines } from "../output/formats.ts";
import { wordsIn } from "../reading/search.ts";
import type { Context } from "./context.ts";
import { pageImage } from "./viewer.ts";

const SOURCE = {
  embedded: { icon: "file-pdf", label: "PDF の文字" },
  printed: { icon: "font", label: "活字用で読んだ" },
  handwriting: { icon: "pen", label: "手書き用で読んだ" },
};

/** 出力や検索の対象になる行 */
export function collect({ store }: Context, pages: Page[]): PageLines[] {
  const words = store.dictionary.wordsFor(store.settings.writer);
  return pages.filter((p) => p.result)
    .map((page) => { const lines = store.lines(page).filter((l) => !l.noise); return { page, lines, words: wordsIn(lines, words) }; })
    .filter((p) => p.lines.length);
}

export async function copyResults(ctx: Context, pages: Page[]): Promise<void> {
  const data = collect(ctx, pages);
  if (!data.length) { ctx.notify({ kind: "warn", text: "コピーできる文字がありません" }); return; }
  try {
    await navigator.clipboard.writeText(plainText(data));
    ctx.notify({ kind: "success", text: `${data.length} ページ・${data.reduce((n, p) => n + p.lines.length, 0)} 行をコピーしました` });
  } catch { ctx.notify({ kind: "error", text: "コピーできませんでした。テキストで保存してください" }); }
}

export function createResults(root: HTMLElement, ctx: Context): void {
  const { store, actions } = ctx;
  const head = h("div", { class: "results__head" });
  const list = h("div", { class: "results__list" });
  const foot = h("div", { class: "results__foot" });
  root.append(head, list, foot);

  const selected = (): LineView | undefined => (store.current ? store.lines(store.current).find((v) => v.line.id === store.selectedLine) : undefined);

  // ── 見出し ──
  const renderHead = () => {
    const p = store.current;
    const lines = p ? store.lines(p) : [];
    const check = lines.filter((l) => l.needsCheck).length;
    const tab = (on: boolean, label: string, count: number, value: boolean) =>
      h("button", { class: "tab", "aria-pressed": String(on), onclick: () => { store.onlyCheck = value; render(); } }, `${label} ${count}`);
    head.replaceChildren(
      h("div", { class: "tabs" }, tab(!store.onlyCheck, "すべて", lines.filter((l) => !l.noise).length, false), tab(store.onlyCheck, "要確認", check, true)),
      writerSelect());
  };
  const writerSelect = () => {
    const s = h("select", { "aria-label": "書き手", onchange: () => store.set({ writer: s.value }) },
      h("option", { value: "" }, "共通"), ...store.dictionary.data.writers.map((w) => h("option", { value: w }, w)));
    s.value = store.settings.writer;
    return h("label", { class: "inline-field", title: "書き手ごとに癖を覚えます。追加は「読み替え」から" }, icon("user-pen"), "書き手", s);
  };

  // ── 行 ──
  const row = (v: LineView): HTMLElement => {
    const isSelected = v.line.id === store.selectedLine;
    const input = h("input", { class: "line__input", value: v.text, "aria-label": "読み取った文字", spellcheck: "false", dataset: { line: String(v.line.id) } });
    let composing = false;
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", () => { composing = false; });
    input.addEventListener("focus", () => { input.select(); store.select(v.line.id); });
    input.addEventListener("keydown", (e) => {
      if (composing || e.isComposing) return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) move(-1); else commit(input.value);
      } else if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
      else if (e.key === "Escape") { input.value = v.text; input.select(); }
    });
    // 欄を離れただけのときも、書き換えた内容は失わない
    input.addEventListener("change", () => { if (input.isConnected && input.value !== v.text) actions.confirmLine(v, input.value); });
    const move = (d: number) => {
      const inputs = [...list.querySelectorAll<HTMLInputElement>(".line__input")];
      inputs[inputs.indexOf(input) + d]?.focus();
    };
    const commit = (text: string) => {
      const ids = visible().map((l) => l.line.id);
      const nextId = ids[ids.indexOf(v.line.id) + 1];
      const wasCheck = v.needsCheck;
      actions.confirmLine(v, text);
      if (wasCheck) { if (actions.nextCheck()) ctx.focusLine(); return; }
      if (nextId !== undefined) { store.select(nextId); ctx.focusLine(); }
    };

    const state = v.confirmed ? h("span", { class: "state state--ok" }, icon("check"), "確認ずみ")
      : v.needsCheck ? h("span", { class: "state state--check" }, icon("circle-question"), "要確認") : null;
    const src = SOURCE[v.line.source];
    const el = h("div", { class: `line${isSelected ? " is-selected" : ""}${v.needsCheck ? " is-check" : ""}`, dataset: { row: String(v.line.id) }, onclick: (e: Event) => { if (!(e.target as Element).closest("button,input")) input.focus(); } },
      v.line.source === "embedded" ? null : h("canvas", { class: "line__crop", "aria-hidden": "true" }),
      h("div", { class: "line__main" }, input, state,
        h("button", { class: "icon-button line__remove", title: "この行を除く", "aria-label": "この行を除く", onclick: () => actions.removeLine(v) }, icon("trash-can"))),
      h("div", { class: "line__meta" },
        h("span", { class: "muted" }, icon(src.icon), src.label, v.line.source === "embedded" ? "" : ` ${Math.round(v.line.confidence * 100)}%`),
        v.correction.changes.length && !v.confirmed
          ? h("span", { class: "changed", title: v.correction.changes.map((c) => c.reason).join("、") }, icon("spell-check"), `読み替え：${v.correction.changes.map((c) => `${c.from}→${c.to}`).join("、")}`,
            h("button", { class: "link", onclick: () => store.confirm(v.page, v.line.id, v.line.text) }, "元に戻す"))
          : v.confirmed && v.text !== v.line.text ? h("span", { class: "muted" }, `元の読み取り：${v.line.text}`) : null),
      isSelected ? choices(v, commit) : null);
    return el;
  };

  /** 打ち直さずに選べるよう、ほかの読み方を並べる */
  const choices = (v: LineView, commit: (t: string) => void): HTMLElement | null => {
    const found = new Map<string, string>();
    const add = (text: string, why: string) => { if (text.trim() && text !== v.text && !found.has(text)) found.set(text, why); };
    v.correction.suggestions.forEach((s) => add(s, "よく書く語"));
    if (v.line.other) add(v.line.other.text, SOURCE[v.line.other.source].label);
    if (v.correction.changes.length) add(v.line.text, "元の読み取り");
    const chars = v.line.chars ?? [];
    chars.map((c, i) => ({ c, i })).filter(({ c }) => c.conf < 0.9 && c.alt?.length).sort((a, b) => a.c.conf - b.c.conf).slice(0, 2)
      .forEach(({ c, i }) => c.alt!.slice(0, 2).forEach((a) => add(chars.map((x, k) => (k === i ? a : x.ch)).join(""), `${c.ch}→${a}`)));
    if (!found.size) return null;
    return h("div", { class: "choices" }, h("span", { class: "muted" }, "ほかの読み方"),
      ...[...found].slice(0, 5).map(([text, why]) => h("button", { class: "chip", title: why, onclick: () => commit(text) }, text)));
  };

  const drawCrops = () => {
    const image = pageImage();
    const p = store.current;
    if (!image?.naturalWidth || !p) return;
    const k = image.naturalWidth / p.width;
    for (const c of list.querySelectorAll<HTMLCanvasElement>(".line__crop")) {
      const id = Number((c.closest("[data-row]") as HTMLElement).dataset.row);
      const r = p.result?.lines.find((l) => l.id === id)?.rect;
      if (!r) continue;
      const pad = r.h * 0.12;
      const [sw, sh] = [(r.w + pad * 2) * k, (r.h + pad * 2) * k];
      const height = 88;
      c.width = Math.max(1, Math.min(900, Math.round((sw / sh) * height)));
      c.height = Math.max(1, Math.round((c.width * sh) / sw));
      c.getContext("2d")!.drawImage(image, (r.x - pad) * k, (r.y - pad) * k, sw, sh, 0, 0, c.width, c.height);
    }
  };

  // ── 全体 ──
  const visible = (): LineView[] => {
    if (!store.current) return [];
    const all = store.lines(store.current).filter((l) => !l.noise);
    return store.onlyCheck ? all.filter((l) => l.needsCheck || l.line.id === store.selectedLine) : all;
  };
  let noiseOpen = false;

  const message = (name: string, text: string, sub = "") => h("div", { class: "results__empty" }, icon(name), h("p", {}, text), sub ? h("p", { class: "muted" }, sub) : null);

  const renderList = () => {
    const p = store.current;
    const top = list.scrollTop;
    // 作り直しても入力中の欄を見失わない
    const active = document.activeElement as HTMLInputElement | null;
    const keep = active && list.contains(active) && active.dataset.line ? { id: active.dataset.line, from: active.selectionStart, to: active.selectionEnd } : null;
    const nodes: (HTMLElement | null)[] = [];
    if (!p) nodes.push(message("file-circle-plus", "まだファイルを読み込んでいません"));
    else if (p.status === "failed") nodes.push(message("circle-xmark", `読み取りに失敗しました：${p.error}`, "設定を変えるか、もう一度お試しください"));
    else if (!p.result) nodes.push(message(p.status === "new" ? "file" : "spinner", p.status === "new" ? "まだ読み取っていません" : p.status === "waiting" ? "順番待ちです" : "読み取っています", p.status === "new" ? "右上の青いボタンで始めます" : ""));
    else {
      if (store.isStale(p)) nodes.push(h("div", { class: "banner" }, icon("circle-info"), "読んだときと設定・範囲が違います。",
        h("button", { class: "link", disabled: Boolean(store.job), onclick: () => void actions.read([p]) }, "読み直す")));
      if (p.result.metrics.deviceNote) nodes.push(h("div", { class: "banner banner--warn" }, icon("triangle-exclamation"), p.result.metrics.deviceNote));
      for (const n of p.result.notes) nodes.push(h("div", { class: "banner" }, icon("circle-info"), n));
      const rows = visible();
      if (rows.length) nodes.push(...rows.map(row));
      else nodes.push(store.onlyCheck ? message("circle-check", "要確認の行はありません") : message("magnifying-glass", "文字は見つかりませんでした（0 件）", "範囲を広げるか、文字さがしを細かくしてください"));
      const noise = store.lines(p).filter((l) => l.noise);
      if (noise.length) {
        const d = h("details", { class: "noise" }, h("summary", {}, `写真の汚れ・模様の可能性 ${noise.length} 件（出力には含めません）`),
          ...noise.map((v) => h("div", { class: "noise__row" }, h("span", {}, v.text), h("span", { class: "muted" }, `${Math.round(v.line.confidence * 100)}%`),
            h("button", { class: "link", onclick: () => store.confirm(p, v.line.id, v.text) }, "文字として使う"))));
        d.open = noiseOpen;
        d.addEventListener("toggle", () => { noiseOpen = d.open; });
        nodes.push(d);
      }
    }
    list.replaceChildren(...nodes.filter((n): n is HTMLElement => n !== null));
    list.scrollTop = top;
    if (keep) {
      const el = list.querySelector<HTMLInputElement>(`[data-line="${keep.id}"]`);
      if (el) { el.focus(); if (el.value === active!.value) el.setSelectionRange(keep.from, keep.to); }
    }
    drawCrops();
  };

  const renderFoot = () => {
    const p = store.current;
    const read = store.pages.filter((x) => x.result);
    const many = read.length > 1;
    const none = read.length === 0;
    const why = none ? "読み取った結果がまだありません" : "";
    const save = (pages: Page[], id: string) => {
      const f = allFormats().find((x) => x.id === id)!;
      const base = pages.length === 1 ? pageTitle(pages[0]!).replace(/\.[^.]+$/, "") : f.name ?? "読み取り結果";
      void actions.saveFile(`${base.replace(/[\\/:*?"<>|]/g, "_")}.${f.extension}`, f.build(collect(ctx, pages)));
    };
    foot.replaceChildren(
      h("button", { class: "button", disabled: !p?.result, title: p?.result ? "" : "このページはまだ読み取っていません", onclick: () => void copyResults(ctx, [p!]) }, icon("copy"), "このページをコピー"),
      ...allFormats().map((f) => h("button", { class: "button", disabled: none, title: why || `${f.about}${many ? `（${read.length} ページ分）` : ""}`, onclick: () => save(read, f.id) }, icon(f.icon), f.label)),
      none ? h("span", { class: "muted" }, why) : h("span", { class: "muted" }, many ? `保存は ${read.length} ページ分` : ""));
  };

  const render = () => { renderHead(); renderList(); renderFoot(); };
  let shownLine: number | null = null;
  const onLine = () => {
    if (shownLine === store.selectedLine) { drawCrops(); return; }
    shownLine = store.selectedLine;
    renderList();
    list.querySelector(".line.is-selected")?.scrollIntoView({ block: "nearest" });
  };
  ctx.focusLine = () => {
    if (!selected()) return;
    // 絞り込みで隠れていれば出す
    if (!list.querySelector(`[data-line="${store.selectedLine}"]`)) renderList();
    list.querySelector<HTMLInputElement>(`[data-line="${store.selectedLine}"]`)?.focus();
  };
  store.bus.on(["results", "view", "pages", "regions", "settings"], render);
  store.bus.on("line", onLine);
  render();
}
