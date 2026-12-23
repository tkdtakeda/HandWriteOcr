import { svg } from "../core/dom.ts";
import type { Page } from "../core/store.ts";
import { moveLine, removeLine, unturn, type Axis, type TableLayout } from "../table/layout.ts";

interface Options {
  scale: number;
  toPage: (e: PointerEvent) => [number, number];
  change: (t: TableLayout) => void;
  /** 作り直した後も、操作中だった線にキー操作を戻す */
  focused: string;
  setFocused: (key: string) => void;
}
const NAME: Record<Axis, string> = { cols: "列", rows: "行" };

/** 画像の上の表の線。ドラッグ・矢印キーで動かし、× か Delete で消す */
export function tableOverlay(page: Page, t: TableLayout, o: Options): SVGElement {
  const g = svg("g", { class: "table-lines", transform: `rotate(${(t.angle * 180) / Math.PI} ${page.width / 2} ${page.height / 2})` });
  const [x0, x1] = [t.cols[0]! * page.width, t.cols.at(-1)! * page.width], [y0, y1] = [t.rows[0]! * page.height, t.rows.at(-1)! * page.height];

  for (const axis of ["rows", "cols"] as const) {
    const size = axis === "cols" ? page.width : page.height;
    t[axis].forEach((v, i) => {
      const outer = i === 0 || i === t[axis].length - 1;
      const key = `${axis}:${i}`;
      const line = svg("line", { class: "table-line" });
      const grip = svg("line", {
        class: `table-grip table-grip--${axis}`, tabindex: 0, role: "slider", "aria-label": outer ? `表の外枠（${NAME[axis]}）` : `${NAME[axis]}の線 ${i}`,
        "aria-valuenow": Math.round(v * 100), "aria-valuemin": 0, "aria-valuemax": 100, "data-line": key,
      });
      const place = (at: number) => {
        const p = at * size;
        const ends = axis === "cols" ? { x1: p, x2: p, y1: y0, y2: y1 } : { x1: x0, x2: x1, y1: p, y2: p };
        for (const el of [line, grip]) for (const [k, n] of Object.entries(ends)) el.setAttribute(k, String(n));
      };
      place(v);
      const remove = () => { o.setFocused(""); o.change(removeLine(t, axis, i)); };

      grip.addEventListener("pointerdown", (e) => {
        if ((e as PointerEvent).button !== 0) return;
        e.stopPropagation(); // 画像の移動を始めない
        e.preventDefault();
        o.setFocused(key);
        line.classList.add("is-moving");
        let next = t;
        const move = (m: PointerEvent) => {
          const [x, y] = unturn(page, t.angle, ...o.toPage(m));
          next = moveLine(t, axis, i, (axis === "cols" ? x : y) / size);
          place(next[axis][i]!);
        };
        const up = () => { window.removeEventListener("pointermove", move); line.classList.remove("is-moving"); if (next !== t) o.change(next); };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up, { once: true });
      });
      grip.addEventListener("keydown", (e) => {
        const { key: k, shiftKey } = e as KeyboardEvent;
        const d = (axis === "cols" ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 } as Record<string, number>)[k as "ArrowLeft"];
        if (d) { e.preventDefault(); o.setFocused(key); o.change(moveLine(t, axis, i, v + d * (shiftKey ? 0.02 : 0.003))); }
        if ((k === "Delete" || k === "Backspace") && !outer) { e.preventDefault(); remove(); }
      });
      const handle = svg("g", { class: "table-handle" });
      handle.append(line, grip);
      g.append(handle);
      if (outer) return;

      const r = 20 / o.scale, p = v * size;
      const [cx, cy] = axis === "cols" ? [p, y0 - r * 0.45] : [x0 - r * 0.45, p];
      const close = svg("g", { class: "region__close table-close", role: "button", "aria-label": `${NAME[axis]}の線 ${i} を消す`, transform: `translate(${cx - r / 2} ${cy - r / 2}) scale(${r / 24})` });
      close.append(svg("circle", { cx: 12, cy: 12, r: 11 }), svg("path", { d: "M8 8l8 8M16 8l-8 8" }));
      close.addEventListener("click", remove);
      handle.append(close);
    });
  }
  if (o.focused) queueMicrotask(() => { const el = g.querySelector<SVGElement>(`[data-line="${o.focused}"]`); if (el?.isConnected) el.focus(); });
  return g;
}
