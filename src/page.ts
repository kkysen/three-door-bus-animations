// The bus stop page: any number of buses at the same stop on a shared clock.

import { apply, h, mount, need, postHeight } from "./dom.ts";
import { busesSvg } from "./export.ts";
import {
  type Arrival,
  busFrame,
  busScene,
  planHeight,
  planLength,
} from "./scene.ts";
import { isArticulated, parseChoices, withChoices } from "./savings.ts";
import { savingsSection } from "./savings-section.ts";
import {
  clampRiders,
  DEFAULT_METHOD,
  formatSearch,
  isBusKey,
  isFareMethod,
  isVersion,
  parseSettings,
} from "./settings.ts";
import {
  ALIGHT,
  ALIGHT_FRONT,
  BOARD,
  BUSES,
  capacityOf,
  mostBoarding,
  seatsOf,
  DOOR_OPEN,
  ease,
  endOf,
  type BusKey,
  type Fare,
  FARE_METHODS,
  LEAD,
  PULL_IN,
  type Run,
  type Scenario,
  simulate,
} from "./sim.ts";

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
  /** The height its plan is drawn at, m: every bus's the same, so they line up. */
  height: number;
  /** The bus length its plan makes room for, m. */
  length: number;
  parts: Parts | null;
  section: HTMLElement;
  num: HTMLElement;
  /** The bus's settings in words, shown in place of its controls when they are locked. */
  summary: HTMLElement;
  /** The button that opens its controls on a phone. */
  settings: HTMLElement;
  title: HTMLElement;
  /** The bus's shorter name, shown in the title's place on a phone. */
  short: HTMLElement;
  detail: HTMLElement;
  clock: HTMLElement;
  plan: HTMLElement;
  bar: HTMLElement;
  barLabel: HTMLElement;
  /** The whole stop's length on the bar, shown from the start, so the buses compare without waiting. */
  total: HTMLElement;
  fill: HTMLElement;
  /** The bus's dwell, s, shown from the start. */
  out: HTMLOutputElement;
  /** Sets the bus's controls to its scenario. */
  sync: () => void;
}

const busesHost = need(document, "#buses", HTMLElement);
const barsHost = need(document, ".bars", HTMLElement);
const verdict = need(document, "#verdict", HTMLElement);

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
// The bus pulls in over `PULL_IN` s, slowing evenly to a stop from `APPROACH` m out, then its doors open over `DOOR_OPEN` s,
// all before the clock starts: `t` is the page's time, and the stop's is `t - LEAD`.
const APPROACH = 12;

/** Which bus leaves first and by how much, in a sentence for each length of bus that has two; empty for one bus. */
function verdictOf(scenarios: Scenario[], dwells: number[]): string {
  // As the clocks show them, so the difference is the one the reader would work out.
  const buses = scenarios.map(({ bus }, i) => ({
    bus,
    name: `${BUSES[bus].short} (bus ${i + 1})`,
    at: Number((dwells[i] ?? 0).toFixed(1)),
  }));
  const sizes = [false, true]
    .map((long) => buses.filter(({ bus }) => isArticulated(bus) === long))
    .filter((group) => group.length > 1);
  return (sizes.length > 0 ? sizes : [buses])
    .filter((group) => group.length > 1)
    .map((group) => {
      const [first, ...rest] = [...group].sort((a, b) => a.at - b.at);
      const last = rest.at(-1);
      if (first === undefined || last === undefined) return "";
      if (first.at === last.at)
        return `The ${first.name} and ${last.name} leave at the same time.`;
      return `The ${first.name} leaves ${(last.at - first.at).toFixed(1)} s before the ${last.name}.`;
    })
    .join(" ");
}

let END = 0;
let longest = 0;
let ticks: { tick: HTMLElement; at: number }[] = [];

/** On a phone, opens `item`'s controls and closes any other bus's, as they open in the same place; none for `null`. */
function openSettings(item: Item | null): void {
  for (const i of items) {
    i.section.classList.toggle("open", i === item);
    i.settings.setAttribute("aria-expanded", String(i === item));
  }
}

/** A new bus at the end of the list, not yet drawn. */
function addBus(scenario: Scenario): Item {
  const num = h("span", { className: "num" });
  const summary = h("p", { className: "summary" });
  const title = h("span", { className: "full" });
  const short = h("span", { className: "short" });
  const detail = h("span", { className: "detail" });
  const clock = h("span", { className: "clock" }, "0.0 s");
  const plan = h("div", { className: "plan" });
  const stage = h("div", { className: "stage" }, plan);
  // Shown only on a phone, where the controls are folded away until asked for.
  const settings = h(
    "button",
    { type: "button", className: "secondary settings" },
    "Settings",
  );
  settings.setAttribute("aria-expanded", "false");
  settings.addEventListener("click", () =>
    openSettings(section.classList.contains("open") ? null : item),
  );
  const section = h(
    "section",
    { className: "bus" },
    h(
      "header",
      {},
      h("h2", {}, num, title, short, " ", detail),
      clock,
      settings,
    ),
    summary,
    stage,
  );
  const barLabel = h("span", { className: "bar-label" });
  const total = h("div", { className: "total" });
  const fill = h("div", { className: "fill" });
  const out = h("output", {}, "0.0 s");
  const bar = h(
    "div",
    { className: "bar" },
    barLabel,
    h("div", { className: "track" }, total, fill),
    out,
  );
  busesHost.append(section);
  barsHost.append(bar);
  const item: Item = {
    uid: nextUid++,
    scenario,
    run: null,
    height: 0,
    length: 0,
    parts: null,
    section,
    num,
    summary,
    settings,
    title,
    short,
    detail,
    clock,
    plan,
    bar,
    barLabel,
    total,
    fill,
    out,
    sync: () => {},
  };
  stage.append(setupFor(item));
  items.push(item);
  return item;
}

/** `s`'s settings in a line: riders, fares, and crowding where it applies. */
function summaryOf(s: Scenario): string {
  const riders = `${s.onBoard} onboard, ${s.alighting} off, ${s.boarding} on`;
  if (s.fare.policy === "front")
    return `${riders} · Front-door boarding, ${FARE_METHODS[s.fare.method].label.toLowerCase()}`;
  const fare = FARES.find(([p]) => p === s.fare.policy)?.[1] ?? "";
  return `${riders} · ${fare} · ${s.version === "split" ? "Split on/off" : "Same on/off"}`;
}

/** A dropdown of `options`, each a value and its label. */
function select(options: [string, string][]): HTMLSelectElement {
  return h(
    "select",
    {},
    ...options.map(([value, label]) => h("option", { value }, label)),
  );
}

/** `control` under its label. */
const field = (label: string, control: HTMLElement): HTMLLabelElement =>
  h("label", { className: "field" }, h("span", {}, label), control);

/** A link to page 6-`n` of the TCQSM 4th edition online, whose pages are numbered through the book from 310 + `n`. */
const tcqsm = (n: number): HTMLAnchorElement =>
  h(
    "a",
    {
      href: `https://www.nationalacademies.org/read/29449/chapter/7#${310 + n}`,
      target: "_blank",
      rel: "noopener",
    },
    `p. 6-${n}`,
  );

/** `text` as a link to the door channels page, in a new tab, as this page can be embedded. */
const channelsLink = (text: string): HTMLAnchorElement =>
  h("a", { href: "door-channels/", target: "_blank", rel: "noopener" }, text);

/** Gives each control with an info panel its own id, as the page can show several buses. */
let infoFields = 0;

/**
 * `control` under its label and an (i) button,
 * which shows or hides `info` below the control; Escape hides it too.
 * The button sits outside the `<label>`, so the label still names the control.
 */
function infoField(
  label: string,
  control: HTMLSelectElement,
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

const secs = (seconds: number): string => `${seconds} s`;

/** What the fare choices mean, for the Fares field's info panel. */
const faresInfo = (): (Node | string)[] => [
  h(
    "p",
    {},
    "A ",
    channelsLink("door channel"),
    " is a path for one person at a time. Time for each rider to get on through one (TCQSM ",
    tcqsm(10),
    "):",
  ),
  h(
    "ul",
    {},
    h(
      "li",
      {},
      `Off-board (fare paid before boarding): ${secs(BOARD)}, every door`,
    ),
    h(
      "li",
      {},
      `All-door boarding: ${secs(FARE_METHODS.smartCard.seconds)}, every door, a card reader at each`,
    ),
    h(
      "li",
      {},
      "Front-door boarding: the front door only. The time depends on how riders pay.",
    ),
  ),
  h(
    "p",
    {},
    `Getting off: ${secs(ALIGHT_FRONT)} at the front door, ${secs(ALIGHT)} at the others.`,
  ),
];

/** What the door choices mean, for the Doors field's info panel. */
const doorsInfo = (): (Node | string)[] => [
  h(
    "p",
    {},
    "Buses are ordered with different door types. They change how the doors are drawn, not the times.",
  ),
  h(
    "ul",
    {},
    ...Object.values(BUSES).flatMap((b) =>
      b.doorSets.map((d) =>
        h("li", {}, `${b.name}, ${d.label}: ${d.types.join(", ")}.`),
      ),
    ),
  ),
];

/** What the busiest channel choices mean, for its info panel. */
const busiestInfo = (): (Node | string)[] => [
  h(
    "p",
    {},
    "Each ",
    channelsLink("channel"),
    " of the busiest door gets a share of riders set by the TCQSM, and the other doors split the rest evenly (",
    tcqsm(78),
    ").",
  ),
  h(
    "ul",
    {},
    h(
      "li",
      {},
      "Same on/off: one door is busiest for getting both off and on. The TCQSM calls this conservative.",
    ),
    h(
      "li",
      {},
      "Split on/off: the front door is busiest for getting on. For getting off, it is the rear door on the Xcelsior 40 (we assume riders keep right) the middle door on the Urbino 12, and the second door on the articulated buses (our choices).",
    ),
  ),
];

const FARES: [Fare["policy"], string][] = [
  ["offboard", "Off-board"],
  ["tap", "All-door boarding"],
  ["front", "Front-door boarding"],
];

/** `item`'s controls, which change its scenario and redraw the page; sets `item.sync`. */
function setupFor(item: Item): HTMLElement {
  const bus = select(Object.entries(BUSES).map(([k, b]) => [k, b.name]));
  const count = (): HTMLInputElement =>
    h("input", { type: "number", min: "0", step: "1", inputMode: "numeric" });
  const onBoard = count();
  const off = count();
  const on = count();
  const holds = h("span", { className: "holds" });
  const fare = select(FARES);
  const method = select(
    Object.entries(FARE_METHODS).map(([k, m]) => [k, m.label]),
  );
  method.value = DEFAULT_METHOD;
  const crowd = select([
    ["conservative", "Same on/off"],
    ["split", "Split on/off"],
  ]);
  const doors = select([]);
  const doorsField = infoField("Doors", doors, ...doorsInfo());
  doorsField.classList.add("doors");
  const methodField = field("Paid by", method);
  const crowdField = infoField("Busiest channel", crowd, ...busiestInfo());
  const remove = h(
    "button",
    { type: "button", className: "secondary remove" },
    "Remove",
  );
  const num = h("span", { className: "num" });
  const done = h("button", { type: "button", className: "done" }, "Done");
  done.addEventListener("click", () => {
    openSettings(null);
    item.settings.focus({ preventScroll: true });
  });
  const riders = h(
    "fieldset",
    { className: "riders" },
    h("legend", {}, "Riders", holds),
    field("Onboard", onBoard),
    field("Off", off),
    field("On", on),
  );
  const form = h(
    "div",
    { className: "setup" },
    h("div", { className: "setup-head" }, num, field("Bus", bus), done),
    riders,
    doorsField,
    infoField("Fares", fare, ...faresInfo()),
    methodField,
    crowdField,
    remove,
  );

  item.sync = () => {
    const s = item.scenario;
    num.textContent = String(items.indexOf(item) + 1);
    bus.value = s.bus;
    onBoard.value = String(s.onBoard);
    off.value = String(s.alighting);
    on.value = String(s.boarding);
    const capacity = capacityOf(s.bus);
    for (const input of [onBoard, off, on]) input.max = String(capacity);
    on.max = String(mostBoarding(s.bus));
    holds.textContent = `${seatsOf(s.bus)} seats, ${capacity} in all`;
    doors.replaceChildren(
      ...BUSES[s.bus].doorSets.map((d) =>
        h("option", { value: d.id }, d.label),
      ),
    );
    doors.value = s.doors;
    fare.value = s.fare.policy;
    if (s.fare.policy === "front") method.value = s.fare.method;
    crowd.value = s.version;
    // The crowding versions come from Exhibit 6-49, which the front door policy does not use.
    methodField.hidden = s.fare.policy !== "front";
    crowdField.hidden = s.fare.policy === "front";
    remove.disabled = items.length < 2;
    item.summary.textContent = summaryOf(s);
  };

  /** The scenario the controls show, `changed` the one just set, kept within the bus. */
  const read = (changed: EventTarget | null): Scenario => {
    const prev = item.scenario;
    const n = (input: HTMLInputElement, was: number): number =>
      input.value === "" || !Number.isFinite(Number(input.value))
        ? was
        : Number(input.value);
    const policy = fare.value;
    const m = isFareMethod(method.value) ? method.value : DEFAULT_METHOD;
    const nextBus = isBusKey(bus.value) ? bus.value : prev.bus;
    const next: Scenario = {
      bus: nextBus,
      // The options are the previous bus's until the next sync, so a new bus starts with its first.
      doors:
        nextBus === prev.bus
          ? doors.value
          : (BUSES[nextBus].doorSets[0]?.id ?? ""),
      onBoard: n(onBoard, prev.onBoard),
      alighting: n(off, prev.alighting),
      boarding: n(on, prev.boarding),
      version: isVersion(crowd.value) ? crowd.value : prev.version,
      fare:
        policy === "front"
          ? { policy, method: m }
          : policy === "tap"
            ? { policy }
            : { policy: "offboard" },
    };
    // More riders getting off than are on board means more on board, rather than fewer getting off.
    if (changed === off && next.alighting > next.onBoard)
      next.onBoard = next.alighting;
    return clampRiders(next);
  };

  form.addEventListener("change", (e) => {
    item.scenario = read(e.target);
    changed();
  });
  remove.addEventListener("click", () => {
    if (items.length < 2) return;
    items.splice(items.indexOf(item), 1);
    item.section.remove();
    item.bar.remove();
    changed();
  });
  return form;
}

/** What the buses would save New York, whose choices change only the numbers and the URL, not the animation. */
const saved = savingsSection(
  need(document, "#savings", HTMLElement),
  parseChoices(location.search),
  () => writeUrl(),
  () => {
    showBuses(PRESETS.both ?? []);
    need(document, "#savings", HTMLElement).scrollIntoView();
  },
);

/** The buses each button above the animation compares: New York's, then the one with more doors. */
const PRESETS: Record<string, BusKey[]> = {
  standard: ["xd40", "urbino"],
  articulated: ["xd60", "urbino18"],
  both: ["xd40", "urbino", "xd60", "urbino18"],
};
const presets = [
  ...document.querySelectorAll<HTMLButtonElement>("#presets button"),
];

/** Shows `buses` in place of the page's, with the first bus's riders, fares, and crowding. */
function showBuses(buses: BusKey[]): void {
  const first = items[0]?.scenario;
  if (first === undefined) return;
  for (const { section, bar } of items.splice(0)) {
    section.remove();
    bar.remove();
  }
  for (const bus of buses)
    addBus(
      clampRiders({ ...first, bus, doors: BUSES[bus].doorSets[0]?.id ?? "" }),
    );
  changed();
}

for (const button of presets)
  button.addEventListener("click", () =>
    showBuses(PRESETS[button.value] ?? []),
  );

/** Puts the buses and the savings' choices into the URL. */
function writeUrl(): void {
  history.replaceState(
    history.state,
    "",
    formatSearch(
      withChoices(location.search, saved.choices()),
      items.map((i) => i.scenario),
    ) + location.hash,
  );
}

/**
 * Redraws the page after its buses or their settings change, and plays the stop from its start,
 * writing the settings into the URL unless they came from it.
 */
function changed(fromUrl = false): void {
  drawAll();
  if (!fromUrl) writeUrl();
  saved.update(items.map((i) => i.scenario));
  for (const item of items) item.sync();
  const buses = items.map((i) => i.scenario.bus).join();
  for (const b of presets)
    b.setAttribute("aria-pressed", String(PRESETS[b.value]?.join() === buses));
  restart();
}

/** Draws `item`'s run anew, its ids prefixed with its uid. */
function mountBus(item: Item, run: Run, height: number, length: number): void {
  const prefix = `b${item.uid}`;
  const scene = busScene(
    run,
    `${run.bus.name}: riders leaving and boarding at a stop`,
    prefix,
    height,
    length,
  );
  item.height = height;
  item.length = length;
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

/** Simulates every bus to the moment the slowest's run ends, and draws those whose runs or plan height changed. */
function drawAll(): void {
  END = endOf(items.map((i) => i.scenario)) + LEAD;
  const runs = items.map((item) => runOf(item.scenario, END - LEAD));
  // Every bus's sidewalk is as deep as the deepest line waiting to board at any of them.
  const height = planHeight(runs);
  // And its road as long as the longest needs, so every bus is drawn to one scale.
  const length = planLength(runs);
  items.forEach((item, n) => {
    const run = runs[n] as Run;
    if (run !== item.run || height !== item.height || length !== item.length)
      mountBus(item, run, height, length);
    const bus = BUSES[item.scenario.bus];
    item.num.textContent = String(n + 1);
    item.title.textContent = bus.name;
    item.short.textContent = bus.short;
    item.detail.textContent = `· ${bus.detail}`;
    item.barLabel.replaceChildren(
      h("span", { className: "num" }, String(n + 1)),
      h("span", {}, bus.short),
      h("small", {}, `${bus.doors.length} doors`),
    );
  });
  const dwells = items.map((i) => i.run?.dwell ?? 0);
  longest = Math.max(...dwells);
  const fastest = Math.min(...dwells);
  verdict.textContent = verdictOf(
    items.map((i) => i.scenario),
    dwells,
  );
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

function arrivalAt(t: number): Arrival {
  const left = Math.max(0, 1 - t / PULL_IN);
  return {
    away: APPROACH * left * left,
    shut: 1 - ease((t - PULL_IN) / DOOR_OPEN),
  };
}

function show(): void {
  const st = t - LEAD;
  for (const s of items) {
    if (s.run === null || s.parts === null) continue;
    const f = busFrame(s.run, st, arrivalAt(t));
    const p = s.parts;
    apply(p.bus, f.bus);
    apply(p.ghost, f.ghost);
    p.leaves.forEach((l, i) => apply(l, f.leaves[i] ?? {}));
    p.riders.forEach((r, i) => apply(r, f.riders[i] ?? {}));
    const dwell = s.run.dwell;
    const upTo = Math.max(0, Math.min(st, dwell));
    s.clock.textContent =
      st >= dwell
        ? `Doors close at ${dwell.toFixed(1)} s`
        : `${upTo.toFixed(1)} of ${dwell.toFixed(1)} s`;
    s.clock.classList.toggle("done", st >= dwell);
    const share = (x: number): string =>
      `${longest > 0 ? (x / longest) * 100 : 0}%`;
    s.total.style.width = share(dwell);
    s.fill.style.width = share(upTo);
    s.out.textContent = `${dwell.toFixed(1)} s`;
  }
  for (const { tick, at } of ticks) tick.hidden = st < at;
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

/** Whether the stop is playing, counting the hold on its last frame before it plays again. */
const playing = (): boolean => running || held !== null;

// Replay takes the stop back to its start and leaves it playing or paused as it was:
// playing, it plays again by itself each time it ends, but with reduced motion, only once.
need(document, "#play", HTMLButtonElement).addEventListener("click", () => {
  const was = playing();
  stopAutoReplay();
  if (was) {
    autoReplay = !reduce;
    replay();
  } else {
    t = 0;
    show();
  }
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
const speedInput = need(document, "#speed", HTMLInputElement);
const speedOut = need(document, "#speed-out", HTMLOutputElement);
speedInput.addEventListener("input", () => {
  speed = Number(speedInput.value);
  speedOut.textContent = `${speed}×`;
});

let started = false;

/**
 * The first time, plays the stop from its start, or, with reduced motion, where nothing moves until asked to,
 * shows it as it ends.
 * After that, a setting change keeps the time where it was, within the new stop, and playing or paused as it was.
 */
function restart(): void {
  if (started) {
    t = Math.min(t, END);
    show();
    return;
  }
  started = true;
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

// Adding a bus copies the last one's settings.
need(document, "#add", HTMLButtonElement).addEventListener("click", () => {
  const last = items.at(-1);
  if (last === undefined) return;
  addBus({ ...last.scenario });
  changed();
});

// The download link builds the animated SVG of the buses as they are now, when it is clicked.
const download = need(document, "#download-svg", HTMLAnchorElement);
download.addEventListener("click", () => {
  const runs = items.flatMap((i) => (i.run === null ? [] : [i.run]));
  const svg = busesSvg(runs, END, LEAD, arrivalAt, speed);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  download.href = url;
  // The click goes on to follow the link, so free the file once it has.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});

const settings = parseSettings(location.search);
// `embed` shows only the comparison, and `lock` hides its controls, for a fixed figure.
document.documentElement.classList.toggle("embed", settings.embed);
document.documentElement.classList.toggle("lock", settings.lock);
for (const scenario of settings.scenarios) addBus(scenario);
changed(true);

postHeight();
