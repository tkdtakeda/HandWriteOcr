import { duration, h, icon } from "../core/dom.ts";
import type { Metrics } from "../core/types.ts";
import { charRate, lineRate, measure, type Score } from "../metrics/accuracy.ts";
import { hintsFor } from "../metrics/hints.ts";
import { group, register } from "./panels.ts";

/** 工程。色は意味ごとに固定し、必ず名前と時間を添える */
const STAGES: { key: keyof Metrics; label: string }[] = [
  { key: "modelLoadMs", label: "モデル読み込み" }, { key: "prepareMs", label: "画像の準備" }, { key: "embeddedMs", label: "埋め込み文字" },
  { key: "detectMs", label: "文字さがし" }, { key: "printedMs", label: "活字の読み取り" }, { key: "handwritingMs", label: "手書きの読み取り" },
];
const ENGINE = { compare: "両方", fast: "速さ優先", printed: "活字だけ" };
const REGION = { all: "全体", white: "白地", manual: "指定" };

register({
  id: "timing", label: "計測", icon: "stopwatch",
  mount(body, ctx) {
    const { store, history, actions, notify } = ctx;
    const now = h("div"), hints = h("div"), past = h("div"), right = h("div");
    body.append(group("このページの内訳", now), group("速くするヒント", hints), group("設定ごとの平均", past), group("読み取りの正しさ", right));

    const renderNow = () => {
      const p = store.current;
      const m = p?.result?.metrics;
      if (!p || !m) { now.replaceChildren(h("p", { class: "note" }, "読み取ると、工程ごとの時間を表示します")); hints.replaceChildren(h("p", { class: "note" }, "まだありません")); return; }
      const stages = STAGES.map((s) => ({ ...s, ms: m[s.key] as number })).filter((s) => s.ms >= 0.5);
      const max = Math.max(1, ...stages.map((s) => s.ms));
      now.replaceChildren(
        h("p", { class: "total" }, h("b", {}, duration(m.totalMs)), h("span", { class: "muted" }, `${m.device}・${m.lineCount} 行・面積の ${Math.round(m.areaRatio * 100)}%`)),
        h("div", { class: "stages" }, ...stages.flatMap((s) => [
          h("span", {}, s.label),
          h("div", { class: "stage-bar" }, h("div", { style: `width:${Math.max(1, (s.ms / max) * 100)}%` })),
          h("span", { class: "num" }, `${Math.round(s.ms)} ミリ秒`),
        ])));
      const found = hintsFor({ metrics: m, settings: store.settings, benchmark: store.status?.benchmark ?? null, isPdf: p.isPdf });
      hints.replaceChildren(...(found.length ? found.map((x) => h("div", { class: "hint" }, h("b", {}, icon("lightbulb"), x.title), h("p", {}, x.reason),
        x.action ? h("button", { class: "button button--small", onclick: () => { store.set(x.action!.change); notify({ kind: "success", text: "設定を変えました。読み直すと時間を比べられます" }); } }, x.action.label) : null))
        : [h("p", { class: "note" }, "今の設定で、目立って遅い工程はありません")]));
    };

    const renderPast = () => {
      const done = history.entries.filter((e) => e.outcome === "完了");
      // 初回だけかかるモデル読み込みを除いて比べる
      const groups = Object.groupBy(done, (e) => [e.metrics.device, ENGINE[e.settings.engine], e.settings.quality === "high" ? "高精度" : "標準", REGION[e.settings.regionMode], e.metrics.detectSize].join("・"));
      const rows = Object.entries(groups).map(([name, items]) => ({ name, n: items!.length, ms: items!.reduce((a, e) => a + e.metrics.totalMs - e.metrics.modelLoadMs, 0) / items!.length })).sort((a, b) => a.ms - b.ms);
      if (!rows.length) { past.replaceChildren(h("p", { class: "note" }, "記録はまだありません")); return; }
      past.replaceChildren(
        h("table", { class: "table" }, h("thead", {}, h("tr", {}, h("th", {}, "設定"), h("th", { class: "num" }, "回数"), h("th", { class: "num" }, "1 ページ平均"))),
          h("tbody", {}, ...rows.slice(0, 8).map((r) => h("tr", {}, h("td", {}, r.name), h("td", { class: "num" }, r.n), h("td", { class: "num" }, duration(r.ms)))))),
        h("p", { class: "note" }, `モデル読み込みを除いた時間。直近 ${history.entries.length} 件（最大 300 件）から計算`),
        h("div", { class: "row" },
          h("button", { class: "button", onclick: () => void actions.saveFile("読み取り時間の記録.csv", history.toCsv()) }, icon("file-csv"), "記録を CSV で保存"),
          h("button", { class: "button button--quiet", onclick: () => {
            const old = history.entries;
            history.replace([]);
            notify({ kind: "info", text: "時間の記録を消しました", action: { label: "元に戻す", run: () => history.replace(old) } });
          } }, "記録を消す")));
    };
    const renderAccuracy = () => {
      const a = measure(store.pages.flatMap((p) => store.lines(p)));
      if (!a.total.lines) { right.replaceChildren(h("p", { class: "note" }, "結果の欄で行を確認（Enter）すると、読み取りがどれだけ合っていたかを出します")); return; }
      const row = (name: string, s: Score | undefined) => (s ? h("tr", {}, h("td", {}, name), h("td", { class: "num" }, s.lines), h("td", { class: "num" }, `${lineRate(s)}%`), h("td", { class: "num" }, `${charRate(s)}%`)) : null);
      right.replaceChildren(
        h("table", { class: "table" }, h("thead", {}, h("tr", {}, h("th", {}, "読み方"), h("th", { class: "num" }, "行数"), h("th", { class: "num" }, "行が正解"), h("th", { class: "num" }, "文字が正解"))),
          h("tbody", {}, row("手書き用", a.bySource.handwriting), row("活字用", a.bySource.printed), row("合計", a.total))),
        ...(a.misreads.length ? [h("p", {}, "多い読み違い"), h("div", { class: "chips" }, ...a.misreads.slice(0, 8).map((m) => h("span", { class: "tag" }, `${m.from}→${m.to} ${m.count} 回`)))] : []),
        ...(a.otherWasRight ? [h("p", { class: "note" }, `採用しなかったほうの読み方が正しかった行：${a.otherWasRight} 行`)] : []),
        h("p", { class: "note" }, "開いているページのうち、確認ずみの行だけで計算しています（読み替える前の文字で採点）。「要確認」の行だけを確認すると、実際より低く出ます"));
    };
    store.bus.on(["results", "pages"], renderAccuracy);
    renderAccuracy();
    store.bus.on(["results", "view", "settings", "status"], renderNow);
    store.bus.on("history", renderPast);
    renderNow(); renderPast();
  },
});
