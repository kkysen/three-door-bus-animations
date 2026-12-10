// The interactive page: any number of buses at the same stop on a shared clock, and the door channels figure.

import {
  type Attrs,
  busFrame,
  busScene,
  channelFrame,
  channelScene,
  type El,
  serialize,
} from "./scene.ts";
import {
  BUSES,
  endOf,
  type Run,
  type Scenario,
  scenarioOf,
  simulate,
  VERSIONS,
  type Version,
} from "./sim.ts";

function need<T extends Element>(
  root: ParentNode,
  selector: string,
  type: { new (): T },
): T {
  const found = root.querySelector(selector);
  if (!(found instanceof type)) throw new Error(`missing ${selector}`);
  return found;
}

function mount(host: Element, svg: El): void {
  host.innerHTML = serialize(svg);
}

function byId(id: string): Element {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`missing #${id}`);
  return found;
}

function apply(target: Element, attrs: Attrs): void {
  for (const [k, v] of Object.entries(attrs)) target.setAttribute(k, String(v));
}

/** A new element with `props` set on it and `children` appended. */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

/** A bus's drawn parts that each frame changes. */
interface Parts {
  bus: Element;
  ghost: Element;
  leaves: Element[];
  riders: Element[];
}

/** One bus on the page: its stop, its run, and its section and time bar. */
interface Item {
  /** Unique for the page's life, so a bus's ids never clash with another's, even one removed. */
  uid: number;
  scenario: Scenario;
  run: Run | null;
  parts: Parts | null;
  section: HTMLElement;
  num: HTMLElement;
  title: HTMLElement;
  detail: HTMLElement;
  clock: HTMLElement;
  plan: HTMLElement;
  bar: HTMLElement;
  barLabel: HTMLElement;
  fill: HTMLElement;
  out: HTMLOutputElement;
}

const isVersion = (v: string): v is Version => VERSIONS.some((w) => w === v);
const busesHost = need(document, "#buses", HTMLElement);
const barsHost = need(document, ".bars", HTMLElement);

// Runs already simulated, by their scenario and the moment they run to, so a redraw only simulates what changed.
const cache = new Map<string, Run>();
function runOf(scenario: Scenario, end: number): Run {
  const key = `${JSON.stringify(scenario)}@${end}`;
  const found = cache.get(key);
  if (found !== undefined) return found;
  if (cache.size > 40) cache.clear();
  const run = simulate(scenario, end);
  cache.set(key, run);
  return run;
}

// The buses shown, the moment their runs end, and the slowest's dwell, which the time bars are scaled to.
const items: Item[] = [];
let nextUid = 0;
let END = 0;
let longest = 0;
let ticks: { tick: HTMLElement; at: number }[] = [];

/** A new bus at the end of the list, not yet drawn. */
function addBus(scenario: Scenario): Item {
  const num = h("span", { className: "num" });
  const title = h("span");
  const detail = h("span", { className: "detail" });
  const clock = h("span", { className: "clock" }, "0.0 s");
  const plan = h("div", { className: "plan" });
  const section = h(
    "section",
    { className: "bus" },
    h("header", {}, h("h2", {}, num, title, " ", detail), clock),
    h("div", { className: "stage" }, plan),
  );
  const barLabel = h("span");
  const fill = h("div", { className: "fill" });
  const out = h("output", {}, "0.0 s");
  const bar = h(
    "div",
    { className: "bar" },
    barLabel,
    h("div", { className: "track" }, fill),
    out,
  );
  busesHost.append(section);
  barsHost.append(bar);
  const item: Item = {
    uid: nextUid++,
    scenario,
    run: null,
    parts: null,
    section,
    num,
    title,
    detail,
    clock,
    plan,
    bar,
    barLabel,
    fill,
    out,
  };
  items.push(item);
  return item;
}

/** Draws `item`'s run anew, its ids prefixed with its uid. */
function mountBus(item: Item, run: Run): void {
  const prefix = `b${item.uid}`;
  const scene = busScene(
    run,
    `${run.bus.name}: riders leaving and boarding at a stop`,
    prefix,
  );
  mount(item.plan, scene.svg);
  const find = (id: unknown): Element =>
    need(item.plan, `[id="${String(id)}"]`, Element);
  item.run = run;
  item.parts = {
    bus: find(`${prefix}-bus`),
    ghost: find(`${prefix}-ghost`),
    leaves: scene.leaves.map((l) => find(l.attrs.id)),
    riders: scene.riders.map((r) => find(r.attrs.id)),
  };
}

/** Simulates every bus to the moment the slowest's run ends, and draws those whose runs changed. */
function drawAll(): void {
  END = endOf(items.map((i) => i.scenario));
  items.forEach((item, n) => {
    const run = runOf(item.scenario, END);
    if (run !== item.run) mountBus(item, run);
    const bus = BUSES[item.scenario.bus];
    item.num.textContent = String(n + 1);
    item.title.textContent = bus.name;
    item.detail.textContent = `· ${bus.detail}`;
    item.barLabel.textContent = `${n + 1} · ${bus.doors.length} doors`;
  });
  const dwells = items.map((i) => i.run?.dwell ?? 0);
  longest = Math.max(...dwells);
  const fastest = Math.min(...dwells);
  for (const item of items)
    item.bar.classList.toggle(
      "fastest",
      items.length > 1 && item.run?.dwell === fastest,
    );

  // A tick on the slowest bus's bar at the moment each faster bus leaves, shown once that moment comes.
  for (const { tick } of ticks) tick.remove();
  const slowest = items.find((i) => i.run?.dwell === longest);
  ticks = items
    .filter((i) => i !== slowest && i.run !== null)
    .map((i) => {
      const at = i.run?.dwell ?? 0;
      const tick = h("span", {
        className: "tick",
        hidden: true,
        title: `${items.indexOf(i) + 1}, ${BUSES[i.scenario.bus].name}, left at ${at.toFixed(1)} s`,
      });
      tick.style.left = `${longest > 0 ? (at / longest) * 100 : 0}%`;
      slowest?.fill.parentElement?.append(tick);
      return { tick, at };
    });
  scrub.max = String(END);
  t = Math.min(t, END);
}

/** Draws the page's buses in `version`, the default two until buses are configurable. */
function drawVersion(version: Version): void {
  if (items.length === 0)
    for (const bus of ["xd40", "urbino"] as const)
      addBus(scenarioOf(bus, version));
  for (const item of items) item.scenario = { ...item.scenario, version };
  drawAll();
  for (const note of document.querySelectorAll<HTMLElement>("[data-version]")) {
    note.hidden = note.dataset.version !== version;
  }
}

let speed = 3;
let t = 0;
let last: number | null = null;
let running = false;
/** Seconds the last frame holds before the stop plays again, as the SVG holds it. */
const HOLD = 3;
// Whether the stop plays again by itself once it ends: from Play or Replay until paused or dragged,
// and the wait to play it again, while the last frame holds.
let autoReplay = false;
let held: ReturnType<typeof setTimeout> | null = null;
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const pauseButton = need(document, "#pause", HTMLButtonElement);
const scrub = need(document, "#scrub", HTMLInputElement);
const scrubOut = need(document, "#scrub-out", HTMLOutputElement);

function show(): void {
  for (const s of items) {
    if (s.run === null || s.parts === null) continue;
    const f = busFrame(s.run, t);
    const p = s.parts;
    apply(p.bus, f.bus);
    apply(p.ghost, f.ghost);
    p.leaves.forEach((l, i) => apply(l, f.leaves[i] ?? {}));
    p.riders.forEach((r, i) => apply(r, f.riders[i] ?? {}));
    const dwell = s.run.dwell;
    const upTo = Math.min(t, dwell);
    s.clock.textContent =
      t >= dwell
        ? `Doors close at ${dwell.toFixed(1)} s`
        : `${upTo.toFixed(1)} s`;
    s.clock.classList.toggle("done", t >= dwell);
    s.fill.style.width = `${longest > 0 ? (upTo / longest) * 100 : 0}%`;
    s.out.textContent = `${upTo.toFixed(1)} s`;
  }
  for (const { tick, at } of ticks) tick.hidden = t < at;
  scrub.value = String(t);
  scrubOut.textContent = `${t.toFixed(1)} s`;
  scrub.setAttribute("aria-valuetext", `${t.toFixed(1)} seconds`);
  // While the last frame holds before the stop plays again, it is still playing, so the button pauses it.
  const playing = running || held !== null;
  const action = playing ? "Pause" : "Play";
  pauseButton.dataset.playing = String(playing);
  pauseButton.setAttribute("aria-label", action);
  pauseButton.title = action;
}

function frame(now: number): void {
  if (!running) return;
  const dt = last === null ? 0 : Math.min(0.1, (now - last) / 1000) * speed;
  last = now;
  t = Math.min(END, t + dt);
  if (t >= END) {
    running = false;
    if (autoReplay) {
      held = setTimeout(() => {
        held = null;
        replay();
      }, HOLD * 1000);
    }
  }
  show();
  if (running) requestAnimationFrame(frame);
}

function resume(): void {
  if (t >= END) t = 0;
  last = null;
  if (!running) {
    running = true;
    requestAnimationFrame(frame);
  }
  show();
}

function pause(): void {
  running = false;
  show();
}

function replay(): void {
  t = 0;
  resume();
}

/** Stops the stop from playing again by itself, until Play or Replay is pressed. */
function stopAutoReplay(): void {
  autoReplay = false;
  if (held !== null) {
    clearTimeout(held);
    held = null;
  }
}

// Play and Replay play the stop again by itself each time it ends, but with reduced motion, only once.
need(document, "#play", HTMLButtonElement).addEventListener("click", () => {
  stopAutoReplay();
  autoReplay = !reduce;
  replay();
});
pauseButton.addEventListener("click", () => {
  if (running || held !== null) {
    stopAutoReplay();
    pause();
  } else {
    autoReplay = !reduce;
    resume();
  }
});

// Dragging the slider pauses playback and shows that moment; letting go resumes it if it was playing,
// but no longer plays it again by itself.
let resumeAfterScrub = false;
const startScrub = (): void => {
  stopAutoReplay();
  if (running) {
    resumeAfterScrub = true;
    pause();
  }
};
scrub.addEventListener("pointerdown", startScrub);
scrub.addEventListener("input", () => {
  startScrub();
  t = Number(scrub.value);
  show();
});
const endScrub = (): void => {
  if (resumeAfterScrub) {
    resumeAfterScrub = false;
    resume();
  }
};
for (const type of ["change", "pointerup", "pointercancel"])
  scrub.addEventListener(type, endScrub);
need(document, "#speed", HTMLButtonElement).addEventListener("click", (e) => {
  speed = speed === 3 ? 1 : speed === 1 ? 6 : 3;
  if (e.currentTarget instanceof HTMLElement)
    e.currentTarget.textContent = `${speed}× speed`;
});

// Door channels, riders stepping through each channel, shown at 2× speed.
function channels(): void {
  const scene = channelScene();
  mount(need(document, "#channels .plan", HTMLElement), scene.svg);
  const riders = scene.riders.map((lane) =>
    lane.map((r) => byId(String(r.attrs.id))),
  );
  const draw = (tc: number): void => {
    channelFrame(tc).forEach((lane, li) => {
      lane.forEach((attrs, j) => {
        const r = riders[li]?.[j];
        if (r !== undefined) apply(r, attrs);
      });
    });
  };
  draw(0.6);
  if (reduce) return;
  let start: number | null = null;
  const tick = (now: number): void => {
    start ??= now;
    draw(((now - start) / 1000) * 2);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Plays the stop from its start, or, with reduced motion, where nothing moves until asked to, shows it as it ends. */
function restart(): void {
  stopAutoReplay();
  if (reduce) {
    running = false;
    t = END;
    show();
  } else {
    autoReplay = true;
    replay();
  }
}

// Choosing a version draws it and plays it from its start.
const choices = [
  ...document.querySelectorAll<HTMLInputElement>('input[name="version"]'),
];
const chosen = (): Version => {
  const value = choices.find((c) => c.checked)?.value ?? "";
  return isVersion(value) ? value : "conservative";
};
for (const choice of choices) {
  choice.addEventListener("change", () => {
    drawVersion(chosen());
    restart();
  });
}

channels();
// The version checked, which a browser may keep from before a reload.
drawVersion(chosen());
restart();
