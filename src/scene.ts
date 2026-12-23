// Drawing, shared by the page and the exporters: each figure as a tree of SVG elements,
// plus the attributes that change from moment to moment, so the page sets them on the DOM
// and the SVG exporter turns them into animations.

import {
  channelPose,
  cyclingPose,
  DOORS,
  INSIDE,
  LANES,
  POOL,
  VIEW_H as CH_H,
  VIEW_W as CH_W,
  WALK_END,
  WALK_START,
  WALL,
} from "./channels.ts";
import {
  BEHIND,
  type Bus,
  BUSES,
  type Door,
  type RiderKind,
  doorsShutAt,
  driveAt,
  longestLike,
  poseAt,
  QUEUE_FRONT,
  QUEUE_ROW,
  RIDER_REACH,
  SIGN_AHEAD,
  type Run,
  type Scenario,
  type Seat,
} from "./sim.ts";

export const PX = 50; // SVG units per meter
export const FONT = "Yaldevi, 'Segoe UI', system-ui, sans-serif";

export const COLORS = {
  fg: "#000516",
  muted: "#5b6478",
  blue: "#0032d4",
  navy: "#000e80",
  alight: "#e8892b",
  board: "#0032d4",
  alightHead: "#a8560f",
  boardHead: "#001466",
  body: "#f3f5fa",
  seat: "#dce1eb",
  seatBack: "#aab3c5",
  fitting: "#454d60",
  step: "#8b93a5",
  screen: "#35c26b",
  walk: "#e9e7e1",
  road: "#c8ccd4",
  curb: "#9aa0ab",
  curbTop: "#d3d0c8",
  wheel: "#2a2f3a",
} as const;

export type Attrs = Record<string, string | number>;

export interface El {
  tag: string;
  attrs: Attrs;
  children: (El | string)[];
}

export function el(tag: string, attrs: Attrs = {}, parent?: El): El {
  const e: El = { tag, attrs, children: [] };
  parent?.children.push(e);
  return e;
}

export function text(parent: El, s: string, attrs: Attrs): El {
  const t = el("text", { "font-family": FONT, ...attrs }, parent);
  t.children.push(s);
  return t;
}

const escape = (s: string): string =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export function serialize(e: El): string {
  const attrs = Object.entries(e.attrs)
    .map(([k, v]) => ` ${k}="${escape(String(v))}"`)
    .join("");
  if (e.children.length === 0) return `<${e.tag}${attrs}/>`;
  const inner = e.children
    .map((c) => (typeof c === "string" ? escape(c) : serialize(c)))
    .join("");
  return `<${e.tag}${attrs}>${inner}</${e.tag}>`;
}

/** Meters to SVG units, rounded so the markup stays short. */
export const m = (v: number): number => +(v * PX).toFixed(2);

/** A rider seen from above, facing +x: shoulders and head, about 0.5 m across. */
export function person(parent: El, kind: RiderKind, id: string): El {
  // Riders getting off in orange, getting on in blue, and staying aboard in gray.
  const [body, head] =
    kind === "off"
      ? [COLORS.alight, COLORS.alightHead]
      : kind === "on"
        ? [COLORS.board, COLORS.boardHead]
        : [COLORS.muted, COLORS.fg];
  const p = el("g", { id }, parent);
  el(
    "ellipse",
    {
      rx: m(0.14),
      ry: m(0.24),
      fill: body,
      stroke: "#ffffff",
      "stroke-width": 2.4,
    },
    p,
  );
  el(
    "circle",
    {
      cx: m(0.02),
      r: m(0.09),
      fill: head,
    },
    p,
  );
  return p;
}

// The bus's offset in the drawing, m: just clear of the wheels above, and `BEHIND` behind the rear.
const OX = BEHIND;
const OY = 0.25;
/** Where the bus stop sign stands at the curb, m, in a plan for buses up to `length` m long: just ahead of its front. */
const signX = (length: number): number => OX + length + SIGN_AHEAD;
/** A plan's width, m, for buses up to `length` m long. */
const viewWidth = (length: number): number => signX(length) + 0.4;
/**
 * The bus length, m, that plans of `runs` drawn together make room for,
 * so they share a scale: articulated buses' only when there is one.
 */
export const planLength = (runs: Run[]): number =>
  Math.max(...runs.map((r) => longestLike(r.bus)));
// Below the bus, the sidewalk is as deep as the deepest crowd waiting to board,
// but never less than four rows behind the wider bus, as at the default stop, so a small crowd keeps the drawing's size;
// beneath the deepest rider's shoulders, room for the scale bar and its numbers.
const MIN_DEPTH =
  Math.max(...Object.values(BUSES).map((b) => b.width)) +
  QUEUE_FRONT +
  3 * QUEUE_ROW;
const SCALE_ROOM = 0.75;
/**
 * The height of the strip under the deepest rider that only the scale bar and the sidewalk's label use,
 * as a share of the width of a plan for buses up to `length` m long, for a page to crop. It leaves 0.15 m under the riders.
 */
export const scaleStrip = (length: number): number =>
  (SCALE_ROOM - 0.15) / viewWidth(length);
/**
 * The height, m, of a bus plan deep enough for every crowd waiting to board in `runs`.
 * A page drawing buses together gives them all the height of the deepest, so they line up.
 */
export function planHeight(runs: Run[]): number {
  // Riders waiting to board only ever step forward, so each starts as far back as it stands.
  const backs = runs.flatMap((r) =>
    r.tracks.filter((t) => t.kind === "on").map((t) => t.y[0] as number),
  );
  return OY + Math.max(MIN_DEPTH, ...backs) + RIDER_REACH + SCALE_ROOM;
}
/** The size, in SVG units, of a plan of `runs` drawn together. */
export const planView = (runs: Run[]): { width: number; height: number } => ({
  width: m(viewWidth(planLength(runs))),
  height: m(planHeight(runs)),
});
/** The class of a bus plan's own labels, the sidewalk's, the stop's, and the scale bar's, to size them apart from the rest. */
export const PLAN_LABEL = "plan-label";
/** The class of the group with the scale bar and the sidewalk's label, for a page that crops them to hide. */
const PLAN_SCALE = "plan-scale";

export interface BusScene {
  svg: El;
  bus: El;
  ghost: El;
  leaves: El[];
  riders: El[];
  /** The group the riders are drawn in, above the bus. */
  layer: El;
}

/**
 * Draws `run`, its elements' ids starting with `prefix`, so a page can draw the same bus more than once,
 * `height` m tall, at least `planHeight([run])`, and for buses up to `length` m long, at least `planLength([run])`.
 */
export function busScene(
  run: Run,
  label: string,
  prefix: string = run.scenario.bus,
  height: number = planHeight([run]),
  length: number = planLength([run]),
): BusScene {
  const VIEW_W = viewWidth(length);
  const SIGN_X = signX(length);
  const bus: Bus = run.bus;
  const key = prefix;
  const W = bus.width;
  const L = bus.length;
  const svg = el("svg", {
    xmlns: "http://www.w3.org/2000/svg",
    // Text drawn small, as on a phone or in a video, keeps its true spacing, rather than snapped to pixels.
    "text-rendering": "geometricPrecision",
    viewBox: `0 0 ${m(VIEW_W)} ${m(height)}`,
    role: "img",
    "aria-label": label,
  });

  // Street, curb, sidewalk.
  const curbY = OY + W + 0.35;
  el(
    "rect",
    { x: 0, y: 0, width: m(VIEW_W), height: m(curbY), fill: COLORS.road },
    svg,
  );
  el(
    "rect",
    {
      x: 0,
      y: m(curbY),
      width: m(VIEW_W),
      height: m(height),
      fill: COLORS.walk,
    },
    svg,
  );
  // The curb: a band of stone 0.15 m wide, its street edge drawn darker.
  el(
    "rect",
    {
      x: 0,
      y: m(curbY),
      width: m(VIEW_W),
      height: m(0.15),
      fill: COLORS.curbTop,
    },
    svg,
  );
  el(
    "line",
    {
      x1: 0,
      x2: m(VIEW_W),
      y1: m(curbY),
      y2: m(curbY),
      stroke: COLORS.curb,
      "stroke-width": 2,
    },
    svg,
  );
  // Beneath the deepest rider waiting to board, beside the scale bar, where no rider stands or walks however large the crowds,
  // and well clear of the stop's label, so the two stay apart however large the page sets them.
  const scale = el("g", { class: PLAN_SCALE }, svg);
  text(scale, "Sidewalk", {
    x: m(SIGN_X - 3.0),
    y: m(height - 0.3),
    "text-anchor": "end",
    class: PLAN_LABEL,
    "font-size": 15,
    fill: COLORS.muted,
  });
  // The bus stop sign, seen from above: its pole at the curb, its blade facing oncoming traffic.
  el(
    "rect",
    {
      x: m(SIGN_X - 0.04),
      y: m(curbY + 0.2),
      width: m(0.08),
      height: m(0.5),
      rx: 1.5,
      fill: COLORS.blue,
    },
    svg,
  );
  el(
    "circle",
    { cx: m(SIGN_X), cy: m(curbY + 0.2), r: m(0.07), fill: COLORS.navy },
    svg,
  );
  text(svg, "Bus stop", {
    x: m(SIGN_X),
    y: m(curbY + 0.85),
    transform: `rotate(90 ${m(SIGN_X)} ${m(curbY + 0.85)})`,
    "dominant-baseline": "central",
    class: PLAN_LABEL,
    "font-size": 15,
    "font-weight": 600,
    fill: COLORS.navy,
  });
  // A scale bar, 2 m in halves, at the back of the sidewalk where no rider walks.
  const barY = height - 0.3;
  for (let i = 0; i < 4; i++) {
    el(
      "rect",
      {
        x: m(OX + i * 0.5),
        y: m(barY - 0.07),
        width: m(0.5),
        height: m(0.07),
        fill: i % 2 === 0 ? COLORS.fg : "#ffffff",
        stroke: COLORS.fg,
        "stroke-width": 1,
      },
      scale,
    );
  }
  for (const [x, s] of [
    [0, "0"],
    [1, "1"],
    [2, "2 m"],
  ] as const) {
    text(scale, s, {
      x: m(OX + x),
      y: m(barY - 0.17),
      "text-anchor": x === 2 ? "start" : "middle",
      dx: x === 2 ? -4 : 0,
      class: PLAN_LABEL,
      "font-size": 15,
      fill: COLORS.fg,
    });
  }

  // Mirrored so the front is at the right: the bus heads right with its doors on the curb side below, as in the US.
  // Where the bus stood, kept as a faint outline once it pulls away, so the panel never goes blank.
  const ghost = el("g", { id: `${key}-ghost`, opacity: 0 }, svg);
  el(
    "rect",
    {
      x: m(OX),
      y: m(OY),
      width: m(L),
      height: m(W),
      rx: m(0.35),
      fill: "none",
      stroke: COLORS.navy,
      "stroke-width": 1.5,
      "stroke-dasharray": "6 5",
      opacity: 0.45,
    },
    ghost,
  );
  text(ghost, `Left at ${run.dwell.toFixed(1)} s`, {
    x: m(OX + 0.4),
    y: m(OY + W / 2),
    "text-anchor": "start",
    "dominant-baseline": "central",
    "font-size": 22,
    "font-weight": 600,
    fill: COLORS.navy,
  });
  const world = el(
    "g",
    { transform: `translate(${m(OX + L)} ${m(OY)}) scale(-1 1)` },
    svg,
  );
  // The bus itself, moved as one when it pulls away.
  const g = el("g", { id: `${key}-bus` }, world);
  // Wheels, under the body.
  for (const ax of bus.axles) {
    for (const y of [-0.08, W - 0.22]) {
      el(
        "rect",
        {
          x: m(ax - 0.5),
          y: m(y),
          width: m(1.0),
          height: m(0.3),
          rx: 4,
          fill: COLORS.wheel,
        },
        g,
      );
    }
  }
  // Body, with the windshield at the front.
  el(
    "rect",
    {
      x: 0,
      y: 0,
      width: m(L),
      height: m(W),
      rx: m(0.35),
      fill: COLORS.body,
      stroke: COLORS.navy,
      "stroke-width": 2.5,
    },
    g,
  );
  el(
    "path",
    {
      d: `M ${m(0.12)} ${m(0.25)} Q ${m(0.02)} ${m(W / 2)} ${m(0.12)} ${m(W - 0.25)}`,
      fill: "none",
      stroke: COLORS.navy,
      "stroke-width": 4,
    },
    g,
  );
  if (bus.joint !== undefined) drawJoint(g, bus.joint, W);
  // Wheel wells.
  for (const ax of bus.axles) {
    for (const y of [0.06, W - 0.46]) {
      el(
        "rect",
        {
          x: m(ax - 0.55),
          y: m(y),
          width: m(1.1),
          height: m(0.4),
          rx: 6,
          fill: COLORS.seat,
          opacity: 0.6,
        },
        g,
      );
    }
  }
  driverArea(g, bus);
  for (const z of bus.zones) {
    el(
      "rect",
      {
        x: m(z.x0),
        y: m(z.street ? 0.1 : W - 0.9),
        width: m(z.x1 - z.x0),
        height: m(0.8),
        rx: 4,
        fill: "none",
        stroke: COLORS.seat,
        "stroke-width": 1.5,
        "stroke-dasharray": "3 3",
      },
      g,
    );
  }
  for (const s of bus.seats) drawSeat(g, s, W / 2);
  interior(g, run);
  // Doors: a gap in the curb-side wall, with each channel marked.
  const leaves: El[] = [];
  bus.doors.forEach((d, di) => {
    el(
      "rect",
      {
        x: m(d.x - d.w / 2),
        y: m(W - 0.06),
        width: m(d.w),
        height: m(0.12),
        fill: COLORS.walk,
      },
      g,
    );
    el(
      "rect",
      {
        x: m(d.x - d.w / 2),
        y: m(W - 0.05),
        width: m(d.w),
        height: m(0.1),
        fill: "none",
        stroke: COLORS.blue,
        "stroke-width": 1.5,
        "stroke-dasharray": "4 3",
      },
      g,
    );
    // Two leaves that close across the opening when the stop is over, each as its door type does.
    [-1, 1].forEach((s, si) => {
      leaves.push(
        el(
          "rect",
          {
            id: `${key}-leaf-${di}-${si}`,
            ...leafRect(d, s, W),
            transform: leafTransform(leaf(d, s, 0, W)),
            fill: COLORS.navy,
          },
          g,
        ),
      );
    });
  });
  const layer = el("g", {}, world);
  const riders = run.tracks.map((tr, i) =>
    person(layer, tr.kind, `${key}-r${i}`),
  );
  return { svg, bus: g, ghost, leaves, riders, layer };
}

/** An articulated bus's joint: its bellows' folds along both walls, and the turntable in the floor. */
function drawJoint(
  g: El,
  { x0, x1 }: { x0: number; x1: number },
  W: number,
): void {
  const folds = Math.round((x1 - x0) / 0.1);
  const step = (x1 - x0) / folds;
  for (const [wall, out] of [
    [0, -1],
    [W, 1],
  ] as const) {
    const points = Array.from({ length: folds }, (_, k) => {
      const x = x0 + k * step;
      return `L ${m(x + step / 2)} ${m(wall + out * 0.05)} L ${m(x + step)} ${m(wall - out * 0.06)}`;
    });
    el(
      "path",
      {
        d: `M ${m(x0)} ${m(wall - out * 0.06)} ${points.join(" ")}`,
        fill: "none",
        stroke: COLORS.wheel,
        "stroke-width": 3,
        "stroke-linejoin": "round",
      },
      g,
    );
  }
  for (const x of [x0, x1])
    el(
      "line",
      {
        x1: m(x),
        y1: m(0.06),
        x2: m(x),
        y2: m(W - 0.06),
        stroke: COLORS.fitting,
        "stroke-width": 1.5,
      },
      g,
    );
  el(
    "circle",
    {
      cx: m((x0 + x1) / 2),
      cy: m(W / 2),
      r: m((x1 - x0) / 2),
      fill: "none",
      stroke: COLORS.fitting,
      "stroke-width": 1.5,
    },
    g,
  );
}

/** The driver's corner: seat, driver, wheel, dashboard, and the screen behind, and the mirrors outside. */
function driverArea(g: El, bus: Bus): void {
  const W = bus.width;
  const y = 0.55;
  // Mirrors, on arms ahead of the front corners.
  for (const at of [-0.13, W + 0.13])
    el(
      "rect",
      {
        x: m(0.06),
        y: m(at - 0.09),
        width: m(0.1),
        height: m(0.18),
        rx: 2,
        fill: COLORS.wheel,
      },
      g,
    );
  // The dashboard, under the windshield as far as the front door's side.
  el(
    "path",
    {
      d: `M ${m(0.16)} ${m(0.14)} H ${m(0.46)} V ${m(0.86)} L ${m(0.3)} ${m(1.0)} V ${m(W - 0.5)} H ${m(0.13)} Q ${m(0.07)} ${m(W / 2)} ${m(0.16)} ${m(0.14)} Z`,
      fill: COLORS.fitting,
    },
    g,
  );
  // The seat, its back to the rear.
  el(
    "rect",
    {
      x: m(0.76),
      y: m(y - 0.25),
      width: m(0.46),
      height: m(0.5),
      rx: 5,
      fill: COLORS.seatBack,
    },
    g,
  );
  el(
    "rect",
    {
      x: m(1.14),
      y: m(y - 0.25),
      width: m(0.11),
      height: m(0.5),
      rx: 3,
      fill: COLORS.fitting,
    },
    g,
  );
  // The driver, facing forward, hands on the wheel.
  for (const side of [-1, 1])
    el(
      "line",
      {
        x1: m(0.96),
        y1: m(y + side * 0.19),
        x2: m(0.66),
        y2: m(y + side * 0.15),
        stroke: COLORS.navy,
        "stroke-width": m(0.09),
        "stroke-linecap": "round",
      },
      g,
    );
  el(
    "ellipse",
    {
      cx: m(0.98),
      cy: m(y),
      rx: m(0.14),
      ry: m(0.24),
      fill: COLORS.navy,
    },
    g,
  );
  el("circle", { cx: m(0.96), cy: m(y), r: m(0.09), fill: COLORS.fg }, g);
  // The wheel, tilted toward the driver, so narrower from above than across.
  el(
    "ellipse",
    {
      cx: m(0.58),
      cy: m(y),
      rx: m(0.15),
      ry: m(0.23),
      fill: "none",
      stroke: COLORS.wheel,
      "stroke-width": 2.5,
    },
    g,
  );
  el(
    "line",
    {
      x1: m(0.58),
      y1: m(y - 0.23),
      x2: m(0.58),
      y2: m(y + 0.23),
      stroke: COLORS.wheel,
      "stroke-width": 2,
    },
    g,
  );
  // The screen between the driver and the riders.
  el(
    "line",
    {
      x1: m(1.33),
      y1: m(0.08),
      x2: m(1.33),
      y2: m(0.95),
      stroke: COLORS.fitting,
      "stroke-width": 2.5,
    },
    g,
  );
}

/** A seat from above, its back behind whoever sits in it: toward the rear, or against the wall in a side-facing one. */
function drawSeat(g: El, s: Seat, aisle: number): void {
  const [w, h] = s.side ? [0.42, 0.36] : [0.42, 0.42];
  const x0 = s.x - w / 2;
  const y0 = s.y - h / 2;
  el(
    "rect",
    {
      x: m(x0),
      y: m(y0),
      width: m(w),
      height: m(h),
      rx: 5,
      fill: COLORS.seat,
    },
    g,
  );
  const back = 0.08;
  el(
    "rect",
    {
      x: m(s.side ? x0 : x0 + w - back),
      y: m(s.side && s.y > aisle ? y0 + h - back : y0),
      width: m(s.side ? w : back),
      height: m(s.side ? back : h),
      rx: 2,
      fill: COLORS.seatBack,
    },
    g,
  );
}

/** Where a pole stands: at the aisle corner of each seat back beside the aisle, and inside each door, at its edges. */
export function polesOf(bus: Bus): { x: number; y: number }[] {
  const aisle = bus.width / 2;
  const seats = bus.seats
    .filter((s) => !s.side && Math.abs(s.y - aisle) > 0.1)
    .filter(
      (s) =>
        !bus.seats.some(
          (o) =>
            o.x === s.x &&
            o !== s &&
            (o.y - aisle) * (s.y - aisle) >= 0 &&
            Math.abs(o.y - aisle) < Math.abs(s.y - aisle),
        ),
    )
    .map((s) => ({
      x: s.x + 0.2,
      y: s.y + Math.sign(aisle - s.y) * 0.25,
    }));
  const doors = bus.doors.flatMap((d) =>
    // The front door's front edge is the dashboard's corner.
    (d.front ? [1] : [-1, 1]).map((side) => ({
      x: d.x + side * (d.w / 2 + 0.07),
      y: bus.width - DOOR_POLE,
    })),
  );
  return [...seats, ...doors];
}

/** How far inside the curb-side wall the poles by the doors stand, m: past the reach of a leaf swung in. */
const DOOR_POLE = 0.78;

/** A device riders pay at. */
export interface FareDevice {
  kind: "farebox" | "reader";
  x: number;
  y: number;
}

/**
 * What riders pay at on board under `s`'s fares: nothing when they pay off the bus or show the driver a ticket,
 * a reader by every door, one for each channel, when every door boards,
 * or, when they pay at the front door, one device beside the driver.
 */
export function fareDevicesOf(s: Scenario, bus: Bus): FareDevice[] {
  const { fare } = s;
  if (fare.policy === "offboard") return [];
  if (fare.policy === "tap")
    return bus.doors.flatMap((d) =>
      (d.channels === 1 ? [1] : [-1, 1]).map((side): FareDevice => ({
        kind: "reader",
        x: d.x + side * (d.w / 2 + 0.07),
        y: bus.width - DOOR_POLE,
      })),
    );
  if (fare.method === "inspection") return [];
  return [
    {
      kind:
        fare.method === "smartCard" || fare.method === "validator"
          ? "reader"
          : "farebox",
      x: 0.42,
      y: 1.12,
    },
  ];
}

/** Steps up in the floor, poles, the handrails overhead, and what riders pay at. */
function interior(g: El, run: Run): void {
  const { bus } = run;
  const W = bus.width;
  for (const x of bus.steps)
    el(
      "line",
      {
        x1: m(x),
        y1: m(1.0),
        x2: m(x),
        y2: m(W - 1.0),
        stroke: COLORS.step,
        "stroke-width": 2.5,
      },
      g,
    );
  const poles = polesOf(bus);
  // A handrail overhead runs along each side of the aisle, from the first pole to the last.
  const xs = poles.map((p) => p.x);
  for (const y of [1.02, W - 1.02])
    el(
      "line",
      {
        x1: m(Math.min(...xs)),
        y1: m(y),
        x2: m(Math.max(...xs)),
        y2: m(y),
        stroke: bus.poles,
        "stroke-width": 1.5,
        opacity: 0.55,
      },
      g,
    );
  for (const p of poles)
    el(
      "circle",
      {
        cx: m(p.x),
        cy: m(p.y),
        r: m(0.035),
        fill: bus.poles,
        stroke: COLORS.fitting,
        "stroke-width": 0.6,
      },
      g,
    );
  for (const f of fareDevicesOf(run.scenario, bus)) {
    const [w, h] = f.kind === "farebox" ? [0.26, 0.3] : [0.13, 0.17];
    el(
      "rect",
      {
        class: f.kind,
        x: m(f.x - w / 2),
        y: m(f.y - h / 2),
        width: m(w),
        height: m(h),
        rx: 2,
        fill: COLORS.fitting,
        stroke: "#ffffff",
        "stroke-width": 1,
      },
      g,
    );
    el(
      "rect",
      {
        x: m(f.x - w / 4),
        y: m(f.y - h / 4),
        width: m(w / 2),
        height: m(h / 2),
        rx: 1,
        fill: COLORS.screen,
      },
      g,
    );
  }
}

/** How thick a door leaf is, m. */
const LEAF_T = 0.14;
/** The share of a plug door's opening spent moving its leaves out, before they slide. */
const PLUG_OUT = 0.3;

/** A door leaf's rectangle when shut, from the side `s` of door `d` in a bus `W` m wide, in SVG units. */
export function leafRect(
  d: Door,
  s: number,
  W: number,
): { x: number; y: number; width: number; height: number } {
  return {
    x: m(s < 0 ? d.x - d.w / 2 : d.x),
    y: m(W - LEAF_T / 2),
    width: m(d.w / 2),
    height: m(LEAF_T),
  };
}

/** A door leaf's transform: a rotation about a hinge, `rotate` as `[degrees, x, y]`, or a slide, `translate` as `[x, y]`. */
export interface LeafState {
  kind: "rotate" | "translate";
  values: number[];
}

/**
 * Where the leaf on the side `s` of door `d` is when the door is `shut` of the way shut, from 0 open to 1 shut,
 * in a bus `W` m wide, in SVG units. Seen from above, with the street at y = 0 and the curb at `W`:
 * an inward door swings its leaf from its hinge at the opening's edge a quarter turn into the bus,
 * to stand along the side of the door's way in, across the bus; an outward one swings a quarter turn out of it;
 * a plug door moves its leaf out, then slides it along the outside of the body, away from the opening;
 * a pocket door slides its leaf straight along into the wall, away from the opening.
 */
function leaf(d: Door, s: number, shut: number, W: number): LeafState {
  const open = 1 - shut;
  const hinge = s < 0 ? d.x - d.w / 2 : d.x + d.w / 2;
  if (d.type === "pocket") {
    const slide = open * (d.w / 2 + 0.02);
    return { kind: "translate", values: [m(s * slide), 0] };
  }
  if (d.type === "plug") {
    const out = Math.min(1, open / PLUG_OUT) * LEAF_T;
    const slide =
      Math.max(0, (open - PLUG_OUT) / (1 - PLUG_OUT)) * (d.w / 2 + 0.02);
    return { kind: "translate", values: [m(s * slide), m(out)] };
  }
  const inward = d.type === "inward";
  // Inward, about the leaf's inner face, so it stands just inside the opening's edge once it has swung.
  const pivotY = inward ? W - LEAF_T / 2 : W;
  return {
    kind: "rotate",
    values: [s * (inward ? 1 : -1) * 90 * open, m(hinge), m(pivotY)],
  };
}

/** The SVG transform that draws a leaf as `l`. */
export const leafTransform = (l: LeafState): string =>
  `${l.kind}(${l.values.map((v) => +v.toFixed(2)).join(" ")})`;

/** The box, `x0` to `x1` and `y0` to `y1`, that a leaf's rectangle `r` fills when drawn as `l`. */
export function leafBox(
  r: { x: number; y: number; width: number; height: number },
  l: LeafState,
): { x0: number; x1: number; y0: number; y1: number } {
  const corners = [
    [r.x, r.y],
    [r.x + r.width, r.y],
    [r.x, r.y + r.height],
    [r.x + r.width, r.y + r.height],
  ].map(([x, y]) => {
    if (l.kind === "translate")
      return [
        (x as number) + (l.values[0] as number),
        (y as number) + (l.values[1] as number),
      ];
    const [deg, cx, cy] = l.values as [number, number, number];
    const a = (deg * Math.PI) / 180;
    const dx = (x as number) - cx;
    const dy = (y as number) - cy;
    return [
      cx + dx * Math.cos(a) - dy * Math.sin(a),
      cy + dx * Math.sin(a) + dy * Math.cos(a),
    ];
  });
  const xs = corners.map((c) => c[0] as number);
  const ys = corners.map((c) => c[1] as number);
  return {
    x0: Math.min(...xs),
    x1: Math.max(...xs),
    y0: Math.min(...ys),
    y1: Math.max(...ys),
  };
}

/** A rider drawn at `x`, `y` in SVG units, turned `deg` degrees. */
export interface RiderState {
  x: number;
  y: number;
  deg: number;
  opacity: number;
}

/** What changes in a bus figure, at a moment: the numbers the page sets and the exporters animate. */
export interface BusState {
  /** How far the bus has moved, in SVG units, negative in the mirrored drawing. */
  busX: number;
  ghost: number;
  leaves: LeafState[];
  riders: RiderState[];
}

/** The bus pulling in, before the stop's clock starts: how far short of its stop it is, m, and how far shut its doors are. */
export interface Arrival {
  away: number;
  shut: number;
}

export function busState(run: Run, t: number, arrival?: Arrival): BusState {
  const away = arrival?.away ?? 0;
  const shut = Math.max(doorsShutAt(run, t), arrival?.shut ?? 0);
  const drive = driveAt(run, t);
  return {
    busX: -m(drive) + m(away),
    // The outline fades in over the bus's first 1.5 m, as the bus uncovers it.
    ghost: Math.min(1, drive / 1.5),
    leaves: run.bus.doors.flatMap((d) => [
      leaf(d, -1, shut, run.bus.width),
      leaf(d, 1, shut, run.bus.width),
    ]),
    riders: run.tracks.map((_, i) => {
      const p = poseAt(run, i, t);
      // Everyone but the riders getting on is on the bus, so they come in with it.
      const aboard = run.tracks[i]?.kind === "on" ? 0 : away;
      return {
        x: m(p.x + aboard),
        y: m(p.y),
        deg: (p.heading * 180) / Math.PI,
        opacity: p.opacity,
      };
    }),
  };
}

const riderAttrs = (r: RiderState): Attrs => ({
  transform: `translate(${+r.x.toFixed(2)} ${+r.y.toFixed(2)}) rotate(${+r.deg.toFixed(1)})`,
  opacity: +r.opacity.toFixed(2),
});

/** The attributes of a bus figure that change with time, at `t`. */
export interface BusFrame {
  bus: Attrs;
  ghost: Attrs;
  leaves: Attrs[];
  riders: Attrs[];
}

export function busFrame(run: Run, t: number, arrival?: Arrival): BusFrame {
  const s = busState(run, t, arrival);
  return {
    bus: { transform: `translate(${s.busX} 0)` },
    ghost: { opacity: +s.ghost.toFixed(2) },
    leaves: s.leaves.map((l) => ({ transform: leafTransform(l) })),
    riders: s.riders.map(riderAttrs),
  };
}

export interface ChannelScene {
  svg: El;
  /** Per lane, its riders. */
  riders: El[][];
}

export function channelScene(): ChannelScene {
  const svg = el("svg", {
    xmlns: "http://www.w3.org/2000/svg",
    // Text drawn small, as on a phone or in a video, keeps its true spacing, rather than snapped to pixels.
    "text-rendering": "geometricPrecision",
    viewBox: `0 0 ${m(CH_W)} ${m(CH_H)}`,
    role: "img",
    "aria-label":
      "A single-channel door passes one rider at a time; a double-channel door passes two side by side, either both off or one off and one on",
  });
  // White under the titles, so they read on any page, a dark one too.
  el(
    "rect",
    { x: 0, y: 0, width: m(CH_W), height: m(INSIDE), fill: "#ffffff" },
    svg,
  );
  el(
    "rect",
    {
      x: 0,
      y: m(INSIDE),
      width: m(CH_W),
      height: m(WALL - INSIDE),
      fill: COLORS.body,
    },
    svg,
  );
  el(
    "rect",
    {
      x: 0,
      y: m(WALL),
      width: m(CH_W),
      height: m(CH_H - WALL),
      fill: COLORS.walk,
    },
    svg,
  );
  const label = (x: number, y: number, s: string, attrs: Attrs = {}): El =>
    text(svg, s, {
      x: m(x),
      y: m(y),
      "text-anchor": "middle",
      "font-size": 15,
      fill: COLORS.fg,
      ...attrs,
    });
  // The bus's side wall, broken by each door.
  let from = 0;
  for (const d of DOORS) {
    el(
      "rect",
      {
        x: m(from),
        y: m(WALL - 0.06),
        width: m(d.x - d.w / 2 - from),
        height: m(0.12),
        fill: COLORS.navy,
      },
      svg,
    );
    from = d.x + d.w / 2;
    for (const lx of d.lanes) {
      el(
        "line",
        {
          x1: m(d.x + lx),
          x2: m(d.x + lx),
          y1: m(WALK_START - 0.1),
          y2: m(WALK_END),
          stroke: COLORS.blue,
          "stroke-width": 1.5,
          "stroke-dasharray": "5 5",
          opacity: 0.45,
        },
        svg,
      );
    }
    // The opening, marked across the gap and labeled beside it.
    el(
      "rect",
      {
        x: m(d.x - d.w / 2),
        y: m(WALL - 0.03),
        width: m(d.w),
        height: m(0.06),
        fill: COLORS.blue,
        opacity: 0.5,
      },
      svg,
    );
    for (const s of [-1, 1]) {
      el(
        "rect",
        {
          x: m(d.x + (s * d.w) / 2 - 0.04),
          y: m(WALL - 0.14),
          width: m(0.08),
          height: m(0.28),
          fill: COLORS.navy,
        },
        svg,
      );
    }
    // Set large for the figure's width, so they read even with it drawn across a phone.
    label(d.x, 0.45, d.title, {
      "font-weight": 600,
      fill: COLORS.navy,
      "font-size": 20,
    });
    label(d.x, 0.88, d.width, { "font-size": 16, fill: COLORS.muted });
    label(d.x, CH_H - 0.55, d.rate[0], { "font-weight": 600, "font-size": 20 });
    label(d.x, CH_H - 0.15, d.rate[1], { "font-size": 16, fill: COLORS.muted });
  }
  el(
    "rect",
    {
      x: m(from),
      y: m(WALL - 0.06),
      width: m(CH_W - from),
      height: m(0.12),
      fill: COLORS.navy,
    },
    svg,
  );
  label(0.2, WALL - 0.2, "Bus", {
    "text-anchor": "start",
    "font-size": 16,
    fill: COLORS.muted,
  });
  label(0.2, WALL + 0.42, "Sidewalk", {
    "text-anchor": "start",
    "font-size": 16,
    fill: COLORS.muted,
  });
  const layer = el("g", {}, svg);
  const riders = LANES.map((lane, li) =>
    Array.from({ length: POOL }, (_, j) =>
      person(layer, lane.inbound ? "on" : "off", `ch-${li}-${j}`),
    ),
  );
  return { svg, riders };
}

/** The attributes of the channel figure's riders at `t`, per lane. */
/** The channel figure's riders at `t`; `cycling` keeps each drawn rider on one rider throughout, for a loop. */
export function channelState(t: number, cycling = false): RiderState[][] {
  return LANES.map((lane) =>
    Array.from({ length: POOL }, (_, j) => {
      const p = (cycling ? cyclingPose : channelPose)(lane, j, t);
      return {
        x: m(lane.x),
        y: m(p.y),
        deg: lane.sign * 90,
        opacity: p.visible ? 1 : 0,
      };
    }),
  );
}

export function channelFrame(t: number): Attrs[][] {
  return channelState(t).map((lane) => lane.map(riderAttrs));
}
