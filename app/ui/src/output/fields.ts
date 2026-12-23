// 名前を付けた範囲（品番・内容など）ごとに、中の文字を取り出す。

import type { LineView, Page } from "../core/store.ts";

export interface Field { name: string; lines: LineView[] }

export function fieldLines(page: Page, lines: LineView[]): Field[] {
  const inside = (r: Page["regions"][number]) => ({ line: { rect: b } }: LineView) => {
    const [x, y] = [b.x + b.w / 2, b.y + b.h / 2];
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  };
  return page.regions.flatMap((r) => (r.name ? [{ name: r.name, lines: lines.filter(inside(r)) }] : []));
}
