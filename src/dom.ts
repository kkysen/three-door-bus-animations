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
