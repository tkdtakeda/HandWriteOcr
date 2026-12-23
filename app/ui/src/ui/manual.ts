import { h, icon } from "../core/dom.ts";
import { allFormats } from "../output/formats.ts";
import { load, save } from "../core/settings.ts";

interface Chapter { group: string; title: string; body: string[] }
const list = (): Chapter[] => [
  { group: "はじめに", title: "3 分で使う", body: [
    "1. 写真や PDF を画面に入れます（ドラッグ＆ドロップ・Ctrl+V・ファイル選択）。",
    "2. 右上の青いボタンを押すと読み取ります。",
    "3. 同じボタンが「要確認 ○ 件を直す」に変わります。押すと、直すべき行へ順に移ります。切り抜いた絵と見比べ、正しければそのまま Enter、違えば直して Enter。",
    "4. 最後に「結果をコピーする」に変わります。Excel やメモ帳に貼り付けられます。",
  ] },
  { group: "はじめに", title: "ファイルの扱い", body: [
    "読み取りはすべてこの PC の中で行い、画像も文字も外部には送信しません。インターネット接続も不要です。",
    "対応形式：PNG・JPEG・BMP・GIF・TIFF（1 枚目のみ）・WebP・PDF。iPhone の HEIC は未対応です。JPEG に変換してください。",
    "一覧から外しても、元のファイルは消えません。",
    "前回の続き：同じファイルを開くと、前回の読み取り結果と修正が戻ります。名前を変えたファイルでも、中身が同じなら戻ります。使わないときは、通知の「使わない」を押します。残すのは文字だけで、画像は残しません。「ファイル」パネルの下で、残さない設定や、まとめて消すこともできます。",
  ] },
  { group: "読み取る", title: "範囲をしぼる", body: [
    "「範囲」パネルで「全体」「白地だけ」「手で指定」を選びます。",
    "白地だけ：紙・ラベル・付せんなどの白い部分を自動で探します。うまく見つからないときは「白とみなす幅」を動かしてください。余分な範囲は、枠の右上の × で外せます。",
    "手で指定：画像の上の「範囲を描く」を押し、ドラッグで囲みます。「全ページに同じ範囲を使う」で、同じ様式の書類に使い回せます。",
  ] },
  { group: "読み取る", title: "読み方と装置", body: [
    "「両方で読む」は、活字用と手書き用の 2 つで読み、結果が違う行を「要確認」にします。手書きメモではこの方式がおすすめです。",
    "装置は「自動」なら、初回に GPU と CPU の速さを実測して速いほうを使います。GPU の種類や画像の大きさによっては、CPU のほうが速いこともあります。",
    "PDF に文字が埋め込まれていれば OCR をせずに取り出します。文字化けや、スキャナーが付けた隠し文字は OCR で読み直し、その旨を結果の上に表示します。",
  ] },
  { group: "直す", title: "癖を覚えさせる", body: [
    "結果の欄で文字を直すと、読み違いを自動で覚え、同じ間違いをしているほかの行にもすぐ反映します。覚えたくないときは、通知の「覚えない」を押します。",
    "癖は「書き手」ごとに分けて覚えます。「読み替え」パネルで名前を足し、結果の上の「書き手」で切り替えます。",
    "「よく書く語」に現場の用語を登録すると、似た読み取り結果をその語に寄せます。自信を持って読めた文字は勝手に変えません。",
    "数字だけの違い（日付や数量の訂正）は、癖として覚えません。",
    "読み替えた行には必ず「○→△」と表示され、「元に戻す」で元の読み取りに戻せます。",
  ] },
  { group: "直す", title: "キー操作", body: [
    "Enter：確定して次へ　／　Shift+Enter・↑：前の行　／　↓：次の行　／　Esc：打ち直しを取り消す",
    "PageUp・PageDown：前後のページ　／　Ctrl+V：画像を貼り付け　／　Ctrl+O：ファイルを開く",
  ] },
  { group: "仕上げ", title: "探す・数える", body: [
    "「さがす」パネルに言葉を入れると、読み取りずみの全ページから探します。押すと、その写真の行へ移ります。全角・半角や大文字・小文字の違いは気にしなくてかまいません。",
    "「よく書く語の数」には、語ごとに何ページに出てくるかが並びます。押すと、その語を探します。",
  ] },
  { group: "仕上げ", title: "保存する", body: [
    `保存形式：${allFormats().map((f) => f.label).join("・")}。読み取りずみの全ページをまとめて保存します。`,
    "一覧は、写真 1 枚を 1 行にまとめた CSV です。撮影日時（写真に記録がある場合）、書かれた文字、よく書く語が並びます。",
    "CSV には、元の読み取り・信頼度・画像の中の位置も入ります。Excel で開いても文字化けしません。",
  ] },
  { group: "仕上げ", title: "時間を短くする", body: [
    "「計測」パネルに、工程ごとの時間と、速くするためのヒントが出ます。ヒントのボタンで設定を変え、読み直して比べてください。",
    "「設定ごとの平均」は速い順に並びます。CSV で保存すれば、Excel で詳しく比べられます。",
    "「読み取りの正しさ」は、確認した行を正解とみなして計算します。設定を変えて比べるときは、同じ写真で、すべての行を確認してください。",
  ] },
];

export function createManual(): () => void {
  const chapters = list();
  let current = Math.min(load("manual", 0), chapters.length - 1);
  const nav = h("nav", { "aria-label": "目次" });
  const body = h("article");
  const search = h("input", { class: "field", type: "search", placeholder: "言葉で探す", "aria-label": "使い方を言葉で探す" });
  const dialog = h("dialog", { class: "manual" },
    h("header", {}, h("h2", {}, icon("circle-question"), "使い方"), h("button", { class: "icon-button", "aria-label": "閉じる", title: "閉じる（Esc）", onclick: () => dialog.close() }, icon("xmark"))),
    h("div", { class: "manual__body" }, h("div", { class: "manual__nav" }, search, nav), body));
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  document.body.append(dialog);

  const render = () => {
    const q = search.value.trim().normalize("NFKC").toLowerCase();
    const hits = chapters.map((c, i) => ({ c, i })).filter(({ c }) => !q || (c.title + c.body.join("")).normalize("NFKC").toLowerCase().includes(q));
    let last = "";
    nav.replaceChildren(...hits.flatMap(({ c, i }) => {
      const head = c.group === last ? [] : [h("h3", {}, c.group)];
      last = c.group;
      return [...head, h("button", { class: "manual__item", "aria-current": i === current ? "true" : undefined, onclick: () => { current = i; save("manual", i); render(); } }, c.title)];
    }), ...(hits.length ? [] : [h("p", { class: "note" }, "見つかりませんでした（0 件）")]));
    const c = chapters[current]!;
    body.replaceChildren(h("h3", {}, c.title), ...c.body.map((t) => h("p", {}, t)));
  };
  search.addEventListener("input", render);
  return () => { render(); dialog.showModal(); };
}
