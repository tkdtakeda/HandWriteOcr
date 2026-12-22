import { h, icon } from "../core/dom.ts";

export interface Notice {
  kind: "success" | "info" | "warn" | "error";
  text: string;
  detail?: string;
  action?: { label: string; run: () => void };
  onClose?: () => void;
}
export type Notify = (n: Notice) => void;

const LOOK = {
  success: { icon: "circle-check", label: "完了" },
  info: { icon: "circle-info", label: "お知らせ" },
  warn: { icon: "triangle-exclamation", label: "注意" },
  error: { icon: "circle-xmark", label: "失敗" },
};

export function createToasts(root: HTMLElement): Notify {
  return (n) => {
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      el.remove();
      n.onClose?.();
    };
    const look = LOOK[n.kind];
    const el = h("div", { class: `toast toast--${n.kind}`, role: n.kind === "error" ? "alert" : "status" },
      icon(look.icon),
      h("div", { class: "toast__body" },
        h("p", {}, h("b", {}, `${look.label}：`), n.text),
        n.detail ? h("pre", {}, n.detail) : null),
      n.action ? h("button", { class: "button button--small", onclick: () => { n.action!.run(); close(); } }, icon("rotate-left"), n.action.label) : null,
      h("button", { class: "icon-button", "aria-label": "閉じる", title: "閉じる", onclick: close }, icon("xmark")));
    root.append(el);
    while (root.children.length > 2) (root.firstElementChild!.querySelector(".icon-button") as HTMLElement).click();
    // 失敗は読み終わる前に消えないよう、自分で閉じるまで残す
    if (n.kind !== "error") {
      let timer = setTimeout(close, n.action ? 9000 : 5000);
      el.addEventListener("mouseenter", () => clearTimeout(timer));
      el.addEventListener("mouseleave", () => { timer = setTimeout(close, 3000); });
    }
  };
}
