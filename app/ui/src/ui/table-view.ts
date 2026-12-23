import { h, icon } from "../core/dom.ts";
import type { LineView, Page } from "../core/store.ts";
import { addLine, type Axis, type TableLayout } from "../table/layout.ts";
import type { Cell, Grid } from "../table/grid.ts";
import type { Context } from "./context.ts";

export interface TableParts {
  /** 選んだ行を直す欄。行の一覧と同じ部品を使う */
  editor: (v: LineView) => HTMLElement;
}

/** 表の形で見る画面。マス目は選ぶだけにし、直すのは上の欄に集める */
export function tableView(ctx: Context, page: Page, layout: TableLayout, grid: Grid, parts: TableParts): HTMLElement[] {
  const { store, actions } = ctx;
  const change = (t: TableLayout) => actions.setTable(page, t);
  const add = (axis: Axis) => () => {
    const { layout: t, index } = addLine(layout, axis);
    store.focusedTableLine = `${axis}:${index}`;
    change(t);
  };
  const toggle = (label: string, name: string, on: boolean, title: string, run: () => void) => h("button", { class: "button button--small", "aria-pressed": String(on), title, onclick: run }, icon(name), label);

  const tools = h("div", { class: "table-tools" },
    toggle("行と列を入れ替え", "right-left", layout.transposed, "縦に並んだ項目を横に並べ直します", () => change({ ...layout, transposed: !layout.transposed })),
    toggle("1 行目は見出し", "heading", layout.header, "Excel で見出しの色を付け、上に固定します", () => change({ ...layout, header: !layout.header })),
    h("button", { class: "button button--small", title: "画像の上に列の線を足します。ドラッグで動かせます", onclick: add("cols") }, icon("plus"), "列の線"),
    h("button", { class: "button button--small", title: "画像の上に行の線を足します。ドラッグで動かせます", onclick: add("rows") }, icon("plus"), "行の線"),
    page.table ? h("button", { class: "button button--small button--quiet", title: "動かした線を捨て、文字の並びから決め直します", onclick: () => actions.setTable(page, null) }, icon("wand-magic-sparkles"), "自動に戻す") : null);

  const cross = grid.crossing
    ? h("div", { class: "banner" }, icon("circle-info"), `${grid.crossing} 行が列の線をまたいでいます。`,
      h("button", { class: "link", onclick: () => change({ ...layout, split: !layout.split }) }, layout.split ? "分けずに 1 つの欄へ入れる" : "線の位置で分ける"))
    : null;

  // ── 直す欄 ──
  const lines = store.lines(page);
  const selected = lines.find((v) => v.line.id === store.selectedLine);
  const chosen = store.selectedCell;
  const empty = !selected && chosen ? grid.cells.flat().find((c) => c.row === chosen.row && c.col === chosen.col && !c.parts.length) : undefined;
  const detail = h("div", { class: "table-editor" }, selected ? parts.editor(selected) : empty ? newCell(empty) : h("p", { class: "note" }, "欄を押すと、ここで直せます。線は画像の上でドラッグでき、× か Delete で消せます"));

  function newCell(c: Cell): HTMLElement {
    const input = h("input", { class: "line__input", "aria-label": "空いている欄に入れる文字", placeholder: "文字を入れて Enter" });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); actions.typeCell(page, layout, c.row, c.col, input.value); } });
    return h("div", { class: "line is-selected" }, h("div", { class: "line__main" }, input), h("div", { class: "line__meta" }, h("span", { class: "muted" }, icon("keyboard"), "空いている欄です。読めなかった文字を足せます")));
  }

  // ── マス目 ──
  const pick = (c: Cell) => {
    // 複数の行が入っている欄は、押すたびに次の行へ移る
    const at = c.parts.findIndex((p) => p.view.line.id === store.selectedLine);
    const next = c.parts[(at + 1) % (c.parts.length || 1)];
    if (next) { store.select(next.view.line.id); ctx.focusLine(); }
    else { store.selectCell({ row: c.row, col: c.col }); document.querySelector<HTMLInputElement>(".table-editor input")?.focus(); }
  };
  const cell = (c: Cell, head: boolean) => {
    const check = c.parts.some((p) => p.view.needsCheck);
    const on = c.parts.some((p) => p.view.line.id === store.selectedLine) || (empty !== undefined && empty === c);
    return h(head ? "th" : "td", {}, h("button", {
      class: `cell${check ? " is-check" : ""}`, "aria-current": on ? "true" : undefined, dataset: { cell: `${c.row}:${c.col}` },
      "aria-label": c.text ? undefined : "空いている欄", title: check ? "要確認" : undefined, onclick: () => pick(c),
    }, check ? icon("circle-question") : null, c.text));
  };
  const table = h("div", { class: "grid-scroll", role: "region", "aria-label": "表" }, h("table", { class: "grid" }, ...grid.cells.map((r, y) => h("tr", {}, ...r.map((c) => cell(c, layout.header && y === 0))))));
  table.addEventListener("keydown", (e) => {
    const move = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    const here = (e.target as Element).closest("td,th") as HTMLTableCellElement | null;
    if (!move || !here) return;
    e.preventDefault();
    const row = here.parentElement as HTMLTableRowElement;
    const to = (row.parentElement as HTMLTableElement).querySelectorAll("tr")[row.rowIndex + move[0]!]?.cells[here.cellIndex + move[1]!];
    to?.querySelector("button")?.focus();
  });

  const outside = grid.outside.length
    ? h("details", { class: "noise" }, h("summary", {}, `表の外にある文字 ${grid.outside.length} 行`), ...grid.outside.map((v) => h("button", { class: "hit", onclick: () => { store.select(v.line.id); ctx.focusLine(); } }, v.text)))
    : null;
  const all: (HTMLElement | null)[] = [tools, cross, detail, table, outside];
  return all.filter((n) => n !== null);
}
