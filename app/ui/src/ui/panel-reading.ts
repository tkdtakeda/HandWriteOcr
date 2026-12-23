// 「範囲」「読み方」「表示」のパネル

import { h, icon } from "../core/dom.ts";
import type { Density, RegionMode } from "../core/settings.ts";
import type { DeviceChoice, Direction, EmbeddedMode, EngineMode, Quality } from "../core/types.ts";
import { group, register, segmented } from "./panels.ts";

register({
  id: "region", label: "範囲", icon: "crop-simple",
  badge: ({ store }) => ({ all: "", white: "白地", manual: "指定" })[store.settings.regionMode],
  mount(body, { store, actions }) {
    const mode = segmented<RegionMode>("読む範囲", [
      { value: "all", label: "全体", note: "ページの全面から文字を探します。" },
      { value: "white", label: "白地だけ", note: "紙・ラベル・付せん・白板など、写真の中の白い部分を自動で探し、そこだけ読みます。" },
      { value: "manual", label: "手で指定", note: "画像の上の「範囲を描く」を押し、読む場所をドラッグで囲みます。" },
    ], () => store.settings.regionMode, (v) => store.set({ regionMode: v }));

    const tolerance = h("input", { type: "range", min: "0", max: "1", step: "0.05", "aria-label": "白とみなす幅" });
    tolerance.addEventListener("change", () => store.set({ whiteTolerance: Number(tolerance.value) }));
    const white = group("白とみなす幅", h("div", { class: "range" }, h("span", {}, "真っ白だけ"), tolerance, h("span", {}, "灰色も含む")),
      h("p", { class: "note" }, "動かすと、見つかった範囲が画像の上ですぐに変わります。"));

    const status = h("p", { class: "count" });
    const copy = h("button", { class: "button", onclick: () => { if (store.current) actions.copyRegionsToAll(store.current); } }, icon("clone"), "全ページに同じ範囲を使う");
    const clear = h("button", { class: "button button--quiet", onclick: () => { if (store.current) store.setRegions(store.current, []); } }, "範囲を消す");
    const names = h("ol", { class: "names" });
    const nameNote = h("p", { class: "note" }, "名前を付けた範囲は、Excel の「項目」シートで 1 つの列になります（1 ページが 1 行）。");
    let shownNames = "";
    const renderNames = () => {
      const p = store.current;
      const manual = store.settings.regionMode === "manual" && Boolean(p?.regions.length);
      names.hidden = nameNote.hidden = !manual;
      const key = `${p?.key}:${JSON.stringify(p?.regions)}`;
      if (!manual || key === shownNames) return; // 入力中の欄を作り直さない
      shownNames = key;
      names.replaceChildren(...p!.regions.map((r, i) => {
        const input = h("input", { class: "field", value: r.name ?? "", placeholder: "例 品番", "aria-label": `範囲 ${i + 1} の名前` });
        const commit = () => {
          const name = input.value.trim();
          if (name === (r.name ?? "")) return;
          const regions = p!.regions.map((x) => (x === r ? { ...x, name } : x));
          store.setRegions(p!, regions);
          store.bus.emit("results");
        };
        input.addEventListener("focus", () => input.select());
        input.addEventListener("change", commit);
        input.addEventListener("keydown", (e) => {
          if (e.key !== "Enter" || e.isComposing) return;
          e.preventDefault();
          commit();
          names.querySelectorAll("input")[i + 1]?.focus();
        });
        return h("li", {}, input);
      }));
    };
    const now = group("このページの範囲", status, names, nameNote, h("div", { class: "row" }, copy, clear));
    body.append(group("どこを読むか", mode.el), white, now);

    const render = () => {
      const { regionMode, whiteTolerance } = store.settings;
      const p = store.current;
      mode.sync();
      tolerance.value = String(whiteTolerance);
      white.hidden = regionMode !== "white";
      now.hidden = regionMode === "all";
      copy.disabled = !p?.regions.length || store.pages.length < 2;
      clear.disabled = !p?.regions.length;
      renderNames();
      if (!p) { status.textContent = "ページを読み込むと表示します"; return; }
      const area = p.regions.reduce((a, r) => a + r.w * r.h, 0) / (p.width * p.height);
      status.textContent = p.regions.length ? `${p.regions.length} か所（面積の約 ${Math.max(1, Math.round(Math.min(1, area) * 100))}%）`
        : regionMode === "white" ? "白地が見つかりません。このままならページ全体を読みます" : "まだ指定がありません。このままならページ全体を読みます";
    };
    store.bus.on(["settings", "regions", "view", "pages"], render);
    render();
  },
});

register({
  id: "reading", label: "読み方", icon: "sliders",
  mount(body, ctx) {
    const { store, actions } = ctx;
    const s = store.settings;
    const parts = [
      { title: "読み比べ", ...segmented<EngineMode>("読み比べ", [
        { value: "compare", label: "両方で読む", note: "活字用と手書き用の両方で読み、違った行を「要確認」にします。手書きメモ向き。" },
        { value: "fast", label: "速さ優先", note: "活字用で読み、自信のない行だけ手書き用でも読みます。" },
        { value: "printed", label: "活字だけ", note: "印刷された文字だけのとき。いちばん速い方法です。" },
      ], () => s.engine, (v) => store.set({ engine: v })) },
      { title: "モデル", ...segmented<Quality>("モデル", [
        { value: "standard", label: "標準", note: "速さと精度のつり合いがよい、小さめのモデル。" },
        { value: "high", label: "高精度", note: "大きいモデル。時間は数倍かかります。" },
      ], () => s.quality, (v) => store.set({ quality: v })) },
      { title: "文字さがしの細かさ", ...segmented<number>("文字さがしの細かさ", [
        { value: 960, label: "粗い 960", note: "大きい文字の写真向き。速い。単位は画像の長辺の画素数です。" },
        { value: 1280, label: "標準 1280", note: "ふつうの写真・A4 の書類向き。" },
        { value: 1920, label: "細かい 1920", note: "小さい文字が多いとき。計算量は標準の約 2.3 倍。" },
      ], () => s.detectSize, (v) => store.set({ detectSize: v })) },
      { title: "文字の向き", ...segmented<Direction>("文字の向き", [
        { value: "auto", label: "自動", note: "縦に長い行が多ければ縦書きとみなし、右の行から順に並べます。" },
        { value: "horizontal", label: "横書き", note: "上から下、左から右に並べます。" },
        { value: "vertical", label: "縦書き", note: "右の行から左へ並べます。" },
      ], () => s.direction, (v) => store.set({ direction: v })) },
      { title: "PDF の埋め込み文字", ...segmented<EmbeddedMode>("PDF の埋め込み文字", [
        { value: "auto", label: "自動", note: "埋め込み文字を優先し、文字化けやスキャナーの隠し文字だけ OCR で読み直します。" },
        { value: "always", label: "必ず使う", note: "文字化けしていても、埋め込み文字をそのまま使います。" },
        { value: "never", label: "使わない", note: "すべて OCR で読みます。" },
      ], () => s.embedded, (v) => store.set({ embedded: v })) },
      { title: "使う装置", ...segmented<DeviceChoice>("使う装置", [
        { value: "auto", label: "自動", note: "初回に両方で計測し、速いほうを使います。" },
        { value: "gpu", label: "GPU", note: "使えないときは CPU に切り替え、その理由を結果に表示します。" },
        { value: "cpu", label: "CPU", note: "GPU が弱い PC や、GPU で不具合が出るとき。" },
      ], () => s.device, (v) => store.set({ device: v })) },
    ];
    const bench = h("div", { class: "bench" });
    const measure = h("button", { class: "button" }, icon("gauge-high"), "速さを測る");
    measure.addEventListener("click", async () => {
      measure.disabled = true;
      measure.replaceChildren(icon("spinner", "fa-spin"), "計測中");
      await actions.benchmark();
      measure.replaceChildren(icon("gauge-high"), "速さを測る");
      render();
    });
    const noise = h("input", { type: "range", min: "0", max: "0.9", step: "0.05", "aria-label": "写真の汚れとみなす信頼度" });
    noise.addEventListener("input", () => store.set({ noiseLimit: Number(noise.value) }));
    const noiseNote = h("p", { class: "note" });
    body.append(...parts.map((p) => group(p.title, p.el)), group("GPU と CPU の実測", bench, measure),
      group("写真の汚れを除く", h("div", { class: "range" }, h("span", {}, "除かない"), noise, h("span", {}, "多く除く")), noiseNote));

    const render = () => {
      parts.forEach((p) => p.sync());
      noise.value = String(s.noiseLimit);
      noiseNote.textContent = `信頼度 ${Math.round(s.noiseLimit * 100)}% 未満の行を、汚れや模様の読み違いとして分けます。読み直さずに反映します。`;
      const b = store.status?.benchmark;
      const busy = Boolean(store.job) || !store.status || ctx.backend.isDemo;
      measure.disabled = busy;
      measure.title = ctx.backend.isDemo ? "見本では計測できません" : store.job ? "読み取り中は計測できません" : "";
      const names = store.status?.gpuNames ?? [];
      bench.replaceChildren(
        h("p", { class: "note" }, `GPU：${names[0] ?? "見つかりません"}　／　CPU：${store.status?.cpuCores ?? "?"} コア使用`),
        ...(b ? [
          h("p", {}, `GPU ${b.gpuMs === null ? "使えません" : `${Math.round(b.gpuMs)} ミリ秒`}　CPU ${Math.round(b.cpuMs)} ミリ秒`),
          h("p", {}, icon("circle-check"), `自動では ${b.fastest === "gpu" ? "GPU" : "CPU"} を使います`),
          ...(b.gpuError ? [h("details", {}, h("summary", {}, "GPU が使えない理由"), h("p", { class: "note" }, b.gpuError))] : []),
        ] : [h("p", { class: "note" }, ctx.backend.isDemo ? "見本では計測できません" : "まだ測っていません")]));
    };
    store.bus.on(["settings", "status", "job"], render);
    render();
  },
});

export const displayPanel = (): void => register({
  id: "display", label: "表示", icon: "text-height",
  mount(body, { store }) {
    const density = segmented<Density>("文字と余白", [
      { value: "compact", label: "コンパクト", note: "一度に多くの行を見たいとき。" },
      { value: "standard", label: "標準" },
      { value: "comfortable", label: "ゆったり", note: "読みやすさ・押しやすさを優先します。" },
    ], () => store.settings.density, (v) => store.set({ density: v }));
    body.append(group("文字と余白", density.el));
    const render = () => { density.sync(); document.documentElement.dataset.density = store.settings.density; };
    store.bus.on("settings", render);
    render();
  },
});
