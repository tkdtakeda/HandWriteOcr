import { clock, h, icon } from "../core/dom.ts";
import type { Page } from "../core/store.ts";
import { copyResults } from "./results.ts";
import type { Context } from "./context.ts";

const STAGES: Record<string, string> = {
  "": "画像を準備中", benchmark: "GPU と CPU の速さを計測中（初回だけ）", load: "モデルを読み込み中",
  detect: "文字を探しています", printed: "活字用で読んでいます", handwriting: "手書き用で読んでいます",
};
/** これだけ更新がなければ、止まっている可能性を知らせる */
const STALL_MS = 15000;

interface Cta { label: string; icon: string; run: () => void }

export function createTopbar(root: HTMLElement, ctx: Context): void {
  const { store, actions } = ctx;
  const cta = h("button", { class: "button button--primary cta" });
  const single = h("button", { class: "button", onclick: () => { if (store.current) void actions.read([store.current]); } });
  const jobBox = h("div", { class: "job", "aria-live": "polite" });
  root.append(
    h("div", { class: "brand" }, icon("pen-to-square"), h("span", {}, "文字読み取り"), ctx.backend.isDemo ? h("span", { class: "tag", title: "Edge で直接開いた見本です。サンプルだけ試せます" }, "見本") : null),
    jobBox, h("div", { class: "topbar__actions" }, single, cta));

  let run = () => {};
  cta.addEventListener("click", () => run());

  const needsRead = (p: Page) => p.status === "new" || p.status === "failed" || store.isStale(p);
  const next = (): Cta => {
    if (!store.pages.length) return { label: "ファイルを開く", icon: "folder-open", run: ctx.pickFiles };
    const unread = store.pages.filter(needsRead);
    if (unread.length) return { label: `${unread.length} ページを読み取る`, icon: "play", run: () => void actions.read(unread) };
    const check = store.toCheck().length;
    if (check) return { label: `要確認 ${check} 件を直す`, icon: "list-check", run: () => { if (actions.nextCheck()) ctx.focusLine(); } };
    return { label: "結果をコピーする", icon: "copy", run: () => void copyResults(ctx, store.pages) };
  };

  const render = () => {
    const job = store.job ?? store.loading;
    const c: Cta = job
      ? { label: job.cancelling ? "中止処理中" : "中止する", icon: job.cancelling ? "hourglass-half" : "stop", run: () => actions.cancel() }
      : next();
    run = c.run;
    cta.replaceChildren(icon(c.icon), c.label);
    cta.disabled = Boolean(job?.cancelling) || Boolean(store.statusError);
    cta.title = store.statusError;
    const p: Page | null = store.current;
    // 主要動作が同じ 1 ページを指すときは、二つ並べない
    const unread = store.pages.filter(needsRead);
    single.hidden = Boolean(job) || !p || (unread.length === 1 && unread[0] === p);
    single.replaceChildren(icon("rotate-right"), p?.result ? "このページを読み直す" : "このページだけ読む");
    renderJob();
  };

  const renderJob = () => {
    const { job, loading } = store;
    jobBox.hidden = !job && !loading;
    if (loading) {
      jobBox.replaceChildren(
        h("div", { class: "job__text" }, h("b", {}, `読み込み中 ${loading.done} / ${loading.total} 件`)),
        h("div", { class: "bar" }, h("div", { style: `width:${(loading.done / loading.total) * 100}%` })));
      return;
    }
    if (!job) return;
    const quiet = Date.now() - job.updatedAt;
    const inner = job.count ? job.done / job.count : 0;
    // 1 ページの中は「活字」「手書き」で段階が変わり総量が読めないため、割合はページ数だけで出す
    const ratio = (job.current - 1) / job.total;
    const seconds = Math.floor((Date.now() - job.startedAt) / 1000);
    // 1 ページ目はモデルの準備を含んで長いので、2 ページ終わってから見積もる
    const finished = job.current - 1;
    const left = finished >= 2 && !job.cancelling ? Math.ceil(((seconds / finished) * (job.total - finished)) / 10) * 10 : 0;
    jobBox.replaceChildren(
      h("div", { class: "job__text" },
        icon("spinner", "fa-spin"),
        h("b", {}, job.cancelling ? "中止処理中" : `${job.current} / ${job.total} ページ目`),
        h("span", {}, `${STAGES[job.stage] ?? job.stage}${job.count ? ` ${job.done} / ${job.count}` : ""}`),
        h("span", { class: "muted" }, `経過 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}${left ? `　残り約 ${left < 60 ? `${left} 秒` : `${Math.ceil(left / 60)} 分`}` : ""}`),
        quiet > STALL_MS ? h("span", { class: "warn-text" }, icon("triangle-exclamation"), `${clock(new Date(job.updatedAt))} から進捗が更新されていません`) : null),
      h("div", { class: `bar${job.total === 1 && !job.count ? " bar--unknown" : ""}` },
        h("div", { style: `width:${Math.round((job.total === 1 ? inner : ratio) * 100)}%` })));
  };
  setInterval(() => { if (store.job) renderJob(); }, 1000);
  store.bus.on(["pages", "results", "settings", "regions", "job", "status", "view"], render);
  render();
}
