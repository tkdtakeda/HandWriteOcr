// 項目（品番・内容など）の文字を取り出す。名前を付けた範囲を先に見て、なければ「項目」の決まりで探す。

import type { LineView, Page } from "../core/store.ts";
import { find, type FieldRule } from "../reading/extract.ts";

export interface Field {
  name: string;
  /** 見つからなければ空 */
  text: string;
  /** 元になった行 */
  lines: LineView[];
}

export function fieldsOf(page: Page, lines: LineView[], rules: FieldRule[]): Field[] {
  const inside = (r: Page["regions"][number]) => ({ line: { rect: b } }: LineView) => {
    const [x, y] = [b.x + b.w / 2, b.y + b.h / 2];
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  };
  const fields = new Map<string, Field>();
  const put = (f: Field) => { if (!fields.get(f.name)?.text) fields.set(f.name, f); };
  for (const r of page.regions) if (r.name) { const found = lines.filter(inside(r)); put({ name: r.name, text: found.map((v) => v.text).join("\n"), lines: found }); }
  for (const rule of rules) { const hit = find(rule, page, lines); put({ name: rule.name, text: hit?.text ?? "", lines: hit ? [hit.line] : [] }); }
  return [...fields.values()];
}
