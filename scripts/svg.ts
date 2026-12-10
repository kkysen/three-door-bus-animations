// Exports the figures as self-contained animated SVGs, for an `img`, GitHub's Markdown, Squarespace,
// and the report, whose build downloads them and draws each one's still frame in the PDF:
//   bus-stop.svg        both buses at the same stop, with their timing bars, as in the report
//   bus-stop-split.svg  the same, with the busiest channels for getting off and for getting on split
//   door-channels.svg   the door channels figure
// Usage: bun scripts/svg.ts [outdir]

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { POOL } from "../src/channels.ts";
import {
  BUS_VIEW,
  busScene,
  busState,
  COLORS,
  channelScene,
  channelState,
  type El,
  el,
  FONT,
  PLAN_LABEL,
  type RiderState,
  serialize,
  text,
} from "../src/scene.ts";
import {
  ALIGHT,
  scenarioOf,
  type BusKey,
  DT,
  endOf,
  type Run,
  simulate,
  VERSIONS,
  type Version,
} from "../src/sim.ts";
import { fontStyle } from "./font.ts";
import { animate, type Clock, num, unwrap } from "./smil.ts";

/** How much faster than life the bus stop plays, as the page plays it by default. */
export const SPEED = 3;
/** Seconds the last frame holds before the animation starts over. */
export const PAUSE = 3;
/**
 * The still frame, s, this long after the faster bus's doors close:
 * the Urbino pulling away, its outline labeled, while the Xcelsior still loads,
 * at 21.5 s as in the report, and at 18.0 s split.
 */
const STILL_AFTER = 4;
/** How much faster than life the channels figure plays, as on the page. */
const CHANNEL_SPEED = 2;
const CHANNEL_STILL = 0.6;

const KEYS: BusKey[] = ["xd40", "urbino"];

/** The bus stop figure's text sizes and the rows they set, in SVG units of the plans' 675 across. */
export interface Layout {
  /** A bus's title over its plan, its baseline from the top of its row, and the row's height to the plan. */
  title: number;
  titleBaseline: number;
  titleRow: number;
  /** Between the first plan and the second's title, and between the second plan and the timing bars. */
  gap: number;
  /** The timing bars' labels and times, and the legend. */
  small: number;
  /** The seconds under the timing bars. */
  axis: number;
  /** A bus plan's own labels: the sidewalk's, the stop's, and the scale bar's. */
  plan: number;
  /** From one timing bar to the next. */
  barRow: number;
  /** From one legend entry to the next. */
  legendStep: number;
}

/** As the SVG draws it, for a page or the report, where it is drawn wide enough to read at these sizes. */
export const FIGURE: Layout = {
  title: 18,
  titleBaseline: 20,
  titleRow: 30,
  gap: 24,
  small: 15,
  axis: 13,
  plan: 15,
  barRow: 28,
  legendStep: 130,
};

/**
 * As the video and the GIF draw it, in a card 540 CSS px wide, which a phone shows about 390 px wide,
 * so the figure, 480 CSS px of it, about 0.51 px a unit:
 * its small text set 22 units reads 11.3 px there, rather than the 6.7 to 7.7 px of the figure's 13 and 15,
 * with the rows around it tightened so the card still fits its 4:5.
 */
export const CARD: Layout = {
  title: 26,
  titleBaseline: 25,
  titleRow: 34,
  gap: 14,
  small: 22,
  axis: 22,
  plan: 22,
  barRow: 32,
  legendStep: 190,
};

/** Sets the size of every one of a bus plan's own labels in `e`. */
function sizePlanLabels(e: El, size: number): void {
  if (e.attrs.class === PLAN_LABEL) e.attrs["font-size"] = size;
  for (const c of e.children)
    if (typeof c !== "string") sizePlanLabels(c, size);
}

/** Every piece of text in `e`, to cut the font down to. */
function texts(e: El): string {
  return e.children.map((c) => (typeof c === "string" ? c : texts(c))).join("");
}

function stripIds(e: El): void {
  delete e.attrs.id;
  for (const c of e.children) if (typeof c !== "string") stripIds(c);
}

/** Splits a rider into a translated group around a rotated one, so each can be animated on its own. */
function animateRider(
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

/** One bus plan, animated over `times` (s of the simulation) and set to its still frame, `stillAt` s. */
function busPlan(
  run: Run,
  simTimes: number[],
  clock: Clock,
  layout: Layout,
  stillAt: number,
): El {
  const scene = busScene(
    run,
    `${run.bus.name}: riders leaving and boarding at a stop`,
  );
  sizePlanLabels(scene.svg, layout.plan);
  const states = simTimes.map((t) => busState(run, t));
  const still = busState(run, stillAt);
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
    if (run.tracks[i]?.kind !== "on") {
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

/** Places a figure's own `svg` at `x`, `y` in another, at its own size. */
/**
 * Places a figure's own `svg` at `x`, `y` in another, at its own size, clipped to it.
 * As a group, not a nested `svg`: Chromium seeks the animations of a nested `svg` apart from the rest,
 * so seeking the whole figure to a moment, as the video does, left the riders behind.
 */
function place(svg: El, x: number, y: number, clipId: string): El {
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

function root(width: number, height: number, label: string): El {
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
function title(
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

/** The legend: what each rider's color means. */
function legend(parent: El, y: number, layout: Layout): void {
  const size = layout.small;
  let x = 0;
  for (const [color, label] of [
    [COLORS.alight, "Getting off"],
    [COLORS.board, "Getting on"],
  ] as const) {
    el(
      "circle",
      {
        cx: num(x + size * 0.4),
        cy: num(y - size / 3),
        r: num(size * 0.4),
        fill: color,
      },
      parent,
    );
    text(parent, label, {
      x: num(x + size * 1.2),
      y,
      "font-size": size,
      fill: COLORS.muted,
    });
    x += layout.legendStep;
  }
}

async function finish(svg: El): Promise<string> {
  const style = el("style", {});
  style.children.push(await fontStyle(texts(svg), [400, 600]));
  svg.children.splice(1, 0, style);
  return `${serialize(svg)}\n`;
}

/** Each version's bus stop files' name, before the extension: the report's keeps the name it had alone. */
export const BUS_STOP_NAME: Record<Version, string> = {
  conservative: "bus-stop",
  split: "bus-stop-split",
};

/** What the bus stop SVG of each version says it shows. */
const BUS_STOP_LABEL: Record<Version, string> = {
  conservative:
    "A two-door and a three-door bus at the same stop of 20 riders off and 20 on",
  split:
    "A two-door and a three-door bus at the same stop of 20 riders off and 20 on, the busiest channel for getting off not the busiest for getting on",
};

export async function busStopSvg(
  version: Version,
  layout: Layout = FIGURE,
): Promise<string> {
  const scenarios = KEYS.map((bus) => scenarioOf(bus, version));
  const end = endOf(scenarios);
  const runs = scenarios.map((sc) => simulate(sc, end));
  const longest = Math.max(...runs.map((r) => r.dwell));
  const stillAt = Math.min(...runs.map((r) => r.dwell)) + STILL_AFTER;
  const steps = Math.round(end / DT);
  const simTimes = Array.from({ length: steps + 1 }, (_, k) => k * DT);
  const clock: Clock = {
    times: simTimes.map((t) => t / SPEED),
    dur: end / SPEED + PAUSE,
  };

  const W = BUS_VIEW.width;
  const H = BUS_VIEW.height;
  const TITLE = layout.titleRow;
  const GAP = layout.gap;
  const barRow = layout.barRow;
  // Room above the bars for their labels' tops.
  const barsTop = 2 * (TITLE + H) + GAP + layout.small - 7;
  // Under the bars, the seconds, then the legend.
  const axisRow = layout.axis + 17;
  const legendRow = layout.small + 19;
  const height = barsTop + 2 * barRow + axisRow + legendRow;
  const svg = root(W, height, BUS_STOP_LABEL[version]);

  runs.forEach((run, i) => {
    const top = i * (TITLE + H + GAP);
    title(
      svg,
      0,
      top + layout.titleBaseline,
      run.bus.name,
      run.bus.detail,
      layout.title,
    );
    svg.children.push(
      place(
        busPlan(run, simTimes, clock, layout, stillAt),
        0,
        top + TITLE,
        `plan-${run.scenario.bus}`,
      ),
    );
  });

  // The timing bars: each bus's time at the stop, on one scale, ticked at the moment the faster bus leaves.
  // Room for the labels before the bars and the times after them, as wide as their text.
  const x0 = (76 * layout.small) / 15;
  const x1 = W - (64 * layout.small) / 15;
  // The labels' and times' baseline, centering them on a bar 14 high.
  const barText = 7 + (layout.small * 4) / 15;
  const scale = (s: number): number => ((x1 - x0) * s) / longest;
  const slowest = runs.find((r) => r.dwell === longest);
  runs.forEach((run, i) => {
    const y = barsTop + i * barRow;
    text(
      svg,
      run.bus.doors.length === 2 ? "2 doors" : `${run.bus.doors.length} doors`,
      {
        x: 0,
        y: num(y + barText),
        "font-size": layout.small,
        fill: COLORS.fg,
      },
    );
    el(
      "rect",
      {
        x: num(x0),
        y,
        width: num(x1 - x0),
        height: 14,
        rx: 2,
        fill: COLORS.body,
      },
      svg,
    );
    const fill = el(
      "rect",
      {
        x: num(x0),
        y,
        width: num(scale(Math.min(stillAt, run.dwell))),
        height: 14,
        rx: 2,
        fill: run === slowest ? COLORS.navy : COLORS.blue,
      },
      svg,
    );
    animate(fill, clock, {
      tag: "animate",
      attributeName: "width",
      series: simTimes.map((t) => [scale(Math.min(t, run.dwell))]),
      tol: 0.3,
    });
    const done = text(svg, `${num(run.dwell)} s`, {
      x: W,
      y: num(y + barText),
      "text-anchor": "end",
      "font-size": layout.small,
      "font-weight": 600,
      fill: COLORS.fg,
      opacity: stillAt >= run.dwell ? 1 : 0,
    });
    animate(done, clock, {
      tag: "animate",
      attributeName: "opacity",
      series: simTimes.map((t) => [t >= run.dwell ? 1 : 0]),
      tol: 0.01,
    });
  });
  if (slowest !== undefined) {
    const y = barsTop + runs.indexOf(slowest) * barRow;
    for (const run of runs) {
      if (run === slowest) continue;
      const tick = el(
        "rect",
        {
          x: num(x0 + scale(run.dwell) - 1),
          y: y - 4,
          width: 2,
          height: 22,
          fill: COLORS.blue,
          stroke: "#ffffff",
          "stroke-width": 1.5,
          "paint-order": "stroke",
          opacity: stillAt >= run.dwell ? 1 : 0,
        },
        svg,
      );
      animate(tick, clock, {
        tag: "animate",
        attributeName: "opacity",
        series: simTimes.map((t) => [t >= run.dwell ? 1 : 0]),
        tol: 0.01,
      });
    }
  }
  // The scale: seconds at the stop, every 10.
  const axisY = barsTop + 2 * barRow + 6;
  for (let s = 0; s <= longest; s += 10) {
    const x = x0 + scale(s);
    el(
      "line",
      {
        x1: num(x),
        x2: num(x),
        y1: axisY - 4,
        y2: axisY,
        stroke: COLORS.muted,
        "stroke-width": 1,
      },
      svg,
    );
    text(svg, s === 0 ? "0 s" : String(s), {
      x: num(x),
      y: axisY + 2 + layout.axis,
      "text-anchor": s === 0 ? "start" : "middle",
      "font-size": layout.axis,
      fill: COLORS.muted,
    });
  }
  legend(svg, height - 8, layout);
  return finish(svg);
}

export async function doorChannelsSvg(): Promise<string> {
  const scene = channelScene();
  const period = POOL * ALIGHT;
  const samples = POOL * 40;
  const simTimes = Array.from(
    { length: samples + 1 },
    (_, k) => (k * period) / samples,
  );
  const clock: Clock = {
    times: simTimes.map((t) => t / CHANNEL_SPEED),
    dur: period / CHANNEL_SPEED,
  };
  const states = simTimes.map((t) => channelState(t, true));
  const still = channelState(CHANNEL_STILL, true);
  scene.riders.forEach((lane, li) => {
    lane.forEach((rider, j) => {
      const at = still[li]?.[j];
      if (at === undefined) return;
      animateRider(
        rider,
        clock,
        states.map((s) => s[li]?.[j] ?? at),
        at,
      );
    });
  });
  stripIds(scene.svg);
  const [, , w, h] = String(scene.svg.attrs.viewBox).split(" ").map(Number);
  if (w === undefined || h === undefined)
    throw new Error("the channels figure has no size");
  scene.svg.attrs.width = w;
  scene.svg.attrs.height = h;
  scene.svg.children.unshift(el("title", {}));
  (scene.svg.children[0] as El).children.push(
    String(scene.svg.attrs["aria-label"]),
  );
  return finish(scene.svg);
}

if (import.meta.main) {
  const outdir = process.argv[2] ?? "dist";
  await mkdir(outdir, { recursive: true });
  for (const [name, make] of [
    ...VERSIONS.map(
      (v) => [`${BUS_STOP_NAME[v]}.svg`, () => busStopSvg(v)] as const,
    ),
    ["door-channels.svg", doorChannelsSvg] as const,
  ]) {
    const svg = await make();
    await Bun.write(join(outdir, name), svg);
    console.log(`${name}: ${(svg.length / 1024).toFixed(1)} KiB`);
  }
}
