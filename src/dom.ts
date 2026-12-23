// What the pages share: DOM lookups, drawing a scene into the page, and telling a parent frame the page's height.

import { type Attrs, type El, serialize } from "./scene.ts";

export function need<T extends Element>(
  root: ParentNode,
  selector: string,
  type: { new (): T },
): T {
  const found = root.querySelector(selector);
  if (!(found instanceof type)) throw new Error(`missing ${selector}`);
  return found;
}

/** A new element with `props` and `children`. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

/** Gives each control with an info panel its own id, as the page can show several buses. */
let infoFields = 0;

/**
 * `control` under its label and an (i) button,
 * which shows or hides `info` below the control; Escape hides it too.
 * The button sits outside the `<label>`, so the label still names the control.
 */
export function infoField(
  label: string,
  control: HTMLSelectElement | HTMLInputElement,
  ...info: (Node | string)[]
): HTMLDivElement {
  const id = `field-${++infoFields}`;
  control.id = id;
  const panel = h(
    "div",
    { className: "info", id: `${id}-info`, hidden: true },
    ...info,
  );
  const button = h("button", { type: "button", className: "info-toggle" }, "i");
  button.setAttribute("aria-label", `About ${label}`);
  button.setAttribute("aria-controls", panel.id);
  button.setAttribute("aria-expanded", "false");
  const show = (open: boolean): void => {
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  };
  button.addEventListener("click", () =>
    show(button.getAttribute("aria-expanded") !== "true"),
  );
  const out = h(
    "div",
    { className: "field" },
    h(
      "div",
      { className: "field-head" },
      h("label", { htmlFor: id }, label),
      button,
    ),
    control,
    panel,
  );
  out.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || panel.hidden) return;
    show(false);
    button.focus();
  });
  return out;
}

export function mount(host: Element, svg: El): void {
  host.innerHTML = serialize(svg);
}

export function byId(id: string): Element {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`missing #${id}`);
  return found;
}

export function apply(target: Element, attrs: Attrs): void {
  for (const [k, v] of Object.entries(attrs)) target.setAttribute(k, String(v));
}

/** In a frame, tells the page around it the height of `main` whenever that changes, so the frame can fit it. */
export function postHeight(): void {
  if (window.parent === window) return;
  const main = need(document, "main", HTMLElement);
  let posted = 0;
  new ResizeObserver(() => {
    const height = Math.ceil(main.getBoundingClientRect().height);
    if (height === posted) return;
    posted = height;
    window.parent.postMessage({ type: "three-door-bus:height", height }, "*");
  }).observe(main);
}
