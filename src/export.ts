// The animated SVG of buses at a stop, built from the simulation's states: the pieces the CLI's exports
// (`scripts/svg.ts`) and the bus stop page's download share.

import {
  BUS_VIEW,
  type BusScene,
  type BusState,
  busScene,
  busState,
  type Arrival,
  COLORS,
  type El,
  el,
  FONT,
  m,
  PLAN_LABEL,
  planHeight,
  type RiderState,
  serialize,
} from "./scene.ts";
import { DT, type Run } from "./sim.ts";
import { animate, type Clock, num, unwrap } from "./smil.ts";

/** Seconds the last frame holds before the animation starts over. */
export const PAUSE = 3;

/** Sets the size of every one of a bus plan's own labels in `e`. */
export function sizePlanLabels(e: El, size: number): void {
  if (e.attrs.class === PLAN_LABEL) e.attrs["font-size"] = size;
  for (const c of e.children)
    if (typeof c !== "string") sizePlanLabels(c, size);
}

export function stripIds(e: El): void {
  delete e.attrs.id;
  for (const c of e.children) if (typeof c !== "string") stripIds(c);
}

/** Splits a rider into a translated group around a rotated one, so each can be animated on its own. */
export function animateRider(
  rider: El,
  clock: Clock,
  states: RiderState[],
  still: RiderState,
): void {
  const inner = el("g", { transform: `rotate(${num(still.deg)})` });
  inner.children = rider.children;
  rider.children = [inner];
  rider.attrs = { transform: `translate(${num(still.x)} ${num(still.y)})` };
  if (still.opacity < 1) rider.attrs.opacity = num(still.opacity, 2);
  animate(rider, clock, {
    tag: "animateTransform",
    attributeName: "transform",
    type: "translate",
    series: states.map((s) => [s.x, s.y]),
    tol: 2,
  });
  animate(inner, clock, {
    tag: "animateTransform",
    attributeName: "transform",
    type: "rotate",
    series: unwrap(states.map((s) => s.deg)).map((d) => [d]),
    tol: 2,
    digits: 0,
  });
  animate(rider, clock, {
    tag: "animate",
    attributeName: "opacity",
    series: states.map((s) => [s.opacity]),
    tol: 0.03,
    digits: 2,
  });
}

/** Places a figure's own `svg` at `x`, `y` in another, at its own size. */
/**
 * Places a figure's own `svg` at `x`, `y` in another, at its own size, clipped to it.
 * As a group, not a nested `svg`: Chromium seeks the animations of a nested `svg` apart from the rest,
 * so seeking the whole figure to a moment, as the video does, left the riders behind.
 */
export function place(svg: El, x: number, y: number, clipId: string): El {
  const [, , width, height] = String(svg.attrs.viewBox).split(" ").map(Number);
  if (width === undefined || height === undefined)
    throw new Error("a placed figure has no size");
  stripIds(svg);
  const g = el("g", {
    transform: `translate(${num(x)} ${num(y)})`,
    "clip-path": `url(#${clipId})`,
  });
  const clip = el("clipPath", { id: clipId }, g);
  el("rect", { width: num(width), height: num(height) }, clip);
  g.children.push(...svg.children);
  return g;
}

export function root(width: number, height: number, label: string): El {
  const svg = el("svg", {
    xmlns: "http://www.w3.org/2000/svg",
    // Text drawn small, as on a phone or in a video, keeps its true spacing, rather than snapped to pixels.
    "text-rendering": "geometricPrecision",
    viewBox: `0 0 ${num(width)} ${num(height)}`,
    width: num(width),
    height: num(height),
    role: "img",
    "aria-label": label,
  });
  el("title", {}, svg).children.push(label);
  el("rect", { width: num(width), height: num(height), fill: "#ffffff" }, svg);
  return svg;
}

/** A title: the bus's name, then a detail in a lighter color. */
export function title(
  parent: El,
  x: number,
  y: number,
  name: string,
  detail: string,
  size: number,
): void {
  const t = el(
    "text",
    { x, y, "font-family": FONT, "font-size": size, fill: COLORS.fg },
    parent,
  );
  el("tspan", { "font-weight": 600 }, t).children.push(name);
  el("tspan", { fill: COLORS.muted }, t).children.push(` · ${detail}`);
}

/**
 * Animates a bus plan's `scene` of `run` over `states`, one for each of the `clock`'s times,
 * and sets it to its still frame, `still`.
 */
export function animateBusPlan(
  scene: BusScene,
  run: Run,
  clock: Clock,
  states: BusState[],
  still: BusState,
  labelSize: number,
): El {
  sizePlanLabels(scene.svg, labelSize);
  scene.bus.attrs.transform = `translate(${num(still.busX)} 0)`;
  animate(scene.bus, clock, {
    tag: "animateTransform",
    attributeName: "transform",
    type: "translate",
    series: states.map((s) => [s.busX, 0]),
    tol: 0.5,
  });
  scene.ghost.attrs.opacity = num(still.ghost, 2);
  animate(scene.ghost, clock, {
    tag: "animate",
    attributeName: "opacity",
    series: states.map((s) => [s.ghost]),
    tol: 0.03,
    digits: 2,
  });
  scene.leaves.forEach((leaf, i) => {
    const at = still.leaves[i];
    if (at === undefined) return;
    leaf.attrs.x = num(at.x, 2);
    leaf.attrs.width = num(at.width, 2);
    for (const key of ["x", "width"] as const) {
      animate(leaf, clock, {
        tag: "animate",
        attributeName: key,
        series: states.map((s) => [s.leaves[i]?.[key] ?? 0]),
        tol: 0.3,
      });
    }
  });
  scene.riders.forEach((rider, i) => {
    const at = still.riders[i];
    if (at === undefined) return;
    const track = states.map((s) => s.riders[i] ?? at);
    if (run.tracks[i]?.kind === "off") {
      animateRider(rider, clock, track, at);
      return;
    }
    // A rider getting on rides in the bus's own group once aboard, so the bus carries them as it pulls away
    // and their animation need not repeat its every keyframe.
    const own = (r: RiderState, s: { busX: number }): RiderState => ({
      ...r,
      x: r.x - s.busX,
    });
    animateRider(
      rider,
      clock,
      track.map((r, k) => own(r, states[k] ?? still)),
      own(at, still),
    );
    scene.layer.children = scene.layer.children.filter((c) => c !== rider);
    scene.bus.children.push(rider);
  });
  return scene.svg;
}

/** The title of a bus's plan in the page's download: its row's height and its text's baseline and size. */
const TITLE_ROW = 30;
const TITLE_BASELINE = 20;
const TITLE_SIZE = 18;
const GAP = 24;
const LABEL_SIZE = 15;

/**
 * Every bus of `runs` at the same stop, stacked as the page shows them, as an animated SVG:
 * each from `lead` s before its stop's clock starts, `arrival` giving how far the bus is from its stop and its doors
 * shut at the page's time `t`, the clock running at `speed` times life, `end` s of it.
 * No font is embedded, so the text is drawn in the viewer's.
 */
export function busesSvg(
  runs: Run[],
  end: number,
  lead: number,
  arrival: (t: number) => Arrival,
  speed: number,
): string {
  const height = planHeight(runs);
  const W = BUS_VIEW.width;
  const rowH = TITLE_ROW + m(height);
  const total = runs.length * (rowH + GAP) - GAP;
  const label = `${runs.length} bus${runs.length === 1 ? "" : "es"} at the same stop`;
  const svg = root(W, total, label);
  const steps = Math.round(end / DT);
  const times = Array.from({ length: steps + 1 }, (_, k) => k * DT);
  const clock: Clock = {
    times: times.map((t) => t / speed),
    dur: end / speed + PAUSE,
  };
  const stateAt = (run: Run, t: number): BusState =>
    busState(run, Math.max(0, t - lead), arrival(t));
  // The still frame: 4 s after the fastest bus's doors close, as the CLI's, or the end if sooner.
  const stillAt = Math.min(
    end,
    lead + Math.min(...runs.map((r) => r.dwell)) + 4,
  );
  runs.forEach((run, i) => {
    const top = i * (rowH + GAP);
    title(
      svg,
      0,
      top + TITLE_BASELINE,
      run.bus.name,
      run.bus.detail,
      TITLE_SIZE,
    );
    const scene = busScene(
      run,
      `${run.bus.name}: riders leaving and boarding at a stop`,
      run.scenario.bus,
      height,
    );
    animateBusPlan(
      scene,
      run,
      clock,
      times.map((t) => stateAt(run, t)),
      stateAt(run, stillAt),
      LABEL_SIZE,
    );
    svg.children.push(place(scene.svg, 0, top + TITLE_ROW, `plan-${i}`));
  });
  return `${serialize(svg)}\n`;
}
