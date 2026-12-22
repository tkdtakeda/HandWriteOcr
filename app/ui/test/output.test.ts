import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULTS } from "../src/core/settings.ts";
import type { Metrics } from "../src/core/types.ts";
import { toCsv } from "../src/metrics/history.ts";
import { hintsFor } from "../src/metrics/hints.ts";

test("CSV は区切り文字と数式を安全に書く", () => {
  assert.equal(toCsv([["a,b", 'x"y', "=1+1", "-12.5", -3]]), '\ufeff"a,b","x""y",\'=1+1,-12.5,-3\r\n');
});

const metrics: Metrics = {
  modelLoadMs: 0, prepareMs: 10, embeddedMs: 0, detectMs: 400, printedMs: 20, handwritingMs: 80, totalMs: 510, pageWidth: 2000, pageHeight: 1500,
  areaRatio: 1, regionCount: 0, lineCount: 2, embeddedLines: 0, handwritingLines: 2, detectSize: 1280, device: "CPU", deviceNote: null,
};
test("文字さがしが長いときは範囲をしぼる提案をする", () => {
  const hints = hintsFor({ metrics, settings: DEFAULTS, benchmark: null, isPdf: false });
  assert.ok(hints.some((h) => h.action?.change.regionMode === "white"));
  const limited = hintsFor({ metrics: { ...metrics, areaRatio: 0.05 }, settings: { ...DEFAULTS, regionMode: "white" }, benchmark: null, isPdf: false });
  assert.ok(!limited.some((h) => h.action?.change.regionMode));
});
