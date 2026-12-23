// Excel ファイル（.xlsx）を作る。

import { zip } from "./zip.ts";

export type Value = string | number;
export interface Sheet { name: string; rows: Value[][]; /** 1 行目を見出しにして固定する */ header: boolean }

const escape = (s: string): string => s
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "") // XML に書けない文字
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** 0 → A、26 → AA */
export function columnName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** 計算に使えるよう、明らかな数だけを数値にする。「007」のような番号や、桁の多い番号は文字のまま */
export function asValue(text: string): Value {
  const t = text.normalize("NFKC").trim();
  return /^-?(0|[1-9]\d{0,14}|[1-9]\d{0,2}(,\d{3}){1,4})(\.\d{1,10})?$/.test(t) && t.replace(/\D/g, "").length <= 15 ? Number(t.replaceAll(",", "")) : text;
}

/** Excel の決まり（31 文字まで・使えない記号・重複なし）に合わせる */
export function sheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base = name.replace(/[\\/?*[\]:]/g, "_").replace(/^'+|'+$/g, "").trim().slice(0, 31) || "シート";
    let n = base;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base.slice(0, 31 - String(i).length - 1)}_${i}`;
    used.add(n.toLowerCase());
    return n;
  });
}

const STYLE = { normal: 0, header: 1 };
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

/** 全角を 2 と数えた、いちばん長い行の幅 */
const width = (v: Value): number => Math.max(...String(v).split("\n").map((l) => [...l].reduce((n, c) => n + (c.charCodeAt(0) < 0x7f ? 1 : 2), 0)));

function sheetXml(s: Sheet): string {
  const count = Math.max(1, ...s.rows.map((r) => r.length));
  const cols = Array.from({ length: count }, (_, i) => {
    const w = Math.min(60, Math.max(8, ...s.rows.map((r) => width(r[i] ?? "") + 2)));
    return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
  });
  const rows = s.rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => {
    const at = `r="${columnName(x)}${y + 1}" s="${s.header && y === 0 ? STYLE.header : STYLE.normal}"`;
    if (typeof v === "number") return `<c ${at}><v>${v}</v></c>`;
    return v === "" ? "" : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${escape(v)}</t></is></c>`;
  }).join("")}</row>`);
  const freeze = s.header ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : "";
  return `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0">${freeze}</sheetView></sheetViews><cols>${cols.join("")}</cols><sheetData>${rows.join("")}</sheetData></worksheet>`;
}

const STYLES = `${XML}<styleSheet xmlns="${MAIN}">
<fonts count="2"><font><sz val="11"/><name val="Yu Gothic"/></font><font><b/><sz val="11"/><name val="Yu Gothic"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE9F4"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>
</styleSheet>`;

export function xlsx(sheets: Sheet[]): Uint8Array<ArrayBuffer> {
  const names = sheetNames(sheets.map((s) => s.name));
  const each = (f: (i: number) => string) => sheets.map((_, i) => f(i + 1)).join("");
  return zip([
    { name: "[Content_Types].xml", text: `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>${each((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="${TYPE}.worksheet+xml"/>`)}</Types>` },
    { name: "_rels/.rels", text: `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", text: `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${names.map((n, i) => `<sheet name="${escape(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", text: `${XML}<Relationships xmlns="${PACKAGE}/relationships">${each((i) => `<Relationship Id="rId${i}" Type="${REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`)}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/styles.xml", text: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheetXml(s) })),
  ]);
}
